// "The money of this slip": the money-in notice a shop phone relayed from Merchant Pro,
// matched with a customer's slip by the database (mig 2109–2115, work order
// UI_FEEDBACK/2026-12-29_IMPLEMENT_slip_money_notice_2110).
//
//   fn_slip_money_check   slips on screen → what the system found for each (one call per page)
//   fn_slip_money_search  one slip → notices that could be its money, nearest first
//   fn_sms_link / fn_sms_unlink (smsLink.ts) tie and untie them, same as a passbook line
//
// The verdicts are the database's: `result`, `why` and `checks[]`. Nothing here compares an
// amount, a time or a name, or reads anything out of `sms_text`. It is evidence for the
// reviewer only: no result approves a slip or blocks its buttons.

import { useRef } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from './api';
import { useSmsLinkInvalidate } from './smsLink';

export type SlipMoneyResult =
  | 'VERIFIED' | 'LINKED' | 'FOUND' | 'MANY' | 'USED' | 'DUPLICATE'
  | 'NOT_FOUND' | 'PHONE_SILENT' | 'READING' | 'UNREAD';

/** FOUND: why the system did not link it itself · UNREAD: which part of the slip it could not read. */
export type SlipMoneyWhy =
  | 'NAME_DIFF' | 'NAME_OTHER_LANGUAGE' | 'NAME_UNREAD' | 'TAKEN_APART' | 'NOT_LINKED_YET'
  | 'AMOUNT_UNREAD' | 'TIME_UNREAD' | 'BOTH_UNREAD';

/** One line of "on the slip vs in the notice", drawn in the order it arrives. */
export interface SlipMoneyCheckLine {
  key: 'AMOUNT' | 'TIME' | 'NAME' | 'ACCOUNT';
  slip_value: number | string | null;
  notice_value: number | string | null;
  result: 'MATCH' | 'DIFF' | 'CANNOT_TELL';
  why: 'OTHER_LANGUAGE' | 'SLIP_UNREAD' | 'NOTICE_UNREAD' | null;
  /** TIME only. */
  minutes_apart?: number | null;
}

/** What the system read off the slip's picture, not what the customer typed. null = unreadable. */
export interface SlipMoneyRead {
  read_amount: number | null;
  read_transfer_at: string | null;
  read_sender_name: string | null;
}

export interface SlipMoneyNotice {
  sms_message_id: number;
  sms_text: string;
  received_at: string;
  checks: SlipMoneyCheckLine[];
}

export interface SlipMoneyLinkedNotice extends SlipMoneyNotice {
  link_id: number;
  linked_at: string;
  /** null = the system linked it. */
  linked_by_name: string | null;
}

export interface SlipMoneyRow {
  submission_id: number;
  result: SlipMoneyResult;
  why?: SlipMoneyWhy | null;
  /** Whose notice it is ("Merchant Pro") — never written on the screen by hand. */
  confirm_name: string;
  /** Gates every search / link / move / unlink button. */
  can_link: boolean;
  slip: SlipMoneyRead;
  /** VERIFIED, LINKED. */
  message?: SlipMoneyLinkedNotice;
  /** FOUND, MANY. */
  candidates?: SlipMoneyNotice[];
  /** USED, DUPLICATE. */
  used_by?: { doc_code: string; payment_table: string; payment_id: number };
  /** NOT_FOUND, PHONE_SILENT. */
  phone_last_message_at?: string | null;
}

export interface SlipMoneySearchRow extends SlipMoneyNotice {
  confirm_name: string;
  source_label: string | null;
  linked_to: {
    link_id: number;
    doc_code: string | null;
    payment_table: string;
    payment_id: number;
    is_this_slip: boolean;
  } | null;
}

export interface SlipMoneySearch {
  slip: SlipMoneyRead & { submission_id: number; code_display: string; amount: number };
  window: { days: number; from: string; to: string };
  query_kind: 'AMOUNT' | 'TEXT' | null;
  phone_count: number;
  phone_last_message_at: string | null;
  /** Everything that matched; `rows` stops at the limit. */
  total: number;
  rows: SlipMoneySearchRow[];
}

export const SLIP_PAYMENT_TABLE = 'sale.payment_submission';

/** Two decimals on both sides, so 100 and 100.00 read as the same figure. */
export const slipMoneyAmount = (v: number | string) =>
  Number(v).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const CHECK_LIMIT = 100;
