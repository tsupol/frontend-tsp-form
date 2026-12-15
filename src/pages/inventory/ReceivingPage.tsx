import { useState, useMemo, useEffect } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient, useMutation, keepPreviousData } from '@tanstack/react-query';
import { PageNav, PageNavPanel, MobileHeader, Badge, Select, Button, Modal, NumberSpinner, DataTable, PopOver, LabeledCheckbox, useSnackbarContext, IconText } from 'tsp-form';
import { ArrowLeft, ArrowRightFromLine, PackagePlus, CheckCircle, XCircle, Plus, Trash2, ScanBarcode, ExternalLink, SlidersHorizontal, AlertTriangle } from 'lucide-react';
import { useBarcodeScanner } from '../../components/BarcodeScanner';
import { CurrencyInput } from '../../components/CurrencyInput';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { ConditionBadge } from '../../components/ConditionBadge';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { apiClient, ApiError } from '../../lib/api';
import { DateTime } from '../../components/DateTime';
import { EntityCodeLink } from '../../components/EntityCodeLink';
import { CopyButton } from '../../components/CopyButton';
import { fmtCurrency } from '../../lib/format';
import { useAuth } from '../../contexts/AuthContext';
import { fmtNum, codeDisplay } from './inventoryUtils';
import { ActionDoneView } from '../contracts/ActionDoneView';
import { translateApiError } from '../../lib/apiErrors';
import { SearchInput } from '../../components/SearchInput';

// ============================================================================
// Types (verified against live API 2026-03-25)
// ============================================================================

interface Receipt {
  id: number;
  receipt_no: string;
  code_display: string | null;
  holding_id: number;
  company_id: number;
  branch_id: number;
  branch_name: string;
  po_id: number;
  po_no: string;
  po_code_display: string | null;
  supplier_name: string;
  status: string;
  posted_at: string | null;
  notes: string | null;
  line_count: number;
  total_qty: number;
  total_amount: number;
  created_by: number;
  created_at: string;
}

interface ReceiptDetail {
  receipt_id: number;
  receipt_no: string;
  code_display: string | null;
  holding_id: number;
  company_id: number;
  branch_id: number;
  branch_name: string;
  po_id: number;
  po_no: string;
  po_code_display: string | null;
  supplier_name: string;
  ownership: string;
  status: string;
  posted_at: string | null;
  notes: string | null;
  created_by: number;
  created_at: string;
  lines: ReceiptLine[] | null;
}

interface ReceiptLine {
  receipt_line_id: number;
  po_line_id: number;
  model_id: number;
  variant_id: number;
  sku_code: string;
  variant_name: string;
  model_name: string;
  family_name: string;
  brand_name: string;
  qty_received: number;
  unit_cost: number;
  line_total: number;
  stock_lot_id: number | null;
  lot_code: string | null;
  product_display_name: string | null;
  is_unmatched: boolean;
  /** Condition the lot will get: the PO line's, NEW for an unmatched line (mig 1746). */
  item_condition: string | null;
}

interface Branch {
  id: number;
  name: string;
}

// ============================================================================
// Status display
// ============================================================================

const RECEIPT_STATUS_COLOR: Record<string, 'success' | 'warning' | 'danger' | 'info' | 'default'> = {
  DRAFT: 'default',
  CONFIRMED: 'success',
  CANCELLED: 'danger',
};

const RECEIPT_STATUS_VALUES = ['DRAFT', 'CONFIRMED', 'CANCELLED'] as const;

// ============================================================================
// Component
// ============================================================================

