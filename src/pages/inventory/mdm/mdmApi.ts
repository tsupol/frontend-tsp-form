// ============================================================================
// MDM device-control API layer — sub-tabs 2–7 + branch wallpaper config.
// Types + thin RPC wrappers + the shared async-command / error contract.
//
// Everything here is verified against UI_SUMMARY/131 (2026-07-26) and the enroll
// tab (130). Two hard rules from §11 the rest of the UI relies on:
//   1. Every command is ASYNC — a 2xx means "queued" (state: READY_TO_SEND),
//      NOT "done". Callers surface "รับทราบแล้ว", then track the intent in the
//      queue (v_asset_mdm_recent_intents). Never say "success" off the RPC return.
//   2. Errors come in TWO shapes (§11.4). parseMdmError() normalises both to a
//      bare MDM.* code so translation is by code only (§11.4: never match text).
// ============================================================================

import { apiClient, ApiError } from '../../../lib/api';
import type { TFunction } from 'i18next';
// Type-only, so this erases at compile time and the cycle with enrollView (which
// imports this file's types) never exists at runtime. RemoteEnrollStatus is
// declared there on purpose: that file owns what may cross into the public page.
import type { RemoteEnrollStatus } from './shared/enrollView';

// ── v_asset_mdm_status: the shared row every sub-tab reads ──────────────────
// Base columns live in AssetMdmTab (130 §4). This file owns the additions from
// 131 §3 (pause) and the DONE 2026-07-26 permission flags. We re-declare the
// full shape here so mdm sub-tabs import ONE type.

export type MdmStatusCode =
  | 'NO_SERIAL' | 'NOT_STARTED' | 'PREPARING'
  | 'PROFILE_READY' | 'PREPARE_FAILED' | 'IN_MDM';

// §3.0 status-box code columns (DONE 2026-07-27).
export type MdmActivityCode =
  | 'NOT_ENROLLED' | 'ENFORCEMENT_PAUSED' | 'LEFT_FLEET'
  | 'COMMAND_IN_FLIGHT' | 'ENFORCED' | 'DEVICE_UNREACHABLE' | 'NORMAL';
export type MdmEnforcementOrigin = 'NONE' | 'AUTOMATION' | 'MANUAL' | 'LAGGING';
export type MdmWallpaperPurpose = 'DUNNING' | 'NEUTRAL' | 'UNKNOWN';
export type MdmVerifyState = 'VERIFIED' | 'PENDING' | 'DRIFT';
export type MdmPauseMode = 'GRACE' | 'FREEZE';
// Single source for the "how does this unlock" line — never composed from
// enforcement_origin_code (they contradicted on real hardware). null ≠ "no
// restrictions": the baseline light lock has no release condition (§3.0).
export type MdmReleaseCondition = 'CUSTOMER_PAYS' | 'STAFF_MUST_RELEASE' | 'AUTOMATION_WILL_REVERT';
export type MdmCommandState = 'EXECUTED' | 'FAILED' | 'EXPIRED' | 'CANCELED';
export type MdmActorKind = 'SYSTEM' | 'STAFF';
// The enrollment request's own status (`mdm_prepare_requests.status`). Shared by
// v_asset_mdm_status and v_mdm_device_list — same source column, same four values.
// Read this RAW rather than mdm_status when pacing polling: it covers states
// mdm_status folds away (134 §5.1).
export type MdmPrepareStatus = 'PENDING' | 'READY' | 'NOT_ON_SERVER' | 'ERROR' | null;

// Baseline-lock badge (mig 935) — the single answer to "ล็อคไปหรือยัง".
// NONE / WALLPAPER_ONLY are NOT locked (button shows); LIGHT/MEDIUM/HARD are.
export type IcloudMenuState = 'LOCKED' | 'OPEN' | 'APPLYING' | 'RELEASING' | 'OPEN_MISMATCH' | 'UNKNOWN';

export type MdmEnforcementBadge =
  | 'NOT_IN_MDM' | 'APPLYING' | 'NONE' | 'WALLPAPER_ONLY'
  | 'LIGHT' | 'MEDIUM' | 'HARD' | 'PAUSED';
// Why a device is / isn't safe to hand to a customer (mig 1078). Pairs with
// lock_ready: PROTECTED is the only one that means "hand it over".
// null on devices that aren't enrolled at all.
export type MdmLockVerdictCode =
  | 'PROTECTED'                 // both keys present and the org lock is on the device
  | 'ORG_KEY_NOT_APPLIED'       // org key made, Apple hasn't confirmed it landed — wait
  | 'NO_ORG_LOCK_IN_ABM'        // no org key yet, device is in ABM — the system is making one
  | 'NO_ORG_LOCK_OUT_OF_ABM'    // no org key and out of ABM — must re-scan into ABM
  | 'NOT_SUPERVISED';           // not supervised yet, nothing can be done
// Why the baseline-lock button is disabled (null = pressable).
export type MdmApplyLightBlockedReason =
  | 'NOT_IN_MDM' | 'NO_PERMISSION' | 'COMMAND_IN_FLIGHT'
  | 'ENFORCEMENT_PAUSED' | 'ALREADY_ENFORCED' | 'HIGHER_LEVEL_ACTIVE';

export interface AssetMdmStatus {
  asset_id: number;
  holding_id: number;
  company_id: number;
  branch_id: number;
  serial_number: string | null;
  mdm_status: MdmStatusCode;
  in_mdm: boolean;
  in_mdm_since: string | null;
  enrollment_id: number | null;
  last_seen_at: string | null;
  has_basic_info: boolean;

  // Sub-tab 1 (enroll) — unchanged, already consumed by AssetMdmTab.
  can_prepare: boolean;
  may_prepare: boolean;
  prepare_blocked_reason: string | null;
  // Re-enroll (mig 968) — a device already IN_MDM can be prepared again (branch
  // wiped it and wants it back). prepare_is_reenroll picks the button wording;
  // prepare_status/detail carry the post-press "erase the device" signal, since
  // mdm_status STAYS 'IN_MDM' (the view checks the binding before the request).
  prepare_is_reenroll: boolean;
  prepare_status: MdmPrepareStatus;
  prepare_detail: string | null;
  // When the enrollment was last requested. Two jobs, both in 134 §5:
  //   · it decays the 5s polling once the wait stops being urgent, and
  //   · it ages the "have you wiped it yet?" hint (§3), which is the ONLY way to
  //     surface a wait that will never end on its own (e.g. the serial on the
  //     asset isn't the serial of the device in the staffer's hand).
  // Pressing the button again moves it, so both reset by themselves.
  prepare_requested_at: string | null;

  // §3 — enforcement pause. is_enforcement_paused → warning bar + disable
  // dunning buttons (else a queued dunning command gets CANCELED_MANUAL_PAUSE).
  is_enforcement_paused: boolean;
  pause_until: string | null;
  pause_indefinite: boolean;

  // DONE 2026-07-26 — per-DEVICE permission hints (permission AND territory).
  // UX only; backend still enforces. Do NOT cache across assets (per-row).
  may_dunning: boolean;          // sub-tab 3 (WALLPAPER && PROFILE, pre-ANDed)
  may_wallpaper: boolean;        // sub-tab 4
  may_app_control: boolean;      // sub-tab 5
  may_lost_mode: boolean;        // sub-tab 6 (lost-mode / sound)
  may_location: boolean;         // sub-tab 6 (request / history)
  may_pause: boolean;            // sub-tab 7
  may_pause_indefinite: boolean; // sub-tab 7 indefinite option
  may_profile: boolean;          // sub-tab 1 step 7 (apply device policy)

  // DONE 2026-08-30 (mig 1129) — timestamp of the device's latest location fix,
  // no coordinates, so polling it is free (NOT a PDPA access). null = never
  // reported / past retention. This is THE signal for "a new fix exists":
  // poll it to learn that a fix landed. Reading the fixes is the audited location
  // window (components/deviceLocation), opened by a person.
  last_location_at: string | null;

  // ── §3.0 status box: "what's happening now" (DONE 2026-07-27) ──────────────
  // All on the same row — no extra query. activity_code is the single header
  // driver (icon/colour/sentence); the rest fill in the detail lines.
  activity_code: MdmActivityCode;
  // nnf-mdm mig 389: what the waiting command does ("กำลังจำกัดสิทธิ์…"), set
  // only on COMMAND_IN_FLIGHT — print it in place of the fixed wording.
  // pending_kind_* is the most important waiting command's kind.
  activity_th?: string | null;
  pending_kind_code?: MdmCommandKind | null;
  pending_kind_th?: string | null;

  // Enforcement ladder. LEVEL 0 = the baseline `light` lock (the floor, applied
  // at handover, stays for the whole contract) — NOT "no restriction". Dunning
  // is levels 1–3.
  enforcement_level: number;
  enforcement_level_max: number;
  enforcement_level_commanded: number; // "last commanded", NOT "what it should be" (§3.0; renamed mig 914)
  enforcement_origin_code: MdmEnforcementOrigin;
  enforcement_wallpaper_on: boolean;
  enforcement_wallpaper_purpose: MdmWallpaperPurpose | null;
  enforcement_verify_state: MdmVerifyState | null;
  enforcement_pause_mode: MdmPauseMode | null;
  automation_enabled: boolean;

  // Why / next step — all nullable, and null is a real answer (device not under
  // a live contract). null → hide the line, never render "0 days".
  overdue_days_effective: number | null;
  overdue_days_raw: number | null; // added mig 921 (was accidentally dropped); null = not under a live contract
  next_level: number | null;
  next_level_at_overdue_days: number | null;
  days_until_next_level: number | null;

  // How it unlocks — the ONE source for the release line (§3.0).
  release_condition_code: MdmReleaseCondition | null;

  // What the system is doing / just did.
  pending_command_count: number;
  pending_command_type: string | null;
  last_command_type: string | null;
  last_command_state: MdmCommandState | null;
  last_command_outcome_code: string | null;
  last_command_at: string | null;
  last_command_actor_kind: MdmActorKind | null;

  // §6/§3.4 helper flags (also on this row).
  app_whitelist_active: boolean | null; // sub-tab 5 remove button gate
  app_whitelist_checked_at: string | null; // staleness of app_whitelist_active (§7.0)
  nnf_app_installed: boolean | null;     // sub-tab 1 step 6 — auto-detected app scan (com.nnf.customer)
  nnf_app_checked_at: string | null;

  // mig 1156 — the contract customer logged in to the NNF app during THIS MDM
  // life (stamped on inv.asset_mdm_binding, so re-enroll = new life = flips
  // back to false by itself). Customer-level, not device-level: iOS hides the
  // serial from the app, so true proves the CUSTOMER logged in somewhere, not
  // on this handset — never merge with nnf_app_installed (134 Mistake 8).
  // No null: the source is our own login RPC, "never checked" cannot happen.
  nnf_login_this_life: boolean;
  nnf_login_last_at: string | null;
  nnf_login_first_at: string | null;

  // Escrow key window (mig 933) — Apple lets us pull the Activation-Lock bypass
  // code only within 15 days of enroll; miss it and the device is permanently
  // unrecoverable. window_status null = not enrolled (check FIRST); has_code
  // never null (false when not enrolled), so window_status is the "is it
  // enrolled" signal.
  // ⛔ ALL FOUR describe the APPLE key only (IMPLEMENT 2026-08-12). None of them
  //    answers "is this device safe to hand over" — that is lock_ready below.
  escrow_window_status: 'OK' | 'EXPIRED' | null;
  escrow_has_code: boolean;
  escrow_days_remaining: number | null;
  escrow_window_ends_at: string | null;

