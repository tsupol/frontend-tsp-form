// The country / postal code / sub-district / district / province part of a customer
// address form — shared by the contract workspace's inline form (AddressFormPostal)
// and the customer page's edit window, so the two behave the same.
//
// IMPLEMENT 2026-12-10 address_country (mig 1933):
//   - Thailand (the default) works as before: 5-digit postal code → pick the
//     sub-district → district and province fill themselves.
//   - Any other country: every field is typed, nothing is looked up, the postal code
//     has no length limit and is optional.
//   - Switching country keeps what is already filled; back to Thailand looks the
//     postal code up again once it has 5 digits.

import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { UseFormReturn } from 'react-hook-form';
import { Input, Select, FormErrorMessage } from 'tsp-form';
import { apiClient } from '../lib/api';
import { useCountries, useCountryName } from '../hooks/useCountries';
import type { PostalLookup } from '../pages/contracts/workspace/WorkspaceTypes';

export interface AddressFormValues {
  address_line1: string;
  address_line2: string;
  soi: string;
  road: string;
  country_code: string;
  postal_code: string;
  sub_district: string;
  district: string;
  province: string;
  recipient_name: string;
  recipient_tel: string;
  note: string;
}

/** Any saved address row (v_customer_addresses) — the fields the form edits. */
export type AddressSource = { [K in keyof AddressFormValues]?: string | null };

export function addressFormValues(a?: AddressSource): AddressFormValues {
  return {
    address_line1: a?.address_line1 ?? '',
    address_line2: a?.address_line2 ?? '',
    soi: a?.soi ?? '',
    road: a?.road ?? '',
    country_code: a?.country_code ?? 'TH',
    postal_code: a?.postal_code ?? '',
    sub_district: a?.sub_district ?? '',
    district: a?.district ?? '',
    province: a?.province ?? '',
    recipient_name: a?.recipient_name ?? '',
    recipient_tel: a?.recipient_tel ?? '',
    note: a?.note ?? '',
  };
}

/** The country and location params of fn_customer_address_upsert. */
export function addressLocationParams(d: AddressFormValues) {
  const country = d.country_code || 'TH';
  const postal = d.postal_code.trim();
  return {
    p_sub_district: d.sub_district.trim(),
    p_district: d.district.trim(),
    p_province: d.province.trim(),
    p_postal_code: country === 'TH' ? postal : (postal || null),
    p_country_code: country,
  };
}

export function AddressLocationFields({ form, size, showCountry = true }: {
  form: UseFormReturn<AddressFormValues>;
  size?: 'sm';
  /** Off for a shipping address: nothing ships abroad (SALE.VALIDATION.SHIPPING_ADDRESS_ABROAD). */
  showCountry?: boolean;
}) {
  const { t } = useTranslation();
  const { register, watch, setValue, formState: { errors } } = form;
  const { data: countries = [] } = useCountries();
  const countryName = useCountryName();

  const country = watch('country_code') || 'TH';
  const isTH = country === 'TH';
  const postalCode = watch('postal_code');

  register('sub_district', { required: t('common.required') });
  register('district', { required: t('common.required') });
  register('province', { required: t('common.required') });

  const [postalResults, setPostalResults] = useState<PostalLookup[]>([]);
  useEffect(() => {
    if (!isTH || postalCode.length !== 5) { setPostalResults([]); return; }
    let live = true;
    apiClient.get<PostalLookup[]>(`/v_postal_lookup?postal_code=eq.${postalCode}`)
      .then(r => { if (live) setPostalResults(r); })
      .catch(() => { if (live) setPostalResults([]); });
    return () => { live = false; };
  }, [postalCode, isTH]);

  const subDistrictOptions = useMemo(
    () => postalResults.map(p => ({ value: p.sub_district, label: p.sub_district })),
    [postalResults],
  );
  const countryOptions = useMemo(
    () => countries.map(c => ({ value: c.code, label: countryName(c.code) })),
    [countries, countryName],
  );

  const handleSubDistrictSelect = (val: string | string[] | null) => {
    const match = postalResults.find(p => p.sub_district === val);
    if (match) {
      setValue('sub_district', match.sub_district, { shouldDirty: true, shouldValidate: true });
      setValue('district', match.district, { shouldDirty: true, shouldValidate: true });
      setValue('province', match.province, { shouldDirty: true, shouldValidate: true });
    }
  };
  const typed = (field: 'sub_district' | 'district' | 'province') =>
    (e: React.ChangeEvent<HTMLInputElement>) => setValue(field, e.target.value, { shouldDirty: true, shouldValidate: true });

  return (
    <>
      <div className="flex gap-3">
        {showCountry && (
          <div className="flex flex-col flex-1 min-w-0">
            <label className="form-label">{t('customer.country')} *</label>
            <Select
              size={size}
              options={countryOptions}
              value={country}
              onChange={(v) => setValue('country_code', (v as string) || 'TH', { shouldDirty: true })}
              placeholder={t('customer.country')}
              searchable={false}
              showChevron
            />
          </div>
        )}
        <div className="flex flex-col flex-1 min-w-0">
          <label className="form-label">{t('customer.postalCode')}{isTH && ' *'}</label>
          <Input size={size} className="w-full" maxLength={isTH ? 5 : undefined}
            placeholder={isTH ? t('customer.postalCodeHint') : undefined}
            error={!!errors.postal_code}
            {...register('postal_code', { validate: v => !isTH || v.trim() !== '' || t('common.required') })} />
          <FormErrorMessage error={errors.postal_code} />
        </div>
      </div>
      <div className="flex flex-col">
        <label className="form-label">{t('customer.subDistrict')} *</label>
        {postalResults.length > 0 ? (
          <Select
            size={size}
            options={subDistrictOptions}
            value={watch('sub_district')}
            onChange={handleSubDistrictSelect}
            placeholder={t('customer.selectSubDistrict')}
            showChevron
          />
        ) : (
          <Input size={size} className="w-full" error={!!errors.sub_district} value={watch('sub_district')} onChange={typed('sub_district')} />
        )}
        <FormErrorMessage error={errors.sub_district} />
      </div>
      <div className="flex gap-3">
        <div className="flex flex-col flex-1 min-w-0">
          <label className="form-label">{t('customer.district')} *</label>
          <Input size={size} className="w-full" error={!!errors.district} disabled={postalResults.length > 0} value={watch('district')} onChange={typed('district')} />
          <FormErrorMessage error={errors.district} />
        </div>
        <div className="flex flex-col flex-1 min-w-0">
          <label className="form-label">{isTH ? t('customer.province') : t('customer.provinceAbroad')} *</label>
          <Input size={size} className="w-full" error={!!errors.province} disabled={postalResults.length > 0} value={watch('province')} onChange={typed('province')} />
          <FormErrorMessage error={errors.province} />
        </div>
      </div>
    </>
  );
}
