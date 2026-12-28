import { Fragment, useMemo, useRef, useState, type ReactNode } from 'react';
import { useMdmEnabled } from '../hooks/useMdmEnabled';
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import i18n from 'i18next';
import { Badge, PopOver, Tooltip } from 'tsp-form';
import {
  Bell, MessageSquare, FileText, CreditCard, AlertTriangle, CheckCheck,
  ClipboardCheck, Info, PhoneMissed,
} from 'lucide-react';
import clsx from 'clsx';
import { apiClient } from '../lib/api';
import { formatDateTime, formatEntityCode } from '../lib/format';
import { approvalPath } from '../lib/approvalLinks';
import { usePartnerCaseReturnReasons } from '../pages/partner-cases/usePartnerCases';
import { useSettlementReturnReasons } from '../pages/partner-settlement/usePartnerSettlement';
import { CALL_TEAM_PATH, forAccountText } from '../voice-call/voiceCall';
import { useVoiceCall } from '../voice-call/CallProvider';
import type { Me } from '../voice-call/types';
import { Baht } from './Baht';

// ── Types ───────────────────────────────────────────────────────────────────

type NotifCategory = 'contract' | 'chat' | 'payment' | 'approval' | 'system';

export type NotificationRow = {
  notification_id: number;
  event_type: string;
  // Top-level variant discriminator (mig 27). NULL until Phase A2 wires
  // producers — fall back to plain event_type when missing.
  event_variant: string | null;
  category: NotifCategory | string;
  // title/body/deeplink kept until Phase B; we ignore them on in-app rendering.
  title: string | null;
  body: string | null;
  payload: {
    contract_id?: number;
    contract_code?: string;        // canonical, always formatted (mig 27)
    customer_full_name?: string;   // canonical (mig 27)
    signing_id?: number;
    new_lessee_name?: string;
    bill_code?: string;
    amount?: number | string;
    staff_name?: string;
    // Buyback approval (PART_022 mig 100) — routes to /admin/approvals.
    // Purchase PO approval (mig 1533) — routes to the PO by po_id.
    po_id?: number;
    po_type?: string;
    po_code?: string;
    // Sell-out approval (mig 553): the request's code, beside amount + branch_name.
    request_id?: number;
    code?: string;
    branch_name?: string;
    requested_by_name?: string;
    // ABM enrollment OTP relay (UI_SUMMARY/137). otp_code is empty when the
    // SMS couldn't be parsed — the title must still render.
    otp_code?: string;
    login_email?: string;
    // Bank SMS forwarded by a company phone (UI_SUMMARY/154 §5). purpose is the
    // title; sms_text is the whole message and is what the row shows — the
    // server-rendered body can lose a line shaped like "xxx:" with nothing after.
    message_id?: number;
    source_id?: number;
    purpose?: string;
    source_label?: string;
    sms_text?: string;
    // Silent device became work (UI_SUMMARY 163 §3) / device stuck in Lost Mode (164 §4).
    episode_id?: number;
    level_hours?: number;
    silent_days?: number;
    asset_id?: number;
    reason_code?: string;
    // A shop took its device out of stock / put it back (mig 2096), with
    // asset_id, branch_name, reason_code and reason_text beside these.
    asset_code?: string;
    product_name?: string;
    reason_text_en?: string;
    todo_text?: string;
    todo_text_en?: string;
    elapsed?: string;
    elapsed_en?: string;
    // Shop credit request (mig 1449). reason_text is "reason name — note",
    // only on a returned request.
    case_id?: number;
    reason_text?: string;
    // Shop close-out request (mig 1471). net_amount_text only on a submit;
    // the return reason + note only on a return.
    settlement_id?: number;
    /** Device buyback events (mig 2020). */
    return_id?: number;
    return_code?: string;
    /** Comma-grouped, no ".00" — the amount line under the title. */
    buyback_amount_text?: string;
    /** The fund account the shop transfers to, as one line ("-" before it is set). */
    pay_to_text?: string;
    /** The day the shop says it transferred (YYYY-MM-DD); on shop_paid only. */
    shop_paid_date?: string | null;
    settlement_code?: string;
    net_amount_text?: string;
    // On a return (case or close-out). The name is Thai only — label the
    // code from the reason list instead, so the screen language holds.
    return_reason_code?: string;
    return_reason_name?: string;
    return_note?: string;
    // Free text the shop typed when it withdrew a request (mig 1501).
    withdraw_reason?: string;
    // The contract state that cancelled a close-out (mig 1528): VOIDED,
    // TERMINATED, EXPIRED or CANCELLED.
    contract_state?: string;
    // A colleague's call nobody picked up (UI_SUMMARY/175): the caller's calling name.
    call_uid?: string;
    caller_user_id?: number;
    caller_name?: string;
    /** voice_call_missed_staff: the account that was called (mig 1901). */
    for_user_id?: number;
    // A sale discount over the ceiling (mig 1884): request_id, contract_id,
    // contract_code, branch_name and requested_by_name above, plus these.
    // reason_text (above) carries the refusal reason.
    discount_percent?: number;
    max_discount_percent?: number;
    requested_reason?: string;
    // Payment appointment reminder (mig 1970/1972a): kind PROMISE_DUE groups both
    // events; promise_time is missing on the untimed one.
    kind?: string;
    appointment_id?: number;
    promise_date?: string;
    promise_time?: string;
    remind_time?: string;
    // My own reminder came due (mig 1992a, event contract_staff_reminder_due): kind
    // STAFF_REMINDER. Values as of when it fired. `note` is the whole note — the
    // server's body can drop a line ending in ":" (WO §5); missing = no note.
    reminder_id?: number;
    reminder_kind?: string;
    kind_name_th?: string;
    kind_name_en?: string;
    note?: string;
    note_line?: string;
    remind_at?: string;
    customer_id?: number;
    branch_id?: number;
    deeplink?: string;
  } | null;
  contract_ids: number[] | null;
  created_at: string;
  is_read: boolean;
  /** false = must stay on screen until the user presses it (mig 1502,
   *  UI_SUMMARY/153). Read it directly — never derive it from severity. */
  dismissible?: boolean;
  /** What the card is about, for its icon and stripe (WO 1969 §5.3). */
  severity?: string | null;
  icon_hint?: string | null;
  sound_hint?: string | null;
};

