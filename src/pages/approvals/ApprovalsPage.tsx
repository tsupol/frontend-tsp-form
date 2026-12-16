import { useState, useEffect, useMemo, useRef } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import {
  PageNav, PageNavPanel, DataTable, MobileHeader,
  Badge, Select, Button, TextArea, Tooltip,
  useSnackbarContext,
  IconText,
} from 'tsp-form';
import { ArrowLeft, ArrowRightFromLine, CheckCircle, XCircle, Inbox, ImageOff, ExternalLink } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { DateTime } from '../../components/DateTime';
import { ConditionBadge } from '../../components/ConditionBadge';
import { BuybackDetailPanel, type BuybackDetail } from '../inventory/BuybackPage';
import { useMediaUrl } from '../../hooks/useMediaUrl';
import { normalizeKey } from '../../lib/mediaPath';
import { fmtCurrency } from '../../lib/format';
import { useSellRequestActions, SellOutPriceLog, sellRequestPriceLogKey, sellRequestActionsKey } from '../inventory/SellOutActionModals';
import { translateApiError } from '../../lib/apiErrors';
import { PartnerCaseDetailPanel } from '../partner-cases/PartnerCaseDetailPanel';
import { usePartnerCaseDetail, usePartnerCaseMinorFlags } from '../partner-cases/usePartnerCases';
import { useAuth } from '../../contexts/AuthContext';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { approvalPath } from '../../lib/approvalLinks';
import { useApprovalScope, approvalTypeFilter } from '../../hooks/useApprovalScope';
import { wsClient } from '../../lib/api/ws';
import { defaultScopeFor, scopeCountersChannel } from '../../lib/scope';

/* ───────────────────────────────────────────────────────────────────────────
 * Types — match api.v_approvals_all_statuses (doc 59 / 92)
 * TOC projection: list/headline fields only. Detail is fetched per-type.
 * ─────────────────────────────────────────────────────────────────────────── */

type ApprovalType = 'NEGOTIATION' | 'BILL_LINE_DISCOUNT' | 'BUYBACK' | 'ASSET_SELL_OUT' | 'PO' | 'DEAL_PARTNER';
type ApprovalStatus =
  | 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED'
  | 'EXPIRED' | 'INVALIDATED' | 'COMPLETED';

interface ApprovalRow {
  type: ApprovalType;
  id: number;
  source_type: string;
  display_label: string;
  branch_name: string | null;
  customer_name: string | null;
  product_name: string | null;
  amount: number | null;
  discount_percent: number | null;
  requested_by_name: string | null;
  requested_at: string;
  decided_at?: string | null;          // v_approvals_all_statuses only (absent in the PENDING inbox view)
  status: ApprovalStatus;
  /** What kind of discount this is — a sale one, or one for settling early. */
  policy_type: string | null;
  payload_snapshot?: Record<string, unknown> | null;  // v_pending_approvals only — drives the sell-out panel
  holding_id: number;
  company_id: number;
  branch_id: number | null;
}

/* ───────────────────────────────────────────────────────────────────────────
 * Helpers
 * ─────────────────────────────────────────────────────────────────────────── */

