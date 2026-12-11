import { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useForm } from 'react-hook-form';
import { Input, Button, FormErrorMessage, useSnackbarContext } from 'tsp-form';
import { XCircle, CheckCircle } from 'lucide-react';
import { apiClient, ApiError } from '../../../lib/api';
import type { CustomerAddress } from './WorkspaceTypes';
import { AddressLocationFields, addressFormValues, addressLocationParams, markAddressFieldError, type AddressFormValues } from '../../../components/AddressLocationFields';
import { translateApiError } from '../../../lib/apiErrors';

interface Props {
  customerId: number;
  addressType: 'HOME' | 'WORK' | 'SHIPPING';
  existing?: CustomerAddress;
  onSuccess: () => void;
}

export function AddressFormPostal({ customerId, addressType, existing, onSuccess }: Props) {
  const { t } = useTranslation();

  const isShipping = addressType === 'SHIPPING';

  const form = useForm<AddressFormValues>({ defaultValues: addressFormValues(existing) });
  const { register, handleSubmit, formState: { errors, isDirty }, reset } = form;

  // Sync form when existing data arrives after mount (async query)
  const loadedId = useRef<number | undefined>(existing?.id);
  useEffect(() => {
    if (existing && existing.id !== loadedId.current) {
      loadedId.current = existing.id;
      reset(addressFormValues(existing));
    }
  }, [existing, reset]);

  const { addSnackbar } = useSnackbarContext();
  const [apiError, setApiError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const onSubmit = async (data: AddressFormValues) => {
    setSaving(true);
    setApiError('');
    try {
      await apiClient.rpc('fn_customer_address_upsert', {
        p_customer_id: customerId,
        p_address_type: addressType,
        p_address_line1: data.address_line1.trim(),
        p_address_line2: data.address_line2.trim() || null,
        p_soi: data.soi.trim() || null,
        p_road: data.road.trim() || null,
        ...addressLocationParams(isShipping ? { ...data, country_code: 'TH' } : data),
        p_recipient_name: isShipping ? (data.recipient_name.trim() || null) : null,
        p_recipient_tel: isShipping ? (data.recipient_tel.trim() || null) : null,
        p_note: data.note.trim() || null,
        p_id: existing?.id ?? null,
      });
      // Reset dirty state with saved values
      reset(data);
      // Button state
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
      // Snackbar
      addSnackbar({
        message: (
          <div className="alert alert-success">
            <CheckCircle size={18} />
            <div><div className="alert-title">{t('customer.addressSaved')}</div></div>
          </div>
        ),
      });
      onSuccess();
    } catch (err) {
      markAddressFieldError(err, form, t('common.required'));
      if (err instanceof ApiError) {
        const translated = translateApiError(err, t);
        setApiError(translated || err.message);
      } else setApiError(String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)}>
      {apiError && <div className="alert alert-danger text-xs mb-3"><XCircle size={14} /><span>{apiError}</span></div>}
      <div className="form-grid">
        <div className="flex flex-col">
          <label className="form-label">{t('customer.addressLine1')} *</label>
          <Input size="sm" className="w-full" {...register('address_line1', { required: t('common.required') })} />
          <FormErrorMessage error={errors.address_line1} />
        </div>
        <div className="flex flex-col">
          <label className="form-label">{t('customer.addressLine2')}</label>
          <Input size="sm" className="w-full" {...register('address_line2')} />
        </div>
        <div className="flex gap-3">
          <div className="flex flex-col flex-1">
            <label className="form-label">{t('customer.soi')}</label>
            <Input size="sm" className="w-full" {...register('soi')} />
          </div>
          <div className="flex flex-col flex-1">
            <label className="form-label">{t('customer.road')}</label>
            <Input size="sm" className="w-full" {...register('road')} />
          </div>
        </div>
        <AddressLocationFields form={form} size="sm" showCountry={!isShipping} />
        {isShipping && (
          <>
            <div className="flex gap-3">
              <div className="flex flex-col flex-1">
                <label className="form-label">{t('customer.recipientName')}</label>
                <Input size="sm" className="w-full" {...register('recipient_name')} />
              </div>
              <div className="flex flex-col flex-1">
                <label className="form-label">{t('customer.recipientTel')}</label>
                <Input size="sm" className="w-full" {...register('recipient_tel')} />
              </div>
            </div>
            <div className="flex flex-col">
              <label className="form-label">{t('customer.note')}</label>
              <Input size="sm" className="w-full" {...register('note')} />
            </div>
          </>
        )}
      </div>
      <div className="flex justify-end">
        <Button
          color={saved ? 'success' : 'primary'}
          type="submit"
          disabled={saving || (!isDirty && !saved)}
          startIcon={saved ? <CheckCircle size={16} /> : undefined}
        >
          {saving ? t('common.loading') : saved ? t('common.saved') : t('common.save')}
        </Button>
      </div>
    </form>
  );
}