export type ListResponse = {
  items: NotificationRow[];
  total: number;
  limit: number;
  offset: number;
};

// ── Helpers ─────────────────────────────────────────────────────────────────

function relativeTime(t: ReturnType<typeof useTranslation>['t'], iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const diffMin = Math.floor((Date.now() - then) / 60_000);
  if (diffMin < 1) return t('notifCenter.time.justNow');
  if (diffMin < 60) return t('notifCenter.time.minAgo', { n: diffMin });
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return t('notifCenter.time.hrAgo', { n: diffHr });
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return t('notifCenter.time.dayAgo', { n: diffDay });
  const diffWk = Math.floor(diffDay / 7);
  return t('notifCenter.time.weekAgo', { n: diffWk });
}

// Map event_type to category for tab filtering + icon. The BE `category` field
// is unreliable (chat_status_attention currently ships as `system`).
export function resolveCategory(evt: string, fallback: string): NotifCategory | string {
  if (evt.startsWith('chat_')) return 'chat';
  if (evt.startsWith('signing_') || evt.startsWith('bind_') || evt.startsWith('contract_')) return 'contract';
  if (evt.startsWith('bill_') || evt === 'slip_uploaded') return 'payment';
  if (evt.endsWith('_approval_required_staff') || evt.startsWith('negotiation_') || evt.startsWith('buyback_') || evt.startsWith('partner_case_') || evt.startsWith('partner_settlement_')) return 'approval';
  return fallback;
}

function iconFor(category: string, eventType: string) {
  if (eventType === 'voice_call_missed_staff') return <PhoneMissed size={14} />;
  switch (category) {
    case 'contract': return <FileText size={14} />;
    case 'chat':     return <MessageSquare size={14} />;
    case 'payment': return <CreditCard size={14} />;
    case 'approval': return <ClipboardCheck size={14} />;
    // Informational system events (e.g. ABM OTP) — a warning triangle would
    // overstate them, so only genuinely unknown rows keep it.
    case 'system':   return <Info size={14} />;
    default:         return <AlertTriangle size={14} />;
  }
}

// BE canonical fields (mig 27): contract_code is always formatted via
// sale.format_business_code; customer_full_name is the canonical name.
export function contractCodeOf(row: NotificationRow): string | null {
  return row.payload?.contract_code ?? null;
}

export function customerNameOf(row: NotificationRow): string | null {
  return row.payload?.customer_full_name ?? null;
}

const SHOP_STOCK_EVENTS = new Set(['partner_asset_exit_staff', 'partner_asset_return_staff']);

