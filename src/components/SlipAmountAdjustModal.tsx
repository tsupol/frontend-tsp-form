// Change a pending slip's amount before it is approved (UI 178,
// fn_payment_submission_adjust_amount). Three steps: type the amount and a
// reason → the database checks it and returns before → after and the text the
// customer will get (p_preview) → save. Saving only changes the slip's amount:
// the slip stays waiting and the reviewer still presses อนุมัติ.
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { Modal, Button, TextArea, FormErrorMessage, IconText } from 'tsp-form';
import { AlertTriangle, CheckCircle, Info, ArrowRight, MessageSquare } from 'lucide-react';
import { apiClient, ApiError } from '../lib/api';
import { translateApiError } from '../lib/apiErrors';
import { fmtCurrency } from '../lib/format';
import { ActionDoneView } from '../pages/contracts/ActionDoneView';
import { ModalErrorBand } from './ModalErrorBand';
import { CurrencyInput } from './CurrencyInput';
import { DetailLine } from './DetailLine';
import { SlipActionSummary } from './SlipActionSummary';
import { SlipPictureBox } from './SlipPictureBox';
import type { SubmissionRow } from './SubmissionReviewPanel';

export interface SlipAdjustResult {
  submission_id: number;
  code_display: string | null;
  status: string;
  customer_amount: number;
  old_amount: number;
  amount: number;
  ocr_amount: number | null;
  ocr_amount_match: boolean | null;
  amount_adjusted: boolean;
  can_adjust_amount: boolean;
  adjust_count: number;
  preview: boolean;
  customer_chat_text: string | null;
  customer_chat_message_id: number | null;
}

/** Refresh every list a slip row lives in (the slip page, the contract chat). */
export function invalidateSlipRows(queryClient: QueryClient, contractId?: number | null) {
  void queryClient.invalidateQueries({ queryKey: ['payment-submissions'] });
  void queryClient.invalidateQueries({ queryKey: contractId != null ? ['chat-thread-submissions', contractId] : ['chat-thread-submissions'] });
}

type FieldError = { field: 'amount' | 'reason'; message: string } | null;

