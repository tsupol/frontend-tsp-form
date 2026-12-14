// The shop's transfer slips for buying a returned device back (mig 2021).
//
// Proof only: no money moves, nothing reads them, never required. The shop
// attaches and removes while the fund has not confirmed (`can_attach_slip`);
// the fund looks at them in its confirm dialog and never adds to them.
//
// The list comes with the rows the screens already read — `slip_photos` on the
// shop's buyback view, `buyback_slips` on the company's actions answer — so
// nothing here queries the media table. `paths.original` is the only key.
// Same upload pipeline as the fund-sale slip (sell_out_slip, work order 1850):
// resize to one lg frame → be-media → fn_media_attach with all 13 arguments.

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Modal, resizeToVariants } from 'tsp-form';
import { Plus } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import {
  beMediaUpload, PARTNER_BUYBACK_SLIP_MAX, PARTNER_BUYBACK_SLIP_RESIZE, PARTNER_BUYBACK_SLIP_TYPE,
} from '../../lib/beMedia';
import { normalizeKey, toStoragePath } from '../../lib/mediaPath';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { MediaLightboxKeyGallery } from '../../components/MediaLightbox';
import { MultiImageUploader } from '../../components/MultiImageUploader';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { ActionDoneView } from '../contracts/ActionDoneView';
import { PhotoThumb, type SellOutEntityMedia } from '../inventory/SellOutPhotos';
import type { BuybackSlip } from '../partner-returns/partnerReturnTypes';

export { PARTNER_BUYBACK_SLIP_MAX };

/** Upload one slip and tie it to the return. One at a time: be-media mints the name. */
export async function uploadBuybackSlip(returnId: number, file: File, holdingId: number): Promise<void> {
  const variants = await resizeToVariants(file, { lg: PARTNER_BUYBACK_SLIP_RESIZE });
  const frame = variants.lg?.file ?? file;
  const up = await beMediaUpload({
    type: PARTNER_BUYBACK_SLIP_TYPE, file: frame, size: 'lg', params: { return_id: returnId },
  });
  await apiClient.rpc('fn_media_attach', {
    p_holding_id: holdingId,
    p_storage_path: toStoragePath(up.key),
    p_variants_json: null,
    p_media_type: 'IMAGE',
    p_access_level: 'RESTRICTED',
    p_mime_type: up.content_type,
    p_file_size_bytes: frame.size,
    // A phone's file name can carry personal details; the slip needs none.
    p_original_filename: null,
    p_entity_type: 'PARTNER_RETURN',
    p_entity_id: returnId,
    p_usage_type: 'BUYBACK_SLIP',
    // Both must be sent, or PostgREST cannot pick between the two overloads (PGRST203).
    p_sort_order: null,
    p_caption: null,
  });
}

function asThumb(s: BuybackSlip): SellOutEntityMedia {
  return {
    entity_media_id: s.entity_media_id,
    media_id: s.media_id,
    usage_type: 'BUYBACK_SLIP',
    sort_order: s.sort_order ?? 0,
    is_locked: false,
    storage_path: s.paths.original ?? '',
    variants_json: null,
  };
}

/** Thumbnails that open a navigable gallery; a remove × when `onRemove` is given. */
export function BuybackSlipStrip({ slips, onRemove, removing, emptyText }: {
  slips: BuybackSlip[];
  onRemove?: (slip: BuybackSlip) => void;
  removing?: boolean;
  /** Shown when there is none; defaults to "the shop attached no slip". */
  emptyText?: string;
}) {
  const { t } = useTranslation();
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const keys = slips.map(s => normalizeKey(s.paths.original ?? ''));

  if (slips.length === 0) {
    return <div className="text-sm text-subtle">{emptyText ?? t('partnerReturn.noShopSlip')}</div>;
  }
  return (
    <>
      <div className="grid grid-cols-3 gap-2" data-box="buyback-slips">
        {slips.map((s, i) => (
          <PhotoThumb
            key={s.entity_media_id}
            media={asThumb(s)}
            editable={!!onRemove}
            onRemove={() => onRemove?.(s)}
            onView={() => setLightboxIndex(i)}
            disabled={!!removing}
          />
        ))}
      </div>
      <MediaLightboxKeyGallery
        open={lightboxIndex !== null}
        onClose={() => setLightboxIndex(null)}
        mediaKeys={keys}
        index={lightboxIndex ?? 0}
        onIndexChange={setLightboxIndex}
        alt={t('partnerReturn.shopSlips')}
      />
    </>
  );
}

function errText(err: unknown, t: ReturnType<typeof useTranslation>['t']): string {
  if (err instanceof ApiError) return translateApiError(err, t) || err.message;
  return err instanceof Error ? err.message : String(err);
}