// FE owns deeplinks. event_type + payload → route.
export function deeplinkFor(row: NotificationRow): string | null {
  const evt = row.event_type;
  // Buyback approval (PART_022 mig 100) — no contract_id; the approval lives on
  // the Approvals page, opened on that request (its id is the po_id).
  // Routed before the contract_id guard below.
  if (evt === 'buyback_approval_required_staff' || row.payload?.po_type === 'BUYBACK') {
    const poId = row.payload?.po_id;
    return poId ? approvalPath('BUYBACK', poId) : '/admin/approvals';
  }
  // Sell-out approval (mig 553): opened on that request (its id is the request_id).
  if (evt === 'sell_out_approval_required_staff') {
    const requestId = row.payload?.request_id;
    return requestId ? approvalPath('ASSET_SELL_OUT', requestId) : '/admin/approvals';
  }
  // A branch's purchase PO waiting for the company (mig 1533): the PO itself,
  // where the approve button is.
  if (evt === 'po_approval_required_staff') {
    const poId = row.payload?.po_id;
    return poId ? `/admin/inventory/po/${poId}` : '/admin/approvals';
  }
  // A sale discount over the ceiling (work order 2026-12-04): the approver
  // lands on the request; the requester lands on the contract's price step,
  // where the result shows and the next step is.
  if (evt === 'negotiation_submitted_staff') {
    const requestId = row.payload?.request_id;
    return requestId ? approvalPath('NEGOTIATION', requestId) : '/admin/approvals';
  }
  if ((evt === 'negotiation_approved_staff' || evt === 'negotiation_rejected_staff') && row.payload?.contract_id) {
    return `/admin/contracts/new/${row.payload.contract_id}?panel=productPlan`;
  }
  // ABM enrollment OTP — not contract-related; the full SMS lives on the
  // ABM account OTP screen (UI_SUMMARY/137).
  if (evt === 'abm_otp_received') return '/admin/company/abm-otp';
  // A personal reminder came due (WO 1992): the contract's contact tab, where
  // the reminder box and the log form are.
  if (row.payload?.kind === 'STAFF_REMINDER' && row.payload?.contract_id) {
    return `/admin/contracts/search/${row.payload.contract_id}?tab=contact`;
  }
  // A missed call from a colleague: where it can be returned.
  if (evt === 'voice_call_missed_staff') return CALL_TEAM_PATH;
  // A silent device became work (UI_SUMMARY 163 §3): the console, on that row.
  if (evt === 'silent_device_task_staff') {
    const eid = row.payload?.episode_id;
    return eid ? `/admin/nnf-extra/silent-watch/${eid}` : '/admin/nnf-extra/silent-watch';
  }
  // A device stuck in Lost Mode (164 §4): the board, that device marked.
  if (evt === 'lost_mode_stuck_staff') {
    const aid = row.payload?.asset_id;
    return aid ? `/admin/nnf-extra/lost-mode-stuck?asset=${aid}` : '/admin/nnf-extra/lost-mode-stuck';
  }
  // A shop's device left its stock or came back (mig 2096): that device's MDM tab,
  // where the fund releases it.
  if (SHOP_STOCK_EVENTS.has(evt)) {
    const aid = row.payload?.asset_id;
    return aid ? `/admin/inventory/assets/${aid}?tab=mdm` : null;
  }
  // Bank SMS: the inbox, already filtered to the phone that sent it.
  if (evt === 'sms_received') {
    const sid = row.payload?.source_id;
    return `/admin/company/sms-relay?tab=inbox${sid ? `&source=${sid}` : ''}`;
  }
  // Shop credit request (mig 1449): the credit desk lands on the case itself;
  // the shop lands on the contract in the stage it has just moved to.
  if (evt === 'partner_case_submitted_staff' && row.payload?.case_id) {
    return `/admin/partner-cases/${row.payload.case_id}`;
  }
  const pcid = row.payload?.contract_id;
  if (evt === 'partner_case_approved_staff' && pcid) return `/admin/contracts/pending-payment/${pcid}`;
  // Approved with adjustments (mig 1474): same stage — the acknowledge button is on that contract's card.
  if (evt === 'partner_case_approved_adjusted_staff' && pcid) return `/admin/contracts/pending-payment/${pcid}`;
  if (evt === 'partner_case_returned_staff' && pcid) return `/admin/contracts/approval-returned/${pcid}`;
  // Shop close-out (mig 1471): fund finance lands on the request to review it;
  // the shop lands on the contract in its close-out menu, where it fixes and resubmits.
  if (evt === 'partner_settlement_submitted_staff' && row.payload?.settlement_id) {
    return `/admin/partner-settlements/${row.payload.settlement_id}`;
  }
  if (evt === 'partner_settlement_returned_staff' && pcid) return `/admin/contracts/settlement-close/${pcid}`;
  // Device buyback (mig 2020): the shop lands on its buyback menu tab; the
  // fund lands on the return, where the confirm button is.
  // Shop: the Device buyback menu, opened on that return when the payload names it.
  if (evt === 'partner_buyback_issued_staff' || evt === 'partner_buyback_confirmed_staff') {
    const tab = evt === 'partner_buyback_issued_staff' ? 'WAITING' : 'PAID';
    const rid = row.payload?.return_id;
    return rid ? `/admin/contracts/buybacks/${rid}?tab=${tab}` : `/admin/contracts/buybacks?tab=${tab}`;
  }
  if (evt === 'partner_buyback_shop_paid_staff' && row.payload?.return_id) {
    return `/admin/partner-returns/${row.payload.return_id}`;
  }
  const cid = row.payload?.contract_id ?? row.contract_ids?.[0];
  if (!cid) return null;
  if (evt.startsWith('chat_')) return `/admin/chat?contract=${cid}`;
  if (evt.startsWith('signing_')) return `/admin/contracts/search/${cid}?tab=signing`;
  // A payment appointment coming up (WO 1969 §5.3): the contact tab, where the call
  // is made and logged.
  if (evt.startsWith('contract_promise_')) return `/admin/contracts/search/${cid}?tab=contact`;
  if (evt.startsWith('bill_') || evt === 'slip_uploaded') return `/admin/contracts/search/${cid}?tab=money`;
  return `/admin/contracts/search/${cid}`;
}

// Events that are not about a contract, so the "customer · contract code"
// subtitle never applies to them even though the FE does have a title template.
// The two device-watch events name the contract in their title already.
const NON_CONTRACT_EVENTS = new Set(['abm_otp_received', 'sms_received', 'silent_device_task_staff', 'lost_mode_stuck_staff', 'voice_call_missed_staff', ...SHOP_STOCK_EVENTS]);

