// What the calling backend answers (UI_SUMMARY/175, migs 1861 / 1862 / 1881).
// Field names are the JSON's, letter for letter. Every RPC is {ok, data};
// apiClient unwraps it and throws ApiError otherwise.

export type CallState = 'DIALING' | 'RINGING' | 'CONNECTING' | 'IN_CALL' | 'ENDED';
export type Side = 'STAFF' | 'COLLEAGUE' | 'CUSTOMER' | 'SYSTEM';
export type EndReason =
  | 'HANGUP' | 'DECLINED' | 'NO_ANSWER' | 'UNREACHED' | 'CALLEE_OFFLINE' | 'CANCELLED' | 'DROPPED'
  | 'CONNECT_FAILED' | 'PUSH_REJECTED' | 'NOT_DISPATCHED' | 'MAX_LENGTH' | 'SYSTEM_ENDED';
/** Why this person cannot call or be called (null = they can). */
export type NotReady =
  | 'NO_COMPANY' | 'FEATURE_OFF' | 'NOT_CONFIGURED' | 'SERVICE_DOWN' | 'LIVEKIT_DOWN' | 'NEED_NAME' | 'NOT_ENABLED';

/** The call itself, in every call RPC. */
export interface CallJson {
  call_uid: string;
  kind: 'CUSTOMER' | 'INTERNAL';
  state: CallState;
  /** A socket message whose rev is not above the last one seen is thrown away. */
  rev: number;
  end_reason: EndReason | null;
  ended_by: Side | null;
  deadline_at: string | null;
  created_at: string;
  ringing_at: string | null;
  answered_at: string | null;
  connected_at: string | null;
  ended_at: string | null;
  /** The caller's calling name when the call was made. */
  display_name: string;
  staff_user_id: number;
  callee_user_id: number | null;
  /** A customer call's contract and lessee; null on a colleague call. */
  contract_id?: number | null;
  customer_id?: number | null;
  customer_role?: LesseeRole | null;
  /** The leg a phone holds through a QR (mig 1934); null = no leg is on a phone.
   *  Equal to this person's own leg: the computer must never join the sound. */
  phone_leg_uid?: string | null;
}

/** The way into the sound room: good for the first connect only (2 minutes). */
export interface MediaGrant { url: string; token: string; expires_at: string }

export interface Profile {
  calling_name: string | null;
  enabled: boolean;
  enabled_at: string | null;
  test_passed_at: string | null;
  test_result: Record<string, unknown> | null;
  /** Moved company: the name was cleared and must be set again. */
  company_moved: boolean;
}

/** fn_voice_call_me */
export interface Me {
  user_id: number;
  company_id: number | null;
  branch_id: number | null;
  /** false = calling does not exist for this person: hide everything. */
  feature_on: boolean;
  service: { ready: boolean; reason: NotReady | null };
  profile: Profile;
  suggested_name: string | null;
  suggested_name_taken: boolean;
  can_enable: boolean;
  can_call: boolean;
  reason: NotReady | null;
  channels: { mine: string; presence: string } | null;
  name_length: { min: number; max: number };
  /** This person's other accounts (user switch links) whose calls ring here too
   *  (mig 1900). Only these channels may be subscribed; `[]` for most people. */
  stand_ins?: StandIn[];
}

/** One linked account this one takes calls for; may be in another company. */
export interface StandIn {
  user_id: number;
  company_id: number;
  company_name: string;
  calling_name: string;
  channel: string;
}

export interface Person {
  user_id: number;
  calling_name: string;
  branch_id: number | null;
  branch_name: string | null;
  role_code: string;
  /** In a call when the list was loaded. */
  busy: boolean;
  tested: boolean;
}

/** fn_voice_call_directory */
export interface Directory {
  company_id: number;
  can_call: boolean;
  reason: NotReady | null;
  channels: { mine: string; presence: string };
  people: Person[];
}

/** fn_voice_call_start_internal · fn_voice_call_start · fn_voice_call_rejoin.
 *  fn_voice_call_start (a customer call) sends no leg_uid. */
export type StartResult = CallJson & MediaGrant & { leg_uid?: string; same_request?: boolean; devices?: number };

// ── Calling a customer (work order 2026-12-05 call_customer_button) ──────────
export type LesseeRole = 'PRIMARY' | 'CO_LESSEE';
/** Why the whole contract can't be called from here (null = it can). */
export type ContractCallBlock =
  | 'FEATURE_OFF' | 'NO_PERMISSION' | 'CONTRACT_NOT_ACTIVE' | 'NOT_CONFIGURED' | 'STAFF_BUSY' | 'SERVICE_DOWN' | 'LIVEKIT_DOWN';