export function ReceivingPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { addSnackbar } = useSnackbarContext();
  const { user } = useAuth();

  const navigate = useNavigate();
  const { receiptId: receiptIdParam } = useParams<{ receiptId?: string }>();
  const selectedId = receiptIdParam ? Number(receiptIdParam) : null;
  const setSelectedId = (id: number | null) => {
    if (id) navigate(`/admin/inventory/receiving/${id}`, { replace: true });
    else navigate('/admin/inventory/receiving', { replace: true });
  };

  const isBranchUser = ['BRANCH_STAFF', 'BRANCH_MANAGER'].includes(user?.role_code ?? '');
  const defaultBranchId = isBranchUser && user?.branch_id ? user.branch_id : null;
  const canCreate = isBranchUser;

  const [filterStatus, setFilterStatus] = useState<string | null>(null);
  const [filterBranchId, setFilterBranchId] = useState<number | null>(defaultBranchId);
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState(15);
  const [createOpen, setCreateOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);

  const extraFilterCount = (filterStatus ? 1 : 0) + (filterBranchId !== null ? 1 : 0);

  // Debounce + min-char floor both live in SearchInput below. Default floor (3)
  // rather than the identifier 2: this box also searches supplier_name, and two
  // characters of a supplier name matches most of the list.

  const { data: branches } = useQuery({
    queryKey: ['branches'],
    queryFn: () => apiClient.get<Branch[]>('/v_branches?order=name&is_active=is.true'),
  });

  const branchOptions = useMemo(() => {
    if (!branches) return [];
    return branches.map(b => ({ value: String(b.id), label: b.name }));
  }, [branches]);

  const { data: listData, isFetching } = useQuery({
    queryKey: ['receipts', filterStatus, filterBranchId, debouncedSearch, pageIndex, pageSize],
    queryFn: () => {
      let url = '/v_receipts?order=created_at.desc';
      if (filterStatus) url += `&status=eq.${filterStatus}`;
      if (filterBranchId) url += `&branch_id=eq.${filterBranchId}`;
      if (debouncedSearch) {
        const term = encodeURIComponent(debouncedSearch);
        url += `&or=(receipt_no.ilike.*${term}*,po_no.ilike.*${term}*,supplier_name.ilike.*${term}*)`;
      }
      return apiClient.getPaginated<Receipt>(url, { page: pageIndex + 1, pageSize });
    },
    placeholderData: keepPreviousData,
  });

  const list = listData?.data ?? [];
  const totalCount = listData?.totalCount ?? 0;

  const { data: detail, isFetching: detailFetching } = useQuery({
    queryKey: ['receipt-detail', selectedId],
    queryFn: () => apiClient.get<ReceiptDetail[]>(`/v_receipt_detail?receipt_id=eq.${selectedId}`).then(rows => rows[0] ?? null),
    enabled: !!selectedId,
    placeholderData: keepPreviousData,
  });

  useEffect(() => { setPageIndex(0); }, [filterStatus, filterBranchId, debouncedSearch]);

  const selectedReceipt = list.find(r => r.id === selectedId) ?? null;

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['receipts'] });
    queryClient.invalidateQueries({ queryKey: ['receipt-detail'] });
    queryClient.invalidateQueries({ queryKey: ['purchase-orders'] });
  };

  return (
    <PageNav panels={['list', 'detail']} className="h-dvh">
      {({ isMobile, isRoot, goTo, goBack }) => (
        <>
          {isMobile && (
            <MobileHeader className="mobile-header-bordered">
              <div className="mobile-header-start">
                {isRoot ? (
                  <button className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current" onClick={() => window.dispatchEvent(new CustomEvent('sidemenu:open'))}>
                    <ArrowRightFromLine size={18} />
                  </button>
                ) : (
                  <button className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current" onClick={goBack}>
                    <ArrowLeft size={20} />
                  </button>
                )}
              </div>
              <div className="mobile-header-title mobile-header-title-truncate">
                {isRoot ? t('nav.receiving') : codeDisplay(selectedReceipt?.code_display, selectedReceipt?.receipt_no)}
              </div>
              <div className="mobile-header-end w-nav" />
            </MobileHeader>
          )}

          {!isMobile && (
            <div className="flex-none px-4 py-2.5 border-b border-line flex items-center gap-4">
              <h1 className="heading-2 shrink-0">{t('nav.receiving')}</h1>
              {canCreate && (
                <Button
                  color="primary"
                  size="sm"
                  startIcon={<Plus size={16} />}
                  onClick={() => setCreateOpen(true)}
                  className="ml-auto"
                >
                  {t('receiving.createNew')}
                </Button>
              )}
            </div>
          )}

          <div className={isMobile ? 'pagenav-panels' : 'flex flex-1 min-h-0'}>
            <PageNavPanel id="list" className={isMobile ? '' : 'w-1/2 xl:w-5/12 border-r border-line flex flex-col'}>
              <div className="flex-none p-2 border-b border-line">
                <div className="flex items-center gap-2">
                  <div className="flex-1 min-w-0">
                    <SearchInput
                      value={search}
                      onChange={setSearch}
                      onDebouncedChange={setDebouncedSearch}
                      placeholder={t('common.search')}
                      size="sm"
                      className="w-full"
                    />
                  </div>
                  <div className="shrink-0">
                    <PopOver
                      isOpen={filterOpen}
                      onClose={() => setFilterOpen(false)}
                      placement="bottom"
                      align="end"
                      maxWidth="300px"
                      trigger={
                        <div className="relative inline-flex">
                          <Button
                            variant="outline"
                            size="sm"
                            startIcon={<SlidersHorizontal size={16} />}
                            onClick={() => setFilterOpen(!filterOpen)}
                          />
                          {extraFilterCount > 0 && (
                            <span className="absolute -top-1 -right-1 bg-primary text-white text-[10px] rounded-full w-3.5 h-3.5 flex items-center justify-center leading-none pointer-events-none">
                              {extraFilterCount}
                            </span>
                          )}
                        </div>
                      }
                    >
                      <div className="flex flex-col gap-3 p-3">
                        <div className="text-xs font-medium text-subtle uppercase tracking-wide">{t('common.filters')}</div>
                        <Select
                          options={RECEIPT_STATUS_VALUES.map((v) => ({ value: v, label: t(`receiving.status_${v}`) }))}
                          value={filterStatus}
                          onChange={(val) => setFilterStatus((val as string) || null)}
                          placeholder={t('receiving.allStatuses')}
                          size="sm"
                          showChevron
                          clearable
                        />
                        <Select
                          options={branchOptions}
                          value={filterBranchId !== null ? String(filterBranchId) : null}
                          onChange={(val) => setFilterBranchId(val ? Number(val) : null)}
                          placeholder={t('inventory.allBranches')}
                          size="sm"
                          showChevron
                          clearable
                        />
                      </div>
                    </PopOver>
                  </div>
                  {canCreate && isMobile && (
                    <Button
                      color="primary"
                      size="sm"
                      startIcon={<Plus size={16} />}
                      onClick={() => setCreateOpen(true)}
                    />
                  )}
                </div>
              </div>

              <DataTable<Receipt>
                data={list}
                getRowProps={(row) => ({
                  'data-state': row.original.id === selectedId ? 'selected' : undefined,
                })}
                renderRow={(row) => {
                  const receipt = row.original;
                  return (
                    <button
                      key={receipt.id}
                      className="w-full text-left px-4 py-3 flex flex-col gap-1 transition-colors cursor-pointer"
                      onClick={() => { setSelectedId(receipt.id); if (isMobile) goTo('detail'); }}
                    >
                      <div className="flex items-baseline gap-2 min-w-0">
                        <span className="entity-code text-small truncate">{codeDisplay(receipt.code_display, receipt.receipt_no)}</span>
                        <Badge size="xs" color={RECEIPT_STATUS_COLOR[receipt.status] ?? 'default'}>
                          {t(`receiving.status_${receipt.status}`, receipt.status)}
                        </Badge>
                        <span className="ml-auto text-sm font-medium tabular-nums shrink-0">{fmtCurrency(receipt.total_amount)}</span>
                      </div>
                      <div className="flex items-center gap-1.5 text-xs text-subtle min-w-0">
                        <span className="truncate">{receipt.supplier_name} · {receipt.branch_name}</span>
                        <span className="ml-auto shrink-0"><DateTime value={receipt.created_at} /></span>
                      </div>
                      <div className="text-xs text-subtle truncate">
                        <span className="entity-code">{codeDisplay(receipt.po_code_display, receipt.po_no)}</span>
                        {' · '}{receipt.line_count} {t('receiving.lines')} · {fmtNum(receipt.total_qty)} pcs
                      </div>
                    </button>
                  );
                }}
                enablePagination
                pageIndex={pageIndex}
                pageSize={pageSize}
                pageSizeOptions={[10, 15, 20, 30]}
                rowCount={totalCount}
                onPageChange={({ pageIndex: pi, pageSize: ps }) => { setPageIndex(pi); setPageSize(ps); }}
                className={`flex-1 min-h-0 panel-datatable ${isFetching ? 'opacity-60 transition-opacity' : 'transition-opacity'}`}
                noResults={<div className="p-8 text-center text-subtler">{t('common.noData')}</div>}
              />
            </PageNavPanel>

            <PageNavPanel id="detail" className={isMobile ? '' : 'flex-1 flex flex-col'}>
              {detail ? (
                <ReceiptDetailPanel
                  detail={detail}
                  loading={detailFetching}
                  isMobile={isMobile}
                  t={t}
                  onRefresh={invalidate}
                  addSnackbar={addSnackbar}
                />
              ) : (
                <div className="flex-1 h-full flex items-center justify-center text-subtler">
                  <div className="text-center">
                    <PackagePlus size={32} className="mx-auto mb-2 opacity-40" />
                    {t('receiving.selectToView')}
                  </div>
                </div>
              )}
            </PageNavPanel>
          </div>

          <CreateReceiptModal
            open={createOpen}
            onClose={() => setCreateOpen(false)}
            onCreated={(newReceiptId) => {
              // User clicked "Open receipt" in done view — select & navigate. Modal handles its own invalidation + close.
              setCreateOpen(false);
              setFilterStatus(null);
              setPageIndex(0);
              setSelectedId(newReceiptId);
              if (isMobile) goTo('detail');
            }}
          />
        </>
      )}
    </PageNav>
  );
}

// ============================================================================
// Detail panel
// ============================================================================

/**
 * The receipt's own totals from the list view. The detail view carries none,
 * and the lines are never added up here (lessons-learned §9).
 */
function useReceiptTotals(receiptId: number) {
  const { data } = useQuery({
    queryKey: ['receipts', 'totals', receiptId],
    queryFn: () => apiClient
      .get<Array<{ total_qty: number | null; total_amount: number | null }>>(
        `/v_receipts?id=eq.${receiptId}&select=total_qty,total_amount`,
      )
      .then(rows => rows[0] ?? null),
  });
  return data ?? null;
}