// These open an MDM page (hidden for a company without MDM).
const MDM_EVENTS = new Set(['abm_otp_received', 'silent_device_task_staff', 'lost_mode_stuck_staff', ...SHOP_STOCK_EVENTS]);

// True when the contract-shaped subtitle (customer · contract code) applies.
// Events with no FE template at all, and events known not to concern a
// contract, render the feed's server-side body instead — see
// subtitleFallbackOf. Without this, they show two empty [placeholders].
function usesContractSubtitle(row: NotificationRow, t: ReturnType<typeof useTranslation>['t']): boolean {
  const evt = row.event_type;
  if (NON_CONTRACT_EVENTS.has(evt)) return false;
  if (row.event_variant && t(`notifCenter.event.${evt}.${row.event_variant}`, { defaultValue: '' })) {
    return true;
  }
  return !!t(`notifCenter.event.${evt}`, { defaultValue: '' });
}

// Title resolution. Prefers top-level row.event_variant (mig 27); falls back
// to event_type alone. Until Phase A2 wires producers, event_variant is NULL
// for every row and the title falls back to the per-event default.
//
// Last resort is the feed's own `title`, which the server renders in the
// recipient's language for EVERY event — only if that is missing too do we
// show the raw event_type. Without this, any event the FE doesn't know about
// (e.g. abm_otp_received) renders its internal name to the user.
export function titleFor(row: NotificationRow, t: ReturnType<typeof useTranslation>['t']): string {
  const evt = row.event_type;
  // ABM OTP: the code is only meaningful next to the account it belongs to —
  // several people can be enrolling at once (UI_SUMMARY/137 §4). A missing
  // code still renders; the user reads the full SMS on the OTP screen.
  if (evt === 'abm_otp_received') {
    const code = row.payload?.otp_code?.trim();
    return code
      ? t('notifCenter.event.abm_otp_received', { code })
      : t('notifCenter.event.abm_otp_received_nocode');
  }
  // Silent device / stuck Lost Mode: the contract and how long, from the payload.
  if (evt === 'silent_device_task_staff') {
    return t('notifCenter.event.silent_device_task_staff', {
      days: row.payload?.silent_days ?? '?', code: row.payload?.contract_code ?? '',
    });
  }
  if (evt === 'lost_mode_stuck_staff') {
    const elapsed = (i18n.language === 'th' ? row.payload?.elapsed : row.payload?.elapsed_en) ?? row.payload?.elapsed ?? '';
    return t('notifCenter.event.lost_mode_stuck_staff', { elapsed, code: row.payload?.contract_code ?? '' });
  }
  // Payment appointment reminder (WO 1969 §5.3): the screen's own words, in the
  // screen's language; no time in the payload → the untimed wording, never "{{time}}".
  if (evt === 'contract_promise_due_staff' || evt === 'contract_promise_today_staff') {
    const time = row.payload?.promise_time;
    return time
      ? t('notifCenter.event.contract_promise_due_staff', { time })
      : t('notifCenter.event.contract_promise_today_staff');
  }
  // My own reminder (mig 1992a): "ถึงเวลา: <kind>" in the screen's language, the kind
  // name from the payload (a kind switched off since still has its name).
  if (row.payload?.kind === 'STAFF_REMINDER' || evt === 'contract_staff_reminder_due') {
    const p = row.payload;
    const kind = (i18n.language === 'th' ? p?.kind_name_th : p?.kind_name_en || p?.kind_name_th) || p?.reminder_kind;
    if (kind) return t('notifCenter.event.contract_staff_reminder_due', { kind });
    return row.title || evt;
  }
  // Bank SMS: the admin's own words for that phone, as it was when sent.
  if (evt === 'sms_received') {
    return row.payload?.purpose?.trim() || row.title || evt;
  }
  if (row.event_variant) {
    const k = `notifCenter.event.${evt}.${row.event_variant}`;
    const hit = t(k, { defaultValue: '' });
    if (hit) return hit;
  }
  return t(`notifCenter.event.${evt}`, { defaultValue: '' }) || row.title || evt;
}

// Subtitle for events with no FE template. The contract-shaped subtitle
// (customer · contract code) is meaningless for events that aren't about a
// contract — it renders as two empty [placeholders]. The feed's `body` is
// server-rendered per event and per language, so it always says something true.
function subtitleFallbackOf(row: NotificationRow, t: ReturnType<typeof useTranslation>['t'], callMe?: Me): string | null {
  // A missed call: who called, under the name colleagues know — and which of
  // this person's linked accounts they called, when not this one (mig 1901).
  const caller = row.event_type === 'voice_call_missed_staff' ? row.payload?.caller_name?.trim() : null;
  if (caller) {
    const text = t('notifCenter.missedCallFrom', { name: caller });
    const forId = Number(row.payload?.for_user_id);
    if (!forId || !callMe || forId === callMe.user_id) return text;
    return `${text} (${forAccountText(t, callMe.stand_ins?.find(s => s.user_id === forId))})`;
  }
  // ABM OTP: the account the code belongs to. Prefer the payload field over
  // the feed body so the pairing holds even if the body wording changes.
  if (row.event_type === 'abm_otp_received') {
    return row.payload?.login_email?.trim() || row.body?.trim() || null;
  }
  return row.body?.trim() || null;
}

