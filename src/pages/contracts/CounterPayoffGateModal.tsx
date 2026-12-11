// The counter payoff gate (UI_FEEDBACK/2026-12-11_IMPLEMENT_counter_payment_payoff_gate_1950,
// mig 1950). Recording a counter payment whose amount could pay the contract off
// answers SALE.STATE.PAYMENT_COVERS_PAYOFF; this box then sets the two ways side
// by side — ปิดจบ with its discount, or รับเป็นค่างวด leaving the customer owing —
// in the same look and words as the slip approve gate (SlipApproveGateModal), so
// staff meet one box at both places. Every figure comes from the error's params;
// the box works none out. It records nothing itself: the pay window re-sends its
// own request with the reason and shows the result on its own done step.
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, FormErrorMessage, Modal, TextArea } from 'tsp-form';
import { fmtCurrency } from '../../lib/format';

const REASON_MAX = 300;

/** `params` of SALE.STATE.PAYMENT_COVERS_PAYOFF, and `payoff_gate_passed` of a
 *  payment that went through the gate with a reason (mig 1950 §6). */
export interface CounterPayoffGate {
  amount: number;
  gross_remaining: number;
  count_unpaid: number;
  residue_if_paid: number;
  payoff_discount: number;
  payoff_net: number;
  payoff_discount_needs_approval: boolean;
  payoff_allowed_for_me: boolean;
  payoff_mode?: string;
  payoff_discount_max?: number;
  next_step_code?: string;
}

function Line({ label, value, sub }: { label: React.ReactNode; value?: string; sub?: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 px-3 py-2">
      <span className="min-w-0">
        {label}
        {sub && <span className="block text-xs text-subtle">{sub}</span>}
      </span>
      {value != null && <span className="tabular-nums text-right shrink-0">{value}</span>}
    </div>
  );
}

