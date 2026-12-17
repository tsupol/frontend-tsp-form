import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

/**
 * Mark every contract query stale — for a write made somewhere other than the
 * contract page that still moves the contract (a partner return closing it, a
 * partner case changing its state). It changes the status, device, instalments,
 * bills and buttons at once, so listing keys one by one misses the ones added
 * later. Queries not on screen are only marked stale, not fetched.
 *
 * React Query matches a key element by equality, so `['contract']` matches
 * nothing here (every key is `contract-detail`, `contract-actions`, …): that
 * line shipped and left the contract page 5 minutes stale (BUG 2026-12-17).
 */
export function invalidateEveryContractQuery(queryClient: QueryClient) {
  queryClient.invalidateQueries({
    predicate: q => {
      const k = q.queryKey[0];
      return typeof k === 'string' && (
        k.startsWith('contract')
        || k === 'workspace-contract'
        || k === 'saving-contracts'
        || k === 'draft-contracts'
      );
    },
  });
}

/**
 * Invalidate every query that depends on a contract's state.
 * Call after any RPC that mutates a contract so the panel + side lists refresh.
 */
export function useContractInvalidate(contractId: number) {
  const queryClient = useQueryClient();
  return useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ['contract-detail', contractId] });
    queryClient.invalidateQueries({ queryKey: ['contract-search'] });
    queryClient.invalidateQueries({ queryKey: ['saving-contracts'] });
    queryClient.invalidateQueries({ queryKey: ['draft-contracts'] });
    queryClient.invalidateQueries({ queryKey: ['contract-installments', contractId] });
    queryClient.invalidateQueries({ queryKey: ['contract-txns', contractId] });
    queryClient.invalidateQueries({ queryKey: ['contract-payments', contractId] });
    queryClient.invalidateQueries({ queryKey: ['contract-actions', contractId] });
  }, [queryClient, contractId]);
}
