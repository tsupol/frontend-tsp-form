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
//
// REPLY 2026-12-11 §3 + §5 (owner 12-11 evening, replaces "never typed" above):
//   - Picking from the list stays the way: district and province stay locked and
//     fill from the picked row (owner: whoever finds it picks, never types).
//   - A button right of the sub-district field ("not found? type it") opens three
//     typed fields: sub-district, district, province, all required, saved through
//     the same RPC params. Outside the dropdown, so a long result list never hides
//     it (Ton 12-12), and beside the field rather than over or under it: the
//     dropdown is as wide as the field and opens up or down, so only the side is
//     never covered (measured at 1280x800: it opened upward over the label). The
//     same button then reads "back to the list".
//   - The four fields (sub-district, district, province, postal code) are checked
//     together against the list (checkAddressFit, Ton 12-12): compared with the
//     closest real address, a field that agrees gets a green check (typed fields
//     only; picked names agree by construction), and one that does not gets
//     "did you mean X?" under it once the staff leaves the field, X being that
//     address's value; click fills it. Not an error: it saves as typed. Replaces
//     the yellow "code is not this sub-district's" box.
//   - A saved address the list does not have opens in those typed fields, so a
//     hand-typed district or province can be edited again.
//   - The picked pair's postal_detail (which villages the code serves) shows in
//     full under the field, so the staff can match it with the ID card.

import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { UseFormReturn } from 'react-hook-form';
import { Button, Input, Select, FormHint } from 'tsp-form';
import { Check } from 'lucide-react';
import { useCountries, useCountryName } from '../hooks/useCountries';
import { ApiError } from '../lib/api';
import { ThaiAddressSearch } from './ThaiAddressSearch';
import { useThaiAddressRows } from '../hooks/useThaiAddressRows';
import { checkAddressFit, shownPostalDetail, type PlaceField, type ThaiAddressRow } from '../lib/thaiAddressSearch';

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

const ALL_PLACE_FIELDS: PlaceField[] = ['sub_district', 'district', 'province', 'postal_code'];

