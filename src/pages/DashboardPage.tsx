import { SegmentBar } from '../components/SegmentBar';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { MobileHeader, Badge, Button } from 'tsp-form';
import {
  ArrowRightFromLine,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  TrendingUp,
  TrendingDown,
  FileText,
  Receipt,
  ShieldCheck,
  AlertCircle,
  CalendarX,
  XCircle,
  Smartphone,
  PenLine,
  QrCode,
  CalendarRange,
  Trophy,
  Store,
  LockKeyhole,
  MonitorX,
  Replace,
  FileCheck2,
  Unlink,
  Radar,
} from 'lucide-react';
import { apiClient, ApiError } from '../lib/api';
import { fmtCurrency } from '../lib/format';
import { DateTime } from '../components/DateTime';
import { useAuth } from '../contexts/AuthContext';
import { useMyPermissions } from '../hooks/useMyPermissions';
import { useApprovalScope, useScopedPendingApprovalCount } from '../hooks/useApprovalScope';
import { DashboardScopePicker } from '../components/DashboardScopePicker';
import { ReportSideSelect, ReportSideTag } from '../components/ReportSideSelect';
import { MonthPicker } from '../components/MonthPicker';
import {
  MonthOpenedView,
  monthStartIso,
  useDayPoints,
  useMonthTotals,
  hasOpenedData,
  type MonthlyRow,
} from '../components/ContractsOpenedChart';
import { PushSubscribeBanner } from '../components/PushSubscribeBanner';
import { SimulationLink } from './simulation/SimulationLink';
import { DailyBalanceLink } from './fund-day-balance/DailyBalanceLink';
import { AccountQrModal, type AccountQr } from '../components/AccountQrModal';
import { useBranchPaymentAccounts, type BranchPaymentAccount } from '../components/BranchPaymentAccountField';
import { BankAccountLine } from '../components/BankAccountLine';
import { useSilentWatchCan } from './nnf-extra/silentWatch/silentWatchApi';
import { usePartsTaskCan } from './nnf-extra/partsTask/partsApi';
import { useMdmEnabled } from '../hooks/useMdmEnabled';
import { nextStepAmount, nextStepColor, type ReadyToCloseRow } from './contracts/readyToClose';
import type { DeviceUnboundRow } from './contracts/deviceUnbound';
import { CollectionTodayCard } from '../components/CollectionTodayCard';
import { useCanSeeCollectionDaily } from '../hooks/useCanSeeCollectionDaily';
import {
  defaultScopeFor,
  scopeQuery,
  scopeQueryRollup,
  scopeKey,
  scopeCounterParams,
  todaySummaryView,
  type Scope,
} from '../lib/scope';
import {
  todayISO,
  type BranchDashboardTodayRow,
  type DayCloseHistoryRow,
  type Branch,
} from './accounting/accountingTypes';

// Holding any of these means the user does (or oversees) a branch's daily
// money — closing days, checking slips, fixing bills. The day-close / slips /
// mismatch cards and the signing / device-bind cards are that work. A fund's
// credit desk holds none of them (UI_SUMMARY/151 §2: its job is the shop-case
// queue), so for them those cards are someone else's jobs dressed as theirs.
// Measured on DEV 2026-10-15: every other role checked (holding, company
// admin, accountant, branch manager/staff, fund finance, fund admin) holds at
// least one.
const MONEY_WORK_PREFIXES = ['BILL.', 'DAY_CLOSE.', 'FUND.DAY_CLOSE', 'FUND.RECON_SAVE', 'PAYMENT.SUBMISSION_REVIEW'];

// Dashboard summary views (GROUPING SETS rollup) — see UI_SUMMARY/95.
// One row per scope level; sqr filter picks the row matching the current scope.
interface PendingSummaryRow {
  pending_count: number;
  pending_amount: number;
}

interface ReconSummaryRow {
  mismatch_count: number;
  mismatch_amount: number;
}

interface UnclosedSummaryRow {
  unclosed_day_count: number;
  unclosed_branch_count: number;
  unclosed_amount: number;
  max_days_overdue: number;
}

// v_contracts_pending_device_bind — contracts with state IN (ACTIVE, WAIT_LEGAL_PROCESS,
// ON_LEGAL_PROCESS) AND device_id IS NULL. days_pending = today - activated_at.
interface PendingDeviceBindRow {
  id: number;
  code_display: string;
  customer_name: string | null;
  model_name: string | null;
  branch_name: string | null;
  days_pending: number;
}

// v_branch_action_required, filtered to action_type=PENDING_SIGN — contracts
// with a contract_signing batch still in COLLECTING. deadline = MIN(expires_at)
// of the COLLECTING batches. One row per contract. No expiry sweep on the BE
// yet, so a past deadline still shows here as COLLECTING — flag it client-side.
interface PendingSignRow {
  contract_id: number;
  contract_code_display: string;
  customer_name: string | null;
  deadline: string | null;
}

// Today rollup — superset of fields across branch/company/holding views.
// Holding view returns a narrow subset; missing fields read as undefined.
interface TodayRollup {
  bill_date?: string;
  branch_count?: number;
  company_count?: number;
  bill_count?: number;
  contract_bill_count?: number;
  retail_bill_count?: number;
  received_cash?: number;
  received_transfer?: number;
  received_wallet?: number;
  received_total?: number;
  refund_cash?: number;
  refund_transfer?: number;
  refund_total?: number;
  remit_company?: number;
  remit_holding?: number;
  remit_total?: number;
  total_amount?: number;
  total_paid?: number;
  contract_amount?: number;
  retail_amount?: number;
  journal_bill_count?: number;
  journal_amount?: number;
  pending_bill_count?: number;
  pending_amount?: number;
}

