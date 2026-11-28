// ยึดสำเร็จแล้ว — every successful recovery the user may see, newest first, with
// the job's repo detail beside it (the same panel the pool opens).
// Spec: UI_FEEDBACK/2026-11-28_IMPLEMENT_repo_recovered_menu_and_report_1806.md §4
//
// Every figure is the RPC's: the cards are fn_repo_recovered_summary (or the picked
// company's fn_repo_recovered_companies row), the rows and their total come from
// fn_repo_recovered_list paged by its own p_limit / p_offset. Nothing is counted,
// summed or filtered here.

import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { DataTable, MobileHeader, PageNav, PageNavPanel, Select } from 'tsp-form';
import { ArrowLeft, ArrowRightFromLine, PackageCheck } from 'lucide-react';
import { FilterBar, type FilterBarItem } from '../../components/FilterBar';
import { OpenedMetricStrip, monthStartIso } from '../../components/ContractsOpenedChart';
import { RepoDetailPanel } from './RepoDetailPanel';
import { invalidateRepoQueries } from './repoApi';
import {
  fetchRepoRecoveredList, monthEndIso, recoveredKeys, type RepoRecoveredRow,
} from './repoRecoveredApi';
import { CompanyPicker, MineSwitch, RecoveredErrorBand, RecoveredRowView } from './RepoRecoveredParts';
import { pickCounts, useMineSwitch, useRecoveredLookups, useRefreshOnLeave } from './repoRecoveredHelpers';

/** Months from the first recovery up to this month (Bangkok), newest first. */
function monthOptions(firstOn: string | null | undefined, lang: string): Array<{ value: string; label: string }> {
  if (!firstOn) return [];
  const locale = lang === 'th' ? 'th-TH' : 'en-GB';
  const todayIso = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });
  let y = Number(todayIso.slice(0, 4));
  let m = Number(todayIso.slice(5, 7));
  const fy = Number(firstOn.slice(0, 4));
  const fm = Number(firstOn.slice(5, 7));
  const out: Array<{ value: string; label: string }> = [];
  while (y > fy || (y === fy && m >= fm)) {
    const d = new Date(y, m - 1, 1);
    out.push({ value: monthStartIso(d), label: d.toLocaleDateString(locale, { month: 'long', year: 'numeric' }) });
    m -= 1;
    if (m === 0) { m = 12; y -= 1; }
  }
  return out;
}

