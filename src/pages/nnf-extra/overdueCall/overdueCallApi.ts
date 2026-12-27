/* ───────────────────────────────────────────────────────────────────────────
 * โทรแจ้งค้างชำระ (nnf-extra/overdue-call) — shapes and calls of the three read-only RPCs
 * (migs 2089 / 2090). Spec: UI_SUMMARY/189_OVERDUE_CALL_DAILY.md in nnf.
 *
 * ⛔ Every figure and every outcome is the RPC's. Nothing is counted from `calls[]`, and
 * `days[]` is never added up into a month: one person called on three days is one in `totals`.
 * ⛔ Nothing polls: read again on opening, on another month / shop, on refresh, and on coming
 * back to the tab.
 * ─────────────────────────────────────────────────────────────────────────── */

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../../lib/api';
import type { EndReason } from '../../../voice-call/types';
import type { DayRowData } from '../../accounting/CollectionDayListPanel';

/** What became of a call, or of a person's day of calls; in the bar's order, bottom → top. */
export const OUTCOMES = ['HEARD', 'EARLY', 'MISSED', 'FAULT'] as const;
export type Outcome = typeof OUTCOMES[number];
export const isOutcome = (c: string | null | undefined): c is Outcome =>
  (OUTCOMES as readonly string[]).includes(c ?? '');

export const OUTCOME_COLOR: Record<Outcome, string> = {
  HEARD: 'var(--chart-call-heard)',
  EARLY: 'var(--chart-call-early)',
  MISSED: 'var(--chart-call-missed)',
  FAULT: 'var(--chart-call-fault)',
};

/** The same names in `totals`, `totals_by_branch[]`, `days[]` and `by_branch[]`. In `totals` one
 *  is a contract's overdue round (however many days it was called), in a day it is a person. */
export interface CallFigures {
  /** = heard + early + missed + fault, always (the backend's word). */
  rung_count: number;
  /** Calls, not people: one person gets up to two a day. */
  call_count: number;
  answered_count: number;
  heard_count: number;
  early_count: number;
  missed_count: number;
  fault_count: number;
  /** Paid after the system called: order in time, never proof the call caused it. */
  paid_after_count: number;
  paid_after_amount: number;
  talk_seconds: number;
}

export const outcomeCount = (f: CallFigures, o: Outcome): number => ({
  HEARD: f.heard_count, EARLY: f.early_count, MISSED: f.missed_count, FAULT: f.fault_count,
}[o]);

export interface BranchFigures extends CallFigures { branch_id: number; branch_code: string; branch_name: string }

export interface CallDay extends CallFigures {
  day: string;
  is_today: boolean;
  is_future: boolean;
  by_branch: BranchFigures[];
}

export interface OverdueCallDaily {
  /** false = no company in scope uses it: nothing below `companies` is sent. */
  is_enabled: boolean;
  month: string;
  today: string;
  branch_id: number | null;
  companies: { company_id: number; name: string }[];
  branches?: { branch_id: number; branch_code: string; branch_name: string; company_id: number }[];
  totals?: CallFigures;
  totals_by_branch?: BranchFigures[];
  days?: CallDay[];
}

export interface CallRow {
  call_id: number;
  called_at: string;
  is_answered: boolean;
  end_reason: EndReason | null;
  outcome: string;
  heard_notice: boolean;
  /** null = the voice never played. */
  heard_ms: number | null;
  total_ms: number | null;
  talk_seconds: number | null;
}

export type CallListRow = DayRowData & {
  contract_id: number;
  day_outcome: string;
  /** Every call of the day, oldest first. */
  calls: CallRow[];
  /** The overdue round these calls belong to, other days included. */
  cycle_call_count: number;
  cycle_call_days: number;
  cycle_is_answered: boolean;
  cycle_state: string | null;
  cycle_close_reason: string | null;
  next_call_at: string | null;
  customer_paid_at: string | null;
  is_paid_after_call: boolean;
};

export interface CallDayList {
  is_enabled: boolean;
  day: string;
  today: string;
  outcome?: Outcome | null;
  total_rows?: number;
  /** All four, in the order to follow up; they do not follow the filter. */
  outcomes?: { code: string; contracts: number }[];
  rows?: CallListRow[];
}

export interface CallQueueToday {
  is_enabled: boolean;
  today: string;
  waiting_count?: number;
  held_count?: number;
  by_branch?: { branch_id: number; branch_code: string; branch_name: string; waiting_count: number }[];
  /** false = before 08:00: today's list is not made yet. */
  is_list_ready?: boolean;
  is_service_ready?: boolean;
  is_round_running?: boolean;
  /** null = no round left today. */
  next_round_at?: string | null;
}

/** Which shops the page is looking at; '' = all the caller may see. */
export interface CallScope { companyId: string; branchId: string }
const scopeParams = (s: CallScope) => ({
  p_company_id: s.companyId ? Number(s.companyId) : null,
  p_branch_id: s.branchId ? Number(s.branchId) : null,
});

const KEY = 'overdue-call-page';
const FRESH = { staleTime: 0, refetchOnMount: 'always', refetchOnWindowFocus: true } as const;

export function useOverdueCallDaily(monthIso: string, scope: CallScope, enabled = true) {
  return useQuery({
    queryKey: [KEY, 'daily', monthIso, scope.companyId, scope.branchId],
    queryFn: () => apiClient.rpc<OverdueCallDaily>('fn_overdue_call_daily', { p_month: monthIso, ...scopeParams(scope) }),
    ...FRESH,
    placeholderData: prev => prev,
    enabled,
  });
}

/** Heavier than the other two (it asks the caller's own rules, row by row): the month shown must
 *  be the current one, and nothing repeats it. */
export function useOverdueCallQueue(scope: CallScope, enabled: boolean) {
  return useQuery({
    queryKey: [KEY, 'queue', scope.companyId, scope.branchId],
    queryFn: () => apiClient.rpc<CallQueueToday>('fn_overdue_call_queue_today', scopeParams(scope)),
    ...FRESH,
    enabled,
  });
}

export function useOverdueCallDayList(
  { day, outcome, pageIndex, pageSize, scope }: { day: string; outcome: Outcome | ''; pageIndex: number; pageSize: number; scope: CallScope },
  enabled: boolean,
) {
  return useQuery({
    queryKey: [KEY, 'day', day, scope.companyId, scope.branchId, outcome, pageIndex, pageSize],
    queryFn: () => apiClient.rpc<CallDayList>('fn_overdue_call_day_list', {
      p_day: day, ...scopeParams(scope), p_outcome: outcome || null, p_limit: pageSize, p_offset: pageIndex * pageSize,
    }),
    ...FRESH,
    placeholderData: prev => prev,
    enabled,
  });
}

/** Reads everything on screen again: the month, today's queue and the open day. */
export function useRefreshOverdueCalls() {
  const qc = useQueryClient();
  return () => { void qc.invalidateQueries({ queryKey: [KEY] }); };
}
