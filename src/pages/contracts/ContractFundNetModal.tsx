// "เงินเข้า–ออกของกองทุนในสัญญานี้" — every baht the fund paid out or took in on
// one contract, line by line, with the backend's NET at the foot (mig 2014,
// UI_SUMMARY 143 "NET ของกองทุนในสัญญา").
//
// ⛔ Read-only and never added up here: each line, each total and the NET come
// from `fn_fund_contract_net`. Lines are drawn in `seq` order, one row each —
// never merged. PENDING lines (a shop payment request issued, not yet confirmed)
// are shown faded and are NOT in "รวม"/NET; the backend's `net_projected` is the
// figure once they land.
//
// ⛔ Never the words "กำไร/ขาดทุน" — the fund's books do not use them.
//
// The shop never sees this: the button only shows for FUND.CAPITAL.READ, and the
// RPC refuses a shop session anyway.

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Modal } from 'tsp-form';
import { Scale } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { fmtCurrency, formatEntityCode } from '../../lib/format';
import { formatFeeMonth } from '../fund-fees/fundFeesTypes';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { EntityCodeLink } from '../../components/EntityCodeLink';
import { useMyPermissions } from '../../hooks/useMyPermissions';

type NetSection = 'OPEN' | 'DURING' | 'RETURN';

interface NetLine {
  seq: number;
  section: NetSection;
  code: string;
  direction: 'IN' | 'OUT';
  /** Always positive; `direction` says which column. */
  amount: number;
  status: 'ACTUAL' | 'PENDING';
  basis: string;
  detail: Record<string, unknown> | null;
}

interface FundContractNet {
  contract_id: number;
  contract_code: string;
  state: string;
  lines: NetLine[];
  totals: {
    in: number;
    out: number;
    net: number;
    has_pending: boolean;
    pending_in: number;
    pending_out: number;
    net_projected: number;
  };
  return: {
    return_id: number;
    return_code: string;
    status: string;
    company_spread_amount: number | null;
    spread_fee_month: string | null;
  } | null;
  late_fee_outstanding: number | null;
}

const SECTIONS: NetSection[] = ['OPEN', 'DURING', 'RETURN'];
/** The RPC's answers that mean "not for you / not a fund contract": hide, no red text. */
const HIDE_CODES = ['SALE.AUTH.PERMISSION_DENIED', 'SALE.NOT_FOUND.CONTRACT'];

/** The button beside the contract's capital strip, and the dialog it opens. */
export function ContractFundNetButton({ contractId }: { contractId: number }) {
  const { t } = useTranslation();
  const { hasPermission } = useMyPermissions();
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(false);

  if (!hasPermission('FUND.CAPITAL.READ') || hidden) return null;

  return (
    <>
      <Button size="sm" variant="outline" startIcon={<Scale />} onClick={() => setOpen(true)} data-action="FUND_CONTRACT_NET">
        {t('fundNet.button')}
      </Button>
      <ContractFundNetModal
        open={open}
        contractId={contractId}
        onClose={() => setOpen(false)}
        onRefused={() => { setOpen(false); setHidden(true); }}
      />
    </>
  );
}

