/* ───────────────────────────────────────────────────────────────────────────
 * nnf-extra/overdue-call: โทรแจ้งค้างชำระ / Auto Overdue Calls. The calls the system makes by
 * itself to customers who are behind: a month as a calendar or bars → a day's contracts with
 * every call of that day → the contract. Read only; nothing is ordered to be called from here.
 * Laid out like เก็บค่างวด(รายวัน). Everything the user picked lives in the address, so coming
 * back from a contract lands on the same list.
 * Spec: UI_SUMMARY/189_OVERDUE_CALL_DAILY.md in nnf (migs 2089 / 2090)
 * ─────────────────────────────────────────────────────────────────────────── */

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { Alert, Button, IconText, MobileHeader, PageNav, PageNavPanel, Select } from 'tsp-form';
import { AlertTriangle, ArrowRightFromLine, BarChart3, CalendarDays, Info, ListChecks, Lock, PhoneCall, RefreshCw } from 'lucide-react';
import { Baht } from '../../../components/Baht';
import { DateTime } from '../../../components/DateTime';
import { InfoHint } from '../../../components/InfoHint';
import { MonthPicker } from '../../../components/MonthPicker';
import { OpenedMetricStrip, monthStartIso, type OpenedMetricCell } from '../../../components/ContractsOpenedChart';
import { useAuth } from '../../../contexts/AuthContext';
import { useMediaQuery } from '../../../hooks/useMediaQuery';
import { ApiError } from '../../../lib/api';
import { translateApiError } from '../../../lib/apiErrors';
import { bangkokTime, toLocalDateStr } from '../../../lib/format';
import { CallBranchTable, CallDayTip, CallLegend, OverdueCallCalendar, OverdueCallChart } from './OverdueCallCharts';
import { OverdueCallDayPanel } from './OverdueCallDayPanel';
import {
  isOutcome, useOverdueCallDaily, useOverdueCallQueue, useRefreshOverdueCalls,
  type CallDay, type CallFigures, type CallQueueToday, type Outcome,
} from './overdueCallApi';

type ReportView = 'bars' | 'calendar';
const VIEW_KEY = 'overdueCall.view';
const PAGE_SIZES = [50, 100, 200];
/** The system's first calls were on 24 Dec 2026; a month before that is empty for that reason. */
const FIRST_DAY = '2026-12-24';

function readView(): ReportView {
  try { return localStorage.getItem(VIEW_KEY) === 'bars' ? 'bars' : 'calendar'; } catch { return 'calendar'; }
}

function monthFromParam(v: string | null): Date {
  const m = v?.match(/^(\d{4})-(\d{2})$/);
  const now = new Date();
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, 1) : new Date(now.getFullYear(), now.getMonth(), 1);
}

const isNoPermission = (e: unknown) =>
  e instanceof ApiError && (e.code === 'CORE.AUTH.PERMISSION_DENIED' || e.httpStatus === 403 || e.code === '42501');
const idParam = (v: string | null) => (/^\d+$/.test(v ?? '') ? v! : '');

