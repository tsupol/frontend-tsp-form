import { useState, useRef } from 'react';
import type { UploadedImage } from 'tsp-form';
import { useUploadSpec } from '../../../hooks/useMediaUrl';
import {
  IdPhotoCropModal,
  buildWebpVariantsFromImage,
  pickPrimaryLabel,
  type IdPhotoCropResult,
  type ResizedTarget,
} from '../../../components/IdPhotoCropModal';

/** Pick a photo, crop it, and hand over the upload-ready image: the box below
 *  uses it, and so does a plain button elsewhere (the customer page's
 *  "add/replace ID card"). Render `elements` once, anywhere. */
export function useIdPhotoPicker(type: string, onUpload: (imgs: UploadedImage[]) => void, disabled = false) {
  const spec = useUploadSpec(type);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pickedFile, setPickedFile] = useState<File | null>(null);
  const isDisabled = disabled || !spec.spec;

  const pick = () => {
    if (isDisabled) return;
    fileInputRef.current?.click();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setPickedFile(f);
  };

  const handleCropConfirm = async (result: IdPhotoCropResult) => {
    const sourceFile = pickedFile;
    if (!sourceFile || !spec.spec) return;
    try {
      const baseName = sourceFile.name.replace(/\.[^.]+$/, '');
      const targets: ResizedTarget[] = spec.spec.sizes.map(s => ({ label: s.label, width: s.width }));
      const variants = await buildWebpVariantsFromImage(result.croppedImage, baseName, targets, spec.spec.quality);
      const primaryLabel = pickPrimaryLabel(targets);
      const primary = variants[primaryLabel]?.file ?? Object.values(variants)[0]?.file;
      if (!primary) throw new Error('No variant produced');

      const image: UploadedImage = {
        id: Math.random().toString(36).slice(2),
        originalFile: sourceFile,
        originalWidth: result.croppedImage.naturalWidth,
        originalHeight: result.croppedImage.naturalHeight,
        originalSize: sourceFile.size,
        file: primary,
        preview: '',
        width: result.croppedImage.naturalWidth,
        height: result.croppedImage.naturalHeight,
        size: primary.size,
        variants,
      };

      setPickedFile(null);
      onUpload([image]);
    } finally {
      URL.revokeObjectURL(result.croppedUrl);
    }
  };

  const elements = (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleFileChange}
        disabled={isDisabled}
      />
      <IdPhotoCropModal
        source={pickedFile}
        onConfirm={handleCropConfirm}
        onCancel={() => setPickedFile(null)}
      />
    </>
  );

  return { pick, elements, isDisabled };
}
