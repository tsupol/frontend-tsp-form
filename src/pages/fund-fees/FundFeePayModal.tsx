// "ยืนยันจ่าย" — the fees the system counted, confirmed as transferred
// (UI_SUMMARY/172 §3.3).
//
// ⛔ No amount field: the person picks which fees (on the page), the fund
// account, the transfer date, a reference and a note — nothing else. The total
// shown here is the ticked rows' `amount` added up for display only; the figure
// of record is the `total` the backend answers with.
//
// The rows all share one `pay_group` (the page enforces it), so they go to one
// payee in one transfer with one slip. The slip can be staged here and goes on
// the `payment_id` the pay returns; it can also be added later from the paid
// table.

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, Input, InputDatePicker, Modal, TextArea } from 'tsp-form';
import { Keyboard } from 'lucide-react';
import { apiClient } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { BankAccountSelect } from '../../components/BankAccountSelect';
import { BankAccountLine } from '../../components/BankAccountLine';
import { FundPaySlipFailedNotice, FundPaySlipField } from '../../components/FundPaySlip';
import { fundPaySlipDoneRows, useFundPaySlip } from '../../hooks/useFundPaySlip';
import { ActionDoneView } from '../contracts/ActionDoneView';
import { FundPaymentEvidence } from '../fund-bills/FundPaymentEvidence';
import { DateTime } from '../../components/DateTime';
import { fmtCurrency, formatDateTime, makeDatePickerFormat, parseLocalDate, toLocalDateStr } from '../../lib/format';
import { useFundFeesInvalidate } from './useFundFees';
import { formatFeeMonth, type FeeFundAccount, type FeeOpenRow, type FeePayResult } from './fundFeesTypes';

function parseTypedDate(raw: string): Date | null {
  if (raw.length !== 8) return null;
  const day = parseInt(raw.slice(0, 2), 10);
  const month = parseInt(raw.slice(2, 4), 10);
  let year = parseInt(raw.slice(4, 8), 10);
  if (year > 2400) year -= 543;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(year, month - 1, day);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
  return d;
}

interface FundFeePayModalProps {
  open: boolean;
  rows: FeeOpenRow[];
  fundAccounts: FeeFundAccount[];
  /** The system's today, from the payables answer. */
  today: string;
  onClose: () => void;
}

