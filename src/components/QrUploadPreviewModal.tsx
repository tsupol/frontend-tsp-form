// Look before a payment QR is uploaded: the whole picture as it will be saved, and a
// button to upload it (work order 2026-11-27 BUG bank_qr_upload_forced_square_crop).
//
// The picture is sent as it is — no crop, no resize, same file type. The card a bank
// issues is tall (Bangkok Bank Merchant Pro is 1016×1571) and carries the shop name,
// account name and shop code that staff check slips against; a square crop (11-10 to
// 11-27) cut the header and the shop code away. Only HEIC is changed, to JPEG, by the
// caller before it gets here, since browsers outside Safari cannot show it.
// Always mounted; `source` opens it and is held through the close animation.

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Modal } from 'tsp-form';
import { Upload } from 'lucide-react';
import { ModalErrorBand } from './ModalErrorBand';

/** be-media's MAX_UPLOAD_BYTES (8 MB). Past it be-media answers only "multipart parse
 *  failed", so the size is checked here to say so in words. */
const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

const fmtSize = (bytes: number) => (bytes >= 1024 * 1024
  ? `${(bytes / 1024 / 1024).toFixed(1)} MB`
  : `${Math.max(1, Math.round(bytes / 1024))} KB`);

export function QrUploadPreviewModal({ source: sourceProp, onConfirm, onCancel }: {
  /** The picked file (HEIC already turned into JPEG); non-null opens the window. */
  source: File | null;
  /** The same file, unchanged. */
  onConfirm: (file: File) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const last = useRef(sourceProp);
  if (sourceProp) last.current = sourceProp;
  const source = sourceProp ?? last.current;

  const [url, setUrl] = useState<string | null>(null);
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    if (!source) return;
    const u = URL.createObjectURL(source);
    setUrl(u);
    setDims(null);
    let cancelled = false;
    createImageBitmap(source).then((bmp) => {
      if (!cancelled) setDims({ w: bmp.width, h: bmp.height });
      bmp.close();
    }).catch(() => {
      if (!cancelled) setDims({ w: 1, h: 1 });
    });
    return () => { cancelled = true; URL.revokeObjectURL(u); };
  }, [source]);

  const tooLarge = !!source && source.size > MAX_UPLOAD_BYTES;

  return (
    <Modal open={sourceProp != null} onClose={onCancel} maxWidth="26rem" width="100%" ariaLabel={t('settings.bankAccounts.qr.previewTitle')}>
      <div className="modal-header">
        <h2 className="modal-title">{t('settings.bankAccounts.qr.previewTitle')}</h2>
        <button type="button" className="modal-close-btn" onClick={onCancel} aria-label={t('common.close')}>&times;</button>
      </div>
      <div className="modal-content min-w-0">
        <p className="text-sm text-subtle mb-3">{t('settings.bankAccounts.qr.previewHint')}</p>
        <div className="flex flex-col items-center gap-2" data-testid="qr-upload-preview">
          {/* White card even in dark mode: the QR shows as it will on the counter. */}
          {dims && url ? (
            <div className="rounded-lg border border-line bg-white p-2 max-w-full">
              <img
                src={url}
                alt={t('settings.bankAccounts.qr.label')}
                className="block max-w-full h-auto max-h-[55dvh] object-contain"
                style={{ aspectRatio: `${dims.w} / ${dims.h}` }}
              />
            </div>
          ) : (
            // Same footprint while the picture's size is read, so nothing jumps.
            <div className="w-56 h-80 max-w-full rounded-lg bg-surface-shallow animate-pulse" />
          )}
          {source && (
            <p className="text-xs text-subtle tabular-nums" data-testid="qr-upload-preview-info">
              {dims && dims.w > 1 ? `${dims.w} × ${dims.h} px · ` : ''}{fmtSize(source.size)}
            </p>
          )}
        </div>
      </div>
      <ModalErrorBand message={tooLarge ? t('settings.bankAccounts.qr.tooLarge', { size: source ? fmtSize(source.size) : '' }) : null} />
      <div className="modal-footer">
        <Button variant="ghost" onClick={onCancel}>{t('common.cancel')}</Button>
        <Button
          color="primary"
          startIcon={<Upload />}
          onClick={() => { if (source) onConfirm(source); }}
          disabled={!source || tooLarge}
          data-testid="qr-upload-confirm"
        >
          {t('settings.bankAccounts.qr.previewConfirm')}
        </Button>
      </div>
    </Modal>
  );
}
