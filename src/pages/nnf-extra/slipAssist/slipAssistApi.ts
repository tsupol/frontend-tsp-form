/* ───────────────────────────────────────────────────────────────────────────
 * ช่วยตรวจสลิป (nnf-extra/slip-assist) — shapes and calls of the two read-only RPCs (mig 2095).
 * Spec: UI_SUMMARY/191_SLIP_ASSIST_DAILY.md in nnf.
 *
 * ⛔ Every figure and every result is the RPC's: `result`, `flags[]`, `staff_action`, `totals`.
 * Nothing is worked out from `read_amount`, and a `duplicate` without its flag is not a finding.
 * ⛔ Nothing polls: read again on opening, on another month / shop, on refresh, and on coming
 * back to the tab.
 * ─────────────────────────────────────────────────────────────────────────── */

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../../lib/api';

/** What the system found on a slip; a slip is in exactly one (191 §4). */
export const RESULTS = ['MATCH', 'AMOUNT_DIFF', 'DUPLICATE', 'DATE_DIFF', 'AUTO_REJECTED', 'UNREADABLE', 'READING'] as const;
export type SlipResult = typeof RESULTS[number];
export const isResult = (c: string | null | undefined): c is SlipResult =>
  (RESULTS as readonly string[]).includes(c ?? '');

/** The parts of a bar, bottom → top. Each is one figure of the RPC, and they add up to `slip_count`. */
export const PARTS = ['MATCH', 'UNREADABLE', 'READING', 'FLAGGED', 'AUTO_REJECTED'] as const;
export type Part = typeof PARTS[number];
/** "Only what the system flagged" (work order 2095 §2). */
export const FLAGGED_PARTS: readonly Part[] = ['FLAGGED', 'AUTO_REJECTED'];

export const PART_COLOR: Record<Part, string> = {
  MATCH: 'var(--chart-slip-match)',
  UNREADABLE: 'var(--chart-slip-unreadable)',
  READING: 'var(--chart-slip-reading)',
  FLAGGED: 'var(--chart-slip-flagged)',
  AUTO_REJECTED: 'var(--chart-slip-auto-rejected)',
};
export const RESULT_PART: Record<SlipResult, Part> = {
  MATCH: 'MATCH', AMOUNT_DIFF: 'FLAGGED', DUPLICATE: 'FLAGGED', DATE_DIFF: 'FLAGGED',
  AUTO_REJECTED: 'AUTO_REJECTED', UNREADABLE: 'UNREADABLE', READING: 'READING',
};

/** The same names in `totals`, `totals_by_branch[]` and `days[]`. */
export interface SlipFigures {
  slip_count: number;
  match_count: number;
  /** = duplicate + amount_diff + date_diff */
  flagged_count: number;
  duplicate_count: number;
  amount_diff_count: number;
  date_diff_count: number;
  auto_rejected_count: number;
  unreadable_count: number;
  reading_count: number;
  /** Still waiting for staff; already inside the groups above, not one more group. */
  waiting_count: number;
  reviewed_before_read_count: number;
}

export const partCount = (f: SlipFigures, p: Part): number => ({
  MATCH: f.match_count, UNREADABLE: f.unreadable_count, READING: f.reading_count,
  FLAGGED: f.flagged_count, AUTO_REJECTED: f.auto_rejected_count,
}[p]);

/** The bar's height: every slip, or only the two groups the work order names. */
export const shownCount = (f: Pick<SlipFigures, 'slip_count' | 'flagged_count' | 'auto_rejected_count'>, flaggedOnly: boolean) =>
  flaggedOnly ? f.flagged_count + f.auto_rejected_count : f.slip_count;

export interface AmountDiffOutcome {
  rejected: number;
  adjusted_then_approved: number;
  approved_as_is: number;
  cancelled: number;
  waiting: number;
}

/** What a shop has in every table; the month's rows carry the rest of the figures too. */
export interface BranchSlips {
  branch_id: number;
  branch_code: string;
  branch_name: string;
  slip_count: number;
  flagged_count: number;
  auto_rejected_count: number;
  waiting_count: number;
}

export interface SlipDay extends SlipFigures {
  day: string;
  is_today: boolean;
  is_future: boolean;
  by_branch: BranchSlips[];
}

/** Waiting for staff right now, whatever day the slip came in: follows the shop, not the month. */
export interface SlipsWaiting {
  waiting_count: number;
  flagged_count: number;
  reading_count: number;
  over_24h_count: number;
  oldest_submitted_at: string | null;
  as_of: string;
  by_branch: { branch_id: number; branch_code: string; branch_name: string; waiting_count: number }[];
}

