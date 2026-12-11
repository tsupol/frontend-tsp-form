// Find a Thai sub-district by its name (IMPLEMENT 2026-12-11
// address_postcode_free_tambon_search, mig 1945), for when the postal code the
// staff typed does not lead to the sub-district they need.
//
// - fn_thai_tambon_search is called only once the first word has 2 letters,
//   300 ms after typing stops; a newer term aborts the request still running
//   (React Query hands the signal to fetch).
// - Rows stay in the order the database sends them (exact matches first).
// - The postal code on a row is only shown as a help; the caller keeps the code
//   the staff typed.

import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Select } from 'tsp-form';
import { Search } from 'lucide-react';
import { apiClient } from '../lib/api';

export interface TambonRow {
  postal_code: string;
  sub_district: string;
  district: string;
  province: string;
  subdistrict_code: number;
}

const DEBOUNCE_MS = 300;

const firstWordLong = (s: string) => (s.trim().split(/\s+/)[0] ?? '').length >= 2;
const keyOf = (r: TambonRow) => `${r.subdistrict_code}-${r.postal_code}`;

export function TambonNameSearch({ size, onPick }: {
  size?: 'sm';
  onPick: (row: TambonRow) => void;
}) {
  const { t } = useTranslation();
  const [term, setTerm] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const h = setTimeout(() => setDebounced(term.trim()), DEBOUNCE_MS);
    return () => clearTimeout(h);
  }, [term]);

  const enabled = firstWordLong(debounced);
  const { data, isFetching, isError } = useQuery({
    queryKey: ['thai-tambon-search', debounced],
    queryFn: ({ signal }) => apiClient.request<TambonRow[]>('/rpc/fn_thai_tambon_search', {
      method: 'POST',
      body: JSON.stringify({ p_q: debounced, p_limit: 30 }),
      signal,
    }),
    enabled,
    staleTime: 30 * 60 * 1000,
    retry: false,
  });

  const rows = useMemo(() => (enabled ? data ?? [] : []), [enabled, data]);
  const byKey = useMemo(() => new Map(rows.map(r => [keyOf(r), r])), [rows]);
  const options = useMemo(
    () => rows.map(r => ({ value: keyOf(r), label: `${r.sub_district} · ${r.district} · ${r.province}` })),
    [rows],
  );

  // While there is nothing to pick the dropdown shows one line instead of rows.
  // Select's own empty text is fixed English, so these go in its loading slot.
  const typing = term.trim() !== debounced;
  const waiting = typing || isFetching;
  let message: string | null = null;
  if (!firstWordLong(term)) message = t('customer.tambonSearchHint');
  else if (waiting) message = null; // skeleton
  else if (isError) message = t('customer.tambonSearchFailed');
  else if (rows.length === 0) message = t('customer.tambonSearchEmpty');

  return (
    <Select
      size={size}
      options={options}
      value={null}
      onChange={(v) => { const r = byKey.get(v as string); if (r) onPick(r); }}
      onSearchChange={setTerm}
      filterOptions={false}
      loading={message !== null || waiting}
      loadingContent={message !== null ? <div className="select-empty">{message}</div> : undefined}
      startIcon={<Search size={14} />}
      placeholder={t('customer.tambonSearchPlaceholder')}
      showChevron={false}
      popoverProps={{ maxWidth: '40rem' }}
      renderOption={(o) => (
        <span className="flex w-full items-baseline gap-2">
          <span className="flex-1 min-w-0">{o.label}</span>
          <span className="text-xs text-subtle shrink-0">{byKey.get(o.value)?.postal_code}</span>
        </span>
      )}
    />
  );
}