export function SlipAmountAdjustModal({ open, row: rowProp, onClose }: {
  open: boolean;
  row: SubmissionRow | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const lastRow = useRef<SubmissionRow | null>(rowProp);
  if (rowProp) lastRow.current = rowProp;
  const row = rowProp ?? lastRow.current;

  const [view, setView] = useState<'form' | 'confirm' | 'done'>('form');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [fieldError, setFieldError] = useState<FieldError>(null);
  const [preview, setPreview] = useState<SlipAdjustResult | null>(null);
  const [result, setResult] = useState<SlipAdjustResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const amountRef = useRef<HTMLInputElement>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (open) {
      setView('form'); setAmount(''); setReason(''); setFieldError(null);
      setPreview(null); setResult(null); setError(null); setBusy(false);
    }
  }, [open]);

  const dirty = view !== 'done' && (amount !== '' || reason.trim() !== '');
  const forceClose = () => { setConfirmClose(false); onClose(); };
  const handleClose = () => {
    if (busy) return;
    if (dirty) { setConfirmClose(true); return; }
    forceClose();
  };

  // What each error means for this window (178 §6).
  const showError = (err: unknown) => {
    if (!(err instanceof ApiError)) { setError(t('common.error')); return; }
    const text = translateApiError(err, t) || err.message;
    switch (err.code) {
      case 'SALE.VALIDATION.REASON_REQUIRED':
        setView('form'); setFieldError({ field: 'reason', message: text }); return;
      case 'SALE.VALIDATION.AMOUNT_MUST_BE_POSITIVE':
        setView('form'); setFieldError({ field: 'amount', message: text }); return;
      case 'SALE.VALIDATION.SLIP_AMOUNT_UNCHANGED':
        setView('form');
        setFieldError({ field: 'amount', message: t('slipAdjust.unchanged', { amount: fmtCurrency(Number(err.messageParams?.amount ?? row?.amount ?? 0)) }) });
        return;
      case 'SALE.STATE.SLIP_AMOUNT_NOT_ADJUSTABLE': {
        // The slip changed while the window was open: say how, and fetch the row
        // again so the button goes away by itself.
        const block = String(err.messageParams?.block_code ?? '');
        setError(block ? t(`slipAdjust.block_${block}`, { defaultValue: text }) : text);
        invalidateSlipRows(queryClient, row?.contract_id);
        return;
      }
      case 'SALE.NOT_FOUND.SUBMISSION':
        setError(text); invalidateSlipRows(queryClient, row?.contract_id); return;
      default:
        setError(text);
    }
  };

  const call = async (isPreview: boolean) => {
    if (!row) return;
    const value = Number(amount);
    if (!amount || !(value > 0)) { setFieldError({ field: 'amount', message: t('slipAdjust.amountRequired') }); amountRef.current?.focus(); return; }
    if (!reason.trim()) { setFieldError({ field: 'reason', message: t('slipAdjust.reasonRequired') }); reasonRef.current?.focus(); return; }
    setBusy(true);
    setError(null);
    setFieldError(null);
    try {
      // The amount sent is always what the reviewer typed — never a value the
      // preview returned (178 §7).
      const body: Record<string, unknown> = { p_submission_id: row.id, p_new_amount: value, p_reason: reason.trim() };
      if (isPreview) body.p_preview = true;
      const res = await apiClient.rpc<SlipAdjustResult>('fn_payment_submission_adjust_amount', body);
      if (isPreview) { setPreview(res); setView('confirm'); }
      else { setResult(res); setView('done'); invalidateSlipRows(queryClient, row.contract_id); }
    } catch (err) {
      showError(err);
    } finally {
      setBusy(false);
    }
  };

  const slipCode = row?.code_display ?? (row ? `#${row.id}` : '');
  const customerAmount = row?.customer_amount ?? row?.amount ?? null;

  const matchLine = (r: SlipAdjustResult) => r.ocr_amount_match === true ? (
    <IconText className="text-xs text-success-fg" startIcon={<CheckCircle />}>
      {t('slipAdjust.matchesOcr', { amount: r.ocr_amount != null ? fmtCurrency(r.ocr_amount) : '—' })}
    </IconText>
  ) : r.ocr_amount_match === false ? (
    <IconText className="text-xs text-warning-fg" startIcon={<AlertTriangle />}>
      {t('slipAdjust.differsFromOcr', { amount: r.ocr_amount != null ? fmtCurrency(r.ocr_amount) : '—' })}
    </IconText>
  ) : null;

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="30rem" width="100%" ariaLabel={t('slipAdjust.title')}>
        <div className="flex flex-col overflow-hidden" style={{ maxHeight: '90dvh' }}>
          <div className="modal-header">
            <h2 className="modal-title">{view === 'confirm' ? t('slipAdjust.confirmTitle') : t('slipAdjust.title')}</h2>
            <button type="button" className="modal-close-btn" onClick={handleClose} aria-label="Close">×</button>
          </div>
          {view === 'done' && result ? (
            <ActionDoneView
              headline={t('slipAdjust.done')}
              contractCode={slipCode}
              detailRows={[
                { label: t('slipAdjust.before'), value: fmtCurrency(result.old_amount) },
                { label: t('slipAdjust.after'), value: fmtCurrency(result.amount), emphasis: true },
                { label: t('slipAdjust.customerAmount'), value: fmtCurrency(result.customer_amount) },
              ]}
              extras={(
                <div className="space-y-2">
                  <IconText className="text-xs text-subtle" startIcon={<MessageSquare />}>{t('slipAdjust.doneChatSent')}</IconText>
                  <div className="alert alert-info">
                    <Info size={16} />
                    <div className="alert-description text-xs">{t('slipAdjust.doneNotApproved')}</div>
                  </div>
                </div>
              )}
              onClose={forceClose}
            />
          ) : view === 'confirm' && preview ? (
            <>
              <div className="modal-content min-w-0">
                <div className="flex flex-col gap-4 text-sm min-w-0">
                  {/* The record box (UBI: code bold on the first line), then the
                      change set large — the one thing being approved: old value
                      (muted, not struck through — Ton: a strike makes the
                      number unreadable), arrow, new value. */}
                  <div className="rounded-md bg-surface border border-line overflow-hidden" data-testid="slip-adjust-before-after">
                    <div className="px-4 pt-3 pb-3.5 flex flex-col gap-2.5">
                      <span className="font-semibold">{slipCode}</span>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span className="text-xl text-subtle tabular-nums">{fmtCurrency(preview.old_amount)}</span>
                        <ArrowRight size={18} className="text-subtle shrink-0" />
                        <span className="text-2xl font-semibold tabular-nums">{fmtCurrency(preview.amount)}</span>
                      </div>
                      {matchLine(preview)}
                    </div>
                    <div className="px-4 py-2.5 border-t border-line flex flex-col gap-1.5">
                      <DetailLine label={t('slipAdjust.customerAmount')}>
                        <span className="tabular-nums">{fmtCurrency(preview.customer_amount)}</span>
                      </DetailLine>
                      <DetailLine label={t('slipAdjust.reason')}>
                        <span className="break-words min-w-0">{reason.trim()}</span>
                      </DetailLine>
                    </div>
                  </div>
                  {/* What the customer will read, drawn as it will sit in the
                      contract chat (the staff bubble of ChatThreadPanel). */}
                  {preview.customer_chat_text && (
                    <div className="flex flex-col gap-1.5">
                      <IconText className="text-xs text-subtle" startIcon={<MessageSquare />}>{t('slipAdjust.chatPreview')}</IconText>
                      <div className="rounded-md bg-surface-shallow px-3 py-3 flex flex-col items-end">
                        <div
                          className="max-w-[90%] rounded-2xl px-3 py-2 text-sm whitespace-pre-wrap break-words bg-primary text-primary-contrast"
                          data-testid="slip-adjust-chat-text"
                        >
                          {preview.customer_chat_text}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
              <ModalErrorBand message={error} onDismiss={() => setError(null)} />
              <div className="modal-footer">
                <Button variant="ghost" size="sm" onClick={() => { setView('form'); setError(null); }} disabled={busy}>{t('slipAdjust.back')}</Button>
                <Button color="primary" size="sm" onClick={() => void call(false)} disabled={busy} data-testid="slip-adjust-save">
                  {busy ? t('common.loading') : t('slipAdjust.save')}
                </Button>
              </div>
            </>
          ) : (
            <>
              <div className="modal-content min-w-0">
                <div className="form-grid gap-3 pb-0">
                  {row && <SlipActionSummary row={row} />}
                  <div className="grid grid-cols-2 gap-3 text-sm">
                    <div>
                      <div className="text-xs text-subtle">{t('slipAdjust.customerAmount')}</div>
                      <div className="tabular-nums">{customerAmount != null ? fmtCurrency(customerAmount) : '—'}</div>
                    </div>
                    <div>
                      <div className="text-xs text-subtle">{t('slipAdjust.ocrAmount')}</div>
                      {/* mig 1937: the system finished but read no amount — say so,
                          never a 0 or a dash that looks like a figure. */}
                      {row?.ocr_amount != null
                        ? <div className="tabular-nums">{fmtCurrency(row.ocr_amount)}</div>
                        : <div className="text-warning-fg" data-testid="slip-adjust-ocr-unreadable">{t('slipAdjust.ocrUnreadable')}</div>}
                    </div>
                  </div>
                  {/* The picture is what the new amount is read from. */}
                  <SlipPictureBox submissionId={row?.id ?? null} className="h-48" />
                  <div className="flex flex-col">
                    <label className="form-label">{t('slipAdjust.newAmount')} <span className="text-danger-fg">*</span></label>
                    {/* Left empty on purpose: never filled from what the system read (178 §7). */}
                    <CurrencyInput
                      ref={amountRef}
                      value={amount}
                      onChange={(raw: string) => { setAmount(raw); if (fieldError?.field === 'amount') setFieldError(null); }}
                      disabled={busy}
                      error={fieldError?.field === 'amount'}
                      className="w-full"
                      data-testid="slip-adjust-amount"
                    />
                    {fieldError?.field === 'amount' && <FormErrorMessage error={{ message: fieldError.message }} />}
                  </div>
                  <div className="flex flex-col">
                    <div className="flex items-center justify-between gap-2">
                      <label className="form-label">{t('slipAdjust.reason')} <span className="text-danger-fg">*</span></label>
                      <Button
                        variant="ghost" size="xs" disabled={busy}
                        onClick={() => { setReason(t('slipAdjust.reasonShortcut')); if (fieldError?.field === 'reason') setFieldError(null); }}
                      >
                        {t('slipAdjust.reasonShortcut')}
                      </Button>
                    </div>
                    <TextArea
                      ref={reasonRef}
                      value={reason}
                      onChange={(e) => { setReason(e.target.value); if (e.target.value.trim() && fieldError?.field === 'reason') setFieldError(null); }}
                      rows={2}
                      disabled={busy}
                      error={fieldError?.field === 'reason'}
                      data-testid="slip-adjust-reason"
                    />
                    {fieldError?.field === 'reason' && <FormErrorMessage error={{ message: fieldError.message }} />}
                  </div>
                  <div className="flex flex-col gap-1.5">
                    {/* A long sentence: wraps (IconText is nowrap by default, which
                        pushed the window into a sideways scroll). */}
                    <IconText className="text-xs text-subtle whitespace-normal items-start" startIcon={<Info />}>{t('slipAdjust.mismatchMayBeIntended')}</IconText>
                    <IconText className="text-xs text-subtle" startIcon={<MessageSquare />}>{t('slipAdjust.customerWillBeTold')}</IconText>
                  </div>
                </div>
              </div>
              <ModalErrorBand message={error} onDismiss={() => setError(null)} />
              <div className="modal-footer">
                <Button variant="ghost" size="sm" onClick={handleClose} disabled={busy}>{t('common.cancel')}</Button>
                <Button color="primary" size="sm" onClick={() => void call(true)} disabled={busy} data-testid="slip-adjust-preview">
                  {busy ? t('common.loading') : t('slipAdjust.check')}
                </Button>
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
