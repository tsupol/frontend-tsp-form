import { useState, useEffect, useMemo } from 'react';
import type { ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { PageNav, PageNavPanel, MobileHeader, Badge, Select, Button, DataTable, PopOver } from 'tsp-form';
import { useAuth } from '../../contexts/AuthContext';
import { ArrowLeft, ArrowRightFromLine, SlidersHorizontal, Plus, Archive, SearchCheck } from 'lucide-react';
import { apiClient } from '../../lib/api';
import { DateTime } from '../../components/DateTime';
import { fmtCurrency } from '../../lib/format';
import { getStateColor, getStateLabel, stateOptions, productName } from './contractUtils';
import { ContractDetailPanel } from './ContractDetailPanel';
import { ContractDetailSlot } from './ContractDetailSlot';
import { OwnerBadge } from '../../components/OwnerBadge';
import type { OwnerType } from '../../lib/ownerTypes';
import { SearchInput } from '../../components/SearchInput';
import { PaySignal, type PaySignalFields } from '../../components/paySignal/PaySignal';
import { HomePin } from '../../components/homePin/HomePin';
import { FieldFindMark, type FieldFindMarkFields } from '../../components/fieldFind/FieldFindMark';
import { useDropMissingPick } from '../../lib/stagePick';

// ── Types ────────────────────────────────────────────────────────────────────

export interface ContractSearchResult extends PaySignalFields, FieldFindMarkFields {
  id: number;
  code: string;
  code_display: string | null;
  state: string;
  branch_id: number;
  branch_name: string;
  device_id: number | null;
  device_primary_identifier: string | null;
  device_serial: string | null;
  device_imei: string | null;
  asset_code: string | null;
  device_code_display: string | null;
  customer_id: number | null;
  customer_name: string | null;
  customer_tel: string | null;
  first_name: string | null;
  last_name: string | null;
  model_name: string | null;
  variant_name: string | null;
  product_display_name: string | null;
  commercial_model: string | null;
  term_months: number | null;
  agreed_price: number | null;
  down_payment: number | null;
  installment_amount: number | null;
  paid_count: number | null;
  total_paid: number | null;
  outstanding_amount: number | null;
  next_due_date: string | null;
  next_due_amount: number | null;
  overdue_count: number | null;
  overdue_amount: number | null;
  late_fee_balance: number | null;
  last_payment_date: string | null;
  total_installments: number | null;
  close_reason: string | null;
  owner_type: string | null;
  owner_id: number | null;
  owner_name: string | null;
  is_my_branch: boolean;
  is_device_deposited?: boolean;
  /** The home pin (UI 185) and whether this user may open its map (WO 2071 / 2072). */
  home_known?: boolean;
  can_view_location?: boolean;
  created_at: string;
  /** Why this row matched the keyword (mig 1481). Null when browsing without a
   *  keyword, absent on rows read by id. */
  match?: ContractSearchMatch | null;
}

type MatchReason = 'CONTRACT' | 'DEVICE' | 'FORMER_DEVICE' | 'TARGET_DEVICE' | 'CUSTOMER' | 'CO_LESSEE';

interface ContractSearchMatch {
  reason: MatchReason;
  prio: number;
  mode: string;
  asset_code_display?: string | null;
}

const DEVICE_REASONS: MatchReason[] = ['DEVICE', 'FORMER_DEVICE', 'TARGET_DEVICE'];

interface SearchResponse {
  page: number;
  count: number;
  states_filter: string[] | null;
  has_more: boolean;
  per_page: number;
  contracts: ContractSearchResult[];
}

interface Branch {
  id: number;
  name: string;
}

interface Props {
  /** Page title (mobile header, desktop heading). */
  title: string;
  /** URL prefix for selection deep-link, e.g. '/admin/contracts/search'. */
  routePrefix: string;
  /** State filter passed to fn_contract_search.p_states. null = all states. */
  states: string[] | null;
  /** Optional slot above the keyword filter row — e.g. scope tabs. */
  headerSlot?: ReactNode;
  /** Hide the state filter pill in the expandable filters row (when scope tabs cover it). */
  showStateFilter?: boolean;
  /** Optional "New contract" button in the desktop header. */
  showNewButton?: boolean;
  /** Override the right-hand cell in each list row (default: installment amount + paid/total). */
  renderRowRight?: (contract: ContractSearchResult) => ReactNode;
  /** Empty-state label override. */
  emptyMessage?: string;
  /** Contracts the state filter returns but this list must not show. */
  hideIds?: number[];
  /** Contracts this list must also show though their state is outside `states`
   *  (a short, known set — they are read by id and put first). */
  extraIds?: number[];
  /** Fires whenever the visible contracts change — lets pages do their own
   *  per-row enrichment queries (e.g. fetch open bills for pending-payment). */
  onContractsChange?: (contracts: ContractSearchResult[]) => void;
}

export function ContractListPane({
  title,
  routePrefix,
  states,
  headerSlot,
  showStateFilter = true,
  showNewButton = false,
  renderRowRight,
  emptyMessage,
  hideIds,
  extraIds,
  onContractsChange,
}: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user, isDealPartner } = useAuth();

  const isBranchUser = ['BRANCH_STAFF', 'BRANCH_MANAGER'].includes(user?.role_code ?? '');
  const defaultBranchId = isBranchUser && user?.branch_id ? user.branch_id : null;

  const [keyword, setKeyword] = useState('');
  const [debouncedKeyword, setDebouncedKeyword] = useState('');
  const [filterState, setFilterState] = useState<string | null>(null);
  const [filterBranchId, setFilterBranchId] = useState<number | null>(defaultBranchId);
  const [filterOpen, setFilterOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const { contractId: contractIdParam } = useParams<{ contractId?: string }>();
  const selectedId = contractIdParam ? Number(contractIdParam) : null;

  const setSelectedId = (id: number | null) => {
    if (id) navigate(`${routePrefix}/${id}`, { replace: true });
    else navigate(routePrefix, { replace: true });
  };

  // Debounce + floor both live in SearchInput. A keyword under the floor never
  // reaches the RPC — it would come back as "recent contracts" dressed up as
  // search results. Clearing the box drops back to the unfiltered list.

  // Reset page on filter change
  useEffect(() => { setPage(1); }, [states, debouncedKeyword, filterState, filterBranchId]);

  // Branch lookup
  const { data: branches } = useQuery({
    queryKey: ['branches'],
    queryFn: () => apiClient.get<Branch[]>('/v_branches?order=name&is_active=is.true'),
    staleTime: 5 * 60 * 1000,
  });

  const branchOptions = useMemo(() => {
    if (!branches) return [];
    return branches.map(b => ({ value: String(b.id), label: b.name }));
  }, [branches]);

  // Contract search — supports multi-word keywords (e.g. "firstname lastname")
  // by firing parallel queries per word and intersecting by contract id.
  // Single-word uses server pagination; multi-word falls back to client-side
  // pagination over the intersection of up to 200 matches per word.
  const keywordWords = useMemo(
    () => debouncedKeyword.split(/\s+/).filter(Boolean),
    [debouncedKeyword]
  );
  const isMultiWord = keywordWords.length > 1;

  const { data: searchData, isFetching } = useQuery({
    queryKey: ['contract-search', states, debouncedKeyword, filterState, filterBranchId, page, pageSize, isMultiWord],
    queryFn: async (): Promise<SearchResponse> => {
      // filterState (if set) narrows further within the pane's fixed `states`.
      // If the pane has fixed states, the picked filter must be one of them.
      const p_states = filterState ? [filterState] : states;

      const baseParams: Record<string, unknown> = {
        ...(p_states ? { p_states } : {}),
        ...(filterBranchId != null ? { p_branch_id: filterBranchId } : {}),
      };

      if (!isMultiWord) {
        const params = {
          ...baseParams,
          p_page: page,
          p_per_page: pageSize,
          ...(debouncedKeyword ? { p_keyword: debouncedKeyword } : {}),
        };
        return apiClient.rpc<SearchResponse>('fn_contract_search', params);
      }

      const FETCH_LIMIT = 200;
      const results = await Promise.all(
        keywordWords.map(word =>
          apiClient.rpc<SearchResponse>('fn_contract_search', {
            ...baseParams,
            p_keyword: word,
            p_page: 1,
            p_per_page: FETCH_LIMIT,
          })
        )
      );

      const [first, ...rest] = results;
      const idSets = rest.map(r => new Set(r.contracts.map(c => c.id)));
      const intersected = first.contracts.filter(c => idSets.every(s => s.has(c.id)));

      const start = (page - 1) * pageSize;
      const paged = intersected.slice(start, start + pageSize);

      return {
        page,
        per_page: pageSize,
        count: intersected.length,
        states_filter: p_states ?? null,
        has_more: start + pageSize < intersected.length,
        contracts: paged,
      };
    },
    placeholderData: keepPreviousData,
  });

  // Extra contracts, read by id. The search RPC filters by state only, so a
  // list that follows something else (a paper still to be signed) names them.
  const extraKey = [...(extraIds ?? [])].sort((a, b) => a - b).join(',');
  const { data: extraRows } = useQuery({
    queryKey: ['contract-search', 'extra', extraKey],
    queryFn: () => apiClient.get<ContractSearchResult[]>(`/v_contract_detail?id=in.(${extraKey})&order=id.desc`),
    enabled: extraKey !== '',
    placeholderData: keepPreviousData,
  });

  const { contracts, totalCount } = useMemo(() => {
    const all = searchData?.contracts ?? [];
    const shown = hideIds?.length ? all.filter(c => !hideIds.includes(c.id)) : all;
    const kw = debouncedKeyword.toLowerCase();
    const extra = (extraKey === '' ? [] : extraRows ?? [])
      .filter(c => !shown.some(s => s.id === c.id))
      .filter(c => !filterBranchId || c.branch_id === filterBranchId)
      .filter(c => !kw || keywordWords.every(w =>
        `${c.code_display ?? ''} ${c.code ?? ''} ${c.customer_name ?? ''}`.toLowerCase().includes(w.toLowerCase())));
    return {
      // First page only: the extras are few and are the ones to act on.
      contracts: page === 1 ? [...extra, ...shown] : shown,
      totalCount: (searchData?.count ?? 0) - (all.length - shown.length) + extra.length,
    };
  }, [searchData, hideIds, extraRows, extraKey, debouncedKeyword, keywordWords, filterBranchId, page]);

  useDropMissingPick(selectedId, contracts.map(c => c.id), !!searchData && !isFetching, () => setSelectedId(null));

  useEffect(() => {
    onContractsChange?.(contracts);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contracts]);

  // Optionally narrow the state-filter dropdown to the pane's allowed states.
  const stateFilterOptions = useMemo(() => {
    const all = stateOptions(t);
    if (!states || states.length === 0) return all;
    const allowed = new Set(states);
    return all.filter(o => allowed.has(o.value));
  }, [states, t]);

  const extraFilterCount = [filterState, filterBranchId].filter(Boolean).length;

  const defaultRowRight = (contract: ContractSearchResult) => {
    if ((contract.state === 'DRAFT' || contract.state === 'SAVING') && (contract.total_paid ?? 0) > 0) {
      return (
        <div className="text-info tabular-nums">
          <span className="text-xs font-normal">{t('contract.saved')} </span>
          <span className="text-sm font-medium">{fmtCurrency(contract.total_paid ?? 0)}</span>
        </div>
      );
    }
    return (
      <>
        {contract.installment_amount != null && (
          <div className="text-sm font-medium tabular-nums">{fmtCurrency(contract.installment_amount)}</div>
        )}
        {contract.paid_count != null && contract.total_installments != null && (
          <div className="text-xs text-subtle tabular-nums">
            {contract.paid_count}/{contract.total_installments}
          </div>
        )}
      </>
    );
  };

  const rowRight = renderRowRight ?? defaultRowRight;

  return (
    <PageNav panels={['list', 'detail']} defaultPanel={selectedId ? 'detail' : 'list'} className="h-dvh overflow-hidden">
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
                  <button className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current" onClick={() => { setSelectedId(null); goBack(); }}>
                    <ArrowLeft size={20} />
                  </button>
                )}
              </div>
              <div className="mobile-header-title mobile-header-title-truncate">
                {isRoot ? title : (contracts.find(c => c.id === selectedId)?.code_display ?? contracts.find(c => c.id === selectedId)?.code ?? '')}
              </div>
              <div className="mobile-header-end w-12" />
            </MobileHeader>
          )}

          {!isMobile && (
            <div className="flex-none px-4 py-2.5 border-b border-line flex items-center gap-4">
              <h1 className="heading-2 shrink-0">{title}</h1>
              {showNewButton && (
                <div className="ml-auto">
                  <Button size="sm" color="primary" onClick={() => navigate('/admin/contracts/new')} startIcon={<Plus size={14} />}>
                    {t(isDealPartner ? 'nav.shopNewContract' : 'wizard.newContract')}
                  </Button>
                </div>
              )}
            </div>
          )}

          <div className={isMobile ? 'pagenav-panels' : 'flex flex-1 min-h-0'}>
            <PageNavPanel id="list" className={isMobile ? '' : 'w-5/12 xl:w-4/12 border-r border-line flex flex-col'}>
              {headerSlot}

              {/* Filters — search + sliders dropdown for state/branch */}
              <div className="flex-none p-2 border-b border-line">
                <div className="flex items-center gap-2">
                  <div className="flex-1 min-w-0">
                    <SearchInput
                      value={keyword}
                      onChange={setKeyword}
                      onDebouncedChange={setDebouncedKeyword}
                      placeholder={t('contract.searchPlaceholder')}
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
                        {showStateFilter && (
                          <Select
                            options={stateFilterOptions}
                            value={filterState}
                            onChange={(val) => setFilterState((val as string) || null)}
                            placeholder={t('contract.allStates')}
                            size="sm"
                            showChevron
                            clearable
                          />
                        )}
                        <Select
                          options={branchOptions}
                          value={filterBranchId !== null ? String(filterBranchId) : null}
                          onChange={(val) => setFilterBranchId(val ? Number(val) : null)}
                          placeholder={t('contract.allBranches')}
                          size="sm"
                          showChevron
                          clearable
                        />
                      </div>
                    </PopOver>
                  </div>
                </div>
              </div>

              {/* Contract list — DataTable owns row dividers, selected state,
                  pagination and (desktop) arrow-key navigation. `page` here is
                  1-based for the RPC; DataTable's pageIndex is 0-based. */}
              <DataTable<ContractSearchResult>
                data={contracts}
                getRowProps={(row) => ({
                  'data-state': row.original.id === selectedId ? 'selected' : undefined,
                })}
                // Click the rail, then Arrow keys walk the contracts and the
                // detail panel follows. Desktop only — on mobile each keypress
                // would fire goTo('detail').
                enableKeyboardNav={!isMobile}
                onRowActivate={(row) => setSelectedId(row.original.id)}
                renderRow={(row) => {
                  const contract = row.original;
                  const open = () => { setSelectedId(contract.id); if (isMobile) goTo('detail'); };
                  // A div acting as the button: the home pin inside is a real button,
                  // and a <button> can't contain another (same as DunningTargetsPage).
                  return (
                    <div
                      role="button"
                      tabIndex={0}
                      className="w-full text-left px-4 py-2.5 flex items-center gap-3 transition-colors cursor-pointer"
                      onClick={open}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget) return;
                        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
                      }}
                    >
                      {/* Pay signal (UI 180), the row's first column so a list of
                          them reads as one column; absent key = nothing drawn. */}
                      <PaySignal row={contract} interactive={false} />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="entity-code text-small truncate">{contract.code_display ?? contract.code}</span>
                          <Badge size="xs" color={getStateColor(contract.state)}>
                            {getStateLabel(contract.state, t)}
                          </Badge>
                          {contract.is_device_deposited && (
                            <Badge size="xs" color="warning" className="shrink-0" startIcon={<Archive size={10} />}>
                              {t('contract.deposit_chip', { defaultValue: 'Device deposited' })}
                            </Badge>
                          )}
                        </div>
                        {/* Home pin and radar (WO 2071) end this line, not the code's: beside the code they
                            cut it to "CT-2612…" at 1280 (measured). The product name gives way instead.
                            -my-1: their button box is taller than the line and would grow the row. */}
                        <div className="flex items-center text-xs text-subtle mt-1 min-w-0">
                          <span className="truncate min-w-0">
                            {contract.customer_name ?? t('contract.noCustomer')}
                            {(() => {
                              const product = productName(contract.product_display_name) ?? contract.variant_name ?? contract.model_name;
                              return product ? ` · ${product}` : '';
                            })()}
                          </span>
                          <span className="flex items-center shrink-0 -my-1">
                            <HomePin contractId={contract.id} known={contract.home_known} canView={contract.can_view_location} size={16} />
                            <FieldFindMark row={contract} />
                          </span>
                        </div>
                        {contract.match && (
                          <div className="flex items-center gap-1 mt-1 text-xs text-info-fg min-w-0">
                            <SearchCheck size={12} className="shrink-0" />
                            <span className="truncate">
                              {t('contract.matchReason.label')}: {t(`contract.matchReason.${contract.match.reason}`, { defaultValue: contract.match.reason })}
                              {DEVICE_REASONS.includes(contract.match.reason) && contract.match.asset_code_display
                                ? ` ${contract.match.asset_code_display}`
                                : ''}
                            </span>
                          </div>
                        )}
                        {/* Narrow rail: the branch gives way (truncates); the owner
                            badge and "ค้าง N งวด" keep one line each. */}
                        <div className="flex items-center gap-3 mt-1 text-xs text-subtle min-w-0">
                          <span className="truncate min-w-0">{contract.branch_name}</span>
                          <span className="shrink-0 inline-flex">
                            <OwnerBadge size="xs" ownerType={contract.owner_type as OwnerType | null} ownerName={contract.owner_name} />
                          </span>
                          {contract.overdue_count != null && contract.overdue_count > 0 && (
                            <span className="text-danger font-medium whitespace-nowrap shrink-0">
                              {t('contract.overdueN', { count: contract.overdue_count })}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="text-right shrink-0 self-stretch flex flex-col justify-between">
                        {rowRight(contract)}
                        <div className="text-xs text-subtle"><DateTime value={contract.created_at} showTime={false} /></div>
                      </div>
                    </div>
                  );
                }}
                enablePagination
                pageIndex={page - 1}
                pageSize={pageSize}
                pageSizeOptions={[15, 25, 50]}
                rowCount={totalCount}
                onPageChange={({ pageIndex, pageSize: ps }) => {
                  if (ps !== pageSize) { setPageSize(ps); setPage(1); }
                  else setPage(pageIndex + 1);
                }}
                className={`flex-1 min-h-0 panel-datatable ${isFetching ? 'opacity-60 transition-opacity' : 'transition-opacity'}`}
                noResults={
                  <div className="p-8 text-center text-subtler">{emptyMessage ?? t('common.noData')}</div>
                }
              />
            </PageNavPanel>

            <ContractDetailSlot isMobile={isMobile} hasSelection={selectedId != null}>
              {selectedId && <ContractDetailPanel contractId={selectedId} isMobile={isMobile} />}
            </ContractDetailSlot>
          </div>
        </>
      )}
    </PageNav>
  );
}