export function DashboardPage() {
  const { t, i18n } = useTranslation();
  const { user, isFundCompany } = useAuth();
  // Company admins see every kind of request; company inventory only POs and
  // buybacks, counted from the inbox itself (see useApprovalScope).
  const approvalScope = useApprovalScope();
  const { canApprove } = approvalScope;
  const scopedApprovals = approvalScope.types !== null;
  const scopedApprovalsQuery = useScopedPendingApprovalCount(approvalScope);
  const isBranchUser = !!user?.branch_id;
  const { permissions, hasPermission } = useMyPermissions();
  // An empty list means "not known" (still loading, or the view refuses this
  // user — a deal-partner shop gets 403), so only a loaded list can hide cards.
  const showMoneyWork = permissions.length === 0
    || permissions.some(p => MONEY_WORK_PREFIXES.some(code => p.permission_code.startsWith(code)));
  // Same gate as the side menu's shop-case entry, read from the permission.
  const canReviewPartnerCases = isFundCompany && hasPermission('PARTNER.CREDIT_APPROVE');
  // Fund finance checks the shops' close-outs and pays them — same gate as the
  // side menu's payout entry, read from the permission.
  const canCheckCloseouts = isFundCompany && hasPermission('PARTNER.PAYOUT_APPROVE');
  const today = todayISO();

  // Today's receiving accounts — both channel slots (STORE_FRONT + INSTALLMENT),
  // branch-level users only (JWT-scoped view).
  const paymentAccountsQuery = useBranchPaymentAccounts(isBranchUser);
  const paymentAccounts = paymentAccountsQuery.data ?? [];

  const [scope, setScope] = useState<Scope>(() => defaultScopeFor(user));
  // Same rule as the เก็บค่างวด(รายวัน) menu — no menu, no card, no call (1863 §2.2).
  const canSeeCollectionDaily = useCanSeeCollectionDaily();
  const sk = scopeKey(scope);
  const sq = scopeQuery(scope);
  // GROUPING SETS rollup filter for v_dashboard_*_summary views.
  const sqr = scopeQueryRollup(scope);

  // ── Today's pulse — view chosen by scope ──────────────────────────────
  // Branch view: filter bill_date=eq.today. Company/holding views filter is_today server-side.
  const todayView = todaySummaryView(scope);
  const todayUrl =
    scope.kind === 'branch'
      ? `/${todayView}?bill_date=eq.${today}${sq}`
      : `/${todayView}?${sq.startsWith('&') ? sq.slice(1) : ''}`;

  const todayQuery = useQuery({
    queryKey: ['dashboard', 'today', todayView, sk, today],
    queryFn: () => apiClient.get<TodayRollup[]>(todayUrl),
  });
  // When the query succeeds but returns no row (no bills today), synthesize a
  // zeros row so cards render `0` instead of em-dash. The view's column shape
  // determines what's available — branch/company show breakdown, holding shows totals.
  const todayRow = todayQuery.data?.[0] ?? (todayQuery.isSuccess ? zerosFor(scope) : undefined);

  // ── Action band — single-row dashboard summary views (GROUPING SETS) ──
  // Each view returns one row per (holding, company, branch) level. The sqr
  // filter (`...&company_id=is.null&branch_id=is.null` etc.) picks the right
  // rollup row for the current scope. Empty array = no pending items.
  // Same query keys as side-menu badges → React Query dedupes.

  const unclosedQuery = useQuery({
    queryKey: ['nav', 'unclosed-summary', sk],
    queryFn: () =>
      apiClient.get<UnclosedSummaryRow[]>(
        `/v_dashboard_unclosed_summary?select=unclosed_day_count,unclosed_branch_count,unclosed_amount,max_days_overdue${sqr}`,
      ),
    refetchInterval: 60_000,
  });

  const approvalsQuery = useQuery({
    queryKey: ['nav', 'pending-approvals-summary', sk],
    queryFn: () =>
      apiClient.get<PendingSummaryRow[]>(
        `/v_dashboard_pending_approvals_summary?select=pending_count,pending_amount${sqr}`,
      ),
    enabled: canApprove && !scopedApprovals,
    refetchInterval: 60_000,
  });

  const submissionsQuery = useQuery({
    queryKey: ['nav', 'pending-submissions-summary', sk],
    queryFn: () =>
      apiClient.get<PendingSummaryRow[]>(
        `/v_dashboard_payment_submissions_summary?select=pending_count,pending_amount${sqr}`,
      ),
    refetchInterval: 60_000,
    retry: false, // 403 is permanent until BE fixes GRANT — don't retry
  });

  // Audit-flags card was here — dropped because it's a retrospective signal
  // with no clean drill destination at the dashboard level. See
  // `.claude/todo-audit-flags-page.md` for the future dedicated page plan.

  const reconQuery = useQuery({
    queryKey: ['nav', 'recon-summary', sk],
    queryFn: () =>
      apiClient.get<ReconSummaryRow[]>(
        `/v_dashboard_recon_summary?select=mismatch_count,mismatch_amount${sqr}`,
      ),
    refetchInterval: 60_000,
  });

  // Shop credit requests waiting in this reviewer's pool — the same list and
  // default filter the review queue page opens on, so the number matches it.
  const partnerCasesQuery = useQuery({
    queryKey: ['dashboard', 'partner-case-queue-count'],
    queryFn: () =>
      apiClient.getPaginated<{ case_id: number }>(
        '/v_partner_case_queue?select=case_id&in_my_pool=eq.true',
        { page: 1, pageSize: 1 },
      ),
    enabled: canReviewPartnerCases,
    refetchInterval: 60_000,
  });
  const partnerCaseCount = partnerCasesQuery.data?.totalCount ?? 0;

  // Shop close-outs nobody has ticked yet — the same filter the close-out
  // page's "to check" tab opens on, so the number matches it.
  const closeoutsQuery = useQuery({
    queryKey: ['dashboard', 'partner-closeouts-to-check'],
    queryFn: () =>
      apiClient.getPaginated<{ settlement_id: number }>(
        '/v_partner_settlement_queue?select=settlement_id&status=eq.CLOSE_SUBMITTED&finance_checked_at=is.null',
        { page: 1, pageSize: 1 },
      ),
    enabled: canCheckCloseouts,
    refetchInterval: 60_000,
  });
  const closeoutCount = closeoutsQuery.data?.totalCount ?? 0;

  // Device-watch cards (UI_SUMMARY 163 §3 / 164 §2), both from the counters RPC.
  // Same query key as the side menu's, so at the default scope it is one fetch.
  // `lost_mode_stuck` follows the scope sent; `silent_watch` is the viewer's own
  // number whatever the scope. Every staff role sees the Lost Mode card (owner
  // 11-13); the silent card only for whoever the console is open to.
  const countersQuery = useQuery({
    queryKey: ['nav', 'counters', sk],
    queryFn: () => apiClient.rpc<{ counters: Record<string, number> }>('fn_branch_dashboard_counters', scopeCounterParams(scope)),
    refetchInterval: 300_000,
    retry: false,
  });
  const lostModeStuckCount = countersQuery.data?.counters?.lost_mode_stuck ?? 0;
  const silentWatchCount = countersQuery.data?.counters?.silent_watch ?? 0;
  const canViewSilent = useSilentWatchCan().data?.can_view === true;
  // Parts-change tasks (work order 2026-12-06): a personal number like silent_watch.
  const partsTaskCount = countersQuery.data?.counters?.parts_task ?? 0;
  const canViewParts = usePartsTaskCan().data?.can_view === true;
  // Open find jobs (186 §3.1): the card shows only while there is one.
  const fieldFindCount = countersQuery.data?.counters?.field_find_open ?? 0;
  // All four cards above are MDM work: none of them for a company without MDM.
  const mdmEnabled = useMdmEnabled();

  const unclosedRow = unclosedQuery.data?.[0];
  const approvalsRow = approvalsQuery.data?.[0];
  const approvalsCount = scopedApprovals ? (scopedApprovalsQuery.data ?? 0) : (approvalsRow?.pending_count ?? 0);
  const approvalsCardQuery = scopedApprovals ? scopedApprovalsQuery : approvalsQuery;
  const submissionsRow = submissionsQuery.data?.[0];
  const reconRow = reconQuery.data?.[0];

  const actionCount =
    (showMoneyWork
      ? (unclosedRow?.unclosed_day_count ?? 0) +
        (submissionsRow?.pending_count ?? 0) +
        (reconRow?.mismatch_count ?? 0)
      : 0) +
    (canApprove ? approvalsCount : 0) +
    (canReviewPartnerCases ? partnerCaseCount : 0) +
    (canCheckCloseouts ? closeoutCount : 0);

  // ── Pending tasks: contracts awaiting device bind ────────────────────
  // Plain (non-rollup) view, scoped via standard sq filter. One round-trip
  // gets totalCount + the first few rows for an inline preview.
  const deviceBindQuery = useQuery({
    queryKey: ['dashboard', 'pending-device-bind', sk],
    queryFn: () =>
      apiClient.getPaginated<PendingDeviceBindRow>(
        `/v_contracts_pending_device_bind?select=id,code_display,customer_name,model_name,branch_name,days_pending&order=days_pending.desc${sq}`,
        { page: 1, pageSize: 5 },
      ),
    refetchInterval: 60_000,
  });
  const deviceBindCount = deviceBindQuery.data?.totalCount ?? 0;
  const deviceBindRows = deviceBindQuery.data?.data ?? [];
  const deviceBindMaxDays = deviceBindRows[0]?.days_pending ?? 0;

  // ── Pending tasks: contracts awaiting signature (PENDING_SIGN) ────────
  // Same one-round-trip pattern: totalCount for the headline + first few rows
  // ordered by soonest deadline for an inline preview.
  const pendingSignQuery = useQuery({
    queryKey: ['dashboard', 'pending-sign', sk],
    queryFn: () =>
      apiClient.getPaginated<PendingSignRow>(
        `/v_branch_action_required?action_type=eq.PENDING_SIGN&select=contract_id,contract_code_display,customer_name,deadline&order=deadline.asc.nullslast${sq}`,
        { page: 1, pageSize: 5 },
      ),
    refetchInterval: 60_000,
  });
  const pendingSignCount = pendingSignQuery.data?.totalCount ?? 0;
  const pendingSignRows = pendingSignQuery.data?.data ?? [];

  // ── Pending tasks: fully paid, still ACTIVE (ready to close) ──────────
  // The number is the counters key, never a count of our own; the 5 longest-
  // waiting rows are re-read when that number moves (the counters:* event pushes
  // it on a last instalment or a close), instead of polling.
  // UI_FEEDBACK 2026-11-24 IMPLEMENT ready_to_close_menu_dashboard §6.
  const readyToCloseCount = countersQuery.data?.counters?.ready_to_close ?? 0;
  const readyToCloseQuery = useQuery({
    queryKey: ['dashboard', 'ready-to-close', sk, readyToCloseCount],
    queryFn: () =>
      apiClient.get<ReadyToCloseRow[]>(
        `/v_contracts_ready_to_close?select=id,code,code_display,customer_name,next_step,waiting_days,recommended_close_reason,c_late_fee_balance,c_saving_balance,c_credit_balance,c_insurance_balance&order=waiting_days.desc.nullslast,id.asc&limit=5${sq}`,
      ),
    enabled: countersQuery.isSuccess && readyToCloseCount > 0,
    placeholderData: (prev) => prev,
  });
  const readyToCloseRows = readyToCloseCount > 0 ? (readyToCloseQuery.data ?? []) : [];

  // ── Pending tasks: device unbound, no new device yet ──────────────────
  // Same shape as ready-to-close: the counters key is the number; the 5
  // longest-unbound rows re-read when it moves (counters:* fires on every
  // bind / unbind / termination). UI_FEEDBACK 2026-11-25 IMPLEMENT device_unbound_menu §6.
  const deviceUnboundCount = countersQuery.data?.counters?.device_unbound ?? 0;
  const deviceUnboundQuery = useQuery({
    queryKey: ['dashboard', 'device-unbound', sk, deviceUnboundCount],
    queryFn: () =>
      apiClient.get<DeviceUnboundRow[]>(
        `/v_contracts_device_unbound?select=id,code,code_display,customer_name,unbound_days,unbind_reason&order=unbound_at.asc,id.asc&limit=5${sq}`,
      ),
    enabled: countersQuery.isSuccess && deviceUnboundCount > 0,
    placeholderData: (prev) => prev,
  });
  const deviceUnboundRows = deviceUnboundCount > 0 ? (deviceUnboundQuery.data ?? []) : [];

  // ── Same-day-last-week comparison for the Income card delta ──────────
  // Sum expected_amount across whatever close rows fall under our scope on that day.
  const lastWeekDate = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 7);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }, []);

  const lastWeekQuery = useQuery({
    queryKey: ['dashboard', 'last-week', sk, lastWeekDate],
    queryFn: () =>
      apiClient.get<DayCloseHistoryRow[]>(
        `/v_day_close_history?close_date=eq.${lastWeekDate}&select=expected_amount${sq}`,
      ),
  });
  const lastWeekTotal = useMemo(() => {
    return (lastWeekQuery.data ?? []).reduce((sum, r) => sum + (r.expected_amount ?? 0), 0);
  }, [lastWeekQuery.data]);

  // Delta = (today running - last week final) / last week final
  // Returns null when last week has no data (can't compare meaningfully).
  const todayReceived = todayRow?.received_total ?? 0;
  const delta = lastWeekTotal > 0
    ? { pct: ((todayReceived - lastWeekTotal) / lastWeekTotal) * 100, lastWeek: lastWeekTotal }
    : null;

  // ── Branch ranking — only when scope > branch ────────────────────────
  // Shows EVERY branch in scope (including zero-sales ones at ฿0), ranked by
  // today's received_total. The summary view only holds branches WITH bills
  // today, so we left-join the full branch list against it client-side and
  // paginate. (Was a top-5 leaderboard — hid quiet branches, which read as
  // "only N branches showing".)
  const showLeaderboard = scope.kind !== 'branch';
  const [rankPage, setRankPage] = useState(0);

  // Always 6 ROWS per page; page size scales with the grid's column count so a
  // page is exactly 6 rows tall at any width. Cols track the grid breakpoints
  // below (1 / md:2 / xl:3) via matchMedia.
  const RANK_ROWS = 6;
  const rankCols = useRankCols();
  const RANK_PAGE_SIZE = RANK_ROWS * rankCols;

  // v_branch_dashboard_today (mig 1019) carries the same money columns as
  // v_branch_today_summary plus contracts_opened, so the ranking card gets the
  // contract count without a second round-trip.
  const leaderboardQuery = useQuery({
    queryKey: ['dashboard', 'leaderboard', sk, today],
    queryFn: () =>
      apiClient.get<BranchDashboardTodayRow[]>(
        `/v_branch_dashboard_today?bill_date=eq.${today}${sq}&order=received_total.desc`,
      ),
    enabled: showLeaderboard,
  });
  const branchesQuery = useQuery({
    queryKey: ['dashboard', 'branches'],
    queryFn: () =>
      apiClient.get<Branch[]>('/v_branches?is_active=is.true&branch_type=eq.INTERNAL&select=id,name,company_id&order=name'),
    enabled: showLeaderboard,
  });

  // Full ranked list: every in-scope branch, joined to today's summary (or ฿0).
  const rankedBranches = useMemo(() => {
    const summaryByBranch = new Map<number, BranchDashboardTodayRow>();
    (leaderboardQuery.data ?? []).forEach((r) => summaryByBranch.set(r.branch_id, r));

    // Restrict the branch universe to the current scope. Company scope → that
    // company's branches; holding/all → whichever branches came back (RLS-scoped).
    const branches = (branchesQuery.data ?? []).filter((b) =>
      scope.kind === 'company' ? b.company_id === scope.companyId : true,
    );

    return branches
      .map((b) => {
        const s = summaryByBranch.get(b.id);
        return {
          branch_id: b.id,
          name: b.name,
          received_total: s?.received_total ?? 0,
          received_cash: s?.received_cash ?? 0,
          received_transfer: s?.received_transfer ?? 0,
          received_wallet: s?.received_wallet ?? 0,
          contracts_opened: s?.contracts_opened ?? 0,
        };
      })
      .sort((a, b) => (b.received_total - a.received_total) || a.name.localeCompare(b.name));
  }, [leaderboardQuery.data, branchesQuery.data, scope]);

  const rankTotalPages = Math.max(1, Math.ceil(rankedBranches.length / RANK_PAGE_SIZE));
  const rankPageRows = rankedBranches.slice(rankPage * RANK_PAGE_SIZE, rankPage * RANK_PAGE_SIZE + RANK_PAGE_SIZE);
  const rankMax = Math.max(1, ...rankedBranches.map((x) => x.received_total));

  // Reset to page 1 when scope changes (branch set shifts) or the column count
  // changes (page size changes, current page may no longer exist).
  useEffect(() => { setRankPage(0); }, [sk, rankCols]);

  // ── Ranking card: flip to the month's opened-contracts report ──────────
  // Same RPC the รายงานเปิดสัญญา page uses; scope is JWT-bound server-side, so
  // no permission filter travels with it. Only fetched once the user flips.
  const [rankView, setRankView] = useState<'today' | 'month'>('today');
  const [rankMonth, setRankMonth] = useState<Date>(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const rankMonthIso = monthStartIso(rankMonth);
  const monthlyQuery = useQuery({
    queryKey: ['dashboard', 'contracts-opened-monthly', rankMonthIso],
    queryFn: () => apiClient.rpc<MonthlyRow[]>('fn_contracts_opened_monthly', {
      p_month: rankMonthIso,
      p_branch_id: null,
    }),
    enabled: showLeaderboard && rankView === 'month',
  });
  const monthPoints = useDayPoints(monthlyQuery.data ?? []);
  const monthTotals = useMonthTotals(monthPoints);
  const monthHasData = hasOpenedData(monthTotals);

  return (
    <>
      <MobileHeader className="mobile-header-scrolled-shadow md:hidden">
        <div className="mobile-header-start">
          <button
            className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current"
            aria-label="Open menu"
            onClick={() => window.dispatchEvent(new CustomEvent('sidemenu:open'))}
          >
            <ArrowRightFromLine size={18} />
          </button>
        </div>
        <div className="mobile-header-title mobile-header-title-truncate">
          {t('nav.dashboard')}
        </div>
        <div className="mobile-header-end w-nav" />
      </MobileHeader>

      <div className="page-content">
        <PushSubscribeBanner />

        {/* Desktop header with scope picker */}
        <div className="mb-4 flex-none max-md:hidden flex items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-3">
              <h1 className="heading-2">{t('nav.dashboard')}</h1>
              {/* Beside the title: the top-right corner is where approval notices float. */}
              <SimulationLink />
              <DailyBalanceLink />
            </div>
            <div className="text-subtle text-sm">
              <DateTime value={new Date().toISOString()} showTime={false} />
            </div>
            {actionCount > 0 && (
              <Badge color="warning" className="mt-2">
                {t('dashboard.actionCount', { count: actionCount })}
              </Badge>
            )}
          </div>
          <div className="flex flex-col items-end gap-2 min-w-0">
            {/* Holding-level users pick which side the report views show
                (operating branches / one fund) — renders nothing for others. */}
            <ReportSideSelect />
            <DashboardScopePicker scope={scope} onChange={setScope} />
            <ReceivingAccount
              show={isBranchUser}
              accounts={paymentAccounts}
              noAccount={isBranchUser && paymentAccountsQuery.isSuccess && paymentAccounts.length === 0}
              t={t}
            />
          </div>
        </div>

        {/* Mobile scope picker + receiving account */}
        <div className="mb-3 md:hidden flex flex-col gap-2">
          <div className="flex justify-end gap-2 empty:hidden"><SimulationLink /><DailyBalanceLink /></div>
          <ReportSideSelect />
          <DashboardScopePicker scope={scope} onChange={setScope} />
          <ReceivingAccount
            show={isBranchUser}
            accounts={paymentAccounts}
            noAccount={isBranchUser && paymentAccountsQuery.isSuccess && paymentAccounts.length === 0}
            t={t}
          />
        </div>

        {/* ── Action band ──────────────────────────────────────────────── */}
        {/* Always shown for staff: the Lost Mode card is for every role. Without MDM
            that card is gone, so someone with no other card here gets no empty band. */}
        <section
          className="mb-6"
          hidden={!(mdmEnabled || canReviewPartnerCases || canCheckCloseouts || showMoneyWork || canApprove)}
          data-testid="dashboard-action-band"
        >
          <h2 className="text-sm font-semibold text-subtle mb-3 uppercase tracking-wide">
            {t('dashboard.actionRequired')}
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {mdmEnabled && (
              <CountCard
                icon={<LockKeyhole size={20} />}
                title={t('dashboard.lostModeStuck')}
                count={lostModeStuckCount}
                isLoading={countersQuery.isLoading}
                isError={countersQuery.isError}
                error={countersQuery.error}
                subtitle={lostModeStuckCount > 0 ? t('dashboard.lostModeStuckSub') : undefined}
                to="/admin/nnf-extra/lost-mode-stuck"
                emptyText={t('dashboard.noLostModeStuck')}
                dangerWhenNonZero
              />
            )}

            {mdmEnabled && canViewSilent && (
              <CountCard
                icon={<MonitorX size={20} />}
                title={t('dashboard.silentWatch')}
                count={silentWatchCount}
                isLoading={countersQuery.isLoading}
                isError={countersQuery.isError}
                error={countersQuery.error}
                subtitle={silentWatchCount > 0 ? t('dashboard.silentWatchSub') : undefined}
                to="/admin/nnf-extra/silent-watch"
                emptyText={t('dashboard.noSilentWatch')}
              />
            )}

            {mdmEnabled && canViewParts && (
              <CountCard
                icon={<Replace size={20} />}
                title={t('dashboard.partsTask')}
                count={partsTaskCount}
                isLoading={countersQuery.isLoading}
                isError={countersQuery.isError}
                error={countersQuery.error}
                subtitle={partsTaskCount > 0 ? t('dashboard.partsTaskSub') : undefined}
                to="/admin/nnf-extra/parts-task"
                emptyText={t('dashboard.noPartsTask')}
              />
            )}

            {mdmEnabled && fieldFindCount > 0 && (
              <CountCard
                icon={<Radar size={20} />}
                title={t('dashboard.fieldFind')}
                count={fieldFindCount}
                isLoading={countersQuery.isLoading}
                isError={countersQuery.isError}
                error={countersQuery.error}
                subtitle={t('dashboard.fieldFindSub')}
                to="/admin/nnf-extra/field-find"
                emptyText=""
              />
            )}

            {canReviewPartnerCases && (
              <CountCard
                icon={<Store size={20} />}
                title={t('dashboard.partnerCasesWaiting')}
                count={partnerCaseCount}
                isLoading={partnerCasesQuery.isLoading}
                isError={partnerCasesQuery.isError}
                error={partnerCasesQuery.error}
                to="/admin/partner-cases"
                emptyText={t('dashboard.noPartnerCases')}
              />
            )}

            {canCheckCloseouts && (
              <CountCard
                icon={<Receipt size={20} />}
                title={t('dashboard.closeoutsWaiting')}
                count={closeoutCount}
                isLoading={closeoutsQuery.isLoading}
                isError={closeoutsQuery.isError}
                error={closeoutsQuery.error}
                to="/admin/partner-settlements"
                emptyText={t('dashboard.noCloseouts')}
              />
            )}

            {showMoneyWork && (
              <CountCard
                icon={<CalendarX size={20} />}
                title={t('dashboard.unclosedDays')}
                count={unclosedRow?.unclosed_day_count ?? 0}
                isLoading={unclosedQuery.isLoading}
                isError={unclosedQuery.isError}
                error={unclosedQuery.error}
                subtitle={
                  (unclosedRow?.max_days_overdue ?? 0) > 0
                    ? t('dashboard.unclosedSubtitle', {
                        branches: unclosedRow!.unclosed_branch_count ?? 0,
                        maxDays: unclosedRow!.max_days_overdue ?? 0,
                        amount: fmtCurrency(unclosedRow!.unclosed_amount),
                      })
                    : undefined
                }
                to="/admin/accounting/day-close"
                emptyText={t('dashboard.allClosed')}
              />
            )}

            {canApprove && (
              <CountCard
                icon={<ShieldCheck size={20} />}
                title={t('dashboard.pendingApprovals')}
                count={approvalsCount}
                isLoading={approvalsCardQuery.isLoading}
                isError={approvalsCardQuery.isError}
                error={approvalsCardQuery.error}
                subtitle={
                  // The summary's amount spans every kind; a scoped inbox has no
                  // total of its own, so it shows the count alone.
                  !scopedApprovals && (approvalsRow?.pending_count ?? 0) > 0
                    ? t('dashboard.amountTotal', { amount: fmtCurrency(approvalsRow!.pending_amount) })
                    : undefined
                }
                to="/admin/approvals"
                emptyText={t('dashboard.noApprovals')}
              />
            )}

            {showMoneyWork && (
              <>
                <CountCard
                  icon={<Receipt size={20} />}
                  title={t('dashboard.pendingSlips')}
                  count={submissionsRow?.pending_count ?? 0}
                  isLoading={submissionsQuery.isLoading}
                  isError={submissionsQuery.isError}
                  error={submissionsQuery.error}
                  subtitle={
                    (submissionsRow?.pending_count ?? 0) > 0
                      ? t('dashboard.amountTotal', { amount: fmtCurrency(submissionsRow!.pending_amount) })
                      : undefined
                  }
                  to="/admin/payment-submissions"
                  emptyText={t('dashboard.noSlips')}
                />

                <CountCard
                  icon={<AlertCircle size={20} />}
                  title={t('dashboard.reconMismatches')}
                  count={reconRow?.mismatch_count ?? 0}
                  isLoading={reconQuery.isLoading}
                  isError={reconQuery.isError}
                  error={reconQuery.error}
                  subtitle={
                    (reconRow?.mismatch_count ?? 0) > 0
                      ? t('dashboard.amountTotal', { amount: fmtCurrency(reconRow!.mismatch_amount) })
                      : undefined
                  }
                  to="/admin/accounting/bills"
                  emptyText={t('dashboard.noMismatches')}
                  dangerWhenNonZero
                />
              </>
            )}
          </div>
        </section>

        {/* ── Pending tasks ─────────────────────────────────────────────── */}
        {/* Always render both cards (zero shows a green-check empty state, like
            the action band) — hiding a card on zero looked broken next to the
            always-on action cards. Skip only on a hard query error, or for a
            user with no branch-money work (signing and device binding are
            branch jobs too). */}
        {/* The ready-to-close card is for every staff role that sees the list
            (collectors and sales included), not only the money roles. */}
        {((showMoneyWork && (!pendingSignQuery.isError || !deviceBindQuery.isError)) || !countersQuery.isError) && (
          <section className="mb-6">
            <h2 className="text-sm font-semibold text-subtle mb-3 uppercase tracking-wide">
              {t('dashboard.pendingTasks')}
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {showMoneyWork && !pendingSignQuery.isError && (
                <PendingSignCard
                  count={pendingSignCount}
                  rows={pendingSignRows}
                  isLoading={pendingSignQuery.isLoading}
                  t={t}
                />
              )}
              {showMoneyWork && !deviceBindQuery.isError && (
                <PendingDeviceBindCard
                  count={deviceBindCount}
                  maxDays={deviceBindMaxDays}
                  rows={deviceBindRows}
                  isLoading={deviceBindQuery.isLoading}
                  t={t}
                />
              )}
              {!countersQuery.isError && (
                <ReadyToCloseCard
                  count={readyToCloseCount}
                  rows={readyToCloseRows}
                  isLoading={countersQuery.isLoading}
                  t={t}
                />
              )}
              {!countersQuery.isError && (
                <DeviceUnboundCard
                  count={deviceUnboundCount}
                  rows={deviceUnboundRows}
                  isLoading={countersQuery.isLoading}
                  t={t}
                />
              )}
            </div>
          </section>
        )}

        {/* ── Today KPIs ───────────────────────────────────────────────── */}
        <section className="mb-6">
          <h2 className="text-sm font-semibold text-subtle mb-3 uppercase tracking-wide">
            {t('dashboard.todayPulse')}
            <span className="ml-2 normal-case font-normal text-subtle">
              · {scopeLabel(scope, t)}
            </span>
            {/* Fund side chosen above — repeat it next to the numbers so nobody
                reads fund money as branch money. */}
            <ReportSideTag className="ml-2" />
          </h2>

          {/* The income cards' read failing must not take the instalments card
              with it — it has its own RPC and its own error. */}
          {todayQuery.isError && <div className="mb-3"><ErrorPanel error={todayQuery.error} /></div>}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {/* งวดครบกำหนดวันนี้ (mig 1863) — first in this section, never in
                "ต้องทำ": due today is still inside the 3-day grace. */}
            {canSeeCollectionDaily && <CollectionTodayCard scope={scope} />}
            {!todayQuery.isError && (<>
              <BreakdownCard
                icon={<TrendingUp size={18} className="text-success" />}
                title={t('dashboard.income.title')}
                rows={[
                  has(todayRow?.received_cash)     && { label: t('dashboard.income.cash'),       amount: todayRow!.received_cash! },
                  has(todayRow?.received_transfer) && { label: t('dashboard.income.transfer'),   amount: todayRow!.received_transfer! },
                  has(todayRow?.received_wallet)   && { label: t('dashboard.income.wallet'),     amount: todayRow!.received_wallet! },
                  has(todayRow?.received_total)    && { label: t('dashboard.income.total'),      amount: todayRow!.received_total!, emphasize: true },
                  has(todayRow?.remit_holding)     && { label: t('dashboard.income.toHolding'),  amount: todayRow!.remit_holding! },
                  has(todayRow?.remit_company)     && { label: t('dashboard.income.toCompany'),  amount: todayRow!.remit_company! },
                ].filter(Boolean) as BreakdownRow[]}
                footer={<DeltaLine delta={delta} t={t} />}
              />

              <BreakdownCard
                icon={<TrendingDown size={18} className="text-danger" />}
                title={t('dashboard.expense.title')}
                rows={[
                  has(todayRow?.refund_cash)     && { label: t('dashboard.expense.creditNoteCash'),     amount: Math.abs(todayRow!.refund_cash!) },
                  has(todayRow?.refund_transfer) && { label: t('dashboard.expense.creditNoteTransfer'), amount: Math.abs(todayRow!.refund_transfer!) },
                  has(todayRow?.refund_total)    && {
                    label: t('dashboard.expense.creditNoteTotal'),
                    amount: Math.abs(todayRow!.refund_total!),
                    emphasize: true,
                    tone: (todayRow!.refund_total ?? 0) !== 0 ? 'danger' : 'default',
                  },
                ].filter(Boolean) as BreakdownRow[]}
              />

              <BreakdownCard
                icon={<FileText size={18} className="text-info" />}
                title={t('dashboard.kpi.bills')}
                rows={[
                  has(todayRow?.contract_bill_count) && {
                    label: t('dashboard.bills.contract'),
                    count: todayRow!.contract_bill_count!,
                    amount: todayRow?.contract_amount,
                  },
                  has(todayRow?.retail_bill_count) && {
                    label: t('dashboard.bills.retail'),
                    count: todayRow!.retail_bill_count!,
                    amount: todayRow?.retail_amount,
                  },
                  has(todayRow?.bill_count) && {
                    label: t('dashboard.bills.total'),
                    count: todayRow!.bill_count!,
                    amount: todayRow?.total_amount,
                    emphasize: true,
                  },
                  has(todayRow?.pending_bill_count) && {
                    label: t('dashboard.bills.pending'),
                    count: todayRow!.pending_bill_count!,
                    amount: todayRow?.pending_amount,
                    tone: (todayRow!.pending_bill_count ?? 0) > 0 ? 'warning' : 'default',
                  },
                ].filter(Boolean) as BreakdownRow[]}
              />
            </>)}
          </div>
        </section>

        {/* ── Branch ranking (CA/HA only) ──────────────────────────────── */}
        {showLeaderboard && (
          <section>
            <div className="border border-line bg-surface rounded-lg p-4">
              {/* Header — title/hint on the left, view toggle on the right. The
                  toggle flips the same card between today's branch ranking and
                  the month's opened-contracts chart (both are "who opened what"). */}
              <div className="flex items-start justify-between gap-3 mb-3">
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold mb-1">
                    {rankView === 'today' ? t('dashboard.branchRanking') : t('dashboard.rankMonthTitle')}
                  </h3>
                  <div className="text-xs text-subtle">
                    {rankView === 'today' ? t('dashboard.branchRankingHint') : t('dashboard.rankMonthHint')}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {rankView === 'month' && (
                    <div className="max-sm:hidden" style={{ width: '11rem' }}>
                      <MonthPicker value={rankMonth} onChange={setRankMonth} lang={i18n.language} />
                    </div>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    startIcon={rankView === 'today' ? <CalendarRange size={16} /> : <Trophy size={16} />}
                    onClick={() => setRankView((v) => (v === 'today' ? 'month' : 'today'))}
                  >
                    {rankView === 'today' ? t('dashboard.rankFlipToMonth') : t('dashboard.rankFlipToToday')}
                  </Button>
                </div>
              </div>
              {rankView === 'month' && (
                <div className="sm:hidden mb-3">
                  <MonthPicker value={rankMonth} onChange={setRankMonth} lang={i18n.language} />
                </div>
              )}
              {rankView === 'month' ? (
                <MonthOpenedView
                  loading={monthlyQuery.isLoading}
                  fetching={monthlyQuery.isFetching}
                  hasData={monthHasData}
                  points={monthPoints}
                  totals={monthTotals}
                  t={t}
                />
              ) : leaderboardQuery.isLoading || branchesQuery.isLoading ? (
                <div className="text-sm text-subtle py-6 text-center">—</div>
              ) : rankedBranches.length === 0 ? (
                <div className="text-sm text-subtle py-6 text-center">
                  {t('common.noData')}
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-6 gap-y-3">
                    {rankPageRows.map((b, i) => {
                      const rank = rankPage * RANK_PAGE_SIZE + i + 1;
                      const pct = (b.received_total / rankMax) * 100;
                      return (
                        <div key={b.branch_id}>
                          <div className="flex items-center justify-between gap-2 text-sm mb-1">
                            <span className="truncate flex items-center gap-2 min-w-0">
                              <span className="text-subtle tabular-nums w-6 shrink-0">{rank}.</span>
                              <span className="truncate">{b.name}</span>
                              {/* Contracts opened today — a count, not baht, so it
                                  sits beside the name rather than on the money line
                                  below. Hidden at 0 to keep quiet branches clean. */}
                              {b.contracts_opened > 0 && (
                                <Badge size="xs" color="info" className="shrink-0">
                                  {t('dashboard.contractsOpenedBadge', { count: b.contracts_opened })}
                                </Badge>
                              )}
                            </span>
                            <span className="font-medium whitespace-nowrap tabular-nums">
                              {fmtCurrency(b.received_total)}
                            </span>
                          </div>
                          <div className="ml-8">
                            <SegmentBar max={100} segments={[{ value: pct, className: 'bg-primary' }]} />
                          </div>
                          <div className="text-xs text-subtle mt-1 ml-8">
                            {t('dashboard.kpi.cashTransferWallet', {
                              cash: fmtCurrency(b.received_cash),
                              transfer: fmtCurrency(b.received_transfer),
                              wallet: fmtCurrency(b.received_wallet),
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {rankTotalPages > 1 && (
                    <div className="mt-4 flex items-center justify-end gap-3 text-sm">
                      <span className="text-subtle tabular-nums">
                        {t('dashboard.rankPageOf', { page: rankPage + 1, total: rankTotalPages })}
                      </span>
                      <div className="flex items-center gap-1">
                        <Button
                          variant="outline"
                          size="sm"
                          className="btn-icon-sm"
                          startIcon={<ChevronLeft size={16} />}
                          disabled={rankPage === 0}
                          onClick={() => setRankPage((p) => Math.max(0, p - 1))}
                          aria-label={t('common.previous', { defaultValue: 'Previous' })}
                        />
                        <Button
                          variant="outline"
                          size="sm"
                          className="btn-icon-sm"
                          startIcon={<ChevronRight size={16} />}
                          disabled={rankPage >= rankTotalPages - 1}
                          onClick={() => setRankPage((p) => Math.min(rankTotalPages - 1, p + 1))}
                          aria-label={t('common.next', { defaultValue: 'Next' })}
                        />
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </section>
        )}
      </div>
    </>
  );
}

// ── Sub-components ────────────────────────────────────────────────────────


// Today's receiving account — branch-level users only. Compact, right-aligned
// in the desktop header so it doesn't push the title down. Account number
// styled to match BranchPaymentAccountField (white, bold, wide tracking).
function ReceivingAccount({
  show,
  accounts,
  noAccount,
  t,
}: {
  show: boolean;
  accounts: BranchPaymentAccount[];
  noAccount: boolean;
  t: (k: string, opts?: Record<string, unknown>) => string;
}) {
  const [qr, setQr] = useState<AccountQr | null>(null);

  if (!show) return null;

  if (accounts.length > 0) {
    // Stable channel order: STORE_FRONT then INSTALLMENT.
    const order: Record<string, number> = { STORE_FRONT: 0, INSTALLMENT: 1 };
    const sorted = [...accounts].sort((a, b) => (order[a.channel] ?? 9) - (order[b.channel] ?? 9));
    return (
      <>
        {/* Side by side from 1024px; one account per row below (a phone, or an iPad where the box sits beside the title), where three
            columns left each word on its own line. Screen breakpoints, not a
            container query: on wide screens this box shrinks to its content in
            the header, and a size container there collapses to nothing. */}
        <div className="rounded-lg bg-surface px-4 py-3 max-w-full">
          <div className="text-xs text-subtle mb-2">{t('dashboard.receivingAccount')}</div>
          <div className="flex flex-col divide-y divide-line lg:flex-row lg:divide-y-0 lg:divide-x">
            {sorted.map((account) => {
              return (
                <div key={account.channel} className="min-w-0 flex-1 py-2.5 first:pt-0 last:pb-0 lg:py-0 lg:px-3 lg:first:pl-0 lg:last:pr-0">
                  {/* line 1 — channel label + override badge */}
                  <div className="text-xs text-subtle mb-1 flex items-center gap-1.5">
                    <span className="truncate">{t(`bankChannel.channel_${account.channel}`, { defaultValue: account.channel })}</span>
                    {account.source === 'OVERRIDE' && (
                      <Badge color="warning" size="sm">{t('dashboard.receivingAccountOverride')}</Badge>
                    )}
                  </div>
                  {/* the account — own branch, no "where"; PromptPay id stands in
                      for the number, "QR" for a QR-only account */}
                  {/* Stacked: the QR button sits at the row's end; side by side: under the account. */}
                  <div className="flex items-center gap-3 lg:block">
                  <BankAccountLine
                    className="flex-1"
                    showWhere={false}
                    wrap
                    account={{
                      ...account,
                      account_number_display: account.account_number_display ?? account.account_number ?? account.promptpay_id,
                    }}
                  />
                  {/* line 5 — show QR button (only when a QR image exists) */}
                  {account.qr_media && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="shrink-0 lg:mt-2"
                      startIcon={<QrCode size={14} />}
                      onClick={() => setQr({
                        title: t('partnerAccounts.qrTitle', { channel: t(`bankChannel.channel_${account.channel}`, { defaultValue: account.channel }) }),
                        hint: t(`partnerAccounts.qrHint_${account.channel}`, { defaultValue: '' }) || undefined,
                        account: { ...account, account_number_display: account.account_number_display ?? account.account_number ?? account.promptpay_id },
                        qrKey: account.qr_media!.paths.original,
                      })}
                    >
                      {t('dashboard.showQr')}
                    </Button>
                  )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        <AccountQrModal qr={qr} onClose={() => setQr(null)} />
      </>
    );
  }

  if (noAccount) {
    return (
      <div className="flex items-center gap-2 rounded-md border border-warning-border bg-warning-soft px-3 py-1.5 text-xs text-warning-fg max-w-full">
        <AlertCircle size={14} className="shrink-0" />
        <span className="truncate">{t('dashboard.noReceivingAccount')}</span>
      </div>
    );
  }

  return null;
}


interface CountCardProps {
  icon: React.ReactNode;
  title: string;
  count: number;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  subtitle?: string;
  to?: string;
  emptyText: string;
  dangerWhenNonZero?: boolean;
}

function CountCard({ icon, title, count, isLoading, isError, error, subtitle, to, emptyText, dangerWhenNonZero }: CountCardProps) {
  const tone: 'ok' | 'warning' | 'danger' =
    isError ? 'danger'
    : count === 0 ? 'ok'
    : dangerWhenNonZero ? 'danger'
    : 'warning';

  const toneClass =
    tone === 'danger'
      ? 'border-danger-border bg-danger-soft'
      : tone === 'warning'
        ? 'border-warning-border bg-warning-soft'
        : 'border-line bg-surface';
  const iconColor = tone === 'danger' ? 'text-danger' : tone === 'warning' ? 'text-warning-fg' : 'text-success';

  const cls = `block border ${toneClass} rounded-lg p-4`;

  const header = (
    <div className="flex items-start justify-between gap-2 mb-2">
      <div className="flex items-center gap-2">
        <span className={iconColor}>{icon}</span>
        <h3 className="text-sm font-semibold">{title}</h3>
      </div>
      {to && !isError && <ChevronRight size={16} className="text-subtle" />}
    </div>
  );

  let body: React.ReactNode;
  if (isError) {
    body = <ErrorBody error={error} />;
  } else if (isLoading) {
    body = (
      <div className="flex items-baseline gap-2">
        <span className="text-2xl font-semibold text-subtle">—</span>
      </div>
    );
  } else {
    body = count === 0 ? (
      <div className="text-sm text-subtle flex items-center gap-1.5 min-h-9">
        <CheckCircle2 size={16} className="text-success" />
        {emptyText}
      </div>
    ) : (
      <div className="flex items-baseline gap-2 mb-1">
        <span className="text-2xl font-semibold tabular-nums">{count}</span>
        {subtitle && (
          <span className="text-xs text-subtle tabular-nums truncate">{subtitle}</span>
        )}
      </div>
    );
  }

  if (to && !isError) {
    return (
      <Link to={to} className={`${cls} hover:shadow-sm transition-shadow no-underline text-current`}>
        {header}
        {body}
      </Link>
    );
  }
  return (
    <div className={cls}>
      {header}
      {body}
    </div>
  );
}

// Card for "contracts pending device bind". Shows count + max days plus a
// preview list of the oldest few. Drills into the contracts search page —
// currently with no built-in pending_device filter, so users will land on the
// full list (TODO: add filter once available).
function PendingDeviceBindCard({
  count,
  maxDays,
  rows,
  isLoading,
  t,
}: {
  count: number;
  maxDays: number;
  rows: PendingDeviceBindRow[];
  isLoading: boolean;
  t: (k: string, opts?: Record<string, unknown>) => string;
}) {
  const isEmpty = !isLoading && count === 0;
  const tone = isEmpty ? 'ok' : maxDays >= 7 ? 'danger' : 'warning';
  const toneClass =
    tone === 'danger'
      ? 'border-danger-border bg-danger-soft'
      : tone === 'warning'
        ? 'border-warning-border bg-warning-soft'
        : 'border-line bg-surface';
  const iconColor =
    tone === 'danger' ? 'text-danger' : tone === 'warning' ? 'text-warning-fg' : 'text-success';

  return (
    <Link
      to="/admin/contracts/pending-pairing"
      className={`block border ${toneClass} rounded-lg p-4 hover:shadow-sm transition-shadow no-underline text-current`}
    >
      <div className="flex items-start justify-between gap-2 mb-2">
        <div className="flex items-center gap-2">
          <Smartphone size={20} className={iconColor} />
          <h3 className="text-sm font-semibold">{t('dashboard.pendingDeviceBind')}</h3>
        </div>
        <ChevronRight size={16} className="text-subtle" />
      </div>
      {isEmpty ? (
        <div className="text-sm text-subtle flex items-center gap-1.5 min-h-9">
          <CheckCircle2 size={16} className="text-success" />
          {t('dashboard.noPendingDeviceBind')}
        </div>
      ) : (
        <div className="flex items-baseline gap-2 mb-3">
          <span className="text-2xl font-semibold tabular-nums">{isLoading ? '—' : count}</span>
          {!isLoading && maxDays > 0 && (
            <span className="text-xs text-subtle tabular-nums">
              {t('dashboard.overdueDays', { count: maxDays })}
            </span>
          )}
        </div>
      )}
      {rows.length > 0 && (
        <ul className="divide-y divide-line border-t border-line">
          {rows.map((r) => (
            <li key={r.id} className="py-1.5 flex items-center justify-between gap-3 text-small">
              <span className="flex items-baseline gap-1 min-w-0">
                <span className="entity-code shrink-0">{r.code_display}</span>
                <span className="truncate text-subtle">
                  {r.customer_name && <span> · {r.customer_name}</span>}
                  {r.model_name && <span> · {r.model_name}</span>}
                </span>
              </span>
              <span className="text-xs text-subtle tabular-nums whitespace-nowrap">
                {t('dashboard.overdueDays', { count: r.days_pending })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Link>
  );
}

// Card for "fully paid, still ACTIVE". The headline links to the list page;
// each row opens that contract in the same list, where the close button is.
// Green when nothing waits, yellow otherwise — waiting here costs no money, it
// is just a job nobody has done yet.
function ReadyToCloseCard({
  count,
  rows,
  isLoading,
  t,
}: {
  count: number;
  rows: ReadyToCloseRow[];
  isLoading: boolean;
  t: (k: string, opts?: Record<string, unknown>) => string;
}) {
  const isEmpty = !isLoading && count === 0;
  const toneClass = isEmpty ? 'border-line bg-surface' : 'border-warning-border bg-warning-soft';
  const iconColor = isEmpty ? 'text-success' : 'text-warning-fg';
  const longestWait = rows[0]?.waiting_days ?? null;

  return (
    <div className={`border ${toneClass} rounded-lg p-4`}>
      <Link
        to="/admin/contracts/ready-to-close"
        className="flex items-start justify-between gap-2 mb-2 no-underline text-current hover:text-primary-fg"
      >
        <div className="flex items-center gap-2">
          <FileCheck2 size={20} className={iconColor} />
          <h3 className="text-sm font-semibold">{t('nav.readyToClose')}</h3>
        </div>
        <ChevronRight size={16} className="text-subtle" />
      </Link>
      {isEmpty ? (
        <div className="text-sm text-subtle flex items-center gap-1.5 min-h-9">
          <CheckCircle2 size={16} className="text-success" />
          {t('readyToClose.empty')}
        </div>
      ) : (
        <div className="flex items-baseline gap-2 mb-3">
          <span className="text-2xl font-semibold tabular-nums">{isLoading ? '—' : count > 99 ? '99+' : count}</span>
          {!isLoading && longestWait != null && (
            <span className="text-xs text-subtle tabular-nums">
              {t('readyToClose.longestWait', { count: longestWait })}
            </span>
          )}
        </div>
      )}
      {rows.length > 0 && (
        <ul className="divide-y divide-line border-t border-line">
          {rows.map((r) => {
            const amount = nextStepAmount(r);
            return (
              <li key={r.id}>
                <Link
                  to={`/admin/contracts/ready-to-close/${r.id}`}
                  className="py-1.5 flex flex-col items-start gap-1 text-small no-underline text-current hover:text-primary-fg"
                >
                  {/* Two lines: the card is too narrow for the full code, the badge and the
                      waiting days on one line, and a record code is never cut. */}
                  <span className="flex items-baseline justify-between gap-3 self-stretch min-w-0">
                    <span className="flex items-baseline gap-1 min-w-0">
                      <span className="entity-code shrink-0">{r.code_display ?? r.code}</span>
                      {r.customer_name && <span className="truncate text-subtle">· {r.customer_name}</span>}
                    </span>
                    {r.waiting_days != null && (
                      <span className="text-xs text-subtle tabular-nums whitespace-nowrap shrink-0">
                        {t('readyToClose.waitingDays', { count: r.waiting_days })}
                      </span>
                    )}
                  </span>
                  <Badge size="xs" color={nextStepColor(r.next_step)}>
                    {t(`readyToClose.step_${r.next_step}`, { defaultValue: r.next_step })}
                    {amount > 0 && ` ${fmtCurrency(amount)}`}
                  </Badge>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// Card for "device unbound, no new device yet". Facts only — no "should
// terminate": a swap or a return, only staff know. Yellow when any wait (the
// instalments and late fees keep running), quiet when none.
function DeviceUnboundCard({
  count,
  rows,
  isLoading,
  t,
}: {
  count: number;
  rows: DeviceUnboundRow[];
  isLoading: boolean;
  t: (k: string, opts?: Record<string, unknown>) => string;
}) {
  const isEmpty = !isLoading && count === 0;
  const toneClass = isEmpty ? 'border-line bg-surface' : 'border-warning-border bg-warning-soft';
  const iconColor = isEmpty ? 'text-success' : 'text-warning-fg';
  const longest = rows[0]?.unbound_days ?? null;

  return (
    <div className={`border ${toneClass} rounded-lg p-4`}>
      <Link
        to="/admin/contracts/device-unbound"
        className="flex items-start justify-between gap-2 mb-2 no-underline text-current hover:text-primary-fg"
      >
        <div className="flex items-center gap-2">
          <Unlink size={20} className={iconColor} />
          <h3 className="text-sm font-semibold">{t('nav.deviceUnbound')}</h3>
        </div>
        <ChevronRight size={16} className="text-subtle" />
      </Link>
      {isEmpty ? (
        <div className="text-sm text-subtle flex items-center gap-1.5 min-h-9">
          <CheckCircle2 size={16} className="text-success" />
          {t('deviceUnbound.empty')}
        </div>
      ) : (
        <div className="flex items-baseline gap-2 mb-3">
          <span className="text-2xl font-semibold tabular-nums">{isLoading ? '—' : count > 99 ? '99+' : count}</span>
          {!isLoading && longest != null && (
            <span className="text-xs text-subtle tabular-nums">
              {t('deviceUnbound.longest', { count: longest })}
            </span>
          )}
        </div>
      )}
      {rows.length > 0 && (
        <ul className="divide-y divide-line border-t border-line">
          {rows.map((r) => (
            <li key={r.id}>
              <Link
                to={`/admin/contracts/device-unbound/${r.id}`}
                className="py-1.5 flex items-center justify-between gap-3 text-small no-underline text-current hover:text-primary-fg"
              >
                <span className="flex items-baseline gap-1 min-w-0">
                  <span className="entity-code shrink-0">{r.code_display ?? r.code}</span>
                  <span className="truncate text-subtle">
                    {r.customer_name && <span> · {r.customer_name}</span>}
                    {r.unbind_reason?.trim() && <span> · {r.unbind_reason.trim()}</span>}
                  </span>
                </span>
                {r.unbound_days != null && (
                  <span className="text-xs text-subtle tabular-nums whitespace-nowrap shrink-0">
                    {t('deviceUnbound.unboundDays', { count: r.unbound_days })}
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Card for "contracts awaiting signature" (PENDING_SIGN). There's no single
// list page for this action_type, so the card itself isn't a link — each
// preview row deep-links to that contract's signing tab instead. Tone turns
// danger when any previewed deadline is already past — there's no BE expiry
// sweep, so an overdue COLLECTING batch lingers here and should read as urgent.
function PendingSignCard({
  count,
  rows,
  isLoading,
  t,
}: {
  count: number;
  rows: PendingSignRow[];
  isLoading: boolean;
  t: (k: string, opts?: Record<string, unknown>) => string;
}) {
  const now = Date.now();
  const daysUntil = (iso: string | null): number | null => {
    if (!iso) return null;
    return Math.ceil((new Date(iso).getTime() - now) / 86_400_000);
  };
  const isEmpty = !isLoading && count === 0;
  // Soonest deadline drives the headline + tone (rows are deadline.asc).
  const soonest = rows[0]?.deadline ?? null;
  const soonestDays = daysUntil(soonest);
  const anyExpired = rows.some((r) => {
    const d = daysUntil(r.deadline);
    return d !== null && d < 0;
  });
  const tone = isEmpty ? 'ok' : anyExpired ? 'danger' : 'warning';
  const toneClass =
    tone === 'danger'
      ? 'border-danger-border bg-danger-soft'
      : tone === 'warning'
        ? 'border-warning-border bg-warning-soft'
        : 'border-line bg-surface';
  const iconColor =
    tone === 'danger' ? 'text-danger' : tone === 'warning' ? 'text-warning-fg' : 'text-success';

  const deadlineLabel = (iso: string | null): string | null => {
    const d = daysUntil(iso);
    if (d === null) return null;
    return d < 0 ? t('dashboard.signExpired') : t('dashboard.expiresInDays', { n: d });
  };

  return (
    <div className={`border ${toneClass} rounded-lg p-4`}>
      <div className="flex items-center gap-2 mb-2">
        <PenLine size={20} className={iconColor} />
        <h3 className="text-sm font-semibold">{t('dashboard.pendingSign')}</h3>
      </div>
      {isEmpty ? (
        <div className="text-sm text-subtle flex items-center gap-1.5 min-h-9">
          <CheckCircle2 size={16} className="text-success" />
          {t('dashboard.noPendingSign')}
        </div>
      ) : (
        <div className="flex items-baseline gap-2 mb-3">
          <span className="text-2xl font-semibold tabular-nums">{isLoading ? '—' : count}</span>
          {!isLoading && soonestDays !== null && (
            <span className={`text-xs tabular-nums ${anyExpired ? 'text-danger' : 'text-subtle'}`}>
              {deadlineLabel(soonest)}
            </span>
          )}
        </div>
      )}
      {rows.length > 0 && (
        <ul className="divide-y divide-line border-t border-line">
          {rows.map((r) => {
            const label = deadlineLabel(r.deadline);
            const rowExpired = (daysUntil(r.deadline) ?? 0) < 0;
            return (
              <li key={r.contract_id}>
                <Link
                  to={`/admin/contracts/search/${r.contract_id}?tab=signing`}
                  className="py-1.5 flex items-center justify-between gap-3 text-small no-underline text-current hover:text-primary-fg"
                >
                  <span className="flex items-baseline gap-1 min-w-0">
                    <span className="entity-code shrink-0">{r.contract_code_display}</span>
                    {r.customer_name && <span className="truncate text-subtle">· {r.customer_name}</span>}
                  </span>
                  {label && (
                    <span className={`text-xs tabular-nums whitespace-nowrap ${rowExpired ? 'text-danger' : 'text-subtle'}`}>
                      {label}
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function ErrorBody({ error }: { error: unknown }) {
  let msg: string;
  if (error instanceof ApiError) {
    const status = error.httpStatus ? `${error.httpStatus} ` : '';
    msg = `${status}${error.message || error.code}`;
  } else if (error instanceof Error) {
    msg = error.message;
  } else {
    msg = 'Unknown error';
  }
  return (
    <div className="flex items-start gap-2 text-xs">
      <XCircle size={14} className="text-danger shrink-0 mt-0.5" />
      <span className="text-danger break-words">{msg}</span>
    </div>
  );
}

function ErrorPanel({ error }: { error: unknown }) {
  return (
    <div className="alert alert-danger">
      <XCircle size={16} />
      <ErrorBody error={error} />
    </div>
  );
}

interface BreakdownRow {
  label: string;
  count?: number;
  amount?: number;
  tone?: 'default' | 'success' | 'info' | 'warning' | 'danger';
  emphasize?: boolean;
}

function BreakdownCard({ icon, title, rows, footer }: { icon: React.ReactNode; title: string; rows: BreakdownRow[]; footer?: React.ReactNode }) {
  return (
    <div className="border border-line bg-surface rounded-lg p-4">
      <div className="flex items-center gap-2 mb-3">
        {icon}
        <h3 className="text-sm font-semibold">{title}</h3>
      </div>
      {rows.length === 0 ? (
        <div className="text-xs text-subtle">—</div>
      ) : (
        <>
          <ul className="divide-y divide-line">
          {rows.map((r) => {
            const toneCls =
              r.tone === 'success' ? 'text-success'
              : r.tone === 'info' ? 'text-info'
              : r.tone === 'warning' ? 'text-warning-fg'
              : r.tone === 'danger' ? 'text-danger'
              : '';
            const rowCls = r.emphasize ? 'font-semibold' : '';
            const amountOnly = r.count === undefined && r.amount !== undefined;
            return (
              <li key={r.label} className={`py-1.5 flex items-center justify-between gap-3 text-sm ${rowCls}`}>
                <span className="truncate text-subtle">{r.label}</span>
                <span className="flex items-baseline gap-2 whitespace-nowrap">
                  {r.count !== undefined && (
                    <span className={`tabular-nums ${toneCls}`}>{r.count}</span>
                  )}
                  {r.amount !== undefined && (
                    <span className={`tabular-nums ${amountOnly ? toneCls : 'text-xs text-subtle'}`}>
                      {fmtCurrency(r.amount)}
                    </span>
                  )}
                </span>
              </li>
            );
          })}
          </ul>
          {footer && <div className="mt-2 pt-2 border-t border-line">{footer}</div>}
        </>
      )}
    </div>
  );
}

function DeltaLine({
  delta,
  t,
}: {
  delta: { pct: number; lastWeek: number } | null;
  t: (k: string, opts?: Record<string, unknown>) => string;
}) {
  if (!delta) {
    return (
      <div className="text-xs text-subtle">{t('dashboard.delta.noBaseline')}</div>
    );
  }
  const sign = delta.pct >= 0 ? '+' : '';
  const tone = delta.pct >= 0 ? 'text-success' : 'text-danger';
  return (
    <div className="text-xs text-subtle flex items-center justify-between gap-2">
      <span>{t('dashboard.delta.vsLastWeek')}</span>
      <span className="flex items-baseline gap-2 whitespace-nowrap">
        <span className={`tabular-nums font-medium ${tone}`}>{sign}{delta.pct.toFixed(1)}%</span>
        <span className="tabular-nums">{fmtCurrency(delta.lastWeek)}</span>
      </span>
    </div>
  );
}

function has<T>(v: T | null | undefined): v is T {
  return v !== null && v !== undefined;
}

// Column count for the branch-ranking grid, tracking its Tailwind breakpoints
// (1 col default, md:2 ≥768px, xl:3 ≥1280px). Drives page size = 6 rows × cols.
function useRankCols(): number {
  const [cols, setCols] = useState(1);
  useEffect(() => {
    const xl = window.matchMedia('(min-width: 1280px)');
    const md = window.matchMedia('(min-width: 768px)');
    const update = () => setCols(xl.matches ? 3 : md.matches ? 2 : 1);
    update();
    xl.addEventListener('change', update);
    md.addEventListener('change', update);
    return () => {
      xl.removeEventListener('change', update);
      md.removeEventListener('change', update);
    };
  }, []);
  return cols;
}

// Empty-state row keyed to which view we queried. Zero-fills only the columns
// the view is known to return so the card shape matches the populated case.
function zerosFor(scope: Scope): TodayRollup {
  const base: TodayRollup = {
    bill_count: 0,
    received_total: 0,
    refund_total: 0,
    remit_total: 0,
    total_amount: 0,
    contract_amount: 0,
    retail_amount: 0,
    pending_bill_count: 0,
    pending_amount: 0,
  };
  if (scope.kind === 'branch' || scope.kind === 'company') {
    return {
      ...base,
      contract_bill_count: 0,
      retail_bill_count: 0,
      received_cash: 0,
      received_transfer: 0,
      received_wallet: 0,
      refund_cash: 0,
      refund_transfer: 0,
      remit_company: 0,
      remit_holding: 0,
      journal_bill_count: 0,
      journal_amount: 0,
      total_paid: 0,
    };
  }
  return base;
}

function scopeLabel(scope: Scope, t: (k: string) => string): string {
  switch (scope.kind) {
    case 'branch':  return t('dashboard.scope.branch');
    case 'company': return t('dashboard.scope.company');
    case 'holding': return t('dashboard.scope.holding');
    case 'all':     return t('dashboard.scope.all');
  }
}
