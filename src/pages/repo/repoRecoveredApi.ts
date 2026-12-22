// ยึดสำเร็จแล้ว + รายงานยึดเครื่อง — types and fetchers for the four read-only
// recovered-device RPCs (nnf mig 1806–1809).
// Spec: UI_FEEDBACK/2026-11-28_IMPLEMENT_repo_recovered_menu_and_report_1806.md
//
// Notes that bite if forgotten:
//  · One row = one successful recovery (a mission), not one contract. A contract
//    recovered twice gives two rows → the row key is recovered_log_id.
//  · Paging is the FUNCTION's own p_limit / p_offset, total in total_rows of every
//    row. Never PostgREST Range / limit / offset and never Prefer: count=exact —
//    both make the database work every row before cutting (spec §3, §7.2).
//  · Every figure is the RPC's: "mine" is p_mine / is_mine / *_mine, a company is
//    p_company_id, a month is p_date_from/p_date_to. The screen never counts,
//    sums or filters rows itself.
//  · All four answer a bare array (no ok/data envelope), like fn_contracts_opened_monthly.
//  · A parameter left out uses its default — never send null.

import { apiClient } from '../../lib/api';

/** fn_repo_recovered_summary — always one row for a logged-in user (0s when none). */
export interface RepoRecoveredCounts {
  today_count: number;
  today_mine: number;
  month_count: number;
  month_mine: number;
  all_count: number;
  all_mine: number;
}

export interface RepoRecoveredSummary extends RepoRecoveredCounts {
  first_recovered_on: string | null;
  last_recovered_at: string | null;
}

/** fn_repo_recovered_companies — one row per company the user deals with in repo work,
 *  sorted by name; a company with no recovery yet still has a row (0s). */
export interface RepoRecoveredCompany extends RepoRecoveredCounts {
  company_id: number;
  company_name: string;
}

export type RepoRecoveryMethod = 'CUSTOMER_SIGNED' | 'STAFF_RECORDED' | string;

/** fn_repo_recovered_list — one row per successful recovery, newest first. */
export interface RepoRecoveredRow {
  recovered_log_id: number;
  contract_id: number;
  contract_code_display: string;
  /** WO 2061 — drawn by HomePin only. */
  home_known?: boolean | null;
  /** This user may open the contract's map (WO 2072): the pin gets its ring and is a button. */
  can_view_location?: boolean | null;
  /** An open field-find job (WO 2073): the radar, drawn by FieldFindMark only. */
  field_find_open?: boolean | null;
  company_id: number;
  company_name: string;
  branch_id: number | null;
  branch_name: string | null;
  customer_id: number | null;
  customer_name: string | null;
  recovered_at: string;
  recovered_on: string;
  days_since: number;
  agent_user_id: number | null;
  agent_username: string | null;
  is_mine: boolean;
  method_code: RepoRecoveryMethod;
  signing_id: number | null;
  signing_code_display: string | null;
  note: string | null;
  visit_count: number | null;
  // The contract's main device AT THE TIME of the recovery — still set after the
  // branch unbinds it. null when it can't be found → "—".
  device_id: number | null;
  device_code_display: string | null;
  device_serial: string | null;
  product_display_name: string | null;
  // Where things stand NOW.
  contract_state: string | null;
  contract_closed_at: string | null;
  contract_close_reason: string | null;
  dunning_status: string | null;
  device_still_on_contract: boolean | null;
  device_bucket: string | null;
  device_branch_id: number | null;
  device_branch_name: string | null;
  note_count: number | null;
  photo_count: number | null;
  total_rows: number;
}

/** fn_repo_recovered_monthly — one row per day of the month, every day present. */
export interface RepoRecoveredDay {
  day: string;
  recovered_count: number;
  mine_count: number;
  month_total: number;
  month_mine_total: number;
}

/** Filters shared by the list and the monthly chart. Only set keys are sent. */
export interface RepoRecoveredFilter {
  mine: boolean;
  companyId: number | null;
}

function filterParams(f: RepoRecoveredFilter): Record<string, unknown> {
  const p: Record<string, unknown> = {};
  // "ทั้งหมด" → p_mine is not sent at all (spec §4).
  if (f.mine) p.p_mine = true;
  if (f.companyId != null) p.p_company_id = f.companyId;
  return p;
}

export function fetchRepoRecoveredSummary(): Promise<RepoRecoveredSummary | null> {
  return apiClient
    .rpc<RepoRecoveredSummary[]>('fn_repo_recovered_summary', {})
    .then((rows) => rows[0] ?? null);
}

export function fetchRepoRecoveredCompanies(): Promise<RepoRecoveredCompany[]> {
  return apiClient.rpc<RepoRecoveredCompany[]>('fn_repo_recovered_companies', {});
}

/** One page of recoveries. `total` is total_rows of the first row (0 on `[]`). */
export function fetchRepoRecoveredList(
  f: RepoRecoveredFilter & { dateFrom?: string | null; dateTo?: string | null },
  limit: number,
  offset: number,
): Promise<{ rows: RepoRecoveredRow[]; total: number }> {
  const p = filterParams(f);
  if (f.dateFrom) p.p_date_from = f.dateFrom;
  if (f.dateTo) p.p_date_to = f.dateTo;
  p.p_limit = limit;
  p.p_offset = offset;
  return apiClient
    .rpc<RepoRecoveredRow[]>('fn_repo_recovered_list', p)
    .then((rows) => ({ rows, total: rows[0]?.total_rows ?? 0 }));
}

export function fetchRepoRecoveredMonthly(monthIso: string, f: RepoRecoveredFilter): Promise<RepoRecoveredDay[]> {
  return apiClient.rpc<RepoRecoveredDay[]>('fn_repo_recovered_monthly', { p_month: monthIso, ...filterParams(f) });
}

/** yyyy-mm-01 → yyyy-mm-<last day>, without going through a Date in UTC. */
export function monthEndIso(monthStart: string): string {
  const y = Number(monthStart.slice(0, 4));
  const m = Number(monthStart.slice(5, 7));
  const last = new Date(y, m, 0).getDate();
  return `${monthStart.slice(0, 8)}${String(last).padStart(2, '0')}`;
}

// All query keys sit under ['repo', …] so invalidateRepoQueries (every repo write:
// a note, a visit, a pick-up) refreshes these screens too.
export const recoveredKeys = {
  summary: ['repo', 'recovered', 'summary'] as const,
  companies: ['repo', 'recovered', 'companies'] as const,
  list: ['repo', 'recovered', 'list'] as const,
  monthly: ['repo', 'recovered', 'monthly'] as const,
};
