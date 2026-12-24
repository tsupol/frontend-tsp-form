// Contract photo album — a per-group summary on the page, full management in a
// modal.
//
// One album per contract, organised into groups (mig 1252): the required
// handover groups, optional ones, and "general" (ATTACHMENT), where phone
// captures land. Photos attach via two paths:
//   - In-app: a group's "Add photo" → fn_media_attach.
//   - QR / Mobile Capture Bridge: phone scans, uploads, auto-attaches into
//     "general"; we mint the session + render the QR and poll.
//
// The page box answers "are the required photos in?" — one row per required
// group with its thumbnails, optional groups only once they hold photos. The
// checklist (fn_contract_photo_status) decides done-ness; never counted here.
//
// Only a financier's shops sort photos into groups — their close-out checks
// them. Every other contract keeps one flat album: a strip on the page, the
// general group in the window, nothing "required" or "missing".

import { useState, useEffect, useRef, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Modal, Tooltip } from 'tsp-form';
import { QRCodeSVG } from 'qrcode.react';
import {
  Plus, XCircle, ImageOff, Image as ImageIcon, Loader2, CheckCircle2, AlertCircle, Info, History,
} from 'lucide-react';
import { useMediaUrl } from '../../hooks/useMediaUrl';
import { useBranchIsPartner } from '../../hooks/useAllowedPaymentMethods';
import { useAuth } from '../../contexts/AuthContext';
import { normalizeKey } from '../../lib/mediaPath';
import { MediaLightboxKeyGallery } from '../../components/MediaLightbox';
import { useMobileCaptureSession, type MobileCaptureSession } from './workspace/useMobileCaptureSession';
import { ContractPhotoGroups, ChecklistSummary } from './ContractPhotoGroups';
import { CustomerCaptureLinkButton } from './CustomerCaptureLink';
import { CaptureLinksModal } from './CaptureLinksModal';
import { PhotoPointPanel } from './PhotoPointPanel';
import { AppDeviceMark } from '../../components/appDevice/AppDeviceMark';
import { useContractPhotoPoints, photoPointsKey, captureLinksKey, type PhotoPoint } from './captureEvidence';
import {
  useContractPhotoStatus, useContractAlbumPhotos, photosKey, statusKey, isCreditPhotoSlot, CREDIT_PHOTO_SLOTS,
  type ContractPhoto, type PhotoStatusSlot,
} from './contractPhotoStatus';

const USAGE_TYPE = 'ATTACHMENT';
const ROW_THUMBS = 3; // thumbnails per group row before "+N"
const STRIP_LIMIT = 6; // thumbnails in the ungrouped strip before "+N"

function pickThumbKey(m: ContractPhoto): string | null {
  const v = m.variants_json ?? {};
  return v.sm || v.md || v.lg || v.original || m.storage_path || null;
}
function pickFullKey(m: ContractPhoto): string | null {
  const v = m.variants_json ?? {};
  return v.md || v.lg || v.original || v.sm || m.storage_path || null;
}
// ── Page section — per-group summary + a single button into the manage modal ──

