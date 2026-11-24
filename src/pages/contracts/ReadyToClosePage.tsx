import { useState, useEffect, useMemo, useRef } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { PageNav, PageNavPanel, MobileHeader, Badge, Select, Button, PopOver, DataTable } from 'tsp-form';
import { ArrowLeft, ArrowRightFromLine, FileCheck2, Phone, SlidersHorizontal } from 'lucide-react';
import { apiClient } from '../../lib/api';
import { SearchInput } from '../../components/SearchInput';
import { useAuth } from '../../contexts/AuthContext';
import { useNavCounts } from '../../hooks/useNavCounts';
import { defaultScopeFor, scopeQuery } from '../../lib/scope';
import { fmtCurrency, formatTel } from '../../lib/format';
import { ContractDetailPanel } from './ContractDetailPanel';
import { ContractDetailSlot } from './ContractDetailSlot';
import { NEXT_STEPS, nextStepAmount, nextStepColor, type ReadyToCloseRow } from './readyToClose';

interface Branch {
  id: number;
  name: string;
}

const BRANCH_ROLES = ['BRANCH_STAFF', 'BRANCH_MANAGER'];

const SELECT = [
  'id', 'code', 'code_display', 'branch_name', 'customer_name', 'customer_tel',
  'c_late_fee_balance', 'c_saving_balance', 'c_credit_balance', 'c_insurance_balance',
  'recommended_close_reason', 'c_payoff_discount_amount', 'close_blockers', 'next_step',
  'fully_paid_at', 'waiting_days',
].join(',');

// Contracts whose every instalment is paid but that are still ACTIVE, because
// nobody has pressed "paid up" (UI_FEEDBACK 2026-11-24 IMPLEMENT
// ready_to_close_menu_dashboard). Each row says what has to happen before the
// close button goes through — read from next_step, never worked out from the
// balances. The close itself is the contract's own "paid up" button in the
// detail panel on the right.
export function ReadyToClosePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user, isDealPartner } = useAuth();
  const { readyToCloseCount } = useNavCounts();
  const { contractId: contractIdParam } = useParams<{ contractId?: string }>();
  const selectedId = contractIdParam ? Number(contractIdParam) : null;

  const isBranchUser = BRANCH_ROLES.includes(user?.role_code ?? '');
  const defaultBranchId = isBranchUser && user?.branch_id ? user.branch_id : null;
  const scope = useMemo(() => defaultScopeFor(user), [user]);

  const [filterBranchId, setFilterBranchId] = useState<number | null>(defaultBranchId);
  const [nextStep, setNextStep] = useState('');
  const [keyword, setKeyword] = useState('');
  const [debouncedKeyword, setDebouncedKeyword] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState(15);

  // A branch user's own branch is fixed, not a filter they chose.
  const extraFilterCount = [nextStep, isBranchUser ? null : filterBranchId].filter(Boolean).length;

  const setSelectedId = (id: number | null) => {
    navigate(id ? `/admin/contracts/ready-to-close/${id}` : '/admin/contracts/ready-to-close', { replace: true });
  };

  useEffect(() => { setPageIndex(0); }, [filterBranchId, nextStep, debouncedKeyword]);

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

  const nextStepOptions = NEXT_STEPS.map(code => ({ value: code, label: t(`readyToClose.step_${code}`) }));

  // Longest-waiting first (BE's index covers this order). The view fences the
  // rows to the caller's branch/company/holding and report side; the branch
  // filter narrows further, same as the pending-pairing page.
  const { data: listData, isFetching, refetch } = useQuery({
    queryKey: ['ready-to-close', filterBranchId, nextStep, debouncedKeyword, scope, pageIndex, pageSize],
    queryFn: () => {
      let url = `/v_contracts_ready_to_close?select=${SELECT}&order=waiting_days.desc.nullslast,id.asc`;
      url += filterBranchId ? `&branch_id=eq.${filterBranchId}` : scopeQuery(scope);
      if (nextStep) url += `&next_step=eq.${nextStep}`;
      // Same matching as the paused list: `code` has no dashes, `code_display`
      // has them, so a dashed keyword is also tried against `code` stripped.
      if (debouncedKeyword) {
        const raw = debouncedKeyword.replace(/[%,()*]/g, '');
        const bare = raw.replace(/[\s-]/g, '');
        const parts = [
          `code_display.ilike.*${raw}*`,
          `customer_name.ilike.*${raw}*`,
          `customer_tel.ilike.*${raw}*`,
        ];
        if (bare) parts.push(`code.ilike.*${bare}*`);
        url += `&or=(${parts.join(',')})`;
      }
      return apiClient.getPaginated<ReadyToCloseRow>(url, { page: pageIndex + 1, pageSize });
    },
    placeholderData: keepPreviousData,
  });

  // The counter moves (via the counters:* event) when a last instalment is paid
  // or a contract here is closed — re-read the rows then rather than polling.
  // A late-fee or wallet change moves no counter but does change next_step; the
  // default refetch on returning to the tab covers that.
  const lastCount = useRef(readyToCloseCount);
  useEffect(() => {
    if (lastCount.current === readyToCloseCount) return;
    lastCount.current = readyToCloseCount;
    void refetch();
  }, [readyToCloseCount, refetch]);

  const list = listData?.data ?? [];
  const totalCount = listData?.totalCount ?? 0;
  const selectedRow = list.find(r => r.id === selectedId) ?? null;

  // Staff only: the owner asked for this on the operating side, and a shop's
  // counters have no such key. The menu never offers it to a shop.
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
                {isRoot ? t('nav.readyToClose') : (selectedRow?.code_display ?? selectedRow?.code ?? '')}
              </div>
              <div className="mobile-header-end w-nav" />
            </MobileHeader>
          )}

          {!isMobile && (
            <div className="flex-none px-4 py-2.5 border-b border-line flex items-center gap-4 min-w-0">
              <h1 className="heading-2 shrink-0">{t('nav.readyToClose')}</h1>
              <span className="text-sm text-subtle truncate">{t('readyToClose.subtitle')}</span>
            </div>
          )}

          <div className={isMobile ? 'pagenav-panels' : 'flex flex-1 min-h-0'}>
            <PageNavPanel id="list" className={isMobile ? '' : 'w-1/2 xl:w-5/12 border-r border-line flex flex-col'}>
              <div className="flex-none p-2 border-b border-line">
                <div className="flex items-center gap-2">
                  <div className="flex-1 min-w-0">
                    <SearchInput
                      value={keyword}
                      onChange={setKeyword}
                      onDebouncedChange={setDebouncedKeyword}
                      placeholder={t('readyToClose.searchPlaceholder')}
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
                          options={nextStepOptions}
                          value={nextStep || null}
                          onChange={(val) => setNextStep((val as string) ?? '')}
                          placeholder={t('readyToClose.allSteps')}
                          size="sm"
                          showChevron
                          clearable
                          searchable={false}
                        />
                        {!isBranchUser && (
                          <Select
                            options={branchOptions}
                            value={filterBranchId !== null ? String(filterBranchId) : null}
                            onChange={(val) => setFilterBranchId(val ? Number(val as string) : null)}
                            placeholder={t('contract.allBranches')}
                            size="sm"
                            showChevron
                            clearable
                          />
                        )}
                      </div>
                    </PopOver>
                  </div>
                </div>
              </div>

              <DataTable<ReadyToCloseRow>
                data={list}
                getRowProps={(row) => ({
                  'data-state': selectedId === row.original.id ? 'selected' : undefined,
                })}
                enableKeyboardNav={!isMobile}
                onRowActivate={row => setSelectedId(row.original.id)}
                renderRow={(row) => (
                  <ReadyToCloseRowView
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
                    {debouncedKeyword || nextStep ? t('readyToClose.emptyFiltered') : t('readyToClose.empty')}
                  </div>
                }
              />
            </PageNavPanel>

            <ContractDetailSlot isMobile={isMobile} hasSelection={selectedId != null} emptyIcon={FileCheck2}>
              {selectedId && <ContractDetailPanel contractId={selectedId} isMobile={isMobile} />}
            </ContractDetailSlot>
          </div>
        </>
      )}
    </PageNav>
  );
}

