// ออกหนังสือบอกเลิกสัญญาและเรียกคืนทรัพย์ (UI_SUMMARY/170).
//
// Three steps in one window:
//   form    — tick the breaches (each with the date it happened, except
//             OVERDUE: the system works out the overdue installments) + one
//             note of at most 200 characters, required for MISUSE.
//   preview — the notice as a SAMPLE PDF (nothing saved, no number) and the
//             chat message the customer will get. Issuing is only reachable
//             from here: the work order forbids issuing without a preview.
//   done    — the TN number. Issuing already sent the chat to the customer;
//             the paper still has to be printed and sent by EMS.
//
// Issuing takes a real TN number the moment it is pressed, so the button is
// disabled while the request runs. Nothing about the contract's state or money
// changes — that is the owner's decision, not an omission.
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Modal, Button, LabeledCheckbox, TextArea } from 'tsp-form';
import { Loader2, Eye, ArrowLeft, Send, Printer, Copy, Check } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { toLocalDateStr, formatDateTime } from '../../lib/format';
import {
  beMediaTerminationPreviewPdf, beMediaTerminationPdf, openPdfInNewTab, BeMediaError,
  type TerminationReasonInput,
} from '../../lib/beMedia';
import { DatePicker } from '../../components/DatePicker';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { PdfCanvasViewer } from '../../components/PdfCanvasViewer';
import { ActionDoneView } from './ActionDoneView';

export const TERMINATION_REASONS = [
  'ASSET_WITH_OTHERS', 'NOT_PRESENTED', 'MISSED_APPOINTMENT', 'UNREACHABLE', 'MISUSE', 'OVERDUE',
] as const;
export type TerminationReason = (typeof TERMINATION_REASONS)[number];
const NO_DATE: TerminationReason = 'OVERDUE';
export const NOTE_MAX = 200;

interface IssueResult {
  notice_id: number;
  code_display: string;
  chat_message_id: number | null;
  chat_text: string | null;
  return_by_chat: string | null;
}

type Picks = Record<TerminationReason, { on: boolean; date: Date | null }>;
const emptyPicks = (): Picks =>
  Object.fromEntries(TERMINATION_REASONS.map(r => [r, { on: false, date: null }])) as Picks;

