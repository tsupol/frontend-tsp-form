import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import type { CollectionContext } from '../pages/collections/useCollectionContext';

/* ───────────────────────────────────────────────────────────────────────────
 * Who sees บัญชี → เก็บค่างวด(รายวัน) (work order 1857 §2). Menu visibility
 * only — the database scopes the data on its own.
 *   - never a deal-partner shop, any role (and no RPC is called for one)
 *   - company admin / viewer / credit-finance, company or branch collector
 *   - holding users who already see the monthly collection report
 *   - anyone else who sits in a collection pool (fn_my_collection_context
 *     returns a member_pool_id) — e.g. branch managers in a pool
 * Shared by AppSideNav and AccountingLayout (dual-nav rule).
 * ─────────────────────────────────────────────────────────────────────────── */

const BY_ROLE = [
  'COMPANY_ADMIN', 'COMPANY_VIEWER', 'COMPANY_CREDIT_FINANCE',
  'COMPANY_COLLECTOR', 'BRANCH_COLLECTOR',
  'HOLDING_ADMIN', 'SYSTEM_DEV',
];

export function useCanSeeCollectionDaily(): boolean {
  const { user, isDealPartner } = useAuth();
  const byRole = BY_ROLE.includes(user?.role_code ?? '');
  // Same key and shape as useCollectionContext, so the two share one call.
  const { data } = useQuery({
    queryKey: ['my-collection-context'],
    queryFn: async () => {
      const rows = await apiClient.rpc<CollectionContext[]>('fn_my_collection_context', {});
      return rows[0] ?? null;
    },
    enabled: !!user && !isDealPartner && !byRole,
  });
  if (!user || isDealPartner) return false;
  return byRole || data?.member_pool_id != null;
}