function ReadyToCloseRowView({ r, showBranch, onClick }: { r: ReadyToCloseRow; showBranch: boolean; onClick: () => void }) {
  const { t } = useTranslation();
  const amount = nextStepAmount(r);
  const moreSteps = Math.max(0, (r.close_blockers?.length ?? 0) - 1);
  const earlyPayoff = r.recommended_close_reason === 'EARLY_PAYOFF';
  const discount = r.c_payoff_discount_amount ?? 0;

  return (
    <button
      type="button"
      className="w-full text-left px-4 py-2.5 flex items-start gap-3 transition-colors cursor-pointer bg-transparent border-none text-current"
      onClick={onClick}
    >
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="font-medium text-sm truncate">{r.code_display ?? r.code}</span>
          <Badge size="xs" color={nextStepColor(r.next_step)} className="shrink-0" data-next-step={r.next_step}>
            {t(`readyToClose.step_${r.next_step}`, { defaultValue: r.next_step })}
            {amount > 0 && ` ${fmtCurrency(amount)}`}
          </Badge>
          {moreSteps > 0 && (
            <span className="text-xs text-subtle shrink-0">{t('readyToClose.moreSteps', { count: moreSteps })}</span>
          )}
        </div>
        <div className="text-xs text-subtle truncate mt-0.5">
          {r.customer_name ?? t('contract.noCustomer')}
        </div>
        <div className="flex items-center gap-3 mt-1 text-xs text-subtle min-w-0">
          {showBranch && r.branch_name && <span className="truncate">{r.branch_name}</span>}
          {r.customer_tel && (
            <span className="inline-flex items-center gap-1 tabular-nums shrink-0">
              <Phone size={11} />{formatTel(r.customer_tel)}
            </span>
          )}
          {earlyPayoff && (
            <span className="truncate">
              {discount > 0
                ? t('readyToClose.earlyPayoffDiscount', { amount: fmtCurrency(discount) })
                : t('readyToClose.earlyPayoff')}
            </span>
          )}
        </div>
      </div>
      <div className="text-right shrink-0 text-sm font-medium tabular-nums text-subtle">
        {r.waiting_days != null ? t('readyToClose.waitingDays', { count: r.waiting_days }) : '—'}
      </div>
    </button>
  );
}
