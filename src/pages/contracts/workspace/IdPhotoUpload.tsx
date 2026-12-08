import { useTranslation } from 'react-i18next';
import type { UploadedImage } from 'tsp-form';
import { CheckCircle, Upload } from 'lucide-react';
import { useMediaUrl } from '../../../hooks/useMediaUrl';
import { useIdPhotoPicker } from './useIdPhotoPicker';

export function IdPhotoUpload({ icon, label, type, fileUrl, uploading, onUpload, disabled, cacheBust = 0, presentWithoutKey }: {
  icon: React.ReactNode;
  label: string;
  type: string;
  fileUrl: string | null;
  uploading: boolean;
  onUpload: (imgs: UploadedImage[]) => void;
  disabled?: boolean;
  cacheBust?: number;
  /** Shows the "uploaded" checkmark when the host doesn't have a resolvable key
      (e.g. a flow that only tracks a boolean). When set, fileUrl is ignored. */
  presentWithoutKey?: boolean;
}) {
  const { url: displayUrl } = useMediaUrl(fileUrl, cacheBust);
  const { t } = useTranslation();
  const picker = useIdPhotoPicker(type, onUpload, disabled || uploading);
  const isDisabled = picker.isDisabled;
  const hasPhoto = presentWithoutKey || !!fileUrl;
  const showThumb = !!fileUrl;

  // Same box as the documents step's other sections: title row inside, its
  // status beside the title, the picture below.
  return (
    <div className="border border-line rounded-md px-4 py-3">
      <div className="flex items-center gap-1.5 mb-2">
        <h3 className="text-xs font-semibold text-subtle uppercase tracking-wider flex items-center gap-1.5">
          {icon}
          {label}
        </h3>
        {hasPhoto && <CheckCircle size={13} className="text-success shrink-0" />}
        {uploading && <span className="text-xs text-subtle">{t('common.loading')}</span>}
      </div>

      <button
        type="button"
        onClick={picker.pick}
        disabled={isDisabled}
        className={
          'w-full block ' +
          (hasPhoto
            ? 'relative group rounded-lg overflow-hidden h-40 bg-surface-shallow border border-solid border-line hover:border-primary transition-colors cursor-pointer disabled:cursor-not-allowed'
            : 'flex items-center justify-center gap-2 h-40 rounded-lg border-2 border-dashed border-line hover:border-primary hover:bg-surface-hover transition-colors text-subtle text-sm cursor-pointer disabled:cursor-not-allowed disabled:opacity-50 bg-transparent')
        }
      >
        {hasPhoto ? (
          <>
            {showThumb && displayUrl ? (
              <img src={displayUrl} alt="" className="w-full h-full object-contain" />
            ) : showThumb ? (
              <div className="w-full h-full animate-pulse" />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-subtle">
                <CheckCircle size={24} className="text-success" />
                <span className="text-xs">{t('workspace.clickToReplace')}</span>
              </div>
            )}
            <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-colors flex items-center justify-center">
              <span className="text-white text-xs font-medium opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-1.5">
                <Upload size={14} />
                {t('workspace.clickToReplace')}
              </span>
            </div>
          </>
        ) : (
          <>
            <Upload size={16} className="opacity-50" />
            <span>{t('workspace.clickOrDrag')}</span>
          </>
        )}
      </button>

      {picker.elements}
    </div>
  );
}
