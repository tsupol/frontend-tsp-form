import { useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../lib/api';
import { wsClient } from '../lib/api/ws';
import { useAuth } from '../contexts/AuthContext';
import { defaultScopeFor, scopeCounterParams, scopeCountersChannel, scopeKey } from '../lib/scope';

// Shared count queries powering badges in both the global AppSideNav and the
// per-section page sub-nav strips (ContractsLayout, etc.). Query keys match
// across consumers so React Query dedupes to a single fetch.
//
// Side-menu badges always use the user's default scope (independent of any
// dashboard scope picker).
//
// Almost every counter comes from ONE RPC (`fn_branch_dashboard_counters`, mig
// 1067). This replaced 15 separate `Prefer: count=exact` view queries — each of
// which ran its view twice with no cap. Do not add a badge by fetching a view
// here; ask BE to add a key to the RPC.
// See UI_FEEDBACK/2026-08-11_DELIVERY_counters_rpc_confirmed_filters.md.
//
// A shop session gets only the 8 keys its screens read (mig 1588). Any other key,
// `chat_unread` for one, reads as a silent 0 here. Before giving a shop a new
// menu or badge from this RPC, ask BE to add the key to the shop's set.
// See UI_FEEDBACK/2026-11-02_NOTICE_partner_counters_own_keys_1588.md.
//
// The one exception is the unassigned badge — BE removed the `unassigned` key in
// mig 1111 because it cost half the RPC's runtime to serve a number the main
// dashboard never shows. It now comes from its own count query below, which mig
// 1110 made cheaper (~70ms) than the counter it replaced.
// See UI_FEEDBACK/2026-08-17_DELIVERY_unassigned_view_perf_and_rpc_split.md.

// Badges render "99+" past this (AppSideNav.iconWithCount), so counts only need
// to be exact below it. The RPC caps every value at 100 server-side ("≥100").
export const NAV_COUNT_CAP = 99;

// Rule 1 of the WS contract: an event says "something changed", never what. Wait
// this long, drop events arriving mid-wait, then refetch once. This is the shield
// against a busy branch hour turning every write into a request.
const WS_REFETCH_DEBOUNCE_MS = 3_000;

// Rule 4: the poll stays as a fallback, just slower. Some badges change with the
// clock and not with any write (midnight rollover, deposit deadlines passing,
// overnight dunning assignment) — no event can ever cover those.
const FALLBACK_POLL_MS = 300_000;

interface CountersResponse {
  capped_at: number;
  counters: Record<string, number>;
}

export function useNavCounts() {
  const { user, isFundCompany } = useAuth();
  const role = user?.role_code ?? '';
  const isBranchUser = role === 'BRANCH_STAFF' || role === 'BRANCH_MANAGER';

  const scope = defaultScopeFor(user);
  const sk = scopeKey(scope);
  const queryClient = useQueryClient();
  const queryKey = ['nav', 'counters', sk];

  const { data } = useQuery({
    queryKey,
    queryFn: () => apiClient.rpc<CountersResponse>(
      'fn_branch_dashboard_counters',
      scopeCounterParams(scope),
    ),
    refetchInterval: FALLBACK_POLL_MS,
    refetchOnWindowFocus: true,
    retry: false,
  });

  // Unassigned badge — own query since the RPC no longer carries it (mig 1111).
  // `pool_reason=eq.NO_COLLECTOR` is mandatory: the view also returns contracts
  // that are merely NOT_YET_DUE / on holiday / waiting on a slip, which are not
  // work at all. Unfiltered this reads in the hundreds while real backlog is zero.
  // Only OPS.ASSIGN.OVERSEE holders can see rows, so everyone else just gets 0.
  const { data: unassignedCount } = useQuery({
    queryKey: ['nav', 'unassigned-no-collector', sk],
    // Count only (limit=0): a 1-row page made the DB run the view twice (NOTICE 2026-10-18).
    queryFn: () => apiClient.count('/v_unassigned_contracts?pool_reason=eq.NO_COLLECTOR&select=contract_id'),
    // Deal-partner shops have no collections menu and the view is outside the
    // nnf_partner whitelist (permanent 403) — don't poll a dead view.
    enabled: user?.branch_type !== 'DEAL_PARTNER',
    refetchInterval: FALLBACK_POLL_MS,
    refetchOnWindowFocus: true,
    retry: false,
  });

  // Fund days still to close (mig 1405, work order 2026-10-11 A5) — a second
  // exception to the one-RPC rule, because BE serves this count as its own view
  // (`v_fund_day_unclosed`, ~5 ms) and named that view for the badge. Days with
  // activity that are not closed yet, today included; the row drops when the
  // day is closed, never when the page is opened. With the holding's switch off
  // the view is always empty, so the badge never shows. Only a fund company's
  // users can have rows, so nobody else polls it. Not driven by the WS events
  // below: a close is rare, and the close mutation invalidates this key itself.
  const fundCompanyId = user?.company_id ?? null;
  const { data: fundUnclosedCount } = useQuery({
    queryKey: ['nav', 'fund-day-unclosed', fundCompanyId],
    queryFn: async () => {
      const filter = fundCompanyId ? `company_id=eq.${fundCompanyId}&` : '';
      const { totalCount } = await apiClient.getPaginated<{ activity_date: string }>(
        `/v_fund_day_unclosed?${filter}select=activity_date`,
        { page: 1, pageSize: 1 },
      );
      return totalCount;
    },
    // A shop under a fund is in a FINANCIER company too, but nnf_partner cannot
    // read the view (permanent 403) — don't poll a dead view.
    enabled: !!isFundCompany && user?.branch_type !== 'DEAL_PARTNER',
    refetchInterval: FALLBACK_POLL_MS,
    refetchOnWindowFocus: true,
    retry: false,
  });

  // WS-driven refetch. The channel matches the scope tier the user belongs to;
  // SYSTEM_DEV unscoped has no channel and rides the fallback poll alone.
  const channel = scopeCountersChannel(scope);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!user) return;

    const refetch = () => {
      void queryClient.invalidateQueries({ queryKey: ['nav', 'counters', sk] });
      void queryClient.invalidateQueries({ queryKey: ['nav', 'unassigned-no-collector', sk] });
    };

    // Rule 1: coalesce a burst into one refetch. An event already pending means
    // this one needs no timer of its own — the truth is in the RPC either way.
    const onEvent = () => {
      if (timerRef.current) return;
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        refetch();
      }, WS_REFETCH_DEBOUNCE_MS);
    };

    // Rule 3: events fired while the socket was down are gone — nothing replays
    // them. Refetch once on every reconnect to close the gap.
    const unsubHello = wsClient.onHello(refetch);
    const unsubEvent = channel ? wsClient.subscribe(channel, onEvent) : undefined;

    return () => {
      unsubHello();
      unsubEvent?.();
      if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    };
    // Rule 2 is a non-rule here by construction: we never read `reason` off the
    // payload, so there is no way to refetch a subset by accident.
  }, [user, channel, sk, queryClient]);

  const c = data?.counters;
  const n = (key: string) => c?.[key] ?? 0;

  // `unclosed_days` was split into two keys (mig 1067) because one number can't
  // serve both readings: branch users count their own unclosed DAYS, everyone
  // above counts BRANCHES that have any. Reading the retired single key here
  // would silently yield 0, not an error.
  const unclosedCount = isBranchUser ? n('unclosed_day_count') : n('unclosed_branch_count');

  // Slips has two readings and the menu shows both above branch level: how many
  // BRANCHES have slips waiting, and how many SLIPS that is in total. A branch
  // user can only ever see their own branch, so the branch number is always 0 or
  // 1 there and says nothing — they get the slip count alone.
  // See UI_FEEDBACK/2026-08-17_DELIVERY_counters_payment_submissions_slips.md.
  const pendingSlipBranches = isBranchUser ? 0 : n('payment_submissions');

  return {
    pendingApprovals: n('pending_approvals'),
    // The shop's own requests still waiting on the fund's credit desk (mig 1448)
    // — not `pending_approvals`, which counts branches with staff approvals waiting.
    // UI_FEEDBACK/2026-10-15_DELIVERY_partner_case_counter_and_notifications.md §1.
    partnerCasesPendingCount: n('partner_cases_pending'),
    // The shop's three work lists (mig 1550) — keys only a shop session gets;
    // staff read undefined → 0 → no badge, which is what BE intends.
    // UI_FEEDBACK/2026-10-31_DONE_partner_todo_counter_1550.md
    partnerActionRequiredCount: n('partner_action_required'),
    partnerCasesReturnedCount: n('partner_cases_returned'),
    partnerSettlementsAwaitingCloseCount: n('partner_settlements_awaiting_close'),
    // Returned devices the fund asked this shop to buy back, not yet paid (mig 2017).
    partnerBuybacksWaitingPayCount: n('partner_buybacks_waiting_pay'),
    pendingSlips: n('payment_submissions_slips'),
    pendingSlipBranches,
    unclosedCount,
    pendingPairingCount: n('device_bind_delivery'),
    pendingSignCount: n('pending_sign'),
    savingContractsCount: n('saving_active'),
    draftContractsCount: n('saving_draft'),
    pendingPaymentCount: n('contracts_pending_pay_sign'),
    depositOverdueCount: n('deposited'),
    pausedContractsCount: n('paused'),
    // Fully paid, still ACTIVE (mig 1755). Same number as the list's rows; shops
    // have no such key and read 0.
    readyToCloseCount: n('ready_to_close'),
    // Device unbound after the opening day, no new device yet (mig 1762). Moved
    // out of pending-pairing; shops have no such key and read 0.
    deviceUnboundCount: n('device_unbound'),
    unreadChatCount: n('chat_unread'),
    callCenterMineCount: n('my_book'),
    unassignedNoCollectorCount: unassignedCount ?? 0,
    fundDayUnclosedCount: fundUnclosedCount ?? 0,
    legalWaitCount: n('repo_pool'),
    // Silent devices nobody has checked yet, in the caller's own scope — a
    // personal number like my_book, not tied to the scope params (163 §3).
    silentWatchCount: n('silent_watch'),
    // Parts-change tasks still waiting for acknowledgement, in the caller's own
    // scope — personal like silent_watch (work order 2026-12-06 §5.8, nnf 1908).
    partsTaskCount: n('parts_task'),
    // Devices stuck in Lost Mode under the scope sent (164 §2) — every staff role.
    lostModeStuckCount: n('lost_mode_stuck'),
    // Open find jobs the caller could start or stop (186 §3.1); shops have no key and read 0.
    fieldFindCount: n('field_find_open'),
    unreadNotifCount: n('notifications'),
  };
}
