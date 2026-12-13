// Staff personal reminder (IMPLEMENT 2026-12-13 staff_personal_reminder_1992, mig 1992a +
// 1993a; UI_SUMMARY/184). A note to myself about a contract, with a time: only the
// person who wrote it ever sees it.
//
// - Kinds, the day ceiling and the note length come from fn_staff_reminder_options,
//   read once per app open (WO §3.1) — none of them is written here.
// - The badge number is ONE store: the query ['staff-reminder','counts'], seeded by
//   the options call at app open and then set from `counts` in every answer (each
//   action, each list read). Never counted from a list, never +1 locally (WO §2).
// - "เลื่อน" is always fn_staff_reminder_snooze (time only); the edit window is the
//   only caller of fn_staff_reminder_update (WO §3.3b).
// - Times go as ISO 8601 with +07:00 (WO §6); the DB cuts them to the minute.
// - OPS.STATE.STAFF_REMINDER_CLOSED (closed from another tab) → refetch quietly.
// - Deal-partner shops are not in this round (the RPCs answer 403): nothing here runs
//   for them.

import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiClient, ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { useAuth } from '../../contexts/AuthContext';

export const MY_REMINDERS_PATH = '/admin/my-reminders';

// ── Types ───────────────────────────────────────────────────────────────────

export interface ReminderCounts { due: number; today: number; open: number }

export interface ReminderKind {
  code: string;
  name_th: string;
  name_en: string;
  is_default: boolean;
  note_required: boolean;
}

export interface ReminderStatusRef { code: string; name_th: string; name_en: string; is_open: boolean }

export interface ReminderOptions {
  kinds: ReminderKind[];
  statuses: ReminderStatusRef[];
  max_days_ahead: number;
  note_max_length: number;
  now: string;
  counts: ReminderCounts;
}

export type ReminderStatus = 'PENDING' | 'DUE' | 'DONE' | 'CANCELLED';
export type ReminderScope = 'OPEN' | 'CLOSED';

export interface StaffReminder {
  id: number;
  contract_id: number;
  contract_code: string | null;
  customer_full_name: string | null;
  contract_state: string | null;
  overdue_days: number | null;
  kind_code: string;
  kind_name_th: string | null;
  kind_name_en: string | null;
  note: string | null;
  remind_at: string;
  status: ReminderStatus | string;
  is_open: boolean;
  fired_at: string | null;
  fire_count: number;
  notification_id: number | null;
  closed_at: string | null;
  source_log_id: number | null;
  created_at: string;
  updated_at: string;
}

export interface MyRemindersResponse {
  items: StaffReminder[];
  scope: ReminderScope;
  contract_id: number | null;
  limit: number;
  now: string;
  counts: ReminderCounts;
}

interface ActionResponse { reminder: StaffReminder; counts: ReminderCounts; rescheduled?: boolean }

// ── Keys + counts store ─────────────────────────────────────────────────────

export const srKeys = {
  all: ['staff-reminder'] as const,
  options: ['staff-reminder', 'options'] as const,
  counts: ['staff-reminder', 'counts'] as const,
  lists: ['staff-reminder', 'list'] as const,
  list: (contractId: number | null, scope: ReminderScope) => ['staff-reminder', 'list', contractId ?? 'all', scope] as const,
};

/** Fetch the options and put their counts in the store — at app open and when a
 *  reminder card comes in with no list open (WO §5 item 5). */
async function fetchOptions(qc: QueryClient): Promise<ReminderOptions> {
  const data = await apiClient.rpc<ReminderOptions>('fn_staff_reminder_options', {});
  qc.setQueryData(srKeys.counts, data.counts);
  return data;
}

/** Not for deal-partner shops (the RPCs refuse them). */
export function useStaffRemindersAllowed() {
  const { isAuthenticated, isDealPartner } = useAuth();
  return isAuthenticated && !isDealPartner;
}

export function useStaffReminderOptions(enabled = true) {
  const qc = useQueryClient();
  const allowed = useStaffRemindersAllowed();
  return useQuery({
    queryKey: srKeys.options,
    queryFn: () => fetchOptions(qc),
    enabled: allowed && enabled,
    // Kinds and ceilings don't change during the day (WO §3.1).
    staleTime: Infinity,
    gcTime: Infinity,
  });
}

/** The badge numbers. The first reader (the account menu, at app open) loads them
 *  with the options call; from then on every answer sets them. */
export function useReminderCounts() {
  const qc = useQueryClient();
  const allowed = useStaffRemindersAllowed();
  return useQuery({
    queryKey: srKeys.counts,
    queryFn: async () => {
      const data = await apiClient.rpc<ReminderOptions>('fn_staff_reminder_options', {});
      qc.setQueryData(srKeys.options, data);
      return data.counts;
    },
    enabled: allowed,
    staleTime: Infinity,
  });
}

/** A reminder card just came in: a list on screen re-reads (that also brings
 *  counts); with none, the options call brings the counts (WO §5 item 5). */
export function refreshAfterReminderCard(qc: QueryClient) {
  const listOpen = qc.getQueryCache().findAll({ queryKey: srKeys.lists }).some(q => q.getObserversCount() > 0);
  qc.invalidateQueries({ queryKey: srKeys.lists });
  if (!listOpen) void fetchOptions(qc).catch(() => undefined);
}