function ContractFundNetModal({ open, contractId, onClose, onRefused }: {
  open: boolean;
  contractId: number;
  onClose: () => void;
  onRefused: () => void;
}) {
  const { t, i18n } = useTranslation();

  // Called when the dialog opens, never when the page opens (work order 2014).
  const { data, error, isLoading } = useQuery({
    queryKey: ['fund-contract-net', contractId],
    queryFn: async () => {
      try {
        return await apiClient.rpc<FundContractNet>('fn_fund_contract_net', { p_contract_id: contractId });
      } catch (err) {
        if (err instanceof ApiError && err.code && HIDE_CODES.includes(err.code)) {
          onRefused();
          return null;
        }
        throw err;
      }
    },
    enabled: open,
    staleTime: 30_000,
    retry: false,
  });

  const errorText = error
    ? (error instanceof ApiError && error.messageKey
        ? t(error.messageKey, { ns: 'apiErrors', defaultValue: '' }) || error.message
        : (error as Error).message)
    : null;

  const openDocs = data
    ? [...new Set(data.lines
        .filter(l => l.section === 'OPEN')
        .flatMap(l => (Array.isArray(l.detail?.documents) ? l.detail.documents as string[] : [])))]
    : [];
  const hasEstimate = !!data?.lines.some(l => l.code === 'FEE_ON_COLLECTION');

  return (
    <Modal open={open} onClose={onClose} maxWidth="44rem" width="100%">
      <div className="modal-header items-start">
        <div className="min-w-0 flex flex-col gap-0.5">
          <h2 className="modal-title">{t('fundNet.title')}</h2>
          {data && (
            <div className="text-xs text-subtle font-normal flex flex-wrap items-baseline gap-x-3">
              <EntityCodeLink to={`/admin/contracts/search/${data.contract_id}`} code={data.contract_code} className="text-sm" />
            </div>
          )}
        </div>
        <button type="button" className="modal-close-btn" onClick={onClose} aria-label={t('common.close')}>&times;</button>
      </div>
      <div className="modal-content" data-box="fund-net">
        {isLoading && <div className="text-sm text-subtle">{t('common.loading')}</div>}
        {data && (
          <>
            <table className="w-full text-sm tabular-nums">
              <thead>
                <tr className="text-xs text-subtle border-b border-line">
                  <th className="text-left font-medium py-1.5 pr-2 w-8">#</th>
                  <th className="text-left font-medium py-1.5 pr-2">{t('fundNet.colItem')}</th>
                  <th className="text-right font-medium py-1.5 pl-2 w-24">{t('fundNet.colIn')}</th>
                  <th className="text-right font-medium py-1.5 pl-2 w-24">{t('fundNet.colOut')}</th>
                </tr>
              </thead>
              {SECTIONS.filter(section => data.lines.some(l => l.section === section)).map((section, i) => {
                const lines = data.lines.filter(l => l.section === section);
                return (
                  <tbody key={section}>
                    {/* A full line above each group after the first, so the three stages read as blocks. */}
                    <tr className={i > 0 ? 'border-t border-line' : undefined}>
                      <td colSpan={4} className="pt-3 pb-1 text-xs font-medium text-subtle">
                        {t(`fundNet.section_${section}`)}
                      </td>
                    </tr>
                    {lines.map(line => <NetRow key={line.seq} line={line} lang={i18n.language} />)}
                  </tbody>
                );
              })}
              <tfoot>
                <tr className="border-t border-line">
                  <td />
                  <td className="py-1.5 pr-2 font-medium">
                    {data.totals.has_pending ? t('fundNet.totalActual') : t('fundNet.total')}
                  </td>
                  <td className="py-1.5 pl-2 text-right font-medium">{fmtCurrency(data.totals.in)}</td>
                  <td className="py-1.5 pl-2 text-right font-medium">{fmtCurrency(data.totals.out)}</td>
                </tr>
                {/* The accounts' double rule under the final figure. */}
                <tr className="border-b-[3px] border-double border-line">
                  <td />
                  <td className="py-1.5 pr-2 font-semibold">{t('fundNet.net')}</td>
                  <td colSpan={2} className={`py-1.5 pl-2 text-right text-base font-semibold ${signClass(data.totals.net)}`}>
                    {signed(data.totals.net)}
                  </td>
                </tr>
                {data.totals.has_pending && (
                  <tr>
                    <td />
                    <td className="py-1 pr-2 text-subtle">
                      {t('fundNet.netProjected')}
                      <span className="text-xs text-subtler"> · {t('fundNet.netProjectedHint')}</span>
                    </td>
                    <td colSpan={2} className={`py-1 pl-2 text-right font-medium ${signClass(data.totals.net_projected)}`}>
                      {signed(data.totals.net_projected)}
                    </td>
                  </tr>
                )}
              </tfoot>
            </table>

            <ul className="mt-4 space-y-1 text-xs text-subtle list-disc pl-4">
              {openDocs.length > 0 && (
                <li>{t('fundNet.noteDocs', { docs: openDocs.map(formatEntityCode).join(', ') })}</li>
              )}
              {data.return?.company_spread_amount != null && (
                <li>
                  {data.return.spread_fee_month
                    ? t('fundNet.noteSpread', {
                        amount: fmtCurrency(data.return.company_spread_amount),
                        month: formatFeeMonth(data.return.spread_fee_month, i18n.language),
                      })
                    : t('fundNet.noteSpreadPending', { amount: fmtCurrency(data.return.company_spread_amount) })}
                </li>
              )}
              {!!data.late_fee_outstanding && data.late_fee_outstanding > 0 && (
                <li>{t('fundNet.noteLateFee', { amount: fmtCurrency(data.late_fee_outstanding) })}</li>
              )}
              {hasEstimate && <li>{t('fundNet.noteEstimate')}</li>}
            </ul>
          </>
        )}
      </div>
      <ModalErrorBand message={errorText} />
      <div className="modal-footer">
        <Button variant="ghost" onClick={onClose}>{t('common.close')}</Button>
      </div>
    </Modal>
  );
}

function NetRow({ line, lang }: { line: NetLine; lang: string }) {
  const { t } = useTranslation();
  const pending = line.status === 'PENDING';
  const { label, sub } = lineText(line, t, lang);
  const amount = fmtCurrency(line.amount);
  return (
    // A hairline per row keeps the eye on its row across the gap to the amounts.
    <tr className={`border-t border-line-subtle${pending ? ' text-subtle' : line.direction === 'OUT' ? ' fund-net-out' : ''}`} data-code={line.code} data-status={line.status} data-direction={line.direction}>
      <td className="py-1.5 pr-2 align-top text-xs text-subtler">{line.seq}</td>
      <td className="py-1.5 pr-2 align-top">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span>{label}</span>
          {pending && <Badge size="sm" color="warning">{t('fundNet.pending')}</Badge>}
        </div>
        {sub && <div className="text-xs text-subtler">{sub}</div>}
      </td>
      <td className="py-1.5 pl-2 align-top text-right">{line.direction === 'IN' ? amount : ''}</td>
      <td className="py-1.5 pl-2 align-top text-right">{line.direction === 'OUT' ? amount : ''}</td>
    </tr>
  );
}

