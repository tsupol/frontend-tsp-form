// "ค่าธรรมเนียมประจำเดือน" — the system counts, a person confirms the transfer
// (UI_SUMMARY/172 §3, work order 2026-11-26 fund_fees_balance_sheet จอ 2).
//
// Four tables from one call (`fn_fund_payables`): waiting to be paid (tick and
// pay), this month so far (read only), not computed yet (a label), and paid
// recently (slip + undo). The items are data — six today, whatever tomorrow.
//
// Ticking: only rows sharing one non-null `pay_group` go together (one payee,
// one transfer, one slip). After the first tick every row of another group is
// shut with the reason. A row with no payee can't be paid and points to the
// settings screen.
//
// Buttons follow the answer's flags (`can_pay`, `can_reverse`), never the role — and moving
// money (pay, undo a payment) also needs FUND.PAYOUT (mig 1927).

import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageNav, PageNavPanel, MobileHeader, Badge, Button, Checkbox, DataTable, Modal, Tooltip } from 'tsp-form';
import { ArrowRightFromLine, ExternalLink, Info, Loader2, Settings, Undo2 } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useMyPermissions } from '../../hooks/useMyPermissions';
import { translateApiError } from '../../lib/apiErrors';
import { DateTime } from '../../components/DateTime';
import { fmtCurrency } from '../../lib/format';
import { FundPaymentEvidence } from '../fund-bills/FundPaymentEvidence';
import { useFundPayables } from './useFundFees';
import { FundFeePayModal } from './FundFeePayModal';
import { FundFeeReverseModal } from './FundFeeReverseModal';
import { FundFeeDetailModal } from './FundFeeDetailModal';
import {
  formatFeeMonth, monthOf, type FeeAccruingRow, type FeeOpenRow, type FeePaidRow,
} from './fundFeesTypes';

const SETTINGS_PATH = '/admin/fund-fee-settings';

