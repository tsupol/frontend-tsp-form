import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation } from '@tanstack/react-query';
import { Button, Modal, TextArea } from 'tsp-form';
import { Wrench, ExternalLink } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { ActionDoneView } from './ActionDoneView';
import { useContractInvalidate } from './useContractInvalidate';
import { translateApiError } from '../../lib/apiErrors';
import { ModalErrorBand } from '../../components/ModalErrorBand';

// Send a device to repair — opened from the contract's Device tab AND from the
// asset detail page (BUG 1814: the asset page used to call the dropped
// fn_inv_repair_request). The repair flow is DRAFT-based (repair flow v5,
// UI_SUMMARY/128_REPAIR_FLOW.md): this modal only CREATES the draft repair
// order (fn_inv_repair_draft_create). The intake receipt + customer signature
// that actually moves the device to IN_REPAIR happen on the repair order, so on
// success the done view's button jumps to that order.
//
// Loaner is separate (fn_contract_loan_assign) once the primary is IN_REPAIR.

interface RepairDraftResult {
  repair_order_id: number;
  repair_no: string;
  code_display: string | null;
  status: string;
}

/** The repair order already open on this device. INV.STATE.REPAIR_ALREADY_OPEN
 *  carries no id, so it is looked up to give the error a way out. */
interface OpenRepair {
  repair_order_id: number;
  code_display: string | null;
  repair_no: string;
}

/** fn_inv_repair_draft_create rejects a shorter symptom (INV.VALIDATION.SYMPTOM_REQUIRED). */
const MIN_SYMPTOM_LENGTH = 3;