  // The TWO keys (mig 1078). A device needs both, and they do opposite jobs:
  //   🍎 pull key  — pulled FROM Apple, expires 15 days after enroll. Unlocks the
  //                  customer's iCloud when we repossess. (The escrow_* set above.)
  //   🏢 push key  — generated by us and pushed INTO the device, never expires.
  //                  It is what makes a WIPED device unusable without our code.
  // Missing the push key is the dangerous one: the customer erases the device and
  // it becomes a clean phone we have no claim on. That shipped to a real customer
  // on 2026-08-11 because the screen only ever showed the Apple key.
  // push_key_applied_at null WITH has_push_key = key exists but Apple hasn't
  // confirmed it landed on the device yet — not yet protected.
  has_pull_key: boolean;
  has_push_key: boolean;
  push_key_applied_at: string | null;
  in_abm_now: boolean;
  // Which ABM the device came from (nnf-mdm 606/607), for MdmAbmLine.tsx.
  // undefined = the partner shop view, which doesn't carry them → no line.
  /** Short name (TRW / RICH); null = never seen in an ABM of ours. */
  abm_name?: string | null;
  /** IN_ABM / LEFT_LIST / NOT_SEEN, a later code may appear; null = no serial.
   *  ⛔ LEFT_LIST does not mean released: the device may still be in that ABM. */
  abm_status_code?: string | null;
  /** When Apple said it left the list (LEFT_LIST only). */
  abm_left_at?: string | null;
  /** Last successful read of that ABM's list; null = show no time. */
  abm_checked_at?: string | null;
  lock_version: 'PUSH' | 'PULL_ONLY' | null;
  // ⛔ NEVER recompute this as has_pull_key && has_push_key — the DB owns the
  //    rule so it can change without an FE release. Just read it.
  lock_ready: boolean;
  lock_verdict_code: MdmLockVerdictCode | null;

  // ── iCloud (Apple ID) menu — the DEVICE's real state (134 §3b, nnf-mdm migs
  // 438-440). Same values as fn_contract_account_lock_get → device.menu_*; one
  // source (mdm.fn_asset_icloud_menu) so tab 1 and the contract box agree.
  // ⛔ Never answer "is the menu greyed" from enforcement_badge: LIGHT covers
  //    both light (greyed) and light_open (open).
  /** null = not in MDM. */
  icloud_menu_state: IcloudMenuState | null;
  /** The rule (company / contract flag) says it SHOULD be greyed now. */
  icloud_menu_rule_locked: boolean | null;
  /** The device reported it greyed (null = never reported). */
  icloud_menu_observed_locked: boolean | null;
  icloud_menu_observed_at: string | null;
  /** ENFORCEMENT_LIGHT (lock) / ENFORCEMENT_LIGHT_OPEN (release) on its way; null = none. */
  icloud_menu_pending_template: string | null;
  /** N installments in force · 0 = this company doesn't lock (MNT) · null = no rule. */
  icloud_lock_until_paid: number | null;
  icloud_lock_source: 'OFF' | 'COMPANY' | 'CONTRACT' | 'DEVICE_ALLOWANCE' | null;
  icloud_paid_count: number | null;

  // ── Can the customer delete the NNF app (nnf-mdm migs 555a–d, IMPLEMENT
  // 2026-12-09 mdm 555). Printed as given by NnfAppProtection.tsx.
  // ⛔ Never answer this from v_mdm_device_apps_current.is_protected — that one
  //    only says staff can't remove the app (true for com.nnf.customer always).
  /** PROTECTED / REMOVABLE / PROTECTING / UNPROTECTING / NEVER_SET / NOT_MANAGED /
   *  NOT_INSTALLED / UNKNOWN; a later code may appear. null = not in MDM → no line. */
  nnf_app_protection: string | null;
  /** false = can't delete · true = can · null = can't tell yet. */
  nnf_app_removable: boolean | null;
  /** When the device acknowledged the last setting command. */
  nnf_app_protection_at: string | null;

  // Baseline-lock decision columns (mig 935, UI_SUMMARY 134). The DB decides
  // "is it locked?" and "can this user lock it?" so the FE never re-derives them.
  // ⛔ Do NOT use enforcement_level to answer "is it locked" — wallpaper bumps
  //    level to 1 with no real restriction. enforcement_badge splits those out.
  // ⛔ Do NOT hand-roll the button condition — may_apply_light is the ONE gate.
  enforcement_badge: MdmEnforcementBadge;
  may_apply_light: boolean;
  apply_light_blocked_reason: MdmApplyLightBlockedReason | null; // null = pressable

  // ── Remote enroll delegation (migs 248-250) ───────────────────────────────
  // may_enroll_delegate is permission AND territory, like the other may_* flags:
  // false hides the whole strip rather than letting a press 403. It is NOT tied
  // to can_prepare — a link can be issued ahead of time for B to press later.
  // ⛔ Never hide/show this on role_code: the eligible set is DB config that
  //    changes without an FE release, and the flag follows on the next poll.
  may_enroll_delegate: boolean;
  // The live link, straight off the same row — so the status block renders from
  // page load with no extra call. There is deliberately NO token column here:
  // seeing a token must be logged as REVEALED, so it only comes from the reveal
  // RPC on an explicit press.
  enroll_link_active: boolean;
  enroll_link_issued_to: string | null;
  enroll_link_issued_by: number | null;
  enroll_link_issued_at: string | null;
  enroll_link_expires_at: string | null;
  enroll_link_first_used_at: string | null;
  enroll_link_last_seen_at: string | null;
  enroll_link_delegation_id: number | null;

  // Device info (§3.1) — battery is 0–1, multiply by 100.
  battery_level: number | null;
  capacity_gb: number | null;
  available_capacity_gb: number | null;
  os_version: string | null;
  build_version: string | null;
  is_supervised: boolean | null;
}

export function fetchMdmStatus(assetId: number): Promise<AssetMdmStatus | null> {
  return apiClient
    .get<AssetMdmStatus[]>(`/v_asset_mdm_status?asset_id=eq.${assetId}`)
    .then((r) => r[0] ?? null);
}

// ── The story row: v_asset_mdm_story (§3.0, nnf-mdm migs 281–283) ───────────
//
// The whole "what is happening to this device" box, pre-composed by the DB:
// six fields, each a `*_code` (pick an icon/colour) paired with a `*_th`
// (the sentence to print). The FE must NEVER translate a code into words or
// re-derive the state — changing the wording is a DB change, in one place.
//
// It reads a report table with one row per device, so fetching it for a whole
// branch list costs ~2ms; no need to lazy-load it per device.

export type MdmStoryStatusCode =
  | 'MDM_REMOVED' | 'NOT_IN_MDM' | 'LOST_MODE' | 'PAUSED' | 'CHANGING' | 'SILENT'
  | 'WAITING_LOGIN' | 'HARD' | 'MEDIUM' | 'WALLPAPER' | 'NORMAL';

export interface AssetMdmStory {
  asset_id: number;
  holding_id: number | null;
  company_id: number | null;
  branch_id: number | null;
  /** null = never entered MDM. */
  binding_id: number | null;

  status_code: MdmStoryStatusCode;
  status_th: string;

  /** 0 normal · 1 dunning image · 2 +app lock 1 · 3 +app lock 2. */
  customer_sees_level: number;
  customer_sees_th: string;

  reason_code: 'OVERDUE' | 'SLIP_UNDER_REVIEW' | 'STAFF_GRACE' | 'STAFF_HOLD' | 'PROMISE_ACTIVE' | 'NO_LOGIN_YET' | 'RELIEF_24H' | 'NONE';
  /** Empty string = no reason to show; hide the line rather than print blank. */
  reason_th: string;

  // nnf-mdm 531: LOST_MODE_RELEASE (how a Lost Mode lock ends) · NO_DUNNING_IMAGE
  // (the branch has no dunning picture, so none is sent; next_date null).
  next_code: 'WILL_ESCALATE' | 'RELEASE_ON_PAYMENT' | 'HOLD_UNTIL' | 'RELEASE_ON_LOGIN' | 'RELIEF_ENDS'
    | 'LOST_MODE_RELEASE' | 'NO_DUNNING_IMAGE' | 'NONE';
  /** End of a running 24-hour relief (nnf-mdm mig 385); null = none. */
  relief_until?: string | null;
  next_date: string | null;
  next_th: string;

  confidence_code: 'CONFIRMED' | 'COMMANDED' | 'UNKNOWN';
  as_of_at: string | null;
  as_of_th: string;

  /** WAIT_DEVICE (mig 355): the device hasn't checked in since the last
   *  command, which is queued and lands when it comes online — informational,
   *  never a prompt to resend (resending a silent device stacks commands).
   *  HELP_CUSTOMER_LOGIN (nnf-mdm mig 370): a new device holds a "setup not
   *  finished" wallpaper until anyone on the contract logs in to the NNF app;
   *  the system then releases it itself — there is nothing to press. */
  action_code: 'CALL_CUSTOMER' | 'RESEND' | 'WAIT_DEVICE' | 'HELP_CUSTOMER_LOGIN' | 'NONE';
  action_th: string;

  /** mig 355: the apps the customer can still open while apps are limited.
   *  All three are null when `customer_sees_level` ≤ 1 (no app limit). */
  apps_allowed_count: number | null;
  /** Display names, sorted; an unknown app comes as its bundle id. */
  apps_allowed: string[] | null;
  apps_allowed_th: string | null;

  /** Debug only — when the report row was last written. */
  status_updated_at: string | null;
}

export function fetchMdmStory(assetId: number): Promise<AssetMdmStory | null> {
  return apiClient
    .get<AssetMdmStory[]>(`/v_asset_mdm_story?asset_id=eq.${assetId}`)
    .then((r) => r[0] ?? null);
}

/** Every device in one branch — for the asset list's badge + line (§5). */
export function fetchBranchMdmStories(branchId: number): Promise<AssetMdmStory[]> {
  return apiClient.get<AssetMdmStory[]>(`/v_asset_mdm_story?branch_id=eq.${branchId}`);
}

// ── Queue / history: v_asset_mdm_recent_intents (§4) ────────────────────────

export type MdmIntentDisplayStatus = 'DONE' | 'IN_PROGRESS' | 'FAILED' | 'CANCELED';
export type MdmIntentSourceLayer = 'STAFF' | 'AUTO' | 'ENGINEER';

// mig 480 (IMPLEMENT 2026-11-17 recent_intents_result_code_479): the screen reads
// only these columns. intent_type / intent_source / source_layer / state /
// outcome_code / attempt_no / max_attempts / dry_run are engineering fields the
// view will drop — never print an `MDM.` code to staff.
export type MdmIntentResultCode =
  | 'OK' | 'DEVICE_OFFLINE' | 'DEVICE_REFUSED' | 'CANCELED_BY_STATE' | 'IN_PROGRESS' | 'OTHER';

export interface MdmRecentIntent {
  intent_id: number;
  display_status: MdmIntentDisplayStatus;
  result_code: MdmIntentResultCode | null;
  created_by_name: string | null;
  created_by: number | null;
  created_at: string;
  acked_at: string | null;
  // mig 389: what the command does to the phone, so a wallpaper change reads
  // as a restriction, a release or the wait-for-login screen. Print the _th.
  command_kind?: MdmCommandKind | null;
  command_kind_th?: string | null;
}

