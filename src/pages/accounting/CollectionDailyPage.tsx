import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Alert, Badge, Button, MobileHeader, PageNav, PageNavPanel, PopOver, Select } from 'tsp-form';
import {
  AlertTriangle, ArrowRightFromLine, BarChart3, CalendarDays, Info, ListChecks, Lock, RefreshCw,
} from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { fmtCurrency } from '../../lib/format';
import { useAuth } from '../../contexts/AuthContext';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { MonthPicker } from '../../components/MonthPicker';
import { DateTime } from '../../components/DateTime';
import { OpenedMetricStrip, monthStartIso, type DayHoliday, type OpenedMetricCell } from '../../components/ContractsOpenedChart';
import { CollectionDailyChart, CollectionDayTip, CollectionLegend, CollectionStrip } from '../../components/CollectionDailyChart';
import { CollectionDailyCalendar } from '../../components/CollectionDailyCalendar';
import { CollectionDayListPanel } from './CollectionDayListPanel';
import type { CollectionContext } from '../collections/useCollectionContext';
import {
  ACTION_GROUPS, GROUP_CODES, GROUP_COLOR, HOLDER_FILTERS, holderParam,
  type CollectionDaily, type CollectionDay, type CollectionFigures, type GroupCode, type HolderFilter,
} from './collectionDailyTypes';
import { Baht } from '../../components/Baht';

/* ───────────────────────────────────────────────────────────────────────────
 * บัญชี → เก็บค่างวด(รายวัน) — one month of instalments by due day: how much
 * was due, how much came in, and where the rest stands (slip waiting,
 * promised, broken, no promise, not due yet). Bars ⇄ calendar like
 * รายงานเปิดสัญญา; click a day → its contracts (CollectionDayListPanel).
 *
 * One call of fn_installments_collection_daily feeds the bars, the calendar,
 * the today card and the hovers; switching view never calls again (§6).
 * Every number is the RPC's — the page adds, subtracts and divides nothing.
 * "Today" is the RPC's `today`, not the device clock.
 * Month / branch / day / group / page / holder live in the URL so the back
 * button from a contract lands on the same list.
 * Holder filter (mig 1863): ทั้งหมด · ของฉัน · ยังไม่มีคนถือ, sent as p_holder to
 * BOTH RPCs so bars, calendar, groups and list agree. "ของฉัน" shows only for
 * fn_my_collection_context().has_book — never by role. The pick is kept per
 * user on this device (a filter once followed people across logins).
 * Spec: UI_FEEDBACK/2026-12-01_IMPLEMENT_collection_daily_1857.md
 *       UI_FEEDBACK/2026-12-02_IMPLEMENT_collection_today_card_holder_filter_1863.md
 * ─────────────────────────────────────────────────────────────────────────── */

type ReportView = 'bars' | 'calendar';
const VIEW_KEY = 'collectionDaily.view';
const DEFAULT_PAGE_SIZE = 100;

function readView(): ReportView {
  // §5.1 — the calendar first; the last view is remembered on this device.
  try { return localStorage.getItem(VIEW_KEY) === 'bars' ? 'bars' : 'calendar'; } catch { return 'calendar'; }
}

interface HolidayRow { id: number; company_id: number; company_name: string; holiday_date: string; description: string }

function monthFromParam(v: string | null): Date {
  const m = v?.match(/^(\d{4})-(\d{2})$/);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, 1);
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1);
}

function isNoPermission(err: unknown): boolean {
  return err instanceof ApiError
    && (err.code === 'CORE.AUTH.PERMISSION_DENIED' || err.httpStatus === 403 || err.code === '42501');
}