/** The shop's slip section on one buyback: strip, add, remove. */
export function BuybackSlips({ returnId, code, slips, canEdit, holdingId, onChanged }: {
  returnId: number;
  code: string;
  slips: BuybackSlip[];
  /** `can_attach_slip` from the shop's buyback row. */
  canEdit: boolean;
  holdingId: number | null;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const [addOpen, setAddOpen] = useState(false);
  const [removing, setRemoving] = useState<BuybackSlip | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  const handleRemove = async () => {
    if (!removing) return;
    setPending(true);
    setError('');
    try {
      await apiClient.rpc('fn_media_detach', { p_entity_media_id: removing.entity_media_id });
      setRemoving(null);
      onChanged();
    } catch (err) {
      setRemoving(null);
      setError(errText(err, t));
      onChanged();
    } finally {
      setPending(false);
    }
  };

  return (
    <div>
      {error && <div className="alert alert-danger mb-2" role="alert"><span>{error}</span></div>}
      <BuybackSlipStrip
        slips={slips}
        onRemove={canEdit ? setRemoving : undefined}
        removing={pending}
        emptyText={t('partnerReturn.noSlipYet')}
      />
      {canEdit && slips.length < PARTNER_BUYBACK_SLIP_MAX && (
        <Button variant="outline" size="sm" className="mt-2" startIcon={<Plus size={14} />} onClick={() => setAddOpen(true)}
          data-action="BUYBACK_SLIP_ADD">
          {t('partnerReturn.addSlip')}
        </Button>
      )}

      <ConfirmDialog
        open={removing != null}
        onClose={() => setRemoving(null)}
        onConfirm={handleRemove}
        message={t('partnerReturn.confirmRemoveSlip')}
        confirmLabel={t('common.remove')}
        pending={pending}
      />

      <BuybackSlipAddModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        returnId={returnId}
        code={code}
        room={PARTNER_BUYBACK_SLIP_MAX - slips.length}
        holdingId={holdingId}
        onAdded={onChanged}
      />
    </div>
  );
}

function BuybackSlipAddModal({ open, onClose, returnId, code, room, holdingId, onAdded }: {
  open: boolean;
  onClose: () => void;
  returnId: number;
  code: string;
  room: number;
  holdingId: number | null;
  onAdded: () => void;
}) {
  const { t } = useTranslation();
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
    if (staged.length === 0 || holdingId == null) return;
    setBusy(true);
    setError('');
    let done = 0;
    try {
      for (const file of staged) {
        await uploadBuybackSlip(returnId, file, holdingId);
        done += 1;
        setStaged(prev => prev.slice(1));
      }
      setAdded(done);
      setView('done');
      onAdded();
    } catch (err) {
      if (done > 0) onAdded();
      setError(errText(err, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={handleClose} maxWidth="32rem" width="100%" ariaLabel={t('partnerReturn.addSlip')}>
      <div className="modal-header">
        <h2 className="modal-title">{t('partnerReturn.addSlip')}</h2>
        <button type="button" className="modal-close-btn" onClick={handleClose} aria-label={t('common.close')}>&times;</button>
      </div>

      {view === 'form' ? (
        <>
          <div className="modal-content min-w-0">
            <div className="mb-3 px-3 py-2.5 rounded-md bg-surface border border-line text-sm">
              <div className="font-semibold tabular-nums">{code}</div>
              <div className="text-xs text-subtle mt-1">{t('partnerReturn.slipHint')}</div>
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
            <Button variant="ghost" onClick={handleClose} disabled={busy}>{t('common.cancel')}</Button>
            <Button color="primary" onClick={() => { void handleUpload(); }} disabled={busy || staged.length === 0}>
              {busy ? t('common.loading') : t('partnerReturn.attachSlips', { count: staged.length })}
            </Button>
          </div>
        </>
      ) : (
        <ActionDoneView
          headline={t('partnerReturn.slipAdded')}
          contractCode={code}
          detailRows={[{ label: t('partnerReturn.shopSlips'), value: t('partnerReturn.slipCount', { count: added }) }]}
          onClose={onClose}
        />
      )}

      <Modal open={confirmDiscard} onClose={() => setConfirmDiscard(false)} maxWidth="24rem" width="100%">
        <div className="modal-header"><h2 className="modal-title">{t('common.unsavedChanges')}</h2></div>
        <div className="modal-content"><p>{t('common.unsavedChangesMessage')}</p></div>
        <div className="modal-footer">
          <Button variant="ghost" onClick={() => setConfirmDiscard(false)}>{t('common.cancel')}</Button>
          <Button color="danger" onClick={() => { setConfirmDiscard(false); onClose(); }}>{t('common.discard')}</Button>
        </div>
      </Modal>
    </Modal>
  );
}