export function ContractAttachments({
  contractId,
  contractCode,
  branchId,
  className,
  stage = 'signing',
}: {
  contractId: number;
  contractCode: string | null;
  /** The contract's branch — a financier's shop sorts its photos into groups
   *  checked at its close-out; any other branch keeps one flat album. */
  branchId?: number | null;
  className?: string;
  /** `draft` = the new-contract screen. These are handover photos, taken at
   *  signing and handover, so before that nothing says "required" or
   *  "missing" — a note says when they're taken; counts stay neutral. */
  stage?: 'draft' | 'signing';
}) {
  const draft = stage === 'draft';
  const { t, i18n } = useTranslation();
  // A shop only ever sees its own contracts, and can't read the branch
  // lookup (its copy has no company type) — so its own session answers.
  // A branch the user can't read counts as not a financier's: flat album.
  const { isDealPartner, isFundBranch: sessionIsFund } = useAuth();
  const { isFundBranch: branchIsFund } = useBranchIsPartner(isDealPartner ? null : branchId);
  // Undefined while the branch loads — the box waits rather than flip views.
  const grouped = isDealPartner ? sessionIsFund : branchIsFund;
  const draftNote = grouped ? t('contractPhotos.draftNotePartner') : null;
  const isThai = i18n.language === 'th';
  const queryClient = useQueryClient();
  const [manageOpen, setManageOpen] = useState(false);
  // Index into `shown` — the viewer pages through every photo the box shows.
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [linksOpen, setLinksOpen] = useState(false);
  // Where each QR / link photo was taken (staff only — off for a shop).
  const { data: points = [] } = useContractPhotoPoints(contractId);

  const { data: status } = useContractPhotoStatus(contractId);
  const allSlots: PhotoStatusSlot[] = status?.slots ?? [];
  const { data: allPhotos = [] } = useContractAlbumPhotos(contractId, allSlots.map(s => s.slot));
  // A shop's credit-support groups (mig 1559) have their own card beside the
  // approval step — this box is the handover album, so it leaves them out.
  // Staff see every group here.
  const slots = isDealPartner ? allSlots.filter(s => !isCreditPhotoSlot(s.slot)) : allSlots;
  const photos = isDealPartner ? allPhotos.filter(p => !isCreditPhotoSlot(p.usage_type)) : allPhotos;

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: photosKey(contractId) });
    queryClient.invalidateQueries({ queryKey: statusKey(contractId) });
    queryClient.invalidateQueries({ queryKey: ['contract-attachments', contractId] });
    queryClient.invalidateQueries({ queryKey: ['contract-attachments-count', contractId] });
    // Keep the detail panel's own photo list (ContractDetailPanel uses a
    // separate 'contract-media' query) in sync when photos change here.
    queryClient.invalidateQueries({ queryKey: ['contract-media', contractId] });
    queryClient.invalidateQueries({ queryKey: photoPointsKey(contractId) });
    queryClient.invalidateQueries({ queryKey: captureLinksKey(contractId) });
  };

  // Phone capture lives here, not in the window: closing the window must not
  // end it. One QR per visit — reopening shows the same code until the session
  // expires or is used up, and photos the phone sends meanwhile still land.
  // Polls fast then fading from each opening and stops after 5 min
  // (lib/capturePoll) — it used to poll every 3 s until the session expired.
  const [manageOpenedAt, setManageOpenedAt] = useState<number | null>(null);
  const capture = useMobileCaptureSession(contractId, contractCode, { pollSince: manageOpenedAt });
  useEffect(() => {
    if (manageOpen) setManageOpenedAt(Date.now());
    if (manageOpen && (capture.phase === 'idle' || capture.phase === 'done' || capture.phase === 'error')) capture.start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manageOpen]);
  useEffect(() => {
    if (capture.uploadCount > 0) refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [capture.uploadCount]);

  const photosIn = (slot: string) => photos.filter(p => p.usage_type === slot);
  const label = (s: PhotoStatusSlot) => (isThai ? s.label_th : s.label_en);
  const requiredRows = grouped ? slots.filter(s => s.required) : [];
  const otherRows = grouped ? slots.filter(s => !s.required && photosIn(s.slot).length > 0) : [];
  // Required rows first, then the optional groups that hold photos — the
  // viewer pages through exactly what the box shows, in that order. Ungrouped,
  // the whole album in one strip.
  const shown = grouped ? [...requiredRows, ...otherRows].flatMap(s => photosIn(s.slot)) : photos;
  const strip = shown.slice(0, STRIP_LIMIT);
  const shownKeys = shown.map(m => { const k = pickFullKey(m); return k ? normalizeKey(k) : ''; });
  const pointOf = (p: ContractPhoto) => points.find(x => x.entity_media_id === p.entity_media_id);
  const indexOf = (p: ContractPhoto) => shown.findIndex(x => x.entity_media_id === p.entity_media_id);
  const missingCount = requiredRows.filter(s => !s.ok).length;

  return (
    <div className={`border border-line rounded-md px-4 py-3 ${className ?? ''}`}>
      <div className="flex items-center justify-between gap-2 mb-2">
        <h3 className="min-w-0 text-xs font-semibold text-subtle uppercase tracking-wider flex items-center gap-1.5 flex-wrap">
          <ImageIcon size={13} />
          {draft && grouped ? t('contractPhotos.handoverTitle') : t('contract.attachments', { defaultValue: 'Photos' })}
          {grouped === false && photos.length > 0 && (
            <span className="normal-case font-normal text-subtler">{photos.length}</span>
          )}
          {!draft && status && requiredRows.length > 0 && (
            missingCount > 0 ? (
              <span className="normal-case font-medium text-warning-fg">{t('contractPhotos.summaryMissing', { count: missingCount })}</span>
            ) : (
              <span className="normal-case font-medium text-success-fg">{t('contractPhotos.ok')}</span>
            )
          )}
        </h3>
        <div className="flex items-center gap-2 flex-wrap justify-end">
          {!isDealPartner && (
            <Tooltip content={t('captureLinks.title')} placement="top">
              <Button
                variant="outline"
                size="sm"
                startIcon={<History />}
                aria-label={t('captureLinks.title')}
                onClick={() => setLinksOpen(true)}
                data-testid="capture-links-open"
              />
            </Tooltip>
          )}
          <CustomerCaptureLinkButton contractId={contractId} contractCode={contractCode} onUploaded={refresh} />
          <Button
            variant="outline"
            size="sm"
            className="shrink-0 whitespace-nowrap"
            startIcon={<Plus size={14} />}
            onClick={() => setManageOpen(true)}
          >
            {t('contract.attachmentsManage', { defaultValue: 'Add / manage' })}
          </Button>
        </div>
      </div>

      {draft && draftNote && (
        <div className="alert alert-info mb-3">
          <Info size={16} />
          <span>{draftNote}</span>
        </div>
      )}

      {!status || grouped === undefined ? (
        <div className="py-3 flex justify-center"><Loader2 size={16} className="animate-spin text-subtler" /></div>
      ) : !grouped ? (
        photos.length === 0 ? (
          <button
            type="button"
            onClick={() => setManageOpen(true)}
            className="w-full text-xs text-subtler italic py-3 text-center border border-dashed border-line rounded-md hover:bg-surface-hover transition-colors cursor-pointer bg-transparent"
          >
            {t('contract.attachmentsEmpty', { defaultValue: 'No photos yet. Add one.' })}
          </button>
        ) : (
          <div className="flex items-center gap-2 flex-wrap">
            {strip.map((p, i) => (
              <StripThumb key={p.entity_media_id} media={p} point={pointOf(p)} size="lg" onPreview={() => setLightboxIndex(i)} />
            ))}
            {shown.length > strip.length && (
              <button
                type="button"
                onClick={() => setManageOpen(true)}
                className="w-14 h-14 shrink-0 rounded-md border border-line bg-surface text-subtle text-xs font-medium flex items-center justify-center hover:bg-surface-hover hover:text-fg transition-colors cursor-pointer"
              >
                +{shown.length - strip.length}
              </button>
            )}
          </div>
        )
      ) : (
        <div className="flex flex-col">
          {requiredRows.map(s => (
            <GroupRow
              key={s.slot}
              label={label(s)}
              ok={s.ok}
              neutral={draft}
              photos={photosIn(s.slot)}
              onOpen={() => setManageOpen(true)}
              pointOf={pointOf}
              onPreview={(p) => setLightboxIndex(indexOf(p))}
            />
          ))}
          {otherRows.length > 0 && (
            <button
              type="button"
              onClick={() => setManageOpen(true)}
              className="mt-1 pt-2 border-t border-line text-left text-xs text-subtle bg-transparent border-x-0 border-b-0 p-0 cursor-pointer hover:text-fg"
            >
              {t('contractPhotos.summaryOthers')}{' '}
              {otherRows.map(s => `${label(s)} ${photosIn(s.slot).length}`).join(' · ')}
            </button>
          )}
          {requiredRows.length === 0 && otherRows.length === 0 && (
            <button
              type="button"
              onClick={() => setManageOpen(true)}
              className="w-full text-xs text-subtler italic py-3 text-center border border-dashed border-line rounded-md hover:bg-surface-hover transition-colors cursor-pointer bg-transparent"
            >
              {t('contract.attachmentsEmpty', { defaultValue: 'No photos yet. Add one.' })}
            </button>
          )}
        </div>
      )}

      <MediaLightboxKeyGallery
        open={lightboxIndex != null}
        onClose={() => setLightboxIndex(null)}
        mediaKeys={shownKeys}
        index={lightboxIndex ?? 0}
        onIndexChange={setLightboxIndex}
        alt={t('contract.attachments', { defaultValue: 'Photos' })}
        renderFooter={(i) => {
          const point = points.find(p => p.entity_media_id === shown[i]?.entity_media_id);
          return point ? <PhotoPointPanel point={point} /> : null;
        }}
      />

      <CaptureLinksModal
        open={linksOpen}
        onClose={() => setLinksOpen(false)}
        contractId={contractId}
        contractCode={contractCode}
      />

      <ManageModal
        open={manageOpen}
        onClose={() => setManageOpen(false)}
        contractId={contractId}
        capture={capture}
        draft={draft}
        draftNote={draftNote}
        grouped={grouped !== false}
        excludeSlots={isDealPartner ? CREDIT_PHOTO_SLOTS : undefined}
      />
    </div>
  );
}