const formatNumber = (value: number | null): string => {
  if (value == null) return '—';
  return new Intl.NumberFormat('th-TH', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(value);
};

const statusColor = (status: ApprovalStatus): 'warning' | 'success' | 'danger' | 'default' => {
  switch (status) {
    case 'PENDING': return 'warning';
    case 'APPROVED':
    case 'COMPLETED': return 'success';
    case 'REJECTED':
    case 'CANCELLED':
    case 'EXPIRED':
    case 'INVALIDATED': return 'danger';
    default: return 'default';
  }
};

const typeColor = (type: ApprovalType): 'info' | 'primary' | 'secondary' | 'warning' | 'success' | 'default' => {
  switch (type) {
    case 'NEGOTIATION': return 'info';
    case 'BILL_LINE_DISCOUNT': return 'warning';
    case 'BUYBACK': return 'secondary';
    case 'ASSET_SELL_OUT': return 'success';
    case 'PO': return 'default';
    case 'DEAL_PARTNER': return 'primary';
  }
};

const rowKey = (r: ApprovalRow) => `${r.type}-${r.id}`;

/** The list's query for a status/type filter. The pending inbox reads
 *  v_pending_approvals; decided statuses read v_approvals_all_statuses. */
function listUrl(status: ApprovalStatus | null, type: ApprovalType | null, scopeFilter: string): string {
  const params: string[] = [];
  if (type) params.push(`type=eq.${type}`);
  else if (scopeFilter) params.push(scopeFilter);
  if (!status || status === 'PENDING') {
    // v_pending_approvals is PENDING-only — no status filter needed.
    params.push('order=requested_at.desc');
    return `/v_pending_approvals?${params.join('&')}`;
  }
  params.push(`status=eq.${status}`);
  params.push('order=decided_at.desc.nullslast');
  return `/v_approvals_all_statuses?${params.join('&')}`;
}

/* ───────────────────────────────────────────────────────────────────────────
 * Component — PageNav 2-panel. Narrow rail of custom stacked rows (click =
 * select), right panel dispatches on row.type. Buyback reuses the real
 * BuybackDetailPanel (capability-driven actions). The other three approve
 * inline — this page is their home (no dedicated detail page exists).
 * ─────────────────────────────────────────────────────────────────────────── */

export function ApprovalsPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { addSnackbar } = useSnackbarContext();
  const { user } = useAuth();
  // Company inventory sees only the kinds it may approve (PO, buyback); null = all.
  const { types: scopeTypes } = useApprovalScope();
  const scopeFilter = approvalTypeFilter(scopeTypes);

  const [statusFilter, setStatusFilter] = useState<ApprovalStatus | null>('PENDING');
  const [typeFilter, setTypeFilter] = useState<ApprovalType | null>(null);
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState(15);

  // The open request lives in the address (/admin/approvals/<type>/<id>), so a
  // notification, a copied link or a ctrl-click lands on that request.
  const navigate = useNavigate();
  const { approvalType, approvalId } = useParams<{ approvalType?: string; approvalId?: string }>();
  const urlKey = approvalType && approvalId ? `${approvalType.toUpperCase()}-${approvalId}` : null;
  const clearSelection = () => navigate('/admin/approvals');


  // The PENDING inbox reads v_pending_approvals — the newer, complete union BE
  // maintains (it carries every approval type incl. ASSET_SELL_OUT + the
  // payload_snapshot the detail panels need). Decided-status tabs read
  // v_approvals_all_statuses, the only view with decided_at / historical rows.
  // (Decided sell-out history also lives in the asset-sale ledger.)
  const queryUrl = useMemo(
    () => listUrl(statusFilter, typeFilter, scopeFilter),
    [statusFilter, typeFilter, scopeFilter],
  );

  const { data, isFetching } = useQuery({
    queryKey: ['approvals-all', statusFilter, typeFilter, scopeFilter, pageIndex, pageSize],
    queryFn: () => apiClient.getPaginated<ApprovalRow>(queryUrl, { page: pageIndex + 1, pageSize }),
    placeholderData: keepPreviousData,
  });

  const rows = data?.data ?? [];
  const totalCount = data?.totalCount ?? 0;

  // Shop partner cases carry the minor warning (UI_SUMMARY 171) on
  // v_partner_cases only, so this page's partner-case ids are looked up there.
  const minorFlags = usePartnerCaseMinorFlags(rows.filter(r => r.type === 'DEAL_PARTNER').map(r => r.id));

  // A linked request that isn't on the list's current page or filter is read on
  // its own: the pending view first, then the decided history.
  const listed = urlKey ? rows.find(r => rowKey(r) === urlKey) ?? null : null;
  const { data: linked } = useQuery({
    queryKey: ['approvals-one', urlKey],
    enabled: !!urlKey && !listed,
    queryFn: async () => {
      const f = `type=eq.${approvalType!.toUpperCase()}&id=eq.${Number(approvalId)}`;
      const pending = await apiClient.get<ApprovalRow[]>(`/v_pending_approvals?${f}`);
      if (pending[0]) return pending[0];
      const decided = await apiClient.get<ApprovalRow[]>(`/v_approvals_all_statuses?${f}`);
      return decided[0] ?? null;
    },
  });
  const selected = listed ?? (linked && rowKey(linked) === urlKey ? linked : null);

  // Arriving by link on a request the list doesn't show (decided, or further
  // down): turn the list to that request's status and page, so its row is
  // there and highlighted. Once per link — after that the filters are the
  // user's again.
  const syncedKey = useRef<string | null>(null);
  useEffect(() => {
    if (!urlKey || listed || !linked || rowKey(linked) !== urlKey || syncedKey.current === urlKey) return;
    syncedKey.current = urlKey;
    const status = linked.status;
    const type = typeFilter && typeFilter !== linked.type ? null : typeFilter;
    // Rows ahead of it in the list's own order decide its page.
    const sortCol = status === 'PENDING' ? 'requested_at' : 'decided_at';
    const sortVal = status === 'PENDING' ? linked.requested_at : linked.decided_at;
    const base = listUrl(status, type, scopeFilter).replace(/&?order=[^&]*/, '');
    const ahead = sortVal
      ? apiClient.getPaginated<{ id: number }>(
          `${base}&select=id&${sortCol}=gt.${encodeURIComponent(sortVal)}`, { page: 1, pageSize: 1 },
        ).then(r => r.totalCount).catch(() => 0)
      : Promise.resolve(0);
    void ahead.then(n => {
      setStatusFilter(status);
      setTypeFilter(type);
      setPageIndex(Math.floor(n / pageSize));
    });
  }, [urlKey, listed, linked, typeFilter, scopeFilter, pageSize]);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['approvals-all'] });
    // The side-nav badge counts the same queue, so it moves with the list
    // instead of waiting out its own timer.
    queryClient.invalidateQueries({ queryKey: ['nav', 'counters'] });
    queryClient.invalidateQueries({ queryKey: ['nav', 'scoped-pending-approvals'] });
  };

  // A request entering or leaving the queue is announced, so the list follows a
  // branch's submission without anyone pressing anything. Announcements about
  // other things are ignored — this queue only changes on an approval.
  useEffect(() => {
    if (!user) return;
    const channel = scopeCountersChannel(defaultScopeFor(user));
    if (!channel) return;
    return wsClient.subscribe(channel, (payload) => {
      const reason = (payload as { reason?: string } | undefined)?.reason;
      if (reason && reason !== 'APPROVAL') return;
      queryClient.invalidateQueries({ queryKey: ['approvals-all'] });
    });
  }, [user, queryClient]);

  const statusOptions: { value: ApprovalStatus; label: string }[] = [
    { value: 'PENDING', label: t('approvals.status_PENDING') },
    { value: 'APPROVED', label: t('approvals.status_APPROVED') },
    { value: 'REJECTED', label: t('approvals.status_REJECTED') },
    { value: 'CANCELLED', label: t('approvals.status_CANCELLED') },
    { value: 'EXPIRED', label: t('approvals.status_EXPIRED') },
    { value: 'INVALIDATED', label: t('approvals.status_INVALIDATED') },
    { value: 'COMPLETED', label: t('approvals.status_COMPLETED') },
  ];

  const allTypeOptions: { value: ApprovalType; label: string }[] = [
    { value: 'NEGOTIATION', label: t('approvals.type_NEGOTIATION') },
    { value: 'BILL_LINE_DISCOUNT', label: t('approvals.type_BILL_LINE_DISCOUNT') },
    { value: 'BUYBACK', label: t('approvals.type_BUYBACK') },
    { value: 'ASSET_SELL_OUT', label: t('approvals.type_ASSET_SELL_OUT') },
    { value: 'PO', label: t('approvals.type_PO') },
    { value: 'DEAL_PARTNER', label: t('approvals.type_DEAL_PARTNER') },
  ];
  const typeOptions = scopeTypes ? allTypeOptions.filter(o => scopeTypes.includes(o.value)) : allTypeOptions;

  return (
    <PageNav panels={['list', 'detail']} defaultPanel={urlKey ? 'detail' : undefined} className="h-dvh overflow-hidden">
      {({ isMobile, isRoot, goTo, goBack }) => {

        return (
          <>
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
                      onClick={goBack}
                    >
                      <ArrowLeft size={20} />
                    </button>
                  )}
                </div>
                <div className="mobile-header-title mobile-header-title-truncate">
                  {isRoot ? t('approvals.title') : t('approvals.review')}
                </div>
                <div className="mobile-header-end w-12" />
              </MobileHeader>
            )}

            {!isMobile && (
              <div className="flex-none px-4 py-2.5 border-b border-line flex items-center gap-4">
                <h1 className="heading-2 shrink-0">{t('approvals.title')}</h1>
              </div>
            )}

            <div className={isMobile ? 'pagenav-panels' : 'flex flex-1 min-h-0'}>
              {/* ── List rail ── */}
              <PageNavPanel id="list" className={isMobile ? '' : 'w-1/2 xl:w-5/12 border-r border-line flex flex-col'}>
                <div className="flex-none flex items-center gap-2 p-2 border-b border-line">
                  <div className="flex-1 min-w-0">
                    <Select
                      options={statusOptions}
                      value={statusFilter}
                      onChange={val => { setStatusFilter((val as ApprovalStatus) || null); setPageIndex(0); }}
                      placeholder={t('approvals.allStatuses')}
                      size="sm"
                      showChevron
                      searchable={false}
                      clearable
                    />
                  </div>
                  <div className="flex-1 min-w-0">
                    <Select
                      options={typeOptions}
                      value={typeFilter}
                      onChange={val => { setTypeFilter((val as ApprovalType) || null); setPageIndex(0); }}
                      placeholder={t('approvals.allTypes')}
                      size="sm"
                      showChevron
                      clearable
                    />
                  </div>
                </div>

                <DataTable<ApprovalRow>
                  data={rows}
                  getRowProps={row => ({
                    'data-state': selected != null && rowKey(selected) === rowKey(row.original) ? 'selected' : undefined,
                  })}
                  renderRow={row => {
                    const r = row.original;
                    const minor = r.type === 'DEAL_PARTNER' ? minorFlags.data?.get(r.id) : undefined;
                    return (
                      <Link
                        key={rowKey(r)}
                        to={approvalPath(r.type, r.id)}
                        className="w-full text-left px-4 py-3 flex flex-col gap-1 transition-colors cursor-pointer no-underline text-inherit"
                        onClick={(e) => { if (isMobile && !(e.ctrlKey || e.metaKey || e.shiftKey)) goTo('detail'); }}
                      >
                        {/* Line 1: label + badges ............ amount */}
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-sm font-medium truncate">{r.display_label}</span>
                          <Badge size="xs" color={typeColor(r.type)}>{t(`approvals.type_${r.type}`)}</Badge>
                          <Badge size="xs" color={statusColor(r.status)}>{t(`approvals.status_${r.status}`)}</Badge>
                          {minor?.minor_without_adult === true && (
                            <Badge size="xs" color="warning" className="shrink-0" data-testid="approvals-minor-badge">
                              {minor.customer_age != null
                                ? t('partnerCase.minorBadgeAge', { age: minor.customer_age })
                                : t('partnerCase.minorBadge')}
                            </Badge>
                          )}
                          <span className="ml-auto text-sm font-medium tabular-nums shrink-0">{formatNumber(r.amount)}</span>
                        </div>
                        {/* Line 2: branch · customer ........... date */}
                        <div className="flex items-center gap-1.5 text-xs text-subtle min-w-0">
                          <span className="truncate">
                            {r.type === 'BUYBACK'
                              ? (r.branch_name ?? '—')
                              : `${r.customer_name ?? '—'} · ${r.branch_name ?? '—'}`}
                          </span>
                          <span className="ml-auto shrink-0">
                            <DateTime value={r.requested_at} showTime={false} />
                          </span>
                        </div>
                      </Link>
                    );
                  }}
                  enablePagination
                  pageIndex={pageIndex}
                  pageSize={pageSize}
                  pageSizeOptions={[15, 25, 50]}
                  rowCount={totalCount}
                  onPageChange={({ pageIndex: pi, pageSize: ps }) => { setPageIndex(pi); setPageSize(ps); }}
                  className={`flex-1 min-h-0 panel-datatable ${isFetching ? 'opacity-60 transition-opacity' : 'transition-opacity'}`}
                  noResults={<div className="p-8 text-center text-subtler">{t('approvals.empty')}</div>}
                />
              </PageNavPanel>

              {/* ── Detail panel — dispatch on type ── */}
              <PageNavPanel id="detail" className={isMobile ? '' : 'flex-1 min-w-0 flex flex-col'}>
                {!selected ? (
                  <div className="flex-1 h-full flex items-center justify-center text-subtler">
                    <div className="text-center">
                      <Inbox size={32} className="mx-auto mb-2 opacity-40" />
                      {t('approvals.selectToView')}
                    </div>
                  </div>
                ) : selected.type === 'BUYBACK' ? (
                  <BuybackApprovalPanel
                    row={selected}
                    isMobile={isMobile}
                    onRefresh={refresh}
                  />
                ) : selected.type === 'ASSET_SELL_OUT' ? (
                  <SellOutApprovalPanel
                    row={selected}
                    onStale={refresh}
                    onSuccess={action => {
                      clearSelection();
                      if (isMobile) goBack();
                      refresh();
                      const key = action === 'approve' ? 'approvals.approveSuccess' : 'approvals.rejectSuccess';
                      addSnackbar({
                        message: <div className="alert alert-success"><CheckCircle size={16} /><span>{t(key)}</span></div>,
                      });
                    }}
                  />
                ) : selected.type === 'DEAL_PARTNER' ? (
                  <PartnerCaseApprovalPanel
                    caseId={selected.id}
                    isMobile={isMobile}
                    onDecided={() => {
                      clearSelection();
                      if (isMobile) goBack();
                      refresh();
                    }}
                  />
                ) : selected.type === 'PO' ? (
                  <PoApprovalPanel
                    row={selected}
                    onSuccess={action => {
                      clearSelection();
                      if (isMobile) goBack();
                      refresh();
                      const key = action === 'approve' ? 'approvals.approveSuccess' : 'approvals.rejectSuccess';
                      addSnackbar({
                        type: 'success',
                        message: <div className="alert alert-success"><CheckCircle size={16} /><span>{t(key)}</span></div>,
                      });
                    }}
                  />
                ) : (
                  <SimpleApprovalPanel
                    row={selected}
                    onSuccess={action => {
                      clearSelection();
                      if (isMobile) goBack();
                      refresh();
                      const key = action === 'approve'
                        ? 'approvals.approveSuccess'
                        : action === 'cancel'
                          ? 'approvals.cancelSuccess'
                          : 'approvals.rejectSuccess';
                      addSnackbar({
                        type: 'success',
                        message: <div className="alert alert-success"><CheckCircle size={16} /><span>{t(key)}</span></div>,
                      });
                    }}
                  />
                )}
              </PageNavPanel>
            </div>
          </>
        );
      }}
    </PageNav>
  );
}

