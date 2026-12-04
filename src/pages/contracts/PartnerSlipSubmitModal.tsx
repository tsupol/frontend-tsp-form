import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Modal, Button, MaskedInput, TextArea, Badge } from 'tsp-form';
import type { UploadedImage } from 'tsp-form';
import { Receipt, RefreshCw, Send } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { fmtCurrency } from '../../lib/format';
import { useAuth } from '../../contexts/AuthContext';
import { mimeFromKey } from '../../lib/upload';
import { toStoragePath } from '../../lib/mediaPath';
import {
  beMediaUploadFromImage,
  CONTRACT_PAYMENT_SLIP_TYPE,
  CONTRACT_PAYMENT_SLIP_SIZES,
  CONTRACT_PAYMENT_SLIP_RESIZE,
} from '../../lib/beMedia';
import { SingleImageUploader } from '../../components/SingleImageUploader';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { DateTime } from '../../components/DateTime';
import { ActionDoneView } from './ActionDoneView';
import { CheckedAt } from '../../components/CheckedAt';
import { useVisibleRefresh } from '../../hooks/useVisibleRefresh';

/* ─────────────────────────────────────────────────────────────────────────────
   PARTNER_SLIP_SUBMIT — a deal-partner shop sends a customer's transfer slip to
   the fund (mig 1827, UI_FEEDBACK/2026-11-30_IMPLEMENT_partner_slip_submit_1827.md).
   The shop does not collect or check money: the fund reviews the slip in its
   usual queue. So this box shows no balance, no instalment and fills in no
   amount (a shop sees only the first 3 instalments) — the shop types the figure
   on the slip.

   Three steps, one user:
     1. be-media upload (type contract_payment_slip — the server mints the key)
     2. fn_media_attach on the contract  → media_id
     3. fn_partner_slip_submit(contract, amount, media_id, note)
   A failed step 3 retries with the same media_id, never a second upload.
   ⛔ Never fn_payment_submission_create / fn_payment_slip_precheck: a shop
   session cannot call them.

   ok:true is not "queued": status REJECTED + is_duplicate = this image was sent
   before. The list under the form is fn_partner_slip_list only — the slips this
   shop's people sent, not every slip of the contract.
   ──────────────────────────────────────────────────────────────────────────── */

const SLIP_RESIZE = CONTRACT_PAYMENT_SLIP_RESIZE.lg;

interface ContractForPartnerSlip {
  id: number;
  code: string;
  code_display: string | null;
}

interface PartnerSlipSubmitResult {
  submission_id: number;
  submission_code: string | null;
  status: 'PENDING_REVIEW' | 'REJECTED' | string;
  is_duplicate: boolean;
}

export interface PartnerSlipItem {
  submission_id: number;
  submission_code: string | null;
  amount: number;
  note: string | null;
  status: 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED' | 'CANCELLED' | string;
  submitted_at: string;
  submitted_by_username: string | null;
  reviewed_at: string | null;
  reject_reason: string | null;
}

const STATUS_COLOR: Record<string, 'warning' | 'success' | 'danger' | 'default'> = {
  PENDING_REVIEW: 'warning',
  APPROVED: 'success',
  REJECTED: 'danger',
  CANCELLED: 'default',
};

export function usePartnerSlipList(contractId: number, enabled: boolean) {
  return useQuery({
    queryKey: ['partner-slip-list', contractId],
    queryFn: () => apiClient.rpc<{ contract_id: number; items: PartnerSlipItem[] }>(
      'fn_partner_slip_list', { p_contract_id: contractId },
    ).then(r => r.items ?? []),
    enabled,
    staleTime: 0,
  });
}