export function FundFeePayModal({ open, rows: rowsProp, fundAccounts, today, onClose }: FundFeePayModalProps) {
  const { t, i18n } = useTranslation();
  // `fund_accounts` is already the paying accounts only — the backend asks the
  // same check the pay call makes (mig 1794). Used as sent, never re-filtered.
  // The page clears its ticks when this closes; keep the last rows through the close animation.
  const lastRows = useRef(rowsProp);
  if (rowsProp.length > 0) lastRows.current = rowsProp;
  const rows = rowsProp.length > 0 ? rowsProp : lastRows.current;
  const invalidate = useFundFeesInvalidate();
  const slip = useFundPaySlip();
  const { reset: resetSlip } = slip;

  const defaultAccount = fundAccounts.find(a => a.is_default) ?? (fundAccounts.length === 1 ? fundAccounts[0] : null);
  const defaultAccountId = defaultAccount ? String(defaultAccount.bank_account_id) : '';

  const [view, setView] = useState<'form' | 'done'>('form');
  const [paidDate, setPaidDate] = useState(today);
  const [typing, setTyping] = useState(false);
  const [accountId, setAccountId] = useState(defaultAccountId);
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<FeePayResult | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);

  useEffect(() => {
    if (!open) return;
    setView('form');
    setPaidDate(today);
    setTyping(false);
    setAccountId(defaultAccountId);
    setReference('');
    setNote('');
    setSaving(false);
    setError(null);
    setResult(null);
    setConfirmClose(false);
    resetSlip();
    // Reset on open only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // The earliest accepted date is the latest month-end among the picked rows.
  const minDate = rows.reduce((m, r) => (r.min_paid_date > m ? r.min_paid_date : m), '');
  const dateOutOfRange = !!paidDate && ((!!minDate && paidDate < minDate) || paidDate > today);
  const shownTotal = rows.reduce((s, r) => s + r.amount, 0);
  const payee = rows[0]?.payee ?? null;

  const dirty = paidDate !== today || accountId !== defaultAccountId || !!reference.trim() || !!note.trim() || slip.files.length > 0;
  const canSubmit = rows.length > 0 && !!paidDate && !dateOutOfRange && !!accountId;

  const forceClose = () => { setConfirmClose(false); onClose(); };
  const handleClose = () => {
    if (view === 'done') { forceClose(); return; }
    if (dirty) { setConfirmClose(true); return; }
    forceClose();
  };

  const handlePay = async () => {
    if (!canSubmit) return;
    setSaving(true);
    setError(null);
    try {
      const res = await apiClient.rpc<FeePayResult>('fn_fund_fee_pay', {
        p_statement_ids: rows.map(r => r.statement_id),
        p_paid_date: paidDate,
        p_bank_account_id: Number(accountId),
        p_reference: reference.trim() || null,
        p_note: note.trim() || null,
      });
      setResult(res);
      await slip.attach(res.payment_id);
      invalidate();
      setView('done');
    } catch (err) {
      setError(translateApiError(err, t));
      // Someone else paid it meanwhile — the page reloads to show where it went.
      invalidate();
    } finally {
      setSaving(false);
    }
  };

  const accounts = fundAccounts.map(a => ({
    id: a.bank_account_id,
    bank_code: a.bank_code,
    bank_name: a.bank_name ?? '',
    branch_id: null,
    is_company_account: true,
    account_number_display: a.account_number,
    account_number: a.account_number,
    account_name: a.account_name,
    is_default: a.is_default,
  }));

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="34rem" width="100%" ariaLabel={t('fundFees.payAction')}>
        <div className="modal-header">
          <h2 className="modal-title">{t('fundFees.payAction')}</h2>
          <button type="button" className="modal-close-btn" onClick={handleClose}>&times;</button>
        </div>

        {view === 'form' ? (
          <>
            <div className="modal-content min-w-0">
              {/* What is being paid, to whom — all from the payables answer. */}
              <div className="rounded-md border border-line overflow-hidden">
                {rows.map(r => (
                  <div key={r.statement_id} className="px-3 py-2 border-t border-line-subtle first:border-t-0 flex items-center gap-2">
                    <span className="text-sm truncate flex-1 min-w-0">
                      {r.name_th} · {formatFeeMonth(r.fee_month, i18n.language)}
                    </span>
                    <span className="text-sm tabular-nums shrink-0">{fmtCurrency(r.amount)}</span>
                  </div>
                ))}
                {/* Ledger total band: same as the clawback issue modal. */}
                <div className="px-3 py-2.5 border-t border-line bg-surface-shallow flex items-center gap-2">
                  <span className="text-sm font-medium flex-1">{t('fundFees.payTotal')}</span>
                  <span className="text-h4 font-semibold tabular-nums">{fmtCurrency(shownTotal)}</span>
                </div>
              </div>

              <div className="mt-3 px-3 py-2.5 rounded-md border border-line">
                <div className="text-xs text-subtle mb-1">{t('fundFees.payee')}</div>
                {payee && !payee.is_fund_company && (payee.account_no || payee.bank_name) ? (
                  // Same card as the payee register on fund-fee-settings.
                  <BankAccountLine
                    account={{ bank_code: payee.bank_code, bank_name: payee.bank_name, account_name: payee.name, account_number: payee.account_no ?? undefined }}
                    showWhere={false}
                    detail={payee.account_name || undefined}
                  />
                ) : (
                  <div className="text-sm font-medium flex items-center gap-2">
                    {payee?.name ?? '—'}
                    {payee?.is_fund_company && <Badge size="xs" color="primary">{t('fundFees.payeeIsCompany')}</Badge>}
                  </div>
                )}
              </div>

              <div className="form-grid mt-4">
                <div className="flex flex-col min-w-0">
                  <label className="form-label">{t('fundFees.sourceAccount')} *</label>
                  <BankAccountSelect
                    accounts={accounts}
                    valueOf={a => String(a.id)}
                    value={accountId || null}
                    onChange={v => setAccountId(v ?? '')}
                    badges={a => a.is_default && <Badge color="primary" size="xs">{t('fundAccount.usual')}</Badge>}
                    labelSuffix={a => (a.is_default ? ` · ${t('fundAccount.usual')}` : '')}
                    showWhere={false}
                    placeholder={t('fundAccount.placeholder')}
                    disabled={saving}
                  />
                  {fundAccounts.length === 0 && (
                    <span className="text-xs text-danger-fg mt-1">{t('fundAccount.noneYet')}</span>
                  )}
                </div>

                <div className="flex flex-col">
                  <label className="form-label">{t('fundFees.paidDate')} *</label>
                  <InputDatePicker
                    value={parseLocalDate(paidDate)}
                    onChange={v => { setPaidDate(toLocalDateStr(v)); setError(null); }}
                    dateFormat={makeDatePickerFormat(i18n.language)}
                    locale={i18n.language}
                    calendar="gregorian"
                    typingMode={typing}
                    onTypingModeChange={setTyping}
                    typingMask="##/##/####"
                    typingPlaceholder="DD/MM/YYYY"
                    parseTypedDate={parseTypedDate}
                    endIcon={<Keyboard size={16} />}
                    onEndIconClick={() => setTyping(v => !v)}
                    error={dateOutOfRange}
                  />
                  {dateOutOfRange && (
                    <span className="text-xs text-danger-fg mt-1">
                      {t('fundFees.paidDateRange', {
                        from: minDate ? formatDateTime(minDate, i18n.language, false) : '—',
                        to: formatDateTime(today, i18n.language, false),
                      })}
                    </span>
                  )}
                </div>

                <div className="flex flex-col">
                  <label className="form-label">{t('fundFees.reference')}</label>
                  <Input value={reference} onChange={e => setReference(e.target.value)} className="w-full" />
                </div>

                <FundPaySlipField slip={slip} disabled={saving} onError={setError} />

                <div className="flex flex-col">
                  <label className="form-label">{t('fundFees.note')}</label>
                  <TextArea value={note} onChange={e => setNote(e.target.value)} rows={2} className="w-full" />
                </div>
              </div>
            </div>

            <ModalErrorBand message={error} onDismiss={() => setError(null)} />

            <div className="modal-footer">
              <Button variant="ghost" onClick={handleClose} disabled={saving}>{t('common.cancel')}</Button>
              <Button color="primary" onClick={() => { void handlePay(); }} disabled={saving || !canSubmit}>
                {t('fundFees.payAction')}
              </Button>
            </div>
          </>
        ) : result && (
          <ActionDoneView
            headline={t('fundFees.paidHeadline')}
            contractCode={result.bill_code}
            stateTransition={{ from: t('fundFees.status_OPEN'), to: t('fundFees.status_PAID'), toColor: 'success' }}
            detailRows={[
              { label: t('fundFees.payTotal'), value: fmtCurrency(result.total), emphasis: true },
              { label: t('fundFees.payee'), value: result.payee?.name ?? '—' },
              { label: t('fundFees.paidDate'), value: <DateTime value={result.paid_date} showTime={false} /> },
              ...(result.reference ? [{ label: t('fundFees.reference'), value: result.reference }] : []),
              ...(result.payout_bill_code ? [{ label: t('fundFees.payoutBill'), value: result.payout_bill_code }] : []),
              ...fundPaySlipDoneRows(slip, t),
            ]}
            extras={(
              <div className="flex flex-col gap-3">
                <FundPaySlipFailedNotice slip={slip} />
                {/* The slip can be added now even if none was staged. */}
                {result.payment_id != null && (
                  <div className="flex flex-col gap-1">
                    <span className="text-sm font-medium">{t('fundPaySlip.label')}</span>
                    <FundPaymentEvidence paymentId={result.payment_id} />
                  </div>
                )}
              </div>
            )}
            onClose={forceClose}
          />
        )}
      </Modal>

      <Modal open={confirmClose} onClose={() => setConfirmClose(false)} maxWidth="24rem" width="100%" ariaLabel={t('common.unsavedChanges')}>
        <div className="modal-header"><h2 className="modal-title">{t('common.unsavedChanges')}</h2></div>
        <div className="modal-content"><p>{t('common.unsavedChangesMessage')}</p></div>
        <div className="modal-footer">
          <Button variant="ghost" onClick={() => setConfirmClose(false)}>{t('common.cancel')}</Button>
          <Button color="danger" onClick={forceClose}>{t('common.discard')}</Button>
        </div>
      </Modal>
    </>
  );
}
