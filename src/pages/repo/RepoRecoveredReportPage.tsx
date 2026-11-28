// รายงานยึดเครื่อง — the รายงานเปิดสัญญา look for recoveries: a month of daily
// bars, the month total, and the month's recoveries listed under the chart.
// Click a bar → that day's list; click it again (or "ทั้งเดือน") → the month.
// Clicking a row opens the job's repo detail beside the report.
// Spec: UI_FEEDBACK/2026-11-28_IMPLEMENT_repo_recovered_menu_and_report_1806.md §5
//
// The chart and the list always carry the same filters (p_mine, p_company_id).
// The month total is month_total of the first monthly row; the list's count is
// its total_rows. Nothing is counted or summed on screen.

import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, DataTable, MobileHeader, PageNav, PageNavPanel, Tooltip } from 'tsp-form';
import { ArrowLeft, ArrowRightFromLine, BarChart3, X } from 'lucide-react';
import { DateTime } from '../../components/DateTime';
import { FilterBar, type FilterBarItem } from '../../components/FilterBar';
import { MonthPicker } from '../../components/MonthPicker';
import { OpenedMetricStrip, monthStartIso } from '../../components/ContractsOpenedChart';
import { RepoDetailPanel } from './RepoDetailPanel';
import { invalidateRepoQueries } from './repoApi';
import {
  fetchRepoRecoveredList, fetchRepoRecoveredMonthly, monthEndIso, recoveredKeys, type RepoRecoveredRow,
} from './repoRecoveredApi';
import { RepoRecoveredChart } from './RepoRecoveredChart';
import { CompanyPicker, MineSwitch, RecoveredErrorBand, RecoveredRowView } from './RepoRecoveredParts';
import { useMineSwitch, useRecoveredLookups, useRefreshOnLeave } from './repoRecoveredHelpers';

const BASE = '/admin/repo/recovery-report';

