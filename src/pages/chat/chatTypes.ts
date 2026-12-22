// Shapes from v_branch_chat_list / v_branch_chat_messages — see UI_SUMMARY/66_CUSTOMER_CHAT_FLOW.md
// Status + pinned-note columns added 2026-06-09 (see UI_FEEDBACK/2026-06-09_DELIVERED_chat_thread_status.md)

export type ChatMessageType = 'TEXT' | 'IMAGE';

/** `fn_chat_room_access` (mig 1921): may this user open the room and send in it.
 *  `reason` is OK or why not (OTHER_BRANCH · OTHER_COMPANY · OTHER_HOLDING ·
 *  NOT_FOUND) — the same values as `CHAT.ACCESS_DENIED`'s `params.reason`.
 *  Not OK → `code_display` is null (the backend tells nothing about the room). */
export interface ChatRoomAccess {
  contract_id: number;
  can_read: boolean;
  can_send: boolean;
  reason: string;
  code_display: string | null;
  /** WO 2026-12-16 §3 (mig 2042/2043): the shortcut buttons staff may send into this room,
   *  in drawing order. [] = may not send. `can_send` is the only gate — the screen never
   *  compares app versions. */
  shortcuts?: ChatShortcut[] | null;
  /** The oldest app on the contract's phones; null = nobody is signed in to the app. */
  customer_app?: ChatCustomerApp | null;
}

export interface ChatShortcut {
  code: string;
  can_send: boolean;
  /** Why not: APP_TOO_OLD · NO_APP. null when can_send. */
  reason: string | null;
  min_app_version: string | null;
}

export interface ChatCustomerApp {
  platform: string | null;
  version: string | null;
}
export type ChatSenderType = 'STAFF' | 'CUSTOMER';

// Lessee role of a chat participant (mig 843). Pure codes — UI translates.
// null for STAFF senders (intentional; don't render a badge for it).
export type LesseeRole = 'PRIMARY' | 'CO_LESSEE';

// Contract lifecycle state carried on the chat list (mig 839). Codes only —
// UI translates, and MUST tolerate unknown codes (DB can add states without
// waiting on the UI). Never hardcode "only these 4 exist".
export type ContractStateScope = 'OPEN' | 'CLOSED';

// One lessee of a chat's contract — from v_branch_chat_list.customers[].
export interface ChatListCustomer {
  customer_id: number;
  name: string | null;
  role: LesseeRole | string;
  tel: string | null;
}

export type ChatStatus =
  | 'WAITING_REPLY'
  | 'RESOLVED'
  | 'WAITING_FINANCE'
  | 'WAITING_TECH';

export const CHAT_STATUS_VALUES: ChatStatus[] = [
  'WAITING_REPLY',
  'WAITING_FINANCE',
  'WAITING_TECH',
  'RESOLVED',
];

export interface ChatInboxRow {
  contract_id: number;
  /** WO 1988 §3 — with the repo / legal team (WAIT_FOR_REPO · WAIT_FOR_LEGAL) the row and the
   *  room header show their mark beside the code. null = never had a status row = ACTIVE. */
  dunning_status?: string | null;
  dunning_status_at?: string | null;
  dunning_status_reason?: string | null;
  /** UI 185 — the system knows where the customer lives: the home pin beside the name. */
  home_known?: boolean | null;
  /** This user may open the contract's map (WO 2072): the pin gets its ring and is a button. */
  can_view_location?: boolean | null;
  contract_code: string;
  contract_code_display: string;
  customer_id: number;
  customer_name: string | null;
  last_message_text: string | null;
  last_message_type: ChatMessageType | null;
  last_message_at: string | null;
  unread_count: number;
  total_messages: number;

  // New 2026-06-09 — v_branch_chat_list extended
  branch_id: number;
  // New 2026-08-03 (mig 973) — branch code + name of the contract's branch.
  // Rendered only for multi-branch users (company/holding) so they can tell
  // which สาขา a chat belongs to; branch users see one branch, so it's hidden.
  branch_code: string | null;
  branch_name: string | null;
  chat_status: ChatStatus | null;
  chat_status_set_by_user_id: number | null;
  chat_status_set_by_username: string | null;
  chat_status_set_at: string | null;
  chat_status_note: string | null;
  pinned_note: string | null;
  pinned_note_by_user_id: number | null;
  pinned_note_by_username: string | null;
  pinned_note_at: string | null;

