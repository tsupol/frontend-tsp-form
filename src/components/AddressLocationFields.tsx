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
//
// IMPLEMENT 2026-12-11 address_postcode_free_tambon_search (mig 1945), option A (Ton):
//   - A Thai sub-district / district / province is never typed: it comes from a
//     row of one search box (ThaiAddressSearch) that takes a sub-district,
//     district, province or postal code. With nothing typed it lists the
//     postal code's sub-districts, as before.
//   - Picking a row fills the three names. It fills the postal code too, unless
//     the staff typed the code in this window: a typed code is kept (the
//     database accepts any 5 digits), and a line warns when the list does not
//     know that code for the picked sub-district.

import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { UseFormReturn } from 'react-hook-form';
import { Input, Select, FormErrorMessage } from 'tsp-form';
import { AlertCircle } from 'lucide-react';
import { useCountries, useCountryName } from '../hooks/useCountries';
import { ApiError } from '../lib/api';
import { ThaiAddressSearch } from './ThaiAddressSearch';
import { useThaiAddressRows } from '../hooks/useThaiAddressRows';
import { knownPostalCodes, type ThaiAddressRow } from '../lib/thaiAddressSearch';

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

/** CORE.VALIDATION.REQUIRED_FIELD names the missing param (mig 1946): mark that
 *  field on the form. True when it did, so the caller can skip its own band. */
export function markAddressFieldError(
  err: unknown,
  form: UseFormReturn<AddressFormValues>,
  message: string,
): boolean {
  if (!(err instanceof ApiError) || err.code !== 'CORE.VALIDATION.REQUIRED_FIELD') return false;
  const field = String(err.messageParams?.field ?? '').replace(/^p_/, '');
  const known: (keyof AddressFormValues)[] = ['address_line1', 'sub_district', 'district', 'province', 'postal_code'];
  const hit = known.find(k => k === field);
  if (!hit) return false;
  form.setError(hit, { type: 'server', message });
  return true;
}

export function AddressLocationFields({ form, size, showCountry = true }: {
  form: UseFormReturn<AddressFormValues>;
  size?: 'sm';
  /** Off for a shipping address: nothing ships abroad (SALE.VALIDATION.SHIPPING_ADDRESS_ABROAD). */
  showCountry?: boolean;
}) {
  const { t } = useTranslation();
  const { register, watch, setValue, formState: { errors, isDirty } } = form;
  const { data: countries = [] } = useCountries();
  const countryName = useCountryName();

  const country = watch('country_code') || 'TH';
  const isTH = country === 'TH';
  const postalCode = watch('postal_code');

  register('sub_district', { required: t('common.required') });
  register('district', { required: t('common.required') });
  register('province', { required: t('common.required') });

  const { data: thaiRows = [], isLoading: rowsLoading, isError: rowsFailed } = useThaiAddressRows();
  const subDistrict = watch('sub_district');
  const district = watch('district');
  const province = watch('province');
  // Typed into the postal code field since the window opened → a pick keeps it.
  const [postalTyped, setPostalTyped] = useState(false);
  // The window stays mounted between opens; a fresh (reset) form starts untyped.
  useEffect(() => { if (!isDirty) setPostalTyped(false); }, [isDirty]);

  const codeReady = isTH && /^\d{5}$/.test(postalCode);
  const knownCodes = useMemo(
    () => (isTH && subDistrict ? knownPostalCodes(thaiRows, { sub_district: subDistrict, district, province }) : []),
    [isTH, thaiRows, subDistrict, district, province],
  );
  // Only for a sub-district the list has: an older saved one it lacks gets no warning.
  const postalMismatch = codeReady && knownCodes.length > 0 && !knownCodes.includes(postalCode);

  const countryOptions = useMemo(
    () => countries.map(c => ({ value: c.code, label: countryName(c.code) })),
    [countries, countryName],
  );

  const pick = (r: ThaiAddressRow) => {
    setValue('sub_district', r.sub_district, { shouldDirty: true, shouldValidate: true });
    setValue('district', r.district, { shouldDirty: true, shouldValidate: true });
    setValue('province', r.province, { shouldDirty: true, shouldValidate: true });
    if (!postalTyped || postalCode.trim() === '') {
      setValue('postal_code', r.postal_code, { shouldDirty: true, shouldValidate: true });
    }
  };
  const typed = (field: 'sub_district' | 'district' | 'province') =>
    (e: React.ChangeEvent<HTMLInputElement>) => setValue(field, e.target.value, { shouldDirty: true, shouldValidate: true });
  const postalField = register('postal_code', { validate: v => !isTH || v.trim() !== '' || t('common.required') });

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
            {...postalField}
            onChange={(e) => { setPostalTyped(true); return postalField.onChange(e); }} />
          <FormErrorMessage error={errors.postal_code} />
        </div>
      </div>
      {postalMismatch && (
        <div className="alert alert-warning">
          <AlertCircle size={16} />
          <div className="alert-description">
            {t('customer.postalNotForSubDistrict', { code: postalCode, subDistrict, known: knownCodes.join(', ') })}
          </div>
        </div>
      )}
      <div className="flex flex-col">
        <label className="form-label">
          {t('customer.subDistrict')} *
          {isTH && <span className="text-xs font-normal text-subtle"> · {t('customer.addressSearchLabelHint')}</span>}
        </label>
        {isTH ? (
          <ThaiAddressSearch
            size={size}
            rows={thaiRows}
            loading={rowsLoading}
            failed={rowsFailed}
            postalCode={postalCode}
            value={{ sub_district: subDistrict, district, province }}
            onPick={pick}
            error={!!errors.sub_district}
          />
        ) : (
          <Input size={size} className="w-full" error={!!errors.sub_district} value={subDistrict} onChange={typed('sub_district')} />
        )}
        <FormErrorMessage error={errors.sub_district} />
      </div>
      <div className="flex gap-3">
        <div className="flex flex-col flex-1 min-w-0">
          <label className="form-label">{t('customer.district')} *</label>
          <Input size={size} className="w-full" error={!!errors.district} disabled={isTH} value={district} onChange={typed('district')} />
          <FormErrorMessage error={errors.district} />
        </div>
        <div className="flex flex-col flex-1 min-w-0">
          <label className="form-label">{isTH ? t('customer.province') : t('customer.provinceAbroad')} *</label>
          <Input size={size} className="w-full" error={!!errors.province} disabled={isTH} value={province} onChange={typed('province')} />
          <FormErrorMessage error={errors.province} />
        </div>
      </div>
    </>
  );
}
