// Capture and submit a signature for one pending party of a COLLECTING signing.
//
// Flow:
//   1. SignatureCapture produces an UploadedImage[]
//   2. uploadFromImage(contract_signature, ...) → misc-go writes WebP and
//      returns the storage_path (private bucket)
//   3. fn_media_attach with entity_type=CONTRACT, usage_type=SIGNATURE →
//      returns media_id
//   4. fn_contract_signing_sign(p_signing_id, p_party_role, p_party_index,
//      p_signature_media_id=media_id)
//
// Customer-party only for now. Staff witnesses (party_role=WITNESS without
// customer_id) need a different upload type and are deferred.
//
// Follows the tsp-form modal pattern: success step (view='done') inside the
// modal; the user closes themselves. Dirty-form close guard skipped because
// the form has no editable text input — the only "dirty" state is mid-upload
// or mid-mutation, which we already block via `submitting`.

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, LabeledCheckbox, Modal } from 'tsp-form';
import type { UploadedImage } from 'tsp-form';
import { Loader2, XCircle } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { beMediaUpload } from '../../lib/beMedia';
import { toStoragePath } from '../../lib/mediaPath';
import { useAuth } from '../../contexts/AuthContext';
import { SignatureCapture } from './workspace/SignatureCapture';
import { ActionDoneView } from './ActionDoneView';
import { SnapshotOverviewDiff } from './SnapshotOverviewDiff';
import { translateApiError } from '../../lib/apiErrors';
import { CustomerIdCardSlot } from '../../components/CustomerIdCard';
import { useCustomerIdCard } from '../../hooks/useCustomerIdCard';
import { ModalErrorBand } from '../../components/ModalErrorBand';

interface PendingParty {
  signing_id: number;
  party_role: 'LESSOR' | 'LESSEE' | 'OUTGOING_LESSEE' | 'CO_LESSEE' | 'WITNESS';
  party_index: number;
  customer_id: number | null;
  staff_id: number | null;
  frozen_full_name: string | null;
  signing_type: string;
  change_reason: string | null;
}

interface SignResult {
  signing_id: number;
  party_id?: number;
  state: string;            // 'COLLECTING' or 'SEALED' if last signature
  remaining_parties?: number;
}

// Subset of api.v_contract_signing_preview we care about for the diff UI.
// `state_before` / `state_after_if_signed` are JSONB blobs of the snapshot
// payload shape (parties[], asset, agreed, _anchor, ...).
export interface PreviewRow {
  signing_id: number;
  change_reason: string | null;
  change_reason_th: string | null;
  signing_type: string;
  state_before: unknown;
  delta_payload: unknown;
  state_after_if_signed: unknown;
  state_before_hash: string | null;
}

interface Props {
  open: boolean;
  onClose: () => void;
  contractId: number;
  party: PendingParty | null;
}

const ID_CARD_REQUIRED_CODES = new Set([
  'CONTRACT.VALIDATION.CUSTOMER_ID_CARD_REQUIRED',
  'CONTRACT.VALIDATION.CO_LESSEE_ID_CARD_REQUIRED',
]);

function describeApiError(
  err: unknown,
  t: (k: string, opts?: Record<string, unknown>) => string,
): string {
  if (err instanceof ApiError) {
    const translated = translateApiError(err, t);
    return translated || err.message;
  }
  if (err instanceof Error) return err.message;
  return String(err);
}

