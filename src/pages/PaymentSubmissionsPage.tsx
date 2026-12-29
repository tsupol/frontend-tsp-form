import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import {
  PageNav, PageNavPanel, DataTable, MobileHeader, Badge, Select, Button, useSnackbarContext,
} from 'tsp-form';
import { ArrowLeft, ArrowRightFromLine, CheckCircle, ChevronLeft, ChevronRight, Inbox, ListChecks, StickyNote, Columns2 } from 'lucide-react';
import { apiClient } from '../lib/api';
import { bangkokDaysAgo, bangkokTime, fmtCurrency, formatRelativeAgo } from '../lib/format';
import { AppDeviceMark } from '../components/appDevice/AppDeviceMark';
import { SlipSentDayTag } from '../components/SlipSentDay';
import { isSearchable } from '../lib/searchKeyword';
import { useAuth } from '../contexts/AuthContext';
import { wsClient } from '../lib/api/ws';
import {
  SubmissionReviewPanel,
  SubmissionContractInfoLine,
  submissionStatusColor as statusColor,
  type SubmissionRow,
  type SubmissionStatus,
} from '../components/SubmissionReviewPanel';
import { SlipDupCompareModal } from '../components/SlipDupCompareModal';
import { isQuietDuplicate } from '../components/slipReviewHelpers';
import type { JumpRequest } from '../hooks/useJumpFlash';
import { useNavGuard } from '../contexts/NavGuardContext';
import { SlipPayoffBadge } from '../components/SlipPayoff';
import { SlipMoneyBadge } from '../components/SlipMoneySection';
import { useSlipMoneyCheck } from '../lib/slipMoney';
import { SearchInput } from '../components/SearchInput';
import { FilterBar } from '../components/FilterBar';
import { OverflowTabs } from '../components/OverflowTabs';
import { middleClick } from '../lib/middleClick';

const COMPANY_TIER_ROLES = new Set([
  'COMPANY_ADMIN', 'COMPANY_ACCOUNTANT', 'COMPANY_COLLECTOR',
  'COMPANY_INVENTORY', 'COMPANY_REPO',
]);

// Pending first (most actionable), then Approved, Rejected, Cancelled.
const STATUS_TABS = ['PENDING_REVIEW', 'APPROVED', 'REJECTED', 'CANCELLED'] as const satisfies readonly SubmissionStatus[];
const DEFAULT_STATUS: SubmissionStatus = 'PENDING_REVIEW';
const BASE_PATH = '/admin/payment-submissions';
export const SLIP_RECONCILE_PATH = '/admin/slip-reconcile';
// matched_via codes this screen has words for (mig 1867); others show nothing.
const MATCHED_VIA = new Set(['SENDER_TYPED', 'SENDER_SLIP', 'STAFF_NOTE']);

// fn_payment_submission_search (mig 1045). Rows carry the same columns as
// v_payment_submissions, so SubmissionRow is reused as-is.
type SearchResponse = {
  page: number;
  per_page: number;
  count: number;
  has_more: boolean;
  pending_count: number;
  submissions: SubmissionRow[];
};

// ── Page ───────────────────────────────────────────────────────────────────
// PageNav two-panel: status tabs + slip rail on the left, the selected slip's
// review panel on the right. Tab and slip live in the address
// (/admin/payment-submissions/<id>?status=X); each tab remembers its own slip.