/** One required group: tick or warning, its name, and its first thumbnails —
 *  or a dashed empty tile. The row opens the window; a thumbnail zooms. */
function GroupRow({ label, ok, neutral, photos, pointOf, onOpen, onPreview }: {
  pointOf: (p: ContractPhoto) => PhotoPoint | undefined;
  label: string;
  ok: boolean;
  /** No tick / warning — before signing nothing is "missing" yet. */
  neutral?: boolean;
  photos: ContractPhoto[];
  onOpen: () => void;
  onPreview: (p: ContractPhoto) => void;
}) {
  const visible = photos.slice(0, ROW_THUMBS);
  const more = photos.length - visible.length;
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); } }}
      className="flex items-center gap-2 py-1.5 rounded-md hover:bg-surface-hover cursor-pointer -mx-1 px-1"
    >
      {neutral ? null : ok
        ? <CheckCircle2 size={14} className="text-success shrink-0" />
        : <AlertCircle size={14} className="text-warning-fg shrink-0" />}
      <span className={`text-sm flex-1 min-w-0 truncate ${ok || neutral ? '' : 'text-warning-fg'}`}>{label}</span>
      <div className="flex items-center gap-1 shrink-0">
        {visible.length === 0 ? (
          <span className={`w-10 h-10 rounded-md border border-dashed ${neutral ? 'border-line' : 'border-warning-border'}`} />
        ) : visible.map(p => (
          <StripThumb key={p.entity_media_id} media={p} point={pointOf(p)} onPreview={() => onPreview(p)} />
        ))}
        {more > 0 && <span className="text-xs text-subtle w-6 text-center">+{more}</span>}
      </div>
    </div>
  );
}