/* ───────────────────────────────────────────────────────────────────────────
 * Buyback panel — reuse the real detail panel. It fetches its own capability
 * catalog (fn_buyback_available_actions) and owns approve/reject/intake/PIN,
 * so there is zero duplicated action logic. We only fetch v_buyback_detail.
 * ─────────────────────────────────────────────────────────────────────────── */

function BuybackApprovalPanel({
  row, isMobile, onRefresh,
}: {
  row: ApprovalRow;
  isMobile: boolean;
  onRefresh: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { addSnackbar } = useSnackbarContext();

  const { data: detail, isFetching } = useQuery({
    queryKey: ['buyback-detail', row.id],
    queryFn: async () => {
      const rows = await apiClient.get<BuybackDetail[]>(`/v_buyback_detail?po_id=eq.${row.id}&limit=1`);
      return rows[0] ?? null;
    },
    placeholderData: keepPreviousData,
  });

  const handleRefresh = () => {
    // Refresh both this panel's detail/actions and the approvals list.
    queryClient.invalidateQueries({ queryKey: ['buyback-detail'] });
    queryClient.invalidateQueries({ queryKey: ['buyback-actions'] });
    onRefresh();
  };

  if (!detail) {
    return (
      <div className="flex-1 h-full flex items-center justify-center text-subtler">
        <div className="w-5 h-5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <BuybackDetailPanel
      detail={detail}
      loading={isFetching}
      isMobile={isMobile}
      t={t}
      onRefresh={handleRefresh}
      addSnackbar={addSnackbar}
    />
  );
}

/* ───────────────────────────────────────────────────────────────────────────
 * Simple approval panel — NEGOTIATION / BILL_LINE_DISCOUNT.
 * Flat decide-RPC + reason. Dispatches the RPC on row.type (doc 21 mistake #1:
 * row.id is type-specific).
 * ─────────────────────────────────────────────────────────────────────────── */

function SimpleApprovalPanel({
  row, onSuccess,
}: {
  row: ApprovalRow;
  onSuccess: (action: 'approve' | 'reject' | 'cancel') => void;
}) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<'approve' | 'reject' | 'cancel' | null>(null);
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => { setReason(''); setErrorMessage(''); }, [row.type, row.id]);

  const isPending = row.status === 'PENDING';
  // Cancel = requester-side withdrawal of a pending request. Only NEGOTIATION
  // exposes a cancel RPC (fn_negotiation_cancel); the other simple types don't.
  const canCancel = isPending && row.type === 'NEGOTIATION';

  // A discount for settling a contract early, as opposed to one given at the
  // point of sale. Only that kind carries a ceiling and the amount it applies to.
  const payoff = useMemo(() => {
    if (row.policy_type !== 'CONTRACT_PAYOFF') return null;
    const snap = (row.payload_snapshot ?? {}) as Record<string, unknown>;
    const cap = (snap.payoff_cap ?? {}) as Record<string, unknown>;
    const num = (v: unknown) => (typeof v === 'number' ? v : null);
    return {
      base: num(snap.payoff_base),
      maxPct: num(cap.max_pct),
      maxAmount: num(cap.max_amount),
      submitReason: typeof snap.submit_reason === 'string' ? snap.submit_reason : null,
      contractId: num(snap.contract_id),
    };
  }, [row.policy_type, row.payload_snapshot]);

  // A sale discount over the ceiling (work order 2026-12-04, mig 1884): the
  // approver decides from the deal itself — the device, and down / installment /
  // term at the rate against what was agreed — not from one percent alone.
  const negotiation = useMemo(() => {
    if (row.type !== 'NEGOTIATION' || row.policy_type === 'CONTRACT_PAYOFF') return null;
    const snap = (row.payload_snapshot ?? {}) as Record<string, unknown>;
    const gate = (snap.discount_gate ?? {}) as Record<string, unknown>;
    const num = (v: unknown) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
    const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null);
    if (!snap.discount_gate && snap.installment_rate == null) return null;
    return {
      product: str(snap.product_display_name) ?? row.product_name,
      downRate: num(snap.down_payment_rate),
      downAgreed: num(snap.down_payment_negotiated),
      installmentRate: num(snap.installment_rate),
      installmentAgreed: num(snap.installment_negotiated),
      termRate: num(snap.term_rate),
      termAgreed: num(snap.term_negotiated),
      totalRate: num(gate.target_amount),
      totalAgreed: num(gate.final_amount),
      discount: num(gate.discount_amount),
      requestedPct: num(gate.requested_discount_percent) ?? row.discount_percent,
      maxPct: num(gate.max_discount_percent) ?? num(snap.max_discount_percent),
      minInstallment: num(gate.min_installment_amount),
      reason: str(snap.requested_reason),
      expiresAt: str(snap.expires_at),
      contractId: num(gate.contract_id),
    };
  }, [row.type, row.policy_type, row.payload_snapshot, row.product_name, row.discount_percent]);

  const buildRpcCall = (action: 'approve' | 'reject' | 'cancel'): { rpc: string; params: Record<string, unknown> } => {
    const trimmed = reason.trim();
    switch (row.type) {
      case 'NEGOTIATION': {
        if (action === 'cancel') {
          return { rpc: 'fn_negotiation_cancel', params: { p_request_id: row.id, p_note: trimmed || null } };
        }
        const rpc = action === 'approve' ? 'fn_negotiation_approve' : 'fn_negotiation_reject';
        const params: Record<string, unknown> = { p_request_id: row.id };
        if (action === 'reject') params.p_reason = trimmed || null;
        else params.p_note = trimmed || null;
        return { rpc, params };
      }
      case 'BILL_LINE_DISCOUNT': {
        return {
          rpc: 'fn_bill_line_item_review_approval',
          params: {
            p_line_item_id: row.id,
            p_approved: action === 'approve',
            p_reason: trimmed || null,
          },
        };
      }
      case 'PO':
        // PO never routes here (handled by PoApprovalPanel).
        return { rpc: 'fn_po_approve', params: { p_po_id: row.id } };
      case 'BUYBACK':
        // Buyback never routes here (handled by BuybackApprovalPanel).
        return { rpc: 'fn_inv_buyback_approve', params: { p_po_id: row.id } };
      case 'ASSET_SELL_OUT':
        // Sell-out never routes here (handled by SellOutApprovalPanel). Should it
        // ever, it still approves only the price this row shows (mig 1837).
        return {
          rpc: 'fn_asset_sell_request_approve',
          params: {
            p_request_id: row.id,
            p_expected_price: Number((row.payload_snapshot as { proposed_price?: unknown } | null)?.proposed_price ?? row.amount ?? 0) || null,
          },
        };
      case 'DEAL_PARTNER':
        // Deal-partner credit requests are decided on their own panel, which
        // calls fn_partner_case_approve / _return with the case id. There is no
        // correct generic RPC here — throwing beats sending a shop's request
        // into the negotiation flow.
        throw new Error('DEAL_PARTNER approvals are handled by PartnerCaseApprovalPanel');
    }
  };

  const handleAction = async (action: 'approve' | 'reject' | 'cancel') => {
    if (action === 'reject' && !reason.trim()) return;
    setBusy(action);
    setErrorMessage('');
    const start = Date.now();
    try {
      const { rpc, params } = buildRpcCall(action);
      await apiClient.rpc(rpc, params);
      onSuccess(action);
    } catch (err) {
      if (err instanceof ApiError) {
        const translated = translateApiError(err, t);
        setErrorMessage(translated || err.message);
      } else {
        setErrorMessage(t('common.error'));
      }
    } finally {
      const elapsed = Date.now() - start;
      if (elapsed < 300) await new Promise(r => setTimeout(r, 300 - elapsed));
      setBusy(null);
    }
  };

  return (
    <div className="relative flex flex-col h-full min-w-0 overflow-hidden">
      <div className="flex-none flex items-center min-h-panel-header-h px-4 border-b border-line gap-2">
        <Badge size="xs" color={typeColor(row.type)}>{t(`approvals.type_${row.type}`)}</Badge>
        {row.policy_type && (
          <Badge size="xs" color="default">
            {t(`approvals.policy_${row.policy_type}`, { defaultValue: row.policy_type })}
          </Badge>
        )}
        <Badge size="xs" color={statusColor(row.status)}>{t(`approvals.status_${row.status}`)}</Badge>
      </div>

      <div className="flex-1 overflow-auto better-scroll px-4 py-3">
        <div className="space-y-2 text-sm">
          <DetailRow label={t('approvals.label')} value={row.display_label} />
          <DetailRow label={t('approvals.branch')} value={row.branch_name ?? '—'} />
          <DetailRow label={t('approvals.customer')} value={row.customer_name ?? '—'} />
          <DetailRow label={t('approvals.product')} value={negotiation?.product ?? row.product_name ?? '—'} />
          <DetailRow label={t('approvals.requestedBy')} value={row.requested_by_name ?? '—'} />
          <DetailRow label={t('approvals.requestedAt')}>
            <DateTime value={row.requested_at} className="text-right text-xs" />
          </DetailRow>
          {row.decided_at && (
            <DetailRow label={t('approvals.decidedAt')}>
              <DateTime value={row.decided_at} className="text-right text-xs" />
            </DetailRow>
          )}
          <hr className="border-line my-3" />
          {negotiation ? (
            <>
              {/* Each figure as "at the rate → agreed": the approver sees what moved. */}
              <div className="flex items-center justify-between gap-4 text-xs text-subtle">
                <span />
                <span>{t('approvals.rateToAgreed')}</span>
              </div>
              <DetailRow label={t('approvals.downPayment')} value={`${formatNumber(negotiation.downRate)} → ${formatNumber(negotiation.downAgreed)}`} mono />
              <DetailRow label={t('approvals.installment')} value={`${formatNumber(negotiation.installmentRate)} → ${formatNumber(negotiation.installmentAgreed)}`} mono />
              <DetailRow
                label={t('approvals.term')}
                value={negotiation.termRate === negotiation.termAgreed
                  ? t('approvals.termMonths', { n: negotiation.termAgreed ?? '—' })
                  : `${t('approvals.termMonths', { n: negotiation.termRate ?? '—' })} → ${t('approvals.termMonths', { n: negotiation.termAgreed ?? '—' })}`}
                mono
              />
              <DetailRow label={t('approvals.totalPrice')} value={`${formatNumber(negotiation.totalRate)} → ${formatNumber(negotiation.totalAgreed)}`} mono />
              <DetailRow label={t('approvals.discountAmount')} value={formatNumber(negotiation.discount)} mono />
              <DetailRow
                label={t('approvals.discountVsCeiling')}
                value={`${negotiation.requestedPct != null ? negotiation.requestedPct.toFixed(1) : '—'}% / ${negotiation.maxPct != null ? formatNumber(negotiation.maxPct) : '—'}%`}
                mono
              />
              {negotiation.minInstallment != null && (
                <DetailRow label={t('approvals.minInstallmentSelf')} value={formatNumber(negotiation.minInstallment)} mono />
              )}
              <hr className="border-line my-3" />
              <DetailRow label={t('approvals.requestReason')} value={negotiation.reason ?? '—'} />
              {negotiation.expiresAt && isPending && (
                <DetailRow label={t('approvals.expiresAt')}>
                  <DateTime value={negotiation.expiresAt} className="text-right text-xs" />
                </DetailRow>
              )}
              {negotiation.contractId != null && (
                <div className="flex justify-end">
                  <Link
                    to={`/admin/contracts/new/${negotiation.contractId}?panel=productPlan`}
                    className="text-xs font-medium text-primary-fg hover:underline inline-flex"
                  >
                    <IconText endIcon={<ExternalLink />}>{t('approvals.openContract')}</IconText>
                  </Link>
                </div>
              )}
            </>
          ) : (
          <DetailRow label={t('approvals.amount')} value={formatNumber(row.amount)} mono />
          )}
          {!negotiation && row.discount_percent != null && (
            <DetailRow label={t('approvals.discountPercent')} value={`${row.discount_percent}%`} mono />
          )}
          {/* A request to settle a contract early carries its own ceiling, so
           *  the approver can see at a glance whether it is within the company's
           *  limit without opening the contract. */}
          {payoff && (
            <>
              {payoff.base != null && (
                <DetailRow label={t('approvals.payoffBase')} value={formatNumber(payoff.base)} mono />
              )}
              {payoff.maxPct != null && (
                <DetailRow
                  label={t('approvals.payoffCap')}
                  value={payoff.maxAmount != null
                    ? `${formatNumber(payoff.maxAmount)} (${payoff.maxPct}%)`
                    : `${payoff.maxPct}%`}
                  mono
                />
              )}
              {payoff.submitReason && (
                <DetailRow label={t('approvals.submitReason')} value={payoff.submitReason} />
              )}
            </>
          )}
        </div>

        {errorMessage && (
          <div className="alert alert-danger animate-pop-in mt-4">
            <XCircle size={16} />
            <div><div className="alert-description text-xs">{errorMessage}</div></div>
          </div>
        )}
      </div>

      {isPending && (
        <div className="flex-none border-t border-line px-4 py-3 bg-bg">
          <div className="space-y-2 w-full">
            <TextArea
              size="md"
              className="mb-1 w-full"
              rows={2}
              value={reason}
              onChange={e => setReason(e.target.value)}
              placeholder={t('approvals.notePlaceholder')}
              disabled={!!busy}
            />
            <div className="flex gap-2 w-full">
              <Button
                color="success" size="md" className="flex-1"
                disabled={!!busy}
                onClick={() => handleAction('approve')}
              >
                {busy === 'approve' ? t('common.loading') : t('approvals.approve')}
              </Button>
              <Button
                color="danger" size="md" className="flex-1"
                disabled={!!busy || !reason.trim()}
                onClick={() => handleAction('reject')}
              >
                {busy === 'reject' ? t('common.loading') : t('approvals.reject')}
              </Button>
            </div>
            {canCancel && (
              <Button
                variant="ghost" size="md" className="w-full"
                disabled={!!busy}
                onClick={() => handleAction('cancel')}
              >
                {busy === 'cancel' ? t('common.loading') : t('approvals.cancel')}
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function DetailRow({ label, value, mono, children }: {
  label: string;
  value?: string;
  mono?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <span className="text-subtle shrink-0">{label}</span>
      {children ?? <span className={`text-right text-xs ${mono ? 'tabular-nums' : ''}`}>{value}</span>}
    </div>
  );
}

/* ───────────────────────────────────────────────────────────────────────────
 * Sell-out approval panel — approve/reject a fraud-controlled outright-sale
 * request. The approver's job is to sanity-check the proposed price against
 * the device cost/catalog + condition photos, so those lead. All data comes
 * from v_pending_approvals.payload_snapshot (no extra fetch). approve/reject
 * take no PIN — just an optional note.
 * ─────────────────────────────────────────────────────────────────────────── */

interface SellOutPayload {
  request_id: number;
  code: string;
  asset_code: string;
  external_ref: string | null;
  serial_no: string | null;
  origin_bucket: string;
  supplier_name: string | null;
  supplier_ref: string | null;
  proposed_price: number;
  cost_basis: string | number | null;
  catalog_cost: string | number | null;
  note: string | null;
  condition_photos: { media_id: number; paths?: { original?: string; md?: string } | null; storage_path?: string | null }[] | null;
}

function SellOutApprovalPanel({
  row, onSuccess, onStale,
}: {
  row: ApprovalRow;
  onSuccess: (action: 'approve' | 'reject') => void;
  /** The price moved while this was open: reload the list, keep the panel. */
  onStale?: () => void;
}) {
  const { t } = useTranslation();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null);
  // ReactNode: the price-changed refusal shows the new price in bold (mig 1837).
  const [errorMessage, setErrorMessage] = useState<React.ReactNode>('');
  const queryClient = useQueryClient();

  const p = (row.payload_snapshot ?? {}) as unknown as SellOutPayload;
  const requestId = p.request_id ?? row.id;
  const proposed = Number(p.proposed_price ?? row.amount ?? 0);
  const cost = p.cost_basis != null ? Number(p.cost_basis) : null;
  const catalog = p.catalog_cost != null ? Number(p.catalog_cost) : null;
  const photos = p.condition_photos ?? [];

  // Margin vs cost (or catalog if no cost) — the number the approver weighs.
  const basis = cost && cost > 0 ? cost : catalog;
  const margin = basis != null ? proposed - basis : null;

  useEffect(() => { setNote(''); setErrorMessage(''); }, [row.id]);

  const isPending = row.status === 'PENDING';
  // The approve button follows the request's own evaluator: a fund admin who
  // requested or last priced it gets it blocked with self_approval (mig 1837).
  const { actionOf } = useSellRequestActions(isPending ? requestId : null);
  const approveAction = actionOf('APPROVE');
  const approveBlocked = !!approveAction && !approveAction.is_available;

  const handleAction = async (action: 'approve' | 'reject') => {
    if (action === 'reject' && !note.trim()) return;
    setBusy(action);
    setErrorMessage('');
    try {
      if (action === 'approve') {
        // The price on screen right now — never a freshly fetched one (mig 1837 §5).
        await apiClient.rpc('fn_asset_sell_request_approve', {
          p_request_id: requestId, p_note: note.trim() || null, p_expected_price: proposed,
        });
      } else {
        await apiClient.rpc('fn_asset_sell_request_reject', { p_request_id: requestId, p_note: note.trim() || null });
      }
      onSuccess(action);
    } catch (err) {
      if (err instanceof ApiError && (err.code === 'INV.STATE.SELL_REQUEST_PRICE_CHANGED'
        || err.code === 'INV.VALIDATION.EXPECTED_PRICE_REQUIRED')) {
        // Show the new price; the person reads it and presses again themselves.
        // The history (the new row) and the approve button (self_approval if
        // this admin set the price) are fetched again with it.
        onStale?.();
        queryClient.invalidateQueries({ queryKey: sellRequestPriceLogKey(requestId) });
        queryClient.invalidateQueries({ queryKey: sellRequestActionsKey(requestId) });
      }
      const newPrice = err instanceof ApiError && err.code === 'INV.STATE.SELL_REQUEST_PRICE_CHANGED'
        ? Number(err.messageParams?.current_price) : NaN;
      if (Number.isFinite(newPrice)) {
        setErrorMessage(
          <Trans
            i18nKey="approvals.sellOut.priceChanged"
            values={{ price: fmtCurrency(newPrice) }}
            components={{ b: <span className="font-semibold text-fg" /> }}
          />,
        );
      } else if (err instanceof ApiError) {
        const translated = translateApiError(err, t);
        setErrorMessage(translated || err.message);
      } else {
        setErrorMessage(t('common.error'));
      }
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="relative flex flex-col h-full min-w-0 overflow-hidden">
      <div className="flex-none flex items-center min-h-panel-header-h px-4 border-b border-line gap-2">
        <span className="font-semibold">{p.code ?? row.display_label}</span>
        <Badge size="xs" color={typeColor(row.type)}>{t('approvals.type_ASSET_SELL_OUT')}</Badge>
        <Badge size="xs" color={statusColor(row.status)}>{t(`approvals.status_${row.status}`)}</Badge>
      </div>

      <div className="flex-1 overflow-auto better-scroll px-4 py-3">
        {/* Price vs cost — the decision the approver makes */}
        <div className="rounded-md border border-line overflow-hidden mb-4">
          <div className="grid grid-cols-3 divide-x divide-line">
            <PriceCell label={t('approvals.sellOut.proposedPrice')} value={fmtCurrency(proposed)} emphasis />
            <PriceCell label={t('approvals.sellOut.cost')} value={fmtCurrency(cost)} />
            <PriceCell label={t('approvals.sellOut.catalog')} value={fmtCurrency(catalog)} />
          </div>
          {margin != null && (
            <div className={`px-3 py-2 text-sm flex items-center justify-between border-t border-line ${margin < 0 ? 'bg-danger-soft' : 'bg-success-soft'}`}>
              <span className="text-subtle">{t('approvals.sellOut.marginVsCost')}</span>
              <span className={`font-semibold tabular-nums ${margin < 0 ? 'text-danger' : 'text-success'}`}>
                {margin >= 0 ? '+' : ''}{fmtCurrency(margin)}
              </span>
            </div>
          )}
        </div>

        <div className="space-y-2 text-sm">
          <DetailRow label={t('approvals.sellOut.asset')} value={p.asset_code ?? '—'} />
          {p.serial_no && <DetailRow label={t('approvals.sellOut.serial')} value={p.serial_no} />}
          {p.external_ref && <DetailRow label={t('approvals.sellOut.externalRef')} value={p.external_ref} />}
          <DetailRow label={t('approvals.sellOut.counterparty')} value={p.supplier_name ?? '—'} />
          {p.supplier_ref && <DetailRow label={t('approvals.sellOut.supplierRef')} value={p.supplier_ref} />}
          <DetailRow label={t('approvals.branch')} value={row.branch_name ?? '—'} />
          <DetailRow label={t('approvals.requestedBy')} value={row.requested_by_name ?? '—'} />
          <DetailRow label={t('approvals.requestedAt')}>
            <DateTime value={row.requested_at} className="text-right text-xs" />
          </DetailRow>
          {p.note && (
            <>
              <hr className="border-line my-3" />
              <div className="text-subtle text-xs">{t('approvals.sellOut.note')}</div>
              <div className="text-sm whitespace-pre-wrap">{p.note}</div>
            </>
          )}
        </div>

        {/* Price history — old → new, why, who (mig 1837) */}
        <div className="mt-4 empty:hidden"><SellOutPriceLog requestId={requestId} /></div>

        {/* Condition photos */}
        {photos.length > 0 && (
          <div className="mt-4">
            <div className="text-xs font-semibold text-subtle uppercase tracking-wider mb-2">{t('approvals.sellOut.photos')}</div>
            <div className="grid grid-cols-3 gap-2">
              {photos.map((ph) => (
                <SellOutApprovalPhoto key={ph.media_id} keyPath={ph.paths?.md || ph.paths?.original || ph.storage_path || null} />
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Outside the scroller, right above the buttons: an error after pressing
          approve must be seen without scrolling past the price history. */}
      {errorMessage && (
        <div className="flex-none border-t border-line px-4 pt-3 bg-bg">
          <div className="alert alert-danger animate-pop-in" data-testid="sell-out-approval-error">
            <XCircle size={16} />
            <div><div className="alert-description text-xs">{errorMessage}</div></div>
          </div>
        </div>
      )}

      {isPending && (
        <div className={`flex-none px-4 py-3 bg-bg ${errorMessage ? '' : 'border-t border-line'}`}>
          <div className="space-y-2 w-full">
            <TextArea
              size="md"
              className="mb-1 w-full"
              rows={2}
              value={note}
              onChange={e => setNote(e.target.value)}
              placeholder={t('approvals.notePlaceholder')}
              disabled={!!busy}
            />
            <div className="flex gap-2 w-full">
              <Tooltip
                content={approveBlocked && approveAction?.blocking_reason
                  ? t(`blockingReason.${approveAction.blocking_reason}`, { ns: 'apiErrors', defaultValue: approveAction.blocking_reason })
                  : t('approvals.approve')}
                placement="top"
              >
                <span className="flex-1 inline-flex">
                  <Button color="success" size="md" className="flex-1" disabled={!!busy || approveBlocked} onClick={() => handleAction('approve')}
                    data-action="APPROVE" data-blocked-reason={approveBlocked ? approveAction?.blocking_reason ?? '' : undefined}>
                    {busy === 'approve' ? t('common.loading') : t('approvals.approve')}
                  </Button>
                </span>
              </Tooltip>
              <Button color="danger" size="md" className="flex-1" disabled={!!busy || !note.trim()} onClick={() => handleAction('reject')}>
                {busy === 'reject' ? t('common.loading') : t('approvals.reject')}
              </Button>
            </div>
            {approveBlocked && approveAction?.blocking_reason && (
              <div className="text-xs text-subtle">
                {t(`blockingReason.${approveAction.blocking_reason}`, { ns: 'apiErrors', defaultValue: approveAction.blocking_reason })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function PriceCell({ label, value, emphasis }: { label: string; value: string; emphasis?: boolean }) {
  return (
    <div className="px-3 py-2.5">
      <div className="text-xs text-subtle">{label}</div>
      <div className={`tabular-nums ${emphasis ? 'text-base font-semibold' : 'text-sm'}`}>{value}</div>
    </div>
  );
}

function SellOutApprovalPhoto({ keyPath }: { keyPath: string | null }) {
  const { url } = useMediaUrl(keyPath ? normalizeKey(keyPath) : null);
  return (
    <div className="rounded-md border border-line overflow-hidden bg-surface aspect-[4/3]">
      {url ? (
        <img src={url} alt="" className="w-full h-full object-contain" />
      ) : (
        <div className="w-full h-full flex items-center justify-center text-subtler"><ImageOff size={18} /></div>
      )}
    </div>
  );
}

/* ───────────────────────────────────────────────────────────────────────────
 * PO approval panel — a purchase PO carries no meaningful "product/customer"
 * headline (v_pending_approvals leaves product_name null), so the generic
 * SimpleApprovalPanel showed the approver almost nothing to decide on. This
 * panel fetches v_po_detail (po_id = row.id) and leads with what's actually
 * being ordered: supplier, per-line items (brand/model/variant · qty · unit
 * cost · line total), and the roll-up totals. approve/reject reuse
 * fn_po_approve / fn_po_reject.
 * ─────────────────────────────────────────────────────────────────────────── */

interface PoApprovalLine {
  line_id: number;
  brand_name: string | null;
  family_name: string | null;
  variant_name: string | null;
  sku_code: string | null;
  qty: number;
  unit_cost: number;
  line_total: number;
}

interface PoApprovalDetail {
  po_id: number;
  code_display: string | null;
  po_no: string;
  po_type: string;
  ownership: string;
  supplier_name: string | null;
  supplier_ref: string | null;
  notes: string | null;
  c_total_lines: number;
  c_total_qty: number;
  c_total_amount: number;
  lines: PoApprovalLine[] | null;
}

const fmtPoNum = (value: number | null | undefined): string =>
  value == null ? '—' : new Intl.NumberFormat('en-US').format(value);

function PoApprovalPanel({
  row, onSuccess,
}: {
  row: ApprovalRow;
  onSuccess: (action: 'approve' | 'reject') => void;
}) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null);
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => { setReason(''); setErrorMessage(''); }, [row.id]);

  const { data: detail, isFetching } = useQuery({
    queryKey: ['po-approval-detail', row.id],
    queryFn: async () => {
      const rows = await apiClient.get<PoApprovalDetail[]>(`/v_po_detail?po_id=eq.${row.id}&limit=1`);
      return rows[0] ?? null;
    },
    placeholderData: keepPreviousData,
  });

  const lines = detail?.lines ?? [];
  const isPending = row.status === 'PENDING';

  // Each line's condition (NEW / USED_A …) is on v_po_lines, not v_po_detail
  // (mig 1746) — so the approver sees which lines are second-hand.
  const { data: lineConditionRows } = useQuery({
    queryKey: ['po-approval-detail', row.id, 'line-conditions'],
    queryFn: () => apiClient.get<{ po_line_id: number; item_condition: string | null }[]>(
      `/v_po_lines?po_id=eq.${row.id}&select=po_line_id,item_condition`,
    ),
  });
  const conditionByLine = new Map((lineConditionRows ?? []).map(r => [r.po_line_id, r.item_condition]));

  const handleAction = async (action: 'approve' | 'reject') => {
    if (action === 'reject' && !reason.trim()) return;
    setBusy(action);
    setErrorMessage('');
    try {
      const rpc = action === 'approve' ? 'fn_po_approve' : 'fn_po_reject';
      const params: Record<string, unknown> = { p_po_id: row.id };
      if (action === 'reject') params.p_reason = reason.trim() || null;
      await apiClient.rpc(rpc, params);
      onSuccess(action);
    } catch (err) {
      if (err instanceof ApiError) {
        const translated = translateApiError(err, t);
        setErrorMessage(translated || err.message);
      } else {
        setErrorMessage(t('common.error'));
      }
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="relative flex flex-col h-full min-w-0 overflow-hidden">
      <div className="flex-none flex items-center min-h-panel-header-h px-4 border-b border-line gap-2">
        <span className="font-semibold truncate">{detail?.code_display ?? detail?.po_no ?? row.display_label}</span>
        <Badge size="xs" color={typeColor(row.type)}>{t('approvals.type_PO')}</Badge>
        <Badge size="xs" color={statusColor(row.status)}>{t(`approvals.status_${row.status}`)}</Badge>
      </div>

      {/* Summary — supplier · qty/lines · total */}
      <div className="flex-none grid grid-cols-3 gap-3 px-4 py-3 border-b border-line bg-surface">
        <div className="min-w-0">
          <div className="text-xs text-subtle">{t('approvals.po.supplier')}</div>
          <div className="font-semibold text-sm truncate">{detail?.supplier_name ?? row.customer_name ?? '—'}</div>
          {detail?.supplier_ref && <div className="text-xs text-subtle truncate">{detail.supplier_ref}</div>}
        </div>
        <div className="min-w-0">
          <div className="text-xs text-subtle">{t('approvals.po.totalQty')}</div>
          <div className="font-semibold text-sm tabular-nums">{fmtPoNum(detail?.c_total_qty)}</div>
          <div className="text-xs text-subtle">{fmtPoNum(detail?.c_total_lines)} {t('approvals.po.lines')}</div>
        </div>
        <div className="min-w-0">
          <div className="text-xs text-subtle">{t('approvals.po.totalAmount')}</div>
          <div className="font-semibold text-sm tabular-nums">{fmtCurrency(detail?.c_total_amount ?? row.amount)}</div>
        </div>
      </div>

      <div className="flex-1 overflow-auto better-scroll">
        {/* Meta row */}
        <div className="px-4 py-2 border-b border-line flex flex-wrap gap-x-6 gap-y-1 text-xs text-subtle">
          <span>{t('approvals.branch')}: <span className="text-fg">{row.branch_name ?? '—'}</span></span>
          {detail?.po_type && (
            <span>{t('approvals.po.type')}: <span className="text-fg">{t(`po.type_${detail.po_type}`, { defaultValue: detail.po_type })}</span></span>
          )}
          <span>{t('approvals.requestedAt')}: <span className="text-fg"><DateTime value={row.requested_at} /></span></span>
          {row.decided_at && (
            <span>{t('approvals.decidedAt')}: <span className="text-fg"><DateTime value={row.decided_at} /></span></span>
          )}
        </div>

        {detail?.notes && (
          <div className="px-4 py-2 border-b border-line text-xs text-subtle italic">{detail.notes}</div>
        )}

        {/* Lines — the whole point of this panel */}
        <div className="px-4 pt-3 pb-1">
          <h3 className="text-xs font-semibold text-subtle uppercase tracking-wider">
            {t('approvals.po.lines')} ({lines.length})
          </h3>
        </div>
        {lines.length === 0 && !isFetching && (
          <div className="p-8 text-center text-subtler">{t('approvals.po.noLines')}</div>
        )}
        {lines.map(line => (
          <div key={line.line_id} className="px-4 py-2.5 border-b border-line flex items-center gap-3">
            <div className="flex-1 min-w-0">
              <div className="min-w-0 flex items-center gap-1.5" data-po-line={line.line_id}>
                <span className="text-sm font-medium truncate">
                  {[line.brand_name, line.family_name].filter(Boolean).join(' ') || line.sku_code || '—'}
                </span>
                <span className="shrink-0"><ConditionBadge code={conditionByLine.get(line.line_id)} /></span>
              </div>
              {line.variant_name && (
                <div className="text-xs text-subtle font-semibold truncate mt-0.5">{line.variant_name}</div>
              )}
              {line.sku_code && (
                <div className="text-[11px] text-subtler font-mono truncate">{line.sku_code}</div>
              )}
            </div>
            <div className="text-right shrink-0">
              <div className="text-sm font-medium tabular-nums">{fmtPoNum(line.qty)} pcs</div>
              <div className="text-xs text-subtle tabular-nums">@ {fmtCurrency(line.unit_cost)}</div>
              <div className="text-xs font-medium tabular-nums">{fmtCurrency(line.line_total)}</div>
            </div>
          </div>
        ))}

        {errorMessage && (
          <div className="alert alert-danger animate-pop-in m-4">
            <XCircle size={16} />
            <div><div className="alert-description text-xs">{errorMessage}</div></div>
          </div>
        )}
      </div>

      {isPending && (
        <div className="flex-none border-t border-line px-4 py-3 bg-bg">
          <div className="space-y-2 w-full">
            <TextArea
              size="md"
              className="mb-1 w-full"
              rows={2}
              value={reason}
              onChange={e => setReason(e.target.value)}
              placeholder={t('approvals.notePlaceholder')}
              disabled={!!busy}
            />
            <div className="flex gap-2 w-full">
              <Button color="success" size="md" className="flex-1" disabled={!!busy} onClick={() => handleAction('approve')}>
                {busy === 'approve' ? t('common.loading') : t('approvals.approve')}
              </Button>
              <Button color="danger" size="md" className="flex-1" disabled={!!busy || !reason.trim()} onClick={() => handleAction('reject')}>
                {busy === 'reject' ? t('common.loading') : t('approvals.reject')}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ───────────────────────────────────────────────────────────────────────────
 * Deal-partner credit request — reuse the real reviewer panel, the same way
 * the buyback arm reuses BuybackDetailPanel. The combined inbox carries only a
 * headline row; the panel fetches the request itself (its `id` IS the case id)
 * and drives fn_partner_case_approve / _return. Never fn_negotiation_*.
 * ─────────────────────────────────────────────────────────────────────────── */

function PartnerCaseApprovalPanel({ caseId, isMobile, onDecided }: {
  caseId: number;
  isMobile: boolean;
  onDecided: () => void;
}) {
  const { detail, isLoading } = usePartnerCaseDetail(caseId);
  return (
    <PartnerCaseDetailPanel
      detail={detail}
      loading={isLoading}
      isMobile={isMobile}
      onDecided={onDecided}
    />
  );
}
