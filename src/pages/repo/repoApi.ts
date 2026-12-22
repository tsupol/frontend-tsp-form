// Repo / legal (ยึดเครื่อง / กฎหมาย) — shared types + query helpers.
// Backend spec: UI_FEEDBACK/2026-07-21_DELIVERY_repo_legal_implementation_guide.md
//
// Notes that bite if forgotten:
//  · dunning_status is NOT contract.state and never blocks payment.
//  · Display *_display fields; send *_id to RPCs.
//  · fn_repo_available_actions returns a RAW ARRAY (no {ok,data} envelope) —
//    apiClient.rpc<Row[]> handles that transparently.
//  · Codes (result_code, dunning_status, geo_precision) are translated on the FE;
//    tolerate unknown codes (new rows can land without an FE deploy).

import { apiClient } from '../../lib/api';

export type DunningStatus = 'WAIT_FOR_REPO' | 'WAIT_FOR_LEGAL' | string;
export type GeoPrecision = 'EXACT' | 'CENTROID' | 'NONE' | null;

// One row of api.v_repo_pool (worklist). Fields that can be null are typed so.
export interface RepoPoolRow {
  contract_id: number;
  contract_code_display: string;
  /** WO 2061 — drawn by HomePin only. */
  home_known?: boolean | null;
  /** This user may open the contract's map (WO 2072): the pin gets its ring and is a button. */
  can_view_location?: boolean | null;
  /** An open field-find job (WO 2073): the radar, drawn by FieldFindMark only. */
  field_find_open?: boolean | null;
  customer_id: number;
  customer_name: string | null;
  customer_tel: string | null;
  company_id: number;
  branch_id: number | null;
  // mig 1468: the contract's branch name, readable even for a company the repo
  // user only holds a grant for (v_branches only shows their own company).
  branch_name: string | null;
  dunning_status: DunningStatus;
  status_reason: string | null;
  status_at: string;
  days_waiting: number;
  overdue_days: number;
  overdue_amount: number;
  overdue_count: number;
  first_overdue_due_date: string | null;
  outstanding: number;
  // mig 2040: capital not yet recovered (v_contract_capital.remaining_to_recover).
  // null = this user can't read that contract's capital → show nothing.
  damage_amount: number | null;
  device_code_display: string | null;
  device_serial: string | null;
  device_identifier: string | null;
  product_display_name: string | null;
  device_in_repair: boolean;
  device_deposited: boolean;
  has_loaner: boolean;
  loaner_code_display: string | null;
  loaner_product_display_name: string | null;
  is_paused: boolean;
  dunning_skip_reason: string | null;
  target_address_id: number | null;
  address_line1: string | null;
  soi: string | null;
  road: string | null;
  sub_district: string | null;
  district: string | null;
  province: string | null;
  postal_code: string | null;
  lat: number | null;
  lng: number | null;
  geo_precision: GeoPrecision;
  last_action_at: string | null;
  last_action_result: string | null;
  last_action_by: number | null;
  attempt_count: number;
  never_actioned: boolean;
  repo_note: string | null;
  on_focus: boolean;
  is_unclaimed: boolean;
  focus_pickers: Array<{ user_id: number; picked_at: string }>;
  address_display: string | null;
  province_code: number | null;
  district_code: number | null;
  subdistrict_code: number | null;
}

