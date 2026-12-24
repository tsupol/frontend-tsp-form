// "{name} sent {n} photos" (WO 2026-12-16 §4.2): photos a customer took with the NNF App camera,
// one card per run of photos, in the slip card's shape. Built from photo_batch only, never from
// message_text (that is the fallback old apps show). The location flag and the phone's shield (one
// per photo: a run can come from more than one phone) are facts for staff to weigh: no photo is hidden or marked bad because of them.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from 'tsp-form';
import { Camera, MapPin } from 'lucide-react';
import { AppDeviceMark } from '../../components/appDevice/AppDeviceMark';
import { DateTime } from '../../components/DateTime';
import { MediaLightboxKeyGallery, MediaThumbButton } from '../../components/MediaLightbox';
import { formatSmart } from '../../lib/format';
import { normalizeKey } from '../../lib/mediaPath';
import { lesseeRoleLabel } from './chatStatus';
import type { ChatBatchPhoto, ChatMessage, ChatPhotoBatch } from './chatTypes';

/** Thumbnails drawn before the rest become "+N" (the viewer still holds them all). */
const MAX_THUMBS = 10;

export function ChatPhotoBatchCard({ message, batch, lang }: {
  message: ChatMessage;
  batch: ChatPhotoBatch;
  lang: string;
}) {
  const { t } = useTranslation();
  const [viewing, setViewing] = useState<number | null>(null);

  // One list for thumbnails and viewer, so a photo's number is the same in both.
  const photos = (batch.photos ?? []).filter(p => p.lg || p.sm);
  const role = lesseeRoleLabel(batch.taken_by_role, t);
  const name = message.sender_name?.trim() || t('chat.customer');
  const time = formatSmart(batch.last_at, lang);
  const hidden = photos.length - MAX_THUMBS;

  return (
    <div
      className="@container w-full max-w-md bg-bg border border-line rounded-xl px-3 py-2.5 flex items-start gap-3"
      data-chat-bubble
      data-testid="chat-photo-batch"
    >
      <div className="hidden @[25rem]:flex shrink-0 w-9 h-9 rounded-full bg-primary-soft text-primary-fg items-center justify-center">
        <Camera size={18} />
      </div>
      <div className="min-w-0 flex-1 flex flex-col gap-2">
        <div className="flex items-baseline gap-x-3">
          <div className="min-w-0 flex-1 text-sm font-medium break-words">
            {t('chat.photoBatch.title', { name: role ? `${name} (${role})` : name, count: batch.count })}
          </div>
          <span className="shrink-0 text-[11px] text-subtle whitespace-nowrap">{time}</span>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {photos.slice(0, MAX_THUMBS).map((p, i) => {
            const more = i === MAX_THUMBS - 1 && hidden > 0 ? hidden : 0;
            return (
              <div key={p.photo_id} className="relative flex">
                <MediaThumbButton
                  mediaKey={normalizeKey((p.sm ?? p.lg)!)}
                  alt={more ? t('chat.photoBatch.more', { count: more }) : t('chat.photoBatch.open', { n: i + 1 })}
                  onClick={() => setViewing(i)}
                  className="w-16 h-16 rounded-lg border border-line p-0 overflow-hidden cursor-zoom-in hover:opacity-80 transition-opacity bg-surface"
                />
                {more > 0 && (
                  <div className="absolute inset-0 rounded-lg bg-black/60 text-white text-sm font-medium flex items-center justify-center pointer-events-none">
                    +{more}
                  </div>
                )}
                {more === 0 && (
                  <AppDeviceMark
                    result={p.app_device_result}
                    asset={p.app_device_asset}
                    assetId={p.app_device_asset_id}
                    size={16}
                    onImage
                    className="absolute bottom-0.5 right-0.5"
                  />
                )}
              </div>
            );
          })}
        </div>

        {batch.any_location_simulated === true && (
          <div>
            <Badge size="xs" color="warning" startIcon={<MapPin />} data-testid="chat-photo-simulated">
              {t('chat.photoBatch.simulatedAny')}
            </Badge>
          </div>
        )}
      </div>

      <MediaLightboxKeyGallery
        open={viewing !== null}
        onClose={() => setViewing(null)}
        mediaKeys={photos.map(p => normalizeKey((p.lg ?? p.sm)!))}
        index={viewing ?? 0}
        onIndexChange={setViewing}
        renderFooter={i => (photos[i] ? <PhotoFacts photo={photos[i]} /> : null)}
      />
    </div>
  );
}

/** Under the photo on screen: when the backend received it and what the app said about it. */
function PhotoFacts({ photo }: { photo: ChatBatchPhoto }) {
  const { t } = useTranslation();
  return (
    <div className="px-4 py-3 text-sm flex flex-wrap items-center gap-x-4 gap-y-1.5" data-testid="chat-photo-facts">
      <DateTime value={photo.received_at} />
      {photo.camera && <span>{t(`photoPoint.camera.${photo.camera}`, { defaultValue: photo.camera })}</span>}
      {photo.accuracy_m != null && (
        <span className="tabular-nums">± {t('photoPoint.m', { value: Math.round(photo.accuracy_m) })}</span>
      )}
      {photo.location_simulated === true && (
        <Badge size="xs" color="warning" startIcon={<MapPin />}>{t('photoPoint.simulated')}</Badge>
      )}
      <AppDeviceMark
        result={photo.app_device_result}
        asset={photo.app_device_asset}
        assetId={photo.app_device_asset_id}
        showLabel
      />
    </div>
  );
}