export function useMyReminders(contractId: number | null, scope: ReminderScope, enabled = true) {
  const qc = useQueryClient();
  const allowed = useStaffRemindersAllowed();
  return useQuery({
    queryKey: srKeys.list(contractId, scope),
    queryFn: async () => {
      const data = await apiClient.rpc<MyRemindersResponse>('fn_my_reminders', {
        p_contract_id: contractId, p_scope: scope, p_limit: null,
      });
      qc.setQueryData(srKeys.counts, data.counts);
      return data;
    },
    enabled: allowed && enabled,
    staleTime: 0,
  });
}

// ── Writes ──────────────────────────────────────────────────────────────────

/** Puts an answer's reminder into the lists already loaded (no re-read; WO §4.1)
 *  and its counts into the store. Closed lists just re-read when next shown. */
/** Fired after every reminder write: the on-screen cards look again, so a card of a
 *  reminder closed or moved from a list goes at once (the server closed it). */
export const NOTICES_CHECK_EVENT = 'notices:check';

function applyAction(qc: QueryClient, res: ActionResponse) {
  qc.setQueryData(srKeys.counts, res.counts);
  window.dispatchEvent(new Event(NOTICES_CHECK_EVENT));
  const r = res.reminder;
  for (const q of qc.getQueryCache().findAll({ queryKey: srKeys.lists })) {
    const [, , cid, scope] = q.queryKey as [string, string, number | 'all', ReminderScope];
    if (scope === 'CLOSED') { qc.invalidateQueries({ queryKey: q.queryKey, refetchType: 'active' }); continue; }
    const data = q.state.data as MyRemindersResponse | undefined;
    if (!data) continue;
    const items = data.items.filter(i => i.id !== r.id);
    if (r.is_open && (cid === 'all' || cid === r.contract_id)) {
      items.push(r);
      items.sort((a, b) => Date.parse(a.remind_at) - Date.parse(b.remind_at) || a.id - b.id);
    }
    qc.setQueryData(q.queryKey, { ...data, items, counts: res.counts });
  }
}

export interface CreateParams {
  contractId: number;
  remindAt: string;
  kind: string | null;
  note: string;
  sourceLogId?: number | null;
}

export function useReminderActions() {
  const qc = useQueryClient();
  const run = async (fn: string, body: Record<string, unknown>) => {
    const res = await apiClient.rpc<ActionResponse>(fn, body);
    applyAction(qc, res);
    return res;
  };
  return {
    create: (p: CreateParams) => {
      const body: Record<string, unknown> = { p_contract_id: p.contractId, p_remind_at: p.remindAt };
      if (p.kind) body.p_kind = p.kind;
      if (p.note.trim()) body.p_note = p.note.trim();
      if (p.sourceLogId) body.p_source_log_id = p.sourceLogId;
      return run('fn_staff_reminder_create', body);
    },
    /** The edit window: all three fields every time; an empty note removes it (WO §3.3). */
    update: (id: number, remindAt: string, kind: string, note: string) =>
      run('fn_staff_reminder_update', { p_id: id, p_remind_at: remindAt, p_kind: kind, p_note: note.trim() || null }),
    /** "เลื่อน" — the new time only; kind and note are never sent (WO §3.3b). */
    snooze: (id: number, remindAt: string) => run('fn_staff_reminder_snooze', { p_id: id, p_remind_at: remindAt }),
    done: (id: number) => run('fn_staff_reminder_done', { p_id: id }),
    cancel: (id: number) => run('fn_staff_reminder_cancel', { p_id: id }),
    /** Closed elsewhere (another tab): re-read lists and counts, no red error. */
    refetchQuietly: () => {
      qc.invalidateQueries({ queryKey: srKeys.lists });
      void fetchOptions(qc).catch(() => undefined);
    },
  };
}

/** Closed in another tab or already gone: the screen re-reads instead of an error (WO §4.3). */
export function isClosedElsewhere(err: unknown) {
  return err instanceof ApiError && (err.code === 'OPS.STATE.STAFF_REMINDER_CLOSED' || err.code === 'OPS.NOT_FOUND.STAFF_REMINDER');
}

/** The sentence for a failed reminder write. No right on the contract gets the
 *  reminder's own wording, not the catalogue's branch sentence (WO §2). */
export function reminderErrorText(err: unknown, t: ReturnType<typeof useTranslation>['t']): string {
  if (err instanceof ApiError && err.code === 'SALE.AUTH.PERMISSION_DENIED') return t('staffReminder.errNoPermission');
  return translateApiError(err, t);
}

/** What a window needs to name the reminder — from a list row or from a card's payload. */
export interface ReminderTarget {
  id: number;
  contract_id: number;
  contract_code: string | null;
  customer_full_name: string | null;
  kindName: string;
  note: string | null;
  remind_at: string;
}

export function useTargetOf() {
  const names = useReminderNames();
  return (r: StaffReminder): ReminderTarget => ({
    id: r.id, contract_id: r.contract_id, contract_code: r.contract_code, customer_full_name: r.customer_full_name,
    kindName: names.kindOf(r), note: r.note, remind_at: r.remind_at,
  });
}

// ── Names by UI language ────────────────────────────────────────────────────

export function useReminderNames() {
  const { i18n } = useTranslation();
  const th = i18n.language === 'th';
  return {
    /** A reminder's own kind name (present even for a kind switched off since). */
    kindOf: (r: { kind_code: string; kind_name_th?: string | null; kind_name_en?: string | null }) =>
      (th ? r.kind_name_th : r.kind_name_en || r.kind_name_th) || r.kind_code,
    kind: (k: ReminderKind) => (th ? k.name_th : k.name_en || k.name_th),
    status: (code: string, statuses?: ReminderStatusRef[]) => {
      const s = statuses?.find(x => x.code === code);
      return s ? (th ? s.name_th : s.name_en || s.name_th) : code;
    },
  };
}
