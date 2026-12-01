import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Modal, resizeToVariants } from 'tsp-form';
import { Plus } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { beMediaUpload, SELL_OUT_SLIP_MAX, SELL_OUT_SLIP_RESIZE, SELL_OUT_SLIP_TYPE } from '../../lib/beMedia';
import { normalizeKey, toStoragePath } from '../../lib/mediaPath';
import { translateApiError } from '../../lib/apiErrors';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { MediaLightboxKeyGallery } from '../../components/MediaLightbox';
import { MultiImageUploader } from '../../components/MultiImageUploader';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { ActionDoneView } from '../contracts/ActionDoneView';
import { PhotoThumb, type SellOutEntityMedia } from './SellOutPhotos';
import { sellRequestActionsKey } from './SellOutActionModals';

// ============================================================================
// The BUYER's transfer slips on a fund's sell-out request (IMPLEMENT 2026-12-01
// fund_sale_slip_1850_1852, UI 124 §5c). Proof kept with the request — no money
// moves, no OCR, never required: closing the sale without one is fine.
//
// The backend decides everything:
//   • the section exists only when `can_view_slips` (request actions RPC) is true
//     and there is something to show or the user may attach;
//   • attach / remove only when UPLOAD_SLIP is available (approved or completed,
//     and the right people). No PIN.
// A separate album from the condition photos (SALE_SLIP vs SELL_CONDITION).
// No "replace": a wrong slip is removed and a new one attached. Removing hides it
// (fn_media_detach); the file itself stays, so nothing here says "permanently".
// ============================================================================

const ENTITY_TYPE = 'ASSET_SELL_REQUEST';
const USAGE_TYPE = 'SALE_SLIP';

export const sellOutSlipsKey = (requestId: number) => ['sell-out-slips', requestId] as const;

/** Codes after which what this screen knows about the request is stale. */
const RELOAD_CODES = new Set(['INV.STATE.SELL_SLIP_NOT_ALLOWED', 'CORE.AUTH.PERMISSION_DENIED']);

function errText(err: unknown, t: ReturnType<typeof useTranslation>['t']): string {
  if (err instanceof ApiError) return translateApiError(err, t) || err.message;
  return err instanceof Error ? err.message : String(err);
}