export function CounterPayoffGateModal({ open, gate: gateProp, contractCode, busy, onClose, onGoPayoff, onAcceptInstallment }: {
  open: boolean;
  gate: CounterPayoffGate | null;
  contractCode: string;
  /** The pay window's request with the reason is on its way. */
  busy: boolean;
  /** Back to the pay window, its values kept, nothing recorded. */
  onClose: () => void;
  /** ไปปิดจบ — the host closes the pay window and opens the payoff window. */
  onGoPayoff: () => void;
  /** รับเป็นค่างวดปกติ with the typed reason (trimmed, never empty). */
  onAcceptInstallment: (reason: string) => void;
}) {
  const { t } = useTranslation();
  // Keep the figures on screen while the box animates out.
  const last = useRef<CounterPayoffGate | null>(gateProp);
  if (gateProp) last.current = gateProp;
  const gate = gateProp ?? last.current;

  const [reason, setReason] = useState('');
  const [reasonMissing, setReasonMissing] = useState(false);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const [confirmClose, setConfirmClose] = useState(false);

  useEffect(() => {
    if (open) { setReason(''); setReasonMissing(false); setConfirmClose(false); }
  }, [open]);

  const canGoPayoff = gate?.payoff_allowed_for_me === true;
  const dirty = reason.trim() !== '';

  const handleClose = () => {
    if (busy) return;
    if (dirty) { setConfirmClose(true); return; }
    onClose();
  };

  const accept = () => {
    const text = reason.trim();
    // Pressable without a reason: pressing says so at the field.
    if (!text) { setReasonMissing(true); reasonRef.current?.focus(); return; }
    onAcceptInstallment(text);
  };

  const installmentButton = (
    <Button variant="outline" size="sm" onClick={accept} disabled={busy} data-testid="counter-payoff-gate-installment">
      {busy ? t('common.loading') : t('paymentSubmissions.gateAcceptInstallment')}
    </Button>
  );

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="30rem" width="100%" ariaLabel={t('contract.payInstallment_title')}>
        <div className="flex flex-col overflow-hidden" style={{ maxHeight: '90dvh' }} data-testid="counter-payoff-gate">
          <div className="modal-header">
            <h2 className="modal-title">{t('contract.payInstallment_title')}</h2>
            <button type="button" className="modal-close-btn" onClick={handleClose} aria-label="Close">×</button>
          </div>
          <div className="modal-content min-w-0">
            {gate && (
              <div className="form-grid gap-3">
                <div className="px-3 py-2.5 rounded-md bg-surface border border-line">
                  <div className="font-medium text-sm">{contractCode}</div>
                  <div className="text-xs text-subtle">
                    {t('contract.payInstallmentGate_summary', {
                      amount: fmtCurrency(gate.amount),
                      remaining: fmtCurrency(gate.gross_remaining),
                      count: gate.count_unpaid,
                    })}
                  </div>
                </div>

                <div>
                  <div className="text-sm font-medium mb-1.5">{t('contract.payInstallmentGate_heading')}</div>
                  <div className="rounded-md border border-line divide-y divide-line text-sm">
                    <Line
                      label={t('paymentSubmissions.gatePayoff')}
                      value={t('paymentSubmissions.gateDiscount', { amount: fmtCurrency(gate.payoff_discount) })}
                      sub={
                        <>
                          {t('contract.payInstallmentGate_payoffNet', { amount: fmtCurrency(gate.payoff_net) })}
                          {gate.payoff_discount_needs_approval && (
                            <span className="block">{t('contract.payInstallmentGate_needsApproval')}</span>
                          )}
                        </>
                      }
                    />
                    <Line
                      label={t('paymentSubmissions.gateInstallment')}
                      value={t('paymentSubmissions.gateOwes', { amount: fmtCurrency(gate.residue_if_paid) })}
                    />
                  </div>
                </div>

                {!canGoPayoff && (
                  <div className="alert alert-info" data-testid="counter-payoff-gate-no-payoff">
                    <div className="alert-description text-xs">{t('paymentSubmissions.gateNoPayoffRight')}</div>
                  </div>
                )}

                <div className="flex flex-col">
                  <label className="form-label">{t('paymentSubmissions.gateReasonLabel')} <span className="text-danger-fg">*</span></label>
                  <TextArea
                    ref={reasonRef}
                    value={reason}
                    maxLength={REASON_MAX}
                    onChange={(e) => { setReason(e.target.value); if (e.target.value.trim()) setReasonMissing(false); }}
                    rows={2}
                    disabled={busy}
                    placeholder={t('paymentSubmissions.gateReasonPlaceholder')}
                    error={reasonMissing}
                  />
                  <div className="flex items-start gap-2">
                    <div className="flex-1 min-w-0">
                      {reasonMissing && <FormErrorMessage error={{ message: t('paymentSubmissions.gateReasonRequired') }} />}
                    </div>
                    <span className="text-xs text-subtler tabular-nums shrink-0 mt-0.5">{reason.length}/{REASON_MAX}</span>
                  </div>
                </div>
              </div>
            )}
          </div>
          <div className="modal-footer">
            {canGoPayoff ? (
              <>
                <Button variant="ghost" size="sm" onClick={handleClose} disabled={busy}>{t('common.cancel')}</Button>
                {installmentButton}
                <Button color="primary" size="sm" onClick={onGoPayoff} disabled={busy} data-testid="counter-payoff-gate-payoff">
                  {t('paymentSubmissions.gateGoPayoff')}
                </Button>
              </>
            ) : (
              <>
                {installmentButton}
                <Button color="primary" size="sm" onClick={handleClose} disabled={busy}>{t('common.cancel')}</Button>
              </>
            )}
          </div>
        </div>
      </Modal>

      <Modal open={confirmClose} onClose={() => setConfirmClose(false)} maxWidth="24rem" width="100%">
        <div className="modal-header"><h2 className="modal-title">{t('common.unsavedChanges')}</h2></div>
        <div className="modal-content"><p>{t('common.unsavedChangesMessage')}</p></div>
        <div className="modal-footer">
          <Button variant="ghost" size="sm" onClick={() => setConfirmClose(false)}>{t('common.cancel')}</Button>
          <Button color="danger" size="sm" onClick={() => { setConfirmClose(false); onClose(); }}>{t('common.discard')}</Button>
        </div>
      </Modal>
    </>
  );
}
