import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Button, TextArea } from 'tsp-form';
import { Loader2 } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { ActionDoneView, type ActionDoneStateTransition } from '../contracts/ActionDoneView';
import { translateApiError } from '../../lib/apiErrors';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { LegalLockNote } from './LegalLockNote';
import { legalLockMove } from './legalLockMove';

/* Reusable note-driven repo action. Covers the actions whose only input is a note:
   REPO_ADD_NOTE, LEGAL_FINISH, LEGAL_RETURN_TO_REPO, REPO_REVERT_ACTIVE.
   Each config decides the RPC, i18n key stem, whether the note is required, and an
   optional state transition badge for the done view. */

export interface NoteActionConfig {
  rpc: string;
  keyStem: string;              // repo.<stem>.title / .noteLabel / .done_headline ...
  noteRequired: boolean;
  /** The backend decides per person whether a note is needed (and how long): never marked
   *  optional here; a minimum is learned from its refusal. */
  noteByServer?: boolean;
  tone?: 'success' | 'warning' | 'danger' | 'neutral';
  transition?: ActionDoneStateTransition;
  confirmColor?: 'primary' | 'danger' | 'warning';
}

const MIN_NOTE_LEN = 10;

function apiErr(err: unknown, t: ReturnType<typeof useTranslation>['t']): string {
  if (err instanceof ApiError) {
    return translateApiError(err, t)
      || err.message;
  }
  return err instanceof Error ? err.message : String(err);
}

export function RepoNoteActionModal({ open, config, contractId, contractCode, onClose, onSuccess }: {
  open: boolean;
  config: NoteActionConfig | null;
  contractId: number | null;
  contractCode: string;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const { t } = useTranslation();
  const [view, setView] = useState<'form' | 'done'>('form');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  // A minimum the backend asked for (CORE.VALIDATION.REASON_REQUIRED · params.min_length),
  // learned from its refusal — never a number written here (mig 1680: the repo team must
  // give a reason, the collector and shop manager need not).
  const [serverMin, setServerMin] = useState<number | null>(null);

  useEffect(() => {
    if (open) {
      setView('form');
      setNote('');
      setError('');
      setSubmitting(false);
      setConfirmClose(false);
      setServerMin(null);
    }
  }, [open]);

  const stem = config?.keyStem ?? '';
  const noteLen = note.trim().length;
  const isDirty = noteLen > 0;
  const minLen = config?.noteRequired ? MIN_NOTE_LEN : serverMin;
  const noteOk = config ? (minLen == null || noteLen >= minLen) : false;
  const canSubmit = !!config && noteOk && !submitting;

  const forceClose = () => { setConfirmClose(false); onClose(); };
  const handleClose = () => {
    if (view === 'done') { forceClose(); return; }
    if (isDirty) { setConfirmClose(true); return; }
    forceClose();
  };

  const handleConfirm = async () => {
    if (!canSubmit || !config || contractId == null) return;
    setSubmitting(true);
    setError('');
    try {
      await apiClient.rpc(config.rpc, {
        p_contract_id: contractId,
        p_note: note.trim() || null,
      });
      setView('done');
      onSuccess();
    } catch (err) {
      const min = err instanceof ApiError && err.code === 'CORE.VALIDATION.REASON_REQUIRED' ? err.messageParams?.min_length : null;
      if (typeof min === 'number') {
        setServerMin(min);
        setError(t('repo.reasonMinLength', { min }));
      } else {
        setError(apiErr(err, t));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="30rem" width="100%" ariaLabel={stem ? t(`repo.${stem}.title`) : undefined}>
        <div className="flex flex-col overflow-hidden" style={{ maxHeight: '90dvh' }}>
          <div className="modal-header">
            <h2 className="modal-title">{stem && t(`repo.${stem}.title`)}</h2>
            <button type="button" className="modal-close-btn" onClick={handleClose} aria-label={t('common.close')}>×</button>
          </div>

          {view === 'done' && config ? (
            <ActionDoneView
              headline={t(`repo.${stem}.done_headline`)}
              contractCode={contractCode}
              tone={config.tone ?? 'success'}
              // The config holds status codes; the badges show their names.
              stateTransition={config.transition && {
                ...config.transition,
                from: t(`repo.status.${config.transition.from}`, { defaultValue: config.transition.from }),
                to: t(`repo.status.${config.transition.to}`, { defaultValue: config.transition.to }),
              }}
              onClose={forceClose}
            />
          ) : config ? (
            <>
              <div className="modal-content flex flex-col gap-4">
                <div className="px-3 py-2.5 rounded-md bg-surface border border-line">
                  <div className="font-medium text-sm">{contractCode}</div>
                  <div className="text-xs text-subtle mt-0.5">{t(`repo.${stem}.intro`)}</div>
                </div>

                <LegalLockNote move={legalLockMove(config.transition?.from, config.transition?.to)} />

                <div className="flex flex-col">
                  <label className="form-label">
                    {t(`repo.${stem}.noteLabel`)}
                    {!config.noteRequired && !config.noteByServer && <span className="text-subtler font-normal"> ({t('common.optional')})</span>}
                  </label>
                  <TextArea
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    rows={3}
                    placeholder={t(`repo.${stem}.notePlaceholder`)}
                  />
                  {minLen != null && (
                    <div className="text-[11px] text-subtle mt-1">
                      {t('repo.noteHint', { min: minLen, count: noteLen })}
                    </div>
                  )}
                </div>

              </div>

              <ModalErrorBand message={error} />
              <div className="modal-footer">
                <Button variant="outline" onClick={handleClose}>{t('common.cancel')}</Button>
                <Button
                  color={config.confirmColor ?? 'primary'}
                  disabled={!canSubmit}
                  startIcon={submitting ? <Loader2 size={16} className="animate-spin" /> : undefined}
                  onClick={handleConfirm}
                >
                  {submitting ? t('common.loading') : t(`repo.${stem}.confirm`)}
                </Button>
              </div>
            </>
          ) : null}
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