  // New 2026-07-22 — contract state (mig 839). Codes only; tolerate unknowns.
  // Use contract_can_receive_payment directly; never derive it from state.
  contract_state: string | null;
  contract_state_scope: ContractStateScope | string | null;
  contract_can_receive_payment: boolean | null;

  // New 2026-07-22 — all lessees on the contract (mig 843), PRIMARY first.
  customers: ChatListCustomer[] | null;

  /** mig 1410, fund-company users only: the shop is in a customer-service
   *  team I'm in, or I hold the contract as its collector. null = the user is
   *  not fund staff, and there is no "mine" view at all. Never re-derive it. */
  is_mine?: boolean | null;

  /** The collector holding the contract (§5b). null = nobody. Holding ≠ overdue:
   *  the job stays with them after the customer pays, so never read arrears from it. */
  collector_user_id?: number | null;
  collector_name?: string | null;

  // Customer situation flag (mig 1652, owner 11-11) — every row has one, green included.
  // situation_code alone decides the colour (src/lib/situation.ts); the rest fill the
  // detail box behind the flag. null = the contract no longer collects.
  situation_code?: string | null;
  /** Oldest unpaid installment (past-due ones included): "next due" on a current row,
   *  "overdue since" on an overdue one. */
  next_due_date?: string | null;
  next_due_amount?: number | null;
  overdue_count?: number | null;
  overdue_days?: number | null;
  overdue_amount?: number | null;
  last_payment_date?: string | null;
  appointment_date?: string | null;
  /** An ACTIVE appointment exists (appointment_date is its day) — the chat's
   *  appointment button label. Stays true after the customer pays; never read
   *  "is it due" from it — that is promise_state. */
  has_appointment?: boolean | null;
  appointment_note?: string | null;
  /** mig 1982a: the ACTIVE appointment's id, time ("HH:MM", null = untimed) and
   *  reminder (scope null = no appointment). */
  appointment_id?: number | null;
  appointment_time?: string | null;
  appointment_remind_scope?: 'NONE' | 'SELF' | 'TEAM' | null;
  appointment_remind_time?: string | null;
  appointment_reminded?: boolean | null;

  // Promise on the row (mig 1853, UI 66 §5b). The DB decides the state and the
  // day counts; the screen only words them. null state = nothing to show (also
  // when the due installment is already paid). Never recomputed from dates.
  promise_state?: 'UPCOMING' | 'TODAY' | 'PAST' | null;
  promise_date?: string | null;
  /** UPCOMING ≥ 1 · TODAY 0 · PAST null. Can run to hundreds — never cut. */
  promise_days_left?: number | null;
  /** PAST ≥ 1 · otherwise null. */
  promise_days_past?: number | null;
  promise_note?: string | null;
  /** A slip awaiting review covers what is owed → "มีสลิปรอตรวจ" beside the promise. */
  promise_slip_waiting?: boolean | null;

  /** true = an installment is past due and not fully paid → the row shows
   *  "ค้าง N งวด · D วัน · ฿X" (owner 11-15, UI 66 §5b). null = not collecting.
   *  The only gate for that line — never situation_code or overdue_days
   *  (a paused contract can be overdue under a grey flag). */
  is_overdue?: boolean | null;

  // awaiting_staff_reply (mig 1636) is still in the view but not read: the
  // "ยังไม่ได้ตอบ" badge it drove was removed (owner 11-09) — chat_status is the signal.

  /** FE-only, never from the view. True for a search hit that has no chat row
   *  yet — the contract exists but nobody has ever messaged about it. Opening
   *  one gives an empty room to send the first message, which is exactly what
   *  collectors search for. See UI_FEEDBACK/2026-08-07_NOTICE_chat_search_use_rpc_not_view_filter.md */
  is_stub?: boolean;
}

export interface ChatMessage {
  id: number;
  contract_id: number;
  sender_type: ChatSenderType;
  sender_id: number | null;
  sender_name: string | null;
  message_type: ChatMessageType;
  message_text: string | null;
  media_id: number | null;
  media_url: string | null;
  media_url_sm?: string | null;
  is_read: boolean;
  read_at: string | null;
  created_at: string;

  // New 2026-07-22 (mig 843) — lessee role of the sender. null for STAFF.
  sender_role?: LesseeRole | string | null;

  // New 2026-08-03 (mig 973) — branch of the contract this chat rides on.
  // Same value on every row of a contract; used for the thread-header สาขา line.
  branch_id?: number | null;
  branch_code?: string | null;
  branch_name?: string | null;