export function RepoRecoveredPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { contractId: contractIdParam } = useParams();
  const selectedId = contractIdParam ? Number(contractIdParam) : null;

  const { summaryQ, companiesQ } = useRecoveredLookups();
  const summary = summaryQ.data;
  const companies = companiesQ.data ?? [];
  const { mine, setMine } = useMineSwitch(summary, summaryQ.isError);

  const [companyId, setCompanyId] = useState<number | null>(null);
  const [month, setMonth] = useState<string>(''); // '' = every month (spec §4 default)
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState(50);

  const filter = {
    mine: mine === true,
    companyId,
    dateFrom: month || null,
    dateTo: month ? monthEndIso(month) : null,
  };
  const listQ = useQuery({
    queryKey: [...recoveredKeys.list, filter, pageIndex, pageSize],
    queryFn: () => fetchRepoRecoveredList(filter, pageSize, pageIndex * pageSize),
    // Wait for the switch's default (it comes from the summary) so the first call
    // already carries the right p_mine.
    enabled: mine !== null,
    staleTime: 0,
    placeholderData: keepPreviousData,
  });
  const rows = listQ.data?.rows ?? [];
  const total = listQ.data?.total ?? 0;

  const refreshList = () => queryClient.invalidateQueries({ queryKey: recoveredKeys.list });
  useRefreshOnLeave(selectedId, refreshList);

  const counts = pickCounts(summary, companies, companyId);
  const cardValue = (all: keyof NonNullable<typeof counts>, own: keyof NonNullable<typeof counts>) =>
    counts ? String(mine ? counts[own] : counts[all]) : '—';
  const cards = [
    { key: 'today', label: t('repo.recovered.cardToday'), value: cardValue('today_count', 'today_mine') },
    { key: 'month', label: t('repo.recovered.cardMonth'), value: cardValue('month_count', 'month_mine') },
    { key: 'all', label: t('repo.recovered.cardAll'), value: cardValue('all_count', 'all_mine') },
  ];

  const months = useMemo(() => monthOptions(summary?.first_recovered_on, i18n.language), [summary?.first_recovered_on, i18n.language]);

  const resetPage = () => setPageIndex(0);

  const filterItems: FilterBarItem[] = [
    ...(companies.length > 1 ? [{
      key: 'company', width: 200, priority: 20,
      node: (
        <div style={{ width: 200 }}>
          <CompanyPicker companies={companies} value={companyId} mine={mine} onChange={(v) => { setCompanyId(v); resetPage(); }} />
        </div>
      ),
    }] : []),
    {
      key: 'month', width: 180, priority: 10,
      node: (
        <div style={{ width: 180 }}>
          <Select
            options={months}
            value={month || null}
            onChange={(v) => { setMonth((v as string) ?? ''); resetPage(); }}
            placeholder={t('repo.recovered.allMonths')}
            size="sm"
            clearable
            showChevron
            searchable={false}
          />
        </div>
      ),
    },
  ];
  const activeFilterCount = (companyId != null ? 1 : 0) + (month ? 1 : 0);

  const selectRow = (id: number, goTo?: (p: string) => void) => {
    navigate(`/admin/repo/recovered/${id}`);
    goTo?.('detail');
  };

  const selectedRow = rows.find((r) => r.contract_id === selectedId) ?? null;
  const detailTitle = selectedRow?.contract_code_display ?? t('repo.recovered.title');

  return (
    <PageNav panels={['list', 'detail']} defaultPanel={selectedId ? 'detail' : undefined} className="h-dvh overflow-hidden">
      {({ isMobile, isRoot, goTo, goBack }) => (
        <>
          {isMobile && (
            <MobileHeader className="mobile-header-bordered">
              <div className="mobile-header-start">
                {isRoot ? (
                  <button className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current" aria-label={t('nav.openMenu')} onClick={() => window.dispatchEvent(new CustomEvent('sidemenu:open'))}>
                    <ArrowRightFromLine size={18} />
                  </button>
                ) : (
                  <button className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current" aria-label={t('common.back')} onClick={goBack}>
                    <ArrowLeft size={20} />
                  </button>
                )}
              </div>
              <div className="mobile-header-title mobile-header-title-truncate">
                {isRoot ? t('repo.recovered.title') : detailTitle}
              </div>
              <div className="mobile-header-end w-nav" />
            </MobileHeader>
          )}

          {!isMobile && (
            <div className="flex-none px-4 py-2.5 border-b border-line flex items-center gap-4">
              <h1 className="heading-2 shrink-0">{t('repo.recovered.title')}</h1>
              <span className="text-sm text-subtle">{t('repo.recovered.count', { count: total })}</span>
            </div>
          )}

          <div className={isMobile ? 'pagenav-panels' : 'flex flex-1 min-h-0'}>
            <PageNavPanel id="list" className={isMobile ? '' : 'w-1/2 xl:w-5/12 border-r border-line flex flex-col'}>
              <div className="flex-none">
                <OpenedMetricStrip cells={cards} size="md" oneRow />
              </div>
              <FilterBar
                className="flex-none p-2 border-b border-line"
                leading={<MineSwitch mine={mine} onChange={(v) => { setMine(v); resetPage(); }} />}
                leadingMinWidth={150}
                leadingMaxWidth={170}
                items={filterItems}
                activeCount={activeFilterCount}
              />

              {listQ.isError && <RecoveredErrorBand error={listQ.error} onRetry={() => listQ.refetch()} />}

              <DataTable<RepoRecoveredRow>
                data={rows}
                // A contract recovered twice has two rows; both open the same detail.
                getRowProps={(row) => ({
                  'data-state': selectedId === row.original.contract_id ? 'selected' : undefined,
                })}
                enableKeyboardNav={!isMobile}
                onRowActivate={(row) => selectRow(row.original.contract_id)}
                renderRow={(row) => (
                  <div
                    key={row.original.recovered_log_id}
                    className="w-full text-left px-4 py-3 cursor-pointer"
                    onClick={() => selectRow(row.original.contract_id, isMobile ? goTo : undefined)}
                  >
                    <RecoveredRowView row={row.original} />
                  </div>
                )}
                enablePagination
                pageIndex={pageIndex}
                pageSize={pageSize}
                pageSizeOptions={[25, 50, 100]}
                rowCount={total}
                onPageChange={({ pageIndex: pi, pageSize: ps }) => { setPageIndex(ps !== pageSize ? 0 : pi); setPageSize(ps); }}
                className={`flex-1 min-h-0 panel-datatable ${listQ.isFetching ? 'opacity-60 transition-opacity' : 'transition-opacity'}`}
                noResults={
                  listQ.isLoading || mine === null
                    ? <div className="p-8 text-center text-subtler">—</div>
                    : <div className="p-8 text-center text-subtler">{t('repo.recovered.empty')}</div>
                }
              />
            </PageNavPanel>

            <PageNavPanel id="detail" className="flex-1 min-w-0 min-h-0 flex flex-col">
              {selectedId ? (
                <RepoDetailPanel
                  key={selectedId}
                  contractId={selectedId}
                  isMobile={isMobile}
                  onChanged={() => invalidateRepoQueries(queryClient)}
                />
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center text-subtler gap-2">
                  <PackageCheck size={32} className="opacity-40" />
                  <div className="text-sm">{t('repo.pool.selectHint')}</div>
                </div>
              )}
            </PageNavPanel>
          </div>
        </>
      )}
    </PageNav>
  );
}