function StripThumb({
  media,
  point,
  size = 'sm',
  onPreview,
}: {
  media: ContractPhoto;
  /** Where and how it was taken; an app photo gets its phone's shield in the corner. */
  point?: PhotoPoint;
  /** `lg` for the ungrouped strip, where the photos are the whole box. */
  size?: 'sm' | 'lg';
  onPreview: () => void;
}) {
  const thumbKey = pickThumbKey(media);
  const { url } = useMediaUrl(thumbKey ? normalizeKey(thumbKey) : null);
  const thumb = (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onPreview(); }}
      className={`${size === 'lg' ? 'w-14 h-14' : 'w-10 h-10'} shrink-0 rounded-md border border-line overflow-hidden bg-surface flex items-center justify-center cursor-zoom-in p-0`}
      aria-label="Preview photo"
    >
      {url ? (
        <img src={url} alt={media.caption ?? ''} className="w-full h-full object-cover" />
      ) : (
        <ImageOff size={14} className="text-subtler" />
      )}
    </button>
  );
  if (point?.channel !== 'APP') return thumb;
  return (
    <span className="relative inline-flex shrink-0">
      {thumb}
      <AppDeviceMark
        result={point.app_device_result}
        asset={point.app_device_asset}
        assetId={point.app_device_asset_id}
        size={size === 'lg' ? 16 : 12}
        onImage
        className="absolute bottom-0.5 right-0.5"
      />
    </span>
  );
}