// An approval request that isn't about a contract (buyback, sell-out): its
// code, branch and amount — the same line the list shows under the title.
export function approvalLineOf(row: NotificationRow): ReactNode {
  const p = row.payload;
  // A shop's stock move: which device. The shop's name is on the detail line.
  if (SHOP_STOCK_EVENTS.has(row.event_type)) {
    return (
      <>
        {p?.asset_code && <span className="entity-code text-primary-fg">{formatEntityCode(p.asset_code)}</span>}
        {p?.asset_code && p?.product_name && ' · '}
        {p?.product_name}
      </>
    );
  }
  const code = (p?.po_code || p?.code)?.trim();
  const branch = p?.branch_name?.trim();
  const parts: ReactNode[] = [code && <span className="entity-code">{code}</span>, branch].filter(Boolean);
  if (p?.amount != null) parts.push(<Baht value={Number(p.amount)} />);
  return parts.length ? parts.map((x, i) => <Fragment key={i}>{i > 0 && ' · '}{x}</Fragment>) : null;
}

// Visible placeholder for a missing payload field. Renders "[field_name]" with
// a tooltip explaining what's missing. Style is muted-warning so the gap is
// obvious but not alarming.
function MissingField({ field }: { field: string }) {
  const { t } = useTranslation();
  return (
    <Tooltip content={t('notifCenter.missingFieldTooltip', { field })}>
      <span className="text-[11px] text-warning bg-warning-soft rounded px-1 py-0 inline-flex items-center align-middle border border-warning/30">
        [{field}]
      </span>
    </Tooltip>
  );
}

// One row of the list. A real link when it leads somewhere, so ctrl/middle
// click opens it in a new tab; a plain click marks it read and closes the list.
function RowShell({ to, onOpen, children }: {
  to: string | null;
  onOpen: (newTab: boolean) => void;
  children: React.ReactNode;
}) {
  const cls = 'block w-full text-left px-3 py-2.5 transition-colors border-b border-line/60 last:border-b-0 no-underline text-inherit';
  if (!to) return <div className={cls}>{children}</div>;
  return (
    <Link
      to={to}
      className={clsx(cls, 'hover:bg-item-hover-bg cursor-pointer')}
      onClick={(e) => onOpen(e.ctrlKey || e.metaKey || e.shiftKey)}
      onAuxClick={(e) => { if (e.button === 1) onOpen(true); }}
    >
      {children}
    </Link>
  );
}

/** Send-back reason code → its name in the screen language, or null while the list loads. */
export type ReasonName = (kind: 'case' | 'settlement', code: string) => string | null;

const CASE_RETURNED = 'partner_case_returned_staff';
const SETTLEMENT_RETURNED = 'partner_settlement_returned_staff';

/** Names the send-back reasons on these rows. The lists load only when a
 *  returned notice is among them. */
export function useReasonName(rows: NotificationRow[]): ReasonName {
  const { i18n } = useTranslation();
  const caseReasons = usePartnerCaseReturnReasons({ enabled: rows.some(r => r.event_type === CASE_RETURNED) });
  const settlementReasons = useSettlementReturnReasons({ enabled: rows.some(r => r.event_type === SETTLEMENT_RETURNED) });
  return (kind, code) => {
    const hit = (kind === 'case' ? caseReasons : settlementReasons).find(r => r.code === code);
    if (!hit) return null;
    return i18n.language === 'th' ? hit.name_th : (hit.name_en || hit.name_th);
  };
}

// "Reason — note". The payload's own name is Thai only, so it is the fallback
// for a code the list doesn't have (yet).
function returnedLine(row: NotificationRow, kind: 'case' | 'settlement', reasonName?: ReasonName): string | null {
  const code = row.payload?.return_reason_code?.trim();
  const name = (code && reasonName?.(kind, code)) || row.payload?.return_reason_name?.trim() || code;
  return [name, row.payload?.return_note?.trim()].filter(Boolean).join(' — ') || null;
}