// mdm.ref_command_kind (mig 389). ROUTINE never drives the status line.
export type MdmCommandKind =
  | 'RESTRICT' | 'RELEASE' | 'ERASE' | 'LOST_MODE' | 'APP_REMOVAL_WINDOW'
  | 'ONBOARD_WAIT_LOGIN' | 'REMOVE_APP' | 'INSTALL_APP' | 'LOCATION'
  | 'NNF_APP_CARE' | 'DEVICE_SETUP' | 'ROUTINE';

export function fetchRecentIntents(assetId: number, limit = 5, offset = 0): Promise<MdmRecentIntent[]> {
  return apiClient.get<MdmRecentIntent[]>(
    `/v_asset_mdm_recent_intents?asset_id=eq.${assetId}&order=created_at.desc&limit=${limit}&offset=${offset}`,
  );
}

/** True while any listed intent is still in flight — drives poll-on/off. */
export function hasInFlightIntent(intents: MdmRecentIntent[]): boolean {
  return intents.some((i) => i.display_status === 'IN_PROGRESS');
}

// ── Standard async-command return (§11 "คำสั่งที่ส่งไปเครื่อง") ───────────────

export interface MdmIntentAck {
  intent_id: number;
  intent_type: string;
  state: string; // "READY_TO_SEND" on the happy path
  asset_id: number;
  dry_run?: boolean;
}

// ── Sub-tab 3: dunning (the ⭐) ──────────────────────────────────────────────

export interface EnforceDunningResult {
  action: 'enforce';
  asset_id: number;
  serial: string;
  wallpaper_intent_id: number;
  lock_intent_id: number;
  lock_template?: string | null;
}

export interface ReleaseDunningResult {
  action: 'release';
  asset_id: number;
  serial: string;
  unlock_intent_id: number;
  neutral_wallpaper_intent_id: number | null;
  neutral_skipped: boolean;
  neutral_skip_reason: string | null; // 'no_wallpaper_permission' | 'no_neutral_configured' | null
}

// No p_actor_id (§11.2 — enforce/release resolve actor from session).
// No preview/dry-run (§11.5 — UI confirm dialog stands in). p_where: 1 lock /
// 2 home / 3 both; omit = follow the image's own default.
export function enforceDunning(params: {
  p_asset_id: number;
  p_wallpaper_asset_id?: number | null;
  p_where?: number | null;
  p_contract_id?: number | null;
}): Promise<EnforceDunningResult> {
  return apiClient.rpc<EnforceDunningResult>('fn_mdm_enforce_dunning', params);
}

export function releaseDunning(params: {
  p_asset_id: number;
  p_contract_id?: number | null;
}): Promise<ReleaseDunningResult> {
  return apiClient.rpc<ReleaseDunningResult>('fn_mdm_release_dunning', params);
}

// ── Sub-tab 1 step 7: apply baseline lock (UI_SUMMARY 134 §2.3) ─────────────
// fn_mdm_apply_template with template_key 'ENFORCEMENT_LIGHT' (the baseline lock).
// preview:true → dialog restriction list, sends nothing to the device.
// preview:false → queues the real APPLY intent (⛔ MUST pass false, default is
// true → silent no-op). Needs p_actor_id (the acting user's id).
export const ENFORCEMENT_LIGHT = 'ENFORCEMENT_LIGHT';

export interface ApplyTemplateRestriction {
  key: string;      // e.g. allowAccountModification
  allowed: boolean; // always false for the lock restrictions
}
export interface ApplyTemplateResult {
  count: number;
  serial: string;
  preview: boolean;
  display_name: string;
  template_key: string;
  removal_disallowed: boolean;
  restrictions: ApplyTemplateRestriction[];
  allow_listed_bundle_ids?: string[];
  // present on the real apply (preview:false)
  intent_id?: number;
  payload_identifier?: string;
}
// ⚠️ p_preview defaults to TRUE server-side. ALWAYS pass it explicitly.
export function applyLightLock(
  assetId: number,
  actorId: number,
  preview: boolean,
): Promise<ApplyTemplateResult> {
  return apiClient.rpc<ApplyTemplateResult>('fn_mdm_apply_template', {
    p_device_id: assetId,
    p_actor_id: actorId,
    p_template_key: ENFORCEMENT_LIGHT,
    p_preview: preview,
  });
}

// ── Activation Lock reveal (migs 1038+1039; IMPLEMENT 2026-08-07) ────────────
// Shows the bypass codes that unlock a device stuck on Activation Lock (e.g. a
// customer erased it). Company level only (MDM.ACTIVATION_LOCK_REVEAL: company
// admin, and company inventory since mig 1532) — the owner made the
// company-level bottleneck deliberate anti-fraud control, since these codes can
// unlock a repossessed device for resale. Hide the button without the
// permission; the RPC would reject anyway, and a dead button invites a support call.
//
// Every reveal is written to mdm.device_escrow_access_log server-side. The UI
// does nothing extra for auditing, but p_reason should be filled in — it lands
// in that log.

export type MdmEscrowType = 'ACTIVATION_LOCK_SERVER' | 'ACTIVATION_LOCK_BYPASS' | string;

export interface MdmActivationLockKey {
  escrow_id: number;
  /** ⚠️ Both types are 27-char codes that look identical but unlock DIFFERENT
   *  locks. NEVER render a code without its type label — staff will try the
   *  wrong one and conclude "the code doesn't work" on a recoverable device.
   *  SERVER = our org's lock (the common case, never expires).
   *  BYPASS = the customer's own Apple ID lock (expires at window_ends_at). */
  escrow_type: MdmEscrowType;
  code: string;
  applied_at: string | null;
  never_expires: boolean;
  window_ends_at: string | null;
}

export interface MdmActivationLockReveal {
  asset_id: number;
  asset_code: string;
  serial_number: string | null;
  model: string | null;
  key_count: number;
  revealed_at: string;
  /** Already ordered by the DB with the org key first. Do not re-sort or filter:
   *  the RPC only returns keys that are still usable (status ACTIVE). */
  keys: MdmActivationLockKey[];
}

export function revealActivationLock(
  assetId: number,
  reason: string,
): Promise<MdmActivationLockReveal> {
  return apiClient.rpc<MdmActivationLockReveal>('fn_mdm_activation_lock_reveal', {
    p_asset_id: assetId,
    p_reason: reason.trim() || null,
  });
}

// ── MDM Devices search screen (fn_mdm_device_search, mig 1052 + 1058) ────────
// Search-only: the screen loads nothing until 3+ characters are typed or scanned.
// Replaced the old full-list read of v_mdm_device_list, which ordered by the
// COMPUTED in_mdm column and so evaluated every device in the holding to return
// one page (491ms / EXPLAIN loops=1399, vs ~90ms here).
// Doc: UI_FEEDBACK/2026-08-10_IMPLEMENT_mdm_device_search.md.
//
// The row shape is the view's, unchanged — mig 1058 added last_seen_at + sim_info
// so the RPC returns exactly what the view does. v_mdm_device_list still exists
// and tab-1 / nnf-ops still read it; this screen must not.
//
// enforcement_badge here is COARSER than tab-1 (ENFORCED lumps MEDIUM/HARD/…).
// The two action RPCs (fn_mdm_prepare_asset / fn_mdm_apply_template) self-enforce
// permission, so there are no may_* columns to check.

export type MdmDeviceListBadge = 'NOT_IN_MDM' | 'APPLYING' | 'NONE' | 'LIGHT' | 'ENFORCED';

export interface MdmDeviceListRow {
  asset_id: number;
  asset_code_display: string;
  asset_code: string;
  serial_number: string | null;
  imei: string | null;
  product_name: string;
  color_name: string | null;
  color_hex: string | null;
  contract_id: number | null;
  contract_code: string | null;
  contract_state: string | null;
  customer_id: number | null;
  customer_name: string | null;
  in_mdm: boolean;
  in_mdm_since: string | null;
  prepare_status: MdmPrepareStatus;
  prepare_detail: string | null;
  prepare_requested_at: string | null;
  enforcement_level: string | null; // ⚠️ raw device value — do NOT decide lock state from this
  nnf_app_installed: boolean | null; // null = never checked (≠ false)
  enforcement_badge: MdmDeviceListBadge;
  holding_id: number;
  company_id: number;
  branch_id: number;
  branch_name: string;
  has_contract: boolean;
  search_key: string; // lowercased; toLowerCase() the term before matching
  // mig 1004. Both null = device is not in MDM (this view covers every asset,
  // ~1400 rows, but only ~78 are enrolled) — render "—", never an error.
  last_seen_at: string | null;
  /** Carrier + number as the DEVICE reported it — NOT the customer's registered
   *  tel. Already assembled by the DB (multi-SIM joined with `·`, a removed SIM
   *  tagged "(ถอดแล้ว)") — never join or compose it ourselves. */
  sim_info: string | null;
}

/** Hard floor enforced by the RPC itself, not just here — see MDM_SEARCH_MIN_CHARS. */
export interface MdmDeviceSearchResult {
  devices: MdmDeviceListRow[];
  count: number;
  /** True when the keyword was shorter than 3 chars. NOT an error, and NOT
   *  "no results" — the two must read differently on screen. */
  needs_keyword: boolean;
  min_keyword_length?: number;
  limit?: number;
  /** More matched than `limit` — tell the user to narrow, don't paginate. */
  truncated?: boolean;
}

/**
 * Search devices by contract code / asset code / customer name / serial / IMEI
 * (full or last 5). Barcode scans go straight in — no "search by" picker.
 *
 * Returns empty with `needs_keyword: true` below 3 characters no matter what the
 * caller sends; the floor lives in the DB so a future screen can't reintroduce
 * the full-fleet load. Callers should still avoid firing early (UX, not safety).
 */
export function searchMdmDevices(keyword: string, limit = 20): Promise<MdmDeviceSearchResult> {
  return apiClient.rpc<MdmDeviceSearchResult>('fn_mdm_device_search', {
    p_keyword: keyword,
    p_limit: limit,
  });
}

// enroll button — no p_actor_id, no preview; RPC dedupes + self-enforces.
//
// ⚠️ p_source_id is the ABM account the branch scanned this device with, and it
// decides which ABM org the DEP profile is pushed to. Omitting it makes the DB
// GUESS the org (holding default / Apple mirror) and log MDM.PREPARE.NO_ACCOUNT;
// a wrong guess means Apple answers NOT_ACCESSIBLE and the device never enrolls.
// Since there are two live orgs (RICH, TRW) the guess is wrong for a whole
// branch at a time — so always pass it. `p_abm_tenant_id` is retired (mig 298).
export function prepareAsset(assetId: number, sourceId: number): Promise<PrepareAssetResult> {
  return apiClient.rpc<PrepareAssetResult>('fn_mdm_prepare_asset', {
    p_asset_id: assetId,
    p_source_id: sourceId,
  });
}
export interface PrepareAssetResult {
  request_id: number;
  serial: string;
  status: string;
  deduped?: boolean;
}

// ── Sub-tab 2: pull-from-device (async; needs p_actor_id per §11.2) ──────────

export function queryProfiles(assetId: number, actorId: number): Promise<MdmIntentAck> {
  return apiClient.rpc<MdmIntentAck>('fn_mdm_query_profiles', { p_asset_id: assetId, p_actor_id: actorId });
}
export function queryApps(assetId: number, actorId: number): Promise<MdmIntentAck> {
  return apiClient.rpc<MdmIntentAck>('fn_mdm_query_apps', { p_asset_id: assetId, p_actor_id: actorId });
}

