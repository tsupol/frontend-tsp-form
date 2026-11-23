import { useState, useEffect, useMemo } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient, useMutation, keepPreviousData } from '@tanstack/react-query';
import {
  PageNav, PageNavPanel, MobileHeader, Badge, Select, Button, Modal, TextArea, Input,
  DataTable, useSnackbarContext, FormErrorMessage, MaskedInput,
} from 'tsp-form';
import {
  ArrowLeft, ArrowRightFromLine, ClipboardList, CheckCircle, XCircle, Plus, Trash2, Search, ScanBarcode, PackagePlus, ExternalLink, ChevronsRight, Pencil,
} from 'lucide-react';
import { useFormSnapshot } from '../../hooks/useFormSnapshot';
import { apiClient, ApiError } from '../../lib/api';
import { DateTime } from '../../components/DateTime';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { CopyButton } from '../../components/CopyButton';
import { CurrencyInput } from '../../components/CurrencyInput';
import { fmtCurrency } from '../../lib/format';
import { useAuth } from '../../contexts/AuthContext';
import { fmtNum, codeDisplay } from './inventoryUtils';
import { ActionDoneView } from '../contracts/ActionDoneView';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { useBarcodeScanner } from '../../components/BarcodeScanner';
import { lookupBarcode } from '../../lib/barcodeLookup';
import { OwnerBadge } from '../../components/OwnerBadge';
import type { OwnerType } from '../../lib/ownerTypes';
import { translateApiError } from '../../lib/apiErrors';
import { SearchInput } from '../../components/SearchInput';
import { ConditionBadge } from '../../components/ConditionBadge';
import { useConditionGrades } from '../../hooks/useConditionGrades';

// ============================================================================
// Types — verified against live API 2026-05-02
// v_purchase_orders: po_id, po_no, holding_id, company_id, branch_id (NULL for PURCHASE),
//   po_type, status, ownership, supplier_name, supplier_ref, total_lines, completed_intakes,
//   submitted_at, approved_at, approved_by, rejected_at, cancelled_at, notes, created_at, updated_at
// v_po_detail: above + company_name, code_display, c_total_lines, c_total_qty, c_total_amount,
//   c_received_qty, c_received_amount, outstanding_qty, outstanding_amount, received_percent,
//   created_by, lines: [{ line_id, model_id, model_name, model_code, sku_code, variant_id,
//   variant_name, brand_name, family_name, qty, unit_cost, line_total }]
// ============================================================================

interface PoListRow {
  po_id: number;
  po_no: string;
  code_display: string | null;
  holding_id: number;
  company_id: number;
  branch_id: number | null;
  po_type: string;
  status: string;
  ownership: string;
  owner_type: OwnerType | null;
  owner_id: number | null;
  owner_name: string | null;
  supplier_name: string | null;
  supplier_ref: string | null;
  total_lines: number;
  submitted_at: string | null;
  approved_at: string | null;
  cancelled_at: string | null;
  notes: string | null;
  created_at: string;
}

interface PoDetailLine {
  line_id: number;
  model_id: number;
  model_name: string;
  model_code: string;
  sku_code: string;
  variant_id: number;
  variant_name: string;
  brand_name: string;
  family_name: string;
  qty: number;
  unit_cost: number;
  line_total: number;
}

/**
 * Which of these models can go on a contract (`is_contractable`). Only those
 * may be ordered in a condition other than NEW (mig 1746); the picker is hidden
 * for the rest. Read by model id because the variant search has no such field.
 */
function useContractableModels(modelIds: number[], enabled = true) {
  const key = [...new Set(modelIds)].sort((a, b) => a - b).join(',');
  const { data } = useQuery({
    queryKey: ['model-contractable', key],
    queryFn: () => apiClient.get<{ model_id: number; is_contractable: boolean }[]>(
      `/v_product_model_list?model_id=in.(${key})&select=model_id,is_contractable`,
    ),
    enabled: enabled && !!key,
    staleTime: 10 * 60_000,
  });
  return useMemo(() => new Map((data ?? []).map(r => [r.model_id, r.is_contractable])), [data]);
}

interface PoDetail {
  po_id: number;
  po_no: string;
  code_display: string | null;
  holding_id: number;
  company_id: number;
  company_name: string;
  ownership: string;
  owner_type: OwnerType | null;
  owner_id: number | null;
  owner_name: string | null;
  po_type: string;
  status: string;
  supplier_name: string | null;
  supplier_ref: string | null;
  notes: string | null;
  c_total_lines: number;
  c_total_qty: number;
  c_total_amount: number;
  c_received_qty: number;
  c_received_amount: number;
  outstanding_qty: number;
  outstanding_amount: number;
  received_percent: number;
  submitted_at: string | null;
  approved_at: string | null;
  cancelled_at: string | null;
  created_by: number;
  created_by_name: string | null;
  created_by_branch_name: string | null;
  created_at: string;
  lines: PoDetailLine[] | null;
}

interface PoReceiptLink {
  id: number;
  receipt_no: string;
  code_display: string | null;
  status: string;
  branch_name: string;
  line_count: number;
  total_qty: number;
  created_at: string;
}

const RECEIPT_STATUS_COLOR: Record<string, 'success' | 'warning' | 'danger' | 'info' | 'default'> = {
  DRAFT: 'default',
  CONFIRMED: 'success',
  CANCELLED: 'danger',
};

interface RefRow {
  code: string;
  name_th: string;
  name_en: string;
  is_terminal?: boolean;
  sort_order: number;
  is_active: boolean;
}

interface VariantSearchRow {
  variant_id: number;
  model_id: number;
  brand_name: string;
  family_name: string;
  model_name: string;
  model_code: string;
  sku_code: string;
  variant_name: string;
  manufacturer_color: string | null;
}

interface Company {
  id: number;
  name: string;
}

const STATUS_COLOR: Record<string, 'success' | 'warning' | 'danger' | 'info' | 'default'> = {
  DRAFT: 'default',
  PENDING_APPROVAL: 'warning',
  APPROVED: 'success',
  COMPLETED: 'info',
  REJECTED: 'danger',
  CANCELLED: 'default',
};

// PO type buckets: PURCHASE = invoice (สั่งซื้อ/รับของ), BUYBACK = ซื้อคืน, DEAL_PARTNER = partner
const PO_TYPE_COLOR: Record<string, 'primary' | 'warning' | 'info' | 'default'> = {
  PURCHASE: 'primary',
  BUYBACK: 'warning',
  DEAL_PARTNER: 'info',
};

// Display overrides — backend's name_th / name_en are verbose, owner prefers these shorter labels.
const PO_TYPE_TH_OVERRIDE: Record<string, string> = {
  PURCHASE: 'สั่งซื้อ',
  BUYBACK: 'ซื้อมือสอง',
  DEAL_PARTNER: 'ซื้อเครื่องจากตู้',
};
const PO_TYPE_EN_OVERRIDE: Record<string, string> = {
  PURCHASE: 'Supplier',
  BUYBACK: 'Buyback',
  DEAL_PARTNER: 'Partner',
};

// ============================================================================
// Component
// ============================================================================