export function RepairRequestModal({
  open, onClose, onSuccess,
  assetId, contractId, branchId,
  assetCode, deviceIdentifier,
  onNavigateRepair,
}: {
  open: boolean;
  onClose: () => void;
  onSuccess: (msgKey: string) => void;
  assetId: number;
  contractId?: number | null;
  /** The shop holding the device, sent as p_branch_id. Null lets the RPC use the session's shop. */
  branchId?: number | null;
  assetCode?: string | null;
  deviceIdentifier?: string | null;
  /** Jump to a repair order — the new draft, or the one already open. */
  onNavigateRepair?: (repairOrderId: number) => void;
}) {
  const { t } = useTranslation();
  const invalidate = useContractInvalidate(contractId ?? 0);

  const [view, setView] = useState<'form' | 'done'>('form');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [openRepair, setOpenRepair] = useState<OpenRepair | null>(null);
  const [result, setResult] = useState<RepairDraftResult | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);

  useEffect(() => {
    if (open) {
      setView('form');
      setNote('');
      setError('');
      setOpenRepair(null);
      setResult(null);
      setConfirmClose(false);
    }
  }, [open]);

  const mutation = useMutation({
    // Send EVERY param (null for blanks) — PostgREST can't resolve the RPC from a
    // partial named-param set. p_repair_note (the fault symptom) is required.
    mutationFn: () =>
      apiClient.rpc<RepairDraftResult>('fn_inv_repair_draft_create', {
        p_asset_id: assetId,
        p_contract_id: contractId ?? null,
        p_repair_note: note.trim(),
        p_condition_note: null,
        p_intake_terms: null,
        p_ext_customer_name: null,
        p_ext_customer_phone: null,
        p_ext_serial: null,
        p_ext_imei: null,
        p_ext_model: null,
        p_promised_date: null,
        p_branch_id: branchId ?? null,
      }),
    onSuccess: (res) => {
      setResult(res);
      setView('done');
      if (contractId) invalidate();
      onSuccess('contract.action_device_repair_request_success');
    },
    onError: async (err) => {
      setOpenRepair(null);
      if (!(err instanceof ApiError)) {
        setError(err instanceof Error ? err.message : String(err));
        return;
      }
      setError(translateApiError(err, t) || err.message);
      if (err.code === 'INV.STATE.REPAIR_ALREADY_OPEN') {
        const rows = await apiClient
          .get<OpenRepair[]>(`/v_repair_orders?asset_id=eq.${assetId}&status=in.(DRAFT,IN_REPAIR)&select=repair_order_id,code_display,repair_no&order=created_at.desc&limit=1`)
          .catch(() => [] as OpenRepair[]);
        setOpenRepair(rows[0] ?? null);
      }
    },
  });

  const canSubmit = note.trim().length >= MIN_SYMPTOM_LENGTH && !mutation.isPending;

  const isDirty = view === 'form' && note.trim() !== '';
  const handleClose = () => {
    if (mutation.isPending) return;
    if (isDirty) { setConfirmClose(true); return; }
    onClose();
  };

  return (
    <>
    <Modal open={open} onClose={handleClose} maxWidth="28rem" width="100%">
      <div className="flex flex-col overflow-hidden">
        <div className="modal-header">
          <h2 className="modal-title">{t('contract.action_device_repair_request')}</h2>
          <button type="button" className="modal-close-btn" onClick={handleClose} aria-label={t('common.close')}>&times;</button>
        </div>

        {view === 'done' && result ? (
          <ActionDoneView
            headline={t('repairRequest.done_headline')}
            contractCode={result.code_display ?? result.repair_no}
            tone="neutral"
            extras={
              <div className="alert alert-info">
                <Wrench size={16} />
                <span>{t('repairRequest.done_nextIntake')}</span>
              </div>
            }
            secondaryAction={onNavigateRepair ? {
              label: t('repairRequest.goToRepair'),
              startIcon: <ExternalLink size={14} />,
              to: `/admin/inventory/repairs/${result.repair_order_id}`,
              isNextStep: true,
              onClick: () => { onClose(); onNavigateRepair(result.repair_order_id); },
            } : undefined}
            onClose={onClose}
          />
        ) : (
          <>
            <div className="modal-content">
              {(assetCode || deviceIdentifier) && (
                <div className="mb-4 px-3 py-2.5 rounded-md bg-surface border border-line">
                  {assetCode && <div className="font-semibold text-sm">{assetCode}</div>}
                  {deviceIdentifier && <div className="text-xs font-mono text-subtle">{deviceIdentifier}</div>}
                </div>
              )}

              <div className="form-grid pb-0">
                <div className="flex flex-col">
                  <label className="form-label">{t('contract.repairRequest_symptom')}</label>
                  <TextArea
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder={t('contract.repairRequest_symptomPlaceholder')}
                    rows={3}
                    className="w-full"
                  />
                  {note.trim().length > 0 && note.trim().length < MIN_SYMPTOM_LENGTH && (
                    <span className="text-xs text-subtle mt-1">
                      {t('repairRequest.symptomMin', { count: MIN_SYMPTOM_LENGTH })}
                    </span>
                  )}
                </div>
              </div>

              <div className="text-xs text-subtle mt-3">
                {t('repairRequest.createHint')}
              </div>
            </div>
            <ModalErrorBand
              message={error}
              onDismiss={() => { setError(''); setOpenRepair(null); }}
              action={openRepair && onNavigateRepair ? (
                <button
                  type="button"
                  onClick={() => { onClose(); onNavigateRepair(openRepair.repair_order_id); }}
                  className="text-sm font-medium text-primary-fg hover:underline inline-flex items-center gap-1 bg-transparent border-none p-0 cursor-pointer"
                >
                  {t('repairRequest.openExisting', { code: openRepair.code_display ?? openRepair.repair_no })}
                  <ExternalLink size={12} />
                </button>
              ) : undefined}
            />
            <div className="modal-footer">
              <Button onClick={handleClose}>{t('common.cancel')}</Button>
              <Button
                color="primary"
                onClick={() => { setError(''); setOpenRepair(null); mutation.mutate(); }}
                disabled={!canSubmit}
              >
                {mutation.isPending ? t('common.loading') : t('repairRequest.createDraft')}
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>

    {/* Unsaved-changes guard — sibling, not nested. */}
    <Modal open={confirmClose} onClose={() => setConfirmClose(false)} maxWidth="24rem" width="100%">
      <div className="modal-header"><h2 className="modal-title">{t('common.unsavedChanges')}</h2></div>
      <div className="modal-content"><p>{t('common.unsavedChangesMessage')}</p></div>
      <div className="modal-footer">
        <Button variant="ghost" onClick={() => setConfirmClose(false)}>{t('common.cancel')}</Button>
        <Button color="danger" onClick={() => { setConfirmClose(false); onClose(); }}>{t('common.discard')}</Button>
      </div>
    </Modal>
    </>
  );
}
