// A bank account's payment QR, for a customer to scan at the counter. Laid out like the
// app's other QR windows (sign / view QR): a title, whose account it is, the QR on a
// white card at a size a phone camera reads from a screen, and one line saying what it
// is for. The picture is the whole card the bank issued (work order 2026-11-27
// bank_qr_upload_forced_square_crop) — header, shop name, shop code — where the code
// itself is a part. So the card is 288px wide and as tall as its own shape asks, up to
// 60% of the screen: never cut (object-contain), a tall card simply gets taller. In a
// 224px square a Merchant Pro card left the code ~70px wide. Tapping still opens the
// zoomable viewer. The data must outlive `open`: the caller clears its selection on
// close, so the last account is held while the window animates out.

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Modal } from 'tsp-form';
import { BankAccountLine } from './BankAccountLine';
import { MediaLightbox } from './MediaLightbox';
import { publicMediaUrl } from '../lib/mediaPath';
import type { BankAccountLike } from '../lib/bankAccount';

export interface AccountQr {
  /** Window title, e.g. "QR ค่างวด". */
  title: string;
  /** What the QR is for, under it. */
  hint?: string;
  account: BankAccountLike;
  /** Storage key of the PUBLIC QR image. */
  qrKey: string;
}

export function AccountQrModal({ qr: qrProp, onClose }: { qr: AccountQr | null; onClose: () => void }) {
  const { t } = useTranslation();
  const last = useRef(qrProp);
  if (qrProp) last.current = qrProp;
  const qr = qrProp ?? last.current;
  const [zoom, setZoom] = useState(false);
  // The card's height is only known once the picture arrives; until then a square of
  // the same width holds the place.
  const [loaded, setLoaded] = useState(false);
  const qrKey = qr?.qrKey;
  useEffect(() => { setLoaded(false); }, [qrKey]);

  return (
    <Modal open={!!qrProp} onClose={onClose} maxWidth="26rem" width="100%">
      <div className="modal-header">
        <h2 className="modal-title">{qr?.title}</h2>
        <button type="button" className="modal-close-btn" onClick={onClose} aria-label={t('common.close')}>&times;</button>
      </div>
      <div className="modal-content">
        {qr && (
          <div className="flex flex-col items-center gap-4" data-testid="account-qr-modal">
            <div className="w-full px-3 py-2.5 rounded-md bg-surface border border-line">
              <BankAccountLine account={qr.account} showWhere={false} />
            </div>
            {/* White card even in dark mode: a QR needs a light quiet zone to scan. */}
            <button type="button" className="rounded-lg border border-line bg-white p-3 cursor-zoom-in" onClick={() => setZoom(true)} aria-label={t('common.zoomImage')} data-testid="account-qr-zoom">
              {!loaded && <div className="w-72 max-w-full aspect-square" />}
              <img
                src={publicMediaUrl(qr.qrKey)}
                alt={qr.title}
                onLoad={() => setLoaded(true)}
                onError={() => setLoaded(true)}
                className={loaded ? 'block w-72 max-w-full h-auto max-h-[60dvh] object-contain' : 'hidden'}
              />
            </button>
            {qr.hint && <p className="text-sm text-subtle text-center">{qr.hint}</p>}
            <MediaLightbox open={zoom} onClose={() => setZoom(false)} mediaKey={qr.qrKey} alt={qr.title} />
          </div>
        )}
      </div>
      <div className="modal-footer">
        <Button variant="outline" onClick={onClose}>{t('common.close')}</Button>
      </div>
    </Modal>
  );
}