export function AddressLocationFields({ form, size, showCountry = true }: {
  form: UseFormReturn<AddressFormValues>;
  size?: 'sm';
  /** Off for a shipping address: nothing ships abroad (SALE.VALIDATION.SHIPPING_ADDRESS_ABROAD). */
  showCountry?: boolean;
}) {
  const { t } = useTranslation();
  const { register, watch, setValue, formState: { errors, defaultValues } } = form;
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
  // Typing the three names instead of picking (REPLY §5): the button by the field, or
  // already on when the saved address is not in the list.
  const [manual, setManual] = useState(false);
  // The typed sub-district takes focus only when the button was clicked.
  const [focusSub, setFocusSub] = useState(false);
  // A saved address the list does not have (typed by hand earlier) opens typed, so
  // its district and province can be edited; one the list has opens as the search.
  // Keyed on the saved values (a new object on every reset), not on isDirty: typing
  // the saved names back must not flip the window out of the typed fields.
  const saved = defaultValues;
  const savedOffList = (saved?.country_code || 'TH') === 'TH' && !!saved?.sub_district && thaiRows.length > 0
    && !thaiRows.some(r => r.sub_district === saved.sub_district && r.district === saved.district && r.province === saved.province);
  // Fields the staff is not in right now: their "did you mean" shows. All of them on
  // open, so a saved address that does not fit shows its fixes at once.
  const [left, setLeft] = useState<Set<PlaceField>>(() => new Set(ALL_PLACE_FIELDS));
  useEffect(() => {
    setPostalTyped(false); setFocusSub(false); setManual(savedOffList); setLeft(new Set(ALL_PLACE_FIELDS));
  }, [saved, savedOffList]);
  const typedTH = isTH && manual;
  const fit = useMemo(
    () => (isTH && thaiRows.length > 0 ? checkAddressFit(thaiRows, { sub_district: subDistrict, district, province, postal_code: postalCode }) : null),
    [isTH, thaiRows, subDistrict, district, province, postalCode],
  );

  const codeReady = isTH && /^\d{5}$/.test(postalCode);
  // The pair the form holds now and what the post office says that code serves.
  const pairDetail = useMemo(() => {
    if (!isTH || typedTH || !codeReady || !subDistrict) return null;
    const r = thaiRows.find(x => x.postal_code === postalCode && x.sub_district === subDistrict && x.district === district && x.province === province);
    return shownPostalDetail(r?.postal_detail);
  }, [isTH, typedTH, codeReady, thaiRows, postalCode, subDistrict, district, province]);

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
  // "กรอกเอง": the three names keep what the form holds, to be checked against the card.
  const startManual = () => { setFocusSub(true); setManual(true); };
  const typed = (field: Exclude<PlaceField, 'postal_code'>) =>
    (e: React.ChangeEvent<HTMLInputElement>) => setValue(field, e.target.value, { shouldDirty: true, shouldValidate: true });
  const enter = (field: PlaceField) => setLeft(prev => { const n = new Set(prev); n.delete(field); return n; });
  const leave = (field: PlaceField) => setLeft(prev => new Set(prev).add(field));
  // Green check at the end of a typed field that fits the closest real address.
  const fitIcon = (field: PlaceField) => (typedTH && fit?.[field]?.ok ? <Check size={16} className="text-success-fg" /> : undefined);
  // The line under a field (FormHint, tsp-form 0.11.5): its error, else "did you mean X?"
  // for a field that does not fit, once left (X filled on click). FormHint draws it in
  // the gap between rows, so it appears and goes without moving the window.
  const fixLine = (field: PlaceField) => {
    const f = fit?.[field];
    if (!f || f.ok || !f.suggest || !left.has(field)) return null;
    if (field !== 'postal_code' && !typedTH) return null;
    const value = f.suggest;
    return (
      <button type="button" data-testid={`address-fix-${field}`}
        onClick={() => setValue(field, value, { shouldDirty: true, shouldValidate: true })}>
        {t('customer.addressDidYouMean', { name: value })}
      </button>
    );
  };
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
            endIcon={fitIcon('postal_code')}
            onFocus={() => enter('postal_code')}
            onBlur={(e) => { leave('postal_code'); return postalField.onBlur(e); }}
            onChange={(e) => { setPostalTyped(true); return postalField.onChange(e); }} />
          <FormHint error={errors.postal_code}>{fixLine('postal_code')}</FormHint>
        </div>
      </div>
      <div className="flex flex-col">
        <label className="form-label">
          {t('customer.subDistrict')} *
          {isTH && !typedTH && <span className="text-xs font-normal text-subtle"> · {t('customer.addressSearchLabelHint')}</span>}
        </label>
        <div className="flex gap-2 items-start">
          <div className="flex-1 min-w-0">
            {isTH && !typedTH ? (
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
              <Input size={size} className="w-full" error={!!errors.sub_district} value={subDistrict} onChange={typed('sub_district')}
                endIcon={fitIcon('sub_district')} onFocus={() => enter('sub_district')} onBlur={() => leave('sub_district')}
                autoFocus={typedTH && focusSub} data-testid={typedTH ? 'address-manual-sub-district' : undefined} />
            )}
          </div>
          {isTH && (
            <Button size={size} variant="outline" className="shrink-0"
              onClick={typedTH ? () => setManual(false) : startManual}
              data-testid={typedTH ? 'address-manual-back' : 'address-manual-start'}>
              {typedTH ? t('customer.addressManualBack') : t('customer.addressManualOffer')}
            </Button>
          )}
        </div>
        {/* "did you mean" shows only in the typed fields, the code's detail only after a pick: never both. */}
        <FormHint error={errors.sub_district}>
          {fixLine('sub_district') ?? (pairDetail && (
            <span data-testid="address-postal-detail">{t('customer.postalDetailOf', { code: postalCode, detail: pairDetail })}</span>
          ))}
        </FormHint>
      </div>
      <div className="flex gap-3">
        <div className="flex flex-col flex-1 min-w-0">
          <label className="form-label">{t('customer.district')} *</label>
          <Input size={size} className="w-full" error={!!errors.district} disabled={isTH && !typedTH} value={district} onChange={typed('district')}
            placeholder={isTH && !typedTH ? t('customer.addressFillFromPick') : undefined}
            endIcon={fitIcon('district')} onFocus={() => enter('district')} onBlur={() => leave('district')} />
          <FormHint error={errors.district}>{fixLine('district')}</FormHint>
        </div>
        <div className="flex flex-col flex-1 min-w-0">
          <label className="form-label">{isTH ? t('customer.province') : t('customer.provinceAbroad')} *</label>
          <Input size={size} className="w-full" error={!!errors.province} disabled={isTH && !typedTH} value={province} onChange={typed('province')}
            placeholder={isTH && !typedTH ? t('customer.addressFillFromPick') : undefined}
            endIcon={fitIcon('province')} onFocus={() => enter('province')} onBlur={() => leave('province')} />
          <FormHint error={errors.province}>{fixLine('province')}</FormHint>
        </div>
      </div>
      {typedTH && <span className="text-xs text-subtle">{t('customer.addressManualHint')}</span>}
    </>
  );
}
