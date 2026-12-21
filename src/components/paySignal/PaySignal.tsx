import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useQuery } from '@tanstack/react-query';
import { Button, PopOver, Skeleton, Tooltip } from 'tsp-form';
import { apiClient } from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { formatDateTime } from '../../lib/format';
import { PaySignalIcon, type PaySignalValue } from './PaySignalIcon';
import type { IconSize } from './iconGrid';
import { DunningZoneMark, type DunningZoneFields } from '../dunningZone/DunningZoneMark';
import { isDunningZone } from '../dunningZone/DunningZoneIcon';

/** Set A of BE UI 180 §2 — the contract's pay signal, as every endpoint returns it.
 *  `dunning_status` (WO 1988 §3) rides along: with the repo / legal team, the mark
 *  replaces the signal. */
export interface PaySignalFields extends DunningZoneFields {
  pay_signal?: number | null;
  pay_signal_pay_no?: number | null;
  pay_signal_due_date?: string | null;
  pay_signal_paid_at?: string | null;
  pay_signal_days_late?: number | null;
}

/** Set B (`v_installments`, one row per installment). */
interface InstallmentSignalRow {
  pay_no: number;
  due_date: string | null;
  customer_paid_at: string | null;
  pay_days_late: number | null;
  pay_signal: number | null;
}

function asValue(v: number | null | undefined): PaySignalValue | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  return (v >= 0 && v <= 6 ? v : null) as PaySignalValue;
}

/** Card header: what the level means, in this case's own days (no day ranges —
 *  those live in the backend and the owner retunes them). */
function paySignalHeadline(f: PaySignalFields, t: TFunction): string {
  const v = f.pay_signal;
  if (v === null || v === undefined) return t('paySignal.headline.new');
  if (v === 0) return t('paySignal.headline.unpaid');
  const d = f.pay_signal_days_late ?? 0;
  if (d < 0) return t('paySignal.headline.early', { count: -d });
  if (d === 0) return t('paySignal.headline.onTime');
  return t('paySignal.headline.late', { count: d });
}

/** The one-line sentence of UI 180 §3, built from the fields the backend sends. */
function paySignalSentence(
  f: { payNo: number | null | undefined; due: string | null | undefined; paidAt: string | null | undefined; daysLate: number | null | undefined; signal: number | null | undefined },
  t: TFunction, lang: string,
): string {
  if (f.signal === null || f.signal === undefined) return t('paySignal.sentence.new');
  const due = formatDateTime(f.due ?? null, lang, false);
  if (f.signal === 0 || !f.paidAt) return t('paySignal.sentence.unpaid', { no: f.payNo, due });
  const paid = formatDateTime(f.paidAt, lang, true);
  const d = f.daysLate ?? 0;
  const result = d < 0
    ? t('paySignal.result.early', { count: -d })
    : d === 0 ? t('paySignal.result.onTime') : t('paySignal.result.late', { count: d });
  return t('paySignal.sentence.paid', { no: f.payNo, due, paid, result });
}

/**
 * The pay signal of one contract (staff only): hover = the sentence, click/tap =
 * a card with the sentence and every installment's signal so far (iPad has no
 * hover). Renders nothing when the row has no `pay_signal` key at all — partner
 * and customer views don't carry it and must not show it (UI 180 §5).
 */
