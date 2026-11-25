import { useState, useEffect, useMemo, useRef } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { Trans, useTranslation } from 'react-i18next';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { PageNav, PageNavPanel, MobileHeader, Badge, Select, Button, PopOver, DataTable } from 'tsp-form';
import { ArrowLeft, ArrowRightFromLine, Unlink, Phone, SlidersHorizontal, Smartphone, UserRound } from 'lucide-react';
import { apiClient } from '../../lib/api';
import { SearchInput } from '../../components/SearchInput';
import { useAuth } from '../../contexts/AuthContext';
import { useNavCounts } from '../../hooks/useNavCounts';
import { defaultScopeFor, scopeQuery } from '../../lib/scope';
import { fmtCurrency, formatTel } from '../../lib/format';
import { ContractDetailPanel } from './ContractDetailPanel';
import { ContractDetailSlot } from './ContractDetailSlot';
import type { DeviceUnboundRow } from './deviceUnbound';

interface Branch {
  id: number;
  name: string;
}

const BRANCH_ROLES = ['BRANCH_STAFF', 'BRANCH_MANAGER'];

const SELECT = [
  'id', 'code', 'code_display', 'branch_name', 'state', 'customer_name', 'customer_tel',
  'activated_at', 'unbound_at', 'unbound_days', 'unbind_reason', 'unbound_by_name', 'old_device_code',
  'c_overdue_count', 'c_overdue_amount', 'c_late_fee_balance',
].join(',');