// api.v_contract_repo — the detail view (usable even after REPO/LEGAL_COMPLETED).
export interface ContractRepoDetail {
  contract_id: number;
  contract_code_display: string;
  note: string | null;
  target_address_id: number | null;
  attempt_count: number;
  never_actioned: boolean;
  last_action_at: string | null;
  last_action_result: string | null;
  dunning_status: DunningStatus;
  status_at: string;
  days_in_status: number;
  last_action_by_username: string | null;
  found_by_username: string | null;
  updated_by_username: string | null;
  customer_id: number;
  customer_name: string | null;
  customer_tel: string | null;
  device_code_display: string | null;
  device_serial: string | null;
  product_display_name: string | null;
  has_loaner: boolean;
  loaner_device_id: number | null;
  loaner_code_display: string | null;
  loaner_product_display_name: string | null;
  address_display: string | null;
  lat: number | null;
  lng: number | null;
  geo_precision: GeoPrecision;
  found_lat: number | null;
  found_lng: number | null;
  found_at: string | null;
  on_focus: boolean;
  focus_pickers: Array<{ user_id: number; picked_at: string }>;
  company_id: number;
  branch_id: number | null;
  branch_name: string | null;
  // The device's iCloud account (mig 1369–1370). The password is in no view —
  // only ops_repo_reveal_icloud_password returns it.
  has_icloud: boolean;
  device_icloud_apple_id: string | null;
}

export type RepoActionCode =
  | 'REPO_LOG_ATTEMPT' | 'REPO_GIVE_UP' | 'REPO_REVERT_ACTIVE' | 'REPO_ADD_NOTE'
  | 'REPO_FOCUS_ADD' | 'REPO_FOCUS_REMOVE' | 'REPO_SET_TARGET'
  | 'REPO_PRINT_AUTHORITY' | 'REPO_PRINT_CONTRACT'
  | 'REPO_LOCATE_START' | 'REPO_LOCATE_STOP' | 'REPO_LOCATION_TRAIL'
  | 'LEGAL_FINISH' | 'LEGAL_RETURN_TO_REPO'
  // WO 1987 (mig 1987a–c): the repo + legal pool sets the status itself, and logs legal steps.
  | 'POOL_TO_REPO' | 'POOL_TO_LEGAL' | 'POOL_RETURN_ACTIVE' | 'LEGAL_LOG_STEP' | string;

// fn_repo_available_actions — bare array, every code always present (19 since WO 1987).
//  is_permitted = who (hide when false) · is_available = now (disable when false).
export interface RepoAction {
  action_code: RepoActionCode;
  is_permitted: boolean;
  is_available: boolean;
}

// The 4 field-result codes — there are only these.
export type RepoResultCode = 'ADDR_UNREACHABLE' | 'ADDR_NO_TARGET' | 'SUCCESS' | 'FAILED';
export const REPO_RESULT_CODES: RepoResultCode[] = ['ADDR_UNREACHABLE', 'ADDR_NO_TARGET', 'SUCCESS', 'FAILED'];

// api.v_repo_agent_grant — one row per repo-eligible user in the company.
export interface RepoAgentGrant {
  company_id: number;
  company_name: string;
  user_id: number;
  username: string;
  full_name: string | null;
  role_code: string;
  is_holding_scoped: boolean;
  can_repo: boolean;
  can_legal: boolean;
  has_grant_row: boolean;
  granted_at: string | null;
  granted_by_username: string | null;
  updated_at: string | null;
  // mig 1357: profile_complete now also requires a signature; has_signature
  // says whether that is the missing piece.
  profile_complete: boolean;
  has_signature: boolean;
  national_id_last4: string | null;
  has_live_repo_authority: boolean;
  has_live_legal_authority: boolean;
}

// ── Query helpers ──────────────────────────────────────────────────────────

// The rail pages server-side: the view honours a row range and returns the
// total alongside it, so the pager shows real page numbers rather than a
// "load more". Paging also keeps the rendered row count small, which is what
// the rail's responsiveness is bound by.
export function fetchRepoPool(
  params: string, page: number, pageSize: number,
): Promise<{ data: RepoPoolRow[]; totalCount: number }> {
  return apiClient.getPaginated<RepoPoolRow>(`/v_repo_pool?${params}`, { page, pageSize });
}

export function fetchContractRepo(contractId: number): Promise<ContractRepoDetail | null> {
  return apiClient
    .get<ContractRepoDetail[]>(`/v_contract_repo?contract_id=eq.${contractId}`)
    .then((rows) => rows[0] ?? null);
}

