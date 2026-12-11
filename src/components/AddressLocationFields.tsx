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
// IMPLEMENT 2026-12-11 address_postcode_free_tambon_search (mig 1945):
//   - A Thai sub-district / district / province is never typed: it comes from a
//     row, either of the postal code's list or of the name search
//     (TambonNameSearch). The database accepts any 5-digit postal code now.
//   - "Not in the list — search by name" sits under the list; a code with no row
//     opens the name search at once (unless a sub-district is already filled, as
//     on an older saved address, which is shown as saved and never cleared).
//   - A row picked from the name search fills the three names only; the postal
//     code stays what the staff typed.

import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { UseFormReturn } from 'react-hook-form';
import { Input, Select, FormErrorMessage } from 'tsp-form';
import { ArrowLeft } from 'lucide-react';
import { apiClient } from '../lib/api';
import { useCountries, useCountryName } from '../hooks/useCountries';
import type { PostalLookup } from '../pages/contracts/workspace/WorkspaceTypes';
import { ApiError } from '../lib/api';
import { TambonNameSearch, type TambonRow } from './TambonNameSearch';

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
  const { register, watch, setValue, formState: { errors } } = form;
  const { data: countries = [] } = useCountries();
  const countryName = useCountryName();

  const country = watch('country_code') || 'TH';
  const isTH = country === 'TH';
  const postalCode = watch('postal_code');

  register('sub_district', { required: t('common.required') });
  register('district', { required: t('common.required') });
  register('province', { required: t('common.required') });

  // The list of one postal code, kept with the code it answers so a list still
  // loading is not mistaken for a code with no sub-district.
  const [lookup, setLookup] = useState<{ code: string; rows: PostalLookup[] } | null>(null);
  useEffect(() => {
    if (!isTH || postalCode.length !== 5) return;
    let live = true;
    apiClient.get<PostalLookup[]>(`/v_postal_lookup?postal_code=eq.${postalCode}`)
      .then(r => { if (live) setLookup({ code: postalCode, rows: r }); })
      .catch(() => { if (live) setLookup({ code: postalCode, rows: [] }); });
    return () => { live = false; };
  }, [postalCode, isTH]);
  const codeReady = isTH && postalCode.length === 5;
  const postalResults = codeReady && lookup?.code === postalCode ? lookup.rows : [];
  const codeHasNone = codeReady && lookup?.code === postalCode && lookup.rows.length === 0;

  const subDistrict = watch('sub_district');
  const [searching, setSearching] = useState(false);
  // A new postal code goes back to its own list…
  useEffect(() => { setSearching(false); }, [postalCode, isTH]);
  // …or straight to the name search when the code has none and nothing is filled.
  useEffect(() => {
    if (codeHasNone && !form.getValues('sub_district')) setSearching(true);
  }, [codeHasNone, form]);

  const subDistrictOptions = useMemo(() => {
    const opts = postalResults.map(p => ({ value: p.sub_district, label: p.sub_district }));
    // A sub-district picked by name, or saved before, that this code's list lacks.
    if (subDistrict && !postalResults.some(p => p.sub_district === subDistrict)) {
      opts.push({ value: subDistrict, label: subDistrict });
    }
    return opts;
  }, [postalResults, subDistrict]);
  const countryOptions = useMemo(
    () => countries.map(c => ({ value: c.code, label: countryName(c.code) })),
    [countries, countryName],
  );

  const fill = (r: { sub_district: string; district: string; province: string }) => {
    setValue('sub_district', r.sub_district, { shouldDirty: true, shouldValidate: true });
    setValue('district', r.district, { shouldDirty: true, shouldValidate: true });
    setValue('province', r.province, { shouldDirty: true, shouldValidate: true });
  };
  const handleSubDistrictSelect = (val: string | string[] | null) => {
    const match = postalResults.find(p => p.sub_district === val);
    if (match) fill(match);
  };
  const pickByName = (r: TambonRow) => { fill(r); setSearching(false); };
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
        {!isTH ? (
          <Input size={size} className="w-full" error={!!errors.sub_district} value={subDistrict} onChange={typed('sub_district')} />
        ) : searching ? (
          <TambonNameSearch size={size} onPick={pickByName} />
        ) : postalResults.length > 0 ? (
          <Select
            size={size}
            options={subDistrictOptions}
            value={subDistrict || null}
            onChange={handleSubDistrictSelect}
            placeholder={t('customer.selectSubDistrict')}
            error={!!errors.sub_district}
            showChevron
            popoverProps={{ maxWidth: '40rem' }}
          />
        ) : (
          <Input size={size} className="w-full" error={!!errors.sub_district} value={subDistrict} disabled
            placeholder={codeReady ? undefined : t('customer.subDistrictFromPostal')} />
        )}
        <FormErrorMessage error={errors.sub_district} />
        {isTH && codeReady && (
          <div className="text-xs mt-1 flex flex-col gap-1">
            {searching && codeHasNone && <span className="text-subtle">{t('customer.tambonNotFoundForCode')}</span>}
            {searching && <span className="text-subtle">{t('customer.tambonKeepsPostal', { code: postalCode })}</span>}
            {searching ? (
              (postalResults.length > 0 || subDistrict) && (
                <button type="button" onClick={() => setSearching(false)}
                  className="self-start text-primary-fg hover:underline inline-flex items-center gap-1 bg-transparent border-none p-0 cursor-pointer">
                  <ArrowLeft size={12} />
                  {postalResults.length > 0 ? t('customer.tambonBackToCode', { code: postalCode }) : t('customer.tambonSearchCancel')}
                </button>
              )
            ) : (lookup?.code === postalCode) && (
              <button type="button" onClick={() => setSearching(true)}
                className="self-start text-primary-fg hover:underline bg-transparent border-none p-0 cursor-pointer">
                {codeHasNone ? t('customer.tambonNotFoundForCode') : t('customer.tambonSearchLink')}
              </button>
            )}
          </div>
        )}
      </div>
      <div className="flex gap-3">
        <div className="flex flex-col flex-1 min-w-0">
          <label className="form-label">{t('customer.district')} *</label>
          <Input size={size} className="w-full" error={!!errors.district} disabled={isTH} value={watch('district')} onChange={typed('district')} />
          <FormErrorMessage error={errors.district} />
        </div>
        <div className="flex flex-col flex-1 min-w-0">
          <label className="form-label">{isTH ? t('customer.province') : t('customer.provinceAbroad')} *</label>
          <Input size={size} className="w-full" error={!!errors.province} disabled={isTH} value={watch('province')} onChange={typed('province')} />
          <FormErrorMessage error={errors.province} />
        </div>
      </div>
    </>
  );
}