/** The slips this shop sent for the contract — newest first, from fn_partner_slip_list. */
export function PartnerSlipList({ contractId, enabled, onResend }: {
  contractId: number;
  enabled: boolean;
  /** Opens an empty form again (a REJECTED slip's "send again"). */
  onResend?: () => void;
}) {
  const { t } = useTranslation();
  const list = usePartnerSlipList(contractId, enabled);
  const items = list.data ?? [];
  // The fund's review comes back here: a press always shows (spin + time moves).
  const { refreshing, refresh } = useVisibleRefresh(list.refetch);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-col gap-0.5 min-w-0">
          <div className="text-sm font-medium">{t('partnerSlip.listTitle')}</div>
          <CheckedAt at={list.dataUpdatedAt} checking={refreshing} testId="partner-slip-checked-at" />
        </div>
        <Button
          size="sm"
          variant="outline"
          className="shrink-0"
          startIcon={<RefreshCw className={refreshing ? 'animate-spin' : undefined} />}
          onClick={refresh}
          disabled={refreshing || list.isLoading}
          data-testid="partner-slip-refresh"
        >
          {t('common.refresh')}
        </Button>
      </div>
      {list.isError ? (
        <div className="text-sm text-danger-fg">{translateApiError(list.error, t)}</div>
      ) : list.isLoading ? (
        <div className="h-16 rounded-md bg-surface-soft animate-pulse" />
      ) : items.length === 0 ? (
        <div className="text-sm text-subtle">{t('partnerSlip.listEmpty')}</div>
      ) : (
        <div className="flex flex-col rounded-md border border-line divide-y divide-line">
          {items.map(it => (
            <div key={it.submission_id} className="px-3 py-2 flex flex-col gap-1" data-submission-id={it.submission_id}>
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-sm">{it.submission_code ?? `#${it.submission_id}`}</span>
                <Badge size="sm" color={STATUS_COLOR[it.status] ?? 'default'}>
                  {t(`partnerSlip.status.${it.status}`, { defaultValue: it.status })}
                </Badge>
              </div>
              <div className="flex items-center justify-between gap-2 text-xs text-subtle">
                <span>
                  <DateTime value={it.submitted_at} showTime />
                  {it.submitted_by_username ? ` · ${it.submitted_by_username}` : ''}
                </span>
                <span className="text-sm text-fg font-medium tabular-nums">{fmtCurrency(it.amount)}</span>
              </div>
              {it.note && <div className="text-xs text-subtle">{it.note}</div>}
              {it.status === 'REJECTED' && (
                <div className="flex items-start justify-between gap-2">
                  <div className="text-xs text-danger-fg">
                    {t('partnerSlip.rejectReason')}: {it.reject_reason || '—'}
                  </div>
                  {onResend && (
                    <Button size="xs" variant="outline" onClick={onResend}>{t('partnerSlip.resend')}</Button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function PartnerSlipSubmitModal({ open, contract, onClose }: {
  open: boolean;
  contract: ContractForPartnerSlip;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const [view, setView] = useState<'form' | 'done'>('form');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [slipKey, setSlipKey] = useState<string | null>(null);
  const [slipFile, setSlipFile] = useState<File | null>(null);
  const [slipPreviewUrl, setSlipPreviewUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<(PartnerSlipSubmitResult & { amount: number }) | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  // Step 2 done: the attached image. A failed step 3 reuses it (no re-upload).
  const attachedMediaId = useRef<number | null>(null);

  const resetForm = () => {
    setView('form');
    setAmount('');
    setNote('');
    setSlipKey(null);
    setSlipFile(null);
    setSlipPreviewUrl(null);
    setError('');
    setResult(null);
    attachedMediaId.current = null;
  };

  useEffect(() => {
    if (open) { resetForm(); setConfirmClose(false); }
  }, [open]);

  const parsedAmount = Number(amount) || 0;
  const isDirty = view === 'form' && (!!slipKey || amount !== '' || note.trim() !== '');
  const canSubmit = !!slipKey && parsedAmount > 0 && !uploading && !submitting;

  // An uploaded image nobody attached stays unused in storage; clients can't
  // delete stored files (DELETE /media retired 2026-12-01, 410).
  const forceClose = () => {
    onClose();
  };
  const handleClose = () => {
    if (isDirty && !submitting) { setConfirmClose(true); return; }
    if (submitting) return;
    forceClose();
  };

  const handleUpload = async (images: UploadedImage[]) => {
    if (images.length === 0) return;
    if (slipPreviewUrl) URL.revokeObjectURL(slipPreviewUrl);
    attachedMediaId.current = null;
    setUploading(true);
    setError('');
    try {
      const img = images[0];
      const results = await beMediaUploadFromImage({
        type: CONTRACT_PAYMENT_SLIP_TYPE,
        image: img,
        sizes: CONTRACT_PAYMENT_SLIP_SIZES,
        // be-media mints the slip's idx itself; the field is ignored.
        params: { contract_id: contract.id, idx: 0 },
      });
      const key = results.lg?.key ?? Object.values(results)[0]?.key;
      if (!key) throw new Error('Upload returned no key');
      const file = img.file ?? img.originalFile ?? null;
      setSlipKey(key);
      setSlipFile(file);
      setSlipPreviewUrl(img.preview ?? (file ? URL.createObjectURL(file) : null));
    } catch (err) {
      setError(translateApiError(err, t));
      setSlipKey(null);
      setSlipFile(null);
      setSlipPreviewUrl(null);
    } finally {
      setUploading(false);
    }
  };

  const handleRemove = () => {
    if (slipPreviewUrl) URL.revokeObjectURL(slipPreviewUrl);
    attachedMediaId.current = null;
    setSlipKey(null);
    setSlipFile(null);
    setSlipPreviewUrl(null);
  };

  const finish = (res: PartnerSlipSubmitResult, sentAmount: number) => {
    setResult({ ...res, amount: sentAmount });
    setView('done');
    queryClient.invalidateQueries({ queryKey: ['partner-slip-list', contract.id] });
    queryClient.invalidateQueries({ queryKey: ['entity-media', 'CONTRACT', contract.id, 'PAYMENT_SLIP'] });
    queryClient.invalidateQueries({ queryKey: ['contract-media', contract.id] });
  };

  const submit = async () => {
    if (!slipKey || parsedAmount <= 0) return;
    setSubmitting(true);
    setError('');
    const startedAt = Date.now();
    try {
      if (attachedMediaId.current == null) {
        if (!user?.holding_id) throw new Error('Missing holding context');
        const media = await apiClient.rpc<{ media_id: number }>('fn_media_attach', {
          p_holding_id: user.holding_id,
          p_storage_path: toStoragePath(slipKey),
          p_variants_json: null,
          p_media_type: 'IMAGE',
          p_access_level: 'CONFIDENTIAL',
          p_mime_type: mimeFromKey(slipKey),
          p_file_size_bytes: slipFile?.size ?? null,
          p_original_filename: slipFile?.name ?? null,
          p_entity_type: 'CONTRACT',
          p_entity_id: contract.id,
          p_usage_type: 'PAYMENT_SLIP',
          p_sort_order: 0,
          p_caption: t('contract.payInstallment_slipCaption', { defaultValue: 'Slip' }),
        });
        attachedMediaId.current = media.media_id;
      }
      const res = await apiClient.rpc<PartnerSlipSubmitResult>('fn_partner_slip_submit', {
        p_contract_id: contract.id,
        p_amount: parsedAmount,
        p_media_id: attachedMediaId.current,
        p_note: note.trim() || null,
      });
      finish(res, parsedAmount);
    } catch (err) {
      // No answer at all (network dropped): the slip may have gone through.
      // Look at the list first — a new slip of ours with this amount = sent.
      if (!(err instanceof ApiError) && attachedMediaId.current != null) {
        try {
          const items = (await apiClient.rpc<{ items: PartnerSlipItem[] }>(
            'fn_partner_slip_list', { p_contract_id: contract.id },
          )).items ?? [];
          const mine = items.find(it =>
            new Date(it.submitted_at).getTime() >= startedAt - 60_000
            && it.submitted_by_username === user?.username
            && Math.abs(it.amount - parsedAmount) < 0.005);
          if (mine) {
            finish({
              submission_id: mine.submission_id,
              submission_code: mine.submission_code,
              status: mine.status,
              is_duplicate: false,
            }, parsedAmount);
            return;
          }
        } catch { /* fall through to the original error */ }
      }
      setError(translateApiError(err, t));
    } finally {
      setSubmitting(false);
    }
  };

  const title = t('PARTNER_SLIP_SUBMIT', { ns: 'contractActions' });
  const contractCode = contract.code_display ?? contract.code;
  const duplicate = result?.status === 'REJECTED' && result.is_duplicate;

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="30rem" width="100%" ariaLabel={title}>
        <div className="flex flex-col overflow-hidden">
          <div className="modal-header">
            <h2 className="modal-title">{title}</h2>
            <button type="button" className="modal-close-btn" onClick={handleClose} aria-label="Close">×</button>
          </div>

          {view === 'done' && result ? (
            <ActionDoneView
              headline={duplicate ? t('partnerSlip.doneDuplicate') : t('partnerSlip.donePending')}
              tone={duplicate ? 'warning' : 'success'}
              contractCode={contractCode}
              detailRows={[
                ...(!duplicate && result.submission_code
                  ? [{ label: t('partnerSlip.submissionCode'), value: <span className="font-mono">{result.submission_code}</span>, emphasis: true }]
                  : []),
                { label: t('partnerSlip.amount'), value: fmtCurrency(result.amount) },
              ]}
              extras={
                <div className="mt-4">
                  <PartnerSlipList contractId={contract.id} enabled={open} onResend={resetForm} />
                </div>
              }
              secondaryAction={{ label: t('partnerSlip.sendAnother'), onClick: resetForm, startIcon: <Send size={14} /> }}
              onClose={onClose}
            />
          ) : (
            <>
              <div className="modal-content min-w-0">
                <div className="mb-4 px-3 py-2.5 rounded-md bg-surface border border-line">
                  <div className="font-medium text-sm">{contractCode}</div>
                  <div className="text-xs text-subtle">{t('partnerSlip.explain')}</div>
                </div>
                <div className="form-grid gap-4">
                  <div className="flex flex-col">
                    <label className="form-label">{t('contract.payInstallment_slip')} *</label>
                    <SingleImageUploader
                      previewUrl={slipKey ? slipPreviewUrl : null}
                      onUpload={handleUpload}
                      onRemove={handleRemove}
                      resizeOptions={SLIP_RESIZE}
                      sizes={CONTRACT_PAYMENT_SLIP_RESIZE}
                      disabled={uploading || submitting}
                      busy={uploading}
                      onError={setError}
                      alt={t('contract.payInstallment_slip')}
                      placeholder={
                        <>
                          <Receipt size={20} className="text-subtle" />
                          <span className="text-xs">{t('contract.payInstallment_slipPlaceholder')}</span>
                        </>
                      }
                    />
                  </div>
                  <div className="flex flex-col">
                    <label className="form-label">{t('partnerSlip.amount')} *</label>
                    <MaskedInput
                      mask="number"
                      decimalScale={2}
                      value={amount}
                      onChange={(raw) => setAmount(raw)}
                      disabled={submitting}
                      className="w-full"
                    />
                    <div className="text-xs text-subtle mt-1">{t('partnerSlip.amountHint')}</div>
                  </div>
                  <div className="flex flex-col">
                    <label className="form-label">
                      {t('contract.note')}
                      <span className="text-xs text-subtle ml-1">({t('common.optional')})</span>
                    </label>
                    <TextArea value={note} onChange={(e) => setNote(e.target.value)} rows={2} disabled={submitting} className="w-full" />
                  </div>
                </div>
                <div className="mt-2 pt-4 border-t border-line">
                  <PartnerSlipList contractId={contract.id} enabled={open} onResend={resetForm} />
                </div>
              </div>
              <ModalErrorBand message={error} onDismiss={() => setError('')} />
              <div className="modal-footer">
                <Button variant="outline" onClick={handleClose} disabled={submitting}>{t('common.cancel')}</Button>
                <Button color="primary" onClick={submit} disabled={!canSubmit} startIcon={<Send />} data-action="PARTNER_SLIP_SUBMIT">
                  {submitting ? t('common.loading') : t('partnerSlip.submit')}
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
          <Button color="danger" onClick={() => { setConfirmClose(false); forceClose(); }}>{t('common.discard')}</Button>
        </div>
      </Modal>
    </>
  );
}