// The repo views carry the bound device's code but not its id (the loaner's id IS
// there). The asset page routes by id, so resolve it from v_contracts — that view
// returns device_id for any contract, so it serves the legal tab as well.
export function fetchContractDeviceId(contractId: number): Promise<number | null> {
  return apiClient
    .get<Array<{ device_id: number | null }>>(`/v_contracts?select=device_id&id=eq.${contractId}`)
    .then((rows) => rows[0]?.device_id ?? null);
}

export function fetchRepoActions(contractId: number): Promise<RepoAction[]> {
  return apiClient.rpc<RepoAction[]>('fn_repo_available_actions', { p_contract_id: contractId });
}

export function fetchRepoGrants(companyId: number): Promise<RepoAgentGrant[]> {
  return apiClient.get<RepoAgentGrant[]>(`/v_repo_agent_grant?company_id=eq.${companyId}&order=username`);
}

// The permissions page pages server-side, like the authority letters: the view
// honours a row range and returns the total (verified on DEV — "0-1/3", then
// "2-2/3"). The authority modal's person picker still reads the whole list.
export function fetchRepoGrantsPage(
  companyId: number, page: number, pageSize: number,
): Promise<{ data: RepoAgentGrant[]; totalCount: number }> {
  return apiClient.getPaginated<RepoAgentGrant>(
    `/v_repo_agent_grant?company_id=eq.${companyId}&order=username`,
    { page, pageSize },
  );
}

// ── ใบมอบอำนาจ (repo authority) ────────────────────────────────────────────
// One authority per (company × agent × kind) — the return section printed on the
// bottom half of the field sheet is per-contract, so it does not tie the
// authority to a contract.
//  · is_live       = issued and not revoked
//  · capability_on = the company's verification toggle; a live authority whose
//    toggle is off will not pass a scan, so the screen has to say so.

export type RepoAuthorityKind = 'REPO' | 'LEGAL' | string;

export interface RepoAuthorityRow {
  authority_id: number;
  token_hint: string;
  kind: RepoAuthorityKind;
  company_id: number;
  company_name: string;
  agent_user_id: number;
  agent_username: string;
  agent_name: string | null;
  agent_national_id_last4: string | null;
  agent_address: string | null;
  issued_at: string;
  issued_by: number;
  issued_by_username: string | null;
  revoked_at: string | null;
  revoked_by_username: string | null;
  revoke_reason: string | null;
  is_live: boolean;
  capability_on: boolean;
  would_verify_ok: boolean;
  last_checked_at: string | null;
  check_count: number;
}

// Paged server-side like the worklist: the view honours a row range and returns
// the total, so the list shows real page numbers. Verified on DEV.
export function fetchRepoAuthorities(
  companyId: number, page: number, pageSize: number,
): Promise<{ data: RepoAuthorityRow[]; totalCount: number }> {
  return apiClient.getPaginated<RepoAuthorityRow>(
    `/v_repo_authority?company_id=eq.${companyId}&order=issued_at.desc`,
    { page, pageSize },
  );
}

// Issuing returns the TOKEN, not the row — measured on DEV 2026-09-30, where
// the reply is {kind, scope, token, company_id, newly_issued, agent_user_id,
// authorised_by}. So there is no authority_id to use afterwards: re-read
// v_repo_authority to get the row. `newly_issued: false` means the agent
// already had a live one and it was returned unchanged.
export interface RepoAuthorityIssueResult {
  kind: RepoAuthorityKind;
  scope: string;
  token: string;
  company_id: number;
  newly_issued: boolean;
  agent_user_id: number;
  authorised_by: string | null;
}

export function repoAuthorityIssue(
  companyId: number, agentUserId: number, kind: RepoAuthorityKind,
): Promise<RepoAuthorityIssueResult> {
  return apiClient.rpc<RepoAuthorityIssueResult>('ops_repo_authority_issue', {
    p_company_id: companyId,
    p_agent_user_id: agentUserId,
    p_kind: kind,
  });
}