function ReceiptDetailPanel({
  detail,
  loading,
  isMobile,
  t,
  onRefresh,
  addSnackbar,
}: {
  detail: ReceiptDetail;
  loading: boolean;
  isMobile: boolean;
  t: ReturnType<typeof useTranslation>['t'];
  onRefresh: () => void;
  addSnackbar: (opts: { message: React.ReactNode }) => void;
}) {
  const { user } = useAuth();
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [addLineOpen, setAddLineOpen] = useState(false);

  const isDraft = detail.status === 'DRAFT';
  const lines = detail.lines ?? [];
  const totals = useReceiptTotals(detail.receipt_id);
  const hasLines = lines.length > 0;
  const canEdit = isDraft && ['BRANCH_STAFF', 'BRANCH_MANAGER'].includes(user?.role_code ?? '');

  return (
    <div className="relative flex flex-col h-full">
      {loading && (
        <div className="absolute inset-0 bg-bg/50 z-10 flex items-center justify-center animate-fade-in">
          <div className="w-5 h-5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
        </div>
      )}

      {!isMobile && (
        <div className="flex-none flex items-center h-panel-header-h px-4 border-b border-line gap-2">
          <span className="entity-code text-[0.9375rem]">{codeDisplay(detail.code_display, detail.receipt_no)}</span>
          <CopyButton value={codeDisplay(detail.code_display, detail.receipt_no)} />
          <Badge size="xs" color={RECEIPT_STATUS_COLOR[detail.status] ?? 'default'}>
            {t(`receiving.status_${detail.status}`, detail.status)}
          </Badge>
        </div>
      )}

      {/* One grid row per line (label / value / sub), baseline-aligned per row,
          so the mono PO code sits on the same baseline as the sans values beside it. */}
      <div className="flex-none grid grid-cols-3 gap-x-3 gap-y-0.5 items-baseline px-4 py-3 border-b border-line bg-surface">
        <div className="text-xs text-subtle">{t('receiving.poRef')}</div>
        <div className="text-xs text-subtle">{t('receiving.branch')}</div>
        <div className="text-xs text-subtle">{t('receiving.totalAmount')}</div>
        <div className="min-w-0">
          <EntityCodeLink
            to={`/admin/inventory/po/${detail.po_id}`}
            code={codeDisplay(detail.po_code_display, detail.po_no)}
            className="text-sm"
          />
        </div>
        <div className="font-semibold text-sm truncate">{detail.branch_name}</div>
        <div className="font-semibold text-sm tabular-nums">{fmtCurrency(totals?.total_amount)}</div>
        <div className="text-xs text-subtle truncate">{detail.supplier_name}</div>
      </div>

      {/* Timestamps */}
      <div className="flex-none px-4 py-2 border-b border-line flex flex-wrap gap-x-6 gap-y-1 text-xs text-subtle">
        <span>{t('receiving.created')}: <DateTime value={detail.created_at} /></span>
        {detail.posted_at && <span>{t('receiving.posted')}: <DateTime value={detail.posted_at} /></span>}
      </div>

      {detail.notes && (
        <div className="flex-none px-4 py-2 border-b border-line text-xs text-subtle italic">{detail.notes}</div>
      )}

      {/* Lines */}
      <div className="flex-1 overflow-auto better-scroll">
        <div className="px-4 pt-3 pb-1 flex items-center justify-between">
          <h3 className="text-xs font-semibold text-subtle uppercase tracking-wider">
            {t('receiving.lines')} ({lines.length})
          </h3>
          {canEdit && (
            <Button
              size="sm"
              variant="outline"
              startIcon={<Plus size={14} />}
              onClick={() => setAddLineOpen(true)}
            >
              {t('receiving.addLine')}
            </Button>
          )}
        </div>
        {lines.length === 0 && (
          <div className="p-8 text-center text-subtler">{t('common.noData')}</div>
        )}
        {lines.map((line) => (
          <ReceiptLineRow
            key={line.receipt_line_id}
            line={line}
            canEdit={canEdit}
            onChanged={onRefresh}
            t={t}
          />
        ))}
      </div>

      {/* Action buttons for DRAFT receipts */}
      {isDraft && (
        <div className="flex-none px-4 py-3 border-t border-line flex flex-wrap gap-2 items-center">
          <Button size="sm" variant="outline" color="danger" onClick={() => setCancelModalOpen(true)}>
            {t('receiving.cancelReceipt')}
          </Button>
          <div className="ml-auto flex flex-wrap gap-2">
            <Button
              size="sm"
              color="primary"
              onClick={() => setConfirmModalOpen(true)}
              disabled={!hasLines}
            >
              {t('receiving.confirmReceipt')}
            </Button>
          </div>
        </div>
      )}

      {/* Confirm Receipt Modal */}
      <ConfirmReceiptModal
        open={confirmModalOpen}
        onClose={() => setConfirmModalOpen(false)}
        detail={detail}
        t={t}
        onSuccess={() => {
          setConfirmModalOpen(false);
          onRefresh();
          addSnackbar({
            message: (
              <div className="alert alert-success">
                <CheckCircle size={16} />
                <span>{t('receiving.confirmSuccess')}</span>
              </div>
            ),
          });
        }}
      />

      {/* Cancel Receipt Modal */}
      <CancelReceiptModal
        open={cancelModalOpen}
        onClose={() => setCancelModalOpen(false)}
        detail={detail}
        t={t}
        onSuccess={() => {
          setCancelModalOpen(false);
          onRefresh();
          addSnackbar({
            message: (
              <div className="alert alert-success">
                <CheckCircle size={16} />
                <span>{t('receiving.cancelSuccess')}</span>
              </div>
            ),
          });
        }}
      />

      <AddReceiptLineModal
        open={addLineOpen}
        onClose={() => setAddLineOpen(false)}
        detail={detail}
        onAdded={() => {
          setAddLineOpen(false);
          onRefresh();
        }}
      />
    </div>
  );
}

// ============================================================================
// Single receipt line row (with delete button when DRAFT)
// ============================================================================

