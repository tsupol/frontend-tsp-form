// Parts health (work order 2026-12-06 IMPLEMENT_parts_health_tab_and_task_queue ·
// nnf 1907/1908 · nnf-mdm 544–550). From iOS 27 a device reports the state of its
// own parts (display, camera, Face ID …) and from iOS 17 its battery. The backend
// keeps the current value and every change, and opens a "task" when a part
// changes. The screen decides none of that: what is a task (`tasks[]` / `is_task`)
// and what is abnormal (`summary.abnormal[]` / `abnormal[]`) come down ready-made.
//
// Two surfaces:
//   - the asset page's อะไหล่ tab + the MDM status line: fn_asset_parts_health,
//     one query shared by both (same key);
//   - the queue under NNF Extra: fn_parts_task_can / _list / _detail / _log,
//     the detail fetched only when a row is opened (§8).

import { MDM_NO_CACHE } from '../../inventory/mdm/useMdmStatus';
import { keepPreviousData, useQuery, type QueryClient } from '@tanstack/react-query';
import { apiClient } from '../../../lib/api';
import { useAuth } from '../../../contexts/AuthContext';
import { useMdmEnabled } from '../../../hooks/useMdmEnabled';

export type PartsView = 'OPEN' | 'ACKED' | 'WATCH';
export type PartsKind = 'PARTS' | 'BATTERY';
export type PartsReportingCode = 'REPORTING' | 'NOT_REPORTED_YET' | 'OS_NOT_SUPPORTED' | 'NOT_IN_MDM';

export interface PartsCounts { open: number; open_parts?: number; open_battery?: number; acked_30d?: number }

export interface PartsTaskCan {
  can_view: boolean;
  counts: PartsCounts;
  scope?: { all: boolean; holding_id: number | null; company_ids: number[]; branch_ids: number[] };
}

export interface PartsChange {
  change_id: number;
  component: string;
  old_value: string | null;
  new_value: string | null;
  not_before: string | null;
  seen_at: string;
}

export interface PartsHolderContract {
  id: number; code: string; state_then?: string | null; state_now?: string | null;
  contract_day?: number | null; paid_count?: number | null; total_installments?: number | null;
  overdue_days?: number | null; is_loaner?: boolean | null;
}

/** The holder WHEN the new value was seen — a snapshot, never today's contract.
 *  `state_now` is the only "today" value in it. */
export interface PartsHolder {
  disposition: string | null;
  bucket: string | null;
  contract: PartsHolderContract | null;
  customer: { id: number; name: string | null; tel?: string | null } | null;
  owner_type?: string | null; owner_id?: number | null;
  custodian_username?: string | null; source_po_id?: number | null; source_lot_id?: number | null;
}

export interface PartsPrevHolder {
  at: string | null;
  disposition: string | null;
  same_holder: boolean | null;
  contract: { id: number; code: string } | null;
  customer: { id: number; name: string | null } | null;
}

export interface PartsLogEntry {
  log_id: number; action: 'NOTE' | 'ACK'; note: string | null; at: string;
  by_user_id: number | null; by_username: string | null;
}

export interface PartsContractInWindow {
  contract_id: number; contract_code: string; customer_id?: number; state?: string;
  activated_at?: string; handed_over_at?: string; closed_at?: string; is_loaner?: boolean;
}

export interface PartsTaskRow {
  task_id: number;
  status: 'OPEN' | 'ACKED';
  is_test_data?: boolean;
  opened_at: string;
  last_change_at: string;
  change_count: number;
  components: string[];
  changes: PartsChange[];
  device: { asset_id: number; asset_code: string; serial_number: string | null; product_name: string | null; ios_version: string | null };
  holder: PartsHolder;
  prev_holder: PartsPrevHolder | null;
  company: { id: number; name: string } | null;
  branch: { id: number; name: string } | null;
  ack: { at: string; by_user_id: number | null; by_username: string | null } | null;
  note: { count: number; last: string | null; last_at: string | null; last_by_username: string | null };
}

/** The row plus what only the detail / parts-health answers carry. */
export interface PartsTask extends PartsTaskRow {
  log?: PartsLogEntry[];
  contracts_in_window?: PartsContractInWindow[];
  evidence?: unknown;
}

export interface PartsWatchRow {
  enrollment_id: number;
  is_test_data?: boolean;
  device: { asset_id: number; asset_code: string; serial_number: string | null; product_name: string | null; ios_version: string | null; in_mdm: boolean };
  abnormal: { component: string; value: string; since: string | null }[];
  last_report_at: string | null;
  holder: {
    disposition: string | null; as_of: string | null;
    contract: { id: number; code: string; state: string | null } | null;
    customer: { id: number; name: string | null } | null;
  } | null;
  company: { id: number; name: string } | null;
  branch: { id: number; name: string } | null;
  open_task_id: number | null;
}

export interface PartsBranchCount {
  branch_id: number | null; name: string | null; company_id: number | null; company_name: string | null; count: number;
}

export interface PartsTaskList<Row> {
  view: PartsView;
  total: number;
  limit: number;
  offset: number;
  counts: PartsCounts;
  branches: PartsBranchCount[];
  filters: { company_id: number | null; branch_id: number | null; kind: PartsKind | null; keyword: string | null };
  items: Row[];
}

