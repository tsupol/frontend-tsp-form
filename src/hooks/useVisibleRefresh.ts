import { useCallback, useState } from 'react';

/**
 * A "รีเฟรช" press that is always seen: `refreshing` stays true for at least
 * `minMs`, even when the answer comes back at once (a refetch of a waiting
 * status often takes ~15 ms, so a spin tied to isFetching is never seen).
 * Pair with <CheckedAt> so the time moves after each press.
 */
export function useVisibleRefresh(refetch: () => Promise<unknown>, minMs = 600) {
  const [refreshing, setRefreshing] = useState(false);
  const refresh = useCallback(() => {
    setRefreshing(true);
    void Promise.all([refetch(), new Promise(r => setTimeout(r, minMs))])
      .finally(() => setRefreshing(false));
  }, [refetch, minMs]);
  return { refreshing, refresh };
}