// Contracts whose device was taken off after the opening day and that have no
// new device yet (UI_FEEDBACK 2026-11-25 IMPLEMENT device_unbound_menu). Only
// staff know whether it is a swap or a return, so rows state facts and nothing
// else — no "should terminate" label, no one-way button. Both ways out (bind a
// new device · terminate) are the contract's own buttons in the panel on the
// right.
export function DeviceUnboundPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user, isDealPartner } = useAuth();
  const { deviceUnboundCount } = useNavCounts();
  const { contractId: contractIdParam } = useParams<{ contractId?: string }>();
  const selectedId = contractIdParam ? Number(contractIdParam) : null;

  const isBranchUser = BRANCH_ROLES.includes(user?.role_code ?? '');
  const defaultBranchId = isBranchUser && user?.branch_id ? user.branch_id : null;
  const scope = useMemo(() => defaultScopeFor(user), [user]);

  const [filterBranchId, setFilterBranchId] = useState<number | null>(defaultBranchId);
  const [keyword, setKeyword] = useState('');
  const [debouncedKeyword, setDebouncedKeyword] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState(15);

  const extraFilterCount = isBranchUser ? 0 : (filterBranchId ? 1 : 0);

  const setSelectedId = (id: number | null) => {
    navigate(id ? `/admin/contracts/device-unbound/${id}` : '/admin/contracts/device-unbound', { replace: true });
  };

  useEffect(() => { setPageIndex(0); }, [filterBranchId, debouncedKeyword]);

  const { data: branches } = useQuery({
    queryKey: ['branches'],
    queryFn: () => apiClient.get<Branch[]>('/v_branches?order=name&is_active=is.true'),
    enabled: !isBranchUser,
    staleTime: 5 * 60 * 1000,
  });

  const branchOptions = useMemo(
    () => (branches ?? []).map(b => ({ value: String(b.id), label: b.name })),
    [branches],
  );

  // Unbound longest first. The view fences rows to the caller's scope; the
  // branch filter narrows further, same as the pending-pairing page.
  const { data: listData, isFetching, refetch } = useQuery({
    queryKey: ['device-unbound', filterBranchId, debouncedKeyword, scope, pageIndex, pageSize],
    queryFn: () => {
      let url = `/v_contracts_device_unbound?select=${SELECT}&order=unbound_at.asc,id.asc`;
      url += filterBranchId ? `&branch_id=eq.${filterBranchId}` : scopeQuery(scope);
      // `code` has no dashes, `code_display` has them — try both.
      if (debouncedKeyword) {
        const raw = debouncedKeyword.replace(/[%,()*]/g, '');
        const bare = raw.replace(/[\s-]/g, '');
        const parts = [
          `code_display.ilike.*${raw}*`,
          `customer_name.ilike.*${raw}*`,
          `customer_tel.ilike.*${raw}*`,
          `old_device_code.ilike.*${raw}*`,
        ];
        if (bare) parts.push(`code.ilike.*${bare}*`);
        url += `&or=(${parts.join(',')})`;
      }
      return apiClient.getPaginated<DeviceUnboundRow>(url, { page: pageIndex + 1, pageSize });
    },
    placeholderData: keepPreviousData,
  });

  // The counter moves (counters:* event) on every bind / unbind / state change
  // — re-read the rows then. Overdue and late-fee changes move no counter; the
  // default refetch on returning to the tab covers those.
  const lastCount = useRef(deviceUnboundCount);
  useEffect(() => {
    if (lastCount.current === deviceUnboundCount) return;
    lastCount.current = deviceUnboundCount;
    void refetch();
  }, [deviceUnboundCount, refetch]);

  const list = listData?.data ?? [];
  const totalCount = listData?.totalCount ?? 0;
  const selectedRow = list.find(r => r.id === selectedId) ?? null;

  // Shops have no such menu (their counters carry no key; they have their own
  // device-return flow).
  if (isDealPartner) return <Navigate to="/admin/contracts/todo" replace />;

  return (
    <PageNav panels={['list', 'detail']} defaultPanel={selectedId ? 'detail' : undefined} className="h-dvh overflow-hidden">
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
                {isRoot ? t('nav.deviceUnbound') : (selectedRow?.code_display ?? selectedRow?.code ?? '')}
              </div>
              <div className="mobile-header-end w-nav" />
            </MobileHeader>
          )}

          {!isMobile && (
            <div className="flex-none px-4 py-2.5 border-b border-line flex items-center gap-4 min-w-0">
              <h1 className="heading-2 shrink-0">{t('nav.deviceUnbound')}</h1>
              <span className="text-sm text-subtle truncate">{t('deviceUnbound.subtitle')}</span>
            </div>
          )}

          <div className={isMobile ? 'pagenav-panels' : 'flex flex-1 min-h-0'}>
            <PageNavPanel id="list" className={isMobile ? '' : 'w-1/2 xl:w-5/12 border-r border-line flex flex-col'}>
              {isMobile && (
                <div className="flex-none px-4 pt-2 text-xs text-subtle">{t('deviceUnbound.subtitle')}</div>
              )}
              <div className="flex-none p-2 border-b border-line">
                <div className="flex items-center gap-2">
                  <div className="flex-1 min-w-0">
                    <SearchInput
                      value={keyword}
                      onChange={setKeyword}
                      onDebouncedChange={setDebouncedKeyword}
                      placeholder={t('deviceUnbound.searchPlaceholder')}
                      size="sm"
                      className="w-full"
                    />
                  </div>
                  {!isBranchUser && (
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
                              startIcon={<SlidersHorizontal />}
                              aria-label={t('common.filters')}
                              onClick={() => setFilterOpen(!filterOpen)}
                            />
                            {extraFilterCount > 0 && (
                              <Badge size="xs" color="primary" className="absolute -top-1 -right-1 pointer-events-none">
                                {extraFilterCount}
                              </Badge>
                            )}
                          </div>
                        }
                      >
                        <div className="flex flex-col gap-3 p-3">
                          <div className="text-xs font-medium text-subtle uppercase tracking-wide">{t('common.filters')}</div>
                          <Select
                            options={branchOptions}
                            value={filterBranchId !== null ? String(filterBranchId) : null}
                            onChange={(val) => setFilterBranchId(val ? Number(val as string) : null)}
                            placeholder={t('contract.allBranches')}
                            size="sm"
                            showChevron
                            clearable
                          />
                        </div>
                      </PopOver>
                    </div>
                  )}
                </div>
              </div>

              <DataTable<DeviceUnboundRow>
                data={list}
                getRowProps={(row) => ({
                  'data-state': selectedId === row.original.id ? 'selected' : undefined,
                })}
                enableKeyboardNav={!isMobile}
                onRowActivate={row => setSelectedId(row.original.id)}
                renderRow={(row) => (
                  <DeviceUnboundRowView
                    r={row.original}
                    showBranch={!isBranchUser}
                    onClick={() => { setSelectedId(row.original.id); if (isMobile) goTo('detail'); }}
                  />
                )}
                enablePagination
                pageIndex={pageIndex}
                pageSize={pageSize}
                pageSizeOptions={[15, 25, 50]}
                rowCount={totalCount}
                onPageChange={({ pageIndex: pi, pageSize: ps }) => { setPageIndex(pi); setPageSize(ps); }}
                className={`flex-1 min-h-0 panel-datatable transition-opacity ${isFetching ? 'opacity-60' : ''}`}
                noResults={
                  <div className="p-8 text-center text-subtler">
                    {debouncedKeyword ? t('deviceUnbound.emptyFiltered') : t('deviceUnbound.empty')}
                  </div>
                }
              />
            </PageNavPanel>

            <ContractDetailSlot isMobile={isMobile} hasSelection={selectedId != null} emptyIcon={Unlink}>
              {selectedId && <ContractDetailPanel contractId={selectedId} isMobile={isMobile} />}
            </ContractDetailSlot>
          </div>
        </>
      )}
    </PageNav>
  );
}

