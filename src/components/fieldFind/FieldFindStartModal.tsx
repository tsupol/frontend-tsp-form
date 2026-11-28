// The start window of ติดตามแบบไม่มีเสียง / ติดตามแบบมีเสียง (nnf-mdm 518 · 521).
//
// Both buttons open it. One press locks a customer's phone, so it always asks first.
// The user may type the lock-screen sentence and a phone number (both optional: blank =
// the system's own), and the box below shows exactly what the device will show — the
// three lines of fn_field_find_preview, never composed here (518 §2: the old screen put
// the shop's number in its sample after another number had been typed).
//
// The overdue gate is the preview's `not_overdue_action`, never role or days worked out
// here (521 §5): CONFIRM = a big red "no overdue" warning and the confirm flag on start;
// REFUSED = the start button is off and says why, before anyone presses it.

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Badge, Button, FormErrorMessage, Modal, TextArea } from 'tsp-form';
import { AlertTriangle, Loader2, Phone, Smartphone, Volume2, VolumeX } from 'lucide-react';
import { ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { formatTel } from '../../lib/format';
import { PhoneInput } from '../PhoneInput';
import { ModalErrorBand } from '../ModalErrorBand';
import { ActionDoneView } from '../../pages/contracts/ActionDoneView';
import {
  fetchFieldFindPreview, fieldFindStart,
  type FieldFindMode, type FieldFindStartResult, type FieldFindTarget,
} from './fieldFindApi';

/** Re-ask the preview once the user stops typing (518 §2: not on every key). */
const PREVIEW_DEBOUNCE_MS = 400;

export function FieldFindStartModal({ open, mode, target, onClose, onStarted }: {
  open: boolean;
  mode: FieldFindMode;
  target: FieldFindTarget;
  onClose: () => void;
  /** After a job started — the panel refreshes its status. */
  onStarted: (sent: FieldFindStartResult) => void;
}) {
  const { t } = useTranslation();

  const [view, setView] = useState<'form' | 'done'>('form');
  const [phone, setPhone] = useState('');
  const [message, setMessage] = useState('');
  const [typed, setTyped] = useState({ phone: '', message: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tooLong, setTooLong] = useState<{ length: number; max_length: number } | null>(null);
  const [sent, setSent] = useState<FieldFindStartResult | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);

  // The mode outlives `open` through the close animation.
  const lastMode = useRef(mode);
  if (open) lastMode.current = mode;
  const shownMode = lastMode.current;

  useEffect(() => {
    if (!open) return;
    setView('form');
    setPhone('');
    setMessage('');
    setTyped({ phone: '', message: '' });
    setBusy(false);
    setError(null);
    setTooLong(null);
    setSent(null);
    setConfirmClose(false);
  }, [open]);

  useEffect(() => {
    const id = setTimeout(() => setTyped({ phone, message }), PREVIEW_DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [phone, message]);

  const targetKey = 'contractId' in target ? `c${target.contractId}` : `a${target.assetId}`;
  const { data: preview, isFetching: previewLoading, error: previewError, refetch: refetchPreview } = useQuery({
    queryKey: ['field-find-preview', targetKey, typed.phone, typed.message],
    queryFn: () => fetchFieldFindPreview(target, typed.phone, typed.message),
    enabled: open && view === 'form',
    // A device elsewhere — read fresh every time the window opens (mdm-guide rule 1).
    staleTime: 0,
    placeholderData: (prev) => prev,
    retry: false,
  });

  // A too-long message comes back from the preview as an error, under the box (518 §4).
  useEffect(() => {
    if (previewError instanceof ApiError && previewError.code.toUpperCase() === 'MDM.VALIDATION.FIELD_FIND_MESSAGE_TOO_LONG') {
      const p = (previewError.messageParams ?? {}) as { length?: number; max_length?: number };
      setTooLong({ length: p.length ?? 0, max_length: p.max_length ?? 0 });
    } else if (!previewError) {
      setTooLong(null);
    }
  }, [previewError]);

  const maxChars = preview?.max_message_chars;
  const action = preview?.not_overdue_action ?? 'NONE';
  const settled = typed.phone === phone && typed.message === message && !previewLoading;
  const phoneOk = phone.length === 0 || phone.length >= 9;
  const canStart = !!preview && settled && preview.can_start && action !== 'REFUSED'
    && phoneOk && !tooLong && !busy;

  const isDirty = phone.length > 0 || message.trim().length > 0;
  const forceClose = () => { setConfirmClose(false); onClose(); };
  const handleClose = () => {
    if (busy) return;
    if (view === 'form' && isDirty) { setConfirmClose(true); return; }
    forceClose();
  };

  const start = async () => {
    if (!canStart || !preview) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fieldFindStart(target, shownMode, phone, message, action === 'CONFIRM');
      setSent(res);
      setView('done');
      onStarted(res);
    } catch (err) {
      const code = err instanceof ApiError ? err.code.toUpperCase() : '';
      const p = (err instanceof ApiError ? err.messageParams ?? {} : {}) as { can_confirm?: boolean };
      if (code === 'MDM.STATE.FIELD_FIND_NOT_OVERDUE' && p.can_confirm) {
        // The overdue state moved while the window was open — ask again; the preview
        // now answers CONFIRM and the warning shows (521 §4).
        await refetchPreview();
      } else if (code === 'MDM.STATE.FIELD_FIND_NOT_OVERDUE') {
        // The backend's own Thai sentence for this one (521 §4).
        setError(err instanceof ApiError ? err.message : String(err));
      } else {
        setError(translateApiError(err, t));
      }
    } finally {
      setBusy(false);
    }
  };

  const ModeIcon = shownMode === 'FIND_SOUND' ? Volume2 : VolumeX;
  const title = shownMode === 'FIND_SOUND' ? t('fieldFind.startSound') : t('fieldFind.startSilent');

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="34rem" width="100%" ariaLabel={title}>
        <div className="flex flex-col overflow-hidden" style={{ maxHeight: '90dvh' }}>
          <div className="modal-header">
            <h2 className="modal-title flex items-center gap-2">
              <ModeIcon size={18} className="text-danger-fg" />{title}
            </h2>
            <button type="button" className="modal-close-btn" onClick={handleClose} aria-label="Close">×</button>
          </div>

          {view === 'done' ? (
            <ActionDoneView
              headline={t('fieldFind.done')}
              contractCode={sent?.footnote ?? ''}
              tone="warning"
              detailRows={[
                { label: t('fieldFind.lockScreen'), value: sent?.message ?? '—' },
                ...(sent?.phone_number ? [{ label: t('fieldFind.phoneShort'), value: formatTel(sent.phone_number) }] : []),
              ]}
              extras={<span className="text-xs text-subtle">{t('fieldFind.doneHint')}</span>}
              onClose={forceClose}
            />
          ) : (
            <>
              <div className="modal-content flex flex-col gap-4 min-w-0 [&>*]:shrink-0">
                <p className="text-sm">
                  {shownMode === 'FIND_SOUND' ? t('fieldFind.confirm.sound') : t('fieldFind.confirm.silent')}
                </p>

                <div className="flex flex-col">
                  <div className="flex items-baseline justify-between gap-2">
                    <label className="form-label mb-1">{t('fieldFind.message')}</label>
                    {maxChars != null && (
                      <span className="text-xs text-subtle tabular-nums">
                        {message.trim() ? (preview?.message_length ?? message.trim().length) : 0}/{maxChars}
                      </span>
                    )}
                  </div>
                  <TextArea
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    rows={2}
                    className="w-full"
                    error={!!tooLong}
                    maxLength={maxChars}
                    placeholder={preview?.system_message}
                    data-testid="field-find-message"
                  />
                  {tooLong ? (
                    <FormErrorMessage error={{ message: t('fieldFind.messageTooLong', { max: tooLong.max_length, length: tooLong.length }) }} />
                  ) : (
                    <div className="text-xs text-subtle mt-1">{t('fieldFind.messageHint')}</div>
                  )}
                </div>

                <div className="flex flex-col">
                  <label className="form-label mb-1">{t('fieldFind.phone')}</label>
                  <PhoneInput value={phone} onChange={(raw) => setPhone(raw)} size="sm" className="w-full max-w-60"
                    placeholder={preview?.system_phone_number ? formatTel(preview.system_phone_number) : undefined}
                    data-testid="field-find-phone" />
                  <div className="text-xs text-subtle mt-1">
                    {preview?.system_phone_number
                      ? t('fieldFind.phoneHintNumber', { phone: formatTel(preview.system_phone_number) })
                      : t('fieldFind.phoneHint')}
                  </div>
                </div>

                {/* What the device will show — the preview's three lines as sent, nothing added. */}
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center gap-2 text-xs text-subtle">
                    <Smartphone size={13} />{t('fieldFind.previewTitle')}
                    {previewLoading && <Loader2 size={12} className="animate-spin" />}
                  </div>
                  <div className={`rounded-md bg-surface border border-line px-3 py-2.5 text-sm flex flex-col gap-1 break-words transition-opacity ${settled ? '' : 'opacity-60'}`}
                    data-testid="field-find-preview">
                    {preview ? (
                      <>
                        <span className="flex items-start gap-2">
                          <span className="flex-1 min-w-0">{preview.message}</span>
                          {preview.message_is_manual && <Badge size="xs" color="default">{t('fieldFind.typed')}</Badge>}
                        </span>
                        {preview.phone_number ? (
                          <span className="flex items-center gap-2">
                            <Phone size={13} className="text-subtle shrink-0" />
                            <span className="tabular-nums">{formatTel(preview.phone_number)}</span>
                            {preview.phone_is_manual && <Badge size="xs" color="default">{t('fieldFind.typed')}</Badge>}
                          </span>
                        ) : (
                          <span className="text-danger-fg text-xs">{t('fieldFind.noPhone')}</span>
                        )}
                        {preview.footnote && <span className="text-xs text-subtle">{preview.footnote}</span>}
                      </>
                    ) : previewError && !tooLong ? (
                      <span className="text-danger-fg text-xs">{translateApiError(previewError, t)}</span>
                    ) : (
                      <span className="h-[3.75rem]" />
                    )}
                  </div>
                </div>

                {/* 521: a company admin may press it on a contract with nothing overdue —
                    the warning has to stop them first. */}
                {action === 'CONFIRM' && (
                  <div className="alert alert-danger" data-testid="field-find-not-overdue">
                    <AlertTriangle size={20} />
                    <div className="flex flex-col">
                      <div className="alert-title text-base">
                        {preview?.overdue_days != null
                          ? t('fieldFind.notOverdue.title', { days: preview.overdue_days })
                          : t('fieldFind.notOverdue.titleNoDays')}
                      </div>
                      <div className="alert-description">{t('fieldFind.notOverdue.body')}</div>
                    </div>
                  </div>
                )}
                {action === 'REFUSED' && (
                  <div className="alert alert-warning" data-testid="field-find-refused">
                    <AlertTriangle size={16} />
                    <div className="alert-description">
                      {t('fieldFind.notOverdue.refused', { days: preview?.overdue_days ?? 0, min: preview?.min_overdue_days ?? 0 })}
                    </div>
                  </div>
                )}
              </div>

              <ModalErrorBand message={error} onDismiss={() => setError(null)} />

              <div className="modal-footer">
                <Button variant="outline" onClick={handleClose} disabled={busy}>{t('common.cancel')}</Button>
                <Button
                  color="danger"
                  variant={shownMode === 'FIND_SOUND' ? undefined : 'outline'}
                  startIcon={busy ? <Loader2 className="animate-spin" /> : <ModeIcon />}
                  disabled={!canStart}
                  onClick={start}
                  data-action={shownMode === 'FIND_SOUND' ? 'FIELD_FIND_CONFIRM_SOUND' : 'FIELD_FIND_CONFIRM'}
                  data-blocked-reason={action === 'REFUSED' ? 'NOT_OVERDUE' : preview && !preview.can_start ? 'NO_PHONE' : undefined}
                >
                  {action === 'CONFIRM' ? t('fieldFind.confirm.goNotOverdue') : t('fieldFind.confirm.go')}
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
          <Button variant="ghost" onClick={() => setConfirmClose(false)}>{t('common.cancel')}</Button>
          <Button color="danger" onClick={forceClose}>{t('common.discard')}</Button>
        </div>
      </Modal>
    </>
  );
}