export function SigningSignModal({ open, onClose, contractId, party }: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const [view, setView] = useState<'review' | 'form' | 'done'>('review');
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [result, setResult] = useState<SignResult | null>(null);
  // Consent checkbox state — reset on every open so each party confirms
  // their own ceremony. Continue button only enables once ticked.
  const [consentChecked, setConsentChecked] = useState(false);
  // UI 181: the DB refuses a signature from a lessee / co-lessee with no ID
  // card on file (*_ID_CARD_REQUIRED, params.customer_id). The window then
  // shows that person's card box; once it holds a card, the same signature
  // (already uploaded) is sent again — no second drawing.
  const [cardFor, setCardFor] = useState<number | null>(null);
  const [lastMediaId, setLastMediaId] = useState<number | null>(null);
  const { card: neededCard } = useCustomerIdCard(cardFor);

  // BE-driven before/after preview (mig 226). Per docs we MUST refetch right
  // before the signature is captured because the cache shifts on intervening
  // SEAL events. `refetch()` is called on the preview→consent transition.
  const previewQuery = useQuery({
    queryKey: ['contract-signing-preview', party?.signing_id],
    queryFn: () => apiClient.get<PreviewRow[]>(
      `/v_contract_signing_preview?signing_id=eq.${party!.signing_id}&limit=1`,
    ),
    enabled: open && party != null,
    staleTime: 0,
  });
  const previewRow = previewQuery.data?.[0] ?? null;

  useEffect(() => {
    if (open) {
      setView('review');
      setError('');
      setUploading(false);
      setResult(null);
      setConsentChecked(false);
      setCardFor(null);
      setLastMediaId(null);
    }
  }, [open]);

  const mutation = useMutation({
    mutationFn: async (mediaId: number) => {
      if (!party) throw new Error('No party');
      return apiClient.rpc<SignResult>('fn_contract_signing_sign', {
        p_signing_id: party.signing_id,
        p_party_role: party.party_role,
        p_party_index: party.party_index,
        p_signature_media_id: mediaId,
      });
    },
    onSuccess: (res) => {
      setResult(res);
      setCardFor(null);
      setView('done');
      queryClient.invalidateQueries({ queryKey: ['contract-signings', contractId] });
      queryClient.invalidateQueries({ queryKey: ['contract-signing-parties', contractId] });
    },
    onError: (err) => {
      if (err instanceof ApiError && ID_CARD_REQUIRED_CODES.has(err.code)) {
        const need = Number(err.messageParams?.customer_id ?? party?.customer_id);
        if (Number.isFinite(need)) setCardFor(need);
      }
      setError(describeApiError(err, t));
    },
  });

  const handleUpload = async (images: UploadedImage[]) => {
    if (!party || images.length === 0) return;
    if (party.customer_id == null) {
      setError(t('signing.signStaffPartyUnsupported'));
      return;
    }
    if (!user?.holding_id) {
      setError(t('common.errorGeneric'));
      return;
    }
    // contract_signature is a single 'sm' size. SignatureCapture already
    // resized to it (variants.sm); upload that file directly. `.file` mirrors
    // variants.sm.file, with originalFile as a last resort.
    const file = images[0].variants?.sm?.file ?? images[0].file ?? images[0].originalFile ?? null;
    if (!file) {
      setError(t('common.errorGeneric'));
      return;
    }
    setError('');
    setUploading(true);
    try {
      const uploaded = await beMediaUpload({
        type: 'contract_signature',
        file,
        size: 'sm',
        // mig 327: the leaf is keyed by the signing-party natural key so one
        // person signing two documents can't overwrite their own signature.
        // signing_id/party_role/party_index are required; customer_id is audit-only.
        params: {
          contract_id: contractId,
          signing_id: party.signing_id,
          party_role: party.party_role,
          party_index: party.party_index,
          customer_id: party.customer_id,
        },
      });
      const attached = await apiClient.rpc<{ media_id: number }>('fn_media_attach', {
        p_holding_id: user.holding_id,
        p_storage_path: toStoragePath(uploaded.key),
        p_variants_json: null,
        p_media_type: 'IMAGE',
        p_access_level: 'CONFIDENTIAL',
        // Draw mode produces PNG, photo modes produce WebP — trust the file the
        // server actually wrote (content_type), not a hardcoded guess.
        p_mime_type: uploaded.content_type || file.type || 'image/webp',
        p_file_size_bytes: file.size,
        p_original_filename: null,
        p_entity_type: 'CONTRACT',
        p_entity_id: contractId,
        p_usage_type: 'SIGNATURE',
        p_sort_order: 0,
        p_caption: null,
      });
      setLastMediaId(attached.media_id);
      mutation.mutate(attached.media_id);
    } catch (err) {
      setError(describeApiError(err, t));
    } finally {
      setUploading(false);
    }
  };

  const submitting = uploading || mutation.isPending;
  // While the upload or RPC is in flight, the close-X / footer button stay
  // visible but disabled. No dirty-form prompt needed — the SignatureCapture
  // surface is canvas-based and not a text editor.
  const handleClose = () => {
    if (submitting) return;
    onClose();
  };

  return (
    <Modal open={open} onClose={handleClose} maxWidth="42rem" width="100%">
      <div className="modal-header">
        <h2 className="modal-title">
          {view === 'done'
            ? t('signing.signDoneTitle')
            : view === 'review'
              ? t('signing.reviewTitle', { defaultValue: 'Review and sign' })
              : t('signing.signTitle')}
        </h2>
        <button type="button" className="modal-close-btn" onClick={handleClose} aria-label="Close" disabled={submitting}>&times;</button>
      </div>

      {view === 'review' && (
        <>
          <div className="modal-content">
            {party && (
              <div className="mb-3 px-3 py-2 rounded-md bg-surface border border-line flex items-center gap-2 flex-wrap">
                <Badge size="xs" color="info">
                  {t(`signing.role_${party.party_role}`, { defaultValue: party.party_role })}
                </Badge>
                <span className="text-sm font-medium">{party.frozen_full_name ?? '—'}</span>
              </div>
            )}
            {previewQuery.isLoading && (
              <div className="flex items-center gap-2 text-xs text-subtle py-4">
                <Loader2 size={14} className="animate-spin" />
                {t('common.loading')}
              </div>
            )}
            {previewQuery.error && (
              <div className="alert alert-danger mb-3">
                <XCircle size={16} />
                <span>{describeApiError(previewQuery.error, t)}</span>
              </div>
            )}
            {previewRow && (
              <SnapshotOverviewDiff
                changeReason={previewRow.change_reason}
                stateBefore={previewRow.state_before}
                stateAfter={previewRow.state_after_if_signed}
              />
            )}
            {previewRow && (
              <div className="mt-4">
                <LabeledCheckbox
                  wrapperClassName="items-start"
                  label={t('signing.consentCheckbox')}
                  checked={consentChecked}
                  onChange={(e) => setConsentChecked(e.target.checked)}
                />
              </div>
            )}
          </div>
          <div className="modal-footer">
            <Button onClick={handleClose}>{t('common.cancel')}</Button>
            <Button
              color="primary"
              onClick={() => {
                // Re-fetch right before the user commits — BE-mandated.
                // The cache can shift on intervening SEAL events.
                previewQuery.refetch();
                setView('form');
              }}
              disabled={previewQuery.isLoading || !previewRow || !consentChecked}
            >
              {t('signing.consentContinue')}
            </Button>
          </div>
        </>
      )}

      {view === 'form' && (
        <>
          <div className="modal-content">
            {party && (
              <div className="mb-3 px-3 py-2 rounded-md bg-surface border border-line flex items-center gap-2 flex-wrap">
                <Badge size="xs" color="info">
                  {t(`signing.role_${party.party_role}`, { defaultValue: party.party_role })}
                </Badge>
                <span className="text-sm font-medium">{party.frozen_full_name ?? '—'}</span>
              </div>
            )}
            {cardFor != null ? (
              // Signature is in; only the ID card is missing. Take it here,
              // then send the same signature again.
              <CustomerIdCardSlot customerId={cardFor} onError={setError} onUploaded={() => setError('')} />
            ) : (
              <SignatureCapture
                fileUrl={null}
                uploading={submitting}
                disabled={submitting}
                onUpload={handleUpload}
                startInEditing
              />
            )}
          </div>
          <ModalErrorBand message={error} />
          <div className="modal-footer">
            <Button onClick={handleClose} disabled={submitting}>{t('common.close')}</Button>
            {cardFor != null && lastMediaId != null && (
              <Button
                color="primary"
                onClick={() => { setError(''); mutation.mutate(lastMediaId); }}
                disabled={submitting || !neededCard}
                startIcon={mutation.isPending ? <Loader2 className="animate-spin" /> : undefined}
              >
                {t('customerIdCard.signAgain')}
              </Button>
            )}
          </div>
        </>
      )}

      {view === 'done' && result && (
        <ActionDoneView
          headline={
            result.state === 'SEALED'
              ? t('signing.signDoneSealed')
              : t('signing.signDoneCollecting')
          }
          contractCode={`SGN-${result.signing_id}`}
          tone="success"
          stateTransition={
            result.state === 'SEALED'
              ? { from: 'COLLECTING', to: 'SEALED' }
              : undefined
          }
          detailRows={[
            ...(party ? [{
              label: t(`signing.role_${party.party_role}`, { defaultValue: party.party_role }),
              value: party.frozen_full_name ?? '—',
            }] : []),
            ...(result.remaining_parties != null && result.state !== 'SEALED' ? [{
              label: t('signing.remainingParties'),
              value: String(result.remaining_parties),
            }] : []),
          ]}
          onClose={onClose}
        />
      )}
    </Modal>
  );
}