export function IssueTerminationNoticeModal({
  open, onClose, contractId, contractCode,
}: {
  open: boolean;
  onClose: () => void;
  contractId: number;
  contractCode: string | null;
}) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const [view, setView] = useState<'form' | 'preview' | 'done'>('form');
  const [picks, setPicks] = useState<Picks>(emptyPicks);
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [chatText, setChatText] = useState<string | null>(null);
  const [issuing, setIssuing] = useState(false);
  const [result, setResult] = useState<IssueResult | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    setView('form');
    setPicks(emptyPicks());
    setNote('');
    setTried(false);
    setError(null);
    setChatText(null);
    setResult(null);
    setConfirmClose(false);
    setCopied(false);
  }, [open]);

  useEffect(() => () => { if (pdfUrl) URL.revokeObjectURL(pdfUrl); }, [pdfUrl]);
  useEffect(() => { if (!open) setPdfUrl(null); }, [open]);

  const today = useMemo(() => { const d = new Date(); d.setHours(23, 59, 59, 999); return d; }, [open]);
  const ticked = TERMINATION_REASONS.filter(r => picks[r].on);
  const noteTrim = note.trim();

  // Field checks, shown under each field only after the first press.
  const missingDate = (r: TerminationReason) => picks[r].on && r !== NO_DATE && !picks[r].date;
  const noteMissing = picks.MISUSE.on && !noteTrim;
  const formValid = ticked.length > 0 && !ticked.some(missingDate) && !noteMissing && note.length <= NOTE_MAX;
  const dirty = ticked.length > 0 || note.length > 0;

  // ISO dates in the Gregorian calendar whatever the device's calendar is —
  // toLocalDateStr reads the Date's own fields.
  const reasonsPayload = (): TerminationReasonInput[] =>
    ticked.map(r => (r === NO_DATE ? { code: r } : { code: r, occurred_on: toLocalDateStr(picks[r].date) }));

  const reasonLabel = (code: unknown) =>
    typeof code === 'string' ? t(`termination.reason.${code}`, { defaultValue: code }) : '';

  const errText = (err: unknown): string => {
    if (err instanceof BeMediaError) {
      return t(err.code, {
        ns: 'apiErrors',
        defaultValue: t('termination.failed'),
        reason: reasonLabel(err.params?.reason),
      });
    }
    if (err instanceof ApiError) {
      const reason = reasonLabel(err.messageParams?.reason);
      const viaCode = err.code ? t(err.code, { ns: 'apiErrors', defaultValue: '', reason }) : '';
      return viaCode || translateApiError(err, t) || err.message;
    }
    return err instanceof Error ? err.message : String(err);
  };

  const showPreview = async () => {
    setTried(true);
    setError(null);
    if (!formValid) return;
    setLoadingPreview(true);
    try {
      const reasons = reasonsPayload();
      const [blob, data] = await Promise.all([
        beMediaTerminationPreviewPdf(contractId, reasons, noteTrim || null),
        apiClient.rpc<{ chat_text: string | null }>('fn_contract_termination_notice_preview', {
          p_contract_id: contractId, p_reasons: reasons, p_note: noteTrim || null,
        }),
      ]);
      setPdfUrl(URL.createObjectURL(blob));
      setChatText(data?.chat_text ?? null);
      setView('preview');
    } catch (err) {
      setError(errText(err));
    } finally {
      setLoadingPreview(false);
    }
  };

  const issue = async () => {
    if (issuing) return;
    setIssuing(true);
    setError(null);
    try {
      const res = await apiClient.rpc<IssueResult>('fn_contract_termination_notice_issue', {
        p_contract_id: contractId, p_reasons: reasonsPayload(), p_note: noteTrim || null,
      });
      setResult(res);
      setView('done');
      qc.invalidateQueries({ queryKey: ['contract-termination-notices', contractId] });
      qc.invalidateQueries({ queryKey: ['contract-chat'] });
    } catch (err) {
      setError(errText(err));
    } finally {
      setIssuing(false);
    }
  };

  const forceClose = () => { setConfirmClose(false); onClose(); };
  const handleClose = () => {
    if (issuing) return;
    if (view !== 'done' && dirty) { setConfirmClose(true); return; }
    forceClose();
  };

  const copyChat = async (text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* clipboard blocked */ }
  };

  const isPreview = view === 'preview' && !!pdfUrl;
  const fmtDay = (iso: string | null) => (iso ? formatDateTime(iso, i18n.language, false) : '—');

  return (
    <>
      <Modal
        open={open}
        onClose={handleClose}
        width="100%"
        maxWidth={isPreview ? '72rem' : '36rem'}
        height={isPreview ? '100dvh' : undefined}
        maxHeight={isPreview ? '100dvh' : '92dvh'}
        ariaLabel={t('termination.issueTitle')}
      >
        <div className="modal-header">
          <h2 className="modal-title">
            {view === 'preview' ? t('termination.previewTitle') : t('termination.issueTitle')}
            {contractCode && <span className="ml-2 text-sm font-normal text-subtle">{contractCode}</span>}
          </h2>
          <button type="button" className="modal-close-btn" onClick={handleClose} aria-label={t('common.close')}>&times;</button>
        </div>

        {view === 'form' && (
          <>
            <div className="modal-content flex flex-col gap-4">
              <p className="text-sm text-subtle">{t('termination.formHint')}</p>
              <div className="flex flex-col gap-3">
                {TERMINATION_REASONS.map(r => {
                  const p = picks[r];
                  return (
                    <div key={r} className={`rounded-md border px-3 py-2.5 ${p.on ? 'border-primary-fg bg-primary-soft' : 'border-line'}`}>
                      <LabeledCheckbox
                        label={<span className="font-medium">{t(`termination.reason.${r}`)}</span>}
                        checked={p.on}
                        onChange={e => setPicks(prev => ({ ...prev, [r]: { ...prev[r], on: e.target.checked } }))}
                      />
                      {p.on && r !== NO_DATE && (
                        <div className="mt-2 pl-7 flex flex-col gap-1">
                          <label className="text-xs text-subtle">{t(`termination.reasonDate.${r}`)}</label>
                          <div className="max-w-56">
                            <DatePicker
                              value={p.date}
                              onChange={d => setPicks(prev => ({ ...prev, [r]: { ...prev[r], date: d } }))}
                              datePickerProps={{ maxDate: today }}
                              error={tried && missingDate(r)}
                              size="sm"
                            />
                          </div>
                          {tried && missingDate(r) && <span className="text-xs text-danger-fg">{t('termination.dateRequired')}</span>}
                        </div>
                      )}
                      {p.on && r === NO_DATE && (
                        <p className="mt-1 pl-7 text-xs text-subtle">{t('termination.overdueHint')}</p>
                      )}
                    </div>
                  );
                })}
              </div>
              {tried && ticked.length === 0 && (
                <span className="text-xs text-danger-fg -mt-2">{t('termination.reasonRequired')}</span>
              )}

              <div className="flex flex-col gap-1">
                <label className="form-label">
                  {t('termination.note')}
                  {picks.MISUSE.on && <span className="text-danger-fg"> *</span>}
                </label>
                <TextArea
                  value={note}
                  onChange={e => setNote(e.target.value)}
                  maxLength={NOTE_MAX}
                  rows={3}
                  placeholder={picks.MISUSE.on ? t('termination.notePlaceholderMisuse') : t('termination.notePlaceholder')}
                  error={tried && noteMissing}
                  className="w-full"
                />
                <div className="flex text-xs">
                  {tried && noteMissing && <span className="text-danger-fg">{t('termination.noteRequired')}</span>}
                  <span className="ml-auto text-subtle">{note.length} / {NOTE_MAX}</span>
                </div>
              </div>
            </div>
            <ModalErrorBand message={error} onDismiss={() => setError(null)} />
            <div className="modal-footer">
              <Button variant="ghost" onClick={handleClose}>{t('common.cancel')}</Button>
              <Button
                color="primary"
                startIcon={loadingPreview ? <Loader2 size={16} className="animate-spin" /> : <Eye size={16} />}
                onClick={showPreview}
                disabled={loadingPreview}
              >
                {t('termination.toPreview')}
              </Button>
            </div>
          </>
        )}

        {isPreview && (
          <>
            <div className="modal-content flex flex-col gap-3 min-w-0" style={{ padding: 0 }}>
              {chatText && (
                <div className="mx-4 mt-3 rounded-md border border-line bg-surface px-3 py-2.5 flex flex-col gap-1.5">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-subtle">{t('termination.chatWillSend')}</span>
                  </div>
                  <p className="text-sm whitespace-pre-line max-h-32 overflow-auto">{chatText}</p>
                </div>
              )}
              <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
                <PdfCanvasViewer src={pdfUrl!} loadingText={t('common.loading')} />
              </div>
            </div>
            <ModalErrorBand message={error} onDismiss={() => setError(null)} />
            <div className="modal-footer">
              <Button variant="ghost" startIcon={<ArrowLeft size={16} />} onClick={() => { setView('form'); setError(null); }} disabled={issuing} className="mr-auto">
                {t('termination.backToForm')}
              </Button>
              <Button
                color="primary"
                startIcon={issuing ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
                onClick={issue}
                disabled={issuing}
              >
                {issuing ? t('termination.issuing') : t('termination.issue')}
              </Button>
            </div>
          </>
        )}

        {view === 'done' && result && (
          <ActionDoneView
            headline={t('termination.doneHeadline')}
            contractCode={result.code_display}
            detailRows={[
              ...(contractCode ? [{ label: t('termination.contract'), value: contractCode }] : []),
              { label: t('termination.returnBy'), value: fmtDay(result.return_by_chat), emphasis: true },
            ]}
            extras={
              <div className="flex flex-col gap-3">
                <div className="alert alert-info">
                  <div className="alert-description">{t('termination.doneNextStep')}</div>
                </div>
                {result.chat_text && (
                  <div className="rounded-md border border-line bg-surface px-3 py-2.5 flex flex-col gap-1.5">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-subtle">{t('termination.chatSent')}</span>
                      <Button
                        size="xs"
                        variant="ghost"
                        className="ml-auto"
                        startIcon={copied ? <Check size={12} /> : <Copy size={12} />}
                        onClick={() => copyChat(result.chat_text!)}
                      >
                        {copied ? t('common.copied') : t('termination.copyForSms')}
                      </Button>
                    </div>
                    <p className="text-sm whitespace-pre-line max-h-40 overflow-auto">{result.chat_text}</p>
                  </div>
                )}
              </div>
            }
            secondaryAction={{
              label: t('termination.print'),
              startIcon: <Printer size={16} />,
              isNextStep: true,
              onClick: () => { void openPdfInNewTab(() => beMediaTerminationPdf(result.notice_id)); },
            }}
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