// ── §3.4 device-reported profiles & apps (accordion render target) ───────────
// These are what the "pull profiles/apps" commands populate. The pull is async
// (§0.3) — after firing, observed_at only moves once the device answers, so the
// UI polls these until observed_at advances. Profiles key on device_id (= asset
// id in these MDM tables; the §4 pause doc confirmed device_id IS inv.assets.id).

export interface MdmDeviceProfile {
  id: number;
  device_id: number;
  payload_display_name: string | null;
  payload_organization: string | null;
  payload_identifier: string | null;
  is_managed: boolean | null;
  is_encrypted: boolean | null;
  removal_disallowed: boolean | null;
  observed_at: string | null;
}
export function fetchDeviceProfiles(assetId: number): Promise<MdmDeviceProfile[]> {
  return apiClient.get<MdmDeviceProfile[]>(
    `/v_mdm_device_profiles_current?device_id=eq.${assetId}&order=payload_display_name.asc`,
  );
}

export interface MdmDeviceApp {
  asset_id: number;
  bundle_id: string;
  app_name: string | null;
  version: string | null;
  short_version: string | null;
  is_managed: boolean | null;
  is_user_app: boolean | null; // false = OS pseudo-app (poster/proxy) — filtered out (mig 905)
  /** true = the DB forbids removing this one (the NNF app today). Show a lock
   *  instead of a remove button. The rule is the DB's — never test the bundle id
   *  here, or a future protected app silently gets a working delete button. */
  is_protected: boolean | null;
  last_observed_at: string | null;
}
// Filter to real, launchable apps (is_user_app) — drops the OS poster/proxy
// pseudo-apps a person never opens (BE 2026-07-28). App Store stays (it's a real
// app; it just has no fetchable icon → monogram).
export function fetchDeviceApps(assetId: number): Promise<MdmDeviceApp[]> {
  return apiClient.get<MdmDeviceApp[]>(
    `/v_mdm_device_apps_current?asset_id=eq.${assetId}&is_user_app=is.true&order=app_name.asc`,
  );
}

// §3.4 — IMEI & SIM. ONE ROW PER SIM SLOT, not per device: dual-SIM iPhones
// report a PHYSICAL slot + an ESIM slot, each with its OWN IMEI (both correct).
// phone_number/carrier_network are null when no active SIM — a real answer, show
// "no active SIM", never blank. Pulled by fn_mdm_query_device_info (same command
// that refreshes device info).
//
// Two DIFFERENT timestamps — never swap them (BE 2026-07-29):
//   observed_at       = when THIS sim/number set was first seen. Stays put until
//                       the customer actually changes SIM. "using this SIM since…"
//   last_confirmed_at = when the device last re-confirmed this data. Advances every
//                       day the device reports, even when nothing changed. This is
//                       the freshness signal — the "data as of …" line uses it, and
//                       the pull-poll watches it (it moves on every device report).
// SIM removal keeps the last number/iccid/carrier (mig 926) and flags it instead:
//   sim_removed=true → the shown number is the LAST one before removal. NEVER hide
//   it — it's the contact number the collections team calls. sim_removed_at = when.
export type SimKind = 'PHYSICAL' | 'ESIM';
export interface MdmAssetCellular {
  asset_id: number;
  slot: string;
  sim_kind: SimKind;
  imei: string;          // no spaces — for copy/search
  imei_display: string;  // device-formatted (spaced) — for reading
  phone_number: string | null;
  carrier_network: string | null;
  iccid: string | null;
  eid: string | null;
  is_data_preferred: boolean | null;
  is_voice_preferred: boolean | null;
  observed_at: string | null;         // this SIM set first seen (stable)
  last_confirmed_at: string | null;   // device last re-confirmed this data (fresh)
  sim_removed: boolean | null;        // SIM physically removed; number kept as last-known
  sim_removed_at: string | null;      // when removal was first observed
}
export function fetchAssetCellular(assetId: number): Promise<MdmAssetCellular[]> {
  return apiClient.get<MdmAssetCellular[]>(
    `/v_asset_cellular?asset_id=eq.${assetId}&order=sim_kind`,
  );
}
export function queryDeviceInfo(assetId: number, actorId: number): Promise<MdmIntentAck> {
  return apiClient.rpc<MdmIntentAck>('fn_mdm_query_device_info', { p_asset_id: assetId, p_actor_id: actorId });
}

// ── Branch wallpaper config (read only, for the dunning confirm preview) ─────
// Full CRUD lands in phase 2 (settings screen). Sub-tab 3 only needs to SHOW
// the default image that enforce will send.

export interface BranchWallpaper {
  id: number;
  label: string;
  is_default: boolean;
  where_default: number | null;
  thumb_b64: string | null;
  image_bytes: number | null;
}

// v_branch_mdm_wallpaper_config is retired (WO 528 §5): the page reads
// v_mdm_wallpaper_slots / _library, the device cards v_branch_mdm_wallpaper_usable.

// Branch wallpaper CRUD (§10). Base64 must be RAW (no data: prefix). p_where:
// 1 lock / 2 home / 3 both. First image auto-becomes default; ≤3 per branch.
export function createBranchWallpaper(p: {
  p_branch_id: number; p_label: string; p_image_b64: string; p_thumb_b64?: string | null; p_where?: number | null;
  /** Always send it — the DB records DUNNING when it is missing (WO 528 §3.4). */
  p_purpose: string;
}): Promise<{ wallpaper_asset_id: number; branch_id: number; is_default: boolean }> {
  return apiClient.rpc('fn_branch_mdm_wallpaper_create', p);
}
export function replaceBranchWallpaperImage(p: {
  p_wallpaper_asset_id: number; p_image_b64: string; p_thumb_b64?: string | null;
}): Promise<{ wallpaper_asset_id: number; replaced: boolean }> {
  return apiClient.rpc('fn_branch_mdm_wallpaper_replace_image', p);
}
export function setBranchWallpaperDefault(wallpaperAssetId: number): Promise<{ wallpaper_asset_id: number; is_default: boolean }> {
  return apiClient.rpc('fn_branch_mdm_wallpaper_set_default', { p_wallpaper_asset_id: wallpaperAssetId });
}
export function retireBranchWallpaper(wallpaperAssetId: number, reason?: string): Promise<{ wallpaper_asset_id: number; retired: boolean; promoted_default_id: number | null }> {
  return apiClient.rpc('fn_branch_mdm_wallpaper_retire', { p_wallpaper_asset_id: wallpaperAssetId, p_reason: reason ?? null });
}

// ── On-device pictures (nnf-mdm 528/529, IMPLEMENT 2026-12-01 wallpaper_fund_promise_config_528)
// The page is drawn from v_mdm_wallpaper_slots: one row per owner × picture type,
// rows exist even with no picture. owner_level decides who owns a picture and
// which RPC adds one: BRANCH (operating companies, per branch) · COMPANY (a fund,
// one set for every shop) · HOLDING (the system's pictures, SYSTEM_DEV, replace only).
// Never decide operating vs fund, or the buttons, from the role or company here.

export type WallpaperOwnerLevel = 'BRANCH' | 'COMPANY' | 'HOLDING';

export interface MdmWallpaperSlot {
  owner_level: WallpaperOwnerLevel;
  holding_id: number | null;
  company_id: number | null;
  company_name: string | null;
  branch_id: number | null;
  branch_name: string | null;
  category: string;
  category_sort: number;
  purpose: string;
  purpose_sort: number;
  max_images: number;
  used_images: number;
  default_image_id: number | null;
  can_manage: boolean;
  /** May add now (rights and room left). Always false for HOLDING. */
  can_add: boolean;
  can_send_manually: boolean;
  /** false = pictures can be uploaded ahead, but the system doesn't pick this type yet. */
  engine_live: boolean;
}

export interface MdmWallpaperLibraryRow {
  id: number;
  owner_level: WallpaperOwnerLevel;
  holding_id: number | null;
  company_id: number | null;
  branch_id: number | null;
  category: string;
  purpose: string;
  label: string;
  is_default: boolean;
  where_default: number | null;
  thumb_b64: string | null;
  can_manage: boolean;
  image_bytes: number | null;
  created_at: string | null;
  updated_at: string | null;
}

export function fetchWallpaperSlots(): Promise<MdmWallpaperSlot[]> {
  return apiClient.get<MdmWallpaperSlot[]>(
    '/v_mdm_wallpaper_slots?order=owner_level,company_name,branch_name,category_sort,purpose_sort',
  );
}

/** One owner's pictures of one type. Filters exactly as WO 528 §3.3 per owner_level. */
export function fetchWallpaperLibrary(slot: Pick<MdmWallpaperSlot, 'owner_level' | 'company_id' | 'branch_id' | 'purpose'>): Promise<MdmWallpaperLibraryRow[]> {
  const owner = slot.owner_level === 'BRANCH' ? `&branch_id=eq.${slot.branch_id}`
    : slot.owner_level === 'COMPANY' ? `&company_id=eq.${slot.company_id}`
    : '';
  return apiClient.get<MdmWallpaperLibraryRow[]>(
    `/v_mdm_wallpaper_library?owner_level=eq.${slot.owner_level}${owner}&purpose=eq.${encodeURIComponent(slot.purpose)}&order=is_default.desc,id.desc`,
  );
}

/** Dunning pictures a device's branch may use — its branch's own, or its fund's
 *  set (owner_level COMPANY). branch_id here is the branch ASKED about, not the owner. */
export function fetchUsableDunningWallpapers(branchId: number): Promise<(BranchWallpaper & { owner_level: WallpaperOwnerLevel })[]> {
  return apiClient.get(`/v_branch_mdm_wallpaper_usable?branch_id=eq.${branchId}&purpose=eq.DUNNING&order=is_default.desc,label`);
}

/** A fund's picture (one set for every shop). */
export function createCompanyWallpaper(p: {
  p_company_id: number; p_label: string; p_image_b64: string; p_thumb_b64?: string | null; p_where?: number | null; p_purpose: string;
}): Promise<{ wallpaper_asset_id: number; company_id: number; is_default: boolean }> {
  return apiClient.rpc('fn_company_mdm_wallpaper_create', p);
}

export interface CompanyPromiseWallpaper {
  company_id: number;
  company_code: string | null;
  company_name: string | null;
  image_owner_level: 'BRANCH' | 'COMPANY';
  enabled: boolean;
  can_change: boolean;
  engine_live: boolean;
  updated_at: string | null;
  updated_by: { user_id: number; username: string | null } | null;
  shops: { branch_id: number; branch_name: string; has_image: boolean }[];
  history: { enabled: boolean; changed_at: string; changed_by: { user_id: number; username: string | null } | null }[];
}

export function getCompanyPromiseWallpaper(companyId: number): Promise<CompanyPromiseWallpaper> {
  return apiClient.rpc('fn_company_promise_wallpaper_get', { p_company_id: companyId });
}
export function setCompanyPromiseWallpaper(companyId: number, enabled: boolean): Promise<{ company_id: number; enabled: boolean; changed: boolean; engine_live: boolean }> {
  return apiClient.rpc('fn_company_promise_wallpaper_set', { p_company_id: companyId, p_enabled: enabled });
}