export function SellOutSlips({ requestId, code, canView, canUpload, onRequestChanged }: {
  requestId: number;
  code: string;
  /** `can_view_slips` from fn_asset_sell_request_available_actions. */
  canView: boolean;
  /** UPLOAD_SLIP.is_available from the same answer. */
  canUpload: boolean;
  /** Reload the request (its status or rights changed under this screen). */
  onRequestChanged: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [addOpen, setAddOpen] = useState(false);
  const [removing, setRemoving] = useState<SellOutEntityMedia | null>(null);
  const [removePending, setRemovePending] = useState(false);
  const [error, setError] = useState('');
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const { data: slips = [], isLoading } = useQuery({
    queryKey: sellOutSlipsKey(requestId),
    queryFn: () => apiClient.get<SellOutEntityMedia[]>(
      `/v_entity_media?entity_type=eq.${ENTITY_TYPE}&entity_id=eq.${requestId}&usage_type=eq.${USAGE_TYPE}`
      + '&order=sort_order&select=entity_media_id,media_id,sort_order,storage_path,mime_type,file_size_bytes,created_at',
    ),
    enabled: canView,
    staleTime: 30 * 1000,
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: sellOutSlipsKey(requestId) });
  const afterError = (err: unknown) => {
    if (err instanceof ApiError && RELOAD_CODES.has(err.code)) {
      queryClient.invalidateQueries({ queryKey: sellRequestActionsKey(requestId) });
      onRequestChanged();
    }
    if (err instanceof ApiError && err.code === 'MEDIA.NOT_FOUND.ENTITY_MEDIA_NOT_FOUND') refresh();
  };

  const handleRemove = async () => {
    if (!removing) return;
    setRemovePending(true);
    setError('');
    try {
      await apiClient.rpc('fn_media_detach', { p_entity_media_id: removing.entity_media_id });
      setRemoving(null);
      refresh();
    } catch (err) {
      setRemoving(null);
      setError(errText(err, t));
      afterError(err);
    } finally {
      setRemovePending(false);
    }
  };

  // Viewers who may only look don't get an empty box; neither does a request
  // that can't take slips yet.
  if (!canView || isLoading || (slips.length === 0 && !canUpload)) return null;

  const keys = slips.map(m => normalizeKey(m.storage_path));

  return (
    <div data-testid="sell-out-slips">
      <div className="flex items-baseline gap-2 mb-1.5">
        <span className="text-xs font-semibold text-subtle uppercase tracking-wider">{t('sellOut.slips')}</span>
        {slips.length > 0 && <span className="text-xs text-subtle">{slips.length}</span>}
        {canUpload && <span className="text-xs text-subtler ml-auto">{t('sellOut.photosOptional')}</span>}
      </div>

      {error && (
        <div className="alert alert-danger mb-2" role="alert"><span>{error}</span></div>
      )}

      {slips.length === 0 ? (
        <div className="text-sm text-subtle">{t('sellOut.slipsNone')}</div>
      ) : (
        <div className="grid grid-cols-3 gap-2">
          {slips.map((m, i) => (
            <PhotoThumb
              key={m.entity_media_id}
              media={m}
              editable={canUpload}
              onRemove={() => setRemoving(m)}
              onView={() => setLightboxIndex(i)}
              disabled={removePending}
            />
          ))}
        </div>
      )}

      {canUpload && slips.length < SELL_OUT_SLIP_MAX && (
        <Button variant="outline" size="sm" className="mt-2" startIcon={<Plus />} onClick={() => setAddOpen(true)}
          data-testid="sell-out-slip-add">
          {t('sellOut.addSlip')}
        </Button>
      )}

      <ConfirmDialog
        open={removing != null}
        onClose={() => setRemoving(null)}
        onConfirm={handleRemove}
        message={t('sellOut.confirmRemoveSlip')}
        confirmLabel={t('common.remove')}
        pending={removePending}
      />

      <SellOutSlipAddModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        requestId={requestId}
        code={code}
        room={SELL_OUT_SLIP_MAX - slips.length}
        onAdded={refresh}
        onError={afterError}
      />

      <MediaLightboxKeyGallery
        open={lightboxIndex !== null}
        onClose={() => setLightboxIndex(null)}
        mediaKeys={keys}
        index={lightboxIndex ?? 0}
        onIndexChange={setLightboxIndex}
        alt={t('sellOut.slips')}
      />
    </div>
  );
}

/**
 * Pick slips, then for each: resize → upload (be-media sell_out_slip, lg only) →
 * fn_media_attach. One at a time: be-media mints the file name per request. A
 * failure part-way leaves the ones already attached (they are on the server) and
 * shows the error; the file of a failed attach just stays unused — no delete call
 * (DELETE /media is retired, 410).
 */
function SellOutSlipAddModal({ open, onClose, requestId, code, room, onAdded, onError }: {
  open: boolean;
  onClose: () => void;
  requestId: number;
  code: string;
  room: number;
  onAdded: () => void;
  onError: (err: unknown) => void;
}) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [view, setView] = useState<'form' | 'done'>('form');
  const [staged, setStaged] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [added, setAdded] = useState(0);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  useEffect(() => {
    if (open) { setView('form'); setStaged([]); setBusy(false); setError(''); setAdded(0); setConfirmDiscard(false); }
  }, [open]);

  const handleClose = () => {
    if (busy) return;
    if (view === 'form' && staged.length > 0) setConfirmDiscard(true);
    else onClose();
  };

  const handleUpload = async () => {
    if (staged.length === 0 || user?.holding_id == null) return;
    setBusy(true);
    setError('');
    let done = 0;
    try {
      for (const file of staged) {
        const variants = await resizeToVariants(file, { lg: SELL_OUT_SLIP_RESIZE });
        const frame = variants.lg?.file ?? file;
        const up = await beMediaUpload({ type: SELL_OUT_SLIP_TYPE, file: frame, size: 'lg', params: { request_id: requestId } });
        await apiClient.rpc('fn_media_attach', {
          p_holding_id: user.holding_id,
          p_storage_path: toStoragePath(up.key),
          p_variants_json: null,
          p_media_type: 'IMAGE',
          p_access_level: 'RESTRICTED',
          p_mime_type: up.content_type,
          p_file_size_bytes: frame.size,
          // Filenames from a phone can carry the buyer's details, and the media
          // list is readable holding-wide — never send one (WO §4.4).
          p_original_filename: null,
          p_entity_type: ENTITY_TYPE,
          p_entity_id: requestId,
          p_usage_type: USAGE_TYPE,
          p_sort_order: null,
          p_caption: null,
        });
        done += 1;
        setStaged(prev => prev.slice(1));
      }
      setAdded(done);
      setView('done');
      onAdded();
    } catch (err) {
      if (done > 0) onAdded();
      setError(errText(err, t));
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={handleClose} maxWidth="32rem" width="100%" ariaLabel={t('sellOut.addSlip')}>
      <div className="flex flex-col overflow-hidden">
        <div className="modal-header">
          <h2 className="modal-title">{view === 'done' ? t('sellOut.slipAdded') : t('sellOut.addSlip')}</h2>
          <button type="button" className="modal-close-btn" onClick={handleClose} aria-label={t('common.close')}>&times;</button>
        </div>

        {view === 'form' && (
          <>
            <div className="modal-content min-w-0">
              <div className="mb-3 px-3 py-2.5 rounded-md bg-surface border border-line text-sm">
                <div className="font-semibold tabular-nums">{code}</div>
                <div className="text-xs text-subtle mt-1">{t('sellOut.slipHint')}</div>
              </div>
              <MultiImageUploader
                items={staged.map((file, i) => ({ kind: 'staged' as const, id: String(i), file }))}
                onAdd={files => setStaged(prev => [...prev, ...files].slice(0, Math.max(room, 0)))}
                onRemove={item => setStaged(prev => prev.filter((_, i) => String(i) !== item.id))}
                max={Math.max(room, 0)}
                disabled={busy}
                busyLabel={busy ? t('common.loading') : undefined}
                onError={setError}
              />
            </div>
            <ModalErrorBand message={error} onDismiss={() => setError('')} />
            <div className="modal-footer">
              <Button onClick={handleClose} disabled={busy}>{t('common.cancel')}</Button>
              <Button color="primary" onClick={handleUpload} disabled={busy || staged.length === 0}
                data-testid="sell-out-slip-upload">
                {busy ? t('common.loading') : t('sellOut.attachSlips', { count: staged.length })}
              </Button>
            </div>
          </>
        )}

        {view === 'done' && (
          <ActionDoneView
            headline={t('sellOut.slipAdded')}
            contractCode={code}
            detailRows={[{ label: t('sellOut.slips'), value: t('sellOut.slipCount', { count: added }) }]}
            onClose={onClose}
          />
        )}
      </div>

      <Modal open={confirmDiscard} onClose={() => setConfirmDiscard(false)} maxWidth="24rem" width="100%">
        <div className="modal-header">
          <h2 className="modal-title">{t('common.unsavedChanges')}</h2>
        </div>
        <div className="modal-content"><p>{t('common.unsavedChangesMessage')}</p></div>
        <div className="modal-footer">
          <Button variant="ghost" onClick={() => setConfirmDiscard(false)}>{t('common.cancel')}</Button>
          <Button color="danger" onClick={() => { setConfirmDiscard(false); onClose(); }}>{t('common.discard')}</Button>
        </div>
      </Modal>
    </Modal>
  );
}
