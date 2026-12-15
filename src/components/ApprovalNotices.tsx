import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { AlarmClock, Banknote, Check, ChevronRight, ClipboardCheck, NotebookPen, Timer, X, XCircle } from 'lucide-react';
import { Button, useSnackbarContext } from 'tsp-form';
import { apiClient } from '../lib/api';
import { wsClient } from '../lib/api/ws';
import { ownCountersChannel } from '../lib/scope';
import { sellRequestPriceLogKey, sellRequestActionsKey } from '../pages/inventory/SellOutActionModals';
import { useAuth } from '../contexts/AuthContext';
import { bangkokNow } from './appointmentReminder';
import {
  NOTICES_CHECK_EVENT, isClosedElsewhere, refreshAfterReminderCard, reminderErrorText, useReminderActions, type ReminderTarget,
} from '../pages/staff-reminder/staffReminderApi';
import { ReminderSnoozeModal } from '../pages/staff-reminder/ReminderModals';
import {
  approvalLineOf, contractCodeOf, customerNameOf, deeplinkFor, detailFor, resolveCategory, titleFor, useReasonName,
  type ListResponse, type NotificationRow,
} from './NotificationMenu';

// Notices someone is waiting on stay on screen until that person presses them
// (owner 2026-10-25, UI_SUMMARY/153): a shop waiting for approval walks away,
// comes back, and the answer is still there — the same for the fund's desk
// when a shop submits or withdraws. It never blocks the page — a cashier
// mid-payment keeps working and deals with it after.
//
// What shows is decided by the unread list alone, every unread notice the
// backend marks `dismissible: false` — including ones from before this page
// opened, and on every reload, until it is acknowledged. The counters push and
// a slow poll only say "look again": push is best-effort (web-push needs a
// per-browser opt-in), so it can never be what puts a card up. Never filter on
// the push's `reason`: the backend sends one push per change per branch,
// labelled with whichever write came first.

const CHECK_DEBOUNCE_MS = 1_500;
const POLL_MS = 60_000;
const MAX_VISIBLE = 3;

/** Stays until pressed. Rows from before mig 1502 carried no flag; for those,
 *  the approval category was the old rule. */
function mustStay(row: NotificationRow): boolean {
  if (row.dismissible != null) return row.dismissible === false;
  return resolveCategory(row.event_type, row.category) === 'approval';
}

/** Which kind of card, read from the row — never from the event name one by one
 *  (WO 1969 §5.3): a payment appointment coming up (payload.kind PROMISE_DUE — not
 *  category "reminder" alone, which also holds the customer's overdue events), my own
 *  reminder come due (payload.kind STAFF_REMINDER, WO 2026-12-13 1992 §5), a money
 *  result, or the approval work that was the only kind before. */
type CardKind = 'promise' | 'staff' | 'money' | 'approval';
function cardKindOf(row: NotificationRow): CardKind {
  if (row.payload?.kind === 'PROMISE_DUE') return 'promise';
  if (row.payload?.kind === 'STAFF_REMINDER') return 'staff';
  if (row.sound_hint === 'money') return 'money';
  return 'approval';
}
const CARD_LOOK: Record<CardKind, { icon: typeof ClipboardCheck; dot: string; stripe: string }> = {
  promise: { icon: AlarmClock, dot: 'bg-warning-soft text-warning-fg', stripe: 'bg-warning' },
  // A note to myself: a notepad, in the colour no other card uses (owner 12-12).
  staff: { icon: NotebookPen, dot: 'bg-info-soft text-info-fg', stripe: 'bg-info' },
  money: { icon: Banknote, dot: 'bg-success-soft text-success-fg', stripe: 'bg-success' },
  approval: { icon: ClipboardCheck, dot: 'bg-primary-soft text-primary-fg', stripe: 'bg-primary' },
};

/** A reminder for an appointment of an earlier day (Bangkok) has nothing left to
 *  do on screen; the bell list still has it (WO 1969 §5.3 item 4). */
function stalePromise(row: NotificationRow): boolean {
  const d = row.payload?.kind === 'PROMISE_DUE' ? row.payload.promise_date : undefined;
  return !!d && d < bangkokNow().date;
}

function contractIdOf(row: NotificationRow): number | null {
  return row.payload?.contract_id ?? row.contract_ids?.[0] ?? null;
}