export interface PartsTaskDetail {
  task: PartsTask;
  can_note: boolean;
  can_ack: boolean;
  now: {
    in_mdm: boolean | null;
    health: Record<string, string> | null;
    battery_health: string | null;
    last_report_at: string | null;
    disposition: string | null;
    holder_as_of: string | null;
  } | null;
  other_tasks: { task_id: number; status: 'OPEN' | 'ACKED'; opened_at: string; components: string[]; contract_code: string | null; acked_at: string | null }[];
}

export interface PartsLogResult { task: PartsTask; log_id: number; can_note: boolean; can_ack: boolean }

export interface PartsHistoryRow {
  change_id: number;
  component: string;
  old_value: string | null;
  new_value: string | null;
  is_first_value: boolean;
  not_before: string | null;
  seen_at: string;
  is_task: boolean;
  task_id: number | null;
  disposition: string | null;
  contract: { id: number; code: string } | null;
  prev_disposition: string | null;
  prev_contract: { id: number; code: string } | null;
}

export interface AssetPartsHealth {
  asset: { asset_id: number; asset_code: string; serial_number: string | null; product_name: string | null };
  reporting: {
    code: PartsReportingCode; in_mdm: boolean; ios_version: string | null; parts_supported: boolean | null;
    first_report_at: string | null; last_report_at: string | null; left_mdm_at: string | null;
  };
  parts: { component: string; value: string; since: string | null }[];
  battery: { value: string; since: string | null } | null;
  summary: {
    has_data: boolean; abnormal_count: number; abnormal: { component: string; value: string }[];
    open_task_count: number; history_count: number;
  };
  can_note: boolean;
  is_test_data?: boolean;
  tasks: (PartsTask & { can_note: boolean; can_ack: boolean })[];
  history: PartsHistoryRow[];
}

/** Whether this person sees the queue at all. Never `can()` / hasPermission:
 *  per-person grants and the repo team's reach show in no permission row. */
export function usePartsTaskCan() {
  const { user, isDealPartner } = useAuth();
  const mdmEnabled = useMdmEnabled();
  return useQuery({
    queryKey: ['parts-task', 'can', user?.user_id ?? null],
    queryFn: () => apiClient.rpc<PartsTaskCan>('fn_parts_task_can', {}),
    // Shop sessions are answered can_view:false anyway; don't spend the call. No MDM: no parts queue.
    enabled: mdmEnabled && !!user && !isDealPartner,
    staleTime: 300_000,
    retry: false,
  });
}

export interface PartsListFilters {
  view: PartsView;
  branchId: number | null;
  kind: PartsKind | null;
  keyword: string;
  pageIndex: number;
  pageSize: number;
}

export function usePartsTaskList(f: PartsListFilters) {
  // Under 2 characters the backend does not filter.
  const keyword = f.keyword.trim().length >= 2 ? f.keyword.trim() : null;
  return useQuery({
    queryKey: ['parts-task', 'list', f.view, f.branchId, f.kind, keyword, f.pageIndex, f.pageSize],
    queryFn: () => apiClient.rpc<PartsTaskList<PartsTaskRow | PartsWatchRow>>('fn_parts_task_list', {
      p_view: f.view,
      p_branch_id: f.branchId,
      p_kind: f.kind,
      p_keyword: keyword,
      p_limit: f.pageSize,
      p_offset: f.pageIndex * f.pageSize,
    }),
    placeholderData: keepPreviousData,
    // §7: the queue reloads when the user comes back to it — no polling.
    staleTime: 0,
    retry: false,
  });
}

export const partsDetailKey = (taskId: number | null) => ['parts-task', 'detail', taskId] as const;

export function usePartsTaskDetail(taskId: number | null) {
  return useQuery({
    queryKey: partsDetailKey(taskId),
    queryFn: () => apiClient.rpc<PartsTaskDetail>('fn_parts_task_detail', { p_task_id: taskId }),
    enabled: taskId != null,
    // Not audited (unlike silent watch), so reopening a row may re-read it;
    // just not on every window focus while someone is typing a note.
    staleTime: 0,
    refetchOnWindowFocus: false,
    retry: false,
  });
}

/** Named `mdm-…` so the MDM tab's "refresh all" reloads the status line too. */
export const assetPartsHealthKey = (assetId: number) => ['mdm-parts-health', assetId] as const;

/** One call for the อะไหล่ tab and the MDM status line (same key = one fetch). */
export function useAssetPartsHealth(assetId: number, enabled = true) {
  return useQuery({
    queryKey: assetPartsHealthKey(assetId),
    queryFn: () => apiClient.rpc<AssetPartsHealth>('fn_asset_parts_health', { p_asset_id: assetId }),
    enabled,
    // Shown inside the MDM tab: the MDM screens never serve a cached answer (mdm-guide §1).
    ...MDM_NO_CACHE,
    retry: false,
  });
}

export function partsTaskLog(taskId: number, action: 'NOTE' | 'ACK', note: string | null) {
  return apiClient.rpc<PartsLogResult>('fn_parts_task_log', { p_task_id: taskId, p_action: action, p_note: note });
}

export const PARTS_ALREADY_ACKED = 'MDM.STATE.PARTS_TASK_ALREADY_ACKED';

/** After a note or an acknowledgement, anywhere: the queue, its tab numbers,
 *  the menu badge and any open asset tab. The open detail is redrawn by the
 *  caller from the answer (no second detail call). */
export function refreshAfterPartsLog(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: ['parts-task', 'list'] });
  void qc.invalidateQueries({ queryKey: ['parts-task', 'can'] });
  void qc.invalidateQueries({ queryKey: ['mdm-parts-health'] });
  void qc.invalidateQueries({ queryKey: ['nav', 'counters'] });
}
