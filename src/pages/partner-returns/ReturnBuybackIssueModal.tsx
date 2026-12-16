// "ออกใบคืนเครื่องให้ร้าน" — the shop buys the device back at the price it sold
// it to the fund (mig 2011), plus or minus an adjustment (mig 2015).
//
// The adjustment is one signed number: negative = taken off for the shop (a
// damaged device), positive = the shop pays more. The user picks a direction
// and types a positive amount, so nobody has to type a minus sign. Any
// adjustment needs a reason.
//
// Price before the first issue comes from `buyback_preview` (mig 2022): the
// same price and account the button will use. The live "shop pays" figure is
// that price plus the typed adjustment — allowed by the work order as a preview
// before the press; the done step shows the backend's `buyback_amount`.
//
// The pay-to account is the fund's company account the shop transfers into
// (mig 2020), picked with the same field the buyback-paid dialog uses.
//
// Re-issuing with a different amount or account wipes what the shop recorded
// as paid (`shop_record_cleared`), so the form warns when there is such a record.

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Button, RadioGroup, TextArea } from 'tsp-form';
import { AlertTriangle, Info } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { fmtCurrency, formatEntityCode } from '../../lib/format';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { CurrencyInput } from '../../components/CurrencyInput';
import { FundAccountField } from '../../components/FundAccountField';
import { useFundAccountChoice } from '../../hooks/useFundAccountChoice';
import { ActionDoneView } from '../contracts/ActionDoneView';
import { usePartnerReturnInvalidate } from './usePartnerReturns';
import type {
  PartnerReturnActionsResponse, PartnerReturnDetail, PayToAccount, ReturnBuybackIssueResult,
} from './partnerReturnTypes';

const MIN_REASON = 3;

type Direction = 'NONE' | 'DOWN' | 'UP';

/** "KBANK 111-1-11111-1 · DEV กองทุน A" style, from the backend's own fields. */
export function fmtPayTo(a: PayToAccount): string {
  return [a.bank_name ?? a.bank_code, a.account_number, a.account_name].filter(Boolean).join(' · ');
}

/** "−500" / "+300" — the sign the backend stores, written for people. */
export function fmtAdjustment(value: number): string {
  if (value === 0) return '0';
  return `${value < 0 ? '−' : '+'}${fmtCurrency(Math.abs(value))}`;
}

interface Props {
  open: boolean;
  detail: PartnerReturnDetail | null;
  actions: PartnerReturnActionsResponse | null;
  onClose: () => void;
}