// The line under the contract: what to do next, or why it came back. One
// line per event, so the title stays a short name for what happened.
export function detailFor(row: NotificationRow, t: ReturnType<typeof useTranslation>['t'], reasonName?: ReasonName): string | null {
  const net = row.payload?.net_amount_text?.trim();
  switch (row.event_type) {
    case 'partner_case_approved_staff': return t('notifCenter.detail.partner_case_approved_staff');
    case 'partner_case_approved_adjusted_staff': return t('notifCenter.detail.partner_case_approved_adjusted_staff');
    case CASE_RETURNED: return returnedLine(row, 'case', reasonName);
    case 'partner_case_submitted_staff': return row.payload?.branch_name?.trim() || null;
    // What is asked, against what the branch may give, and why.
    case 'negotiation_submitted_staff': {
      const p = row.payload;
      const asked = p?.discount_percent != null && p?.max_discount_percent != null
        ? t('notifCenter.detail.negotiation_submitted_staff', {
            pct: Number(p.discount_percent).toFixed(1), max: Number(p.max_discount_percent),
          })
        : null;
      return [asked, p?.requested_by_name?.trim(), p?.requested_reason?.trim()].filter(Boolean).join(' · ') || null;
    }
    // Which shop, why, and what the fund has to do; putting back asks nothing.
    case 'partner_asset_exit_staff': {
      const p = row.payload;
      const en = i18n.language !== 'th';
      return [p?.branch_name, (en && p?.reason_text_en) || p?.reason_text, (en && p?.todo_text_en) || p?.todo_text]
        .map(x => x?.trim()).filter(Boolean).join(' · ') || null;
    }
    case 'partner_asset_return_staff': return row.payload?.branch_name?.trim() || null;
    case 'negotiation_rejected_staff': return row.payload?.reason_text?.trim() || null;
    // The fund's desk: which shop, and what it typed when withdrawing.
    case 'partner_case_withdrawn_staff':
      return [row.payload?.branch_name?.trim(), row.payload?.withdraw_reason?.trim()]
        .filter(Boolean).join(' — ') || null;
    case 'partner_settlement_submitted_staff':
    case 'partner_settlement_in_payout_staff':
    case 'partner_settlement_paid_staff':
      return net ? t(`notifCenter.detail.${row.event_type}`, { amount: net }) : null;
    case SETTLEMENT_RETURNED: return returnedLine(row, 'settlement', reasonName);
    // Shop device buyback (mig 2020): the amount, where to transfer it (to the shop) and
    // when the shop says it did (to the fund). The server's own text is one language only;
    // the shop's name is already on the line above in the list.
    case 'partner_buyback_issued_staff':
    case 'partner_buyback_confirmed_staff':
    case 'partner_buyback_shop_paid_staff': {
      const p = row.payload;
      const amount = p?.buyback_amount_text?.trim();
      if (!amount) return null;
      const payTo = p?.pay_to_text?.trim();
      const line = t(`notifCenter.detail.${row.event_type}${row.event_type === 'partner_buyback_issued_staff' && payTo && payTo !== '-' ? '_to' : ''}`, {
        amount, to: payTo, date: p?.shop_paid_date ? formatDateTime(p.shop_paid_date, i18n.language, false) : '—',
      });
      return line;
    }
    // Only ever the system, when the contract ends before the close-out is
    // locked (mig 1250). contract_state (mig 1528) names how it ended; rows
    // sent before that have none and keep the plain line.
    case 'partner_settlement_void_staff': {
      const state = row.payload?.contract_state;
      return state
        ? t('notifCenter.detail.partner_settlement_void_staff_state', { state: t(`contract.state_${state}`, { defaultValue: state }) })
        : t('notifCenter.detail.partner_settlement_void_staff');
    }
    default: return null;
  }
}

// ── Collapse rule ───────────────────────────────────────────────────────────

type DisplayItem =
  | { kind: 'row'; row: NotificationRow }
  | { kind: 'group'; contractId: number; contractDisplay: string | null; customerDisplay: string | null; rows: NotificationRow[] };

// Collapse ≥3 consecutive chat-category rows for the same contract_id.
function collapseRows(items: NotificationRow[]): DisplayItem[] {
  const out: DisplayItem[] = [];
  let i = 0;
  while (i < items.length) {
    const head = items[i];
    const cid = head.payload?.contract_id ?? head.contract_ids?.[0];
    if (resolveCategory(head.event_type, head.category) === 'chat' && cid) {
      let j = i + 1;
      while (
        j < items.length
        && resolveCategory(items[j].event_type, items[j].category) === 'chat'
        && (items[j].payload?.contract_id ?? items[j].contract_ids?.[0]) === cid
      ) j++;
      const span = items.slice(i, j);
      if (span.length >= 3) {
        const contractDisplay = span.map(contractCodeOf).find(Boolean) ?? null;
        const customerDisplay = span.map(customerNameOf).find(Boolean) ?? null;
        out.push({
          kind: 'group',
          contractId: cid,
          contractDisplay,
          customerDisplay,
          rows: span,
        });
        i = j;
        continue;
      }
    }
    out.push({ kind: 'row', row: head });
    i++;
  }
  return out;
}

// ── Component ───────────────────────────────────────────────────────────────

type Props = {
  collapsed: boolean;
  isMobile: boolean;
  unreadCount: number;
};