function ReceiptLineRow({
  line,
  canEdit,
  onChanged,
  t,
}: {
  line: ReceiptLine;
  canEdit: boolean;
  onChanged: () => void;
  t: ReturnType<typeof useTranslation>['t'];
}) {
  const [confirmRemoveOpen, setConfirmRemoveOpen] = useState(false);
  const removeMutation = useMutation({
    mutationFn: () =>
      apiClient.rpc('fn_receipt_remove_line', { p_receipt_line_id: line.receipt_line_id }),
    onSuccess: onChanged,
  });

  return (
    <div className="px-4 py-3 border-b border-line flex items-center gap-3">
      {/* One grid so each figure shares a row (and baseline) with its left-hand line,
          the same build as the PO page's line row. */}
      <div className="flex-1 min-w-0 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 items-baseline">
        <div className="text-sm font-medium truncate">
          {line.product_display_name ?? [line.brand_name, line.family_name, line.variant_name].filter(Boolean).join(' ')}
        </div>
        <div className="text-sm font-medium tabular-nums text-right">{fmtNum(line.qty_received)} pcs</div>
        <div className="text-xs text-subtle font-mono truncate mt-1">{line.sku_code ?? ''}</div>
        <div className="text-xs text-subtle tabular-nums text-right mt-1">@ {fmtCurrency(line.unit_cost)}</div>
        <div className="flex items-baseline gap-2 min-w-0 mt-1.5">
          <ConditionBadge code={line.item_condition} />
          {line.is_unmatched && (
            <Badge size="xs" color="warning">{t('receiving.unmatched')}</Badge>
          )}
          {line.stock_lot_id && line.lot_code && (
            <EntityCodeLink to={`/admin/inventory/lots/${line.stock_lot_id}`} code={line.lot_code} className="text-xs" stopPropagation />
          )}
          {line.stock_lot_id && !line.lot_code && (
            <Link
              to={`/admin/inventory/lots/${line.stock_lot_id}`}
              className="text-xs text-primary-fg no-underline hover:underline"
              onClick={(e) => e.stopPropagation()}
            >
              <IconText endIcon={<ExternalLink />}>{t('receiving.viewLot', { id: line.stock_lot_id })}</IconText>
            </Link>
          )}
        </div>
        <div className="text-xs font-medium tabular-nums text-right mt-1.5">{fmtCurrency(line.line_total)}</div>
      </div>
      {canEdit && (
        <Button
          size="sm"
          variant="ghost"
          startIcon={<Trash2 size={14} />}
          onClick={() => setConfirmRemoveOpen(true)}
          disabled={removeMutation.isPending}
        />
      )}
      <ConfirmDialog
        open={confirmRemoveOpen}
        onClose={() => setConfirmRemoveOpen(false)}
        onConfirm={() => { setConfirmRemoveOpen(false); removeMutation.mutate(); }}
        message={t('receiving.confirmRemoveLine')}
        confirmLabel={t('common.delete')}
        pending={removeMutation.isPending}
      />
    </div>
  );
}

// ============================================================================
// Confirm Receipt Modal
// ============================================================================

interface ConfirmReceiptResult {
  receipt_id: number;
  status: 'CONFIRMED';
  lots_created: number;
  lot_ids?: number[];
  lots?: Array<{
    lot_id: number;
    model_id: number;
    variant_id: number;
    qty: number;
    unit_cost: number;
    line_total: number;
    owner_type: string;
    owner_id: number;
    branch_id: number;
    item_condition?: string | null;
  }>;
  total_qty: number;
  total_amount: number;
  po_progress?: {
    po_total_qty: number;
    po_received_qty: number;
    po_total_amount: number;
    po_received_amount: number;
    percent_received: number | null;
  };
}

// fn_inv_receipt_over_check projection — advisory over-receipt warning.
interface OverCheckResult {
  po_line_id: number;
  qty_ordered: number;
  projected_total: number;
  will_exceed: boolean;
  over_by: number;
  // remaining_before = qty still open on the line before this incoming qty
  // (ordered − confirmed − other draft lines). Drives the inline "remaining" hint.
  remaining_before: number;
}