export function RepoRecoveredReportPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { contractId: contractIdParam } = useParams();
  const selectedId = contractIdParam ? Number(contractIdParam) : null;

  const { summaryQ, companiesQ } = useRecoveredLookups();
  const companies = companiesQ.data ?? [];
  const { mine, setMine } = useMineSwitch(summaryQ.data, summaryQ.isError);

  const [month, setMonth] = useState<Date>(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [companyId, setCompanyId] = useState<number | null>(null);
  const [pickedDay, setPickedDay] = useState<string | null>(null);
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState(50);

  const monthIso = monthStartIso(month);
  const monthEnd = monthEndIso(monthIso);
  const filter = { mine: mine === true, companyId };

  const monthlyQ = useQuery({
    queryKey: [...recoveredKeys.monthly, monthIso, filter],
    queryFn: () => fetchRepoRecoveredMonthly(monthIso, filter),
    enabled: mine !== null,
    staleTime: 0,
    placeholderData: keepPreviousData,
  });
  const days = monthlyQ.data ?? [];
  const first = days[0];

  const listFilter = { ...filter, dateFrom: pickedDay ?? monthIso, dateTo: pickedDay ?? monthEnd };
  const listQ = useQuery({
    queryKey: [...recoveredKeys.list, listFilter, pageIndex, pageSize],
    queryFn: () => fetchRepoRecoveredList(listFilter, pageSize, pageIndex * pageSize),
    enabled: mine !== null,
    staleTime: 0,
    placeholderData: keepPreviousData,
  });
  const rows = listQ.data?.rows ?? [];
  const listTotal = listQ.data?.total ?? 0;

  const refreshList = () => queryClient.invalidateQueries({ queryKey: recoveredKeys.list });
  useRefreshOnLeave(selectedId, refreshList);

  // Any filter change shows the whole month again, from the first page.
  const resetView = () => { setPickedDay(null); setPageIndex(0); };
  const pickDay = (day: string) => {
    setPickedDay((cur) => (cur === day ? null : day));
    setPageIndex(0);
  };

  const cells = [
    { key: 'month', label: t('repo.recoveredReport.monthTotal'), value: first ? String(first.month_total) : '—' },
    // "Of which mine" only adds something when the list isn't already only mine.
    ...(mine === false
      ? [{ key: 'mine', label: t('repo.recoveredReport.monthMine'), value: first ? String(first.month_mine_total) : '—' }]
      : []),
  ];
  const monthEmpty = !!first && first.month_total === 0;

  const filterItems: FilterBarItem[] = [
    { key: 'mine', width: 150, priority: 30, node: <MineSwitch mine={mine} onChange={(v) => { setMine(v); resetView(); }} /> },
    ...(companies.length > 1 ? [{
      key: 'company', width: 208, priority: 20,
      node: (
        <div style={{ width: 208 }}>
          <CompanyPicker companies={companies} value={companyId} mine={mine} onChange={(v) => { setCompanyId(v); resetView(); }} />
        </div>
      ),
    }] : []),
  ];

  const selectRow = (id: number, goTo?: (p: string) => void) => {
    navigate(`${BASE}/${id}`);
    goTo?.('detail');
  };
  const closeDetail = () => navigate(BASE);

  const selectedRow = rows.find((r) => r.contract_id === selectedId) ?? null;
  const detailTitle = selectedRow?.contract_code_display ?? t('repo.recoveredReport.title');

  return (
    <PageNav panels={['report', 'detail']} defaultPanel={selectedId ? 'detail' : undefined} className="h-dvh overflow-hidden">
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
                {isRoot ? t('repo.recoveredReport.title') : detailTitle}
              </div>
              <div className="mobile-header-end w-nav" />
            </MobileHeader>
          )}

          <div className={isMobile ? 'pagenav-panels' : 'flex flex-1 min-h-0'}>
            <PageNavPanel id="report" className={isMobile ? '' : 'flex-1 min-w-0 min-h-0 flex flex-col'}>
              {!isMobile && (
                <div className="flex-none px-4 pt-2.5 pb-1">
                  <h1 className="heading-2 whitespace-nowrap">{t('repo.recoveredReport.title')}</h1>
                </div>
              )}
              <FilterBar
                className="flex-none px-4 py-2 border-b border-line"
                leading={<MonthPicker value={month} onChange={(d) => { setMonth(d); resetView(); }} lang={i18n.language} />}
                leadingMinWidth={200}
                leadingMaxWidth={224}
                items={filterItems}
                activeCount={companyId != null ? 1 : 0}
              />
              <div className="flex-none">
                <OpenedMetricStrip cells={cells} />
              </div>

              <div className="flex-1 min-h-0 overflow-auto better-scroll p-4">
                <div className="max-w-5xl mx-auto flex flex-col gap-3">
                  {monthlyQ.isError ? (
                    <RecoveredErrorBand error={monthlyQ.error} onRetry={() => monthlyQ.refetch()} />
                  ) : (
                    <div className={`h-[300px] ${monthlyQ.isFetching ? 'opacity-60 transition-opacity' : 'transition-opacity'}`}>
                      <RepoRecoveredChart days={days} pickedDay={pickedDay} onPickDay={pickDay} />
                    </div>
                  )}
                  {monthEmpty && (
                    <div className="flex items-center justify-center gap-2 text-sm text-subtler">
                      <BarChart3 size={16} strokeWidth={1.5} />
                      {t('repo.recoveredReport.monthEmpty')}
                    </div>
                  )}

                  {/* What the list under the chart is showing, and the way back to the month. */}
                  <div className="flex items-center gap-2 flex-wrap min-h-7">
                    <span className="text-sm font-medium">
                      {pickedDay ? <DateTime value={pickedDay} showTime={false} /> : t('repo.recoveredReport.wholeMonth')}
                    </span>
                    {listQ.data && (
                      <span className="text-sm text-subtle">{t('repo.recoveredReport.listCount', { count: listTotal })}</span>
                    )}
                    {pickedDay && (
                      <Button size="xs" variant="outline" className="ml-auto" onClick={() => { setPickedDay(null); setPageIndex(0); }}>
                        {t('repo.recoveredReport.showWholeMonth')}
                      </Button>
                    )}
                  </div>

                  {listQ.isError && <RecoveredErrorBand error={listQ.error} onRetry={() => listQ.refetch()} />}

                  <DataTable<RepoRecoveredRow>
                    data={rows}
                    outlined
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
                    rowCount={listTotal}
                    onPageChange={({ pageIndex: pi, pageSize: ps }) => { setPageIndex(ps !== pageSize ? 0 : pi); setPageSize(ps); }}
                    className={listQ.isFetching ? 'opacity-60 transition-opacity' : 'transition-opacity'}
                    noResults={
                      <div className="p-6 text-center text-subtler text-sm">
                        {listQ.isLoading || mine === null
                          ? '—'
                          : pickedDay ? t('repo.recoveredReport.dayEmpty') : t('repo.recoveredReport.monthEmpty')}
                      </div>
                    }
                  />
                </div>
              </div>
            </PageNavPanel>

            {/* The repo detail opens beside the report on a wide screen (hidden until a
                row is picked, so the chart keeps the width), and as the next panel on a phone. */}
            <PageNavPanel
              id="detail"
              className={isMobile ? '' : selectedId ? 'w-[30rem] xl:w-[34rem] shrink-0 border-l border-line min-h-0 flex flex-col' : 'hidden'}
            >
              {selectedId ? (
                <>
                  {!isMobile && (
                    <div className="flex-none flex justify-end px-2 pt-1.5">
                      <Tooltip content={t('common.close')} placement="left">
                        <Button variant="ghost" size="sm" startIcon={<X />} aria-label={t('common.close')} onClick={closeDetail} />
                      </Tooltip>
                    </div>
                  )}
                  <RepoDetailPanel
                    key={selectedId}
                    contractId={selectedId}
                    isMobile={isMobile}
                    onChanged={() => invalidateRepoQueries(queryClient)}
                  />
                </>
              ) : null}
            </PageNavPanel>
          </div>
        </>
      )}
    </PageNav>
  );
}
