// บันทึกความคืบหน้างานกฎหมาย — ops_legal_log_step (WO 1987 §4.2). Pick what happened from the
// database's list (v_ref_dunning_result · LEGAL_STEP, read every time the window opens: the owner
// adds results later without a code change), add a note if you like. Does NOT change the status:
// finishing is LEGAL_FINISH, sending back is the status buttons.

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Button, TextArea, RadioGroup } from 'tsp-form';
import { Loader2, NotebookPen } from 'lucide-react';
import { ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { ActionDoneView } from '../contracts/ActionDoneView';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { useActionResults } from '../call-center/callCenterApi';
import { legalLogStep } from './repoApi';

/** A result with no translation yet shows its code — never hidden (1987 §2). */
export const legalResultLabel = (t: ReturnType<typeof useTranslation>['t'], code: string) =>
  t(`callCenter.result_code.${code}`, { defaultValue: code });

export function LegalLogStepModal({ open, contractId, contractCode, onClose, onSuccess }: {
  open: boolean;
  contractId: number;
  contractCode: string;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const { t } = useTranslation();
  const results = useActionResults(open ? 'LEGAL_STEP' : null);
  const [view, setView] = useState<'form' | 'done'>('form');
  const [code, setCode] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  // One id per open form: a double press or a retry after a lost answer is logged once
  // (the backend answers deduped:true — that is a success).
  const [clientActionId, setClientActionId] = useState('');
  const [done, setDone] = useState<{ code: string; note: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    setView('form'); setCode(''); setNote(''); setError(null); setSaving(false); setDone(null);
    setClientActionId(crypto.randomUUID());
    // The list is the database's and can change: read it again on every open.
    void results.refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per open
  }, [open]);

  const dirty = view === 'form' && (!!code || note.trim().length > 0);
  const forceClose = () => { setConfirmClose(false); onClose(); };
  const handleClose = () => {
    if (saving) return;
    if (dirty) { setConfirmClose(true); return; }
    forceClose();
  };

  const submit = async () => {
    if (!code) return;
    setSaving(true);
    setError(null);
    try {
      await legalLogStep(contractId, code, note.trim() || null, clientActionId);
      setDone({ code, note: note.trim() });
      setView('done');
      onSuccess();
    } catch (err) {
      setError(translateApiError(err, t) || (err instanceof Error ? err.message : String(err)));
      if (err instanceof ApiError) {
        // The result was switched off meanwhile: read the list again.
        if (err.code === 'OPS.VALIDATION.UNKNOWN_LEGAL_RESULT') { setCode(''); void results.refetch(); }
        // Not waiting for legal any more / grant gone: the buttons behind are stale.
        if (err.httpStatus === 403 || err.httpStatus === 409) onSuccess();
      }
    } finally {
      setSaving(false);
    }
  };

  const options = (results.data ?? []).map((r) => ({ value: r.result_code, label: legalResultLabel(t, r.result_code) }));

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="30rem" width="100%" ariaLabel={t('repoLegal.logStep.title')}>
        <div className="modal-header">
          <h2 className="modal-title inline-flex items-center gap-2"><NotebookPen size={16} />{t('repoLegal.logStep.title')}</h2>
          <button type="button" className="modal-close-btn" onClick={handleClose} aria-label={t('common.close')}>×</button>
        </div>

        {view === 'done' && done ? (
          <ActionDoneView
            headline={t('repoLegal.logStep.done')}
            contractCode={contractCode}
            detailRows={[
              { label: t('repoLegal.logStep.result'), value: legalResultLabel(t, done.code), emphasis: true },
              ...(done.note ? [{ label: t('repoLegal.logStep.note'), value: done.note }] : []),
            ]}
            onClose={forceClose}
          />
        ) : (
          <>
            <div className="modal-content min-w-0 flex flex-col gap-4">
              <div className="px-3 py-2.5 rounded-md bg-surface border border-line">
                <div className="font-medium text-sm">{contractCode}</div>
                <div className="text-xs text-subtle">{t('repoLegal.logStep.intro')}</div>
              </div>
              <div className="flex flex-col gap-1.5">
                <label className="form-label">{t('repoLegal.logStep.result')}<span className="text-danger-fg"> *</span></label>
                {results.isLoading ? (
                  <div className="text-sm text-subtle inline-flex items-center gap-2"><Loader2 size={14} className="animate-spin" />{t('common.loading')}</div>
                ) : results.isError ? (
                  <div className="text-sm text-danger-fg">{t('common.error')}</div>
                ) : (
                  <RadioGroup name="legal-step-result" value={code} onChange={(v) => setCode(v)} options={options} />
                )}
              </div>
              <div className="flex flex-col gap-1.5">
                <label className="form-label">
                  {t('repoLegal.logStep.note')} <span className="text-subtler font-normal">({t('common.optional')})</span>
                </label>
                <TextArea className="w-full" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('repoLegal.logStep.notePlaceholder')} />
              </div>
            </div>
            <ModalErrorBand message={error} onDismiss={() => setError(null)} />
            <div className="modal-footer">
              <Button variant="ghost" onClick={handleClose} disabled={saving}>{t('common.cancel')}</Button>
              <Button
                color="primary"
                disabled={!code || saving}
                startIcon={saving ? <Loader2 size={16} className="animate-spin" /> : <NotebookPen size={16} />}
                onClick={submit}
              >
                {t('repoLegal.logStep.confirm')}
              </Button>
            </div>
          </>
        )}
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
