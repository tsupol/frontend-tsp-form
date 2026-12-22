// Field find — the repo team's "make the device show itself" job (IMPLEMENT 2026-11-16
// field_find_buttons_477 · nnf-mdm 477/478 · nnf 1683). One press locks the device with
// the shop's ownership text, collects its location and, in FIND_SOUND, plays a sound.
// The job runs until someone presses stop.
//
// The three RPCs answer flat ({ok, …}) — no `data` envelope — so apiClient hands the
// body back as it is.

import { apiClient } from '../../lib/api';

/** Contract pages and the repo screens pass the contract; the asset page passes the device. */
export type FieldFindTarget = { contractId: number } | { assetId: number };

export type FieldFindMode = 'FIND' | 'FIND_SOUND';
export type FieldFindState = 'WAITING_PHONE' | 'FAST' | 'SLOW' | 'STOPPED' | 'REPLACED' | 'FAILED';

export interface FieldFindFix {
  at: string;
  age_seconds: number | null;
  accuracy_m: number | null;
  lat: number;
  lon: number;
  map_url: string | null;
}

export interface FieldFindStatus {
  ok: boolean;
  has_job: boolean;
  serial: string | null;
  session_id?: number | null;
  state?: FieldFindState | null;
  mode?: FieldFindMode | null;
  in_lost_mode?: boolean | null;
  waiting_for_phone?: boolean | null;
  confirmed_at?: string | null;
  fast_minutes_left?: number | null;
  fixes_sent?: number | null;
  sounds_sent?: number | null;
  last_sound_at?: string | null;
  started_at?: string | null;
  last_fix?: FieldFindFix | null;
}

/** What the device will show on its lock screen (§5). */
export interface FieldFindStartResult {
  ok: boolean;
  message?: string | null;
  phone_number?: string | null;
  footnote?: string | null;
  message_is_manual?: boolean;
  phone_is_manual?: boolean;
}

/** fn_field_find_preview (nnf-mdm 518 · 521) — read-only: the three lock-screen lines
 *  exactly as the device would show them, plus who may press it on this contract. */
export interface FieldFindPreview {
  ok: boolean;
  message: string;
  phone_number: string | null;
  footnote: string | null;
  message_is_manual: boolean;
  phone_is_manual: boolean;
  /** What an empty box sends — the placeholder of each field. */
  system_message: string;
  system_phone_number: string | null;
  message_length: number;
  /** The box's limit — from the answer, never hard-coded (the DB may change it). */
  max_message_chars: number;
  /** false = no phone on file and none typed. Says nothing about the overdue gate. */
  can_start: boolean;
  /** 521: NONE = nothing to add · CONFIRM = warn "no overdue" and send the confirm flag ·
   *  REFUSED = this user cannot press it on this contract. Never derived on screen. */
  not_overdue_action?: 'NONE' | 'CONFIRM' | 'REFUSED';
  overdue_days?: number | null;
  min_overdue_days?: number | null;
  gate_reason?: string | null;
}

const OPEN_STATES: FieldFindState[] = ['WAITING_PHONE', 'FAST', 'SLOW'];

/** A job the stop button can still end (§2). */
export function isJobOpen(s: FieldFindStatus | null | undefined): boolean {
  return !!s?.has_job && !!s.state && OPEN_STATES.includes(s.state);
}

const targetParams = (t: FieldFindTarget) =>
  'contractId' in t ? { p_contract_id: t.contractId } : { p_asset_id: t.assetId };

export const fieldFindKey = (t: FieldFindTarget) =>
  ['field-find', 'contractId' in t ? `c${t.contractId}` : `a${t.assetId}`] as const;

export function fetchFieldFindStatus(t: FieldFindTarget): Promise<FieldFindStatus> {
  return apiClient.rpc<FieldFindStatus>('fn_field_find_status', targetParams(t));
}

/** The typed boxes as the RPCs take them: blank = not sent = the system's own value. */
const typedParams = (phone: string, message: string) => ({
  ...(phone ? { p_phone_number: phone } : {}),
  ...(message.trim() ? { p_message: message } : {}),
});

export function fetchFieldFindPreview(t: FieldFindTarget, phone: string, message: string): Promise<FieldFindPreview> {
  return apiClient.rpc<FieldFindPreview>('fn_field_find_preview', { ...targetParams(t), ...typedParams(phone, message) });
}

export function fieldFindStart(t: FieldFindTarget, mode: FieldFindMode, phone: string, message: string,
  confirmNotOverdue: boolean): Promise<FieldFindStartResult> {
  return apiClient.rpc<FieldFindStartResult>('fn_field_find_start', {
    ...targetParams(t),
    p_mode: mode,
    ...typedParams(phone, message),
    // Only after the user was shown the "no overdue" warning (521 §5).
    ...(confirmNotOverdue ? { p_confirm_not_overdue: true } : {}),
  });
}

/** nnf-mdm 590: lock_kept = the device was locked by staff before the search began, so stopping
 *  leaves it locked; false (or missing, before 590) = the system is unlocking it. */
export interface FieldFindStopResult {
  session_id: number;
  state: string;
  serial: string;
  lock_kept?: boolean;
}

export function fieldFindStop(t: FieldFindTarget): Promise<FieldFindStopResult> {
  return apiClient.rpc<FieldFindStopResult>('fn_field_find_stop', targetParams(t));
}

// ── Open jobs list (UI_SUMMARY 186 · nnf 2046 · nnf-mdm 579) ──────────────
// Every find job still running that the caller could start or stop. The backend
// picks the rows (same gate as the buttons), orders them (oldest press first) and
// counts the days (`running_days`, Thai calendar days) — the screen does none of it.

export interface FieldFindListRow {
  session_id: number;
  contract_id: number | null;
  contract_code: string | null;
  /** WO 2061 — drawn by HomePin only; false when the job has no contract. */
  home_known?: boolean | null;
  /** This user may open the contract's map (WO 2072): the pin gets its ring and is a button. */
  can_view_location?: boolean | null;
  customer_name: string | null;
  branch_id: number | null;
  branch_name: string | null;
  asset_id: number;
  asset_code: string;
  product_name: string | null;
  mode: FieldFindMode;
  state: 'WAITING_PHONE' | 'FAST' | 'SLOW';
  started_at: string;
  /** 0 = the system opened it itself (nnf-mdm 588: a contract moved to รอดำเนินคดี). */
  started_by: number | null;
  started_by_name: string | null;
  running_days: number;
  confirmed_at: string | null;
  phone_last_seen_at: string | null;
  last_fix_at: string | null;
  lost_mode_on: boolean | null;
  /** WO 598 — the contract's team (drawn by DunningZoneMark only); all three null when there is no contract. */
  dunning_status?: string | null;
  dunning_status_at?: string | null;
  dunning_status_reason?: string | null;
}

export interface FieldFindList {
  counts: { open: number; waiting: number; tracking: number };
  rows: FieldFindListRow[];
}

/** Takes only company / branch: a holding-wide or unscoped caller sends `{}`. */
export function fetchFieldFindList(params: { p_company_id?: number; p_branch_id?: number }): Promise<FieldFindList> {
  return apiClient.rpc<FieldFindList>('fn_field_find_list', params);
}
