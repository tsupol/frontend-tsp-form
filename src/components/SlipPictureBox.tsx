// The slip's own picture, big enough to read the amount on it, for a window that
// asks the reviewer to judge the amount (แก้ยอด when the system could not read it,
// the typed confirm before อนุมัติ). Pressing it opens the zoom gallery. Reads the
// same query as the review panel, so it is usually already loaded.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { ImageOff } from 'lucide-react';
import { apiClient } from '../lib/api';
import { normalizeKey } from '../lib/mediaPath';
import { MediaLightboxKeyGallery, MediaThumbButton } from './MediaLightbox';

interface SlipMedia {
  entity_media_id: number;
  storage_path: string;
  variants_json: Record<string, string> | null;
}

export function SlipPictureBox({ submissionId, className = 'h-56' }: {
  submissionId: number | null;
  /** Height of the picture box (the picture is shown whole inside it). */
  className?: string;
}) {
  const { t } = useTranslation();
  const [zoomIndex, setZoomIndex] = useState<number | null>(null);
  const { data: media = [], isLoading } = useQuery({
    queryKey: ['payment-submission-slips', submissionId],
    queryFn: () => apiClient.get<SlipMedia[]>(
      `/v_entity_media?entity_type=eq.PAYMENT_SUBMISSION&entity_id=eq.${submissionId}&order=sort_order`,
    ),
    enabled: submissionId != null,
  });

  const box = `${className} w-full rounded-md border border-line bg-surface overflow-hidden`;
  if (isLoading) return <div className={`${box} animate-pulse`} />;
  if (media.length === 0) {
    return (
      <div className={`${box} flex flex-col items-center justify-center gap-2 text-sm text-subtle`}>
        <ImageOff size={24} />
        <span>{t('paymentSubmissions.noSlip')}</span>
      </div>
    );
  }

  const shownKey = (m: SlipMedia) => {
    const v = m.variants_json ?? {};
    return normalizeKey(v.lg || v.md || v.medium || v.original || m.storage_path);
  };
  const fullKeys = media.map(m => {
    const v = m.variants_json ?? {};
    return normalizeKey(v.original || v.lg || v.md || v.medium || m.storage_path);
  });

  return (
    <>
      <div className="flex gap-2" data-testid="slip-picture-box">
        {media.map((m, i) => (
          <MediaThumbButton
            key={m.entity_media_id}
            mediaKey={shownKey(m)}
            alt="slip"
            fit="contain"
            className={`${box} p-0 cursor-zoom-in`}
            onClick={() => setZoomIndex(i)}
          />
        ))}
      </div>
      <MediaLightboxKeyGallery
        open={zoomIndex != null}
        onClose={() => setZoomIndex(null)}
        mediaKeys={fullKeys}
        index={zoomIndex ?? 0}
        onIndexChange={setZoomIndex}
        alt="slip"
      />
    </>
  );
}