// ── Manage modal — pinned band (QR + checklist + "general") over the groups ──
//
// The band never scrolls: the QR, what's still missing, and the "general"
// group the phone's photos land in. The handover groups scroll below it, and a
// photo is dragged from the band down into its group (or moved from its ⋯ menu).

function ManageModal({
  open,
  onClose,
  contractId,
  capture,
  draft,
  draftNote,
  grouped,
  excludeSlots,
}: {
  open: boolean;
  onClose: () => void;
  contractId: number;
  /** Owned by the page section so it outlives this window. */
  capture: MobileCaptureSession;
  /** Before signing: the note instead of "missing", no required badges. */
  draft?: boolean;
  draftNote?: string | null;
  /** False = one flat album: the general group, no checklist, nothing to drag into. */
  grouped: boolean;
  /** Groups drawn elsewhere (a shop's credit-support card). */
  excludeSlots?: string[];
}) {
  const { t } = useTranslation();
  const { phase, session, status, error: qrError, uploadCount } = capture;
  const { data: photoStatus } = useContractPhotoStatus(contractId);
  const scrollRef = useRef<HTMLDivElement>(null);
  // Escape cancels a drag; it must not also close the window. The flag drops
  // a moment after the drag ends, since the window may hear the key second.
  const draggingRef = useRef(false);
  const handleDragging = useCallback((d: boolean) => {
    if (d) draggingRef.current = true;
    else setTimeout(() => { draggingRef.current = false; }, 300);
  }, []);
  const guardedClose = () => { if (!draggingRef.current) onClose(); };
  const friendlyQrError = qrError ? (t(qrError, { ns: 'apiErrors', defaultValue: '' }) || qrError) : '';

  return (
    <Modal open={open} onClose={guardedClose} maxWidth="40rem" width="100%">
      <div className="modal-header">
        <h2 className="modal-title">{t('contract.attachmentsManageTitle', { defaultValue: 'Manage photos' })}</h2>
        <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Close">&times;</button>
      </div>

      <ContractPhotoGroups
        contractId={contractId}
        hideBanner
        hideRequired={draft || !grouped}
        pinnedSlot={grouped ? USAGE_TYPE : undefined}
        ungroupedSlot={grouped ? undefined : USAGE_TYPE}
        excludeSlots={excludeSlots}
        scrollRef={scrollRef}
        onDraggingChange={handleDragging}
        renderLayout={({ pinned, body }) => (
          <>
            <div className="flex-none border-b border-line px-4 py-3 flex items-start gap-3">
              <div className="shrink-0 flex flex-col items-center gap-1 w-[104px]">
                <div className="w-[104px] h-[104px] rounded-md border border-line bg-white p-2 flex items-center justify-center">
                  {session && phase !== 'error' ? (
                    <QRCodeSVG value={session.qr_payload} size={88} />
                  ) : phase === 'error' ? (
                    <XCircle size={20} className="text-danger" />
                  ) : (
                    <Loader2 size={18} className="animate-spin text-subtler" />
                  )}
                </div>
                <span className="text-[11px] leading-tight text-subtle text-center">
                  {phase === 'error'
                    ? friendlyQrError
                    : <>{t('contract.attachmentsQrShort')}{session && <> · {uploadCount}/{status?.max_uploads ?? session.max_uploads}</>}</>}
                </span>
              </div>
              <div className="min-w-0 flex-1 flex flex-col gap-2">
                {!grouped
                  ? <p className="text-sm text-subtle">{t('contract.attachmentsQrHint')}</p>
                  : draft
                    ? <p className="text-sm text-subtle">{draftNote}</p>
                    : <ChecklistSummary contractId={contractId} />}
                {pinned}
              </div>
            </div>
            <div ref={scrollRef} className="modal-content">{body}</div>
          </>
        )}
      />

      {/* Photos save as they're added, so this finishes rather than discards —
          and becomes the main button once the required groups are filled. */}
      <div className="modal-footer">
        <Button color={photoStatus?.complete || draft || !grouped ? 'primary' : undefined} onClick={onClose}>
          {t('common.done')}
        </Button>
      </div>
    </Modal>
  );
}