// ── Sub-tab 4: wallpaper (single push, no lock; §6) ─────────────────────────
// No preview (§11.5). No p_actor_id (§11.2). Omit p_wallpaper_asset_id = branch
// default. Returns the standard async ack.
export function setWallpaperFromLibrary(params: {
  p_asset_id: number;
  p_wallpaper_asset_id?: number | null;
  p_where?: number | null;
}): Promise<MdmIntentAck> {
  return apiClient.rpc<MdmIntentAck>('fn_mdm_set_wallpaper_from_library', params);
}

// ── Sub-tab 5: app control (§7) ─────────────────────────────────────────────
export interface MdmWhitelistPreset {
  preset_key: string;
  display_name: string;
  bundle_ids: string[];
  sort_order: number;
}
export function fetchWhitelistPresets(): Promise<MdmWhitelistPreset[]> {
  return apiClient.get<MdmWhitelistPreset[]>('/v_mdm_whitelist_preset?order=sort_order');
}

export interface ApplyPresetResult {
  preview: boolean;
  asset_id: number;
  serial: string;
  preset_key: string;
  preset_id: number;
  preset_scope: string;
  app_count: number;
  bundle_ids: string[];
  payload_identifier: string;
  intent_id?: number; // absent on preview
}
// ⚠️ p_preview defaults to TRUE server-side (§7). ALWAYS pass it explicitly;
// forgetting false = no real command sent, silently (§3.2).
export function applyAppWhitelist(assetId: number, presetKey: string, preview: boolean): Promise<ApplyPresetResult> {
  return apiClient.rpc<ApplyPresetResult>('fn_mdm_apply_app_whitelist_by_preset', {
    p_asset_id: assetId,
    p_preset_key: presetKey,
    p_preview: preview,
  });
}

// §7.0 — remove the app-restriction profile (the missing counterpart to apply).
// Same permission as apply (MDM.APP_CONTROL) by design. Gate the button on
// app_whitelist_active from the status row; warn when will_be_a_no_op (removing
// a profile the device doesn't have → Apple errors 12075, reads as "failed").
export interface RemoveWhitelistResult {
  preview: boolean;
  asset_id: number;
  observed_at: string | null;
  will_be_a_no_op: boolean;
  whitelist_active: boolean | null;
  payload_identifier: string;
  intent_id?: number; // absent on preview
}
export function removeAppWhitelist(assetId: number, preview: boolean): Promise<RemoveWhitelistResult> {
  return apiClient.rpc<RemoveWhitelistResult>('fn_mdm_remove_app_whitelist', {
    p_asset_id: assetId,
    p_preview: preview,
  });
}

// ── Remove ONE app from the device (IMPLEMENT 2026-08-13 remove_app_staff_ritual)
//
// Two beats, same RPC: preview mints the challenge, commit consumes it. The
// challenge is bound to serial + actor + BUNDLE ID — app A's code cannot confirm
// app B. Permission is MDM.APP_REMOVE (company_admin / branch_manager);
// MDM.APP_CONTROL, which branch_staff holds, does NOT cover this.
//
// Removing an app takes its on-device data with it, unrecoverably — hence the
// same ritual as erase. Rows with is_protected (the NNF app) have no button at
// all; the DB owns that rule, so never hardcode the bundle id here.

export interface MdmRemoveAppPreview {
  preview: true;
  serial: string;
  identifier: string;
  app_name: string | null;
  /** false → the customer installed it themselves. Worth saying out loud. */
  is_managed: boolean;
  /** false → our app list may be stale; the app might already be gone. */
  observed_on_device: boolean;
  last_observed_at: string | null;
  challenge?: MdmChallenge;
}

export interface MdmRemoveAppResult {
  preview: false;
  serial: string;
  identifier: string;
  intent_id?: number | null;
  state?: string;
}

export function removeDeviceAppPreview(
  serial: string,
  actorId: number,
  identifier: string,
): Promise<MdmRemoveAppPreview> {
  return apiClient.rpc<MdmRemoveAppPreview>('fn_mdm_remove_app_admin', {
    p_serial: serial,
    p_actor_id: actorId,
    p_identifier: identifier,
    p_preview: true,
  });
}

export function removeDeviceAppCommit(
  serial: string,
  actorId: number,
  identifier: string,
  challengeId: number,
  confirmCode: string,
): Promise<MdmRemoveAppResult> {
  return apiClient.rpc<MdmRemoveAppResult>('fn_mdm_remove_app_admin', {
    p_serial: serial,
    p_actor_id: actorId,
    p_identifier: identifier,
    p_preview: false,
    p_challenge_id: challengeId,
    p_confirm_code: confirmCode,
  });
}

// ── Let the customer remove apps themselves, for a while (IMPLEMENT 2026-08-13
//    mdm_app_removal_gate)
//
// The enforcement profile sets allowAppRemoval=false, and Apple has no per-app
// version of that key — so the customer can't remove even their own LINE or
// photos. This opens the door for 15/30/60 minutes, then the system closes it
// and re-locks at whatever level is correct by then.
//
// Same OTP + 5s countdown as removing an app. CLOSING early needs neither — going
// back to locked is always the safe direction.
//
// Status comes from fn_mdm_app_gate_status (mig 243). Read permission is
// MDM.APP_CONTROL, deliberately wider than the MDM.APP_REMOVE needed to open or
// close: an open door is live state that everyone looking at the device has to
// see, even the staff who can't operate it.

export interface MdmAppGateOpenPreview {
  preview: true;
  serial: string;
  preset_now: string;
  gate_template: string;
  minutes: number;
  /** What's on the device right now — the customer could remove any of these. */
  apps_now: string[];
  challenge?: MdmChallenge;
}

export interface MdmAppGateOpenResult {
  preview: false;
  serial: string;
  gate_id: number;
  /** When the door shuts on its own. Drives the countdown. */
  expires_at: string;
}

export interface MdmAppGateCloseResult {
  serial: string;
  gate_id?: number | null;
  closed_at?: string | null;
}

export function appGateOpenPreview(
  serial: string,
  actorId: number,
  minutes: number,
): Promise<MdmAppGateOpenPreview> {
  return apiClient.rpc<MdmAppGateOpenPreview>('fn_mdm_app_gate_open', {
    p_serial: serial,
    p_actor_id: actorId,
    p_minutes: minutes,
    p_preview: true,
  });
}

export function appGateOpenCommit(
  serial: string,
  actorId: number,
  minutes: number,
  challengeId: number,
  confirmCode: string,
): Promise<MdmAppGateOpenResult> {
  return apiClient.rpc<MdmAppGateOpenResult>('fn_mdm_app_gate_open', {
    p_serial: serial,
    p_actor_id: actorId,
    p_minutes: minutes,
    p_preview: false,
    p_challenge_id: challengeId,
    p_confirm_code: confirmCode,
  });
}

export function appGateClose(serial: string, actorId: number): Promise<MdmAppGateCloseResult> {
  return apiClient.rpc<MdmAppGateCloseResult>('fn_mdm_app_gate_close', {
    p_serial: serial,
    p_actor_id: actorId,
  });
}

/** Why the door can't be opened right now. Same codes the open RPC would
 *  return, handed over in advance so the panel can disable the button and say
 *  why instead of making the operator press it to find out. */
export type MdmAppGateBlockCode =
  | 'MDM.STATE.GATE_ALREADY_OPEN'
  | 'MDM.STATE.GATE_DEVICE_NOT_WITH_CUSTOMER'
  | 'MDM.STATE.GATE_RUNG_NOT_ALLOWED'
  | string;

export interface MdmAppGateStatus {
  serial: string;
  /** Same definition the reconciler uses, so screen and system never disagree. */
  open: boolean;
  gate_id: number | null;
  expires_at: string | null;
  /** Seconds left as of the response. Run the clock off expires_at, not this. */
  seconds_remaining: number | null;
  opened_at: string | null;
  opened_by: number | null;
  opened_by_username: string | null;
  /** Swapping the profile is async: EXECUTED means the device is actually
   *  permissive. Anything else = open in our records, command still travelling
   *  (device asleep, offline). */
  open_apply_state: string | null;
  can_open: boolean;
  block_code: MdmAppGateBlockCode | null;
  preset_now: string | null;
  last_opened_at: string | null;
  last_closed_at: string | null;
  last_close_reason: 'TTL_EXPIRED' | 'STAFF_CLOSED' | null;
  /** What the customer actually removed while the door was open, last time. */
  last_removed_bundles: string[];
  last_nnf_app_action: string | null;
}

export function fetchAppGateStatus(serial: string): Promise<MdmAppGateStatus> {
  return apiClient.rpc<MdmAppGateStatus>('fn_mdm_app_gate_status', { p_serial: serial });
}

// ── 24-hour relief ("ผ่อนปรน 24 ชั่วโมง") ────────────────────────────────────
// IMPLEMENT 2026-10-26 mdm_relief_24h (nnf mig 1527 · nnf-mdm 383-386). Steps a
// device at `hard` down to `medium` for 24 hours so the customer can use their
// bank app to pay. Who may press is `can_grant` — never checked by role here.

export interface MdmReliefHistoryRow {
  starts_at: string;
  ends_at: string;
  granted_by: number | null;
  granted_role: string | null;
  reason: string | null;
}

export interface MdmReliefStatus {
  /** false = not at hard — no button. */
  on_hard: boolean;
  /** Show the button. */
  can_grant: boolean;
  /** The button's name, ready to show. */
  label_th: string | null;
  active: boolean;
  active_until: string | null;
  /** The top-of-tab line while active; null = no bar. */
  banner_th: string | null;
  /** While active, the lock button is off (pressing it would be undone within a minute). */
  lock_buttons_disabled: boolean;
  lock_buttons_disabled_th: string | null;
  /** Device hasn't checked in for over 24 hours — say so before pressing. */
  device_silent: boolean;
  last_checkin_at: string | null;
  warning_th: string | null;
  // `overdue_days` is deprecated (nnf-mdm 469) and no longer read: it is the
  // restriction ladder's count, 0 during a promise or GRACE, so it disagreed with
  // the dunning queue. BE drops it once the DONE says the screen stopped reading it.
  /** Days the contract is really overdue — the same number as the dunning queue. null = no contract. */
  contract_overdue_days: number | null;
  /** Days the device-restriction ladder counts (on_hard / can_grant follow it). null = not in dunning. */
  ladder_days: number | null;
  /** Why ladder_days differs from contract_overdue_days; null = they are equal.
   *  GRACE · PROMISE · APPOINTMENT · HOLIDAY · NOT_CARE */
  ladder_reason: string | null;
  /** That reason as a ready Thai sentence; null when ladder_reason is null. */
  ladder_reason_th: string | null;
  hard_from_days: number | null;
  /** Last ten, only for those who may press. */
  history: MdmReliefHistoryRow[];
}

export interface MdmReliefGrantResult {
  message_th: string;
  warning_th: string | null;
  active_until: string;
  device_silent: boolean;
  last_checkin_at: string | null;
  relief_id: number;
  contract_id: number | null;
}

export function fetchReliefStatus(serial: string): Promise<MdmReliefStatus> {
  return apiClient.rpc<MdmReliefStatus>('fn_mdm_relief_24h_status', { p_serial: serial });
}

/** The DB takes the presser from the JWT; `p_actor_id` is sent as the doc shows. */
export function grantRelief(serial: string, actorId: number, reason: string): Promise<MdmReliefGrantResult> {
  return apiClient.rpc<MdmReliefGrantResult>('fn_mdm_relief_24h', {
    p_serial: serial, p_actor_id: actorId, p_reason: reason,
  });
}

