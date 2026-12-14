// The approve gate (UI_FEEDBACK/2026-12-09_IMPLEMENT_slip_approve_payoff_gate_1930,
// mig 1930). Pressing อนุมัติ on a slip that could pay the contract off does not
// approve at once: this box sets the two ways side by side — ปิดจบ with its
// discount, or รับเป็นค่างวด leaving the customer owing — and the installment way
// needs a reason the staff member types. Every figure comes from the slip's payoff
// preview; the box works none out. Approving here ends on the box's own done step,
// like the reject box.
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, FormErrorMessage, Modal, TextArea } from 'tsp-form';
import { ApiError } from '../lib/api';
import { fmtCurrency } from '../lib/format';
import { translateApiError } from '../lib/apiErrors';
import { ActionDoneView } from '../pages/contracts/ActionDoneView';
import { ModalErrorBand } from './ModalErrorBand';
import { SlipActionSummary, ContractLink } from './SlipActionSummary';
import type { SubmissionRow } from './SubmissionReviewPanel';
import type { PayoffPreview } from './SlipPayoff';

const REASON_MAX = 300;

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

/** "สลิปนี้ปิดจบได้" in figures: the payoff way(s) with their discount, and what
 *  the customer still owes if the slips go in as installments. The approve box
 *  asks with it; the slip panel's action sheet shows it opened. */
export function PayoffChoiceLines({ preview }: { preview: PayoffPreview }) {
  const { t } = useTranslation();
  const gate = preview.approve_gate;
  const options = preview.insurance_choice_required ? preview.insurance_options ?? null : null;
  const payoffWays = options
    ? (['use', 'keep'] as const).filter(k => options[k].verdict !== 'BLOCKED')
    : null;
  const multi = (gate?.slip_count ?? 1) > 1;
  return (
    <div className="rounded-md border border-line divide-y divide-line text-sm">
      {payoffWays ? (
        <>
          {payoffWays.map(k => (
            <Line
              key={k}
              label={t(`paymentSubmissions.gatePayoff_${k === 'use' ? 'USE' : 'KEEP'}`)}
              value={t('paymentSubmissions.gateDiscount', { amount: fmtCurrency(options![k].implied_discount) })}
            />
          ))}
          <div className="px-3 py-1.5 text-xs text-subtle">{t('paymentSubmissions.gatePayoffChooseLater')}</div>
        </>
      ) : (
        <Line
          label={t('paymentSubmissions.gatePayoff')}
          value={t('paymentSubmissions.gateDiscount', { amount: fmtCurrency(preview.implied_discount) })}
        />
      )}
      {/* Only when approving as an installment leaves the customer owing (mig 1930). */}
      {gate?.required && (
        <Line
          label={t('paymentSubmissions.gateInstallment')}
          value={t('paymentSubmissions.gateOwes', { amount: fmtCurrency(gate.residue_if_all_approved) })}
          sub={multi ? t('paymentSubmissions.gateInstallmentMulti', {
            count: gate.slip_count, total: fmtCurrency(gate.slips_total),
            amount: fmtCurrency(gate.residue_if_all_approved),
          }) : undefined}
        />
      )}
    </div>
  );
}