// Void takes the id or the raw token; the screen only ever has the id.
export function repoAuthorityVoid(authorityId: number, reason: string): Promise<unknown> {
  return apiClient.rpc('ops_repo_authority_void', {
    p_authority_id: authorityId,
    p_reason: reason,
  });
}

// ── Picking up work (focus) ────────────────────────────────────────────────
// Focus is not a lock — several agents may pick the same contract. It marks
// "I'm working this" AND is the key that unlocks the device's iCloud password.

export interface RepoFocusAddResult { contract_id: number; on_focus: boolean; holders: number }
export interface RepoFocusManyResult {
  requested: number;
  added: number;
  already_on_focus: number;
  skipped_no_access: number;
  skipped_ids: number[];
  focus_total: number;
}

export function repoFocusAdd(contractId: number): Promise<RepoFocusAddResult> {
  return apiClient.rpc<RepoFocusAddResult>('ops_repo_focus_add', { p_contract_id: contractId });
}

export function repoFocusRemove(contractId: number): Promise<{ contract_id: number; on_focus: boolean }> {
  return apiClient.rpc('ops_repo_focus_remove', { p_contract_id: contractId });
}

// One call for many contracts — never loop repoFocusAdd.
export function repoFocusAddMany(contractIds: number[]): Promise<RepoFocusManyResult> {
  return apiClient.rpc<RepoFocusManyResult>('ops_repo_focus_add_many', { p_contract_ids: contractIds });
}

export interface RepoFocusRemoveManyResult {
  removed: number;
  requested: number;
  focus_total: number;
}

// Drop many jobs in one call, the mirror of adding many. Verified on DEV:
// three in, three out, nothing left picked up.
export function repoFocusRemoveMany(contractIds: number[]): Promise<RepoFocusRemoveManyResult> {
  return apiClient.rpc<RepoFocusRemoveManyResult>('ops_repo_focus_remove_many', { p_contract_ids: contractIds });
}

export function repoFocusClear(): Promise<{ removed: number; focus_total: number }> {
  return apiClient.rpc('ops_repo_focus_clear', {});
}

// ── iCloud password reveal ─────────────────────────────────────────────────
// The password is in no view by design: every read is logged, so it comes only
// from this RPC. Call it once per button press — never on load, never prefetch,
// and never cache the answer.

export interface RepoIcloudReveal {
  contract_id: number;
  asset_id: number;
  device_code_display: string | null;
  account_id: number;
  apple_id: string;
  password: string;
}

export function repoRevealIcloud(contractId: number): Promise<RepoIcloudReveal> {
  return apiClient.rpc<RepoIcloudReveal>('ops_repo_reveal_icloud_password', { p_contract_id: contractId });
}

// ── Device returned at the door: the customer e-signs (mig 1358) ───────────
// Opens (or reuses, within 72 h) a one-page handover sheet the agent has
// already signed. The reply says how to mint the signing QR; once the customer
// signs, the backend seals the sheet, records the visit as a success and moves
// the job to REPO_COMPLETED / LEGAL_COMPLETED itself — the screen only
// refreshes. Never follow it with ops_repo_log_attempt.

export interface RepoHandoverStartResult {
  signing_id: number;
  contract_id: number;
  dunning_status: DunningStatus;
  kind: string;
  reused: boolean;
  parties: Array<{ party_role: string; signed: boolean; customer_id?: number | null }>;
  mint: { p_entity_type: string; p_entity_id: number; p_meta: Record<string, unknown> };
  next_action: string;
}

export function repoHandoverStart(contractId: number, note: string | null): Promise<RepoHandoverStartResult> {
  return apiClient.rpc<RepoHandoverStartResult>('ops_repo_handover_start', {
    p_contract_id: contractId,
    p_note: note,
    p_client_action_id: null,
  });
}