// ── Per-device permanent allowances ("อนุญาตให้ลบแอปเอง (ถาวร)") ─────────────
// IMPLEMENT 2026-10-06 app_removal_min_paid_installments §0.2/§7-§9 ·
// DELIVERY 2026-10-07 device_allowance_rpcs (nnf-mdm mig 348).
// Read = MDM.APP_CONTROL (same as the gate status); set = per-allowance, told
// to us by `can_set` — never hard-code which codes staff may set.

export type MdmAllowanceStateCode =
  | 'NOT_GRANTED' | 'ON_BY_RULE' | 'WAITING_DEVICE' | 'ON_DEVICE' | 'ESCALATED' | 'NO_ORG_LOCK'
  | string;

export interface MdmDeviceAllowance {
  allowance_code: string;
  /** Name from the DB — show it, don't rewrite it. */
  label_th: string;
  /** Engineering description (mig numbers, profile names). Not for the screen. */
  description_th: string | null;
  /** A person set this (a row exists) — distinct from the company rule granting it. */
  granted: boolean;
  state_code: MdmAllowanceStateCode;
  rule_says_yes: boolean;
  /** 100 = rule off. null on allowances no rule covers (FINDMY_APP, seen live). */
  rule_threshold: number | null;
  reason: string | null;
  set_at: string | null;
  set_by: number | null;
  set_by_username: string | null;
  requires_org_lock: boolean;
  org_lock_applied: boolean;
  preset_now: string | null;
  can_set: boolean;
}

export interface MdmDeviceAllowanceLogEntry {
  allowance_code: string;
  action: 'GRANT' | 'REVOKE' | string;
  reason: string | null;
  actor_id: number | null;
  actor_username: string | null;
  created_at: string;
}

export interface MdmDeviceAllowanceStatus {
  serial: string;
  allowances: MdmDeviceAllowance[];
  log: MdmDeviceAllowanceLogEntry[];
}

export function fetchDeviceAllowanceStatus(serial: string): Promise<MdmDeviceAllowanceStatus> {
  return apiClient.rpc<MdmDeviceAllowanceStatus>('fn_mdm_device_allowance_status', { p_serial: serial });
}

export function setDeviceAllowance(p: {
  serial: string;
  actorId: number;
  code: string;
  allowed: boolean;
  reason: string;
}): Promise<unknown> {
  return apiClient.rpc<unknown>('fn_mdm_device_allowance_set', {
    p_serial: p.serial,
    p_actor_id: p.actorId,
    p_code: p.code,
    p_allowed: p.allowed,
    p_reason: p.reason,
  });
}

// ── Sub-tab 6: lost mode & location (§8) ────────────────────────────────────
// These take p_actor_id (§11.2). Turning Lost Mode on (fn_mdm_enable_lost_mode,
// _from_template) and the stand-alone sound (fn_mdm_play_lost_mode_sound) are gone
// from the screen (518 §6): the field-find buttons do both. Only the off switch stays.
export function disableLostMode(assetId: number, actorId: number): Promise<MdmIntentAck> {
  return apiClient.rpc<MdmIntentAck>('fn_mdm_disable_lost_mode', { p_asset_id: assetId, p_actor_id: actorId });
}
export function requestLocation(assetId: number, actorId: number): Promise<MdmIntentAck> {
  return apiClient.rpc<MdmIntentAck>('fn_mdm_request_location', { p_asset_id: assetId, p_actor_id: actorId });
}

// §8 — continuous location loop. p_window_duration_sec 300–3600 (default 1800);
// pass 3600 for the 60-min window ops uses (§8.4).
export function signalLocationLoop(assetId: number, actorId: number, windowSec = 1800): Promise<MdmIntentAck> {
  return apiClient.rpc<MdmIntentAck>('fn_mdm_signal_location_loop', {
    p_asset_id: assetId, p_actor_id: actorId, p_window_duration_sec: windowSec,
  });
}
export function stopLocationLoop(assetId: number, actorId: number): Promise<MdmIntentAck> {
  return apiClient.rpc<MdmIntentAck>('fn_mdm_stop_location_loop', { p_asset_id: assetId, p_actor_id: actorId });
}

// §8.1 — active location loop for a device (device_id === asset_id). No row =
// no loop; a row = looping. Poll by next_poll_at (§8.2), NOT a fixed interval.
// ⚠️ `progress` is TEXT ("7/20"), not a ratio — compute percentages from
// attempts_made / max_attempts.
export interface MdmActiveLoop {
  device_id: number;
  progress: string | null;
  attempts_made: number | null;
  max_attempts: number | null;
  seconds_to_timeout: number | null;
  ends_at: string | null;
  next_poll_at: string | null;
  last_location_at: string | null;
  pending_intent_count: number | null;
  health_status: string | null;
}
export function fetchActiveLoop(assetId: number): Promise<MdmActiveLoop | null> {
  return apiClient
    .get<MdmActiveLoop[]>(`/v_mdm_active_loops?device_id=eq.${assetId}`)
    .then((r) => r[0] ?? null);
}

// v_mdm_device_lost_mode_compliance — the three lost-mode signals, keyed by
// device_id (= asset_id). Replaces v_mdm_device_overview here (2026-08-30):
// the overview's is_mdm_lost_mode_enabled is the device-REPORTED value, which
// only refreshes when a device-info observation lands (up to hours). This view
// also carries the ack-driven state machine flag, which flips within seconds
// of the device executing the command — the right thing to drive the badge and
// the "may request location" rule. No row = device has no MDM state yet.
export interface MdmLostModeCompliance {
  device_id: number;
  /** What we last commanded (flips the moment the RPC is accepted). */
  expected_enabled: boolean | null;
  /** Ack-driven: the device confirmed the command (seconds). Drive UI off this. */
  state_machine_lost_mode_active: boolean | null;
  /** Device-reported at last observation (slow confirmation, up to hours). */
  observed_enabled: boolean | null;
  compliance_status: string | null;
  last_observation_at: string | null;
}
export function fetchLostModeCompliance(assetId: number): Promise<MdmLostModeCompliance | null> {
  return apiClient
    .get<MdmLostModeCompliance[]>(`/v_mdm_device_lost_mode_compliance?device_id=eq.${assetId}`)
    .then((r) => r[0] ?? null);
}

// Cheap "did a new fix land?" probe (DONE 2026-08-30 §1) — timestamp only, not
// audited. BE measured ~25ms with the select= trim vs ~61ms full row; always
// filter by asset_id (serial filtering is 5× slower on this view).
export function fetchLastLocationAt(assetId: number): Promise<string | null> {
  return apiClient
    .get<{ asset_id: number; last_location_at: string | null }[]>(
      `/v_asset_mdm_status?asset_id=eq.${assetId}&select=asset_id,last_location_at`,
    )
    .then((r) => r[0]?.last_location_at ?? null);
}

// ── Sub-tab 6: manual health check (IMPLEMENT 2026-12-13 manual_health_check_567)
// Three RPCs, all by p_asset_id, no actor (read from the token). start/cancel
// return the same object as status (+ started_/canceled_episode_id), so the card
// redraws from the reply. Not an intent_id command — never through useMdmCommand.
// A caller without the right gets only the first five fields (may_start false,
// block_code NO_PERMISSION), so everything after them is optional.

/** One round (open = `current`, latest closed = `last`). Show `result_code`;
 *  `state` is for debugging only (§5.1). */
export interface MdmHealthCheckEpisode {
  episode_id: number;
  /** WAITING_PHONE · IN_PROGRESS · CANCELING (open) · PASSED · NO_ANSWER ·
   *  CANCELED_BY_STAFF · NO_FIX · OFFLINE · CANCELED · FAILED (closed); a later
   *  code may appear → show it raw. */
  result_code: string | null;
  /** HEALTH_CHECK · HANDOVER · DUNNING */
  purpose: string | null;
  /** MANUAL · AUTO · LAB */
  launch_source: string | null;
  launched_by: { user_id: number; username: string | null } | null;
  is_open: boolean;
  created_at: string | null;
  /** null on WAITING_PHONE = a system round that doesn't wait. */
  wait_until: string | null;
  enabled_at: string | null;
  located_at: string | null;
  disabled_at: string | null;
  closed_at: string | null;
  lock_seconds: number | null;
  has_fix: boolean;
  cancel_requested_at: string | null;
  cancel_requested_by: { user_id: number; username: string | null } | null;
  can_cancel: boolean;
  state?: string | null;
}

export interface MdmHealthCheckStatus {
  asset_id: number;
  contract_id: number | null;
  /** false = draw no card. */
  may_start: boolean;
  can_start: boolean;
  /** Why the button is grey (§6); null when can_start. */
  block_code: string | null;
  block_episode_id?: number | null;
  /** Set when block_code = RECENT. */
  next_allowed_at?: string | null;
  follow_hours?: { min: number; max: number; default: number };
  recent_hours?: number;
  phone_last_seen_at?: string | null;
  serial_number?: string | null;
  current?: MdmHealthCheckEpisode | null;
  last?: MdmHealthCheckEpisode | null;
  started_episode_id?: number;
  canceled_episode_id?: number;
}

/** Query key of one device's health-check status. Starts with `mdm-` so the
 *  tab's manual refresh reloads it with everything else. */
export const healthCheckKey = (assetId: number) => ['mdm-health-check', assetId] as const;

export function fetchHealthCheckStatus(assetId: number): Promise<MdmHealthCheckStatus> {
  return apiClient.rpc<MdmHealthCheckStatus>('fn_mdm_health_check_status', { p_asset_id: assetId });
}
export function startHealthCheck(assetId: number, followHours: number): Promise<MdmHealthCheckStatus> {
  return apiClient.rpc<MdmHealthCheckStatus>('fn_mdm_health_check_start', {
    p_asset_id: assetId, p_follow_hours: Math.round(followHours),
  });
}
export function cancelHealthCheck(assetId: number): Promise<MdmHealthCheckStatus> {
  return apiClient.rpc<MdmHealthCheckStatus>('fn_mdm_health_check_cancel', { p_asset_id: assetId });
}

// ── Sub-tab 7: enforcement pause (§9) — DB-only, no device command ───────────
// mig 220 (2026-07-27) added asset_id + mode to the view (answered our ASK), so
// the list is now asset-scoped directly: ?asset_id=eq.<id>. asset_id resolves
// all three pause scopes (device / contract / single-command); scoping by
// device_id alone would miss contract-bound pauses (device_id NULL there).
// ⚠️ pause_id is no longer unique in the view — a contract pause covering a
// loaner shows as 2 rows (one per device). Dedupe by pause_id before display;
// one resume clears both (§9.1).
export type MdmPauseModeCode = 'GRACE' | 'FREEZE';
export interface MdmEnforcementPause {
  pause_id: number;
  asset_id: number | null;
  mode: MdmPauseModeCode | null;
  target_type: string;
  device_id: number | null;
  contract_id: number | null;
  intent_id: number | null;
  pause_reason: string;
  expires_at: string | null;
  is_indefinite: boolean;
  paused_at: string;
  paused_by: number | null;
}
export function fetchEnforcementPauses(assetId: number): Promise<MdmEnforcementPause[]> {
  return apiClient.get<MdmEnforcementPause[]>(
    `/v_mdm_enforcement_pauses?asset_id=eq.${assetId}&order=paused_at.desc`,
  );
}
export interface PauseResult {
  pause_id: number;
  target: 'device' | 'contract';
  expires_at: string | null;
  indefinite: boolean;
}
// Omit p_until = 48h auto-expire. p_indefinite needs MDM.PAUSE_INDEFINITE.
export function pauseEnforcement(p: {
  p_asset_id: number; p_reason: string; p_until?: string | null; p_indefinite?: boolean;
}): Promise<PauseResult> {
  return apiClient.rpc<PauseResult>('fn_mdm_pause_enforcement', p);
}
export function resumeEnforcement(pauseId: number, reason?: string): Promise<{ pause_id: number; resumed: boolean }> {
  return apiClient.rpc('fn_mdm_resume_enforcement', { p_pause_id: pauseId, p_reason: reason ?? null });
}

