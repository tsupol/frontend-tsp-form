// fn_asset_mdm_life_end query (IMPLEMENT 2026-11-25 mdm_life_end_tab).
//
// Read once whenever the MDM tab mounts — its `direction` decides whether the
// "ปลด/ล้าง MDM" sub-tab exists at all. Poll only while that sub-tab is the one
// open, at the pace the DB asks for (§5): HOT 5 s · NORMAL 30 s · STOP never
// (still re-read on open / window focus / after a button press). No cache:
// same rule as every MDM query (131 §0.25).

import { useQuery } from '@tanstack/react-query';
import { MDM_NO_CACHE } from './useMdmStatus';
import { fetchMdmLifeEnd, type MdmLifeEnd } from './mdmApi';

const PACE: Record<string, number | false> = { HOT: 5_000, NORMAL: 30_000, STOP: false };

/** `enabled` false = never asked (a deal-partner shop has no such sub-tab). */
export function useMdmLifeEnd(assetId: number, active: boolean, enabled = true) {
  return useQuery<MdmLifeEnd | null>({
    queryKey: ['mdm-life-end', assetId],
    queryFn: () => fetchMdmLifeEnd(assetId),
    ...MDM_NO_CACHE,
    retry: false,
    enabled,
    refetchInterval: (q) => {
      if (!active) return false;
      const hint = q.state.data?.poll_hint ?? 'NORMAL';
      return PACE[hint] ?? 30_000;
    },
  });
}