export function PurchaseOrdersPage() {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const { addSnackbar } = useSnackbarContext();
  const { user } = useAuth();
  const isThai = i18n.language === 'th';

  const canCreate = ['BRANCH_MANAGER', 'COMPANY_ADMIN', 'COMPANY_INVENTORY', 'HOLDING_ADMIN'].includes(user?.role_code ?? '');
  // Branch-scope users only ever see their own branch's POs (RLS), so the branch
  // filter is noise for them — expose it only to company/holding-scope roles.
  const canFilterBranch = ['COMPANY_ADMIN', 'COMPANY_INVENTORY', 'COMPANY_ACCOUNTANT', 'COMPANY_COLLECTOR', 'COMPANY_REPO', 'HOLDING_ADMIN'].includes(user?.role_code ?? '');

  // ── Filters ─────────────────────────────────────────────────────────
  const [filterStatus, setFilterStatus] = useState<string | null>(null);
  const [filterOwnership, setFilterOwnership] = useState<string | null>(null);
  const [filterPoType, setFilterPoType] = useState<string | null>(null);
  const [filterBranchId, setFilterBranchId] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  // Debounce + min-char floor both live in SearchInput below. Default floor (3)
  // rather than the identifier 2: this box also searches supplier_name, and two
  // characters of a supplier name matches most of the list.
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState(15);
  const navigate = useNavigate();
  const { poId: poIdParam } = useParams<{ poId?: string }>();
  const selectedPoId = poIdParam ? Number(poIdParam) : null;
  const setSelectedPoId = (id: number | null) => {
    if (id) navigate(`/admin/inventory/po/${id}`, { replace: true });
    else navigate('/admin/inventory/po', { replace: true });
  };
  const [createOpen, setCreateOpen] = useState(false);

  // ── Ref data ────────────────────────────────────────────────────────
  const { data: statusRefs } = useQuery({
    queryKey: ['ref', 'po_statuses'],
    queryFn: () => apiClient.get<RefRow[]>('/v_ref_po_statuses?order=sort_order&is_active=eq.true'),
    staleTime: 60 * 60 * 1000,
  });

  const { data: ownershipRefs } = useQuery({
    queryKey: ['ref', 'owner_types'],
    queryFn: () => apiClient.get<RefRow[]>('/v_ref_owner_types?order=sort_order&is_active=eq.true'),
    staleTime: 60 * 60 * 1000,
  });

  const { data: poTypeRefs } = useQuery({
    queryKey: ['ref', 'po_types'],
    queryFn: () => apiClient.get<RefRow[]>('/v_ref_po_types?order=sort_order&is_active=eq.true'),
    staleTime: 60 * 60 * 1000,
  });

  const statusOptions = useMemo(
    () => (statusRefs ?? []).map(r => ({ value: r.code, label: isThai ? r.name_th : r.name_en })),
    [statusRefs, isThai],
  );

  const ownershipOptions = useMemo(
    () => (ownershipRefs ?? []).map(r => ({ value: r.code, label: isThai ? r.name_th : r.name_en })),
    [ownershipRefs, isThai],
  );

  const poTypeOptions = useMemo(
    () => (poTypeRefs ?? []).map(r => ({
      value: r.code,
      label: isThai
        ? (PO_TYPE_TH_OVERRIDE[r.code] ?? r.name_th)
        : (PO_TYPE_EN_OVERRIDE[r.code] ?? r.name_en),
    })),
    [poTypeRefs, isThai],
  );

  const statusLabel = (code: string): string => {
    const r = statusRefs?.find(x => x.code === code);
    return r ? (isThai ? r.name_th : r.name_en) : code;
  };

  const poTypeLabel = (code: string): string => {
    const r = poTypeRefs?.find(x => x.code === code);
    if (!r) return code;
    return isThai
      ? (PO_TYPE_TH_OVERRIDE[code] ?? r.name_th)
      : (PO_TYPE_EN_OVERRIDE[code] ?? r.name_en);
  };

  const { data: allBranches } = useQuery({
    queryKey: ['branches', 'all'],
    queryFn: () => apiClient.get<{ id: number; name: string }[]>('/v_branches?order=name'),
    staleTime: 5 * 60 * 1000,
  });

  const branchNameMap = useMemo(() => {
    const m = new Map<number, string>();
    (allBranches ?? []).forEach(b => m.set(b.id, b.name));
    return m;
  }, [allBranches]);

  const branchOptions = useMemo(
    () => (allBranches ?? []).map(b => ({ value: String(b.id), label: b.name })),
    [allBranches],
  );

  // ── PO list (all 3 types: PURCHASE / BUYBACK / DEAL_PARTNER) ─────────
  const { data: listData, isFetching } = useQuery({
    queryKey: ['purchase-orders', filterStatus, filterOwnership, filterPoType, filterBranchId, search, pageIndex, pageSize],
    queryFn: () => {
      let url = '/v_purchase_orders?order=created_at.desc';
      if (filterStatus) url += `&status=eq.${filterStatus}`;
      if (filterOwnership) url += `&ownership=eq.${filterOwnership}`;
      if (filterPoType) url += `&po_type=eq.${filterPoType}`;
      // Company-level POs (branch_id = NULL, created centrally by C_A/C_I) drop out
      // when a branch is selected — they aren't that branch's.
      if (filterBranchId) url += `&branch_id=eq.${filterBranchId}`;
      if (search) {
        const term = encodeURIComponent(`*${search}*`);
        url += `&or=(po_no.ilike.${term},code_display.ilike.${term},supplier_name.ilike.${term})`;
      }
      return apiClient.getPaginated<PoListRow>(url, { page: pageIndex + 1, pageSize });
    },
    placeholderData: keepPreviousData,
  });

  const poList = listData?.data ?? [];
  const totalCount = listData?.totalCount ?? 0;

  // ── PO detail ───────────────────────────────────────────────────────
  const { data: poDetail, isFetching: detailFetching } = useQuery({
    queryKey: ['po-detail', selectedPoId],
    queryFn: () =>
      apiClient.get<PoDetail[]>(`/v_po_detail?po_id=eq.${selectedPoId}`).then(rows => rows[0] ?? null),
    enabled: !!selectedPoId,
    placeholderData: keepPreviousData,
  });

  useEffect(() => { setPageIndex(0); }, [filterStatus, filterOwnership, filterPoType, filterBranchId, search]);

  // Don't auto-clear the selection based on list membership: the user can deep-link
  // to /po/:id, and the list may be filtered / paginated so the row isn't visible.
  // The detail query drives the panel — if /v_po_detail returns nothing, the empty
  // state shows naturally.

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['purchase-orders'] });
    queryClient.invalidateQueries({ queryKey: ['po-detail'] });
  };

  return (
    <PageNav panels={['list', 'detail']} className="h-dvh">
      {({ isMobile, isRoot, goTo, goBack }) => (
        <>
          {isMobile && (
            <MobileHeader className="mobile-header-bordered">
              <div className="mobile-header-start">
                {isRoot ? (
                  <button
                    className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current"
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
                {isRoot ? t('nav.purchaseOrders') : codeDisplay(poDetail?.code_display, poDetail?.po_no)}
              </div>
              <div className="mobile-header-end w-nav" />
            </MobileHeader>
          )}

          {!isMobile && (
            <div className="flex-none px-4 py-2.5 border-b border-line flex items-center gap-4">
              <h1 className="heading-2 shrink-0">{t('nav.purchaseOrders')}</h1>
              {canCreate && (
                <Button
                  color="primary"
                  size="sm"
                  startIcon={<Plus size={16} />}
                  onClick={() => setCreateOpen(true)}
                  className="ml-auto"
                >
                  {t('po.createNew')}
                </Button>
              )}
            </div>
          )}

          {/* Filter bar — spans both panels on desktop, list view only on mobile */}
          {(isRoot || !isMobile) && (
            <div className="flex-none p-2 border-b border-line">
              <div className="flex items-center gap-2">
                <div className="flex-1 min-w-0">
                  <SearchInput
                    placeholder={t('common.search')}
                    value={searchInput}
                    onChange={setSearchInput}
                    onDebouncedChange={setSearch}
                    size="sm"
                    className="w-full"
                  />
                </div>
                <div className="flex-1 min-w-0">
                  <Select
                    options={poTypeOptions}
                    value={filterPoType}
                    onChange={(v) => setFilterPoType((v as string) || null)}
                    placeholder={t('po.allTypes')}
                    size="sm"
                    showChevron
                    clearable
                  />
                </div>
                <div className="flex-1 min-w-0 hidden sm:block">
                  <Select
                    options={statusOptions}
                    value={filterStatus}
                    onChange={(v) => setFilterStatus((v as string) || null)}
                    placeholder={t('po.allStatuses')}
                    size="sm"
                    showChevron
                    clearable
                  />
                </div>
                <div className="flex-1 min-w-0 hidden md:block">
                  <Select
                    options={ownershipOptions}
                    value={filterOwnership}
                    onChange={(v) => setFilterOwnership((v as string) || null)}
                    placeholder={t('po.allOwnership')}
                    size="sm"
                    showChevron
                    clearable
                  />
                </div>
                {canFilterBranch && (
                  <div className="flex-1 min-w-0 hidden lg:block">
                    <Select
                      options={branchOptions}
                      value={filterBranchId}
                      onChange={(v) => setFilterBranchId((v as string) || null)}
                      placeholder={t('po.allBranches')}
                      size="sm"
                      showChevron
                      clearable
                    />
                  </div>
                )}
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
          )}

          <div className={isMobile ? 'pagenav-panels' : 'flex flex-1 min-h-0'}>
            <PageNavPanel
              id="list"
              className={isMobile ? '' : 'w-1/2 xl:w-5/12 border-r border-line flex flex-col'}
            >
              <DataTable<PoListRow>
                data={poList}
                getRowProps={(row) => ({
                  'data-state': row.original.po_id === selectedPoId ? 'selected' : undefined,
                })}
                renderRow={(row) => {
                  const po = row.original;
                  return (
                    <button
                      key={po.po_id}
                      className="w-full text-left px-4 py-2.5 flex items-start gap-3 cursor-pointer transition-colors"
                      onClick={() => {
                        setSelectedPoId(po.po_id);
                        if (isMobile) goTo('detail');
                      }}
                    >
                      <div className="flex-1 min-w-0 flex flex-col gap-1.5">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-medium text-xs truncate">{codeDisplay(po.code_display, po.po_no)}</span>
                          <span className="text-[11px] text-subtle shrink-0 ml-auto">
                            <DateTime value={po.created_at} />
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                          <Badge size="xs" color={PO_TYPE_COLOR[po.po_type] ?? 'default'}>
                            {poTypeLabel(po.po_type)}
                          </Badge>
                          <Badge size="xs" color={STATUS_COLOR[po.status] ?? 'default'}>
                            {statusLabel(po.status)}
                          </Badge>
                          <OwnerBadge size="xs" ownerType={po.owner_type} ownerName={po.owner_name} />
                        </div>
                        <div className="text-[11px] text-subtle truncate">
                          {[
                            po.branch_id != null ? branchNameMap.get(po.branch_id) : null,
                            po.supplier_name,
                          ].filter(Boolean).join(' · ')}
                          {' '}
                          <span className="text-fg">({po.total_lines})</span>
                        </div>
                      </div>
                    </button>
                  );
                }}
                enablePagination
                pageIndex={pageIndex}
                pageSize={pageSize}
                pageSizeOptions={[10, 15, 20, 30]}
                rowCount={totalCount}
                onPageChange={({ pageIndex: pi, pageSize: ps }) => {
                  setPageIndex(pi);
                  setPageSize(ps);
                }}
                className={`flex-1 min-h-0 panel-datatable ${isFetching ? 'opacity-60 transition-opacity' : 'transition-opacity'}`}
                noResults={<div className="p-8 text-center text-subtler">{t('common.noData')}</div>}
              />
            </PageNavPanel>

            <PageNavPanel id="detail" className={isMobile ? '' : 'flex-1 min-w-0 flex flex-col'}>
              {poDetail ? (
                <PoDetailPanel
                  detail={poDetail}
                  loading={detailFetching}
                  isMobile={isMobile}
                  statusLabel={statusLabel}
                  onRefresh={invalidate}
                  addSnackbar={addSnackbar}
                />
              ) : selectedPoId && detailFetching ? (
                <div className="flex-1 h-full flex items-center justify-center text-subtler">
                  {t('common.loading')}
                </div>
              ) : selectedPoId ? (
                <div className="flex-1 h-full flex items-center justify-center text-subtler">
                  <div className="text-center">
                    <ClipboardList size={32} className="mx-auto mb-2 opacity-40" />
                    {t('po.notAccessible', { defaultValue: 'This PO is not accessible from your account.' })}
                  </div>
                </div>
              ) : (
                <div className="flex-1 h-full flex items-center justify-center text-subtler">
                  <div className="text-center">
                    <ClipboardList size={32} className="mx-auto mb-2 opacity-40" />
                    {t('po.selectToView')}
                  </div>
                </div>
              )}
            </PageNavPanel>
          </div>

          <CreatePoModal
            open={createOpen}
            onClose={() => setCreateOpen(false)}
            onCreated={(newPoId) => {
              // User clicked "Open PO" in done view — select & navigate. Modal handles its own invalidation + close.
              setCreateOpen(false);
              setFilterStatus(null);
              setFilterOwnership(null);
              setPageIndex(0);
              setSelectedPoId(newPoId);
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

function PoDetailPanel({
  detail,
  loading,
  isMobile,
  statusLabel,
  onRefresh,
  addSnackbar,
}: {
  detail: PoDetail;
  loading: boolean;
  isMobile: boolean;
  statusLabel: (c: string) => string;
  onRefresh: () => void;
  addSnackbar: (opts: { message: React.ReactNode }) => void;
}) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [actionModal, setActionModal] = useState<ActionKind | null>(null);
  const [addLineOpen, setAddLineOpen] = useState(false);
  const [createReceiptOpen, setCreateReceiptOpen] = useState(false);
  const [editHeaderOpen, setEditHeaderOpen] = useState(false);

  // Project policy (per owner 2026-05-02):
  // - BM can create/edit/submit/cancel PO — auto-routed to PENDING_APPROVAL on submit
  // - C_A / C_I / H_A can do everything; their submit auto-approves
  // - Approve / reject / close are company+ (no BM)
  // - Receive (create receipt) is BS/BM at the receiving branch
  const isBS = user?.role_code === 'BRANCH_STAFF';
  const isBM = user?.role_code === 'BRANCH_MANAGER';
  const isCompanyPlus = ['COMPANY_ADMIN', 'COMPANY_INVENTORY', 'HOLDING_ADMIN'].includes(user?.role_code ?? '');
  const canWrite = isBM || isCompanyPlus;
  const canReceive = isBS || isBM;
  const lines = detail.lines ?? [];

  const isDraft = detail.status === 'DRAFT';
  const isPending = detail.status === 'PENDING_APPROVAL';
  const isApproved = detail.status === 'APPROVED';
  const isRejected = detail.status === 'REJECTED';

  // Receipts created from this PO — cross-links to /admin/inventory/receiving/:id
  const { data: poReceipts = [] } = useQuery({
    queryKey: ['po-receipts', detail.po_id],
    queryFn: () => apiClient.get<PoReceiptLink[]>(
      `/v_receipts?po_id=eq.${detail.po_id}`
      + '&select=id,receipt_no,code_display,status,branch_name,line_count,total_qty,created_at'
      + '&order=created_at.desc',
    ),
    staleTime: 30 * 1000,
  });

  const canEdit = isDraft && canWrite;
  const canSubmit = isDraft && canWrite;

  // Each line's condition (NEW / USED_A …) lives on v_po_lines; v_po_detail's
  // lines don't carry it. Under ['po-detail'] so every PO refresh reloads it.
  const { data: lineConditionRows } = useQuery({
    queryKey: ['po-detail', 'line-conditions', detail.po_id, lines.map(l => l.line_id).join(',')],
    queryFn: () => apiClient.get<{ po_line_id: number; item_condition: string | null }[]>(
      `/v_po_lines?po_id=eq.${detail.po_id}&select=po_line_id,item_condition`,
    ),
    enabled: lines.length > 0,
  });
  const conditionByLine = useMemo(
    () => new Map((lineConditionRows ?? []).map(r => [r.po_line_id, r.item_condition])),
    [lineConditionRows],
  );
  const contractableByModel = useContractableModels(lines.map(l => l.model_id), canEdit);
  const canCancel = (isDraft || isPending || isApproved) && canWrite;
  const canApprove = isPending && isCompanyPlus;
  const canReject = isPending && isCompanyPlus;
  const canRevertFromPending = isPending && canWrite;
  const canRevertFromRejected = isRejected && canWrite;
  const canClose = isApproved && isCompanyPlus;
  const canCreateReceipt = isApproved && canReceive;

  // Header edit (mig 1478) is backend-driven: allowed_actions has 'update_header'
  // AND the caller holds po_create. Hidden until the RPC answers. BUYBACK POs are
  // refused by this RPC (they use their own header edit), so don't ask.
  const { data: poActions } = useQuery({
    queryKey: ['po-actions', detail.po_id, detail.status],
    queryFn: () => apiClient.rpc<PoAvailableActions>('fn_po_available_actions', { p_po_id: detail.po_id }),
    enabled: detail.po_type !== 'BUYBACK',
    retry: false,
    staleTime: 30 * 1000,
  });
  // TEMP: the po_type check covers a backend gap — fn_po_available_actions offers
  // update_header on DEAL_PARTNER POs (seen on DEV 2026-10-23, PO 1166) although
  // NOTICE 1478 says they get no button and the save refuses them. Remove once
  // the backend stops offering it there.
  const canEditHeader = detail.po_type === 'PURCHASE'
    && !!poActions?.allowed_actions.includes('update_header')
    && !!poActions?.has_permission.po_create;

  const handleSuccess = (key: string) => {
    setActionModal(null);
    onRefresh();
    addSnackbar({
      message: (
        <div className="alert alert-success">
          <CheckCircle size={16} />
          <span>{t(key)}</span>
        </div>
      ),
    });
  };

  return (
    <div className="relative flex flex-col h-full">
      {loading && (
        <div className="absolute inset-0 bg-bg/50 z-10 flex items-center justify-center animate-fade-in">
          <div className="w-5 h-5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
        </div>
      )}

      {!isMobile && (
        <div className="flex-none flex items-center h-panel-header-h px-4 border-b border-line gap-2">
          <span className="font-semibold">{codeDisplay(detail.code_display, detail.po_no)}</span>
          <CopyButton value={codeDisplay(detail.code_display, detail.po_no)} />
          <Badge size="xs" color={STATUS_COLOR[detail.status] ?? 'default'}>
            {statusLabel(detail.status)}
          </Badge>
          <OwnerBadge size="xs" ownerType={detail.owner_type} ownerName={detail.owner_name} />
        </div>
      )}

      {/* Summary */}
      <div className="flex-none grid grid-cols-3 gap-3 px-4 py-3 border-b border-line bg-surface">
        <div>
          <div className="text-xs text-subtle">{t('po.supplier')}</div>
          <div className="font-semibold text-sm truncate">{detail.supplier_name ?? '—'}</div>
          {detail.supplier_ref && (
            <div className="text-xs text-subtle truncate">{detail.supplier_ref}</div>
          )}
        </div>
        <div>
          <div className="text-xs text-subtle">{t('po.totalQty')}</div>
          <div className="font-semibold text-sm tabular-nums">{fmtNum(detail.c_total_qty)}</div>
          <div className="text-xs text-subtle">{detail.c_total_lines} {t('po.lines')}</div>
        </div>
        <div>
          <div className="text-xs text-subtle">{t('po.totalAmount')}</div>
          <div className="font-semibold text-sm tabular-nums">{fmtCurrency(detail.c_total_amount)}</div>
        </div>
      </div>

      {/* Receiving progress */}
      {(isApproved || detail.status === 'COMPLETED') && (
        <div className="flex-none px-4 py-2.5 border-b border-line">
          <div className="flex items-center justify-between text-xs mb-1">
            <span className="text-subtle">{t('po.receivingProgress')}</span>
            <span className="tabular-nums font-medium">
              {fmtNum(detail.c_received_qty)} / {fmtNum(detail.c_total_qty)} ({detail.received_percent}%)
            </span>
          </div>
          <div className="h-1.5 bg-fg/10 rounded-full overflow-hidden">
            <div
              className="h-full bg-primary rounded-full transition-all"
              style={{ width: `${Math.min(detail.received_percent, 100)}%` }}
            />
          </div>
          {detail.outstanding_qty > 0 && (
            <div className="text-xs text-subtle mt-1">
              {t('po.outstanding')}: {fmtNum(detail.outstanding_qty)} pcs · {fmtCurrency(detail.outstanding_amount)}
            </div>
          )}
        </div>
      )}

      {/* Timestamps */}
      <div className="flex-none px-4 py-2 border-b border-line flex flex-wrap gap-x-6 gap-y-1 text-xs text-subtle">
        {detail.created_by_name && (
          <span>{t('po.createdBy')}: <span className="text-fg">{detail.created_by_name}</span></span>
        )}
        {detail.created_by_branch_name && (
          <span>{t('po.createdByBranch')}: <span className="text-fg">{detail.created_by_branch_name}</span></span>
        )}
        <span>{t('po.created')}: <DateTime value={detail.created_at} /></span>
        {detail.submitted_at && <span>{t('po.submitted')}: <DateTime value={detail.submitted_at} /></span>}
        {detail.approved_at && <span>{t('po.approved')}: <DateTime value={detail.approved_at} /></span>}
        {detail.cancelled_at && <span>{t('po.cancelled')}: <DateTime value={detail.cancelled_at} /></span>}
      </div>

      {detail.notes && (
        <div className="flex-none px-4 py-2 border-b border-line text-xs text-subtle italic">
          {detail.notes}
        </div>
      )}

      {/* Receipts created from this PO — cross-links */}
      {poReceipts.length > 0 && (
        <div className="flex-none px-4 py-2.5 border-b border-line">
          <div className="text-xs font-semibold text-subtle uppercase tracking-wider mb-2">
            {t('po.receipts')} ({poReceipts.length})
          </div>
          <div className="flex flex-col gap-2.5">
            {poReceipts.map((r) => (
              <div key={r.id} className="flex flex-col gap-0.5">
                <div className="flex items-center gap-2">
                  <Link
                    to={`/admin/inventory/receiving/${r.id}`}
                    className="inline-flex items-center gap-1 text-primary-fg hover:underline text-xs font-medium tabular-nums"
                  >
                    {codeDisplay(r.code_display, r.receipt_no)}
                    <ExternalLink size={11} />
                  </Link>
                  <Badge size="xs" color={RECEIPT_STATUS_COLOR[r.status] ?? 'default'} className="ml-auto">
                    {t(`receiving.status_${r.status}`, { defaultValue: r.status })}
                  </Badge>
                </div>
                <div className="flex items-center gap-1.5 text-[11px] text-subtle">
                  <span>{r.branch_name}</span>
                  <span className="tabular-nums ml-auto">
                    {r.line_count} {t('receiving.lines')} · {fmtNum(r.total_qty)} pcs
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Lines */}
      <div className="flex-1 overflow-auto better-scroll">
        <div className="px-4 pt-3 pb-1 flex items-center justify-between">
          <h3 className="text-xs font-semibold text-subtle uppercase tracking-wider">
            {t('po.lines')} ({lines.length})
          </h3>
          {canEdit && (
            <Button
              size="sm"
              variant="outline"
              startIcon={<Plus size={14} />}
              onClick={() => setAddLineOpen(true)}
            >
              {t('po.addLine')}
            </Button>
          )}
        </div>
        {lines.length === 0 && !loading && (
          <div className="p-8 text-center text-subtler">{t('po.noLines')}</div>
        )}
        {lines.map((line) => (
          <PoLineRow
            key={line.line_id}
            line={line}
            itemCondition={conditionByLine.get(line.line_id) ?? null}
            isContractable={contractableByModel.get(line.model_id) === true}
            poCode={codeDisplay(detail.code_display, detail.po_no)}
            canEdit={canEdit}
            onChanged={onRefresh}
          />
        ))}
      </div>

      {/* Actions: destructive on left (outline), primary on right */}
      {(canSubmit || canApprove || canReject || canRevertFromPending || canRevertFromRejected || canClose || canCancel || canCreateReceipt || canEditHeader) && (
        <div className="flex-none px-4 py-3 border-t border-line flex flex-wrap gap-2 items-center">
          {canCancel && (
            <Button size="sm" variant="outline" color="danger" onClick={() => setActionModal('cancel')}>
              {t('po.cancel')}
            </Button>
          )}
          <div className="ml-auto flex flex-wrap gap-2">
            {canEditHeader && (
              <Button
                size="sm"
                variant="outline"
                startIcon={<Pencil size={14} />}
                onClick={() => setEditHeaderOpen(true)}
                data-action="update_header"
              >
                {t('po.editHeader')}
              </Button>
            )}
            {(canRevertFromPending || canRevertFromRejected) && (
              <Button size="sm" variant="outline" onClick={() => setActionModal('revert')}>
                {t('po.revertDraft')}
              </Button>
            )}
            {canReject && (
              <Button size="sm" variant="outline" color="danger" onClick={() => setActionModal('reject')}>
                {t('po.reject')}
              </Button>
            )}
            {canSubmit && (
              <Button size="sm" color="primary" onClick={() => setActionModal('submit')}>
                {t('po.submit')}
              </Button>
            )}
            {canApprove && (
              <Button size="sm" color="primary" onClick={() => setActionModal('approve')}>
                {t('po.approve')}
              </Button>
            )}
            {canCreateReceipt && (
              <Button
                size="sm"
                color="primary"
                startIcon={<PackagePlus size={14} />}
                onClick={() => setCreateReceiptOpen(true)}
              >
                {t('po.createReceipt')}
              </Button>
            )}
            {canClose && (
              <Button size="sm" color="primary" onClick={() => setActionModal('close')}>
                {t('po.close')}
              </Button>
            )}
          </div>
        </div>
      )}

      <PoActionModal
        action={actionModal}
        po={detail}
        onClose={() => setActionModal(null)}
        onSuccess={(key) => handleSuccess(key)}
      />

      <AddLineModal
        open={addLineOpen}
        onClose={() => setAddLineOpen(false)}
        poId={detail.po_id}
        poCode={codeDisplay(detail.code_display, detail.po_no)}
        companyId={detail.company_id}
        onAdded={() => {
          setAddLineOpen(false);
          onRefresh();
        }}
      />

      <CreateReceiptModal
        open={createReceiptOpen}
        onClose={() => setCreateReceiptOpen(false)}
        po={detail}
      />

      <PoHeaderEditModal
        open={editHeaderOpen}
        po={detail}
        onClose={() => setEditHeaderOpen(false)}
        onSaved={onRefresh}
      />
    </div>
  );
}

// ============================================================================
// Header edit — fn_po_update_header (mig 1478): supplier / reference / note.
// Only changed fields are sent; an empty field keeps the stored value (the
// backend cannot clear one). Past DRAFT the backend appends an audit line to
// the PO's note.
// ============================================================================

interface PoAvailableActions {
  po_id: number;
  status: string;
  po_type: string;
  allowed_actions: string[];
  has_permission: { po_create: boolean; po_approve: boolean; po_close: boolean; po_receive: boolean };
}

interface PoHeaderUpdateResult {
  po_id: number;
  status: string;
  supplier_name: string | null;
  supplier_ref: string | null;
  changed: boolean;
  audit_appended: boolean;
}

function PoHeaderEditModal({
  open,
  po,
  onClose,
  onSaved,
}: {
  open: boolean;
  po: PoDetail;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  const [view, setView] = useState<'form' | 'done'>('form');
  const [confirmClose, setConfirmClose] = useState(false);
  const [supplierName, setSupplierName] = useState('');
  const [supplierRef, setSupplierRef] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<PoHeaderUpdateResult | null>(null);

  const snapshot = useFormSnapshot({ supplierName, supplierRef, note });

  // Reset on open (not on po change) so the done view survives the refresh
  useEffect(() => {
    if (!open) return;
    setView('form');
    setConfirmClose(false);
    setError('');
    setResult(null);
    setSupplierName(po.supplier_name ?? '');
    setSupplierRef(po.supplier_ref ?? '');
    setNote(po.notes ?? '');
    snapshot.resetNext();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const changed = {
    supplierName: supplierName.trim() !== '' && supplierName.trim() !== (po.supplier_name ?? ''),
    supplierRef: supplierRef.trim() !== '' && supplierRef.trim() !== (po.supplier_ref ?? ''),
    note: note.trim() !== '' && note.trim() !== (po.notes ?? '').trim(),
  };
  const anyChange = changed.supplierName || changed.supplierRef || changed.note;

  const mutation = useMutation({
    mutationFn: () => apiClient.rpc<PoHeaderUpdateResult>('fn_po_update_header', {
      p_po_id: po.po_id,
      p_supplier_name: changed.supplierName ? supplierName.trim() : null,
      p_supplier_ref: changed.supplierRef ? supplierRef.trim() : null,
      p_note: changed.note ? note.trim() : null,
    }),
    onSuccess: (data) => {
      setResult(data);
      setView('done');
      queryClient.invalidateQueries({ queryKey: ['purchase-orders'] });
      queryClient.invalidateQueries({ queryKey: ['po-actions', po.po_id] });
      onSaved();
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        const translated = translateApiError(err, t);
        setError(translated || (err.code ? t(err.code, { ns: 'apiErrors', defaultValue: '' }) : '') || err.message);
      } else {
        setError(String(err));
      }
    },
  });

  const handleClose = () => {
    if (view === 'done') { onClose(); return; }
    if (snapshot.isDirty) { setConfirmClose(true); return; }
    onClose();
  };

  const forceClose = () => {
    setConfirmClose(false);
    onClose();
  };

  const poCode = codeDisplay(po.code_display, po.po_no);

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="32rem" width="100%">
        <div className="flex flex-col overflow-hidden">
          <div className="modal-header">
            <h2 className="modal-title">
              {view === 'done' ? t('po.editHeaderDoneTitle') : t('po.editHeader')}
            </h2>
            <button type="button" className="modal-close-btn" onClick={handleClose} aria-label="Close">&times;</button>
          </div>

          {view === 'done' && result && (
            <ActionDoneView
              headline={t('po.editHeaderDoneTitle')}
              contractCode={poCode}
              detailRows={[
                { label: t('po.supplier'), value: result.supplier_name ?? '—', emphasis: true },
                { label: t('po.supplierRef'), value: result.supplier_ref ?? '—' },
              ]}
              extras={result.audit_appended
                ? <div className="text-xs text-subtle">{t('po.editHeaderAuditDone')}</div>
                : undefined}
              onClose={onClose}
            />
          )}

          {view === 'form' && <>
            <div className="modal-content">
              <div className="mb-4 px-3 py-2.5 rounded-md bg-surface border border-line">
                <div className="font-medium text-sm">{poCode}</div>
              </div>
              {/* pb-0: the last field (note) has no inline check, so nothing needs the reserved error room */}
              <div className="form-grid pb-0">
                <div className="flex flex-col">
                  <label className="form-label">{t('po.supplier')}</label>
                  <Input
                    value={supplierName}
                    onChange={(e) => setSupplierName(e.target.value)}
                    placeholder={t('po.supplierPlaceholder')}
                    className="w-full"
                  />
                </div>
                <div className="flex flex-col">
                  <label className="form-label">{t('po.supplierRef')}</label>
                  <Input
                    value={supplierRef}
                    onChange={(e) => setSupplierRef(e.target.value)}
                    placeholder={t('po.supplierRefPlaceholder')}
                    className="w-full"
                  />
                </div>
                <div className="flex flex-col">
                  <label className="form-label">{t('po.note')}</label>
                  <TextArea
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder={t('po.notePlaceholder')}
                    rows={3}
                  />
                </div>
              </div>
              <div className="flex flex-col gap-1 mt-2 text-xs text-subtle">
                <span>{t('po.editHeaderEmptyKeeps')}</span>
                {po.status !== 'DRAFT' && <span>{t('po.editHeaderAuditHint')}</span>}
              </div>
            </div>
            <ModalErrorBand message={error} onDismiss={() => setError('')} />
            <div className="modal-footer">
              <Button variant="outline" onClick={handleClose}>{t('common.cancel')}</Button>
              <Button
                color="primary"
                onClick={() => mutation.mutate()}
                disabled={!anyChange || mutation.isPending}
              >
                {mutation.isPending ? t('common.loading') : t('common.save')}
              </Button>
            </div>
          </>}
        </div>
      </Modal>

      <Modal open={confirmClose} onClose={() => setConfirmClose(false)} maxWidth="24rem" width="100%">
        <div className="modal-header"><h2 className="modal-title">{t('common.unsavedChanges')}</h2></div>
        <div className="modal-content"><p>{t('common.unsavedChangesMessage')}</p></div>
        <div className="modal-footer">
          <Button variant="ghost" onClick={() => setConfirmClose(false)}>{t('common.cancel')}</Button>
          <Button color="danger" onClick={forceClose}>{t('common.discard')}</Button>
        </div>
      </Modal>
    </>
  );
}

// ============================================================================
// Single PO Line row (with delete button if editable)
// ============================================================================

function PoLineRow({
  line,
  itemCondition,
  isContractable,
  poCode,
  canEdit,
  onChanged,
}: {
  line: PoDetailLine;
  itemCondition: string | null;
  isContractable: boolean;
  poCode: string;
  canEdit: boolean;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const [confirmRemoveOpen, setConfirmRemoveOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const removeMutation = useMutation({
    mutationFn: () => apiClient.rpc('fn_po_remove_line', { p_po_line_id: line.line_id }),
    onSuccess: onChanged,
  });

  return (
    <div className="px-4 py-2.5 border-b border-line flex items-center gap-3" data-po-line={line.line_id}>
      {/* One grid so each figure shares a row (and baseline) with its left-hand line */}
      <div className="flex-1 min-w-0 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 items-baseline">
        <div className="min-w-0 flex items-center gap-1.5">
          <span className="text-sm font-medium truncate">
            {[line.brand_name, line.family_name].filter(Boolean).join(' ')}
          </span>
          <span className="shrink-0"><ConditionBadge code={itemCondition} /></span>
        </div>
        <div className="text-sm font-medium tabular-nums text-right">{fmtNum(line.qty)} pcs</div>
        <div className="text-xs text-subtle font-semibold truncate mt-1">
          {line.variant_name}
        </div>
        <div className="text-xs text-subtle tabular-nums text-right mt-1">@ {fmtCurrency(line.unit_cost)}</div>
        <div className="text-[11px] text-subtler font-mono truncate">
          {line.sku_code}
        </div>
        <div className="text-xs font-medium tabular-nums text-right">{fmtCurrency(line.line_total)}</div>
      </div>
      {canEdit && (
        <div className="flex items-center shrink-0">
          <Button
            size="sm"
            variant="ghost"
            startIcon={<Pencil size={14} />}
            onClick={() => setEditOpen(true)}
            aria-label={t('po.editLine')}
            data-action="po_update_line"
          />
          <Button
            size="sm"
            variant="ghost"
            startIcon={<Trash2 size={14} />}
            onClick={() => setConfirmRemoveOpen(true)}
            disabled={removeMutation.isPending}
          />
        </div>
      )}
      <ConfirmDialog
        open={confirmRemoveOpen}
        onClose={() => setConfirmRemoveOpen(false)}
        onConfirm={() => { setConfirmRemoveOpen(false); removeMutation.mutate(); }}
        message={t('po.confirmRemoveLine')}
        confirmLabel={t('common.delete')}
        pending={removeMutation.isPending}
      />
      <EditPoLineModal
        open={editOpen}
        onClose={() => setEditOpen(false)}
        line={line}
        itemCondition={itemCondition}
        isContractable={isContractable}
        poCode={poCode}
        onSaved={onChanged}
      />
    </div>
  );
}

// ============================================================================
// Edit Line modal — fn_po_update_line (qty / unit cost / condition, mig 1746)
// Fields left as they were are sent as null, which the RPC reads as "keep".
// ============================================================================

function EditPoLineModal({
  open,
  onClose,
  line,
  itemCondition,
  isContractable,
  poCode,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  line: PoDetailLine;
  itemCondition: string | null;
  isContractable: boolean;
  poCode: string;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const grades = useConditionGrades();
  const [view, setView] = useState<'form' | 'done'>('form');
  const [confirmClose, setConfirmClose] = useState(false);
  const [qty, setQty] = useState('');
  const [unitCost, setUnitCost] = useState('');
  const [condition, setCondition] = useState('NEW');
  const [error, setError] = useState('');
  const [result, setResult] = useState<{ qty: number; unitCost: number; condition: string } | null>(null);

  const snapshot = useFormSnapshot({ qty, unitCost, condition });

  // Reset on open (not on line change) so the done view survives the refresh.
  useEffect(() => {
    if (!open) return;
    setView('form');
    setConfirmClose(false);
    setError('');
    setResult(null);
    setQty(String(line.qty));
    setUnitCost(String(line.unit_cost));
    setCondition(itemCondition ?? 'NEW');
    snapshot.resetNext();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const qtyNum = Number(qty);
  const costNum = Number(unitCost);
  const qtyValid = qty.trim() !== '' && Number.isInteger(qtyNum) && qtyNum > 0;
  const costValid = unitCost.trim() !== '' && !Number.isNaN(costNum) && costNum >= 0;
  const changed = {
    qty: qtyValid && qtyNum !== line.qty,
    cost: costValid && costNum !== Number(line.unit_cost),
    condition: condition !== (itemCondition ?? 'NEW'),
  };
  const anyChange = changed.qty || changed.cost || changed.condition;

  const mutation = useMutation({
    mutationFn: () => apiClient.rpc<{ line_id: number; item_condition: string }>('fn_po_update_line', {
      p_po_line_id: line.line_id,
      p_qty: changed.qty ? qtyNum : null,
      p_unit_cost: changed.cost ? costNum : null,
      p_item_condition: changed.condition ? condition : null,
    }),
    onSuccess: (data) => {
      setResult({ qty: qtyNum, unitCost: costNum, condition: data.item_condition });
      setView('done');
      onSaved();
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        const translated = translateApiError(err, t);
        setError(translated || (err.code ? t(err.code, { ns: 'apiErrors', defaultValue: '' }) : '') || err.message);
      } else {
        setError(String(err));
      }
    },
  });

  const handleClose = () => {
    if (view === 'done') { onClose(); return; }
    if (snapshot.isDirty) { setConfirmClose(true); return; }
    onClose();
  };
  const forceClose = () => { setConfirmClose(false); onClose(); };

  const productName = [line.brand_name, line.family_name].filter(Boolean).join(' ');

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="32rem" width="100%">
        <div className="flex flex-col overflow-hidden">
          <div className="modal-header">
            <h2 className="modal-title">{view === 'done' ? t('po.editLineDone') : t('po.editLine')}</h2>
            <button type="button" className="modal-close-btn" onClick={handleClose} aria-label="Close">&times;</button>
          </div>

          {view === 'done' && result && (
            <ActionDoneView
              headline={t('po.editLineDone')}
              contractCode={poCode}
              detailRows={[
                { label: t('po.product'), value: `${productName} · ${line.variant_name}` },
                { label: t('po.qty'), value: `${fmtNum(result.qty)} ${t('lot.units')}` },
                { label: t('po.unitCost'), value: fmtCurrency(result.unitCost) },
                { label: t('po.itemCondition'), value: grades.label(result.condition), emphasis: true },
              ]}
              onClose={onClose}
            />
          )}

          {view === 'form' && <>
            <div className="modal-content">
              <div className="mb-4 px-3 py-2.5 rounded-md bg-surface border border-line">
                <div className="font-medium text-sm">{poCode}</div>
                <div className="text-xs text-subtle truncate">{productName} · {line.variant_name}</div>
              </div>
              <div className="form-grid">
                <div className="flex gap-3">
                  <div className="flex flex-col flex-1 min-w-0">
                    <label className="form-label">{t('po.qty')} *</label>
                    <MaskedInput
                      mask="number"
                      decimalScale={0}
                      value={qty}
                      onChange={(raw) => setQty(raw)}
                      className="w-full"
                      error={!qtyValid}
                    />
                    <FormErrorMessage error={!qtyValid ? { message: t('po.qtyInvalid') } : undefined} />
                  </div>
                  <div className="flex flex-col flex-1 min-w-0">
                    <label className="form-label">{t('po.unitCost')} *</label>
                    <CurrencyInput
                      value={unitCost}
                      onChange={(raw) => setUnitCost(raw)}
                      placeholder="0.00"
                      className="w-full"
                    />
                    <FormErrorMessage error={!costValid ? { message: t('po.costInvalid') } : undefined} />
                  </div>
                </div>
                {isContractable && (
                  <div className="flex flex-col">
                    <label className="form-label">{t('po.itemCondition')}</label>
                    <Select
                      options={grades.options}
                      value={condition}
                      onChange={(v) => setCondition((v as string) || 'NEW')}
                      showChevron
                    />
                  </div>
                )}
              </div>
            </div>
            <ModalErrorBand message={error} onDismiss={() => setError('')} />
            <div className="modal-footer">
              <Button variant="outline" onClick={handleClose}>{t('common.cancel')}</Button>
              <Button
                color="primary"
                onClick={() => mutation.mutate()}
                disabled={!anyChange || !qtyValid || !costValid || mutation.isPending}
              >
                {mutation.isPending ? t('common.loading') : t('common.save')}
              </Button>
            </div>
          </>}
        </div>
      </Modal>

      <Modal open={confirmClose} onClose={() => setConfirmClose(false)} maxWidth="24rem" width="100%">
        <div className="modal-header"><h2 className="modal-title">{t('common.unsavedChanges')}</h2></div>
        <div className="modal-content"><p>{t('common.unsavedChangesMessage')}</p></div>
        <div className="modal-footer">
          <Button variant="ghost" onClick={() => setConfirmClose(false)}>{t('common.cancel')}</Button>
          <Button color="danger" onClick={forceClose}>{t('common.discard')}</Button>
        </div>
      </Modal>
    </>
  );
}

// ============================================================================
// Action modal — submit/approve/reject/revert/close/cancel
// ============================================================================

type ActionKind = 'submit' | 'approve' | 'reject' | 'revert' | 'close' | 'cancel';

const ACTION_RPC: Record<ActionKind, string> = {
  submit: 'fn_po_submit',
  approve: 'fn_po_approve',
  reject: 'fn_po_reject',
  revert: 'fn_po_revert_to_draft',
  close: 'fn_po_close',
  cancel: 'fn_po_cancel',
};

const ACTION_TITLE: Record<ActionKind, string> = {
  submit: 'po.submit',
  approve: 'po.approve',
  reject: 'po.reject',
  revert: 'po.revertDraft',
  close: 'po.close',
  cancel: 'po.cancel',
};

const ACTION_CONFIRM: Record<ActionKind, string> = {
  submit: 'po.confirmSubmit',
  approve: 'po.confirmApprove',
  reject: 'po.confirmReject',
  revert: 'po.confirmRevert',
  close: 'po.confirmClose',
  cancel: 'po.confirmCancel',
};

const ACTION_SUCCESS: Record<ActionKind, string> = {
  submit: 'po.submitSuccess',
  approve: 'po.approveSuccess',
  reject: 'po.rejectSuccess',
  revert: 'po.revertSuccess',
  close: 'po.closeSuccess',
  cancel: 'po.cancelSuccess',
};

function PoActionModal({
  action,
  po,
  onClose,
  onSuccess,
}: {
  action: ActionKind | null;
  po: PoDetail;
  onClose: () => void;
  onSuccess: (successKey: string) => void;
}) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (action) { setReason(''); setError(''); }
  }, [action]);

  const mutation = useMutation({
    mutationFn: () => {
      if (!action) return Promise.reject(new Error('No action'));
      // RPC signatures (verified against live API 2026-05-02):
      //   fn_po_submit / fn_po_approve / fn_po_revert_to_draft / fn_po_close → (p_po_id) only
      //   fn_po_reject / fn_po_cancel                                        → (p_po_id, p_reason text)
      const params: Record<string, unknown> = { p_po_id: po.po_id };
      if (action === 'reject') {
        if (!reason.trim()) throw new ApiError({ code: 'CLIENT.REASON_REQUIRED', message: t('po.rejectReasonRequired'), isAuthError: false });
        params.p_reason = reason.trim();
      } else if (action === 'cancel' && reason.trim()) {
        params.p_reason = reason.trim();
      }
      return apiClient.rpc(ACTION_RPC[action], params);
    },
    onSuccess: () => {
      if (!action) return;
      onSuccess(ACTION_SUCCESS[action]);
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        const translated = translateApiError(err, t);
        setError(translated || (err.code ? t(err.code, { ns: 'apiErrors', defaultValue: '' }) : '') || err.message);
      } else {
        setError(String(err));
      }
    },
  });

  if (!action) return <Modal open={false} onClose={onClose}><div /></Modal>;

  const isDanger = action === 'reject' || action === 'cancel';
  const showReason = action === 'reject' || action === 'cancel';
  const reasonRequired = action === 'reject';
  const canConfirm = !mutation.isPending && (!reasonRequired || !!reason.trim());

  return (
    <Modal open={!!action} onClose={onClose} maxWidth="28rem" width="100%">
      <div className="flex flex-col overflow-hidden">
        <div className="modal-header">
          <h2 className="modal-title">{t(ACTION_TITLE[action])}</h2>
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
            <div className="font-medium text-sm">{codeDisplay(po.code_display, po.po_no)}</div>
            {po.supplier_name && <div className="text-xs text-subtle">{po.supplier_name}</div>}
            <div className="text-xs text-subtle">
              {po.c_total_lines} {t('po.lines')} · {fmtNum(po.c_total_qty)} pcs · {fmtCurrency(po.c_total_amount)}
            </div>
          </div>
          <p className="text-sm text-subtle mb-4">{t(ACTION_CONFIRM[action])}</p>

          {showReason && (
            <div className="form-grid gap-4">
              <div className="flex flex-col">
                <label className="form-label">
                  {action === 'reject' ? t('po.rejectReason') : t('po.cancelReason')}
                  {reasonRequired && ' *'}
                </label>
                <TextArea
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={action === 'reject' ? t('po.rejectReasonPlaceholder') : t('po.cancelReasonPlaceholder')}
                  rows={3}
                />
              </div>
            </div>
          )}

          {action === 'submit' && (
            <p className="text-xs text-subtle mt-3 italic">
              {t('po.submitDispatchHint')}
            </p>
          )}
        </div>
        <div className="modal-footer">
          <Button variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
          <Button
            color={isDanger ? 'danger' : 'primary'}
            onClick={() => mutation.mutate()}
            disabled={!canConfirm}
          >
            {mutation.isPending ? t('common.loading') : t(ACTION_TITLE[action])}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

// ============================================================================
// Create PO modal — fn_po_create with required p_ownership
// ============================================================================

interface CreatePoResult {
  po_id: number;
  po_no: string;
  status: string;
}

function CreatePoModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  /** Called when user clicks "Open PO" in the done view — parent should select/navigate. Done (primary) just calls onClose without this. */
  onCreated: (poId: number) => void;
}) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const isThai = i18n.language === 'th';

  const [view, setView] = useState<'form' | 'done'>('form');
  const [companyId, setCompanyId] = useState<number | null>(null);
  const [ownership, setOwnership] = useState<string | null>(null);
  const [supplierName, setSupplierName] = useState('');
  const [supplierRef, setSupplierRef] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<CreatePoResult | null>(null);
  // Field marks show only after the first สร้าง press, not on an untouched form
  const [triedSubmit, setTriedSubmit] = useState(false);
  const supplierMissing = triedSubmit && !supplierName.trim();

  const { data: companies } = useQuery({
    queryKey: ['companies'],
    queryFn: () => apiClient.get<Company[]>('/v_companies?order=name&is_active=eq.true'),
    enabled: open,
    staleTime: 60 * 60 * 1000,
  });

  const { data: ownershipRefs } = useQuery({
    queryKey: ['ref', 'owner_types'],
    queryFn: () => apiClient.get<RefRow[]>('/v_ref_owner_types?order=sort_order&is_active=eq.true'),
    staleTime: 60 * 60 * 1000,
    enabled: open,
  });

  const companyOptions = useMemo(
    () => (companies ?? []).map(c => ({ value: String(c.id), label: c.name })),
    [companies],
  );
  const ownershipOptions = useMemo(
    () => (ownershipRefs ?? []).map(r => ({ value: r.code, label: isThai ? r.name_th : r.name_en })),
    [ownershipRefs, isThai],
  );

  // Auto-pick company for company-scoped users
  useEffect(() => {
    if (!open) return;
    setView('form');
    setSupplierName(''); setSupplierRef(''); setNote(''); setError('');
    setTriedSubmit(false);
    setOwnership(null);
    setResult(null);
    if (user?.company_id) {
      setCompanyId(user.company_id);
    } else {
      setCompanyId(null);
    }
  }, [open, user?.company_id]);

  const mutation = useMutation({
    mutationFn: async () => {
      if (!companyId) throw new ApiError({ code: 'CLIENT.COMPANY_REQUIRED', message: t('po.companyRequired'), isAuthError: false });
      if (!ownership) throw new ApiError({ code: 'INV.PO.OWNERSHIP_REQUIRED', message: t('po.ownershipRequired'), isAuthError: false });
      const res = await apiClient.rpc<CreatePoResult>('fn_po_create', {
        p_company_id: companyId,
        p_ownership: ownership,
        p_supplier_name: supplierName.trim(),
        p_supplier_ref: supplierRef.trim() || null,
        p_note: note.trim() || null,
      });
      return res;
    },
    onSuccess: (data) => {
      setResult(data);
      setView('done');
      queryClient.invalidateQueries({ queryKey: ['purchase-orders'] });
      queryClient.invalidateQueries({ queryKey: ['po-detail'] });
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        const translated = translateApiError(err, t);
        setError(translated || (err.code ? t(err.code, { ns: 'apiErrors', defaultValue: '' }) : '') || err.message);
      } else {
        setError(String(err));
      }
    },
  });

  return (
    <Modal open={open} onClose={onClose} maxWidth="32rem" width="100%">
      <div className="flex flex-col overflow-hidden">
        <div className="modal-header">
          <h2 className="modal-title">
            {view === 'done'
              ? t('po.createDoneTitle', { defaultValue: 'PO created' })
              : t('po.createNew')}
          </h2>
          <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Close">&times;</button>
        </div>
        {view === 'done' && result && (
          <ActionDoneView
            headline={t('po.createDoneHeadline', { defaultValue: 'Purchase order created' })}
            contractCode={result.po_no}
            tone="success"
            detailRows={[
              { label: t('po.status', { defaultValue: 'Status' }), value: result.status },
              { label: t('po.ownership', { defaultValue: 'Ownership' }), value: ownership ?? '' },
              { label: t('po.supplier', { defaultValue: 'Supplier' }), value: supplierName },
            ]}
            secondaryAction={{
              label: t('po.openPo', { defaultValue: 'Open PO' }),
              onClick: () => { onCreated(result.po_id); },
              endIcon: <ExternalLink size={12} />,
            }}
            onClose={onClose}
          />
        )}
        {view === 'form' && <>
        <div className="modal-content">
          <div className="form-grid">
            <div className="flex flex-col">
              <label className="form-label">{t('po.company')} *</label>
              <Select
                options={companyOptions}
                value={companyId ? String(companyId) : null}
                onChange={(v) => setCompanyId(v ? Number(v) : null)}
                placeholder={t('po.selectCompany')}
              />
            </div>
            <div className="flex flex-col">
              <label className="form-label">{t('po.ownership')} *</label>
              <Select
                options={ownershipOptions}
                value={ownership}
                onChange={(v) => setOwnership((v as string) || null)}
                placeholder={t('po.selectOwnership')}
              />
              <span className="text-xs text-subtle mt-1">{t('po.ownershipHint')}</span>
            </div>
            <div className="flex flex-col">
              <label className="form-label">{t('po.supplier')} *</label>
              <Input
                value={supplierName}
                onChange={(e) => setSupplierName(e.target.value)}
                placeholder={t('po.supplierPlaceholder')}
                className="w-full"
                error={supplierMissing}
              />
              {supplierMissing && <FormErrorMessage error={{ message: t('po.supplierRequired') }} />}
            </div>
            <div className="flex flex-col">
              <label className="form-label">{t('po.supplierRef')}</label>
              <Input
                value={supplierRef}
                onChange={(e) => setSupplierRef(e.target.value)}
                placeholder={t('po.supplierRefPlaceholder')}
                className="w-full"
              />
            </div>
            <div className="flex flex-col">
              <label className="form-label">{t('po.note')}</label>
              <TextArea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={t('po.notePlaceholder')}
                rows={3}
              />
            </div>
          </div>
        </div>
        <ModalErrorBand message={error} onDismiss={() => setError('')} />
        <div className="modal-footer">
          <Button variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
          <Button
            color="primary"
            onClick={() => {
              setTriedSubmit(true);
              if (!supplierName.trim()) return;
              mutation.mutate();
            }}
            disabled={mutation.isPending}
          >
            {mutation.isPending ? t('common.loading') : t('po.create')}
          </Button>
        </div>
        </>}
      </div>
    </Modal>
  );
}

// ============================================================================
// Add Line modal — fn_po_add_line with variant search
// ============================================================================

function AddLineModal({
  open,
  onClose,
  poId,
  poCode,
  companyId,
  onAdded,
}: {
  open: boolean;
  onClose: () => void;
  poId: number;
  poCode: string;
  companyId: number;
  onAdded: () => void;
}) {
  const { t } = useTranslation();
  const [picked, setPicked] = useState<VariantSearchRow | null>(null);
  const [qty, setQty] = useState('1');
  const [unitCost, setUnitCost] = useState('');
  const [condition, setCondition] = useState('NEW');
  const [error, setError] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const grades = useConditionGrades();

  useEffect(() => {
    if (open) { setPicked(null); setQty('1'); setUnitCost(''); setCondition('NEW'); setError(''); setPickerOpen(false); }
  }, [open]);
  // A different product starts back at NEW.
  useEffect(() => { setCondition('NEW'); }, [picked?.variant_id]);

  // Only a model that can go on a contract may be ordered second-hand (mig 1746).
  const contractableByModel = useContractableModels(picked ? [picked.model_id] : [], open && !!picked);
  const isContractable = !!picked && contractableByModel.get(picked.model_id) === true;

  // Catalog cost for the picked variant — used by the auto-fill end-icon and
  // shown as a hint on the picked-product card.
  const { data: pricebookRows } = useQuery({
    queryKey: ['pricebook-cost', picked?.variant_id, companyId],
    queryFn: () =>
      apiClient.get<{ variant_id: number; company_id: number | null; cost_price: number | null }[]>(
        `/v_effective_pricebook?variant_id=eq.${picked!.variant_id}&select=variant_id,company_id,cost_price`,
      ),
    enabled: open && !!picked,
    staleTime: 5 * 60 * 1000,
  });

  // Prefer the company-specific row, fall back to the holding-wide row.
  const catalogCost = useMemo<number | null>(() => {
    if (!pricebookRows || pricebookRows.length === 0) return null;
    const specific = pricebookRows.find(r => r.company_id === companyId);
    const fallback = pricebookRows.find(r => r.company_id === null);
    return (specific ?? fallback)?.cost_price ?? null;
  }, [pricebookRows, companyId]);

  const mutation = useMutation({
    mutationFn: async () => {
      if (!picked) throw new ApiError({ code: 'CLIENT.PICK_REQUIRED', message: t('po.pickProductFirst'), isAuthError: false });
      const qtyNum = Number(qty);
      if (!qtyNum || qtyNum <= 0) throw new ApiError({ code: 'CLIENT.QTY_INVALID', message: t('po.qtyInvalid'), isAuthError: false });
      if (!unitCost.trim()) throw new ApiError({ code: 'CLIENT.COST_REQUIRED', message: t('po.unitCostRequired'), isAuthError: false });
      const costNum = Number(unitCost);
      if (Number.isNaN(costNum) || costNum < 0) throw new ApiError({ code: 'CLIENT.COST_INVALID', message: t('po.costInvalid'), isAuthError: false });
      const params: Record<string, unknown> = {
        p_po_id: poId,
        p_model_id: picked.model_id,
        p_variant_id: picked.variant_id,
        p_qty: qtyNum,
        p_unit_cost: costNum,
      };
      if (isContractable) params.p_item_condition = condition;
      return apiClient.rpc('fn_po_add_line', params);
    },
    onSuccess: onAdded,
    onError: (err) => {
      if (err instanceof ApiError) {
        const translated = translateApiError(err, t);
        setError(translated || (err.code ? t(err.code, { ns: 'apiErrors', defaultValue: '' }) : '') || err.message);
      } else {
        setError(String(err));
      }
    },
  });

  return (
    <Modal open={open} onClose={onClose} maxWidth="36rem" width="100%">
      <div className="flex flex-col overflow-hidden">
        <div className="modal-header">
          <h2 className="modal-title">{poCode} · {t('po.addLine')}</h2>
          <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Close">&times;</button>
        </div>
        <div className="modal-content">
          <div className="form-grid gap-4">
            <div className="flex flex-col">
              <label className="form-label">{t('po.product')} *</label>
              {!picked ? (
                <Button
                  variant="outline"
                  startIcon={<Search size={16} />}
                  onClick={() => setPickerOpen(true)}
                  className="w-full justify-start"
                >
                  {t('po.selectProduct')}
                </Button>
              ) : (
                <div className="px-3 py-2.5 rounded-md bg-surface border border-line flex items-start gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium truncate">
                      {[picked.brand_name, picked.family_name, picked.model_name].filter(Boolean).join(' ')}
                    </div>
                    <div className="text-xs text-subtle truncate">
                      {picked.variant_name} · {picked.sku_code}
                    </div>
                    <div className="text-xs text-subtle mt-0.5">
                      {t('po.catalogCost')}:{' '}
                      <span className="tabular-nums font-medium text-fg">
                        {catalogCost !== null ? fmtCurrency(catalogCost) : t('po.catalogCostUnavailable')}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="text-xs text-primary-fg cursor-pointer bg-transparent border-none p-0 shrink-0"
                    onClick={() => setPickerOpen(true)}
                  >
                    {t('po.changeProduct')}
                  </button>
                </div>
              )}
            </div>

            <div className="flex gap-3">
              <div className="flex flex-col flex-1">
                <label className="form-label">{t('po.qty')} *</label>
                <Input
                  type="number"
                  value={qty}
                  onChange={(e) => setQty(e.target.value)}
                  className="w-full"
                />
              </div>
              <div className="flex flex-col flex-1">
                <label className="form-label">{t('po.unitCost')} *</label>
                <CurrencyInput
                  value={unitCost}
                  onChange={(raw) => setUnitCost(raw)}
                  placeholder="0.00"
                  className="w-full"
                  endIcon={catalogCost !== null ? <ChevronsRight size={14} /> : undefined}
                  onEndIconClick={
                    catalogCost !== null ? () => setUnitCost(String(catalogCost)) : undefined
                  }
                />
              </div>
            </div>
            <span className="text-xs text-subtle -mt-2">{t('po.unitCostFootnote')}</span>
            {isContractable && (
              <div className="flex flex-col">
                <label className="form-label">{t('po.itemCondition')}</label>
                <Select
                  options={grades.options}
                  value={condition}
                  onChange={(v) => setCondition((v as string) || 'NEW')}
                  showChevron
                />
                <span className="text-xs text-subtle mt-1">{t('po.itemConditionHint')}</span>
              </div>
            )}
          </div>
        </div>
        <ModalErrorBand message={error} onDismiss={() => setError('')} />
        <div className="modal-footer">
          <Button variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
          <Button
            color="primary"
            onClick={() => mutation.mutate()}
            disabled={mutation.isPending || !picked}
          >
            {mutation.isPending ? t('common.loading') : t('po.addLine')}
          </Button>
        </div>
      </div>

      <ProductPickerModal
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onPick={(row) => { setPicked(row); setPickerOpen(false); }}
      />
    </Modal>
  );
}

// ============================================================================
// Product picker — v_product_variant_search (flat variant rows, barcode-aware).
// Matches the Receiving add-line picker so option rows and the selected card
// render the same shape. Barcode input in the search box is matched against
// the `barcodes` column; the camera scanner falls back to barcode_search RPC
// for instant-pick on a registered code.
// ============================================================================

function ProductPickerModal({
  open,
  onClose,
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  onPick: (row: VariantSearchRow) => void;
}) {
  const { t } = useTranslation();
  const { addSnackbar } = useSnackbarContext();
  const [keyword, setKeyword] = useState('');
  const [debounced, setDebounced] = useState('');

  const handleBarcodeScan = async (raw: string) => {
    const hit = await lookupBarcode(raw).catch(() => null);
    if (hit) {
      onPick({
        variant_id: hit.variant_id,
        model_id: hit.model_id,
        brand_name: hit.brand_name,
        family_name: hit.family_name,
        model_name: hit.model_name,
        model_code: hit.model_code,
        sku_code: hit.sku_code,
        variant_name: hit.sku_name,
        manufacturer_color: hit.manufacturer_color,
      });
      return;
    }
    setKeyword(raw);
    addSnackbar({
      message: (
        <div className="alert alert-warning">
          <XCircle size={16} />
          <span>{t('po.barcodeNotFound', { defaultValue: 'Barcode {{barcode}} not registered', barcode: raw })}</span>
        </div>
      ),
      type: 'warning',
      duration: 3500,
    });
  };
  const { open: openScanner, scannerEl } = useBarcodeScanner({ onScan: handleBarcodeScan });

  useEffect(() => {
    if (open) {
      setKeyword('');
      setDebounced('');
    }
  }, [open]);

  // Debounce + 2-char floor live in SearchInput; below the floor it reports
  // '' and an empty box browses. Floor is 2 so "16"/"17" reach
  // fn_product_variant_search via its ILIKE word_match tier.
  const { data: results, isFetching } = useQuery({
    queryKey: ['po-variant-search', debounced],
    queryFn: () =>
      apiClient.rpc<{ rows: VariantSearchRow[]; total: number; has_more: boolean }>(
        'fn_product_variant_search',
        { p_q: debounced, p_limit: 20 },
      ),
    enabled: open,
    placeholderData: keepPreviousData,
    staleTime: 30 * 1000,
  });

  const rows = results?.rows ?? [];

  return (
    <>
    {scannerEl}
    <Modal open={open} onClose={onClose} maxWidth="36rem" width="100%">
      <div className="flex flex-col overflow-hidden">
        <div className="modal-header">
          <h2 className="modal-title">{t('po.selectProduct')}</h2>
          <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Close">&times;</button>
        </div>
        <div className="modal-content">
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
              placeholder={t('po.searchPlaceholder')}
              // The scan button carries the affordance; a magnifier too would
              // double up inside the same input-group.
              startIcon={null}
              size="md"
              className="w-full"
              autoFocus
            />
          </div>
          <div className="mt-3 h-80 overflow-auto better-scroll border border-line rounded-md">
            {isFetching && rows.length === 0 && (
              <div className="p-3 text-xs text-subtle text-center">{t('common.loading')}</div>
            )}
            {!isFetching && rows.length === 0 && (
              <div className="p-3 text-xs text-subtler text-center">{t('common.noData')}</div>
            )}
            {rows.map((row) => (
              <button
                key={row.variant_id}
                type="button"
                className="block w-full min-w-0 text-left px-3 py-2 border-b border-line last:border-b-0 hover:bg-surface-hover cursor-pointer"
                onClick={() => onPick(row)}
              >
                <div className="min-w-0 text-sm font-medium truncate">
                  {[row.brand_name, row.family_name, row.model_name].filter(Boolean).join(' ')}
                </div>
                <div className="min-w-0 text-xs text-subtle truncate">
                  {row.variant_name} · {row.sku_code}
                </div>
              </button>
            ))}
          </div>
        </div>
        <div className="modal-footer">
          <Button variant="outline" onClick={onClose}>{t('common.cancel')}</Button>
        </div>
      </div>
    </Modal>
    </>
  );
}

// ============================================================================
// Create Receipt modal — opens from APPROVED PO footer (BS/BM)
// Picks a branch in same company, calls fn_receipt_create. The new draft is
// surfaced as a cross-link in the PO detail panel (no redirect).
// ============================================================================

interface ReceiptBranch {
  id: number;
  name: string;
  company_id: number;
  branch_type: string;
}

function CreateReceiptModal({
  open,
  onClose,
  po,
}: {
  open: boolean;
  onClose: () => void;
  po: PoDetail;
}) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [view, setView] = useState<'form' | 'done'>('form');
  const [result, setResult] = useState<{ receipt_id: number; code_display: string; status: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    setView('form');
    setResult(null);
  }, [open]);

  const { data: branches } = useQuery({
    queryKey: ['branches', 'receivable', po.company_id],
    queryFn: () =>
      apiClient.get<ReceiptBranch[]>(
        `/v_branches?company_id=eq.${po.company_id}&is_active=is.true&order=name`,
      ),
    enabled: open,
    staleTime: 5 * 60 * 1000,
  });

  const eligible = useMemo(
    () => (branches ?? []).filter(b => !['EXTERNAL', 'DEAL_PARTNER'].includes(b.branch_type)),
    [branches],
  );

  const [branchId, setBranchId] = useState<number | null>(null);
  const [error, setError] = useState('');

  // Pre-select the user's branch if it's eligible for this PO's company
  useEffect(() => {
    if (!open) return;
    setError('');
    const userBranchEligible = user?.branch_id && eligible.find(b => b.id === user.branch_id);
    setBranchId(userBranchEligible ? user.branch_id! : eligible[0]?.id ?? null);
  }, [open, eligible, user?.branch_id]);

  const mutation = useMutation({
    mutationFn: () =>
      apiClient.rpc<{ receipt_id: number; code_display: string; status: string }>('fn_receipt_create', {
        p_po_id: po.po_id,
        p_branch_id: branchId,
      }),
    onSuccess: (data) => {
      setResult(data);
      setView('done');
      // Invalidate receiving + PO caches so list/detail reflect the new draft.
      queryClient.invalidateQueries({ queryKey: ['receipts'] });
      queryClient.invalidateQueries({ queryKey: ['receipt-detail'] });
      queryClient.invalidateQueries({ queryKey: ['po-detail'] });
      queryClient.invalidateQueries({ queryKey: ['purchase-orders'] });
      queryClient.invalidateQueries({ queryKey: ['po-receipts', po.po_id] });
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

  const branchOptions = useMemo(
    () => eligible.map(b => ({ value: String(b.id), label: b.name })),
    [eligible],
  );

  const canSubmit = !!branchId && !mutation.isPending;
  const branchName = useMemo(() => branches?.find(b => b.id === branchId)?.name ?? '', [branches, branchId]);

  return (
    <Modal open={open} onClose={onClose} maxWidth="28rem" width="100%">
      <div className="flex flex-col overflow-hidden">
        <div className="modal-header">
          <h2 className="modal-title">
            {view === 'done'
              ? t('po.createReceiptDoneTitle', { defaultValue: 'Receipt created' })
              : t('po.createReceipt')}
          </h2>
          <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Close">&times;</button>
        </div>
        {view === 'done' && result && (
          <ActionDoneView
            headline={t('po.createReceiptDoneHeadline', { defaultValue: 'Receipt created' })}
            contractCode={result.code_display}
            tone="success"
            detailRows={[
              { label: t('po.poRef', { defaultValue: 'PO' }), value: codeDisplay(po.code_display, po.po_no) },
              { label: t('po.receiveBranch', { defaultValue: 'Receive at branch' }), value: branchName },
              { label: t('po.status', { defaultValue: 'Status' }), value: result.status },
            ]}
            secondaryAction={{
              label: t('po.openReceipt', { defaultValue: 'Open receipt' }),
              onClick: () => {
                onClose();
                navigate(`/admin/inventory/receiving/${result.receipt_id}`);
              },
              endIcon: <ExternalLink size={12} />,
            }}
            onClose={onClose}
          />
        )}
        {view === 'form' && <>
        <div className="modal-content">
          <p className="text-sm text-subtle mb-4">{t('po.createReceiptIntro')}</p>

          {error && (
            <div className="alert alert-danger mb-4 animate-pop-in">
              <XCircle size={16} />
              <span>{error}</span>
            </div>
          )}
          <div className="mb-4 px-3 py-2.5 rounded-md bg-surface border border-line">
            <div className="text-[11px] uppercase tracking-wider text-subtle mb-1">{t('po.receivingFor')}</div>
            <div className="font-medium text-sm">{codeDisplay(po.code_display, po.po_no)}</div>
            {po.supplier_name && <div className="text-xs text-subtle">{po.supplier_name}</div>}
            <div className="text-xs text-subtle">
              {po.c_total_lines} {t('po.lines')} · {fmtNum(po.c_total_qty)} pcs · {fmtCurrency(po.c_total_amount)}
            </div>
          </div>

          <div className="form-grid">
            <div className="flex flex-col">
              <label className="form-label">{t('po.receiveBranch')} *</label>
              <Select
                options={branchOptions}
                value={branchId !== null ? String(branchId) : null}
                onChange={(v) => setBranchId(v ? Number(v) : null)}
                placeholder={t('po.selectBranch')}
                searchable
              />
              <div className="text-xs text-subtle mt-1">{t('po.receiveBranchHint')}</div>
              {eligible.length === 0 && branches && (
                <div className="text-xs text-danger mt-1">{t('po.noEligibleBranch')}</div>
              )}
            </div>
          </div>

          <div className="alert alert-info mt-4">
            <span className="text-xs">{t('po.createReceiptNextSteps')}</span>
          </div>
        </div>
        <div className="modal-footer">
          <Button variant="outline" onClick={onClose} disabled={mutation.isPending}>
            {t('common.cancel')}
          </Button>
          <Button color="primary" onClick={() => mutation.mutate()} disabled={!canSubmit}>
            {mutation.isPending ? t('common.saving') : t('po.createReceiptConfirm')}
          </Button>
        </div>
        </>}
      </div>
    </Modal>
  );
}