  // Edit / unsend / reply-with-quote (mig 1983–1986, WO 2026-12-12 _1983).
  // can_edit / can_unsend are the ONLY gate for the Edit / Unsend menu items:
  // the backend decides from owner, role, time window and the company switch.
  // Never recomputed from time, role or sender on the screen.
  is_edited?: boolean;
  edited_at?: string | null;
  /** null in the view = never edited (the RPCs say 0) — treat both alike. */
  edit_count?: number | null;
  /** The view still returns message_text / media_url of an unsent row, so staff
   *  can look; the screen hides them behind the "unsent" bubble until pressed. */
  is_unsent?: boolean;
  unsent_at?: string | null;
  unsent_by?: number | null;
  unsent_by_name?: string | null;
  changed_at?: string | null;
  reply_to_id?: number | null;
  reply_to?: ChatReplyTo | null;
  can_edit?: boolean;
  can_unsend?: boolean;

  /** WO 2053 (mig 2053): which phone a CUSTOMER message came from. null = draw nothing
   *  (switch off, staff message). See components/appDevice/AppDeviceBadge. */
  app_device_result?: string | null;
  app_device_asset?: string | null;
  /** mig 2058: the asset's id, for the link. null = the code is plain text. */
  app_device_asset_id?: number | null;

  /** WO 2026-12-16 §4: null = an ordinary message · a shortcut code (staff) ·
   *  PHOTO_BATCH (customer). One this screen doesn't know is drawn as plain text. */
  action_kind?: string | null;
  /** The words staff typed with a shortcut. */
  action_note?: string | null;
  photo_batch?: ChatPhotoBatch | null;
}

/** Photos one person took with the NNF App camera. The card grows: a photo within an hour of
 *  that person's last one joins it while nothing else was said (PHOTO_ADDED). */
export interface ChatPhotoBatch {
  count: number;
  first_at: string;
  last_at: string;
  taken_by_customer_id: number;
  taken_by_role: LesseeRole | string | null;
  /** iOS says at least one photo's location was simulated. Staff judge; never hide a photo. */
  any_location_simulated: boolean | null;
  photos: ChatBatchPhoto[];
}

export interface ChatBatchPhoto {
  photo_id: number;
  media_id: number;
  lg: string | null;
  /** May be missing → use lg. Its file number differs from lg's: never derive one from the other. */
  sm: string | null;
  received_at: string;
  camera: 'BACK' | 'FRONT' | string | null;
  accuracy_m: number | null;
  /** null = iOS didn't say. */
  location_simulated: boolean | null;
  app_device_result?: string | null;
  app_device_asset?: string | null;
  app_device_asset_id?: number | null;
}

/** v_branch_chat_messages.reply_to (mig 1985a): the quoted message as it is now. */
export interface ChatReplyTo {
  id: number;
  sender_type: ChatSenderType;
  /** Staff user id or customer id; null = the system's automatic message. */
  sender_id: number | null;
  sender_name: string | null;
  message_type: ChatMessageType;
  /** First 120 characters, cut without a flag (image: its caption, or null). */
  preview: string | null;
  media_url: string | null;
  media_url_sm: string | null;
  is_unsent: boolean;
}

/** fn_chat_message_history → data (mig 1983). Revisions oldest first. */
export interface ChatMessageRevision {
  rev_no: number;
  kind: 'EDIT' | 'UNSEND';
  old_text: string | null;
  new_text: string | null;
  actor_user_id: number | null;
  actor_name: string | null;
  created_at: string;
}

export interface ChatMessageHistory {
  message_id: number;
  contract_id: number;
  sender_type: ChatSenderType;
  sender_id: number | null;
  sender_name: string | null;
  message_type: ChatMessageType;
  /** For an unsent message: what it said (= old_text of the UNSEND revision). */
  current_text: string | null;
  created_at: string;
  is_edited: boolean;
  edited_at: string | null;
  edit_count: number | null;
  is_unsent: boolean;
  unsent_at: string | null;
  unsent_by: number | null;
  unsent_by_name: string | null;
  revisions: ChatMessageRevision[];
}

export interface ChatThreadStatusLogRow {
  log_id: number;
  contract_id: number;
  contract_code: string | null;
  event_kind: 'STATUS_CHANGE' | 'NOTE_CHANGE';
  from_status: ChatStatus | null;
  to_status: ChatStatus | null;
  from_note: string | null;
  to_note: string | null;
  changed_by_user_id: number | null;
  changed_by_username: string | null;
  changed_by_kind: 'STAFF' | 'SYSTEM';
  note: string | null;
  changed_at: string;
}
