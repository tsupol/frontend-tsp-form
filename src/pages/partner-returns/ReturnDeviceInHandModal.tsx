// "บันทึกรับเครื่องแล้ว" — the company has the device, but the customer did not
// sign the return receipt (mig 2010).
//
// Pressing it stops the morning reminders and the late fee on this contract
// (`dunning_skip_reason` / `fee_skip_reason` = DEVICE_RETURNED), which the user
// cannot see from here, so the form itself says so before the press. One press
// only: afterwards the backend answers `already_in_hand` and the panel shows the
// fact instead of the button. Nothing else moves — the document stays OPEN and
// the device stays on the contract until the fund confirms the buyback money.

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Button, TextArea } from 'tsp-form';
import { AlertTriangle } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { DateTime } from '../../components/DateTime';
import { formatEntityCode } from '../../lib/format';
import { ActionDoneView } from '../contracts/ActionDoneView';
import { usePartnerReturnInvalidate } from './usePartnerReturns';
import type { PartnerReturnDetail, ReturnDeviceInHandResult } from './partnerReturnTypes';

interface Props {
  open: boolean;
  detail: PartnerReturnDetail | null;
  onClose: () => void;
}

export function ReturnDeviceInHandModal({ open, detail, onClose }: Props) {
  const { t } = useTranslation();
  const invalidate = usePartnerReturnInvalidate();

  const [view, setView] = useState<'form' | 'done'>('form');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ReturnDeviceInHandResult | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);

  useEffect(() => {
    if (!open) return;
    setView('form');
    setNote('');
    setSaving(false);
    setError(null);
    setResult(null);
    setConfirmClose(false);
  }, [open]);

  const forceClose = () => { setConfirmClose(false); onClose(); };
  const handleClose = () => {
    if (view === 'done') { forceClose(); return; }
    if (note.trim()) { setConfirmClose(true); return; }
    forceClose();
  };

  const handleSave = async () => {
    if (!detail) return;
    setSaving(true);
    setError(null);
    try {
      const res = await apiClient.rpc<ReturnDeviceInHandResult>('fn_partner_return_device_in_hand', {
        p_return_id: detail.return_id,
        p_note: note.trim() || null,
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

  const title = t('partnerReturn.action_DEVICE_IN_HAND');

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="30rem" width="100%" ariaLabel={title}>
        <div className="modal-header">
          <h2 className="modal-title">{title}</h2>
          <button type="button" className="modal-close-btn" onClick={handleClose}>&times;</button>
        </div>

        {view === 'form' ? (
          <>
            <div className="modal-content">
              <div className="px-3 py-2.5 rounded-md bg-surface border border-line">
                <div className="entity-code text-sm">{detail?.return_code ?? ''}</div>
                <div className="text-xs text-subtle mt-0.5">
                  {detail?.contract_code && <span className="entity-code">{formatEntityCode(detail.contract_code)}</span>}
                  {detail?.customer_name && <> · {detail.customer_name}</>}
                  {detail?.device_code && <> · <span className="entity-code">{detail.device_code}</span></>}
                </div>
              </div>

              <div className="alert alert-warning mt-3">
                <AlertTriangle size={16} className="shrink-0" />
                <span>{t('partnerReturn.deviceInHandConfirm')}</span>
              </div>

              <div className="form-grid pb-0 mt-4">
                <div className="flex flex-col">
                  <label className="form-label">{t('partnerReturn.note')}</label>
                  <TextArea
                    value={note}
                    onChange={e => setNote(e.target.value)}
                    rows={2}
                    className="w-full"
                    placeholder={t('partnerReturn.deviceInHandNotePlaceholder')}
                  />
                </div>
              </div>
            </div>

            <ModalErrorBand message={error} onDismiss={() => setError(null)} />

            <div className="modal-footer">
              <Button variant="ghost" onClick={handleClose} disabled={saving}>{t('common.cancel')}</Button>
              <Button color="primary" onClick={() => { void handleSave(); }} disabled={saving} data-action="DEVICE_IN_HAND">
                {title}
              </Button>
            </div>
          </>
        ) : result && (
          <ActionDoneView
            headline={t('partnerReturn.deviceInHandDone')}
            contractCode={result.return_code}
            detailRows={[
              {
                label: t('partnerReturn.deviceInHandAt'),
                value: <DateTime value={result.device_in_hand_at} showTime />,
              },
              ...(note.trim() ? [{ label: t('partnerReturn.note'), value: note.trim() }] : []),
            ]}
            extras={(
              <div className="text-sm text-subtle">{t('partnerReturn.deviceInHandNext')}</div>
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