type T = ReturnType<typeof useTranslation>['t'];

/** The owner-approved wording for each line code (UI_SUMMARY 143). An unknown code shows raw. */
function lineText(line: NetLine, t: T, lang: string): { label: string; sub?: string } {
  const d = (line.detail ?? {}) as Record<string, any>;
  const k = (key: string, opts?: Record<string, unknown>) => t(`fundNet.${key}`, opts ?? {});
  switch (line.code) {
    case 'DEVICE_PURCHASE': {
      const parts = d.parts as { device_price?: number; uplift?: number } | null;
      return {
        label: parts && parts.uplift
          ? k('DEVICE_PURCHASE_parts', { device: fmtCurrency(parts.device_price), uplift: fmtCurrency(parts.uplift) })
          : k('DEVICE_PURCHASE'),
      };
    }
    case 'SHOP_COMMISSION':
    case 'COMPANY_COMMISSION':
    case 'DOWN_PAYMENT_HELD_BY_SHOP':
    case 'DOC_FEE_HELD_BY_SHOP':
    case 'SHOP_BUYBACK':
    case 'INSURANCE_FEE_DEDUCTED':
    case 'RETURN_SPREAD_NET':
      return {
        label: k(line.code),
        sub: line.code === 'SHOP_BUYBACK' && d.return_code ? formatEntityCode(d.return_code) : undefined,
      };
    case 'FEE_PER_CONTRACT': {
      const status = d.statement_status ? k(`feeStatus_${d.statement_status}`) : k('feeStatus_none');
      return {
        label: t(`fundNet.perContract_${d.fee_kind}`, { defaultValue: String(d.fee_kind ?? line.code) }),
        sub: `${formatFeeMonth(d.fee_month, lang)} · ${status}`,
      };
    }
    case 'FUND_DOCUMENT_LINE':
      // The line's own kind in the fund-day wording; the document it sits on below.
      return {
        label: (d.line_type && t(`fundDay.category.${d.line_type}`, { defaultValue: '' }))
          || [d.bill_purpose, d.line_type].filter(Boolean).join(' · ') || line.code,
        sub: Array.isArray(d.documents) ? (d.documents as string[]).map(formatEntityCode).join(', ') : undefined,
      };
    case 'COLLECTED': {
      // Own wording first, then the app's service-charge names, then the raw code.
      const type = t(`fundNet.charge_${d.charge_type}`, { defaultValue: '' })
        || t(`serviceFee.svcType.${d.charge_type}`, { defaultValue: '' })
        || String(d.charge_type ?? '');
      return {
        // A negative total (a waiver) is money going back out, not "collected".
        label: line.direction === 'OUT' ? type : k('COLLECTED', { type }),
        sub: d.entries
          ? `${k('entries', { count: d.entries })}${d.first_date ? ` · ${formatRange(d.first_date, d.last_date, lang)}` : ''}`
          : undefined,
      };
    }
    case 'FEE_ON_COLLECTION':
      return {
        label: t(`fundNet.onCollection_${d.fee_kind}`, {
          rate: d.rate_percent,
          base: fmtCurrency(d.collection_base),
          defaultValue: String(d.fee_kind ?? line.code),
        }),
        sub: line.basis === 'FEE_RATE_ESTIMATE' ? k('estimate') : undefined,
      };
    case 'RETURN_SPREAD_GROSS':
      return { label: k('RETURN_SPREAD_GROSS', { down: fmtCurrency(d.down_payment), commission: fmtCurrency(d.commission) }) };
    case 'ADJUSTMENT_DEDUCTED':
    case 'ADJUSTMENT_ADDED':
      return { label: k(line.code), sub: d.reason ? String(d.reason) : undefined };
    case 'SPREAD_DEDUCTIONS_CAPPED':
      return {
        label: k('SPREAD_DEDUCTIONS_CAPPED'),
        sub: d.not_covered ? k('notCovered', { amount: fmtCurrency(d.not_covered) }) : undefined,
      };
    default:
      return { label: line.code };
  }
}

function formatRange(from: string, to: string | null, lang: string): string {
  const f = (s: string) => new Intl.DateTimeFormat(lang === 'th' ? 'th-TH' : 'en-GB', {
    day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Bangkok',
  }).format(new Date(s));
  return to && to !== from ? `${f(from)} – ${f(to)}` : f(from);
}

/** Positive with a plus sign, negative with a minus — formatting only, no arithmetic. */
function signed(v: number): string {
  if (v > 0) return `+${fmtCurrency(v)}`;
  if (v < 0) return `−${fmtCurrency(Math.abs(v))}`;
  return fmtCurrency(0);
}

function signClass(v: number): string {
  return v > 0 ? 'text-success-fg' : v < 0 ? 'text-danger-fg' : '';
}
