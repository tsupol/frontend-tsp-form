// Queries behind the fund's monthly fees, balance sheet and position
// (UI_SUMMARY/172). Every RPC takes the fund company the user is looking at.

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { apiClient } from '../../lib/api';
import type { FundBalanceSheet, FundFeeSettings, FundPayables, FundPosition } from './fundFeesTypes';

/** Cash · owed · usable · top-up — one source for fund-cash, fund-book and the balance sheet. */
export function useFundPosition(companyId: number | null) {
  const query = useQuery({
    queryKey: ['fund-fees', 'position', companyId],
    queryFn: () => apiClient.rpc<FundPosition>('fn_fund_position', { p_company_id: companyId }),
    enabled: companyId != null,
    staleTime: 15 * 1000,
  });
  return { ...query, position: query.data ?? null };
}

/** `month` empty = as of now (LIVE); `YYYY-MM-01` = that month's frozen sheet. */
export function useFundBalanceSheet(companyId: number | null, month: string) {
  const query = useQuery({
    queryKey: ['fund-fees', 'balance-sheet', companyId, month],
    queryFn: () => apiClient.rpc<FundBalanceSheet>('fn_fund_balance_sheet', {
      p_company_id: companyId,
      ...(month ? { p_month: month } : {}),
    }),
    enabled: companyId != null,
    staleTime: 15 * 1000,
  });
  return { ...query, sheet: query.data ?? null };
}

export function useFundPayables(companyId: number | null) {
  const query = useQuery({
    queryKey: ['fund-fees', 'payables', companyId],
    queryFn: () => apiClient.rpc<FundPayables>('fn_fund_payables', { p_company_id: companyId }),
    enabled: companyId != null,
    staleTime: 15 * 1000,
  });
  return { ...query, payables: query.data ?? null };
}

export function useFundFeeSettings(companyId: number | null) {
  const query = useQuery({
    queryKey: ['fund-fees', 'settings', companyId],
    queryFn: () => apiClient.rpc<FundFeeSettings>('fn_fund_fee_settings', { p_company_id: companyId }),
    enabled: companyId != null,
    staleTime: 30 * 1000,
  });
  return { ...query, settings: query.data ?? null };
}

/**
 * A fee paid, reversed or re-set moves the fees, what is owed, the books and
 * the fund's documents together.
 */
export function useFundFeesInvalidate() {
  const queryClient = useQueryClient();
  return useCallback(() => {
    queryClient.invalidateQueries({ queryKey: ['fund-fees'] });
    queryClient.invalidateQueries({ queryKey: ['fund-book'] });
    queryClient.invalidateQueries({ queryKey: ['fund-bills'] });
    queryClient.invalidateQueries({ queryKey: ['fund-cash'] });
  }, [queryClient]);
}
