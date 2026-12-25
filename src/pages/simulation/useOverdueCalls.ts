import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../lib/api';

// Today's overdue-notice calls, counted by the backend (UI 188 §2a · §4, work order 2085).
// Only the figures on the cards are used here; jobs[] / lanes[] are never counted from.

export interface OverdueCallSummary {
  /** People to call today, the "of Y" in "called X of Y people". */
  todo_count: number;
  /** People already called. */
  rung_count: number;
  /** Calls, not people: one person gets up to two a day. */
  call_count: number;
  answered_count: number;
  heard_count: number;
  /** Paid after the call: order in time, never proof the call caused it. */
  paid_after_count: number;
}

export interface OverdueCallLive {
  /** false = the company has no overdue-notice calls: nothing is shown, and the rest is absent. */
  is_enabled: boolean;
  is_forecast?: boolean;
  is_service_ready?: boolean;
  is_list_failed?: boolean;
  summary?: OverdueCallSummary;
  /** Only shops with someone on today's list. */
  branches?: { branch_id: number; summary: OverdueCallSummary }[];
}

/** One request for the whole company, again every 60 s while the tab is visible. A failed one keeps
 *  the last figures and says nothing: the rest of the page must not depend on it. */
export function useOverdueCalls(companyId: number | null) {
  const { data } = useQuery({
    queryKey: ['overdue-call-live', companyId],
    queryFn: () => apiClient.rpc<OverdueCallLive>('fn_overdue_call_live', { p_company_id: companyId }),
    enabled: companyId != null,
    staleTime: 0,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });
  return data?.is_enabled ? data : null;
}