export function PaySignal({ row, contractId, size = 16, interactive = true, zoneNameShown = false }: {
  row: PaySignalFields;
  /** Enables the per-installment history in the card. */
  contractId?: number | null;
  /** 16 in a list (beside 14px text), 20 in a header — iconGrid.ts. */
  size?: IconSize;
  /** false inside a row that is itself a button (nested buttons are invalid):
   *  hover shows the sentence, and tapping the row opens the contract, whose
   *  header carries the clickable signal. */
  interactive?: boolean;
  /** The row already names the repo / legal status (a badge): its mark then has no tooltip. */
  zoneNameShown?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const { isDealPartner } = useAuth();
  const [open, setOpen] = useState(false);
  const value = asValue(row.pay_signal);
  // Staff only (UI 180 §5) — fn_contract_search also answers shop sessions.
  if (isDealPartner) return null;
  // With the repo / legal team: their mark INSTEAD of the signal, same slot (WO 1988 §2b).
  // A plain icon, not a button: a card for it only repeated the status name (Ton 2026-12-22).
  if (isDunningZone(row.dunning_status)) return <DunningZoneMark row={row} size={size} padded={interactive} nameShown={zoneNameShown} />;
  if (value === undefined) return null;
  const sentence = paySignalSentence({
    payNo: row.pay_signal_pay_no, due: row.pay_signal_due_date, paidAt: row.pay_signal_paid_at,
    daysLate: row.pay_signal_days_late, signal: row.pay_signal,
  }, t, i18n.language);

  if (!interactive) {
    return (
      <Tooltip content={sentence}>
        <span className="inline-flex shrink-0" aria-label={sentence} data-testid="pay-signal">
          <PaySignalIcon value={value} size={size} />
        </span>
      </Tooltip>
    );
  }

  return (
    <span className="inline-flex shrink-0" onClick={(e) => e.stopPropagation()}>
      <PopOver
        isOpen={open}
        onClose={() => setOpen(false)}
        placement="bottom"
        align="start"
        maxWidth="22rem"
        // flex on both wrappers: as blocks they held the button on a text line, which put
        // this icon 0.6px lower than the home pin beside it (measured).
        triggerClassName="flex [&>.tooltip-trigger]:flex"
        trigger={
          <Tooltip content={sentence} disabled={open}>
            <Button
              variant="ghost"
              size="xs"
              className="px-1"
              aria-label={sentence}
              data-testid="pay-signal"
              onClick={() => setOpen(o => !o)}
            >
              <PaySignalIcon value={value} size={size} />
            </Button>
          </Tooltip>
        }
      >
        <PaySignalCard row={row} value={value} sentence={sentence} contractId={contractId ?? null} />
      </PopOver>
    </span>
  );
}

function PaySignalCard({ row, value, sentence, contractId }: {
  row: PaySignalFields; value: PaySignalValue; sentence: string; contractId: number | null;
}) {
  const { t, i18n } = useTranslation();
  const { data: rows, isLoading } = useQuery({
    queryKey: ['pay-signal-history', contractId],
    queryFn: () => apiClient.get<InstallmentSignalRow[]>(
      `/v_installments?contract_id=eq.${contractId}&order=pay_no.asc&select=pay_no,due_date,customer_paid_at,pay_days_late,pay_signal`,
    ),
    enabled: contractId !== null,
  });
  // When a later installment is overdue now, the signal is the previous one's
  // (UI 180 §1) — name the one still owed, read from the rows.
  const owing = row.pay_signal_pay_no != null
    ? rows?.find(r => r.pay_signal === 0 && r.pay_no > row.pay_signal_pay_no!)
    : undefined;
  const withResult = (rows ?? []).filter(r => r.pay_signal !== null);

  return (
    <div className="p-3 flex flex-col gap-2 text-sm" data-testid="pay-signal-card">
      <div className="flex items-center gap-2">
        <PaySignalIcon value={value} size={24} />
        <span className="font-semibold">{paySignalHeadline(row, t)}</span>
      </div>
      <div>{sentence}</div>
      {owing && (
        <div className="alert alert-warning text-xs">
          {t('paySignal.owingNow', { no: owing.pay_no, due: formatDateTime(owing.due_date, i18n.language, false) })}
        </div>
      )}
      {contractId !== null && (isLoading ? <Skeleton className="h-10 w-full" /> : withResult.length > 0 && (
        <div className="flex flex-col gap-1 pt-2 border-t border-line">
          <div className="text-xs text-subtle">{t('paySignal.history')}</div>
          <div className="flex flex-wrap gap-x-2 gap-y-1.5">
            {withResult.map(r => (
              <Tooltip
                key={r.pay_no}
                content={paySignalSentence({
                  payNo: r.pay_no, due: r.due_date, paidAt: r.customer_paid_at,
                  daysLate: r.pay_days_late, signal: r.pay_signal,
                }, t, i18n.language)}
              >
                <span className="flex flex-col items-center gap-0.5">
                  <PaySignalIcon value={asValue(r.pay_signal) ?? null} size={16} />
                  <span className="text-xs text-subtle tabular-nums">{t('paySignal.payNo', { no: r.pay_no })}</span>
                </span>
              </Tooltip>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** One installment's signal (`v_installments` set B), for an installments table.
 *  Hover gives the same sentence as the card. Nothing for rows without the key. */
export function InstallmentPaySignal({ row, size = 16 }: {
  row: { pay_no: number; due_date: string | null; customer_paid_at?: string | null; pay_days_late?: number | null; pay_signal?: number | null };
  size?: IconSize;
}) {
  const { t, i18n } = useTranslation();
  const { isDealPartner } = useAuth();
  const value = asValue(row.pay_signal);
  // null on an installment = not due yet (or a closed contract): no result to
  // draw. The grey "new" icon belongs to a contract, not to a future row.
  if (value === undefined || value === null || isDealPartner) return null;
  const sentence = paySignalSentence({
    payNo: row.pay_no, due: row.due_date, paidAt: row.customer_paid_at,
    daysLate: row.pay_days_late, signal: row.pay_signal,
  }, t, i18n.language);
  return (
    <Tooltip content={sentence}>
      {/* flex, not inline-flex: inside the tooltip's inline-block trigger an inline box sits in a
          line box (21.6px for a 16px icon), which pushed the icon 3px above a badge beside it. */}
      <span className="flex" aria-label={sentence} data-testid="installment-pay-signal">
        <PaySignalIcon value={value} size={size} />
      </span>
    </Tooltip>
  );
}
