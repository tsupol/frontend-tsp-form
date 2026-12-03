// The chat list's three filter groups: payment, promise, collector
// (UI_FEEDBACK/2026-12-02_IMPLEMENT_chat_list_filters.md §2). One value per group,
// groups AND together, values live in the address.
//
// ⛔ The columns are the work order's, letter for letter: payment is situation_code
// (what colours the flag on the row), never is_overdue; promise is promise_state
// (the badge on the row), never has_appointment / appointment_date.

import type { ChatInboxRow } from './chatTypes';

export const CHAT_FILTER_GROUPS = ['pay', 'promise', 'collector'] as const;
export type ChatFilterGroup = typeof CHAT_FILTER_GROUPS[number];
/** '' = the group is not filtered. */
export type ChatFilters = Record<ChatFilterGroup, string>;

interface FilterValue {
  value: string;
  /** PostgREST condition on v_branch_chat_list. */
  query: (myUserId: number | undefined) => string;
  /** The same condition on a row already in hand (search mode). */
  match: (row: ChatInboxRow, myUserId: number | undefined) => boolean;
}

const situation = (value: string, ...codes: string[]): FilterValue => ({
  value,
  query: () => (codes.length === 1 ? `situation_code=eq.${codes[0]}` : `situation_code=in.(${codes.join(',')})`),
  match: r => r.situation_code != null && codes.includes(r.situation_code),
});
const promised = (value: string, state: string): FilterValue => ({
  value,
  query: () => `promise_state=eq.${state}`,
  match: r => r.promise_state === state,
});

const VALUES: Record<ChatFilterGroup, FilterValue[]> = {
  pay: [
    situation('overdue', 'IN_GRACE', 'OVERDUE'),
    situation('past_grace', 'OVERDUE'),
    situation('due_today', 'DUE_TODAY'),
    situation('current', 'CURRENT'),
  ],
  promise: [
    { value: 'any', query: () => 'promise_state=not.is.null', match: r => r.promise_state != null },
    promised('today', 'TODAY'),
    promised('upcoming', 'UPCOMING'),
    promised('past', 'PAST'),
    { value: 'none', query: () => 'promise_state=is.null', match: r => r.promise_state == null },
  ],
  collector: [
    { value: 'me', query: me => `collector_user_id=eq.${me}`, match: (r, me) => me != null && r.collector_user_id === me },
    { value: 'none', query: () => 'collector_user_id=is.null', match: r => r.collector_user_id == null },
  ],
};

export const chatFilterValues = (group: ChatFilterGroup) => VALUES[group].map(v => v.value);

/** A value the address does not know leaves its group unfiltered. */
export function readChatFilters(params: URLSearchParams): ChatFilters {
  const read = (g: ChatFilterGroup) => {
    const v = params.get(g) ?? '';
    return VALUES[g].some(x => x.value === v) ? v : '';
  };
  return { pay: read('pay'), promise: read('promise'), collector: read('collector') };
}

const active = (f: ChatFilters) =>
  CHAT_FILTER_GROUPS.flatMap(g => VALUES[g].filter(v => v.value === f[g]));

export const chatFilterCount = (f: ChatFilters) => active(f).length;

export const chatFilterQuery = (f: ChatFilters, myUserId: number | undefined) =>
  active(f).map(v => v.query(myUserId));

/** A search hit with no chat yet (stub) carries none of these fields, so any
 *  of the three groups takes it out. */
export function matchesChatFilters(row: ChatInboxRow, f: ChatFilters, myUserId: number | undefined): boolean {
  const on = active(f);
  if (on.length === 0) return true;
  return !row.is_stub && on.every(v => v.match(row, myUserId));
}