export function NotificationMenuItem({ collapsed, isMobile, unreadCount }: Props) {
  const { t } = useTranslation();
  const mdmEnabled = useMdmEnabled();
  const { me: callMe } = useVoiceCall();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['notif', 'panel-list'],
    queryFn: () => apiClient.rpc<ListResponse>('fn_staff_list_notifications', {
      p_category: null,
      p_unread_only: false,
      p_limit: 20,
      p_offset: 0,
    }),
    enabled: open,
    refetchOnWindowFocus: true,
    staleTime: 0,
  });

  const markRead = useMutation({
    mutationFn: (id: number) => apiClient.rpc('fn_staff_mark_notification_read', { p_notification_id: id }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notif', 'panel-list'] });
      queryClient.invalidateQueries({ queryKey: ['nav', 'notif-unread-summary'] });
    },
  });

  const markAllRead = useMutation({
    mutationFn: () => apiClient.rpc('fn_staff_mark_all_read', { p_category: null }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['notif', 'panel-list'] });
      queryClient.invalidateQueries({ queryKey: ['nav', 'notif-unread-summary'] });
    },
  });

  // The row's link does the navigating; this marks it read, and closes the
  // list unless it opened in a new tab.
  const openRows = (rows: NotificationRow[], newTab: boolean) => {
    rows.forEach(r => { if (!r.is_read) markRead.mutate(r.notification_id); });
    if (!newTab) setOpen(false);
  };

  const items = useMemo(() => collapseRows(data?.items ?? []), [data?.items]);
  const reasonName = useReasonName(data?.items ?? []);

  const label = unreadCount > 99 ? '99+' : String(unreadCount);
  const showCollapsedDot = collapsed && !isMobile && unreadCount > 0;

  return (
    <>
      <button
        ref={triggerRef}
        className={clsx('side-menu-item', open && 'active')}
        onClick={() => setOpen(o => !o)}
        aria-label={t('nav.notifications')}
      >
        <span className="side-menu-item-icon relative inline-flex">
          <Bell size="1rem" />
          {showCollapsedDot && (
            <span
              className="absolute -top-1.5 -right-2 inline-flex items-center justify-center min-w-[14px] h-[14px] px-1 pt-px rounded-full text-[9px] font-semibold tabular-nums ring-1 ring-bg"
              style={{
                background: 'var(--color-badge-warning-bg, color-mix(in srgb, var(--color-warning) 20%, var(--color-surface)))',
                color: 'var(--color-badge-warning-fg, var(--color-warning-fade, var(--color-warning)))',
              }}
              aria-label={`${label} unread`}
            >
              {label}
            </span>
          )}
        </span>
        {!collapsed && <span className="side-menu-item-label">{t('nav.notifications')}</span>}
        {!collapsed && unreadCount > 0 && <Badge color="warning" size="xs">{label}</Badge>}
      </button>
      <PopOver
        isOpen={open}
        onClose={() => setOpen(false)}
        triggerRef={triggerRef}
        placement="right"
        align="start"
        offset={4}
        minWidth="320px"
        maxWidth="420px"
        maxHeight="70dvh"
      >
        <div className="flex flex-col">
          <div className="px-3 py-2 flex items-center justify-between border-b border-line">
            <span className="text-sm font-semibold">{t('notifCenter.title')}</span>
            <button
              type="button"
              className="text-xs text-primary-fg hover:underline disabled:opacity-50 inline-flex items-center gap-1 bg-transparent border-none p-0 cursor-pointer"
              onClick={() => markAllRead.mutate()}
              disabled={markAllRead.isPending || unreadCount === 0}
            >
              <CheckCheck size={12} />
              {t('notifCenter.markAllRead')}
            </button>
          </div>

          <div className="overflow-y-auto better-scroll" style={{ maxHeight: '52dvh' }}>
            {isLoading && (
              <div className="px-3 py-6 text-sm text-subtle text-center">{t('notifCenter.loading')}</div>
            )}
            {isError && (
              <div className="px-3 py-6 text-sm text-danger text-center">{t('notifCenter.error')}</div>
            )}
            {!isLoading && !isError && items.length === 0 && (
              <div className="px-3 py-8 text-sm text-subtle text-center">{t('notifCenter.empty')}</div>
            )}

            {items.map((item) => {
              if (item.kind === 'group') {
                const anyUnread = item.rows.some(r => !r.is_read);
                const latest = item.rows[0];
                return (
                  <RowShell
                    key={`group-${item.contractId}-${latest.notification_id}`}
                    to={`/admin/chat?contract=${item.contractId}`}
                    onOpen={(newTab) => openRows(item.rows, newTab)}
                  >
                    <div className="flex items-start gap-2">
                      <span className={clsx('mt-1.5 w-1.5 h-1.5 rounded-full shrink-0', anyUnread ? 'bg-primary' : 'bg-line')} />
                      <span className="mt-0.5 text-subtle shrink-0"><MessageSquare size={14} /></span>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className={clsx('text-sm leading-snug truncate min-w-0', anyUnread ? 'text-fg font-medium' : 'text-subtle')}>
                            {t('notifCenter.chatGroupTitle', { n: item.rows.length })}
                          </span>
                          <span className="text-[11px] text-subtle shrink-0 ml-auto tabular-nums">{relativeTime(t, latest.created_at)}</span>
                        </div>
                        <div className="text-xs leading-snug truncate mt-0.5 inline-flex items-center gap-1.5 min-w-0 flex-wrap">
                          {item.customerDisplay ? <span className="text-subtle truncate">{item.customerDisplay}</span> : <MissingField field="customer_full_name" />}
                          <span className="text-subtle">·</span>
                          {item.contractDisplay ? (
                            <span className="entity-code text-primary-fg shrink-0">{item.contractDisplay}</span>
                          ) : (
                            <MissingField field="contract_code" />
                          )}
                        </div>
                      </div>
                    </div>
                  </RowShell>
                );
              }

              const row = item.row;
              const dotClass = row.is_read ? 'bg-line' : 'bg-primary';
              const titleClass = row.is_read ? 'text-subtle' : 'text-fg font-medium';
              const code = contractCodeOf(row);
              const customer = customerNameOf(row);
              const cat = resolveCategory(row.event_type, row.category);
              const title = titleFor(row, t);
              const templated = usesContractSubtitle(row, t);
              const subtitleFallback = subtitleFallbackOf(row, t, callMe);

              // Event-specific extras (composed FE-side from payload fields).
              const extras: React.ReactNode[] = [];
              // Signing variant label — comes from top-level event_variant
              // (mig 27, populated in Phase A2). Until producers wire it,
              // event_variant is NULL and no label renders.
              if (row.event_type.startsWith('signing_') && row.event_variant) {
                const label = t(`notifCenter.signingType.${row.event_variant}`, { defaultValue: '' });
                if (label) extras.push(<span key="sig-type" className="text-subtle">({label})</span>);
              }
              if (row.event_type === 'signing_sealed_primary_swap_staff' && row.payload?.new_lessee_name && row.payload.new_lessee_name !== '-') {
                extras.push(<span key="new-lessee" className="text-subtle truncate">→ {row.payload.new_lessee_name}</span>);
              }
              const actor = row.payload?.staff_name;
              const detail = detailFor(row, t, reasonName);
              // Every message about a contract reads the same: what happened,
              // then whose contract it is, then (if any) what to do next.
              const contractShaped = row.event_type.startsWith('partner_case_') || (templated && cat !== 'approval');

              return (
                <RowShell
                  key={row.notification_id}
                  // The page is gone without MDM; the row stays, or the unread count would never clear.
                  to={!mdmEnabled && MDM_EVENTS.has(row.event_type) ? null : deeplinkFor(row)}
                  onOpen={(newTab) => openRows([row], newTab)}
                >
                  <div className="flex items-start gap-2">
                    <span className={clsx('mt-1.5 w-1.5 h-1.5 rounded-full shrink-0', dotClass)} />
                    <span className="mt-0.5 text-subtle shrink-0">{iconFor(cat, row.event_type)}</span>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={clsx('text-sm leading-snug truncate min-w-0', titleClass)}>
                          {title}
                        </span>
                        <span className="text-[11px] text-subtle shrink-0 ml-auto tabular-nums">
                          {relativeTime(t, row.created_at)}
                        </span>
                      </div>
                      {contractShaped ? (
                        <div className="text-xs leading-snug truncate mt-0.5 inline-flex items-center gap-1.5 min-w-0 max-w-full">
                          {customer ? <span className="text-subtle truncate">{customer}</span> : <MissingField field="customer_full_name" />}
                          <span className="text-subtle">·</span>
                          {code ? <span className="entity-code text-primary-fg shrink-0">{code}</span> : <MissingField field="contract_code" />}
                          {extras}
                        </div>
                      ) : SHOP_STOCK_EVENTS.has(row.event_type) ? (
                        <div className="text-xs leading-snug truncate mt-0.5 text-subtle min-w-0">{approvalLineOf(row)}</div>
                      ) : cat === 'approval' ? (
                        <div className="text-xs leading-snug truncate mt-0.5 inline-flex items-center gap-1.5 min-w-0 flex-wrap">
                          {(row.payload?.po_code || row.payload?.code) && <span className="entity-code text-primary-fg truncate">{row.payload.po_code || row.payload.code}</span>}
                          {row.event_type.startsWith('negotiation_') && code && <span className="entity-code text-primary-fg shrink-0">{code}</span>}
                          {row.payload?.return_code && (
                            <><span className="entity-code text-primary-fg shrink-0">{row.payload.return_code}</span>
                              {code && <><span className="text-subtle">·</span><span className="entity-code text-subtle truncate">{code}</span></>}</>
                          )}
                          {row.payload?.settlement_code && (
                            <><span className="entity-code text-primary-fg shrink-0">{row.payload.settlement_code}</span>
                              {code && <><span className="text-subtle">·</span><span className="entity-code text-subtle truncate">{code}</span></>}</>
                          )}
                          {row.payload?.branch_name && (
                            <><span className="text-subtle">·</span><span className="text-subtle truncate">{row.payload.branch_name}</span></>
                          )}
                          {row.payload?.amount != null && (
                            <><span className="text-subtle">·</span><span className="text-subtle tabular-nums shrink-0"><Baht value={Number(row.payload.amount)} /></span></>
                          )}
                        </div>
                      ) : (
                        row.event_type === 'sms_received' ? (
                          // The whole SMS, line breaks kept — never the body.
                          <div className="text-xs leading-snug mt-0.5 text-subtle min-w-0 whitespace-pre-wrap break-words">
                            {row.payload?.sms_text ?? row.body}
                          </div>
                        ) :
                        // No FE template — the contract-shaped subtitle doesn't
                        // apply, so show the server-rendered body (or nothing).
                        subtitleFallback && (
                          <div className="text-xs leading-snug truncate mt-0.5 text-subtle min-w-0">
                            {subtitleFallback}
                          </div>
                        )
                      )}
                      {detail && (
                        <div className="text-xs leading-snug text-subtle mt-0.5 line-clamp-2">{detail}</div>
                      )}
                      {actor && (
                        <div className="text-[11px] text-subtle mt-0.5 truncate">
                          {t('notifCenter.actorBy', { name: actor })}
                        </div>
                      )}
                    </div>
                  </div>
                </RowShell>
              );
            })}
          </div>
        </div>
      </PopOver>
    </>
  );
}