function DeviceUnboundRowView({ r, showBranch, onClick }: { r: DeviceUnboundRow; showBranch: boolean; onClick: () => void }) {
  const { t } = useTranslation();
  const overdueCount = r.c_overdue_count ?? 0;
  const overdueAmount = r.c_overdue_amount ?? 0;
  const lateFee = r.c_late_fee_balance ?? 0;

  return (
    <button
      type="button"
      className="w-full text-left px-4 py-2.5 flex items-start gap-3 transition-colors cursor-pointer bg-transparent border-none text-current"
      onClick={onClick}
    >
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-semibold text-sm truncate">{r.code_display ?? r.code}</span>
          {r.state !== 'ACTIVE' && (
            <Badge size="xs" className="shrink-0">{t(`contract.state_${r.state}`, { defaultValue: r.state })}</Badge>
          )}
        </div>
        {/* Name and number differ in size: line them up on the text baseline,
            and centre the icon on the number it labels (not on the line). */}
        <div className="flex items-baseline gap-2 min-w-0 mt-0.5">
          <span className="text-sm truncate">{r.customer_name ?? t('contract.noCustomer')}</span>
          {r.customer_tel && (
            <span className="inline-flex items-baseline gap-1 shrink-0 tabular-nums text-xs text-subtle">
              <Phone size={11} className="self-center" />
              <span>{formatTel(r.customer_tel)}</span>
            </span>
          )}
        </div>
        {/* The reason the staffer typed, as typed. */}
        <div className="text-xs mt-1 truncate">
          <span className="text-subtle">{t('deviceUnbound.reason')}: </span>
          <span className="font-medium">{r.unbind_reason?.trim() || '—'}</span>
        </div>
        <div className="flex items-center gap-3 mt-1 text-xs text-subtle min-w-0 flex-wrap">
          {showBranch && r.branch_name && <span className="truncate">{r.branch_name}</span>}
          <span className="inline-flex items-center gap-1 shrink-0 text-info-fg">
            <Smartphone size={11} />{r.old_device_code ?? '—'}
          </span>
          <span className="inline-flex items-center gap-1 shrink-0">
            <UserRound size={11} />{r.unbound_by_name ?? '—'}
          </span>
          {overdueCount > 0 && (
            <span className="shrink-0 tabular-nums">
              <Trans
                i18nKey="deviceUnbound.overdue"
                count={overdueCount}
                values={{ amount: fmtCurrency(overdueAmount) }}
                components={{ n: <span className="font-semibold text-danger-fg" /> }}
              />
            </span>
          )}
          {lateFee > 0 && (
            <span className="shrink-0 tabular-nums">
              <Trans
                i18nKey="deviceUnbound.lateFee"
                values={{ amount: fmtCurrency(lateFee) }}
                components={{ n: <span className="font-semibold text-danger-fg" /> }}
              />
            </span>
          )}
        </div>
      </div>
      <div className="text-right shrink-0 text-sm font-semibold tabular-nums text-warning-fg">
        {r.unbound_days != null ? t('deviceUnbound.unboundDays', { count: r.unbound_days }) : '—'}
      </div>
    </button>
  );
}
