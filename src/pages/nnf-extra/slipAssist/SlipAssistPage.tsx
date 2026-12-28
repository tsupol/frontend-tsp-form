/* ───────────────────────────────────────────────────────────────────────────
 * nnf-extra/slip-assist: ช่วยตรวจสลิป / Slip Assist. What the system found when it read each slip
 * picture: a month as bars or a calendar → a day's slips → the slip review page or the contract.
 * On top, what waits for staff right now, whatever its day. Read only.
 * Laid out like โทรแจ้งค้างชำระ. Everything the user picked lives in the address, so coming back
 * from a slip lands on the same list.
 * Spec: UI_SUMMARY/191_SLIP_ASSIST_DAILY.md in nnf (mig 2095)
 * ─────────────────────────────────────────────────────────────────────────── */

import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { Alert, Badge, Button, IconText, MobileHeader, PageNav, PageNavPanel, Select } from 'tsp-form';
import { AlertTriangle, ArrowRightFromLine, BarChart3, CalendarDays, ListChecks, Lock, RefreshCw, ScanText } from 'lucide-react';
import { DateTime } from '../../../components/DateTime';
import { InfoHint } from '../../../components/InfoHint';
import { MonthPicker } from '../../../components/MonthPicker';
import { OpenedMetricStrip, monthStartIso, type OpenedMetricCell } from '../../../components/ContractsOpenedChart';
import { useAuth } from '../../../contexts/AuthContext';
import { useMediaQuery } from '../../../hooks/useMediaQuery';
import { ApiError } from '../../../lib/api';
import { translateApiError } from '../../../lib/apiErrors';
import { parseLocalDate } from '../../../lib/format';
import { SlipAssistCalendar, SlipAssistChart, SlipBranchTable, SlipDayTip, SlipLegend } from './SlipAssistCharts';
import { SlipAssistListPanel } from './SlipAssistListPanel';
import {
  isFilter, useRefreshSlipAssist, useSlipAssistDaily,
  type SlipAssistDaily, type SlipDay, type SlipFilter, type SlipsWaiting,
} from './slipAssistApi';

type ReportView = 'bars' | 'calendar';
const VIEW_KEY = 'slipAssist.view';
const PAGE_SIZES = [50, 100, 200];

function readView(): ReportView {
  try { return localStorage.getItem(VIEW_KEY) === 'calendar' ? 'calendar' : 'bars'; } catch { return 'bars'; }
}

function monthFromParam(v: string | null): Date {
  const m = v?.match(/^(\d{4})-(\d{2})$/);
  const now = new Date();
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, 1) : new Date(now.getFullYear(), now.getMonth(), 1);
}

const isNoPermission = (e: unknown) =>
  e instanceof ApiError && (e.code === 'CORE.AUTH.PERMISSION_DENIED' || e.httpStatus === 403 || e.code === '42501');
const idParam = (v: string | null) => (/^\d+$/.test(v ?? '') ? v! : '');