/** Why this one lessee can't be called. When the contract is blocked, every person carries that reason. */
export type PersonCallBlock = ContractCallBlock | 'CUSTOMER_BUSY' | 'NO_APP' | 'APP_UPDATE_NEEDED' | 'ANDROID_ONLY';

export interface CallOptionsPerson {
  customer_id: number;
  role: LesseeRole;
  first_name: string | null;
  last_name: string | null;
  ios_devices: number;
  android_devices: number;
  /** Phones that can take a call now: the "ready to take calls" line reads this. */
  callable_devices: number;
  can_call: boolean;
  reason: PersonCallBlock | null;
  live_call_uid: string | null;
  live_call_is_mine: boolean | null;
}

/** fn_voice_call_options */
export interface CallOptions {
  contract_id: number;
  contract_code_display: string;
  can_call: boolean;
  reason: ContractCallBlock | null;
  my_live_call: CallJson | null;
  live_calls: CallJson[];
  people: CallOptionsPerson[];
}

/** fn_voice_call_incoming */
export type Incoming = CallJson & {
  action: 'RING' | 'STOP' | 'IN_CALL';
  leg_uid?: string;
  caller?: { user_id: number; calling_name: string; branch_name: string | null };
};

/** fn_voice_call_callee_answer · fn_voice_call_callee_rejoin */
export type AnswerResult = CallJson & MediaGrant & { leg_uid: string };

/** fn_voice_call_current */
export interface Current {
  call: (CallJson & { my_side: 'STAFF' | 'COLLEAGUE'; my_answered_leg_uid: string | null }) | null;
  service: NotReady | null;
}

export interface RecentCall {
  id: number;
  call_uid: string;
  direction: 'OUT' | 'IN';
  other_user_id: number;
  other_name: string;
  state: CallState;
  end_reason: EndReason | null;
  ended_by: Side | null;
  created_at: string;
  connected_at: string | null;
  ended_at: string | null;
  talk_seconds: number | null;
  missed: boolean;
  is_fault: boolean;
  /** The account that was called (mig 1901): an incoming call may be to a linked account. */
  callee_user_id?: number | null;
  for_other_account?: boolean;
}
/** fn_voice_call_my_recent */
export interface Recent { calls: RecentCall[]; next_before_id: number | null }

/** On the person's own channel. */
export interface CallSignal { call_uid: string; state: CallState; rev: number }
/** On the company's presence channel. */
export type PresenceSignal =
  | { event: 'snapshot'; online: number[] }
  | { event: 'presence'; user_id: number; online: boolean };

/** fn_voice_call_test_token */
export type TestToken = MediaGrant & { room: string };

/** fn_voice_call_quality */
export interface QualitySummary {
  protocol: string | null;
  rtt_avg_ms: number | null;
  rtt_max_ms: number | null;
  /** The worst 6 s of what was heard. */
  loss_pct_max: number | null;
  loss_pct_total: number | null;
  /** The worst 6 s of what this side sent. */
  up_loss_pct_max: number | null;
  jitter_max_ms: number | null;
  reconnects: number;
  packets_received: number | null;
  talk_ms: number | null;
  bad_ms_me: number;
  bad_ms_peer: number;
  worst_me: 'excellent' | 'good' | 'poor' | 'lost' | null;
  worst_peer: 'excellent' | 'good' | 'poor' | 'lost' | null;
  browser: string;
}

// ── Talking on a phone through a QR (work order 2026-12-10 voice_call_qr_phone, mig 1934) ──
export type HandoffKind = 'START_CUSTOMER' | 'START_STAFF' | 'ANSWER';
export type HandoffState = 'WAITING' | 'CLAIMED' | 'DONE' | 'EXPIRED' | 'CANCELLED';

/** What fn_voice_call_handoff_create is asked for. */
export type HandoffTarget =
  | { kind: 'START_CUSTOMER'; contract_id: number; customer_id: number }
  | { kind: 'START_STAFF'; callee_user_id: number }
  | { kind: 'ANSWER'; call_uid: string; leg_uid: string };

/** fn_voice_call_handoff_create · _status · _cancel. Only create sends `url`. */
export interface Handoff {
  handoff_uid: string;
  kind: HandoffKind;
  state: HandoffState;
  expires_at: string;
  staff_name: string | null;
  target_name: string | null;
  contract_code: string | null;
  /** Set once the phone has the call (CLAIMED). */
  call_uid: string | null;
  call_state: CallState | null;
  /** The leg the phone holds. */
  leg_uid: string | null;
  claimed_at: string | null;
  closed_at: string | null;
  /** How it closed: NOT_SCANNED · REPLACED · STAFF_CLOSED · CALL_ENDED · PHONE_HUNG_UP ·
   *  ANSWERED_ON_PC · START_FAILED, or the error code the call could not start with. */
  close_reason: string | null;
  url?: string;
}