export interface SlipAssistDaily {
  month: string;
  today: string;
  branch_id: number | null;
  /** First day with data; the month picker stops there. */
  data_from: string;
  source: string;
  waiting: SlipsWaiting;
  companies: { company_id: number; name: string }[];
  branches: { branch_id: number; branch_code: string; branch_name: string; company_id: number }[];
  totals: SlipFigures & { amount_diff_outcome: AmountDiffOutcome };
  totals_by_branch: BranchSlips[];
  days: SlipDay[];
}

export interface SlipCheck {
  /** NNF = read from the picture; BANK (none yet) = the bank says the transfer exists. */
  source: string;
  result: string;
  checked_at: string | null;
  read_amount: number | null;
  read_transfer_at: string | null;
  read_sender_name: string | null;
}

export interface SlipDuplicate {
  submission_id: number;
  code_display: string;
  status: string;
  submitted_at: string;
  match_via: string;
  is_other_customer: boolean;
  count: number;
  /** false = the other slip is in a shop this person can't open: the two below are null. */
  is_in_scope: boolean;
  contract_id: number | null;
  contract_code_display: string | null;
}

export interface SlipRowData {
  submission_id: number;
  code_display: string;
  status: string;
  contract_id: number;
  contract_code_display: string;
  customer_name: string | null;
  branch_name: string;
  submitted_at: string;
  /** null = the customer sent it. */
  submitted_by_name: string | null;
  /** What was typed when it was sent; `amount` is what it is now. */
  typed_amount: number;
  amount: number;
  is_amount_adjusted: boolean;
  transfer_at: string | null;
  result: string;
  flags: string[];
  checks: SlipCheck[];
  duplicate: SlipDuplicate | null;
  staff_action: string;
  reviewed_at: string | null;
  reviewed_by_name: string | null;
  reject_reason: string | null;
  is_reviewed_before_read: boolean;
  waiting_minutes: number | null;
}

export interface SlipList {
  /** null = every day (the waiting list). */
  day: string | null;
  today: string;
  total_rows: number;
  slip_count: number;
  flagged_count: number;
  waiting_count: number;
  /** All seven; they don't follow `p_result`, but they do follow `p_waiting_only`. */
  results: { code: string; is_flagged: boolean; slips: number }[];
  rows: SlipRowData[];
}

/** The list's filter: a result, everything flagged, or (in a day) the ones still waiting. */
export type SlipFilter = SlipResult | 'FLAGGED' | 'WAITING' | '';
export const isFilter = (c: string | null): c is Exclude<SlipFilter, ''> => c === 'FLAGGED' || c === 'WAITING' || isResult(c);

/** Which shops the page is looking at; '' = all the caller may see. */
export interface SlipScope { companyId: string; branchId: string }
const scopeParams = (s: SlipScope) => ({
  p_company_id: s.companyId ? Number(s.companyId) : null,
  p_branch_id: s.branchId ? Number(s.branchId) : null,
});

const KEY = 'slip-assist-page';
const FRESH = { staleTime: 0, refetchOnMount: 'always', refetchOnWindowFocus: true } as const;

export function useSlipAssistDaily(monthIso: string, scope: SlipScope, enabled = true) {
  return useQuery({
    queryKey: [KEY, 'daily', monthIso, scope.companyId, scope.branchId],
    queryFn: () => apiClient.rpc<SlipAssistDaily>('fn_slip_assist_daily', { p_month: monthIso, ...scopeParams(scope) }),
    ...FRESH,
    placeholderData: prev => prev,
    enabled,
  });
}

/** One day's slips, or with `day: null` every slip still waiting, oldest first. */
export function useSlipAssistList(
  { day, filter, pageIndex, pageSize, scope }: { day: string | null; filter: SlipFilter; pageIndex: number; pageSize: number; scope: SlipScope },
  enabled: boolean,
) {
  return useQuery({
    queryKey: [KEY, 'list', day, scope.companyId, scope.branchId, filter, pageIndex, pageSize],
    queryFn: () => apiClient.rpc<SlipList>('fn_slip_assist_day_list', {
      ...(day ? { p_day: day } : {}),
      ...(!day || filter === 'WAITING' ? { p_waiting_only: true } : {}),
      ...scopeParams(scope),
      p_result: filter && filter !== 'WAITING' ? filter : null,
      p_limit: pageSize,
      p_offset: pageIndex * pageSize,
    }),
    ...FRESH,
    placeholderData: prev => prev,
    enabled,
  });
}

/** Reads everything on screen again: the month, the waiting figures and the open list. */
export function useRefreshSlipAssist() {
  const qc = useQueryClient();
  return () => { void qc.invalidateQueries({ queryKey: [KEY] }); };
}