export function CollectionDailyPage() {
  const { t, i18n } = useTranslation();
  const { user, isFundCompany, isDealPartner } = useAuth();
  const [params, setParams] = useSearchParams();
  const isTouch = useMediaQuery('(hover: none)');
  const isNarrow = useMediaQuery('(max-width: 1023px)');

  const month = monthFromParam(params.get('m'));
  const monthIso = monthStartIso(month);
  const branchId = params.get('b') ?? '';
  const openDay = params.get('d');
  const dayBranch = /^\d+$/.test(params.get('db') ?? '') ? params.get('db')! : '';
  const group = (GROUP_CODES as readonly string[]).includes(params.get('g') ?? '') ? params.get('g') as GroupCode : '';
  const pageIndex = Math.max(0, Number(params.get('p') ?? 0) || 0);
  const pageSize = [50, 100, 200].includes(Number(params.get('ps'))) ? Number(params.get('ps')) : DEFAULT_PAGE_SIZE;
  const holder: HolderFilter = (HOLDER_FILTERS as readonly string[]).includes(params.get('h') ?? '') ? params.get('h') as HolderFilter : '';
  const holderKey = user ? `collectionDaily.holder.${user.user_id}` : null;

  /** Change URL state in place (no history entry per click). */
  const patch = (next: Record<string, string | null>) => {
    setParams(prev => {
      const p = new URLSearchParams(prev);
      for (const [k, v] of Object.entries(next)) {
        if (v == null || v === '') p.delete(k); else p.set(k, v);
      }
      return p;
    }, { replace: true });
  };

  // No `h` in the address → this user's last pick on this device (§3.3).
  const holderRestored = useRef(false);
  useEffect(() => {
    if (holderRestored.current || !holderKey) return;
    holderRestored.current = true;
    if (params.has('h')) return;
    let saved: string | null = null;
    try { saved = localStorage.getItem(holderKey); } catch { /* private mode */ }
    if (saved && (HOLDER_FILTERS as readonly string[]).includes(saved)) patch({ h: saved });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [holderKey]);
  const setHolder = (h: HolderFilter) => {
    if (holderKey) { try { localStorage.setItem(holderKey, h); } catch { /* private mode */ } }
    patch({ h: h || null, p: null });
  };
  // has_book decides the "ของฉัน" button — the same cached call the menu uses.
  const { data: collectionCtx } = useQuery({
    queryKey: ['my-collection-context'],
    queryFn: async () => {
      const rows = await apiClient.rpc<CollectionContext[]>('fn_my_collection_context', {});
      return rows[0] ?? null;
    },
    enabled: !!user && !isDealPartner,
  });
  const hasBook = collectionCtx?.has_book === true;

  const [view, setView] = useState<ReportView>(readView);
  useEffect(() => {
    try { localStorage.setItem(VIEW_KEY, view); } catch { /* private mode */ }
  }, [view]);
  // Touch, bars view: a tap selects the day; its card + "ดูรายสัญญา" show below.
  const [touchDay, setTouchDay] = useState<string | null>(null);

  const q = useQuery({
    queryKey: ['collection-daily', monthIso, branchId, holder],
    queryFn: () => apiClient.rpc<CollectionDaily>('fn_installments_collection_daily', {
      p_month: monthIso,
      p_company_id: null,
      p_branch_id: branchId ? Number(branchId) : null,
      p_holder: holderParam(holder),
    }),
    // Back from a contract (a promise made, a slip approved): read again so
    // the figures match the list, which also reads again (§6).
    staleTime: 0,
    refetchOnMount: 'always',
    placeholderData: (prev) => prev,
    // A deal-partner shop may not see this at all (§2) — the database refuses
    // it anyway, so the page does not ask.
    enabled: !isDealPartner,
  });
  const data = q.data && q.data.month === monthIso && (q.data.holder ?? null) === holderParam(holder) ? q.data : undefined;

  // A remembered branch the caller may no longer open → clear it and ask once
  // more for all branches (§7). Any other refusal is shown as "no permission".
  const clearedBranch = useRef(false);
  useEffect(() => {
    if (q.isError && isNoPermission(q.error) && branchId && !clearedBranch.current) {
      clearedBranch.current = true;
      patch({ b: null, d: null, db: null, g: null, p: null });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.isError, q.error, branchId]);

  // Company holidays for the calendar — labels only, never a figure.
  const monthEndIso = useMemo(() => {
    const end = new Date(month.getFullYear(), month.getMonth() + 1, 0);
    return `${monthIso.slice(0, 8)}${String(end.getDate()).padStart(2, '0')}`;
  }, [month, monthIso]);
  const { data: holidayRows = [] } = useQuery({
    queryKey: ['company-holidays', monthIso],
    queryFn: () => apiClient.get<HolidayRow[]>(
      `/v_company_holidays?holiday_date=gte.${monthIso}&holiday_date=lte.${monthEndIso}&order=holiday_date`,
    ),
    // A deal-partner shop gets no page at all — not even the holiday labels.
    enabled: view === 'calendar' && !isDealPartner,
  });
  const pickedCompanyId = branchId ? data?.branches.find(b => String(b.branch_id) === branchId)?.company_id : undefined;
  const holidaysByDay = useMemo(() => {
    const map = new Map<string, DayHoliday[]>();
    for (const h of holidayRows) {
      if (pickedCompanyId != null && h.company_id !== pickedCompanyId) continue;
      const day = h.holiday_date.slice(0, 10);
      const item = { company_name: h.company_name, description: h.description };
      const list = map.get(day);
      if (list) list.push(item); else map.set(day, [item]);
    }
    return map;
  }, [holidayRows, pickedCompanyId]);
  const showHolidayCompany = new Set(holidayRows.map(h => h.company_id)).size > 1 && pickedCompanyId == null;

  const branches = data?.branches ?? [];
  const showBranches = !branchId && branches.length > 1;
  const branchWord = isFundCompany ? 'shop' : 'branch';
  const todayRow = data?.days.find(d => d.is_today);
  // The open list stays open while the user flips months (to compare, then
  // come back), so its day may sit in another month than the one shown. Its
  // figures then come from that month's call — same key, so it is the cached
  // one when the user has just been there.
  // While the list slides away on a narrow screen it keeps showing the day it
  // had, instead of going blank mid-animation.
  const lastOpenDay = useRef(openDay);
  if (openDay) lastOpenDay.current = openDay;
  const shownDay = openDay ?? lastOpenDay.current;
  const openMonthIso = shownDay ? `${shownDay.slice(0, 8)}01` : null;
  const openMonthQ = useQuery({
    queryKey: ['collection-daily', openMonthIso, branchId, holder],
    queryFn: () => apiClient.rpc<CollectionDaily>('fn_installments_collection_daily', {
      p_month: openMonthIso,
      p_company_id: null,
      p_branch_id: branchId ? Number(branchId) : null,
      p_holder: holderParam(holder),
    }),
    staleTime: 0,
    enabled: !isDealPartner && !!openMonthIso && openMonthIso !== monthIso,
  });
  const openMonthData = openMonthIso === monthIso ? data : openMonthQ.data;
  const openDayRow = shownDay ? openMonthData?.days.find(d => d.day === shownDay) : undefined;

  const openList = (day: string) => {
    setTouchDay(null);
    patch({ d: day, db: null, g: null, p: null });
  };
  const onDayClick = (d: CollectionDay) => {
    if (isTouch && view === 'bars') setTouchDay(d.day);
    else openList(d.day);
  };
  const touchRow = touchDay ? data?.days.find(d => d.day === touchDay) : undefined;

  const monthPicker = (
    <MonthPicker
      value={month}
      onChange={(m) => { setTouchDay(null); patch({ m: monthStartIso(m).slice(0, 7) }); }}
      lang={i18n.language}
    />
  );

  const branchPicker = branches.length > 1 && (
    <Select
      options={branches.map(b => ({ value: String(b.branch_id), label: b.branch_name }))}
      value={branchId || null}
      onChange={(v) => { clearedBranch.current = false; patch({ b: (v as string) ?? '', db: null, p: null }); }}
      placeholder={t(`collectionDaily.all_${branchWord}`)}
      size="sm"
      clearable
      showChevron
    />
  );

  const viewSwitch = (
    <div className="btn-group">
      <Button
        size="sm"
        variant={view === 'calendar' ? 'solid' : 'outline'}
        color={view === 'calendar' ? 'primary' : 'default'}
        startIcon={<CalendarDays />}
        onClick={() => setView('calendar')}
        aria-pressed={view === 'calendar'}
      >
        <span className="max-sm:hidden">{t('contractsOpened.viewCalendar')}</span>
      </Button>
      <Button
        size="sm"
        variant={view === 'bars' ? 'solid' : 'outline'}
        color={view === 'bars' ? 'primary' : 'default'}
        startIcon={<BarChart3 />}
        onClick={() => setView('bars')}
        aria-pressed={view === 'bars'}
      >
        <span className="max-sm:hidden">{t('contractsOpened.viewBars')}</span>
      </Button>
    </div>
  );

  // ทั้งหมด · ของฉัน · ยังไม่มีคนถือ (§3.2). "ของฉัน" only with a book of one's
  // own — or when the address already asks for it, so the empty notice can say why.
  const holderOptions: HolderFilter[] = ['', ...(hasBook || holder === 'mine' ? ['mine' as const] : []), 'unassigned'];
  const holderSwitch = (
    <div className="btn-group" data-testid="collection-holder-filter">
      {holderOptions.map(h => (
        <Button
          key={h || 'all'}
          size="sm"
          variant={holder === h ? 'solid' : 'outline'}
          color={holder === h ? 'primary' : 'default'}
          onClick={() => setHolder(h)}
          aria-pressed={holder === h}
          data-holder={h || 'all'}
        >
          {t(`collectionDaily.holder.${h || 'all'}`)}
        </Button>
      ))}
    </div>
  );
  const holderNote = holder === 'mine' && collectionCtx != null && !hasBook ? (
    <Alert
      color="info"
      data-testid="collection-holder-no-book"
      icon={<Info />}
      actions={<Button size="sm" variant="outline" onClick={() => setHolder('')}>{t('collectionDaily.holder.showAll')}</Button>}
    >
      {t('collectionDaily.holder.noBook')}
    </Alert>
  ) : holder === 'unassigned' ? (
    <div className="text-xs text-subtle" data-testid="collection-holder-hint">{t('collectionDaily.holder.unassignedHint')}</div>
  ) : null;

  const refreshButton = (
    <Button size="sm" variant="ghost" startIcon={<RefreshCw />} onClick={() => q.refetch()} aria-label={t('collectionDaily.refresh')} />
  );

  const listOpen = !!openDay;
  // No right to this page: only the title and the notice. Pickers, view switch
  // and refresh would do nothing and suggest figures are coming.
  const denied = isDealPartner || (q.isError && !data && isNoPermission(q.error));
  const listPanel = shownDay && (
    <CollectionDayListPanel
      day={shownDay}
      dayInfo={openDayRow}
      branchId={branchId}
      holder={holder}
      showBranches={showBranches}
      dayBranch={dayBranch}
      group={group}
      pageIndex={pageIndex}
      pageSize={pageSize}
      isMobile={isNarrow}
      onDayBranch={(id) => patch({ db: id || null, g: null, p: null })}
      onGroup={(g) => patch({ g, p: null })}
      onPage={(pi, ps) => patch({ p: pi ? String(pi) : null, ps: ps !== DEFAULT_PAGE_SIZE ? String(ps) : null })}
      onClose={() => patch({ d: null, db: null, g: null, p: null })}
    />
  );

  return (
    // Two panels (report → day list). Wide screens show them side by side;
    // below 1024px the list slides over the report like every other PageNav
    // page. Which panel shows is the URL's `d`, so the panel and the address
    // never disagree.
    <PageNav
      panels={['report', 'list']}
      activePanel={openDay ? 'list' : 'report'}
      mobileBreakpoint={1024}
      className="h-dvh overflow-hidden"
    >
      {({ isMobile }) => (
        <>
          <MobileHeader className="mobile-header-bordered md:hidden">
            <div className="mobile-header-start">
              <button
                className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current"
                aria-label="Open menu"
                onClick={() => window.dispatchEvent(new CustomEvent('sidemenu:open'))}
              >
                <ArrowRightFromLine size={18} />
              </button>
            </div>
            <div className="mobile-header-title mobile-header-title-truncate">{t('collectionDaily.title')}</div>
            <div className="mobile-header-end w-nav" />
          </MobileHeader>

          <div className={isMobile ? 'pagenav-panels flex-1 min-h-0' : 'flex flex-1 min-h-0'}>
            <PageNavPanel id="report" className="flex-1 min-w-0 min-h-0 flex flex-col" mobileClassName="flex flex-col">
              {/* Desktop header */}
              <div className="flex-none px-4 py-2.5 border-b border-line flex flex-col gap-2 max-md:hidden">
                <div className="flex items-center gap-2">
                  <h1 className="heading-2 whitespace-nowrap">{t('collectionDaily.title')}</h1>
                  {!denied && <DefinitionsInfo />}
                </div>
                {!denied && (
                  <div className="flex items-center gap-3 flex-wrap">
                    <div style={{ width: '13rem' }}>{monthPicker}</div>
                    {branchPicker && <div style={{ width: '14rem' }}>{branchPicker}</div>}
                    {holderSwitch}
                    {viewSwitch}
                    {refreshButton}
                  </div>
                )}
              </div>

              {/* Mobile pickers */}
              {!denied && (
                <div className="flex-none p-2 border-b border-line flex items-center gap-2 md:hidden">
                  <div className="flex-1 min-w-0">{monthPicker}</div>
                  {branchPicker && <div className="flex-1 min-w-0">{branchPicker}</div>}
                  <div className="shrink-0">{viewSwitch}</div>
                  <DefinitionsInfo />
                </div>
              )}
              {!denied && (
                <div className="flex-none px-2 pb-2 border-b border-line md:hidden overflow-x-auto">{holderSwitch}</div>
              )}

                <div className={`flex-1 min-w-0 overflow-auto better-scroll ${q.isFetching && data ? 'opacity-60 transition-opacity' : 'transition-opacity'}`}>
                  {(isDealPartner || (q.isError && !data)) ? (
                    <div className="p-4 max-w-3xl mx-auto">
                      {isDealPartner || isNoPermission(q.error) ? (
                        <div className="alert alert-warning" data-testid="collection-daily-denied">
                          <Lock size={16} />
                          <div>{t('collectionDaily.noPermission')}</div>
                        </div>
                      ) : (
                        <Alert
                          color="danger"
                          data-testid="collection-daily-error"
                          icon={<AlertTriangle />}
                          actions={<Button size="sm" variant="outline" onClick={() => q.refetch()}>{t('collectionDaily.retry')}</Button>}
                        >
                          {translateApiError(q.error, t)}
                        </Alert>
                      )}
                    </div>
                  ) : !data ? (
                    <div className="p-8 text-center text-subtle text-sm">{t('common.loading')}</div>
                  ) : (
                    <div className="flex flex-col">
                      <MonthStrip data={data} />
                      <div className="p-3 sm:p-4 flex flex-col gap-3 max-w-6xl w-full mx-auto">
                        {holderNote}
                        {todayRow && <TodayCard day={todayRow} onOpen={() => openList(todayRow.day)} />}
                        <CollectionLegend totals={data.totals} />
                        {view === 'calendar' ? (
                          <CollectionDailyCalendar
                            month={month}
                            days={data.days}
                            holidaysByDay={holidaysByDay}
                            showCompany={showHolidayCompany}
                            selectedDay={openDay}
                            onDayClick={onDayClick}
                          />
                        ) : (
                          <>
                            <div className="h-[380px]">
                              <CollectionDailyChart days={data.days} onDayClick={onDayClick} isTouch={isTouch} />
                            </div>
                            {touchRow && (
                              <div className="rounded-md border border-line p-3 text-xs flex flex-col gap-2" data-testid="collection-touch-day">
                                <CollectionDayTip day={touchRow} />
                                <Button size="sm" color="primary" startIcon={<ListChecks />} onClick={() => openList(touchRow.day)} className="self-start">
                                  {t('collectionDaily.viewContracts')}
                                </Button>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  )}
                </div>
            </PageNavPanel>
            <PageNavPanel
              id="list"
              className={listOpen ? 'w-[24rem] max-w-[45%] shrink-0 border-l border-line min-h-0' : 'hidden'}
            >
              {listPanel}
            </PageNavPanel>
          </div>
        </>
      )}
    </PageNav>
  );
}

/** Month figures — "ถึงวันนี้" leads, "ทั้งเดือน" under it (§5.3): counting
 *  instalments not yet due would make the % look low. A month that has not
 *  started has no `to_date` → "ทั้งเดือน" only. */
function MonthStrip({ data }: { data: CollectionDaily }) {
  const { t } = useTranslation();
  const main = data.to_date ?? data.totals;
  const scope = data.to_date ? t('collectionDaily.toDate') : t('collectionDaily.wholeMonth');
  const sub = (f: (x: CollectionFigures) => string) => data.to_date ? `${t('collectionDaily.wholeMonth')} ${f(data.totals)}` : undefined;
  const pct = (x: CollectionFigures) => (x.collection_pct == null ? '-' : `${x.collection_pct}%`);
  const cells: OpenedMetricCell[] = [
    {
      key: 'contracts',
      label: `${t('collectionDaily.contractsPaidLabel')} · ${scope}`,
      value: `${main.contracts_paid}/${main.contracts_due} ${t('collectionDaily.contractsUnit')}`,
      hint: sub(x => `${x.contracts_paid}/${x.contracts_due}`),
    },
    {
      key: 'expected',
      label: `${t('collectionDaily.expected')} · ${scope}`,
      value: <Baht value={main.expected_total} />,
      hint: sub(x => `฿${fmtCurrency(x.expected_total)}`),
    },
    {
      key: 'collected',
      label: `${t('collectionDaily.collected')} · ${scope}`,
      value: <Baht value={main.collected_total} />,
      hint: sub(x => `฿${fmtCurrency(x.collected_total)}`),
      badge: <Badge size="xs" color="success" variant="outline">{pct(main)}</Badge>,
    },
  ];
  return (
    <div className="flex-none">
      <OpenedMetricStrip cells={cells} oneRow />
    </div>
  );
}

/** §5.2 — today only: due / paid contracts, the three amounts, and how many
 *  instalments sit in each group a collector acts on. */
function TodayCard({ day, onOpen }: { day: CollectionDay; onOpen: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="rounded-md border-2 border-primary p-3 flex flex-col gap-2" data-testid="collection-today-card">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="font-semibold text-sm">{t('collectionDaily.today')}</span>
        <span className="text-xs text-subtle"><DateTime value={day.day} showTime={false} /></span>
        <div className="flex-1" />
        <Button size="sm" color="primary" startIcon={<ListChecks />} onClick={onOpen} disabled={day.expected_total === 0}>
          {t('collectionDaily.viewContracts')}
        </Button>
      </div>
      {day.expected_total === 0 ? (
        <div className="text-sm text-subtle">{t('collectionDaily.noDueToday')}</div>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-x-4 gap-y-1.5 text-sm tabular-nums">
            <Fig label={t('collectionDaily.contractsDue')} value={`${day.contracts_due} ${t('collectionDaily.contractsUnit')}`} />
            <Fig label={t('collectionDaily.contractsPaid')} value={`${day.contracts_paid} ${t('collectionDaily.contractsUnit')}`} />
            <Fig label={t('collectionDaily.expected')} value={<Baht value={day.expected_total} />} />
            <Fig label={t('collectionDaily.collected')} value={<Baht value={day.collected_total} />} sub={day.collection_pct == null ? '-' : `${day.collection_pct}%`} />
            <Fig label={t('collectionDaily.unpaidToday')} value={<Baht value={day.outstanding_total} />} />
          </div>
          <CollectionStrip figures={day} />
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-subtle">
            {ACTION_GROUPS.map(g => (
              <span key={g} className="inline-flex items-center gap-1.5 tabular-nums">
                <span className="w-2 h-2 rounded-full" style={{ background: GROUP_COLOR[g] }} />
                {t(`collectionDaily.group.${g}`)} <span className="font-semibold text-fg">{day.groups[g]?.installments ?? 0}</span>
              </span>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function Fig({ label, value, sub }: { label: string; value: ReactNode; sub?: string }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-subtle truncate">{label}</div>
      <div className="font-semibold">
        {value}
        {sub && <span className="ml-1.5 text-xs font-normal text-subtle">{sub}</span>}
      </div>
    </div>
  );
}

/** ℹ️ — the three definitions the work order requires on screen (§3). */
function DefinitionsInfo() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <PopOver
      isOpen={open}
      onClose={() => setOpen(false)}
      placement="bottom"
      align="start"
      maxWidth="24rem"
      trigger={
        <Button size="sm" variant="ghost" className="btn-icon-sm" startIcon={<Info />} onClick={() => setOpen(o => !o)} aria-label={t('collectionDaily.definitionsTitle')} />
      }
    >
      <div className="p-3 text-xs flex flex-col gap-2 leading-relaxed">
        <div className="font-semibold text-sm">{t('collectionDaily.definitionsTitle')}</div>
        <p>{t('collectionDaily.defDueDay')}</p>
        <p>{t('collectionDaily.defLate')}</p>
        <p>{t('collectionDaily.defNoFee')}</p>
      </div>
    </PopOver>
  );
}