// ── Repo photo album (CONTRACT / REPO_ATTACHMENT) ──────────────────────────
// Separate from the photos taken when the contract was opened. Every staff
// member in the holding can see it; adding and removing needs the repo/legal
// grant (the database decides). Customers never see it.

export interface RepoAlbumPhoto {
  entity_media_id: number;
  media_id: number;
  storage_path: string;
  variants_json: Record<string, string> | null;
  sort_order: number;
  created_at: string;
  uploaded_by: number | null;
}

export function fetchRepoAlbum(contractId: number): Promise<RepoAlbumPhoto[]> {
  return apiClient.get<RepoAlbumPhoto[]>(
    `/v_entity_media?entity_type=eq.CONTRACT&entity_id=eq.${contractId}&usage_type=eq.REPO_ATTACHMENT`
    + '&select=entity_media_id,media_id,storage_path,variants_json,sort_order,created_at,uploaded_by'
    + '&order=sort_order,created_at',
  );
}

// ── Keeping the two panels in agreement ────────────────────────────────────
// The worklist and the detail panel read overlapping data, so anything that
// changes a job (picking it up, logging a visit, giving up, a note) has to
// refresh BOTH — otherwise the panel updates and the rail still shows the old
// row. That went wrong once already: the rail passed an empty callback with a
// comment claiming it refetched itself, so picking a job up from the panel left
// the list stale.
//
// One helper, used by every caller on both sides, so the two can't drift apart
// again. It matches on the section prefix, which covers the worklist (keyed on
// its filters), the detail, and the action evaluator.
export function invalidateRepoQueries(queryClient: {
  invalidateQueries: (f: { queryKey: unknown[] }) => unknown;
}): void {
  queryClient.invalidateQueries({ queryKey: ['repo'] });
}

// ── Lock the device + follow its location (mig 1365) ───────────────────────
// Why the job was sent here and when — typed by the collector when they sent it
// (DELIVERY 2026-10-01 §2). The detail view doesn't carry it; the worklist row
// does, and only while the job is in the pool.
export function fetchRepoStatusReason(
  contractId: number,
): Promise<{ status_reason: string | null; status_at: string } | null> {
  return apiClient
    .get<Array<{ status_reason: string | null; status_at: string }>>(
      `/v_repo_pool?contract_id=eq.${contractId}&select=status_reason,status_at`,
    )
    .then((rows) => rows[0] ?? null);
}

// ── The repo + legal pool sets the status itself (WO 1987 · mig 1987/1989) ──────────────────
// Who sees which button is fn_repo_available_actions alone (1987 §3) — never the role.
// Some pool actions do the same thing as an older one; one button per job (1987 §3):
//  · back to the collectors: REPO_REVERT_ACTIVE while waiting for repo (the button people
//    know), POOL_RETURN_ACTIVE otherwise;
//  · to the repo team: LEGAL_RETURN_TO_REPO while waiting for legal, POOL_TO_REPO otherwise;
//  · to legal: REPO_GIVE_UP while waiting for repo (records "the repo team gave up", which
//    tells legal more), POOL_TO_LEGAL otherwise. Not named in 1987; same rule (Ton 12-14).
// The older one wins only when this user is permitted it: otherwise hiding the pool one
// would take away their only way.

/** The pool's own actions plus the four older ones the contract page's ยึด/คดี tab shows
 *  (1988 §5). The yard's other actions stay on the pool screen. */
export const REPO_LEGAL_TAB_ACTIONS: RepoActionCode[] = [
  'POOL_TO_REPO', 'POOL_TO_LEGAL', 'POOL_RETURN_ACTIVE', 'REPO_REVERT_ACTIVE', 'REPO_GIVE_UP',
  'LEGAL_RETURN_TO_REPO', 'LEGAL_FINISH', 'LEGAL_LOG_STEP',
];