export function ReturnBuybackIssueModal({ open, detail, actions, onClose }: Props) {
  const { t } = useTranslation();
  const invalidate = usePartnerReturnInvalidate();

  const issued = actions?.buyback_issued_at != null;
  const price = actions?.buyback_list_amount ?? actions?.buyback_preview?.buyback_list_amount ?? null;
  const account = useFundAccountChoice(detail?.company_id ?? null);
  const { reset: resetAccount, setAccountId } = account;

  const [view, setView] = useState<'form' | 'done'>('form');
  const [direction, setDirection] = useState<Direction>('NONE');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ReturnBuybackIssueResult | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [initial, setInitial] = useState({ direction: 'NONE' as Direction, amount: '', reason: '', accountId: '' });
  // Frozen at open: after the press the actions refetch says "issued", and the
  // title must not flip to "change the adjustment" on the done step.
  const [reissue, setReissue] = useState(false);

  // A re-issue opens on the adjustment that is on the document now.
  useEffect(() => {
    if (!open) return;
    const adj = actions?.buyback_adjustment ?? 0;
    const start = {
      direction: (adj < 0 ? 'DOWN' : adj > 0 ? 'UP' : 'NONE') as Direction,
      amount: adj ? String(Math.abs(adj)) : '',
      reason: actions?.buyback_adjustment_reason ?? '',
      // The account on the request now, else the one the backend would pick.
      accountId: String(actions?.buyback_bank_account_id
        ?? actions?.buyback_preview?.default_pay_to_account?.bank_account_id ?? ''),
    };
    resetAccount();
    if (start.accountId) setAccountId(start.accountId);
    setInitial(start);
    setReissue(issued);
    setView('form');
    setDirection(start.direction);
    setAmount(start.amount);
    setReason(start.reason);
    setNote('');
    setSaving(false);
    setError(null);
    setResult(null);
    setConfirmClose(false);
    // Only on open: the actions query refetching mid-edit must not reset the form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, resetAccount, setAccountId]);

  const typed = Number(amount) || 0;
  const adjustment = direction === 'DOWN' ? -typed : direction === 'UP' ? typed : 0;
  const payable = price != null ? price + adjustment : null;
  const reasonNeeded = adjustment !== 0;
  const reasonShort = reasonNeeded && reason.trim().length < MIN_REASON;
  const amountMissing = direction !== 'NONE' && typed <= 0;
  const nothingLeft = payable != null && payable <= 0;
  const canSubmit = !!detail && !amountMissing && !reasonShort && !nothingLeft && !!account.accountId;

  const dirty = direction !== initial.direction || amount !== initial.amount
    || reason !== initial.reason || !!note.trim()
    || (!!initial.accountId && account.accountId !== initial.accountId);

  const forceClose = () => { setConfirmClose(false); onClose(); };
  const handleClose = () => {
    if (view === 'done') { forceClose(); return; }
    if (dirty) { setConfirmClose(true); return; }
    forceClose();
  };

  const handleSave = async () => {
    if (!detail || !canSubmit) return;
    setSaving(true);
    setError(null);
    try {
      const res = await apiClient.rpc<ReturnBuybackIssueResult>('fn_partner_return_buyback_issue', {
        p_return_id: detail.return_id,
        p_adjustment: adjustment,
        p_adjustment_reason: reasonNeeded ? reason.trim() : null,
        p_note: note.trim() || null,
        p_bank_account_id: account.accountId ? Number(account.accountId) : null,
      });
      setResult(res);
      setView('done');
      invalidate(detail.return_id);
    } catch (err) {
      setError(err instanceof ApiError ? translateApiError(err, t) : String(err));
    } finally {
      setSaving(false);
    }
  };

  const title = reissue ? t('partnerReturn.buybackReissueTitle') : t('partnerReturn.action_BUYBACK_ISSUE');

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="32rem" width="100%" ariaLabel={title}>
        <div className="modal-header">
          <h2 className="modal-title">{title}</h2>
          <button type="button" className="modal-close-btn" onClick={handleClose}>&times;</button>
        </div>

        {view === 'form' ? (
          <>
            <div className="modal-content min-w-0">
              <div className="px-3 py-2.5 rounded-md bg-surface border border-line">
                <div className="entity-code text-sm">{detail?.return_code ?? ''}</div>
                <div className="text-xs text-subtle mt-0.5">
                  {detail?.branch_name}
                  {detail?.device_code && <> · <span className="entity-code">{detail.device_code}</span></>}
                  {detail?.contract_code && <> · <span className="entity-code">{formatEntityCode(detail.contract_code)}</span></>}
                </div>
              </div>

              {reissue && actions?.shop_paid_at && (
                <div className="alert alert-warning mt-3">
                  <AlertTriangle size={16} className="shrink-0" />
                  <span>{t('partnerReturn.buybackReissueClearsShop')}</span>
                </div>
              )}

              {/* The figures, top to bottom the way the shop's bill reads. */}
              <div className="mt-3 rounded-md border border-line px-3 py-2 text-sm flex flex-col gap-1.5">
                <div className="flex items-baseline gap-2">
                  <span className="text-subtle flex-1">{t('partnerReturn.buybackListAmount')}</span>
                  <span className="tabular-nums">{fmtCurrency(price)}</span>
                </div>
                {adjustment !== 0 && (
                  <div className="flex items-baseline gap-2">
                    <span className="text-subtle flex-1">{t('partnerReturn.buybackAdjustment')}</span>
                    <span className="tabular-nums">{fmtAdjustment(adjustment)}</span>
                  </div>
                )}
                <div className="flex items-baseline gap-2 border-t border-line pt-1.5">
                  <span className="font-medium flex-1">{t('partnerReturn.buybackShopPays')}</span>
                  <b className={`tabular-nums ${nothingLeft ? 'text-danger-fg' : ''}`}>{fmtCurrency(payable)}</b>
                </div>
              </div>

              <div className="form-grid pb-0 mt-4">
                <div className="flex flex-col">
                  <label className="form-label">{t('partnerReturn.buybackAdjustmentLabel')}</label>
                  <RadioGroup<Direction>
                    name="buyback-adjustment"
                    value={direction}
                    onChange={v => { setDirection(v); if (v === 'NONE') setAmount(''); setError(null); }}
                    options={[
                      { value: 'NONE', label: t('partnerReturn.adjustNone') },
                      { value: 'DOWN', label: t('partnerReturn.adjustDown') },
                      { value: 'UP', label: t('partnerReturn.adjustUp') },
                    ]}
                    className="flex flex-col gap-2"
                  />
                </div>

                {direction !== 'NONE' && (
                  <>
                    <div className="flex flex-col">
                      <label className="form-label">{t('partnerReturn.adjustAmount')}</label>
                      <CurrencyInput
                        value={amount}
                        onChange={(raw: string) => { setAmount(raw); setError(null); }}
                        className="w-full"
                        error={nothingLeft}
                      />
                      {nothingLeft && (
                        <span className="text-xs text-danger-fg mt-1">{t('partnerReturn.adjustTooMuch')}</span>
                      )}
                    </div>
                    <div className="flex flex-col">
                      <label className="form-label">{t('partnerReturn.adjustReason')}</label>
                      <TextArea
                        value={reason}
                        onChange={e => setReason(e.target.value)}
                        rows={2}
                        className="w-full"
                        placeholder={t('partnerReturn.adjustReasonPlaceholder')}
                      />
                    </div>
                  </>
                )}

                <FundAccountField choice={account} label={t('partnerReturn.payToAccount')} disabled={saving} />

                <div className="flex flex-col">
                  <label className="form-label">{t('partnerReturn.note')}</label>
                  <TextArea value={note} onChange={e => setNote(e.target.value)} rows={2} className="w-full" />
                </div>
              </div>
            </div>

            <ModalErrorBand message={error} onDismiss={() => setError(null)} />

            <div className="modal-footer">
              <Button variant="ghost" onClick={handleClose} disabled={saving}>{t('common.cancel')}</Button>
              <Button
                color="primary"
                onClick={() => { void handleSave(); }}
                disabled={saving || !canSubmit}
                data-action="BUYBACK_ISSUE"
                data-blocked-reason={saving ? 'in_flight' : !canSubmit ? 'incomplete' : undefined}
              >
                {title}
              </Button>
            </div>
          </>
        ) : result && (
          <ActionDoneView
            headline={reissue ? t('partnerReturn.buybackReissuedHeadline') : t('partnerReturn.buybackIssuedHeadline')}
            contractCode={result.return_code}
            detailRows={[
              { label: t('partnerReturn.buybackListAmount'), value: fmtCurrency(result.buyback_list_amount) },
              ...(result.buyback_adjustment
                ? [{
                    label: t('partnerReturn.buybackAdjustment'),
                    value: `${fmtAdjustment(result.buyback_adjustment)}${result.buyback_adjustment_reason ? ` · ${result.buyback_adjustment_reason}` : ''}`,
                  }]
                : []),
              { label: t('partnerReturn.buybackShopPays'), value: fmtCurrency(result.buyback_amount), emphasis: true },
              ...(result.pay_to_account
                ? [{ label: t('partnerReturn.payToAccount'), value: fmtPayTo(result.pay_to_account) }]
                : []),
              ...(result.payout_bill_code
                ? [{ label: t('partnerReturn.buybackSoldBill'), value: result.payout_bill_code }]
                : []),
            ]}
            extras={(
              <div className="flex flex-col gap-2">
                {result.shop_record_cleared && (
                  <div className="alert alert-warning">
                    <AlertTriangle size={16} className="shrink-0" />
                    <span>{t('partnerReturn.buybackShopRecordCleared')}</span>
                  </div>
                )}
                <div className="alert alert-info">
                  <Info size={16} className="shrink-0" />
                  <span>{t('partnerReturn.buybackIssuedNext')}</span>
                </div>
              </div>
            )}
            onClose={forceClose}
          />
        )}
      </Modal>

      <Modal
        open={confirmClose}
        onClose={() => setConfirmClose(false)}
        maxWidth="24rem"
        width="100%"
        ariaLabel={t('common.unsavedChanges')}
      >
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