/** A reminder card's own reminder, for the snooze window (values as of when it fired). */
function reminderTargetOf(row: NotificationRow, lang: string): ReminderTarget | null {
  const p = row.payload;
  if (p?.kind !== 'STAFF_REMINDER' || !p.reminder_id) return null;
  return {
    id: p.reminder_id,
    contract_id: p.contract_id ?? row.contract_ids?.[0] ?? 0,
    contract_code: p.contract_code ?? null,
    customer_full_name: p.customer_full_name ?? null,
    kindName: (lang === 'th' ? p.kind_name_th : p.kind_name_en || p.kind_name_th) || p.reminder_kind || '',
    note: p.note ?? null,
    remind_at: p.remind_at ?? row.created_at,
  };
}

export function ApprovalNotices() {
  const { t, i18n } = useTranslation();
  const { addSnackbar } = useSnackbarContext();
  const reminderActions = useReminderActions();
  // The snooze window of a reminder card. Lives outside the cards: the card hides
  // once the new time is in, and the window must stay for its done step.
  const [snoozing, setSnoozing] = useState<ReminderTarget | null>(null);
  const [busyReminder, setBusyReminder] = useState<number | null>(null);
  const { user, isAuthenticated } = useAuth();
  const queryClient = useQueryClient();
  const location = useLocation();
  // Every unread must-stay notice, newest first, as the backend last said.
  const [pending, setPending] = useState<NotificationRow[]>([]);
  // Pressed here but the acknowledgement may not have landed yet — hidden so a
  // check racing the request doesn't bring the card back.
  const [acked, setAcked] = useState<Set<number>>(() => new Set());

  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const countRef = useRef(0);
  // Notices already handled — a sell-out notice refreshes the approval once, when it first appears.
  const seenRef = useRef<Set<number>>(new Set());

  const channel = ownCountersChannel(user);

  const check = useCallback(async () => {
    let res: ListResponse;
    try {
      res = await apiClient.rpc<ListResponse>('fn_staff_list_notifications', {
        p_category: null,
        p_unread_only: true,
        p_limit: 50,
        p_offset: 0,
      });
    } catch {
      return;
    }
    const rows = (res.items ?? []).filter(r => !r.is_read && mustStay(r) && !stalePromise(r));
    if (rows.length !== countRef.current) {
      countRef.current = rows.length;
      queryClient.invalidateQueries({ queryKey: ['notif', 'panel-list'] });
      queryClient.invalidateQueries({ queryKey: ['nav', 'notif-unread-summary'] });
    }
    // A new sell-out notice (a request submitted, or repriced: mig 1837 sends
    // the approvers a fresh one) → an approval left open on screen shows the
    // new price, history and approve state without a reload.
    const fresh = rows.filter(r => !seenRef.current.has(r.notification_id));
    rows.forEach(r => seenRef.current.add(r.notification_id));
    // My reminder came due → the reminder lists and the badge re-read (WO 1992 §5
    // item 5). Read from the rows, not the cards drawn: the card is held back on the
    // contract's own page, but the badge must still move.
    if (fresh.some(r => r.payload?.kind === 'STAFF_REMINDER')) refreshAfterReminderCard(queryClient);
    const sellOutIds = fresh
      .filter(r => r.event_type === 'sell_out_approval_required_staff')
      .map(r => Number(r.payload?.request_id))
      .filter(id => Number.isFinite(id));
    if (sellOutIds.length > 0) {
      queryClient.invalidateQueries({ queryKey: ['approvals-all'] });
      queryClient.invalidateQueries({ queryKey: ['approvals-one'] });
      for (const id of sellOutIds) {
        queryClient.invalidateQueries({ queryKey: sellRequestPriceLogKey(id) });
        queryClient.invalidateQueries({ queryKey: sellRequestActionsKey(id) });
      }
    }
    setPending(rows);
  }, [queryClient]);

  useEffect(() => {
    if (!isAuthenticated) return;
    void check();
    const poll = setInterval(() => { void check(); }, POLL_MS);
    if (!channel) return () => clearInterval(poll);

    const onEvent = () => {
      if (timerRef.current) return;
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        void check();
      }, CHECK_DEBOUNCE_MS);
    };

    const unsubHello = wsClient.onHello(() => { void check(); });
    const unsubEvent = wsClient.subscribe(channel, onEvent);
    return () => {
      clearInterval(poll);
      unsubHello();
      unsubEvent();
      if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    };
  }, [isAuthenticated, channel, check]);

  // A reminder was done / snoozed / cancelled from a list: its card (closed by the
  // server) goes now, not at the next poll.
  useEffect(() => {
    const onCheck = () => { void check(); };
    window.addEventListener(NOTICES_CHECK_EVENT, onCheck);
    return () => window.removeEventListener(NOTICES_CHECK_EVENT, onCheck);
  }, [check]);

  // Dev only: preview the stack with real rows (DEV rarely has several live
  // requests at once). window.dispatchEvent(new CustomEvent('dev:approval-notices', { detail: rows }))
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const onPreview = (e: Event) => {
      const rows = (e as CustomEvent<NotificationRow[]>).detail ?? [];
      setPending(prev => [...rows, ...prev]);
    };
    window.addEventListener('dev:approval-notices', onPreview);
    return () => window.removeEventListener('dev:approval-notices', onPreview);
  }, []);

  // Logging out (or another user logging in) starts clean.
  useEffect(() => {
    if (!isAuthenticated) { setPending([]); setAcked(new Set()); countRef.current = 0; }
  }, [isAuthenticated]);

  // Someone already looking at that contract sees it change in place; the
  // card waits (still unread) and shows once they leave the page.
  const onScreen = (r: NotificationRow) => {
    const cid = contractIdOf(r);
    return cid != null && new RegExp(`/${cid}(/|$)`).test(location.pathname);
  };
  const live = pending.filter(r => !acked.has(r.notification_id));
  const shown = live.filter(r => !onScreen(r));
  // Only the latest word on a contract shows: "sent back" replaces an earlier
  // "approved" for the same contract instead of contradicting it.
  const notices = shown.filter((r, i) => {
    const cid = contractIdOf(r);
    return cid == null || shown.findIndex(o => contractIdOf(o) === cid) === i;
  });
  const reasonName = useReasonName(notices);

  // Pressing a card (open or ×) is the acknowledgement. It also covers the
  // older notices it replaced for the same contract — the user has seen the
  // latest word, and the earlier one would otherwise come back on reload.
  const acknowledge = (row: NotificationRow) => {
    const cid = contractIdOf(row);
    const ids = cid == null
      ? [row.notification_id]
      : live.filter(r => r.notification_id === row.notification_id || contractIdOf(r) === cid).map(r => r.notification_id);
    setAcked(prev => new Set([...prev, ...ids]));
    Promise.all(ids.map(id => apiClient.rpc('fn_staff_ack_notification', { p_notification_id: id })))
      .then(() => {
        queryClient.invalidateQueries({ queryKey: ['notif', 'panel-list'] });
        queryClient.invalidateQueries({ queryKey: ['nav', 'notif-unread-summary'] });
        void check();
      })
      // Not recorded — let the card come back rather than lose the notice.
      .catch(() => setAcked(prev => { const next = new Set(prev); ids.forEach(id => next.delete(id)); return next; }));
  };

  // A reminder card done or snoozed: the server closes the notice itself — no
  // acknowledgement. Only this card hides (not the contract's others), then look again.
  const hideReminderCard = (row: NotificationRow) => {
    setAcked(prev => new Set([...prev, row.notification_id]));
    void check();
  };
  const markReminderDone = async (row: NotificationRow, target: ReminderTarget) => {
    setBusyReminder(row.notification_id);
    try {
      await reminderActions.done(target.id);
      hideReminderCard(row);
    } catch (err) {
      if (isClosedElsewhere(err)) { reminderActions.refetchQuietly(); hideReminderCard(row); }
      else addSnackbar({
        message: <div className="alert alert-danger"><XCircle size={16} /><span>{reminderErrorText(err, t)}</span></div>,
        type: 'error', duration: 5000,
      });
    } finally {
      setBusyReminder(null);
    }
  };
  const snoozeRowRef = useRef<NotificationRow | null>(null);

  const snoozeModal = (
    <ReminderSnoozeModal
      target={snoozing}
      onClose={() => setSnoozing(null)}
      onSnoozed={() => { if (snoozeRowRef.current) hideReminderCard(snoozeRowRef.current); }}
    />
  );

  const visible = notices.slice(0, MAX_VISIBLE);
  const hidden = notices.length - visible.length;

  // One shape whether or not cards show, so the snooze window stays mounted (and on
  // its done step) after its card has gone.
  return (
    <>
    {notices.length > 0 && <div
      // Below the page header, so its buttons stay reachable; the bottom is
      // worse — that's where a detail panel keeps its action footer.
      className="fixed z-[60] top-16 md:top-[3.25rem] right-3 left-3 md:left-auto md:w-[22rem] flex flex-col gap-2"
      role="region"
      aria-label={t('approvalNotice.region')}
    >
      {visible.map(row => {
        const to = deeplinkFor(row);
        const code = contractCodeOf(row);
        const customer = customerNameOf(row);
        const detail = detailFor(row, t, reasonName);
        const kind = cardKindOf(row);
        const look = CARD_LOOK[kind];
        const Icon = look.icon;
        const reminder = kind === 'staff' ? reminderTargetOf(row, i18n.language) : null;
        const body = (
          <>
            <span className={`flex-none mt-0.5 w-7 h-7 rounded-full ${look.dot} flex items-center justify-center`}>
              <Icon size={14} />
            </span>
            <span className="min-w-0 flex-1 flex flex-col gap-0.5 pr-6">
              <span className="font-medium text-sm">{titleFor(row, t)}</span>
              {(customer || code) ? (
                <span className="text-xs text-subtle truncate">
                  {customer}
                  {customer && code && ' · '}
                  {code && <span className="entity-code">{code}</span>}
                </span>
              ) : approvalLineOf(row) && (
                <span className="text-xs text-subtle truncate">{approvalLineOf(row)}</span>
              )}
              {detail && <span className="text-xs">{detail}</span>}
              {/* The note I wrote myself — from payload.note, never cut from the body (WO 1992 §5). */}
              {kind === 'staff' && row.payload?.note && (
                <span className="text-xs whitespace-pre-wrap break-words line-clamp-4" data-testid="reminder-card-note">{row.payload.note}</span>
              )}
              {to && (
                <span className="mt-1 text-xs font-medium text-primary-fg inline-flex items-center gap-0.5">
                  {t('approvalNotice.open')}
                  <ChevronRight size={12} />
                </span>
              )}
            </span>
          </>
        );
        const cardCls = 'flex gap-3 w-full text-left px-3 py-3 no-underline text-inherit';
        return (
          <div
            key={row.notification_id}
            className="relative rounded-lg border border-line bg-surface-elevated shadow-lg overflow-hidden"
            data-notice-kind={kind}
          >
            {/* The stripe tells the kinds apart at a glance (owner, WO 1969 §5.3). */}
            <span aria-hidden="true" className={`absolute left-0 top-0 bottom-0 w-1 ${look.stripe}`} />
            {to ? (
              <Link
                to={to}
                className={`${cardCls} rounded-lg hover:bg-item-hover-bg`}
                onClick={() => acknowledge(row)}
                onAuxClick={(e) => { if (e.button === 1) acknowledge(row); }}
              >
                {body}
              </Link>
            ) : (
              <div className={cardCls}>{body}</div>
            )}
            {/* Outside the link: no button inside an <a>. */}
            {reminder && (
              <div className="flex items-center justify-end gap-1.5 px-3 pb-2.5 -mt-1" data-testid="reminder-card-actions">
                <Button size="sm" variant="outline" startIcon={<Timer />} disabled={busyReminder === row.notification_id}
                  onClick={() => { snoozeRowRef.current = row; setSnoozing(reminder); }} data-action="REMINDER_SNOOZE">
                  {t('staffReminder.snooze')}
                </Button>
                <Button size="sm" color="primary" startIcon={<Check />} disabled={busyReminder === row.notification_id}
                  onClick={() => void markReminderDone(row, reminder)} data-action="REMINDER_DONE">
                  {t('staffReminder.done')}
                </Button>
              </div>
            )}
            <button
              type="button"
              className="absolute top-2 right-2 w-6 h-6 rounded-md flex items-center justify-center text-subtle hover:bg-item-hover-bg hover:text-fg cursor-pointer"
              aria-label={t('common.dismiss')}
              onClick={() => acknowledge(row)}
            >
              <X size={14} />
            </button>
          </div>
        );
      })}
      {hidden > 0 && (
        <div className="rounded-lg border border-line bg-surface-elevated shadow-lg px-3 py-2 text-xs text-subtle">
          {t('approvalNotice.more', { count: hidden })}
        </div>
      )}
    </div>}
    {snoozeModal}
    </>
  );
}