const SAME_JOB: Array<{ older: RepoActionCode; pool: RepoActionCode; stage: DunningStatus }> = [
  { older: 'REPO_REVERT_ACTIVE', pool: 'POOL_RETURN_ACTIVE', stage: 'WAIT_FOR_REPO' },
  { older: 'LEGAL_RETURN_TO_REPO', pool: 'POOL_TO_REPO', stage: 'WAIT_FOR_LEGAL' },
  { older: 'REPO_GIVE_UP', pool: 'POOL_TO_LEGAL', stage: 'WAIT_FOR_REPO' },
];

/** Drops the one of each same-job pair that must not show (see above). Keeps the order. */
export function dedupeRepoActions(actions: RepoAction[], status: DunningStatus | null | undefined): RepoAction[] {
  const permitted = (c: RepoActionCode) => actions.some((a) => a.action_code === c && a.is_permitted);
  const drop = new Set<RepoActionCode>();
  for (const pair of SAME_JOB) {
    if (!permitted(pair.older) || !permitted(pair.pool)) continue;
    // In the older one's stage it is the one people know; elsewhere it can't be used and the
    // pool one can (or neither can) — show the pool one.
    drop.add(status === pair.stage ? pair.pool : pair.older);
  }
  return actions.filter((a) => !drop.has(a.action_code));
}

/** The status the pool buttons move the contract to (ops_contract_set_status · p_status). */
export const POOL_TARGET: Partial<Record<RepoActionCode, 'WAIT_FOR_REPO' | 'WAIT_FOR_LEGAL' | 'ACTIVE'>> = {
  POOL_TO_REPO: 'WAIT_FOR_REPO',
  POOL_TO_LEGAL: 'WAIT_FOR_LEGAL',
  POOL_RETURN_ACTIVE: 'ACTIVE',
};

/** The contract's place with the teams (v_contract_detail, WO 1988 §3). Read on its own key so
 *  the repo section's refresh covers it; the contract page's own query is refreshed beside it. */
export interface ContractZone {
  id: number;
  code_display: string;
  dunning_status: DunningStatus | null;
  dunning_status_at: string | null;
  dunning_status_reason: string | null;
}

export const repoZoneKey = (contractId: number) => ['repo', 'zone', contractId] as const;

export function fetchContractZone(contractId: number): Promise<ContractZone | null> {
  return apiClient
    .get<ContractZone[]>(
      `/v_contract_detail?id=eq.${contractId}&select=id,code_display,dunning_status,dunning_status_at,dunning_status_reason`,
    )
    .then((rows) => rows[0] ?? null);
}

/** The yard's latest work on the contract (1988 §5). [] = this user can't read the pool — the
 *  section is hidden, not an error. */
export interface RepoPoolLatest {
  last_action_at: string | null;
  last_action_result: string | null;
  days_waiting: number;
  attempt_count: number;
  never_actioned: boolean;
}

export function fetchRepoPoolLatest(contractId: number): Promise<RepoPoolLatest | null> {
  return apiClient
    .get<RepoPoolLatest[]>(
      `/v_repo_pool?contract_id=eq.${contractId}&select=last_action_at,last_action_result,days_waiting,attempt_count,never_actioned`,
    )
    .then((rows) => rows[0] ?? null);
}

// ── Legal progress (ops_legal_log_step, WO 1987 §4.2) ─────────────────────────────────────
// The result list is the database's (v_ref_dunning_result · LEGAL_STEP), read every time the
// form opens — new results arrive without a deploy; one with no translation shows its code.

export interface LegalStepResult {
  log_id: number;
  deduped: boolean;
  logged_at?: string;
  contract_id: number;
  result_code?: string;
  dunning_status: DunningStatus;
}

export function legalLogStep(
  contractId: number, resultCode: string, note: string | null, clientActionId: string,
): Promise<LegalStepResult> {
  return apiClient.rpc<LegalStepResult>('ops_legal_log_step', {
    p_contract_id: contractId,
    p_result_code: resultCode,
    p_note: note,
    p_client_action_id: clientActionId,
  });
}