// ── Sub-tab 7, company_admin: remove enforcement + erase (migs 224–227) ──────
// IMPLEMENT 2026-08-11_mdm_remove_enforcement_and_erase.md.
//
// Both are two-beat: preview=true mints a CHALLENGE, preview=false consumes it.
// The 4-digit code is minted by the SERVER on preview and never by us — the UI
// only displays it and compares typing to enable the button; the real check is
// the server consuming the challenge. One use, 3-minute expiry, bound to
// serial+action+caller. A commit fired inside the countdown gets
// CHALLENGE_TOO_SOON, so the countdown is a courtesy, not the control.
//
// Permissions are COMPANY-scoped and resolve from the ASSET's holding/company,
// so they survive the binding being gone (a repossessed / unbound device is
// exactly when these get used). Hide by capability, not role — the RPC rejects
// anyway, but a visible button nobody may press generates support calls.

export interface MdmChallenge {
  challenge_id: number;
  /** Server-minted. Display it; never generate or guess one. */
  confirm_code: string;
  countdown_seconds: number;
  earliest_confirm_at: string;
  expires_at: string;
}

export interface MdmRemoveEnforcementPreview {
  preview: true;
  serial: string;
  /** Profile identifiers that would come off. Empty/absent when nothing to do. */
  would_remove?: string[];
  /** true → no profile to strip; there is NO challenge and no dialog to open. */
  nothing_to_remove?: boolean;
  challenge?: MdmChallenge;
  /** Dunning re-locks a still-overdue device on the next reconciler pass. Always
   *  show this — the operator must know the unlock may not stick. */
  reconciler_note?: string | null;
  /** nnf-mdm mig 504: the contract is fully paid and the NNF app is still
   *  delete-protected → this press also lifts that protection. Can be true with
   *  `would_remove = []` (no profile left, but still a challenge). Always false
   *  while the contract is being paid off. */
  would_unprotect_nnf_app?: boolean;
}

export interface MdmRemoveEnforcementResult {
  preview: false;
  serial: string;
  result?: unknown;
  reconciler_note?: string | null;
  /** mig 504: set when the unprotect command was queued; null otherwise. */
  nnf_app_unprotect?: { action: string; intent_id: number } | null;
}

export function removeEnforcementPreview(
  serial: string,
  actorId: number,
): Promise<MdmRemoveEnforcementPreview> {
  return apiClient.rpc<MdmRemoveEnforcementPreview>('fn_mdm_remove_enforcement', {
    p_serial: serial,
    p_actor_id: actorId,
    p_preview: true,
  });
}

export function removeEnforcementCommit(
  serial: string,
  actorId: number,
  challengeId: number,
  confirmCode: string,
): Promise<MdmRemoveEnforcementResult> {
  return apiClient.rpc<MdmRemoveEnforcementResult>('fn_mdm_remove_enforcement', {
    p_serial: serial,
    p_actor_id: actorId,
    p_preview: false,
    p_challenge_id: challengeId,
    p_confirm_code: confirmCode,
  });
}

export interface MdmErasePreview {
  preview: true;
  serial: string;
  wet: boolean;
  /** Activation Lock on with no bypass key on file = erasing bricks the device.
   *  The BE refuses with ERASE_WOULD_BRICK; these two let us say so up front. */
  activation_lock: boolean;
  has_bypass_key: boolean;
  challenge?: MdmChallenge;
  note?: string | null;
  /** nnf-mdm 535: a phone still on a contract may be erased while the shop has
   *  it in for repair (IN_REPAIR). The contract holding it (null = not bound)
   *  and the repair that allows it (null when not bound). */
  contract_code?: string | null;
  repair_code?: string | null;
  /** nnf-mdm 536: is the phone in our ABM — information only; the window
   *  decides nothing from it (warning_code does that). */
  in_abm?: boolean;
  /** nnf-mdm 536: a warning to show in the erase window (does not block the
   *  confirm). CONTRACT_PHONE_NOT_IN_ABM = a contract phone erased while in
   *  repair that will not come back into MDM by itself. null = none. */
  warning_code?: string | null;
  /** nnf-mdm 569: bound to a contract but erasable because that contract is
   *  fully paid (COMPLETED, or every installment paid with no fee left).
   *  Never true together with repair_code. */
  paid_off?: boolean;
  /** nnf-mdm 572: the device return's code when the phone is still bound to a
   *  contract but erasable because the customer signed that return. null otherwise. */
  return_signed?: string | null;
}

export interface MdmEraseResult {
  preview: false;
  serial: string;
  wet: boolean;
  intent_id?: number | null;
  dry_run?: boolean;
  note?: string | null;
}

/** Both rounds send `p_wet: true` — the RPC defaults it to false (a dry run that
 *  wipes nothing), and dry runs are a dev/owner tool, not a step staff walk
 *  through (CHANGE 2026-08-12, mig 229). Preview mints the challenge, commit
 *  consumes it; the wipe only happens on the second call. */
export function erasePreview(
  serial: string,
  actorId: number,
): Promise<MdmErasePreview> {
  return apiClient.rpc<MdmErasePreview>('fn_mdm_erase_device', {
    p_serial: serial,
    p_actor_id: actorId,
    p_preview: true,
    p_wet: true,
  });
}

export function eraseCommit(
  serial: string,
  actorId: number,
  challengeId: number,
  confirmCode: string,
): Promise<MdmEraseResult> {
  return apiClient.rpc<MdmEraseResult>('fn_mdm_erase_device', {
    p_serial: serial,
    p_actor_id: actorId,
    p_preview: false,
    p_wet: true,
    p_challenge_id: challengeId,
    p_confirm_code: confirmCode,
  });
}

// ── Clear passcode (nnf-mdm 576) · passcode check (nnf-mdm 577) ─────────────
// IMPLEMENT 2026-12-16 mdm_clear_passcode_576 / mdm_security_info_577.
// Clear passcode = the customer forgot it; the phone keeps its data. Same
// preview → challenge → commit shape as erase. The screen never decides which
// phone may be cleared (Lost Mode, no key, already pending): the RPC answers.

export interface MdmClearPasscodePreview {
  preview: true;
  serial: string;
  challenge?: MdmChallenge;
  /** The contract the phone is bound to; null = not on a contract. */
  contract_code?: string | null;
  last_seen_at?: string | null;
  /** How long the command waits for the phone (30). */
  expires_in_minutes?: number | null;
  /** nnf-mdm 577: the last known answer, never a fresh ask. null = never asked. */
  passcode_present?: boolean | null;
  passcode_reported_at?: string | null;
}

/** `p_wet: true` on the commit only — false is a test that never reaches the phone. */
export function clearPasscodePreview(serial: string, actorId: number): Promise<MdmClearPasscodePreview> {
  return apiClient.rpc<MdmClearPasscodePreview>('fn_mdm_clear_passcode', {
    p_serial: serial,
    p_actor_id: actorId,
    p_preview: true,
  });
}

export function clearPasscodeCommit(
  serial: string,
  actorId: number,
  challengeId: number,
  confirmCode: string,
): Promise<{ intent_id?: number | null; contract_code?: string | null }> {
  return apiClient.rpc('fn_mdm_clear_passcode', {
    p_serial: serial,
    p_actor_id: actorId,
    p_preview: false,
    p_challenge_id: challengeId,
    p_confirm_code: confirmCode,
    p_wet: true,
  });
}

export interface MdmSecurityInfo {
  serial: string;
  /** true has a passcode · false none · null never asked (this enrollment). */
  passcode_present: boolean | null;
  passcode_compliant?: boolean | null;
  reported_at: string | null;
  answer_intent_id: number | null;
  /** Asked, waiting for the phone. */
  pending: { intent_id: number; state: string; created_at: string } | null;
  last_clear_passcode: {
    intent_id: number;
    created_at: string;
    closed_at: string | null;
    /** ANSWERED · WITHDRAWN · NOT_SENT · null = still waiting. */
    close_reason: string | null;
    verify_intent_id: number | null;
    /** The phone's answer after that clear: false = confirmed gone. */
    passcode_present_after: boolean | null;
  } | null;
}

export function fetchSecurityInfo(serial: string): Promise<MdmSecurityInfo> {
  return apiClient.rpc<MdmSecurityInfo>('fn_mdm_security_info', { p_serial: serial });
}

/** Asks the phone. Pressed by a person only — never on open or on a timer. */
export function requestSecurityInfo(serial: string, actorId: number): Promise<{ intent_id: number }> {
  return apiClient.rpc('fn_mdm_security_info_request', { p_serial: serial, p_actor_id: actorId });
}

// ============================================================================
// Device life end — sub-tab "ปลด/ล้าง MDM" (IMPLEMENT 2026-11-25
// mdm_life_end_tab, migs 1758–1761). One read-only RPC decides EVERYTHING the
// tab shows: direction, each row's state + reason, which row holds a button,
// whether this viewer may press it, the current step and the poll pace. The
// screen only draws — never derive a row or a button from in_mdm / in_abm /
// org_lock_active / role_code / can().
// ============================================================================

export type MdmLifeEndDirection = 'RELEASE_TO_CUSTOMER' | 'RESELL_PREP';
export type MdmLifeEndState =
  | 'DONE' | 'WAITING_DEVICE' | 'NEEDS_PERSON' | 'NOT_ENABLED' | 'NOT_APPLICABLE' | 'TOO_LATE';
export type MdmLifeEndAction = 'ERASE' | 'REVEAL_CODE';

export interface MdmLifeEndRow {
  row_code: string;
  state: MdmLifeEndState;
  reason: string | null;
  at: string | null;
  action_code: MdmLifeEndAction | null;
  may_act: boolean;
  /** Usernames in the device's company who may press this row's button.
   *  null = no button; [] = nobody in the company ("contact the office"). */
  actors: string[] | null;
  unenroll_reason?: string | null;
  code_revealed_at?: string | null;
  code_revealed_by?: string | null;
  last_erase_state?: string | null;
}

export interface MdmLifeEnd {
  asset_id: number;
  /** null = the device is not at a life end → no tab (other fields absent). */
  direction: MdmLifeEndDirection | null;
  serial_number?: string | null;
  path_code?: string | null;
  release_id?: number | null;
  contract_code_display?: string | null;
  ended_at?: string | null;
  end_reason_code?: string | null;
  contract_state?: string | null;
  /** Free text the staffer typed when unbinding — shown as-is, never translated. */
  end_note?: string | null;
  in_mdm?: boolean;
  in_abm?: boolean;
  last_seen_at?: string | null;
  org_lock_active?: boolean;
  code_revealed_at?: string | null;
  code_revealed_by?: string | null;
  current_row_code?: string | null;
  rows?: MdmLifeEndRow[];
  backup_now_hint?: boolean;
  poll_hint?: 'HOT' | 'NORMAL' | 'STOP';
}