const READING_POLL_MS = 4000;
const READING_POLL_MAX = 10;

// Under 'payment-submissions' on purpose: whatever refreshes the slip list (a live event,
// a review, a note) refreshes this with it.
const checkKey = ['payment-submissions', 'money-check'] as const;

/**
 * What the system found for the slips on screen, by slip id. One call for all of them;
 * a slip with no entry shows nothing. It never holds the list up, and when it fails the
 * list simply has no money marks. Polls only while a slip is still being read.
 */
export function useSlipMoneyCheck(submissionIds: number[], enabled = true): Map<number, SlipMoneyRow> {
  const ids = [...submissionIds].sort((a, b) => a - b).slice(0, CHECK_LIMIT);
  const key = ids.join(',');
  // How many times this set of slips was asked again because one was still READING.
  const polls = useRef({ key: '', n: 0 });
  if (polls.current.key !== key) polls.current = { key, n: 0 };

  const { data } = useQuery({
    queryKey: [...checkKey, ids],
    queryFn: async () => {
      polls.current.n += 1; // counted before the call, so a failing one uses up a try too
      const res = await apiClient.rpc<{ rows: SlipMoneyRow[] }>('fn_slip_money_check', { p_submission_ids: ids });
      const rows = res?.rows ?? [];
      if (!rows.some(r => r.result === 'READING')) polls.current.n = 0;
      return new Map(rows.map(r => [r.submission_id, r]));
    },
    enabled: enabled && ids.length > 0,
    staleTime: 0,
    refetchOnWindowFocus: true,
    placeholderData: keepPreviousData,
    refetchInterval: query => (
      polls.current.n > 0 && polls.current.n <= READING_POLL_MAX
        && [...(query.state.data?.values() ?? [])].some(r => r.result === 'READING')
        ? READING_POLL_MS : false
    ),
  });
  return data ?? EMPTY;
}
const EMPTY: Map<number, SlipMoneyRow> = new Map();

export interface SlipMoneyFilters {
  /** '' = every notice in the window · a figure = that exact amount · words = in the text. */
  query: string;
  days: 1 | 7 | 31;
  unlinkedOnly: boolean;
  /** false = only the phones of the account this slip paid into. */
  allAccounts: boolean;
}
export const DEFAULT_SLIP_MONEY_FILTERS: SlipMoneyFilters = { query: '', days: 1, unlinkedOnly: true, allAccounts: false };

/** Notices that could be this slip's money, in the database's order — never re-sorted. */
export function useSlipMoneySearch(submissionId: number | null, filters: SlipMoneyFilters, enabled: boolean) {
  return useQuery({
    queryKey: ['slip-money-search', submissionId, filters],
    queryFn: () => apiClient.rpc<SlipMoneySearch>('fn_slip_money_search', {
      p_submission_id: submissionId,
      p_query: filters.query.trim() || null,
      p_days: filters.days,
      p_unlinked_only: filters.unlinkedOnly,
      p_all_accounts: filters.allAccounts,
      p_limit: 50,
    }),
    enabled: enabled && submissionId != null,
    // Notices arrive while the window is open.
    staleTime: 0,
    placeholderData: keepPreviousData,
  });
}

/** After a link, move or unlink: the marks and the search here, and the SMS inbox / passbook. */
export function useSlipMoneyInvalidate() {
  const queryClient = useQueryClient();
  const invalidateSms = useSmsLinkInvalidate();
  return () => {
    void queryClient.invalidateQueries({ queryKey: checkKey });
    void queryClient.invalidateQueries({ queryKey: ['slip-money-search'] });
    invalidateSms();
  };
}

/** The status of another slip, so a link to it opens the tab that holds it. */
export function useSlipStatus(submissionId: number | null) {
  const { data } = useQuery({
    queryKey: ['slip-status', submissionId],
    queryFn: () => apiClient.get<{ status: string }[]>(`/v_payment_submissions?id=eq.${submissionId}&select=status`),
    enabled: submissionId != null,
    staleTime: 0,
  });
  return data?.[0]?.status ?? null;
}

/** Address of one slip on the slip page. `q` puts it in the list whatever its age. */
export function slipPagePath(id: number, code: string, status: string | null): string {
  const qs = new URLSearchParams({ ...(status && status !== 'PENDING_REVIEW' ? { status } : {}), q: code });
  return `/admin/payment-submissions/${id}?${qs}`;
}
