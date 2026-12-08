// A customer's ID card photo (ID_CARD_FRONT): read it, upload it, and the one
// box that shows it with "click to add / replace" (UI 181).
//
// A contract can't go out without the card (owner, 2026-12-08), and most TPA
// customers came over without one, so every place that needs the card offers
// this box. The read is asked fresh each time a box mounts — a cached "has a
// card" from earlier is exactly the guess UI 181 §7 forbids.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from 'tsp-form';
import type { UploadedImage } from 'tsp-form';
import { CreditCard, Loader2 } from 'lucide-react';
import { IdPhotoUpload } from '../pages/contracts/workspace/IdPhotoUpload';
import { useIdPhotoPicker } from '../pages/contracts/workspace/useIdPhotoPicker';
import { useCustomerIdCard, uploadCustomerIdCard, describeIdCardError } from '../hooks/useCustomerIdCard';

/** "Add ID card" / "Replace ID card" as one small button: pick, crop, upload.
 *  For a page that already shows the card small (the customer page header). */
export function CustomerIdCardButton({ customerId, hasCard, onUploaded, onError }: {
  customerId: number;
  hasCard: boolean;
  onUploaded?: () => void;
  onError: (message: string) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [uploading, setUploading] = useState(false);

  const handleUpload = async (images: UploadedImage[]) => {
    if (images.length === 0) return;
    setUploading(true);
    onError('');
    try {
      await uploadCustomerIdCard(queryClient, customerId, images[0]);
      onUploaded?.();
    } catch (err) {
      console.error('[id-card] upload failed', err);
      onError(describeIdCardError(err, t));
    } finally {
      setUploading(false);
    }
  };
  const picker = useIdPhotoPicker('customer_id_card', (imgs) => { void handleUpload(imgs); }, uploading);

  const icon = uploading ? <Loader2 className="animate-spin" /> : <CreditCard />;
  // Labelled like the buttons beside it; the host wraps its button row rather
  // than shortening any of them.
  return (
    <>
      <Button variant="outline" size="sm" onClick={picker.pick} disabled={picker.isDisabled} startIcon={icon}>
        {hasCard ? t('customerIdCard.replaceCard') : t('customerIdCard.addCard')}
      </Button>
      {picker.elements}
    </>
  );
}

/** The ID card box for one customer: shows the card, or an empty box to click.
 *  A click (with permission) picks, crops and uploads at once. Upload errors go
 *  to `onError` so the host puts them where its errors live (a modal's band). */
export function CustomerIdCardSlot({ customerId, canUpload = true, label, onUploaded, onError }: {
  customerId: number;
  canUpload?: boolean;
  label?: string;
  onUploaded?: () => void;
  onError: (message: string) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { card } = useCustomerIdCard(customerId);
  const [uploading, setUploading] = useState(false);
  const [cacheBust, setCacheBust] = useState(0);

  const handleUpload = async (images: UploadedImage[]) => {
    if (images.length === 0) return;
    setUploading(true);
    onError('');
    try {
      await uploadCustomerIdCard(queryClient, customerId, images[0]);
      setCacheBust(n => n + 1);
      onUploaded?.();
    } catch (err) {
      console.error('[id-card] upload failed', err);
      onError(describeIdCardError(err, t));
    } finally {
      setUploading(false);
    }
  };

  return (
    <IdPhotoUpload
      icon={<CreditCard size={14} />}
      label={label ?? t('workspace.docIdPhoto')}
      type="customer_id_card"
      fileUrl={card?.file_url ?? null}
      uploading={uploading}
      onUpload={(imgs) => { void handleUpload(imgs); }}
      disabled={!canUpload}
      cacheBust={cacheBust}
    />
  );
}