export function SlipApproveGateModal({
  open, row: rowProp, preview: previewProp, onClose, onGoPayoff, approve, guardDay, onStale, onFinished, onMustSplit,
}: {
  open: boolean;
  row: SubmissionRow | null;
  preview: PayoffPreview | undefined;
  onClose: () => void;
  /** ไปปิดจบ — close this box and open the payoff window, no way picked. */
  onGoPayoff: () => void;
  /** Approves as an installment with the reason (the panel's account and branch);
   *  throws the API error. */
  approve: (reason: string) => Promise<{ billDayNote: string | null; gatePassed: boolean }>;
  /** The checks the panel's อนุมัติ asks first: the typed amount (UI 64 §5.1b),
   *  then the bill day. */
  guardDay: (run: () => void) => void;
  /** Someone else reviewed the slip meanwhile: the host says so and refreshes. */
  onStale: (message: string) => void;
  /** The done step was closed — the slip changed. */
  onFinished: () => void;
  /** SALE.STATE.SLIP_MUST_SPLIT (mig 2002): a damage bill must be paid first — the
   *  host reads the slip again and opens the split box. */
  onMustSplit: () => void;
}) {
  const { t } = useTranslation();
  const lastRow = useRef<SubmissionRow | null>(rowProp);
  if (rowProp) lastRow.current = rowProp;
  const row = rowProp ?? lastRow.current;
  const lastPreview = useRef<PayoffPreview | undefined>(previewProp);
  if (previewProp) lastPreview.current = previewProp;
  const preview = previewProp ?? lastPreview.current;

  const [view, setView] = useState<'form' | 'done'>('form');
  const [doneNote, setDoneNote] = useState<string | null>(null);
  // What the done step says, fixed at the press: the preview refetches after it.
  const [doneGate, setDoneGate] = useState<{ passed: boolean; owes: number | null } | null>(null);
  const [reason, setReason] = useState('');
  const [reasonMissing, setReasonMissing] = useState(false);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // SALE.STATE.PAYOFF_BILL_OPEN on the press: an open counter payoff bill — the
  // installment way is a dead end, only ไปปิดจบ is left.
  const [billOpenSeen, setBillOpenSeen] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);

  useEffect(() => {
    if (open) {
      setView('form'); setDoneNote(null); setDoneGate(null); setReason(''); setReasonMissing(false);
      setBusy(false); setError(null); setBillOpenSeen(false);
    }
    // Reset on open only: after the approve the slip leaves the host's list and
    // its row turns null — resetting then would hide the done step.
  }, [open]);

  const gate = preview?.approve_gate;
  const canGoPayoff = preview?.payoff_allowed_for_me === true;
  const options = preview?.insurance_choice_required ? preview.insurance_options ?? null : null;
  // A payoff bill already opened at the counter for this contract (top level, or on
  // either insurance way): approving as an installment would be refused.
  const counterBill = preview?.payoff_bill
    ?? (options?.use.adopt_bill_id != null ? options.use.payoff_bill : null)
    ?? (options?.keep.adopt_bill_id != null ? options.keep.payoff_bill : null);
  const allowsInstallment = !counterBill && !billOpenSeen;

  const dirty = view === 'form' && reason.trim() !== '';
  const forceClose = () => {
    setConfirmClose(false);
    const finished = view === 'done';
    onClose();
    if (finished) onFinished();
  };
  const handleClose = () => {
    if (busy) return;
    if (dirty) { setConfirmClose(true); return; }
    forceClose();
  };

  const run = async (text: string) => {
    setBusy(true);
    setError(null);
    const owes = gate?.residue_if_all_approved ?? null;
    try {
      const res = await approve(text);
      setDoneNote(res.billDayNote);
      setDoneGate({ passed: res.gatePassed, owes });
      setView('done');
    } catch (err) {
      const translated = translateApiError(err, t);
      if (err instanceof ApiError && (err.code === 'CORE.CONFLICT.ALREADY_REVIEWED' || err.code === 'SALE.STATE.PAYOFF_SLIP_LOCKED')) {
        onClose();
        onStale(translated || err.message);
        return;
      }
      if (err instanceof ApiError && err.code === 'SALE.STATE.SLIP_MUST_SPLIT') { onMustSplit(); return; }
      if (err instanceof ApiError && err.code === 'SALE.STATE.PAYOFF_BILL_OPEN') setBillOpenSeen(true);
      if (err instanceof ApiError && err.code === 'SALE.STATE.SLIP_COVERS_PAYOFF') {
        setReasonMissing(true);
        reasonRef.current?.focus();
      }
      setError(translated || t('common.error'));
    } finally {
      setBusy(false);
    }
  };

  const acceptAsInstallment = () => {
    const text = reason.trim();
    // Pressable without a reason: pressing says so at the field.
    if (!text) { setReasonMissing(true); reasonRef.current?.focus(); return; }
    guardDay(() => { void run(text); });
  };

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="30rem" width="100%" ariaLabel={t('paymentSubmissions.gateTitle')}>
        <div className="flex flex-col overflow-hidden" style={{ maxHeight: '90dvh' }} data-testid="slip-approve-gate">
          <div className="modal-header">
            <h2 className="modal-title">{t('paymentSubmissions.gateTitle')}</h2>
            <button type="button" className="modal-close-btn" onClick={handleClose} aria-label="Close">×</button>
          </div>
          {view === 'done' ? (
            <ActionDoneView
              // Not gated any more when pressed = an ordinary approve, no reason kept.
              headline={doneGate?.passed ? t('paymentSubmissions.gateDoneHeadline') : t('paymentSubmissions.approveSuccess')}
              contractCode={row?.code_display ?? (row ? `#${row.id}` : '')}
              stateTransition={{
                from: t('paymentSubmissions.status_PENDING_REVIEW'),
                to: t('paymentSubmissions.status_APPROVED'),
                fromColor: 'warning',
                toColor: 'success',
              }}
              detailRows={[
                { label: t('paymentSubmissions.contract'), value: row ? <ContractLink row={row} onNavigate={forceClose} /> : '—' },
                ...(doneGate?.passed ? [
                  ...(doneGate.owes != null ? [{ label: t('paymentSubmissions.gateOwesLabel'), value: fmtCurrency(doneGate.owes) }] : []),
                  { label: t('paymentSubmissions.gateReasonLabel'), value: reason.trim() },
                ] : []),
              ]}
              extras={doneNote ? <div className="text-xs text-subtle">{doneNote}</div> : undefined}
              onClose={forceClose}
            />
          ) : (
            <>
              <div className="modal-content min-w-0">
                <div className="form-grid gap-3">
                  {row && <SlipActionSummary row={row} />}

                  {preview && gate && (
                    <div>
                      <div className="text-sm font-medium mb-1.5">{t('paymentSubmissions.gateHeading')}</div>
                      <PayoffChoiceLines preview={preview} />
                    </div>
                  )}

                  {counterBill && (
                    <div className="alert alert-info">
                      <div className="alert-description text-xs">
                        {t('paymentSubmissions.gateCounterBill', { code: counterBill.code_display })}
                      </div>
                    </div>
                  )}
                  {!canGoPayoff && (
                    <div className="alert alert-info" data-testid="slip-approve-gate-no-payoff">
                      <div className="alert-description text-xs">{t('paymentSubmissions.gateNoPayoffRight')}</div>
                    </div>
                  )}

                  {allowsInstallment && (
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
                  )}
                </div>
              </div>
              <ModalErrorBand message={error} onDismiss={() => setError(null)} />
              <div className="modal-footer">
                {canGoPayoff ? (
                  <>
                    <Button variant="ghost" size="sm" onClick={handleClose} disabled={busy}>{t('common.cancel')}</Button>
                    {allowsInstallment && (
                      <Button variant="outline" size="sm" onClick={acceptAsInstallment} disabled={busy} data-testid="slip-approve-gate-installment">
                        {busy ? t('common.loading') : t('paymentSubmissions.gateAcceptInstallment')}
                      </Button>
                    )}
                    <Button color="primary" size="sm" onClick={onGoPayoff} disabled={busy} data-testid="slip-approve-gate-payoff">
                      {t('paymentSubmissions.gateGoPayoff')}
                    </Button>
                  </>
                ) : (
                  <>
                    {allowsInstallment && (
                      <Button variant="outline" size="sm" onClick={acceptAsInstallment} disabled={busy} data-testid="slip-approve-gate-installment">
                        {busy ? t('common.loading') : t('paymentSubmissions.gateAcceptInstallment')}
                      </Button>
                    )}
                    <Button color="primary" size="sm" onClick={handleClose} disabled={busy}>{t('common.cancel')}</Button>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </Modal>

      <Modal open={confirmClose} onClose={() => setConfirmClose(false)} maxWidth="24rem" width="100%">
        <div className="modal-header"><h2 className="modal-title">{t('common.unsavedChanges')}</h2></div>
        <div className="modal-content"><p>{t('common.unsavedChangesMessage')}</p></div>
        <div className="modal-footer">
          <Button variant="ghost" size="sm" onClick={() => setConfirmClose(false)}>{t('common.cancel')}</Button>
          <Button color="danger" size="sm" onClick={forceClose}>{t('common.discard')}</Button>
        </div>
      </Modal>
    </>
  );
}