/** 404 MDM.NOT_FOUND.ASSET (no device / not visible to this user) → null, so
 *  the tab hides silently instead of surfacing an error (WO §3). */
export async function fetchMdmLifeEnd(assetId: number): Promise<MdmLifeEnd | null> {
  try {
    return await apiClient.rpc<MdmLifeEnd>('fn_asset_mdm_life_end', { p_asset_id: assetId });
  } catch (e) {
    if (e instanceof ApiError) {
      const code = (e.code || e.messageKey || '').toUpperCase();
      if (code.startsWith('MDM.NOT_FOUND.ASSET')) return null;
    }
    throw e;
  }
}

// ============================================================================
// Error normalisation (§11.4) — the one place MDM errors get decoded.
//
// Type A: HTTP 200 {ok:false, error:{code}} → ApiError.code is already the bare
//         MDM.* code (makeV2ApiError set it from error.code).
// Type B: HTTP 400 raw {message:"MDM.X.Y [detail=…]", hint} → makeNonV2Error put
//         the WHOLE string (incl. the "[…]" suffix) into ApiError.code. Strip it.
// Translate by CODE ONLY (§11.4 "อย่าจับคู่จากข้อความ"). Unknown code → show the
// raw code, never hide it (§12).
// ============================================================================

export interface ParsedMdmError {
  code: string;                 // bare MDM.* (or whatever survived), no "[…]"
  detail: string | null;        // inside the brackets, if any
  hint: string | null;          // BE-supplied user-facing hint (type B)
  message: string;              // resolved, translated, user-facing
  isNotEnrolled: boolean;       // MDM.STATE.ASSET_NOT_ENROLLED — handle centrally
  isPermissionDenied: boolean;  // MDM.AUTH.* — should be hidden by may_* flags
  /** MDM.STATE.COMMAND_JUST_SENT (nnf-mdm 481): the same press within 10 s was
   *  refused because the first one is still on its way. Not an error — show it
   *  as a grey status note, never red, never a retry button. */
  isJustSent: boolean;
}

/** Split "MDM.X.Y [a=1, b=2]" → { code: "MDM.X.Y", detail: "a=1, b=2" }. */
function splitCode(raw: string): { code: string; detail: string | null } {
  const i = raw.indexOf('[');
  if (i === -1) return { code: raw.trim(), detail: null };
  const code = raw.slice(0, i).trim();
  const detail = raw.slice(i + 1).replace(/\]\s*$/, '').trim() || null;
  return { code, detail };
}

export function parseMdmError(err: unknown, t: TFunction): ParsedMdmError {
  let rawCode = '';
  let hint: string | null = null;
  let fallbackMsg = '';

  if (err instanceof ApiError) {
    // messageKey (type A) is the cleanest source; else code (type A or B raw).
    rawCode = err.messageKey || err.code || '';
    fallbackMsg = err.message || '';
    // Type-B bodies carry a hint alongside the message; api.ts only keeps
    // message in .code, so pull hint from messageParams if present.
    const p = err.messageParams as Record<string, unknown> | undefined;
    if (p && typeof p.hint === 'string') hint = p.hint;
  } else if (err instanceof Error) {
    rawCode = err.message;
    fallbackMsg = err.message;
  } else {
    rawCode = String(err ?? '');
    fallbackMsg = rawCode;
  }

  const { code, detail } = splitCode(rawCode);
  // messageKey arrives lowercase ("mdm.auth.permission_denied") while a raw
  // type-B code arrives upper. Classify off an uppercased copy so both land;
  // `code` itself stays verbatim, since it's also the i18n lookup key and the
  // catalogue carries both casings.
  const upper = code.toUpperCase();
  const isNotEnrolled = upper === 'MDM.STATE.ASSET_NOT_ENROLLED';
  const isPermissionDenied = upper.startsWith('MDM.AUTH.');
  const isJustSent = upper === 'MDM.STATE.COMMAND_JUST_SENT';

  // Translate by code only. defaultValue:'' so a miss falls through to hint →
  // raw code (never a blank, never the English default leaking).
  const translated = code ? t(code, { ns: 'apiErrors', defaultValue: '' }) : '';
  const message = translated || hint || fallbackMsg || code || t('common.error');

  return { code, detail, hint, message, isNotEnrolled, isPermissionDenied, isJustSent };
}

// ═══════════════════════════════════════════════════════════════════════════
// Remote enroll delegation — "นำเครื่องเข้าระบบจากนอกสาขา"
// IMPLEMENT 2026-08-15_mdm_remote_enroll_delegation.md · migs nnf-mdm 248-250
//
// Branch A issues a 3-hour, single-device link so branch B (who may have no NNF
// login at all) can walk the device through the enroll ritual themselves.
//
// Five RPCs, split by who may call them:
//   · create / reveal / revoke  — nnf_user only, PUBLIC revoked. Branch A.
//   · status / retry            — PUBLIC on purpose: the token IS the auth.
// The anonymous pair MUST pass includeAuth=false; sending a stale Bearer from a
// half-expired session would fail the request for a link that is perfectly fine.
// ═══════════════════════════════════════════════════════════════════════════

/** Why a token stopped working. Drives the dead-link copy on the public page. */
export type EnrollLinkInvalidReason = 'NOT_FOUND' | 'EXPIRED' | 'REVOKED' | 'COMPLETED';

/**
 * Pull the reason out of an ENROLL_LINK_INVALID rejection.
 * Returns null when this isn't that error, so callers can tell "the link died"
 * apart from "the network hiccupped" — the first is final, the second retries.
 */
export function enrollLinkInvalidReason(err: unknown): EnrollLinkInvalidReason | null {
  if (!(err instanceof ApiError)) return null;
  const code = (err.messageKey || err.code || '').toUpperCase();
  if (!code.includes('ENROLL_LINK_INVALID')) return null;
  const p = err.messageParams as Record<string, unknown> | undefined;
  const reason = typeof p?.reason === 'string' ? p.reason.toUpperCase() : '';
  return (['NOT_FOUND', 'EXPIRED', 'REVOKED', 'COMPLETED'] as const)
    .find((r) => r === reason) ?? 'NOT_FOUND';
}

// ── Branch A: issue / reveal / revoke ───────────────────────────────────────

/** Preview when a link is already live. Not an error — a race-guard (§1.1a). */
export interface EnrollLinkAlreadyActive {
  already_active: true;
  delegation_id: number;
  issued_to_note: string;
  issued_by: number;
  issued_at: string;
  expires_at: string;
  first_used_at: string | null;
  last_seen_at: string | null;
  hit_count: number;
}

/** Preview when there is no live link: the challenge to confirm through. */
export interface EnrollLinkPreview {
  preview: true;
  serial: string;
  /** false → the link will dead-end at B; they cannot scan into ABM. Warn LOUD. */
  in_abm_now: boolean;
  replace: boolean;
  challenge: MdmChallenge;
}

export type EnrollLinkCreatePreview = EnrollLinkPreview | EnrollLinkAlreadyActive;

export function isAlreadyActive(r: EnrollLinkCreatePreview | EnrollLinkCreateResult):
  r is EnrollLinkAlreadyActive {
  return (r as EnrollLinkAlreadyActive).already_active === true;
}

export interface EnrollLinkCreated {
  preview: false;
  delegation_id: number;
  asset_id: number;
  serial: string;
  /** 64 chars. The ONLY place it ever appears — the view has no token column. */
  token: string;
  expires_at: string;
}

/** Commit can still answer `already_active` when p_replace was dropped (§1.2b). */
export type EnrollLinkCreateResult = EnrollLinkCreated | EnrollLinkAlreadyActive;

// p_source_id must ride BOTH preview and commit (mig 298) — the link is bound
// to the ABM account chosen here, and the remote token page reuses that binding
// on every retry, so getting it wrong here cannot be corrected later.
export function enrollLinkPreview(
  assetId: number, actorId: number, sourceId: number, replace = false,
): Promise<EnrollLinkCreatePreview> {
  return apiClient.rpc<EnrollLinkCreatePreview>('fn_mdm_enroll_link_create', {
    p_asset_id: assetId,
    p_actor_id: actorId,
    p_source_id: sourceId,
    p_preview: true,
    p_replace: replace,
  });
}

/**
 * Commit. ⚠️ `p_replace` must be sent on BOTH preview and commit when replacing:
 * a commit that drops it does NOT error — it falls through to the already-active
 * branch and hands back the OLD link instead of a new token (by design: BE will
 * not silently kill a QR that branch B is holding). Seeing `already_active` here
 * means the flag went missing, not that anything is wrong with the request.
 */
export function enrollLinkCreate(p: {
  assetId: number; actorId: number; sourceId: number; challengeId: number;
  confirmCode: string; issuedTo: string; replace?: boolean;
}): Promise<EnrollLinkCreateResult> {
  return apiClient.rpc<EnrollLinkCreateResult>('fn_mdm_enroll_link_create', {
    p_asset_id: p.assetId,
    p_actor_id: p.actorId,
    p_source_id: p.sourceId,
    p_preview: false,
    p_challenge_id: p.challengeId,
    p_confirm_code: p.confirmCode,
    p_issued_to: p.issuedTo,
    p_replace: p.replace ?? false,
  });
}

export interface EnrollLinkRevealed {
  delegation_id: number;
  asset_id: number;
  serial: string;
  token: string;
  issued_to_note: string;
  issued_at: string;
  expires_at: string;
  first_used_at: string | null;
  last_seen_at: string | null;
  hit_count: number;
}

/**
 * Show the token again (staff lost it / need to resend).
 * ⛔ NEVER call this on page load or from an effect — every call is logged as a
 *    REVEALED event. The live-link status block renders from the view's
 *    enroll_link_* columns instead; this fires only on an explicit press.
 */
export function enrollLinkReveal(assetId: number, actorId: number): Promise<EnrollLinkRevealed> {
  return apiClient.rpc<EnrollLinkRevealed>('fn_mdm_enroll_link_reveal', {
    p_asset_id: assetId,
    p_actor_id: actorId,
  });
}

export interface EnrollLinkRevoked {
  delegation_id: number;
  revoked_at: string;
  revoke_reason: string;
}

export function enrollLinkRevoke(
  assetId: number, actorId: number, reason?: string,
): Promise<EnrollLinkRevoked> {
  return apiClient.rpc<EnrollLinkRevoked>('fn_mdm_enroll_link_revoke', {
    p_asset_id: assetId,
    p_actor_id: actorId,
    ...(reason ? { p_reason: reason } : {}),
  });
}

// ── Branch B: the public token pair (anonymous) ─────────────────────────────

/**
 * Poll the device state behind a token. Anonymous by design — BE granted this
 * to PUBLIC and self-gates on the token, so includeAuth is false.
 */
export function remoteEnrollStatus(token: string): Promise<RemoteEnrollStatus> {
  return apiClient.rpc<RemoteEnrollStatus>('fn_mdm_remote_enroll_status', { p_token: token }, false);
}

/** "เตรียมเครื่อง / ลองอีกครั้ง" from the link holder. Same shape as tab-1's. */
export function remoteEnrollRetry(token: string): Promise<PrepareAssetResult> {
  return apiClient.rpc<PrepareAssetResult>('fn_mdm_remote_enroll_retry', { p_token: token }, false);
}