export function OverdueCallPage() {
  const { t, i18n } = useTranslation();
  const { isFundCompany } = useAuth();
  const [params, setParams] = useSearchParams();
  const isTouch = useMediaQuery('(hover: none)');
  const isNarrow = useMediaQuery('(max-width: 1023px)');
  const refresh = useRefreshOverdueCalls();

  const month = monthFromParam(params.get('m'));
  const monthIso = monthStartIso(month);
  const scope = { companyId: idParam(params.get('c')), branchId: idParam(params.get('b')) };
  const openDay = /^\d{4}-\d{2}-\d{2}$/.test(params.get('d') ?? '') ? params.get('d') : null;
  const outcome: Outcome | '' = isOutcome(params.get('o')) ? params.get('o') as Outcome : '';
  const pageIndex = Math.max(0, Math.trunc(Number(params.get('p')) || 0));
  const pageSize = PAGE_SIZES.includes(Number(params.get('ps'))) ? Number(params.get('ps')) : PAGE_SIZES[0];
  /** Change the address in place (no history entry per click). */
  const patch = (next: Record<string, string | null>) => setParams(prev => {
    const p = new URLSearchParams(prev);
    for (const [k, v] of Object.entries(next)) if (v) p.set(k, v); else p.delete(k);
    return p;
  }, { replace: true });

  const [view, setView] = useState<ReportView>(readView);
  useEffect(() => { try { localStorage.setItem(VIEW_KEY, view); } catch { /* private mode */ } }, [view]);
  // Touch, bars: a tap selects the day; its figures and a button to its list show below.
  const [touchDay, setTouchDay] = useState<string | null>(null);

  const q = useOverdueCallDaily(monthIso, scope);
  const data = q.data?.month === monthIso ? q.data : undefined;
  const enabled = data?.is_enabled === true;
  // Asked beside the month, so before it answers "today" is this device's; after, the backend's.
  const isThisMonth = (data?.today ?? toLocalDateStr(new Date()) ?? '').slice(0, 7) === monthIso.slice(0, 7);
  const queueQ = useOverdueCallQueue(scope, isThisMonth && data?.is_enabled !== false);
  const queue = isThisMonth && queueQ.data?.is_enabled ? queueQ.data : undefined;

  // A shop or company in the address that this person may not open: drop it and ask once more.
  const cleared = useRef(false);
  useEffect(() => {
    if (q.isError && isNoPermission(q.error) && (scope.branchId || scope.companyId) && !cleared.current) {
      cleared.current = true;
      patch({ b: null, c: null, d: null, db: null, o: null, p: null });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.isError, q.error, scope.branchId, scope.companyId]);

  // The open day stays while the user flips months, so its figures may sit in another month's
  // answer. While the panel slides away on a narrow screen it keeps the day it had.
  const lastOpenDay = useRef(openDay);
  if (openDay) lastOpenDay.current = openDay;
  const shownDay = openDay ?? lastOpenDay.current;
  const shownMonth = shownDay ? `${shownDay.slice(0, 8)}01` : monthIso;
  const otherMonthQ = useOverdueCallDaily(shownMonth, scope, !!openDay && shownMonth !== monthIso);
  const shownDayInfo = (shownMonth === monthIso ? data : otherMonthQ.data)?.days?.find(d => d.day === shownDay);

  const openList = (day: string) => { setTouchDay(null); patch({ d: day, db: null, o: null, p: null }); };
  const onDayClick = (d: CallDay) => { if (isTouch && view === 'bars') setTouchDay(d.day); else openList(d.day); };
  const touchRow = touchDay ? data?.days?.find(d => d.day === touchDay) : undefined;

  const companies = data?.companies ?? [];
  const branches = data?.branches ?? [];
  const pickBranch = (b: string) => { cleared.current = false; patch({ b, db: null, p: null }); };

  const monthPicker = (
    <MonthPicker value={month} onChange={(m) => { setTouchDay(null); patch({ m: monthStartIso(m).slice(0, 7) }); }} lang={i18n.language} />
  );
  // With a company picked the backend answers with that one alone: the picker stays, to clear it.
  const companyPicker = (companies.length > 1 || scope.companyId) && (
    <Select
      options={companies.map(c => ({ value: String(c.company_id), label: c.name }))}
      value={scope.companyId || null}
      onChange={(v) => { cleared.current = false; patch({ c: (v as string) ?? '', b: null, db: null, p: null }); }}
      placeholder={t('overdueCall.allCompanies')}
      size="sm" clearable showChevron
    />
  );
  const branchPicker = (branches.length > 1 || scope.branchId) && (
    <Select
      options={branches.map(b => ({ value: String(b.branch_id), label: b.branch_name }))}
      value={scope.branchId || null}
      onChange={(v) => pickBranch((v as string) ?? '')}
      placeholder={t(`collectionDaily.all_${isFundCompany ? 'shop' : 'branch'}`)}
      size="sm" clearable showChevron
    />
  );
  const viewSwitch = (
    <div className="btn-group">
      {([['calendar', CalendarDays, 'contractsOpened.viewCalendar'], ['bars', BarChart3, 'contractsOpened.viewBars']] as const).map(([v, Icon, label]) => (
        <Button key={v} size="sm" variant={view === v ? 'solid' : 'outline'} color={view === v ? 'primary' : 'default'}
          startIcon={<Icon />} onClick={() => setView(v)} aria-pressed={view === v} aria-label={t(label)}>
          {isNarrow ? undefined : t(label)}
        </Button>
      ))}
    </div>
  );
  const refreshButton = (
    <Button size="sm" variant="ghost" startIcon={<RefreshCw />} onClick={refresh} aria-label={t('collectionDaily.refresh')} />
  );
  const figuresHint = (
    <InfoHint title={t('overdueCall.hint.title')} lines={[t('overdueCall.hint.month'), t('overdueCall.hint.heard'), t('overdueCall.hint.paid')]} />
  );

  const denied = q.isError && !data && isNoPermission(q.error);
  // No use of pickers when there is nothing to pick from: refused, or the company has it off.
  const showTools = !denied && data?.is_enabled !== false;

  return (
    <PageNav panels={['report', 'list']} activePanel={openDay ? 'list' : 'report'} mobileBreakpoint={1024} className="h-dvh overflow-hidden">
      {({ isMobile }) => (
        <>
          <MobileHeader className="mobile-header-bordered md:hidden">
            <div className="mobile-header-start">
              <button
                className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current"
                aria-label={t('common.openMenu', { defaultValue: 'Open menu' })}
                onClick={() => window.dispatchEvent(new CustomEvent('sidemenu:open'))}
              >
                <ArrowRightFromLine size={18} />
              </button>
            </div>
            <div className="mobile-header-title mobile-header-title-truncate">{t('nav.overdueCall')}</div>
            <div className="mobile-header-end w-nav" />
          </MobileHeader>

          <div className={isMobile ? 'pagenav-panels flex-1 min-h-0' : 'flex flex-1 min-h-0'}>
            <PageNavPanel id="report" className="flex-1 min-w-0 min-h-0 flex flex-col" mobileClassName="flex flex-col">
              <div className="flex-none px-4 py-2.5 border-b border-line flex flex-col gap-2 max-md:hidden">
                <div className="flex items-center gap-2">
                  <h1 className="heading-2 whitespace-nowrap">{t('nav.overdueCall')}</h1>
                  {showTools && figuresHint}
                </div>
                {showTools && (
                  <div className="flex items-center gap-3 flex-wrap">
                    <div style={{ width: '13rem' }}>{monthPicker}</div>
                    {companyPicker && <div className="flex-1 min-w-40 max-w-56">{companyPicker}</div>}
                    {branchPicker && <div className="flex-1 min-w-40 max-w-56">{branchPicker}</div>}
                    {viewSwitch}
                    {refreshButton}
                  </div>
                )}
              </div>
              {showTools && (
                <div className="flex-none p-2 border-b border-line flex flex-col gap-2 md:hidden">
                  <div className="flex items-center gap-2">
                    <div className="flex-1 min-w-0">{monthPicker}</div>
                    {viewSwitch}
                    {refreshButton}
                    {figuresHint}
                  </div>
                  {(companyPicker || branchPicker) && (
                    <div className="flex items-center gap-2">
                      {companyPicker && <div className="flex-1 min-w-0">{companyPicker}</div>}
                      {branchPicker && <div className="flex-1 min-w-0">{branchPicker}</div>}
                    </div>
                  )}
                </div>
              )}

              <div className={`flex-1 min-w-0 overflow-auto better-scroll transition-opacity ${q.isFetching && q.isPlaceholderData ? 'opacity-60' : ''}`}>
                {denied ? (
                  <div className="p-4 max-w-3xl mx-auto">
                    <Alert color="warning" icon={<Lock />} data-testid="overdue-call-denied">{t('collectionDaily.noPermission')}</Alert>
                  </div>
                ) : q.isError && !data ? (
                  <div className="p-4 max-w-3xl mx-auto">
                    <Alert color="danger" icon={<AlertTriangle />} data-testid="overdue-call-error"
                      actions={<Button size="sm" variant="outline" onClick={refresh}>{t('collectionDaily.retry')}</Button>}>
                      {translateApiError(q.error, t)}
                    </Alert>
                  </div>
                ) : !data ? (
                  <div className="p-8 text-center text-subtle text-sm">{t('common.loading')}</div>
                ) : !enabled || !data.totals || !data.days ? (
                  <div className="p-4 max-w-3xl mx-auto">
                    <Alert color="info" icon={<Info />} data-testid="overdue-call-off">{t('overdueCall.notEnabled')}</Alert>
                  </div>
                ) : (
                  <div className="flex flex-col">
                    <MonthStrip f={data.totals} />
                    <div className="p-3 sm:p-4 flex flex-col gap-3 max-w-6xl w-full mx-auto">
                      {queue && <TodayLine q={queue} />}
                      {data.totals.rung_count === 0 && (
                        <div className="text-sm text-subtle" data-testid="overdue-call-empty">
                          {t('overdueCall.noCalls')}{monthIso.slice(0, 7) < FIRST_DAY.slice(0, 7) && <> · {t('overdueCall.startedAt')} <DateTime value={FIRST_DAY} showTime={false} /></>}
                        </div>
                      )}
                      <CallLegend />
                      {view === 'calendar' ? (
                        <OverdueCallCalendar month={month} days={data.days} waitingToday={queue?.waiting_count ?? null} selectedDay={openDay} onDayClick={onDayClick} />
                      ) : (
                        <>
                          <div className="h-[340px]"><OverdueCallChart days={data.days} onDayClick={onDayClick} isTouch={isTouch} /></div>
                          {touchRow && (
                            <div className="rounded-md border border-line p-3 text-xs flex flex-col gap-2" data-testid="overdue-call-touch-day">
                              <CallDayTip day={touchRow} />
                              <Button size="sm" color="primary" startIcon={<ListChecks />} onClick={() => openList(touchRow.day)} className="self-start">
                                {t('collectionDaily.viewContracts')}
                              </Button>
                            </div>
                          )}
                        </>
                      )}
                      {!scope.branchId && branches.length > 1 && ((data.totals_by_branch?.length ?? 0) > 0 || !!queue?.by_branch?.length) && (
                        <div className="overflow-x-auto better-scroll">
                          <CallBranchTable rows={data.totals_by_branch ?? []} waiting={queue ? queue.by_branch ?? [] : undefined} picked="" onPick={pickBranch} />
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </PageNavPanel>
            <PageNavPanel id="list" className={openDay && enabled ? 'w-[27rem] max-w-[48%] shrink-0 border-l border-line min-h-0' : 'hidden'}>
              {shownDay && enabled && (
                <OverdueCallDayPanel
                  day={shownDay}
                  dayInfo={shownDayInfo}
                  scope={scope}
                  dayBranch={idParam(params.get('db'))}
                  outcome={outcome}
                  pageIndex={pageIndex}
                  pageSize={pageSize}
                  isMobile={isNarrow}
                  onDayBranch={(id) => patch({ db: id, o: null, p: null })}
                  onOutcome={(o) => patch({ o, p: null })}
                  onPage={(pi, ps) => patch({ p: pi ? String(pi) : null, ps: ps !== PAGE_SIZES[0] ? String(ps) : null })}
                  onClose={() => patch({ d: null, db: null, o: null, p: null })}
                />
              )}
            </PageNavPanel>
          </div>
        </>
      )}
    </PageNav>
  );
}

/** The month, from `totals` only: adding the days up would count a person once per day. */
function MonthStrip({ f }: { f: CallFigures }) {
  const { t } = useTranslation();
  const cases = (n: number) => t('overdueCall.cases', { count: n });
  const beside = (x: ReactNode) => <span className="text-xs text-subtle tabular-nums whitespace-nowrap">{x}</span>;
  const cells: OpenedMetricCell[] = [
    { key: 'called', label: t('overdueCall.colCalled'), value: cases(f.rung_count), badge: beside(t('overdueCall.calls', { count: f.call_count })) },
    { key: 'HEARD', label: t('overdueCall.outcome.HEARD'), value: cases(f.heard_count) },
    { key: 'EARLY', label: t('overdueCall.outcome.EARLY'), value: cases(f.early_count) },
    { key: 'MISSED', label: t('overdueCall.outcome.MISSED'), value: cases(f.missed_count) },
    ...(f.fault_count > 0 ? [{ key: 'FAULT', label: t('overdueCall.outcome.FAULT'), value: cases(f.fault_count) }] : []),
    { key: 'paid', label: t('overdueCall.paidAfter'), value: cases(f.paid_after_count), badge: beside(<Baht value={f.paid_after_amount} />) },
  ];
  return <div className="flex-none" data-testid="overdue-call-totals"><OpenedMetricStrip cells={cells} /></div>;
}

/** Who the system will still call today (the work order's §4 table, top row first). */
function TodayLine({ q }: { q: CallQueueToday }) {
  const { t } = useTranslation();
  const waiting = q.waiting_count ?? 0;
  if (q.is_service_ready === false) {
    return <Alert color="warning" icon={<AlertTriangle />} data-testid="overdue-call-today">{t('overdueCall.today.notReady')}</Alert>;
  }
  const count = waiting > 0 ? <strong>{t('overdueCall.today.waiting', { count: waiting })}</strong> : null;
  const parts = q.is_list_ready === false ? [t('overdueCall.today.listLater'), count]
    : waiting > 0 ? [count,
      q.is_round_running ? t('overdueCall.today.running')
      : q.next_round_at ? t('overdueCall.today.nextRound', { time: bangkokTime(q.next_round_at) }) : null]
    : [t('overdueCall.today.none'), q.held_count ? t('overdueCall.today.held', { count: q.held_count }) : null];
  return (
    <div className="rounded-md border border-line px-3 py-2 text-sm" data-testid="overdue-call-today">
      <IconText startIcon={<PhoneCall className="text-primary-fg" />}>
        <span>{parts.filter(Boolean).map((p, i) => <span key={i}>{i > 0 && ' · '}{p}</span>)}</span>
      </IconText>
    </div>
  );
}