export function SlipAssistPage() {
  const { t, i18n } = useTranslation();
  const { isFundCompany } = useAuth();
  const [params, setParams] = useSearchParams();
  const isTouch = useMediaQuery('(hover: none)');
  const isNarrow = useMediaQuery('(max-width: 1023px)');
  const refresh = useRefreshSlipAssist();

  const month = monthFromParam(params.get('m'));
  const monthIso = monthStartIso(month);
  const scope = { companyId: idParam(params.get('c')), branchId: idParam(params.get('b')) };
  const openDay = /^\d{4}-\d{2}-\d{2}$/.test(params.get('d') ?? '') ? params.get('d') : null;
  const openWaiting = !openDay && params.get('w') === '1';
  const flaggedOnly = params.get('g') === '1';
  const filterParam = params.get('f');
  const filter: SlipFilter = isFilter(filterParam) && !(filterParam === 'WAITING' && !openDay) ? filterParam : '';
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

  const q = useSlipAssistDaily(monthIso, scope);
  const data = q.data?.month === monthIso ? q.data : undefined;
  // What waits doesn't follow the month, so it stays up while another month loads.
  const waiting = q.data?.waiting;

  // A shop or company in the address that this person may not open: drop it and ask once more.
  const cleared = useRef(false);
  useEffect(() => {
    if (q.isError && isNoPermission(q.error) && (scope.branchId || scope.companyId) && !cleared.current) {
      cleared.current = true;
      patch({ b: null, c: null, d: null, w: null, db: null, f: null, p: null });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q.isError, q.error, scope.branchId, scope.companyId]);

  // The open day stays while the user flips months, so its figures may sit in another month's
  // answer. While the panel slides away on a narrow screen it keeps the list it had.
  const isListOpen = !!openDay || openWaiting;
  const lastList = useRef<{ day: string | null } | null>(null);
  if (isListOpen) lastList.current = { day: openDay };
  const shownList = isListOpen ? { day: openDay } : lastList.current;
  const shownDay = shownList?.day ?? null;
  const shownMonth = shownDay ? `${shownDay.slice(0, 8)}01` : monthIso;
  const otherMonthQ = useSlipAssistDaily(shownMonth, scope, !!openDay && shownMonth !== monthIso);
  const shownDayInfo = (shownMonth === monthIso ? data : otherMonthQ.data)?.days.find(d => d.day === shownDay);

  const openList = (day: string) => { setTouchDay(null); patch({ d: day, w: null, db: null, f: null, p: null }); };
  const onDayClick = (d: SlipDay) => { if (isTouch && view === 'bars') setTouchDay(d.day); else openList(d.day); };
  const touchRow = touchDay ? data?.days.find(d => d.day === touchDay) : undefined;

  const companies = q.data?.companies ?? [];
  const branches = q.data?.branches ?? [];
  const pickBranch = (b: string) => { cleared.current = false; patch({ b, db: null, p: null }); };

  const monthPicker = (
    <MonthPicker value={month} min={parseLocalDate(q.data?.data_from) ?? undefined} lang={i18n.language}
      onChange={(m) => { setTouchDay(null); patch({ m: monthStartIso(m).slice(0, 7) }); }} />
  );
  // With a company picked the backend may answer with that one alone: the picker stays, to clear it.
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
      {([['bars', BarChart3, 'contractsOpened.viewBars'], ['calendar', CalendarDays, 'contractsOpened.viewCalendar']] as const).map(([v, Icon, label]) => (
        <Button key={v} size="sm" variant={view === v ? 'solid' : 'outline'} color={view === v ? 'primary' : 'default'}
          startIcon={<Icon />} onClick={() => setView(v)} aria-pressed={view === v} aria-label={t(label)}>
          {isNarrow ? undefined : t(label)}
        </Button>
      ))}
    </div>
  );
  const flaggedSwitch = (
    <div className="btn-group" data-testid="slip-assist-flagged-switch">
      {([[false, 'slipAssist.showAllSlips'], [true, 'slipAssist.showFlagged']] as const).map(([v, label]) => (
        <Button key={label} size="sm" variant={flaggedOnly === v ? 'solid' : 'outline'} color={flaggedOnly === v ? 'primary' : 'default'}
          onClick={() => patch({ g: v ? '1' : null })} aria-pressed={flaggedOnly === v}>
          {t(label)}
        </Button>
      ))}
    </div>
  );
  const refreshButton = (
    <Button size="sm" variant="ghost" startIcon={<RefreshCw />} onClick={refresh} aria-label={t('collectionDaily.refresh')} />
  );
  // Who did the checking, said once for the whole page (work order 2095 §2).
  const sourceBadge = q.data?.source === 'NNF' && (
    <Badge size="xs" color="info" data-testid="slip-assist-source">{t('slipAssist.source.NNF')}</Badge>
  );
  const figuresHint = (
    <InfoHint title={t('slipAssist.hint.title')} lines={[t('slipAssist.hint.money'), t('slipAssist.hint.day'), t('slipAssist.hint.amount')]} />
  );

  const denied = q.isError && !data && isNoPermission(q.error);
  const showTools = !denied;

  return (
    <PageNav panels={['report', 'list']} activePanel={isListOpen ? 'list' : 'report'} mobileBreakpoint={1024} className="h-dvh overflow-hidden">
      {({ isMobile }) => (
        <>
          <MobileHeader className="mobile-header-bordered md:hidden">
            <div className="mobile-header-start">
              <button
                className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current"
                aria-label={t('nav.openMenu')}
                onClick={() => window.dispatchEvent(new CustomEvent('sidemenu:open'))}
              >
                <ArrowRightFromLine size={18} />
              </button>
            </div>
            <div className="mobile-header-title mobile-header-title-truncate">{t('nav.slipAssist')}</div>
            <div className="mobile-header-end w-nav" />
          </MobileHeader>

          <div className={isMobile ? 'pagenav-panels flex-1 min-h-0' : 'flex flex-1 min-h-0'}>
            <PageNavPanel id="report" className="flex-1 min-w-0 min-h-0 flex flex-col" mobileClassName="flex flex-col">
              <div className="flex-none px-4 py-2.5 border-b border-line flex flex-col gap-2 max-md:hidden">
                <div className="flex items-center gap-2">
                  <h1 className="heading-2 whitespace-nowrap">{t('nav.slipAssist')}</h1>
                  {showTools && <>{sourceBadge}{figuresHint}</>}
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
                  </div>
                  {(companyPicker || branchPicker) && (
                    <div className="flex items-center gap-2">
                      {companyPicker && <div className="flex-1 min-w-0">{companyPicker}</div>}
                      {branchPicker && <div className="flex-1 min-w-0">{branchPicker}</div>}
                    </div>
                  )}
                  <div className="flex items-center gap-2 px-1">{sourceBadge}{figuresHint}</div>
                </div>
              )}

              <div className={`flex-1 min-w-0 overflow-auto better-scroll transition-opacity ${q.isFetching && q.isPlaceholderData ? 'opacity-60' : ''}`}>
                {denied ? (
                  <div className="p-4 max-w-3xl mx-auto">
                    <Alert color="warning" icon={<Lock />} data-testid="slip-assist-denied">{t('collectionDaily.noPermission')}</Alert>
                  </div>
                ) : q.isError && !data ? (
                  <div className="p-4 max-w-3xl mx-auto">
                    <Alert color="danger" icon={<AlertTriangle />} data-testid="slip-assist-error"
                      actions={<Button size="sm" variant="outline" onClick={refresh}>{t('collectionDaily.retry')}</Button>}>
                      {translateApiError(q.error, t)}
                    </Alert>
                  </div>
                ) : (
                  <div className="flex flex-col">
                    {waiting && (
                      <WaitingBar w={waiting} isOpen={openWaiting}
                        onOpen={() => { setTouchDay(null); patch({ w: '1', d: null, db: null, f: null, p: null }); }} />
                    )}
                    {!data ? (
                      <div className="p-8 text-center text-subtle text-sm">{t('common.loading')}</div>
                    ) : (
                      <>
                        <MonthStrip f={data.totals} />
                        <div className="p-3 sm:p-4 flex flex-col gap-3 max-w-6xl w-full mx-auto">
                          <MonthDetail f={data.totals} />
                          {data.totals.slip_count === 0 && (
                            <div className="text-sm text-subtle" data-testid="slip-assist-empty">
                              {t('slipAssist.noSlips')}{monthIso.slice(0, 7) < data.data_from.slice(0, 7) && <> · {t('slipAssist.startedAt')} <DateTime value={data.data_from} showTime={false} /></>}
                            </div>
                          )}
                          <div className="flex items-center justify-between gap-x-4 gap-y-2 flex-wrap">
                            <SlipLegend flaggedOnly={flaggedOnly} />
                            {flaggedSwitch}
                          </div>
                          {view === 'calendar' ? (
                            <SlipAssistCalendar month={month} days={data.days} flaggedOnly={flaggedOnly} selectedDay={openDay} onDayClick={onDayClick} />
                          ) : (
                            <>
                              <div className="h-[340px]"><SlipAssistChart days={data.days} flaggedOnly={flaggedOnly} onDayClick={onDayClick} isTouch={isTouch} /></div>
                              {touchRow && (
                                <div className="rounded-md border border-line p-3 text-xs flex flex-col gap-2" data-testid="slip-assist-touch-day">
                                  <SlipDayTip day={touchRow} />
                                  <Button size="sm" color="primary" startIcon={<ListChecks />} onClick={() => openList(touchRow.day)} className="self-start">
                                    {t('slipAssist.viewSlips')}
                                  </Button>
                                </div>
                              )}
                            </>
                          )}
                          {!scope.branchId && branches.length > 1 && (data.totals_by_branch.length > 0 || data.waiting.by_branch.length > 0) && (
                            <div className="overflow-x-auto better-scroll">
                              <SlipBranchTable rows={data.totals_by_branch} waitingNow={data.waiting.by_branch} picked="" onPick={pickBranch} />
                            </div>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            </PageNavPanel>
            <PageNavPanel id="list" className={isListOpen && !denied ? 'w-[27rem] max-w-[48%] shrink-0 border-l border-line min-h-0' : 'hidden'}>
              {shownList && !denied && (
                <SlipAssistListPanel
                  key={shownDay ?? 'waiting'}
                  day={shownDay}
                  dayInfo={shownDayInfo}
                  scope={scope}
                  dayBranch={idParam(params.get('db'))}
                  filter={filter}
                  pageIndex={pageIndex}
                  pageSize={pageSize}
                  isMobile={isNarrow}
                  onDayBranch={(id) => patch({ db: id, f: null, p: null })}
                  onFilter={(f) => patch({ f, p: null })}
                  onPage={(pi, ps) => patch({ p: pi ? String(pi) : null, ps: ps !== PAGE_SIZES[0] ? String(ps) : null })}
                  onClose={() => patch({ d: null, w: null, db: null, f: null, p: null })}
                />
              )}
            </PageNavPanel>
          </div>
        </>
      )}
    </PageNav>
  );
}

/** What waits for staff right now, on every day: it follows the shop picked, not the month. */
function WaitingBar({ w, isOpen, onOpen }: { w: SlipsWaiting; isOpen: boolean; onOpen: () => void }) {
  const { t } = useTranslation();
  const late = w.over_24h_count > 0;
  return (
    <div className={`flex-none border-b border-line px-4 py-2.5 max-sm:px-3 flex items-start gap-3 ${late ? 'bg-warning-soft' : ''}`} data-testid="slip-assist-waiting">
      <div className="flex-1 min-w-0 min-h-7 text-sm tabular-nums flex flex-wrap items-center gap-x-3 gap-y-0.5">
        <IconText className={w.waiting_count > 0 ? 'font-semibold' : ''} startIcon={<ScanText className={late ? 'text-warning-fg' : 'text-primary-fg'} />}>
          {w.waiting_count > 0 ? t('slipAssist.bar.waiting', { count: w.waiting_count }) : t('slipAssist.noneWaiting')}
        </IconText>
        {late && <span className="text-warning-fg font-medium">{t('slipAssist.bar.over24h', { count: w.over_24h_count })}</span>}
        {w.waiting_count > 0 && <span className="text-subtle">{t('slipAssist.part.FLAGGED')} <Num>{w.flagged_count}</Num></span>}
        {w.reading_count > 0 && <span className="text-subtle">{t('slipAssist.part.READING')} <Num>{w.reading_count}</Num></span>}
      </div>
      {w.waiting_count > 0 && (
        <Button size="sm" variant="outline" className="shrink-0" startIcon={<ListChecks />} onClick={onOpen} aria-pressed={isOpen}>{t('slipAssist.bar.open')}</Button>
      )}
    </div>
  );
}

const Num = ({ children }: { children: ReactNode }) => <span className="text-fg font-medium">{children}</span>;

function MonthStrip({ f }: { f: SlipAssistDaily['totals'] }) {
  const { t } = useTranslation();
  const cell = (key: string, label: string, n: number): OpenedMetricCell => ({ key, label, value: t('slipAssist.slips', { count: n }) });
  const cells = [
    cell('all', t('slipAssist.colSlips'), f.slip_count),
    cell('MATCH', t('slipAssist.part.MATCH'), f.match_count),
    cell('FLAGGED', t('slipAssist.part.FLAGGED'), f.flagged_count),
    cell('AUTO_REJECTED', t('slipAssist.part.AUTO_REJECTED'), f.auto_rejected_count),
    cell('UNREADABLE', t('slipAssist.part.UNREADABLE'), f.unreadable_count),
    ...(f.reading_count > 0 ? [cell('READING', t('slipAssist.part.READING'), f.reading_count)] : []),
  ];
  return <div className="flex-none" data-testid="slip-assist-totals"><OpenedMetricStrip cells={cells} /></div>;
}

/** What was flagged in the month, and what staff did when it was the amount. */
function MonthDetail({ f }: { f: SlipAssistDaily['totals'] }) {
  const { t } = useTranslation();
  if (f.flagged_count === 0) return null;
  const o = f.amount_diff_outcome;
  const line = (parts: [string, number][]) => parts.filter(([, n]) => n > 0).map(([k, n], i) => (
    <Fragment key={k}>{i > 0 && ' · '}<span className="whitespace-nowrap">{t(k)} <Num>{n}</Num></span></Fragment>
  ));
  return (
    <div className="text-xs text-subtle tabular-nums flex flex-col gap-1" data-testid="slip-assist-detail">
      <div>
        {t('slipAssist.detail.flagged')}{' '}
        {line([['slipAssist.result.DUPLICATE', f.duplicate_count], ['slipAssist.result.AMOUNT_DIFF', f.amount_diff_count], ['slipAssist.result.DATE_DIFF', f.date_diff_count]])}
      </div>
      {f.amount_diff_count > 0 && (
        <div>
          {t('slipAssist.detail.amountOutcome')}{' '}
          {line([
            ['slipAssist.staff.REJECTED', o.rejected], ['slipAssist.staff.ADJUSTED_APPROVED', o.adjusted_then_approved],
            ['slipAssist.detail.approvedAsIs', o.approved_as_is], ['slipAssist.staff.CANCELLED', o.cancelled], ['slipAssist.waiting', o.waiting],
          ])}
        </div>
      )}
    </div>
  );
}