function ConfirmReceiptModal({
  open,
  onClose,
  detail,
  t,
  onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  detail: ReceiptDetail;
  t: ReturnType<typeof useTranslation>['t'];
  /** Called when user dismisses the done view — parent should refresh detail/list. */
  onSuccess: () => void;
}) {
  const [view, setView] = useState<'form' | 'done'>('form');
  const [error, setError] = useState('');
  const [result, setResult] = useState<ConfirmReceiptResult | null>(null);
  const [ackOverReceipt, setAckOverReceipt] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    if (open) {
      setView('form');
      setError('');
      setResult(null);
      setAckOverReceipt(false);
    }
  }, [open]);

  // Advisory over-receipt check (per line). Over-receipt is allowed by design —
  // this only warns so the user confirms intentionally. Runs when the modal opens.
  const { data: overChecks, isFetching: overChecking } = useQuery({
    queryKey: ['receipt-over-check', detail.receipt_id, (detail.lines ?? []).map(l => `${l.receipt_line_id}:${l.qty_received}`).join(',')],
    enabled: open && (detail.lines ?? []).length > 0,
    queryFn: async () => {
      const checks = await Promise.all((detail.lines ?? []).map(l =>
        apiClient.rpc<OverCheckResult>('fn_inv_receipt_over_check', {
          p_po_line_id: l.po_line_id,
          p_incoming_qty: l.qty_received,
          p_receipt_id: detail.receipt_id,
          p_exclude_receipt_line_id: l.receipt_line_id,
        }).then(data => ({ line: l, check: data })).catch(() => null)
      ));
      return checks.filter((c): c is { line: ReceiptLine; check: OverCheckResult } => c != null);
    },
  });

  const overLines = (overChecks ?? []).filter(c => c.check.will_exceed);
  const hasOver = overLines.length > 0;

  const lineByVariant = useMemo(
    () => new Map((detail.lines ?? []).map(l => [l.variant_id, l])),
    [detail.lines],
  );

  const mutation = useMutation({
    mutationFn: () =>
      apiClient.rpc<ConfirmReceiptResult>('fn_receipt_confirm', { p_receipt_id: detail.receipt_id }),
    onSuccess: (data) => {
      setResult(data);
      setView('done');
      // Caller's onSuccess handles invalidation when the user dismisses (modal close calls onSuccess)
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        const translated = translateApiError(err, t);
        setError(translated || err.message);
      } else {
        setError(String(err));
      }
    },
  });

  const lines = detail.lines ?? [];
  const totals = useReceiptTotals(detail.receipt_id);
  const totalQty = totals?.total_qty ?? null;
  const totalAmount = totals?.total_amount ?? null;

  // When user dismisses the done view, fire onSuccess so parent invalidates queries
  const handleDoneClose = () => {
    onSuccess();
  };

  return (
    <Modal open={open} onClose={view === 'done' ? handleDoneClose : onClose} maxWidth="28rem" width="100%">
      <div className="flex flex-col overflow-hidden">
        <div className="modal-header">
          <h2 className="modal-title">
            {view === 'done'
              ? t('receiving.confirmDoneTitle', { defaultValue: 'Receipt confirmed' })
              : t('receiving.confirmReceipt')}
          </h2>
          <button type="button" className="modal-close-btn" onClick={view === 'done' ? handleDoneClose : onClose} aria-label="Close">&times;</button>
        </div>
        {view === 'done' && result && (
          <ActionDoneView
            headline={t('receiving.confirmDoneHeadline', { defaultValue: 'Stock added' })}
            contractCode={codeDisplay(detail.code_display, detail.receipt_no)}
            tone="success"
            stateTransition={{ from: 'DRAFT', to: result.status, toColor: 'success' }}
            detailRows={[
              { label: t('receiving.lotsCreated', { defaultValue: 'Lots created' }), value: String(result.lots_created), emphasis: true },
              { label: t('receiving.totalQty', { defaultValue: 'Total qty' }), value: fmtNum(result.total_qty) },
              { label: t('receiving.totalAmount', { defaultValue: 'Total amount' }), value: fmtCurrency(result.total_amount) },
            ]}
            extras={
              <div className="flex flex-col gap-3">
                {result.lots && result.lots.length > 0 && (
                  <div>
                    <div className="text-xs font-semibold uppercase tracking-wider text-subtle mb-2">
                      {t('receiving.newLots', { defaultValue: 'New lots' })}
                    </div>
                    <div className="flex flex-col rounded-md border border-line overflow-hidden">
                      {result.lots.map((lot) => {
                        const line = lineByVariant.get(lot.variant_id);
                        return (
                          <button
                            key={lot.lot_id}
                            type="button"
                            className="text-left px-3 py-2 border-b border-line last:border-b-0 hover:bg-surface-hover cursor-pointer flex items-center gap-3 bg-transparent"
                            onClick={() => {
                              handleDoneClose();
                              navigate(`/admin/inventory/lots/${lot.lot_id}`);
                            }}
                          >
                            <div className="flex-1 min-w-0">
                              <div className="min-w-0 flex items-center gap-1.5">
                                <span className="text-sm font-medium truncate">
                                  {line
                                    ? [line.brand_name, line.family_name, line.model_name].filter(Boolean).join(' ')
                                    : `Lot #${lot.lot_id}`}
                                </span>
                                <span className="shrink-0"><ConditionBadge code={lot.item_condition} /></span>
                              </div>
                              {line && (
                                <div className="text-xs text-subtle truncate">
                                  {line.variant_name} · {line.sku_code}
                                </div>
                              )}
                            </div>
                            <div className="text-right shrink-0">
                              <div className="text-sm tabular-nums">{fmtNum(lot.qty)}</div>
                              <div className="text-xs text-subtle tabular-nums">{fmtCurrency(lot.line_total)}</div>
                            </div>
                            <ExternalLink size={14} className="shrink-0 text-subtle" />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
                {result.po_progress && (
                  <div className="px-3 py-2.5 rounded-md bg-info-soft border border-info-border">
                    <div className="text-xs text-subtle mb-1">
                      {t('receiving.poProgressLabel', { defaultValue: 'PO progress' })}: {codeDisplay(detail.po_code_display, detail.po_no)}
                    </div>
                    <div className="text-sm tabular-nums">
                      {fmtNum(result.po_progress.po_received_qty)} / {fmtNum(result.po_progress.po_total_qty)} pcs
                      {result.po_progress.percent_received != null && (
                        <span className="text-xs text-subtle ml-2">({result.po_progress.percent_received}%)</span>
                      )}
                    </div>
                    <div className="text-xs text-subtle tabular-nums mt-0.5">
                      {fmtCurrency(result.po_progress.po_received_amount)} / {fmtCurrency(result.po_progress.po_total_amount)}
                    </div>
                  </div>
                )}
              </div>
            }
            secondaryAction={
              result.lots && result.lots.length > 0
                ? {
                    label: t('receiving.viewAllLots', { defaultValue: 'View all lots from this PO' }),
                    onClick: () => {
                      handleDoneClose();
                      navigate(`/admin/inventory/lots?po_id=${detail.po_id}`);
                    },
                  }
                : undefined
            }
            onClose={handleDoneClose}
          />
        )}
        {view === 'form' && <>
        <div className="modal-content">
          {error && (
            <div className="alert alert-danger mb-4 animate-pop-in">
              <XCircle size={16} />
              <span>{error}</span>
            </div>
          )}
          <div className="mb-4 px-3 py-2.5 rounded-md bg-surface border border-line">
            <div className="entity-code text-sm">{codeDisplay(detail.code_display, detail.receipt_no)}</div>
            <div className="text-xs text-subtle">{t('receiving.poRef')}: {codeDisplay(detail.po_code_display, detail.po_no)}</div>
            <div className="text-xs text-subtle">{detail.branch_name} · {detail.supplier_name}</div>
            <div className="text-xs text-subtle mt-1">
              {lines.length} {t('receiving.lines')} · {fmtNum(totalQty)} pcs · {fmtCurrency(totalAmount)}
            </div>
          </div>
          <p className="text-sm text-subtle">{t('receiving.confirmReceiptMessage')}</p>

          {/* Over-receipt advisory — receiving more than the PO ordered is allowed,
              but ask for an explicit acknowledgement so it isn't a misclick. */}
          {hasOver && (
            <div className="alert alert-warning mt-4 flex-col items-start gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle size={16} />
                <span className="font-medium">{t('receiving.overReceiptTitle', { defaultValue: 'Receiving more than the PO ordered' })}</span>
              </div>
              <ul className="text-xs flex flex-col gap-1 w-full">
                {overLines.map(({ line, check }) => (
                  <li key={line.receipt_line_id} className="flex items-center justify-between gap-2">
                    <span className="truncate">{line.product_display_name || `${line.brand_name} ${line.model_name} ${line.variant_name}`}</span>
                    <span className="tabular-nums shrink-0">
                      {t('receiving.overReceiptLine', {
                        defaultValue: '{{projected}} / {{ordered}} (+{{over}})',
                        projected: fmtNum(check.projected_total),
                        ordered: fmtNum(check.qty_ordered),
                        over: fmtNum(check.over_by),
                      })}
                    </span>
                  </li>
                ))}
              </ul>
              <LabeledCheckbox
                label={t('receiving.overReceiptAck', { defaultValue: 'I confirm receiving over the ordered quantity' })}
                checked={ackOverReceipt}
                onChange={(e) => setAckOverReceipt(e.target.checked)}
              />
            </div>
          )}
        </div>
        <div className="modal-footer">
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button
            color="primary"
            onClick={() => mutation.mutate()}
            disabled={mutation.isPending || overChecking || (hasOver && !ackOverReceipt)}
          >
            {mutation.isPending ? t('common.loading') : t('receiving.confirmReceipt')}
          </Button>
        </div>
        </>}
      </div>
    </Modal>
  );
}

// ============================================================================
// Cancel Receipt Modal
// ============================================================================

function CancelReceiptModal({
  open,
  onClose,
  detail,
  t,
  onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  detail: ReceiptDetail;
  t: ReturnType<typeof useTranslation>['t'];
  onSuccess: () => void;
}) {
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) setError('');
  }, [open]);

  const mutation = useMutation({
    mutationFn: () =>
      apiClient.rpc('fn_receipt_cancel', { p_receipt_id: detail.receipt_id }),
    onSuccess,
    onError: (err) => {
      if (err instanceof ApiError) {
        const translated = translateApiError(err, t);
        setError(translated || err.message);
      } else {
        setError(String(err));
      }
    },
  });

  return (
    <Modal open={open} onClose={onClose} maxWidth="28rem" width="100%">
      <div className="flex flex-col overflow-hidden">
        <div className="modal-header">
          <h2 className="modal-title">{t('receiving.cancelReceipt')}</h2>
          <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Close">&times;</button>
        </div>
        <div className="modal-content">
          {error && (
            <div className="alert alert-danger mb-4 animate-pop-in">
              <XCircle size={16} />
              <span>{error}</span>
            </div>
          )}
          <div className="mb-4 px-3 py-2.5 rounded-md bg-surface border border-line">
            <div className="entity-code text-sm">{codeDisplay(detail.code_display, detail.receipt_no)}</div>
            <div className="text-xs text-subtle">{t('receiving.poRef')}: {codeDisplay(detail.po_code_display, detail.po_no)}</div>
            <div className="text-xs text-subtle">{detail.branch_name}</div>
          </div>
          <p className="text-sm text-subtle">{t('receiving.cancelReceiptMessage')}</p>
        </div>
        <div className="modal-footer">
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button
            color="danger"
            onClick={() => mutation.mutate()}
            disabled={mutation.isPending}
          >
            {mutation.isPending ? t('common.loading') : t('receiving.cancelReceipt')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

// ============================================================================
// Create Receipt modal — pick an APPROVED PO + branch, then fn_receipt_create
// ============================================================================

interface PoOption {
  po_id: number;
  po_no: string;
  code_display: string | null;
  company_id: number;
  company_name: string | null;
  supplier_name: string | null;
  c_total_qty: number;
  c_received_qty: number;
  status: string;
  ownership: string;
  created_at: string;
}

interface BranchOption {
  id: number;
  name: string;
  company_id: number;
  branch_type: string;
}

function CreateReceiptModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  /** Called when user clicks "Open receipt" in done view. Done (primary) just calls onClose. */
  onCreated: (receiptId: number) => void;
}) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [view, setView] = useState<'form' | 'done'>('form');
  const [poId, setPoId] = useState<number | null>(null);
  const [branchId, setBranchId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ receipt_id: number; code_display: string; status: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    setView('form');
    setPoId(null);
    setBranchId(null);
    setError('');
    setResult(null);
  }, [open]);

  const { data: pos } = useQuery({
    queryKey: ['pos-approved-receivable'],
    queryFn: () =>
      apiClient.get<PoOption[]>(
        '/v_po_detail?po_type=eq.PURCHASE&status=eq.APPROVED&order=created_at.desc'
        + '&select=po_id,po_no,code_display,company_id,company_name,supplier_name,c_total_qty,c_received_qty,status,ownership,created_at',
      ),
    enabled: open,
    staleTime: 60 * 1000,
  });

  const { data: branches } = useQuery({
    queryKey: ['branches', 'all'],
    queryFn: () => apiClient.get<BranchOption[]>('/v_branches?is_active=is.true&order=name'),
    enabled: open,
    staleTime: 5 * 60 * 1000,
  });

  const selectedPo = useMemo(() => pos?.find(p => p.po_id === poId) ?? null, [pos, poId]);

  const isBranchUser = ['BRANCH_STAFF', 'BRANCH_MANAGER'].includes(user?.role_code ?? '');

  const eligibleBranches = useMemo(() => {
    if (!branches || !selectedPo) return [];
    return branches.filter(b =>
      b.company_id === selectedPo.company_id
      && !['EXTERNAL', 'DEAL_PARTNER'].includes(b.branch_type)
      // Branch-level users can only receive at their own branch.
      && (!isBranchUser || b.id === user?.branch_id),
    );
  }, [branches, selectedPo, isBranchUser, user?.branch_id]);

  // Pre-pick user's branch when eligible
  useEffect(() => {
    if (!selectedPo) { setBranchId(null); return; }
    const userBranchEligible = user?.branch_id && eligibleBranches.find(b => b.id === user.branch_id);
    setBranchId(userBranchEligible ? user.branch_id! : eligibleBranches[0]?.id ?? null);
  }, [selectedPo, eligibleBranches, user?.branch_id]);

  const poOptions = useMemo(
    () => (pos ?? []).map(p => ({
      value: String(p.po_id),
      label: `${codeDisplay(p.code_display, p.po_no)}${p.supplier_name ? ' · ' + p.supplier_name : ''}`,
    })),
    [pos],
  );

  const poById = useMemo(
    () => new Map((pos ?? []).map(p => [p.po_id, p])),
    [pos],
  );

  const branchOptions = useMemo(
    () => eligibleBranches.map(b => ({ value: String(b.id), label: b.name })),
    [eligibleBranches],
  );

  const mutation = useMutation({
    mutationFn: () =>
      apiClient.rpc<{ receipt_id: number; code_display: string; status: string }>('fn_receipt_create', {
        p_po_id: poId,
        p_branch_id: branchId,
      }),
    onSuccess: (data) => {
      setResult(data);
      setView('done');
      queryClient.invalidateQueries({ queryKey: ['receipts'] });
      queryClient.invalidateQueries({ queryKey: ['receipt-detail'] });
      queryClient.invalidateQueries({ queryKey: ['purchase-orders'] });
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        const translated =
          translateApiError(err, t);
        setError(translated || err.message);
      } else {
        setError(String(err));
      }
    },
  });

  const canSubmit = !!poId && !!branchId && !mutation.isPending;

  const branchName = useMemo(() => branches?.find(b => b.id === branchId)?.name ?? '', [branches, branchId]);
  const poNo = useMemo(() => codeDisplay(selectedPo?.code_display, selectedPo?.po_no), [selectedPo]);

  return (
    <Modal open={open} onClose={onClose} maxWidth="32rem" width="100%">
      <div className="flex flex-col overflow-hidden">
        <div className="modal-header">
          <h2 className="modal-title">
            {view === 'done'
              ? t('receiving.createDoneTitle', { defaultValue: 'Receipt created' })
              : t('receiving.createNew')}
          </h2>
          <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Close">&times;</button>
        </div>
        {view === 'done' && result && (
          <ActionDoneView
            headline={t('receiving.createDoneHeadline', { defaultValue: 'Receipt created' })}
            contractCode={result.code_display}
            tone="success"
            detailRows={[
              { label: t('receiving.poRef', { defaultValue: 'PO' }), value: poNo },
              { label: t('receiving.receiveBranch', { defaultValue: 'Receive at branch' }), value: branchName },
              { label: t('po.status', { defaultValue: 'Status' }), value: result.status },
            ]}
            secondaryAction={{
              label: t('receiving.openReceipt', { defaultValue: 'Open receipt' }),
              onClick: () => { onCreated(result.receipt_id); },
            }}
            onClose={onClose}
          />
        )}
        {view === 'form' && <>
        <div className="modal-content">
          {error && (
            <div className="alert alert-danger mb-4 animate-pop-in">
              <XCircle size={16} />
              <span>{error}</span>
            </div>
          )}
          <div className="form-grid">
            <div className="flex flex-col">
              <label className="form-label">{t('receiving.poRef')}</label>
              <Select
                options={poOptions}
                value={poId !== null ? String(poId) : null}
                onChange={(v) => setPoId(v ? Number(v) : null)}
                placeholder={t('receiving.selectPo')}
                searchable
                renderOption={(opt) => {
                  const p = poById.get(Number(opt.value));
                  if (!p) return opt.label;
                  const receivedPct = p.c_total_qty > 0
                    ? Math.round((p.c_received_qty / p.c_total_qty) * 100)
                    : 0;
                  const isPartial = p.c_received_qty > 0 && p.c_received_qty < p.c_total_qty;
                  return (
                    <div className="flex flex-col gap-1 w-full min-w-0 py-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="entity-code text-sm">{codeDisplay(p.code_display, p.po_no)}</span>
                        <Badge
                          size="xs"
                          variant="outline"
                          color={p.ownership === 'HOLDING' ? 'info' : p.ownership === 'COMPANY' ? 'secondary' : 'default'}
                        >
                          {p.ownership}
                        </Badge>
                        {isPartial && (
                          <Badge size="xs" color="warning">
                            {t('receiving.partial', { defaultValue: 'Partial' })} {receivedPct}%
                          </Badge>
                        )}
                        <span className="text-fg text-xs tabular-nums ml-auto">
                          {fmtNum(p.c_received_qty)}/{fmtNum(p.c_total_qty)}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-xs text-subtle min-w-0">
                        <span className="truncate">
                          {[p.company_name, p.supplier_name].filter(Boolean).join(' · ')}
                        </span>
                        <span className="shrink-0 ml-auto">
                          <DateTime value={p.created_at} />
                        </span>
                      </div>
                    </div>
                  );
                }}
              />
              {selectedPo && (
                <div className="text-xs text-subtle mt-1">
                  {t('receiving.poProgress', {
                    received: fmtNum(selectedPo.c_received_qty),
                    total: fmtNum(selectedPo.c_total_qty),
                  })}
                </div>
              )}
            </div>
            <div className="flex flex-col">
              <label className="form-label">{t('receiving.receiveBranch')}</label>
              <Select
                options={branchOptions}
                value={branchId !== null ? String(branchId) : null}
                onChange={(v) => setBranchId(v ? Number(v) : null)}
                placeholder={t('receiving.selectBranch')}
                disabled={!selectedPo}
                searchable
              />
              {selectedPo && eligibleBranches.length === 0 && (
                <div className="text-xs text-danger mt-1">{t('receiving.noEligibleBranch')}</div>
              )}
            </div>
          </div>
        </div>
        <div className="modal-footer">
          <Button variant="outline" onClick={onClose} disabled={mutation.isPending}>
            {t('common.cancel')}
          </Button>
          <Button color="primary" onClick={() => mutation.mutate()} disabled={!canSubmit}>
            {mutation.isPending ? t('common.saving') : t('receiving.createNew')}
          </Button>
        </div>
        </>}
      </div>
    </Modal>
  );
}

