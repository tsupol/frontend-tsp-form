// Every Thai (sub-district, postal code) pair of v_postal_lookup (≈7.6k rows since
// mig 1952a, ~200 KB gzipped),
// searched in the browser (src/lib/thaiAddressSearch.ts). Partner sessions read
// the same rows through v_partner_postal_lookup (ApiClient rewrites the view name).
//
// Kept in IndexedDB across reloads and fetched again once it is a day old, so a
// postal-code fix on the BE reaches the screen within a day. The BE has no
// version or ETag for this list yet, so a change cannot be seen without fetching
// it whole.
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../lib/api';
import { idbGet, idbSet } from '../lib/idbCache';
import type { ThaiAddressRow } from '../lib/thaiAddressSearch';

const PATH = '/v_postal_lookup?select=postal_code,sub_district,district,province,subdistrict_code,is_primary,postal_detail&province_code=gte.10&province_code=lte.96';
const KEY = `thai-address-rows:${PATH}`;
const MAX_AGE = 24 * 60 * 60 * 1000;

interface Cached { savedAt: number; rows: ThaiAddressRow[] }

async function load(): Promise<ThaiAddressRow[]> {
  const cached = await idbGet<Cached>(KEY);
  if (cached && Date.now() - cached.savedAt < MAX_AGE && cached.rows.length > 0) return cached.rows;
  try {
    const rows = await apiClient.get<ThaiAddressRow[]>(PATH);
    void idbSet<Cached>(KEY, { savedAt: Date.now(), rows });
    return rows;
  } catch (err) {
    if (cached?.rows.length) return cached.rows; // an old list beats none
    throw err;
  }
}

export function useThaiAddressRows() {
  return useQuery({
    queryKey: ['ref-thai-address-rows'],
    queryFn: load,
    staleTime: Infinity,
    gcTime: Infinity,
    retry: 1,
  });
}