export function PaymentSubmissionsPage() {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const { addSnackbar } = useSnackbarContext();
  const { user, isDealPartner } = useAuth();
  const navigate = useNavigate();
  // ตรวจสลิปชนบัญชี (work order 1868): a separate page; ctrl / middle click
  // opens it in a new tab. A deal-partner shop has no such page.
  const openReconcile = (newTab: boolean) => {
    if (newTab) window.open(SLIP_RECONCILE_PATH, '_blank');
    else navigate(SLIP_RECONCILE_PATH);
  };
  const reconcileButton = isDealPartner ? null : (
    <Button
      size="sm"
      variant="outline"
      startIcon={<ListChecks />}
      onClick={e => openReconcile(e.ctrlKey || e.metaKey)}
      {...middleClick(() => openReconcile(true))}
      className="shrink-0"
      data-testid="slip-reconcile-open"
    >
      {t('slipRecon.title')}
    </Button>
  );
  const { submissionId: idParam } = useParams<{ submissionId?: string }>();
  const [searchParams] = useSearchParams();

  // Branch users see only their own branch — no picker, filter is hardcoded.
  // Higher roles get a picker scoped to their company (CA) or holding (HA/SYSTEM_DEV).
  const isBranchUser = user?.role_code === 'BRANCH_STAFF' || user?.role_code === 'BRANCH_MANAGER';
  const lockedBranchId = isBranchUser ? user?.branch_id ?? null : null;
  // RLS on v_payment_submissions is holding-wide (see UI_SUMMARY/64 §Visibility).
  // Company-tier users must filter by company themselves; otherwise they see
  // submissions from every company in the holding. COMPANY_ACCOUNTANT belongs
  // here too — it is the fund company's finance desk, the role that reviews
  // slips for deal-partner contracts (doc 144 §1), and it was silently seeing
  // every company's slips because this test named a role code ('ACCOUNTANT')
  // that no user carries. COMPANY_TIER_ROLES is the same set the realtime
  // channel below already trusted.
  const isCompanyTier = user?.role_code != null && COMPANY_TIER_ROLES.has(user.role_code);
  const lockedCompanyId = isCompanyTier ? user?.company_id ?? null : null;

  const statusParam = searchParams.get('status');
  const statusFilter: SubmissionStatus = (STATUS_TABS as readonly string[]).includes(statusParam ?? '')
    ? statusParam as SubmissionStatus
    : DEFAULT_STATUS;
  const selectedId = idParam && /^\d+$/.test(idParam) ? Number(idParam) : null;

  const [branchFilter, setBranchFilter] = useState<number | null>(null);
  // A link to one slip may bring its code as `q`: the panel only opens a slip the rail holds,
  // and the rail starts at the newest 15 (ช่วยตรวจสลิป links to slips of any age, 2095).
  const [search, setSearch] = useState(() => searchParams.get('q') ?? '');
  const [debouncedSearch, setDebouncedSearch] = useState(search);
  // A link to another slip from inside this page (the slip that holds a notice, 2110) brings
  // its `q` while the page is already open.
  const { key: visit } = useLocation();
  const linkedQuery = searchParams.get('q');
  useEffect(() => {
    if (!linkedQuery) return;
    setSearch(linkedQuery);
    setDebouncedSearch(linkedQuery);
    setBranchFilter(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visit]);
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState(15);
  // The มีโน้ต badge was pressed: open that slip at its staff note.
  const [noteJump, setNoteJump] = useState<JumpRequest | null>(null);
  // The slip whose duplicates are being compared (tag in the row, mig 1890).
  const [compareId, setCompareId] = useState<number | null>(null);
  // A staff note typed and not saved: whatever leaves the open slip asks first.
  const noteGuardRef = useRef<((go: () => void) => void) | null>(null);
  const noteDirtyRef = useRef(false);
  const navGuard = useNavGuard();
  useEffect(() => { navGuard?.setDirtyRef(noteDirtyRef); }, [navGuard]);
  const guardNote = (go: () => void) => { if (noteGuardRef.current) noteGuardRef.current(go); else go(); };
  // The slip last open on each tab — coming back to a tab reopens it.
  const rememberedRef = useRef<Partial<Record<SubmissionStatus, number>>>({});

  useEffect(() => { setPageIndex(0); }, [statusFilter, branchFilter, debouncedSearch]);

  const goTo = (id: number | null, status: SubmissionStatus, replace: boolean) => {
    const qs = status === DEFAULT_STATUS ? '' : `?status=${status}`;
    navigate(`${BASE_PATH}${id != null ? `/${id}` : ''}${qs}`, { replace });
  };
  // Picking a row replaces the history entry; switching tab adds one.
  const selectRow = (row: SubmissionRow) => {
    if (row.id === selectedId) return;
    guardNote(() => goTo(row.id, statusFilter, true));
  };
  const changeTab = (status: SubmissionStatus) => {
    if (status === statusFilter) return;
    guardNote(() => {
      if (selectedId != null) rememberedRef.current[statusFilter] = selectedId;
      goTo(rememberedRef.current[status] ?? null, status, false);
    });
  };
  // The slip moved on (approved, rejected, paid off) — this tab has nothing open now.
  const clearSelection = () => {
    delete rememberedRef.current[statusFilter];
    goTo(null, statusFilter, true);
  };

  // Branch list for the picker — only fetched when the picker is visible.
  // Scope by the user's natural workspace; RLS enforces holding boundary.
  const branchScopeParam =
    user?.role_code === 'COMPANY_ADMIN' && user.company_id != null
      ? `&company_id=eq.${user.company_id}`
      : '';
  // Both internal branches and deal-partner shops: a fund company's slips are
  // filed against the shop's branch (doc 144 §1), so an INTERNAL-only picker
  // could never narrow to the branch the slip actually belongs to.
  const { data: branchOptions = [] } = useQuery({
    queryKey: ['branches', 'submissions-filter', branchScopeParam],
    queryFn: () => apiClient.get<{ id: number; name: string }[]>(
      `/v_branches?is_active=is.true&branch_type=in.(INTERNAL,DEAL_PARTNER)&select=id,name&order=name${branchScopeParam}`,
    ),
    enabled: !isBranchUser,
    staleTime: 5 * 60 * 1000,
  });

  // The list runs through fn_payment_submission_search (mig 1045), not the view.
  // The view evaluates RLS per row (~80% of its cost) and gets slower as APPROVED
  // slips accumulate; the RPC resolves branch scope once and stays flat. Single-slip
  // reads (contract money tab) still use the view.
  const searchQueryParams = useMemo(() => {
    // Branch scope is server-enforced: a branch user is restricted to their own
    // branch + collection pool regardless of what we send, so only pass the
    // picker's value. p_company_id keeps company-tier users off other companies.
    const branch = lockedBranchId ?? branchFilter;
    return {
      p_keyword: isSearchable(debouncedSearch) ? debouncedSearch : null,
      p_statuses: [statusFilter],
      p_date_from: null,
      p_date_to: null,
      p_page: pageIndex + 1,
      p_per_page: pageSize,
      p_branch_id: branch,
      p_company_id: branch == null ? lockedCompanyId : null,
    };
  }, [statusFilter, branchFilter, lockedBranchId, lockedCompanyId, debouncedSearch, pageIndex, pageSize]);

  const { data, isFetching } = useQuery({
    queryKey: ['payment-submissions', searchQueryParams],
    queryFn: () => apiClient.rpc<SearchResponse>('fn_payment_submission_search', searchQueryParams),
    placeholderData: keepPreviousData,
  });
  const rows = data?.submissions ?? [];
  const hasMore = data?.has_more ?? false;
  // The RPC returns no total count by design — pagination is next/previous only.
  const pendingCount = data?.pending_count ?? 0;
  // The panel only shows a slip the rail holds: switching tab, page or search so
  // it drops out clears the panel, and live updates flow into it with the list.
  const selected = selectedId != null ? rows.find(r => r.id === selectedId) ?? null : null;
  // Merchant Pro's notices for the slips on this page: one call after the list is up.
  const money = useSlipMoneyCheck(rows.map(r => r.id));

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['payment-submissions'] });
    queryClient.invalidateQueries({ queryKey: ['nav', 'pending-approvals-count'] });
    queryClient.invalidateQueries({ queryKey: ['nav', 'pending-submissions-summary'] });
    queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  };

  // Realtime: backend (mig 133) emits `slip:branch:<id>` for branch reviewers and
  // `slip:company:<id>` for company-tier reviewers on slip_submitted / slip_reopened.
  // One subscription replaces the old "fan out across N branches" pattern.
  // HOLDING_ADMIN / SYSTEM_DEV have no channel by design — no realtime, no APN.
  useEffect(() => {
    if (!user) return;
    let channel: string | null = null;
    if (isBranchUser && user.branch_id != null) {
      channel = `slip:branch:${user.branch_id}`;
    } else if (user.role_code && COMPANY_TIER_ROLES.has(user.role_code) && user.company_id != null) {
      channel = `slip:company:${user.company_id}`;
    }
    if (!channel) return;
    const unsub = wsClient.subscribe(channel, () => {
      queryClient.invalidateQueries({ queryKey: ['payment-submissions'] });
      queryClient.invalidateQueries({ queryKey: ['nav', 'pending-submissions-summary'] });
    });
    return unsub;
  }, [user, isBranchUser, queryClient]);

  // Rail row — stacked, since a narrow rail can't fit columns.
  // Line 1: contract + slip code (left) · amount (right)
  // Line 2: status + advisory + sender badges (wrap) · how long ago (right)
  // Line 3: customer · branch · sender account · exact date (right, under how long ago)
  // Line 4: funder ref · activation date · installment n/total
  const renderRowContent = (row: SubmissionRow, onNote: () => void) => {
    const ago = formatRelativeAgo(row.submitted_at, i18n.language);
    // Today and yesterday are said by the tag; under it only the time is left.
    const sentDays = bangkokDaysAgo(row.submitted_at);
    const byLabel = row.is_staff_submitted
      ? `${t('paymentSubmissions.by')} ${row.submitter_username ?? '—'}`
      : t('paymentSubmissions.byCustomer');
    const senderLine = [row.sender_bank, row.sender_account_no].filter(Boolean).join(' ');
    return (
      <>
        <div className="flex items-baseline justify-between gap-3">
          <div className="min-w-0 flex items-baseline gap-1.5">
            <span className="entity-code text-small truncate">{row.contract_code_display}</span>
            {row.code_display && (
              <span className="entity-code text-xs text-subtle truncate">
                {row.code_display}
              </span>
            )}
          </div>
          <span className="shrink-0 flex items-baseline gap-1.5">
            {/* A reviewer changed the amount (UI 178): what the customer typed rides along. */}
            {row.amount_adjusted && row.customer_amount != null && (
              <span className="text-[11px] text-warning-fg tabular-nums">{t('slipAdjust.customerTypedShort', { amount: fmtCurrency(row.customer_amount) })}</span>
            )}
            <span className="text-sm font-semibold tabular-nums">{fmtCurrency(row.amount)}</span>
          </span>
        </div>
        <div className="flex items-start justify-between gap-3 mt-1.25">
        <div className="min-w-0 flex items-center flex-wrap gap-1.5">
          <Badge size="xs" color={statusColor(row.status)}>
            {t(`paymentSubmissions.status_${row.status}`)}
          </Badge>
          <SlipPayoffBadge row={row} />
          <SlipMoneyBadge money={money.get(row.id)} />
          {/* Money reversed even though the slip reads APPROVED — flag it so the
              list doesn't imply the payment still stands (doc: is_voided). */}
          {row.is_voided && (
            <Badge size="xs" color="danger">{t('paymentSubmissions.voidedShort')}</Badge>
          )}
          {/* Strongest advisory signals surfaced in the list so reviewers catch
              them without opening each slip (full detail lives in the panel). */}
          {row.ocr_status === 'NON_SLIP' && (
            <Badge size="xs" color="danger">{t('paymentSubmissions.ocrNonSlipShort')}</Badge>
          )}
          {/* The duplicate tag opens the side-by-side compare (mig 1890) —
              same tag-as-button as the staff note below. */}
          {row.is_duplicate_slip && isDealPartner && (
            <Badge size="xs" color={row.dup_cross_customer === true ? 'danger' : isQuietDuplicate(row) ? 'default' : 'warning'}>
              {t('paymentSubmissions.dupShort')}
            </Badge>
          )}
          {row.is_duplicate_slip && !isDealPartner && (
            <button
              type="button"
              className="inline-flex rounded-full p-0 border-none bg-transparent cursor-pointer transition hover:brightness-125 focus-visible:outline-2 focus-visible:outline-primary"
              aria-label={t('slipCompare.title')}
              onClick={e => { e.stopPropagation(); setCompareId(row.id); }}
              // Only Enter/Space would also pick the row; Esc must still reach the
              // compare window, which leaves focus on this tag.
              onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); }}
              data-testid="slip-row-dup-compare"
            >
              <Badge size="xs" color={row.dup_cross_customer === true ? 'danger' : isQuietDuplicate(row) ? 'default' : 'warning'} startIcon={<Columns2 />}>
                {t('paymentSubmissions.dupShort')}
              </Badge>
            </button>
          )}
          {row.submitter_role === 'CO_LESSEE' && (
            <Badge size="xs" color="info">{t('paymentSubmissions.submitterRole_CO_LESSEE')}</Badge>
          )}
          {row.submit_channel && (
            <Badge size="xs" variant="outline" color="default">{row.submit_channel}</Badge>
          )}
          {row.submit_channel === 'APP' && (
            <AppDeviceMark result={row.app_device_result} asset={row.app_device_asset} assetId={row.app_device_asset_id} />
          )}
          <Badge size="xs" color={row.is_staff_submitted ? 'info' : 'default'}>{byLabel}</Badge>
          {row.recon_checked_at && (
            <Badge size="xs" color="success">{t('slipRecon.checkedShort')}</Badge>
          )}
          {row.staff_last_note && (
            <button
              type="button"
              className="inline-flex rounded-full p-0 border-none bg-transparent cursor-pointer transition hover:brightness-125 focus-visible:outline-2 focus-visible:outline-primary"
              aria-label={t('slipNote.goTo')}
              onClick={e => { e.stopPropagation(); onNote(); }}
              onKeyDown={e => e.stopPropagation()}
              data-testid="slip-row-note"
            >
              <Badge size="xs" color="default" startIcon={<StickyNote />}>{t('slipNote.short')}</Badge>
            </button>
          )}
        </div>
          {/* Which day the customer sent it, loud: today / yesterday / n days ago. */}
          {/* h-4 = an xs Badge: centred on the first line of badges. */}
          <span className="shrink-0 h-4 flex items-center"><SlipSentDayTag submittedAt={row.submitted_at} waiting={row.status === 'PENDING_REVIEW'} /></span>
        </div>
        <div className="flex items-baseline justify-between gap-3 mt-1.75">
          <span className="min-w-0 truncate text-xs text-subtle">
            {row.customer_name ?? '—'} · {row.branch_name ?? '—'}
            {senderLine ? ` · ${senderLine}` : ''}
          </span>
          <span className="shrink-0 text-xs text-subtle tabular-nums">
            {sentDays != null && sentDays <= 1 ? bangkokTime(row.submitted_at) : ago.abs}
          </span>
        </div>
        {/* Renders nothing when the contract isn't active yet (mig 1186). */}
        <SubmissionContractInfoLine row={row} variant="queue" className="mt-1 text-xs text-subtle truncate" />
        {/* Why a search found this row (mig 1867) — the database's answer, with
            the text it matched; an unknown code shows nothing. */}
        {row.matched_via && MATCHED_VIA.has(row.matched_via) && (
          <div className="mt-1 text-xs text-primary-fg truncate" data-testid="slip-matched-via" data-code={row.matched_via}>
            {t(`paymentSubmissions.matchedVia_${row.matched_via}`)}
            {matchedText(row) ? `: ${matchedText(row)}` : ''}
          </div>
        )}
      </>
    );
  };

  // The search RPC returns has_more instead of a total, so the rail footer is a
  // next/previous pair — there's no last page to jump to and no "of N" to show.
  // (DataTable's built-in footer needs a total row count, which this list lacks.)
  const renderPager = () => (
    <div className="flex-none flex items-center justify-between gap-2 border-t border-line p-2">
      <div className="text-xs text-subtle">
        {t('common.pageN', { n: pageIndex + 1 })}
      </div>
      <div className="flex items-center gap-2">
        <div style={{ width: '5.5rem' }}>
          <Select
            options={[15, 25, 50].map(n => ({ value: String(n), label: String(n) }))}
            value={String(pageSize)}
            onChange={val => { setPageSize(Number(val as string)); setPageIndex(0); }}
            size="sm"
            searchable={false}
          />
        </div>
        <Button
          variant="outline"
          size="sm"
          startIcon={<ChevronLeft size={14} />}
          disabled={pageIndex === 0 || isFetching}
          onClick={() => setPageIndex(p => Math.max(0, p - 1))}
        >
          {t('common.previous')}
        </Button>
        <Button
          variant="outline"
          size="sm"
          endIcon={<ChevronRight size={14} />}
          disabled={!hasMore || isFetching}
          onClick={() => setPageIndex(p => p + 1)}
        >
          {t('common.next')}
        </Button>
      </div>
    </div>
  );

  const branchSelect = (
    <Select
      options={branchOptions.map(b => ({ value: String(b.id), label: b.name }))}
      value={branchFilter != null ? String(branchFilter) : null}
      onChange={val => setBranchFilter(val ? Number(val) : null)}
      placeholder={t('paymentSubmissions.allBranches')}
      size="sm"
      showChevron
      clearable
    />
  );

  return (
    <PageNav
      panels={['list', 'detail']}
      defaultPanel={selectedId != null ? 'detail' : undefined}
      className="h-dvh overflow-hidden"
    >
      {({ isMobile, isRoot, goTo: goToPanel, goBack }) => {
        const pick = (row: SubmissionRow, then?: () => void) => {
          const go = () => {
            if (row.id !== selectedId) goTo(row.id, statusFilter, true);
            if (isMobile) goToPanel('detail');
            then?.();
          };
          if (row.id === selectedId) go(); else guardNote(go);
        };
        const pickNote = (row: SubmissionRow) => {
          pick(row, () => setNoteJump(prev => ({ id: row.id, n: (prev?.n ?? 0) + 1 })));
        };
        const afterDone = () => { clearSelection(); if (isMobile) goBack(); refresh(); };

        return (
          <>
            <SlipDupCompareModal open={compareId != null} submissionId={compareId} onClose={() => setCompareId(null)} />
            {isMobile && (
              <MobileHeader className="mobile-header-bordered">
                <div className="mobile-header-start">
                  {isRoot ? (
                    <button
                      className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current"
                      aria-label="Open menu"
                      onClick={() => window.dispatchEvent(new CustomEvent('sidemenu:open'))}
                    >
                      <ArrowRightFromLine size={18} />
                    </button>
                  ) : (
                    <button
                      className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current"
                      aria-label={t('common.back')}
                      onClick={() => guardNote(goBack)}
                    >
                      <ArrowLeft size={20} />
                    </button>
                  )}
                </div>
                <div className="mobile-header-title mobile-header-title-truncate">
                  {isRoot ? t('paymentSubmissions.title') : t('paymentSubmissions.review')}
                </div>
                <div className="mobile-header-end w-nav" />
              </MobileHeader>
            )}

            {!isMobile && (
              <div className="flex-none px-4 py-2.5 border-b border-line flex items-center gap-4">
                <h1 className="heading-2 shrink-0">{t('paymentSubmissions.title')}</h1>
                {reconcileButton && <div className="ml-auto">{reconcileButton}</div>}
              </div>
            )}

            <div className={isMobile ? 'pagenav-panels' : 'flex flex-1 min-h-0'}>
              {/* ── List rail ── */}
              <PageNavPanel id="list" mobileClassName="flex flex-col" className={isMobile ? '' : 'w-1/2 xl:w-5/12 min-w-0 border-r border-line flex flex-col'}>
                  <OverflowTabs
                    tabs={STATUS_TABS}
                    activeTab={statusFilter}
                    onTabChange={changeTab}
                    renderLabel={s => (
                      <span className="inline-flex items-center gap-1.5">
                        {t(`paymentSubmissions.status_${s}`)}
                        {s === 'PENDING_REVIEW' && pendingCount > 0 && (
                          <Badge size="xs" color={statusFilter === s ? 'primary' : 'warning'}>{pendingCount}</Badge>
                        )}
                      </span>
                    )}
                  />

                  {isMobile && reconcileButton && (
                    <div className="flex-none px-2 pt-2">{reconcileButton}</div>
                  )}
                  <FilterBar
                    className="flex-none p-2 border-b border-line"
                    leading={
                      <SearchInput
                        value={search}
                        onChange={setSearch}
                        onDebouncedChange={setDebouncedSearch}
                        placeholder={t('paymentSubmissions.searchPlaceholder')}
                        size="sm"
                        className="w-full"
                      />
                    }
                    leadingMinWidth={180}
                    items={isBranchUser ? [] : [{ key: 'branch', width: 192, node: branchSelect, priority: 10 }]}
                    activeCount={!isBranchUser && branchFilter != null ? 1 : 0}
                  />

                  <DataTable<SubmissionRow>
                    data={rows}
                    getRowProps={row => ({
                      'data-state': row.original.id === selectedId ? 'selected' : undefined,
                    })}
                    enableKeyboardNav={!isMobile}
                    onRowActivate={row => selectRow(row.original)}
                    renderRow={row => (
                      // A div, not a <button>: the note badge inside is a button of its own.
                      <div
                        role="button"
                        tabIndex={0}
                        className="w-full text-left px-4 py-3 transition-colors cursor-pointer"
                        onClick={() => pick(row.original)}
                        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(row.original); } }}
                      >
                        {renderRowContent(row.original, () => pickNote(row.original))}
                      </div>
                    )}
                    className={`flex-1 min-h-0 panel-datatable ${isFetching ? 'opacity-60' : ''} transition-opacity`}
                    noResults={<div className="p-8 text-center text-subtler">{t('paymentSubmissions.empty')}</div>}
                  />
                  {(rows.length > 0 || pageIndex > 0) && renderPager()}
              </PageNavPanel>

              {/* ── Detail panel ── */}
              <PageNavPanel id="detail" mobileClassName="flex flex-col" className={isMobile ? '' : 'flex-1 min-w-0 flex flex-col'}>
                <SubmissionReviewPanel
                  row={selected}
                  jumpToNote={noteJump}
                  noteGuardRef={noteGuardRef}
                  noteDirtyRef={noteDirtyRef}
                  moneyCheck={selected ? money.get(selected.id) ?? null : null}
                  emptyState={
                    <div className="flex-1 h-full flex items-center justify-center text-subtler">
                      <div className="text-center">
                        <Inbox size={32} className="mx-auto mb-2" />
                        {t('paymentSubmissions.selectToView')}
                      </div>
                    </div>
                  }
                  onChanged={afterDone}
                  onStale={(message) => {
                    afterDone();
                    addSnackbar({ type: 'warning', message: <div className="alert alert-warning"><span>{message}</span></div> });
                  }}
                  onSuccess={(action, extra) => {
                    afterDone();
                    const key =
                      action === 'approve' ? 'paymentSubmissions.approveSuccess'
                        : action === 'reject' ? 'paymentSubmissions.rejectSuccess'
                          : 'paymentSubmissions.reopenSuccess';
                    addSnackbar({
                      type: 'success',
                      message: (
                        <div className="alert alert-success">
                          <CheckCircle size={16} />
                          <span className="flex flex-col">
                            <span>{t(key)}</span>
                            {/* Fund day close §D2: the bill went on a later day. */}
                            {extra?.billDayNote && <span className="text-xs">{extra.billDayNote}</span>}
                          </span>
                        </div>
                      ),
                    });
                  }}
                />
              </PageNavPanel>
            </div>
          </>
        );
      }}
    </PageNav>
  );
}

/** The text a search matched, for the matched_via line. */
function matchedText(row: SubmissionRow): string | null {
  switch (row.matched_via) {
    case 'SENDER_TYPED': return row.sender_account_name ?? null;
    case 'SENDER_SLIP': return row.ocr_sender_name ?? null;
    case 'STAFF_NOTE': return row.staff_last_note ?? null;
    default: return null;
  }
}