// ============================================================================
// Add Receipt Line modal — Matched (pick PO line) or Unmatched (variant search)
// ============================================================================

interface PoLineOption {
  po_line_id: number;
  model_id: number;
  model_name: string;
  variant_id: number;
  variant_name: string;
  sku_code: string;
  brand_name: string;
  family_name: string;
  qty: number;
  unit_cost: number;
  item_condition: string | null;
}

interface VariantSearchRow {
  variant_id: number;
  model_id: number;
  brand_name: string;
  family_name: string;
  model_name: string;
  sku_code: string;
  variant_name: string;
}

function AddReceiptLineModal({
  open,
  onClose,
  detail,
  onAdded,
}: {
  open: boolean;
  onClose: () => void;
  detail: ReceiptDetail;
  onAdded: () => void;
}) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<'matched' | 'unmatched'>('matched');
  const [poLineId, setPoLineId] = useState<number | null>(null);
  const [variant, setVariant] = useState<VariantSearchRow | null>(null);
  const [qty, setQty] = useState<number | ''>(1);
  const [unitCost, setUnitCost] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setMode('matched');
    setPoLineId(null);
    setVariant(null);
    setQty(1);
    setUnitCost('');
    setError('');
  }, [open]);

  // Fetch PO lines for matched mode
  const { data: poLines } = useQuery({
    queryKey: ['po-lines-for-receipt', detail.po_id],
    queryFn: () =>
      apiClient.get<PoLineOption[]>(
        `/v_po_lines?po_id=eq.${detail.po_id}&order=po_line_id`
        + '&select=po_line_id,model_id,model_name,variant_id,variant_name,sku_code,brand_name,family_name,qty,unit_cost,item_condition',
      ),
    enabled: open,
    staleTime: 30 * 1000,
  });

  const selectedPoLine = useMemo(
    () => poLines?.find(l => l.po_line_id === poLineId) ?? null,
    [poLines, poLineId],
  );

  // Inherit unit cost from picked PO line in matched mode
  useEffect(() => {
    if (mode === 'matched' && selectedPoLine && !unitCost) {
      setUnitCost(String(selectedPoLine.unit_cost));
    }
  }, [mode, selectedPoLine, unitCost]);

  const qtyNum = typeof qty === 'number' ? qty : 0;

  // Advisory over-receipt check at add-line time (matched mode only). Same RPC the
  // confirm step uses — accounts for already-confirmed + other draft lines on this
  // receipt. p_exclude_receipt_line_id is null: this is a brand-new line, so its qty
  // is purely additive. Over-receipt is allowed by design; we only warn here.
  const { data: overCheck } = useQuery({
    queryKey: ['add-line-over-check', detail.receipt_id, poLineId, qtyNum],
    enabled: open && mode === 'matched' && !!poLineId && qtyNum > 0,
    queryFn: () =>
      apiClient.rpc<OverCheckResult>('fn_inv_receipt_over_check', {
        p_po_line_id: poLineId,
        p_incoming_qty: qtyNum,
        p_receipt_id: detail.receipt_id,
        p_exclude_receipt_line_id: null,
      }).catch(() => null),
    placeholderData: keepPreviousData,
  });
  const willOverReceive = mode === 'matched' && !!overCheck?.will_exceed;

  const mutation = useMutation({
    mutationFn: () => {
      const params: Record<string, unknown> = {
        p_receipt_id: detail.receipt_id,
        p_qty_received: typeof qty === 'number' ? qty : 0,
        p_unit_cost: unitCost ? Number(unitCost) : null,
      };
      if (mode === 'matched') {
        params.p_po_line_id = poLineId;
        params.p_model_id = null;
        params.p_variant_id = null;
      } else {
        params.p_po_line_id = null;
        params.p_model_id = variant?.model_id;
        params.p_variant_id = variant?.variant_id;
      }
      return apiClient.rpc('fn_receipt_add_line', params);
    },
    onSuccess: onAdded,
    onError: (err) => {
      if (err instanceof ApiError) {
        const translated =
          translateApiError(err, t);
        setError(translated || err.message);
      } else {
        setError(String(err));
      }
    },
  });

  const qtyValid = qtyNum > 0;
  const canSubmit =
    qtyValid
    && !mutation.isPending
    && (mode === 'matched' ? !!poLineId : !!variant && !!unitCost);

  return (
    <Modal open={open} onClose={onClose} maxWidth="32rem" width="100%">
      <div className="flex flex-col overflow-hidden">
        <div className="modal-header">
          <h2 className="modal-title">{codeDisplay(detail.code_display, detail.receipt_no)} · {t('receiving.addLine')}</h2>
          <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Close">&times;</button>
        </div>
        <div className="modal-content">
          {/* Mode toggle */}
          <div className="btn-group mb-4 w-full">
            <Button
              variant={mode === 'matched' ? 'solid' : 'outline'}
              color={mode === 'matched' ? 'primary' : 'default'}
              onClick={() => { setMode('matched'); setVariant(null); }}
              className="flex-1"
            >
              {t('receiving.matchedMode')}
            </Button>
            <Button
              variant={mode === 'unmatched' ? 'solid' : 'outline'}
              color={mode === 'unmatched' ? 'primary' : 'default'}
              onClick={() => { setMode('unmatched'); setPoLineId(null); }}
              className="flex-1"
            >
              {t('receiving.unmatchedMode')}
            </Button>
          </div>

          <div className="form-grid">
            {mode === 'matched' ? (
              <div className="flex flex-col">
                <label className="form-label">{t('receiving.poLine')}</label>
                <div className="border border-line rounded-md divide-y divide-line overflow-hidden">
                  {(poLines ?? []).length === 0 && (
                    <div className="p-3 text-xs text-subtler text-center">{t('common.noData')}</div>
                  )}
                  {(poLines ?? []).map((line) => {
                    const isActive = line.po_line_id === poLineId;
                    return (
                      <button
                        key={line.po_line_id}
                        type="button"
                        className={`block w-full text-left px-3 py-2 cursor-pointer flex items-center gap-3 ${isActive ? 'bg-item-active-bg text-item-active-fg' : 'hover:bg-surface-hover'}`}
                        onClick={() => {
                          setPoLineId(line.po_line_id);
                          setUnitCost('');
                        }}
                      >
                        <div className="flex-1 min-w-0">
                          <div className="min-w-0 flex items-center gap-1.5">
                            <span className="text-sm font-medium truncate">
                              {[line.brand_name, line.family_name, line.model_name].filter(Boolean).join(' ')}
                            </span>
                            {/* The same model can be on the PO twice, new and used: the condition tells them apart */}
                            <span className="shrink-0"><ConditionBadge code={line.item_condition} /></span>
                          </div>
                          <div className="text-xs text-subtle truncate">
                            {line.variant_name} · {line.sku_code}
                          </div>
                        </div>
                        <div className="shrink-0 w-10 text-right text-xs tabular-nums">
                          {fmtNum(line.qty)}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="flex flex-col">
                <label className="form-label">{t('receiving.product')}</label>
                {variant ? (
                  <div className="px-3 py-2.5 rounded-md bg-surface border border-line flex items-center gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium truncate">
                        {[variant.brand_name, variant.family_name, variant.model_name].filter(Boolean).join(' ')}
                      </div>
                      <div className="text-xs text-subtle truncate">
                        {variant.variant_name} · {variant.sku_code}
                      </div>
                    </div>
                    <Button size="sm" variant="ghost" onClick={() => setVariant(null)}>
                      {t('common.change')}
                    </Button>
                  </div>
                ) : (
                  <VariantPickerInline onPick={setVariant} t={t} />
                )}
              </div>
            )}

            <div className="flex gap-3">
              <div className="shrink-0 w-36 flex flex-col">
                <label className="form-label">{t('receiving.qty')}</label>
                <NumberSpinner
                  value={qty}
                  onChange={setQty}
                  min={1}
                />
              </div>
              <div className="flex-1 min-w-0 flex flex-col">
                <label className="form-label">
                  {t('receiving.unitCost')}
                  {mode === 'matched' && (
                    <span className="text-subtle font-normal ml-1">({t('receiving.optional')})</span>
                  )}
                </label>
                <CurrencyInput
                  value={unitCost}
                  onChange={(raw) => setUnitCost(raw)}
                  placeholder={mode === 'matched' ? t('receiving.inheritFromPo') : ''}
                  className="w-full"
                />
              </div>
            </div>

            {qtyValid && unitCost && (
              <div className="text-sm text-subtle">
                {t('receiving.lineTotal')}:{' '}
                <span className="font-semibold text-fg tabular-nums">
                  {fmtCurrency(qtyNum * Number(unitCost))}
                </span>
              </div>
            )}

            {/* Over-receipt advisory at add-line time — over-receipt is allowed by
                design (supplier extras / substitution), so this warns but does not
                block. The confirm step still gates on an explicit acknowledgement. */}
            {willOverReceive && overCheck && (
              <div className="alert alert-warning flex-col items-start gap-1.5">
                <div className="flex items-center gap-2">
                  <AlertTriangle size={16} />
                  <span className="font-medium">{t('receiving.overReceiptTitle')}</span>
                </div>
                <p className="text-xs">
                  {t('receiving.overReceiptAddLine', {
                    defaultValue: 'Ordered {{ordered}}, {{remaining}} still open. This line brings the total to {{projected}} (+{{over}} over).',
                    ordered: fmtNum(overCheck.qty_ordered),
                    remaining: fmtNum(overCheck.remaining_before),
                    projected: fmtNum(overCheck.projected_total),
                    over: fmtNum(overCheck.over_by),
                  })}
                </p>
              </div>
            )}
          </div>
        </div>
        <ModalErrorBand message={error} onDismiss={() => setError('')} />
        <div className="modal-footer">
          <Button variant="outline" onClick={onClose} disabled={mutation.isPending}>
            {t('common.cancel')}
          </Button>
          <Button color="primary" onClick={() => mutation.mutate()} disabled={!canSubmit}>
            {mutation.isPending ? t('common.saving') : t('receiving.addLine')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

// ============================================================================
// Inline variant search (for unmatched receipt lines)
// ============================================================================

function VariantPickerInline({
  onPick,
  t,
}: {
  onPick: (row: VariantSearchRow) => void;
  t: ReturnType<typeof useTranslation>['t'];
}) {
  const [keyword, setKeyword] = useState('');
  const [debounced, setDebounced] = useState('');
  const { open: openScanner, scannerEl } = useBarcodeScanner({ onScan: setKeyword });

  // Debounce + 2-char floor live in SearchInput; below the floor it reports
  // '' and an empty box browses. Floor is 2 so "16"/"17" reach
  // fn_product_variant_search via its ILIKE word_match tier.
  const { data: results, isFetching } = useQuery({
    queryKey: ['variant-search-receipt', debounced],
    queryFn: () =>
      apiClient.rpc<{ rows: VariantSearchRow[]; total: number; has_more: boolean }>(
        'fn_product_variant_search',
        { p_q: debounced, p_limit: 20 },
      ),
    placeholderData: keepPreviousData,
    staleTime: 30 * 1000,
  });

  return (
    <div>
      {scannerEl}
      <div className="input-group">
        <Button
          variant="outline"
          startIcon={<ScanBarcode size={16} />}
          onClick={openScanner}
          aria-label={t('barcodeScanner.title', { defaultValue: 'Scan barcode' })}
        />
        <div className="input-group-divider" />
        <SearchInput
          value={keyword}
          onChange={setKeyword}
          onDebouncedChange={setDebounced}
          placeholder={t('receiving.searchProduct')}
          // The scan button carries the affordance; a magnifier too would
          // double up inside the same input-group.
          startIcon={null}
          size="md"
          className="w-full"
          autoFocus
        />
      </div>
      <div className="mt-2 max-h-56 overflow-auto better-scroll border border-line rounded-md">
        {isFetching && (results?.rows ?? []).length === 0 && (
          <div className="p-3 text-xs text-subtle text-center">{t('common.loading')}</div>
        )}
        {!isFetching && (results?.rows ?? []).length === 0 && (
          <div className="p-3 text-xs text-subtler text-center">{t('common.noData')}</div>
        )}
        {(results?.rows ?? []).map((row) => (
          <button
            key={row.variant_id}
            type="button"
            className="block w-full min-w-0 text-left px-3 py-2 border-b border-line hover:bg-surface-hover cursor-pointer"
            onClick={() => onPick(row)}
          >
            <div className="min-w-0 text-sm font-medium truncate">
              {[row.brand_name, row.family_name, row.model_name].filter(Boolean).join(' ')}
            </div>
            <div className="min-w-0 text-xs text-subtle truncate">
              {row.variant_name}
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