export function FundFeesPage() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const companyId = user?.company_id ?? null;
  const { payables, isLoading, error } = useFundPayables(companyId);
  // Paying a fee and undoing a payment move the fund's money: FUND.PAYOUT, given per
  // person by the holding (mig 1927). The answer's can_pay / can_reverse still follow
  // PARTNER.PAYOUT_APPROVE, so both must hold.
  const { hasPermission } = useMyPermissions();
  const canMoveMoney = hasPermission('FUND.PAYOUT');
  const canPay = !!payables?.can_pay && canMoveMoney;

  const [ticked, setTicked] = useState<number[]>([]);
  const [payOpen, setPayOpen] = useState(false);
  const [reverseRow, setReverseRow] = useState<FeePaidRow | null>(null);
  const [detailRow, setDetailRow] = useState<FeeOpenRow | FeeAccruingRow | null>(null);
  const [slipRow, setSlipRow] = useState<FeePaidRow | null>(null);

  const open = payables?.open ?? [];
  // Drop ticks for rows that are gone (paid by someone else, reloaded).
  const tickedRows = open.filter(r => ticked.includes(r.statement_id));
  const group = tickedRows[0]?.pay_group ?? null;
  const shownTotal = tickedRows.reduce((s, r) => s + r.amount, 0);

  const toggle = (row: FeeOpenRow) => {
    setTicked(prev => (prev.includes(row.statement_id)
      ? prev.filter(id => id !== row.statement_id)
      : [...prev, row.statement_id]));
  };

  /** Why a row can't be ticked right now, or null. */
  const blockReason = (row: FeeOpenRow): string | null => {
    if (row.payee_missing) return t('fundFees.payeeMissing');
    if (!(row.can_pay && canMoveMoney) || row.pay_group == null) return t('fundFees.cannotPay');
    if (group != null && row.pay_group !== group) return t('fundFees.otherPayee');
    return null;
  };

  const renderOpen = (row: FeeOpenRow) => {
    const reason = blockReason(row);
    const checked = ticked.includes(row.statement_id);
    const box = (
      <Checkbox
        checked={checked}
        disabled={reason != null && !checked}
        onChange={() => toggle(row)}
        aria-label={row.name_th}
      />
    );
    return (
      <div className="px-3 py-2.5 flex items-start gap-3">
        {canPay && (
          <div className="pt-0.5 shrink-0">
            {reason && !checked ? <Tooltip content={reason}><span>{box}</span></Tooltip> : box}
          </div>
        )}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-medium">{row.name_th}</span>
            <span className="text-xs text-subtle">{formatFeeMonth(row.fee_month, i18n.language)}</span>
          </div>
          <div className="text-xs text-subtle mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
            {row.payee ? (
              <span>
                {row.payee.name}
                {!row.payee.is_fund_company && row.payee.bank_name && <> · {row.payee.bank_name} {row.payee.account_no}</>}
              </span>
            ) : (
              <>
                <Badge size="xs" color="danger">{t('fundFees.payeeMissing')}</Badge>
                <Link to={SETTINGS_PATH} className="text-primary-fg hover:underline">{t('fundFees.goSetPayee')}</Link>
              </>
            )}
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className="text-sm font-semibold tabular-nums">{fmtCurrency(row.amount)}</div>
          <button
            type="button"
            onClick={() => setDetailRow(row)}
            className="text-xs text-primary-fg hover:underline bg-transparent border-none p-0 cursor-pointer"
          >
            {t('fundFees.whereFrom')}
          </button>
        </div>
      </div>
    );
  };

  const renderAccruing = (row: FeeAccruingRow) => (
    <button
      type="button"
      onClick={() => setDetailRow(row)}
      className="w-full text-left px-3 py-2 flex items-center gap-3 bg-transparent border-none cursor-pointer text-current"
    >
      <span className="flex-1 min-w-0">
        <span className="text-sm">{row.name_th}</span>
        <span className="text-xs text-subtle ml-2">{formatFeeMonth(row.fee_month, i18n.language)}</span>
      </span>
      <span className="text-sm tabular-nums shrink-0">{fmtCurrency(row.amount)}</span>
    </button>
  );

  const renderPaid = (row: FeePaidRow) => (
    <div className="px-3 py-2.5 flex items-start gap-3">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm font-medium">{row.name_th}</span>
          <span className="text-xs text-subtle">{formatFeeMonth(row.fee_month, i18n.language)}</span>
          {row.paid_together > 1 && (
            <Tooltip content={t('fundFees.paidTogetherHint')}>
              <Badge size="xs" color="info">{t('fundFees.paidTogether', { count: row.paid_together })}</Badge>
            </Tooltip>
          )}
        </div>
        <div className="text-xs text-subtle mt-0.5 flex flex-wrap gap-x-3">
          {row.bill_id != null && row.bill_code && (
            <Link to={`/admin/fund-bills/${row.bill_id}`} className="text-primary-fg hover:underline">{row.bill_code}</Link>
          )}
          <span><DateTime value={row.paid_date} showTime={false} /></span>
          {row.paid_payee_name && <span>{row.paid_payee_name}</span>}
          {row.paid_by_name && <span>{t('fundFees.paidBy', { name: row.paid_by_name })}</span>}
          {row.reference && <span>{row.reference}</span>}
        </div>
      </div>
      <div className="flex flex-col items-end gap-1 shrink-0">
        <span className="text-sm font-semibold tabular-nums">{fmtCurrency(row.amount)}</span>
        <div className="flex items-center gap-1">
          {row.payment_id != null && (
            <Button size="xs" variant="outline" onClick={() => setSlipRow(row)}>
              {t('fundFees.slipCount', { count: row.evidence_count })}
            </Button>
          )}
          {row.can_reverse && canMoveMoney && (
            <Button size="xs" variant="ghost" startIcon={<Undo2 />} onClick={() => setReverseRow(row)}>
              {t('fundFees.reverseAction')}
            </Button>
          )}
        </div>
      </div>
    </div>
  );

  const notCaptured = (payables?.not_captured ?? []).map(monthOf);
  const noSettings = payables != null && open.length === 0 && payables.accruing.length === 0
    && payables.paid_recent.length === 0 && payables.pending.length === 0;

  const payButton = canPay && (
    <Button
      size="sm"
      color="primary"
      disabled={tickedRows.length === 0}
      onClick={() => setPayOpen(true)}
    >
      {tickedRows.length > 0
        ? t('fundFees.payTicked', { count: tickedRows.length, total: fmtCurrency(shownTotal) })
        : t('fundFees.payAction')}
    </Button>
  );

  return (
    <PageNav panels={['list']} className="h-dvh overflow-hidden">
      {({ isMobile }) => (
        <>
          {isMobile && (
            <MobileHeader className="mobile-header-bordered">
              <div className="mobile-header-start">
                <button
                  className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current"
                  aria-label={t('nav.openMenu', { defaultValue: 'Open menu' })}
                  onClick={() => window.dispatchEvent(new CustomEvent('sidemenu:open'))}
                >
                  <ArrowRightFromLine size={18} />
                </button>
              </div>
              <div className="mobile-header-title mobile-header-title-truncate">{t('fundFees.feesTitle')}</div>
              <div className="mobile-header-end w-nav" />
            </MobileHeader>
          )}

          {!isMobile && (
            <div className="flex-none px-4 py-2.5 border-b border-line flex items-center gap-3">
              <h1 className="heading-2 shrink-0">{t('fundFees.feesTitle')}</h1>
              <span className="text-sm text-subtle truncate">{payables?.company_name}</span>
              <span className="flex-1" />
              <Link to={SETTINGS_PATH} className="text-sm text-primary-fg hover:underline inline-flex items-center gap-1">
                <Settings size={14} />{t('fundFees.settingsTitle')}
              </Link>
            </div>
          )}

          <div className={isMobile ? 'pagenav-panels' : 'flex flex-1 min-h-0'}>
            <PageNavPanel id="list" className="flex-1 min-w-0 min-h-0 overflow-auto better-scroll">
              <div className="max-w-4xl mx-auto p-4 flex flex-col gap-4">
                {isLoading && !payables && (
                  <div className="py-8 flex items-center justify-center text-subtler">
                    <Loader2 size={18} className="animate-spin mr-2" />{t('common.loading')}
                  </div>
                )}
                {error && !payables && (
                  <div className="alert alert-danger"><span>{translateApiError(error, t)}</span></div>
                )}

                {payables && (
                  <>
                    {notCaptured.length > 0 && (
                      <div className="alert alert-warning">
                        <span>{t('fundFees.notCapturedFees', { months: notCaptured.map(m => formatFeeMonth(m, i18n.language)).join(', ') })}</span>
                      </div>
                    )}
                    {noSettings && (
                      <div className="alert alert-info">
                        <div className="flex flex-col gap-1">
                          <span>{t('fundFees.noSettingsYet')}</span>
                          <Link to={SETTINGS_PATH} className="text-sm font-medium text-primary-fg hover:underline">{t('fundFees.settingsTitle')}</Link>
                        </div>
                      </div>
                    )}

                    {/* Waiting to be paid. */}
                    <section className="flex flex-col gap-2">
                      <div className="flex items-center gap-2 flex-wrap min-h-8">
                        <span className="text-sm font-medium">{t('fundFees.openTitle')}</span>
                        <span className="text-xs text-subtle">{t('fundFees.itemCount', { count: open.length })}</span>
                        <span className="flex-1" />
                        {payButton}
                      </div>
                      {canPay && open.length > 1 && (
                        <div className="text-xs text-subtle flex items-center gap-1.5">
                          <Info size={12} className="shrink-0" />{t('fundFees.tickHint')}
                        </div>
                      )}
                      <DataTable<FeeOpenRow>
                        outlined
                        data={open}
                        renderRow={r => renderOpen(r.original)}
                        noResults={<div className="p-6 text-center text-sm text-subtler">{t('fundFees.noOpen')}</div>}
                      />
                    </section>

                    {/* This month so far — counted live, payable after the month ends. */}
                    <section className="flex flex-col gap-2">
                      <div>
                        <div className="text-sm font-medium">{t('fundFees.accruingTitle')}</div>
                        <div className="text-xs text-subtle">{t('fundFees.accruingHint')}</div>
                      </div>
                      <DataTable<FeeAccruingRow>
                        outlined
                        data={payables.accruing}
                        renderRow={r => renderAccruing(r.original)}
                        noResults={<div className="p-6 text-center text-sm text-subtler">{t('fundFees.noAccruing')}</div>}
                      />
                      {payables.pending.map(p => (
                        <div key={p.fee_kind} className="px-3 flex items-center gap-2">
                          <span className="text-sm flex-1">{p.name_th}</span>
                          <Badge size="xs" color="warning">{t('fundFees.notComputedYet')}</Badge>
                        </div>
                      ))}
                    </section>

                    {/* Paid recently. */}
                    <section className="flex flex-col gap-2">
                      <div className="text-sm font-medium">{t('fundFees.paidTitle')}</div>
                      <DataTable<FeePaidRow>
                        outlined
                        data={payables.paid_recent}
                        renderRow={r => renderPaid(r.original)}
                        noResults={<div className="p-6 text-center text-sm text-subtler">{t('fundFees.noPaid')}</div>}
                      />
                    </section>

                    <Link to="/admin/fund-balance-sheet" className="text-sm text-primary-fg hover:underline inline-flex items-center gap-1 self-start">
                      {t('fundFees.balanceSheetTitle')}<ExternalLink size={12} />
                    </Link>
                  </>
                )}
              </div>
            </PageNavPanel>
          </div>

          <FundFeePayModal
            open={payOpen}
            rows={payOpen ? tickedRows : []}
            fundAccounts={payables?.fund_accounts ?? []}
            today={payables?.today ?? ''}
            onClose={() => { setPayOpen(false); setTicked([]); }}
          />
          <FundFeeReverseModal open={reverseRow != null} row={reverseRow} onClose={() => setReverseRow(null)} />
          <FundFeeDetailModal open={detailRow != null} row={detailRow} onClose={() => setDetailRow(null)} />

          <Modal open={slipRow != null} onClose={() => setSlipRow(null)} maxWidth="32rem" width="100%" ariaLabel={t('fundPaySlip.label')}>
            <div className="modal-header">
              <h2 className="modal-title">{t('fundPaySlip.label')}</h2>
              <button type="button" className="modal-close-btn" onClick={() => setSlipRow(null)}>&times;</button>
            </div>
            <div className="modal-content min-w-0">
              {slipRow?.payment_id != null && (
                <div className="flex flex-col gap-3">
                  <div className="px-3 py-2.5 rounded-md bg-surface border border-line">
                    <div className="font-medium text-sm">{slipRow.bill_code}</div>
                    <div className="text-xs text-subtle mt-0.5">{slipRow.name_th} · {fmtCurrency(slipRow.bill_total)}</div>
                  </div>
                  <FundPaymentEvidence paymentId={slipRow.payment_id} canEdit={payables?.can_pay ?? false} />
                </div>
              )}
            </div>
            <div className="modal-footer">
              <Button variant="ghost" onClick={() => setSlipRow(null)}>{t('common.close')}</Button>
            </div>
          </Modal>
        </>
      )}
    </PageNav>
  );
}
