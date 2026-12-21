// Collector: send a contract to the repo team now, or take it back to follow
// up yourself. One modal, two directions (ops_contract_set_status).
// DELIVERY 2026-10-01 §2:
//  · ACTIVE → WAIT_FOR_REPO: reason required, ≥ 10 characters — the repo team
//    reads it. The device & app panel sits in the dialog because it is what the
//    collector decides on.
//  · WAIT_FOR_REPO → ACTIVE: reason optional.
//
// The repo + legal pool's own three moves use the same modal (WO 1987 §4.1, `pool`):
// to the repo team · to legal · back to the collectors. Same RPC; a pool member must
// always give a reason of ≥ 10 characters (mig 1989), whichever way.

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Button, TextArea } from 'tsp-form';
import { Scale, Truck, Undo2 } from 'lucide-react';
import { ActionDoneView } from '../contracts/ActionDoneView';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { DeviceSignalsPanel } from '../../components/DeviceSignalsPanel';
import { ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { LegalLockNote } from '../repo/LegalLockNote';
import { legalLockMove } from '../repo/legalLockMove';
import { setDunningStatus, SEND_TO_REPO_MIN_REASON, type SetDunningStatusResult } from './callCenterApi';

export type SendToRepoDirection = 'send' | 'takeBack';

/** A pool move: where the contract is now and where it goes. */
export interface PoolMove {
  from: string;
  to: 'WAIT_FOR_REPO' | 'WAIT_FOR_LEGAL' | 'ACTIVE';
}

/** The pool's refusal of a collector pulling back what the pool sent (mig 1989) gets the one
 *  sentence the work order asks for, wherever a take-back happens. */
export function setStatusErrorText(err: unknown, t: ReturnType<typeof useTranslation>['t']): string {
  if (err instanceof ApiError && err.code === 'OPS.AUTH.NOT_POOL_MEMBER' && err.messageParams?.set_by === 'POOL') {
    return t('repoLegal.setByPoolError');
  }
  return translateApiError(err, t);
}

export function SendToRepoModal({
  open, direction, pool, contractId, contractCode, onClose, onChanged,
}: {
  open: boolean;
  direction: SendToRepoDirection;
  /** Set = one of the pool's moves; `direction` is then ignored. */
  pool?: PoolMove | null;
  contractId: number;
  contractCode: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const [view, setView] = useState<'form' | 'done'>('form');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SetDunningStatusResult | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);

  useEffect(() => {
    if (open) { setView('form'); setReason(''); setError(null); setResult(null); setSaving(false); }
  }, [open]);

  const fromStatus = pool ? pool.from : direction === 'send' ? 'ACTIVE' : 'WAIT_FOR_REPO';
  const toStatus = pool ? pool.to : direction === 'send' ? 'WAIT_FOR_REPO' : 'ACTIVE';
  const isSend = toStatus !== 'ACTIVE';
  const reasonRequired = !!pool || isSend;
  const trimmed = reason.trim();
  const reasonOk = !reasonRequired || trimmed.length >= SEND_TO_REPO_MIN_REASON;
  const dirty = view === 'form' && trimmed.length > 0;

  const forceClose = () => { setConfirmClose(false); onClose(); };
  const handleClose = () => {
    if (saving) return;
    if (dirty) { setConfirmClose(true); return; }
    forceClose();
  };

  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await setDunningStatus(contractId, toStatus, trimmed || null);
      setResult(res);
      setView('done');
      onChanged();
    } catch (err) {
      setError(setStatusErrorText(err, t));
      // Refused because the contract moved or the user's place did: read the buttons again.
      if (err instanceof ApiError && (err.httpStatus === 403 || err.httpStatus === 409)) onChanged();
    } finally {
      setSaving(false);
    }
  };

  const from = t(`callCenter.dunningStatus.${fromStatus}`, { defaultValue: fromStatus });
  const to = t(`callCenter.dunningStatus.${toStatus}`, { defaultValue: toStatus });
  const Icon = toStatus === 'WAIT_FOR_LEGAL' ? Scale : isSend ? Truck : Undo2;
  // Words: the collector's pair stays as it was; the pool's three have their own.
  const k = pool
    ? { title: `repoLegal.move.${toStatus}.title`, confirm: `repoLegal.move.${toStatus}.confirm`, done: `repoLegal.move.${toStatus}.done`, placeholder: `repoLegal.move.${toStatus}.placeholder` }
    : isSend
      ? { title: 'callCenter.sendToRepo.title', confirm: 'callCenter.sendToRepo.confirm', done: 'callCenter.sendToRepo.sent', placeholder: 'callCenter.sendToRepo.reasonPlaceholder' }
      : { title: 'callCenter.sendToRepo.takeBackTitle', confirm: 'callCenter.sendToRepo.takeBackConfirm', done: 'callCenter.sendToRepo.takenBack', placeholder: 'callCenter.sendToRepo.takeBackPlaceholder' };

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="32rem" width="100%">
        <div className="modal-header">
          <h2 className="modal-title inline-flex items-center gap-2">
            <Icon size={16} />
            {t(k.title)}
          </h2>
          <button type="button" className="modal-close-btn" onClick={handleClose}>×</button>
        </div>

        {view === 'done' && result ? (
          <ActionDoneView
            headline={result.changed ? t(k.done) : t('callCenter.sendToRepo.unchanged')}
            contractCode={contractCode}
            tone={result.changed ? 'success' : 'neutral'}
            stateTransition={result.changed
              ? { from, to, toColor: isSend ? 'info' : 'success' }
              : undefined}
            detailRows={result.status_reason
              ? [{ label: t('callCenter.sendToRepo.reason'), value: result.status_reason }]
              : []}
            onClose={forceClose}
          />
        ) : (
          <>
            <div className="modal-content min-w-0">
              <div className="flex flex-col gap-4">
                <div className="px-3 py-2.5 rounded-md bg-surface border border-line">
                  <div className="font-medium text-sm">{contractCode}</div>
                  <div className="text-xs text-subtle">{from} → {to}</div>
                </div>

                {isSend && <DeviceSignalsPanel contractId={contractId} />}
                <LegalLockNote move={legalLockMove(fromStatus, toStatus)} />

                <div className="flex flex-col gap-1.5">
                  <label className="form-label">
                    {t('callCenter.sendToRepo.reason')}
                    {reasonRequired && <span className="text-danger-fg"> *</span>}
                  </label>
                  <TextArea
                    className="w-full"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder={t(k.placeholder)}
                    rows={3}
                    autoFocus
                  />
                  {reasonRequired && (
                    <div className={`text-xs ${reasonOk ? 'text-subtle' : 'text-subtler'}`}>
                      {t('callCenter.sendToRepo.reasonCount', { n: trimmed.length, min: SEND_TO_REPO_MIN_REASON })}
                    </div>
                  )}
                </div>
                {pool
                  ? <div className="text-xs text-subtle">{t('repoLegal.move.hint')}</div>
                  : isSend && <div className="text-xs text-subtle">{t('callCenter.sendToRepo.hint')}</div>}
              </div>
            </div>
            <ModalErrorBand message={error} onDismiss={() => setError(null)} />
            <div className="modal-footer">
              <Button variant="ghost" onClick={handleClose} disabled={saving}>{t('common.cancel')}</Button>
              <Button
                color={isSend ? 'danger' : 'primary'}
                onClick={submit}
                disabled={saving || !reasonOk}
                startIcon={<Icon size={16} />}
              >
                {t(k.confirm)}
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
