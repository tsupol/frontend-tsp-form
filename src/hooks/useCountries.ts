// Countries an address may be in — v_ref_countries (mig 1933, IMPLEMENT 2026-12-10
// address_country). TH first; the list comes from the DB, never hard-coded. The view
// is the same for partner sessions (not in the partner-view map).

import { useCallback } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiClient } from '../lib/api';

export interface RefCountry {
  code: string;
  name_en: string;
  sort_order: number;
}

export function useCountries() {
  return useQuery({
    queryKey: ['ref-countries'],
    queryFn: () => apiClient.get<RefCountry[]>('/v_ref_countries?order=sort_order'),
    staleTime: 60 * 60 * 1000,
  });
}

/** A country's name in the current language: our own label, else the DB's English name. */
export function useCountryName() {
  const { t } = useTranslation();
  const { data: countries = [] } = useCountries();
  return useCallback((code: string | null | undefined) => {
    if (!code) return '';
    const name_en = countries.find(c => c.code === code)?.name_en ?? code;
    return t(`country.${code}`, { defaultValue: name_en });
  }, [countries, t]);
}
