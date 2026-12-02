// "งบดุลกองทุนรายวัน" — a fund company's balance sheet, one point a day, read like
// a share price (UI_SUMMARY/174, work order 2026-12-02 fund_day_balance_174).
//
// Two ways to look at the same rows: what one unit is worth, or what is left
// after the capital. Switching between them never asks the backend again.
//
// ⛔ Every figure, change and direction is the backend's. The order of the lines
// in the day's statement is the order of the LINE report — do not rearrange.

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate } from 'react-router-dom';
import { Badge, Button, MobileHeader, PageNav, PageNavPanel } from 'tsp-form';
import { AlertTriangle, ArrowRightFromLine, CalendarClock, Loader2, Lock } from 'lucide-react';
import { Area, CartesianGrid, ComposedChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useMyPermissions } from '../../hooks/useMyPermissions';
import { translateApiError } from '../../lib/apiErrors';
import { useDateCalendar } from '../../lib/datePref';
import {
  ARROW, DIRECTION_CLASS, FUND_DAY_BALANCE_PERMISSION, NO_ACCESS, RANGES, RANGE_REFUSED,
  direction, errorCode, fmtAxis, fmtBaht, fmtChange, fmtDayLong, fmtDayShort, fmtMode, fmtNav, fmtShort,
  modeValue, useFundDaySnapshots,
  type DayRow, type Mode, type RangeDays,
} from './fundDayBalance';

/** Table rows shown before "show all". */
const TABLE_FIRST = 31;
const LINE_COLOR = 'var(--color-primary-fg)';

function useEventLabel() {
  const { t } = useTranslation();
  return (r: DayRow) => {
    if (!r.capital_event) return '';
    const sign = r.capital_event === 'TOP_UP' ? '+' : r.capital_event === 'WITHDRAW' ? '−' : '';
    return t(`fundDayBalance.event.${r.capital_event}`, { amount: sign + fmtShort(r.capital_change) });
  };
}

function SourceBadge({ row }: { row: DayRow }) {
  const { t } = useTranslation();
  if (row.source === 'LIVE') return null;
  return (
    <Badge size="xs" color={row.source === 'DEMO' ? 'warning' : 'default'}>
      {t(`fundDayBalance.source.${row.source}`, { defaultValue: row.source })}
    </Badge>
  );
}

function Change({ mode, row, className = '' }: { mode: Mode; row: DayRow; className?: string }) {
  const dir = direction(mode, row);
  if (!dir) return null;
  return <span className={`tabular-nums whitespace-nowrap ${DIRECTION_CLASS[dir]} ${className}`}>{ARROW[dir]} {fmtChange(mode, row)}</span>;
}

/** The big figure is always the fund's newest day, never the day pointed at. */
function Hero({ mode, latest }: { mode: Mode; latest: DayRow }) {
  const { t, i18n } = useTranslation();
  return (
    <div className="flex flex-col gap-1" data-testid="fund-day-hero">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="text-4xl font-semibold tabular-nums">{fmtMode(mode, modeValue(mode, latest))}</span>
        <span className="text-subtle">{t(`fundDayBalance.unit.${mode}`)}</span>
        <Change mode={mode} row={latest} className="text-base font-medium" />
      </div>
      <div className="text-xs text-subtle flex flex-wrap items-center gap-x-2 gap-y-1">
        <span>{fmtDayLong(latest.snap_date, i18n.language)} · 09:00</span>
        {latest.change && <span>{t('fundDayBalance.vsDay', { day: fmtDayShort(latest.change.since, i18n.language) })}</span>}
        <SourceBadge row={latest} />
      </div>
      {mode === 'nav' && (
        <div className="text-sm" data-testid="fund-day-units">
          <span className="text-subtle">{t('fundDayBalance.line.units')}</span> <span className="tabular-nums">{fmtBaht(latest.units)}</span>
        </div>
      )}
    </div>
  );
}

interface ChartPoint extends DayRow { y: number }

/** The small box at the pointer; it also tells the page which day that is. */
function PointTip({ active, payload, mode, onDay }: {
  active?: boolean; payload?: { payload: ChartPoint }[]; mode: Mode; onDay: (d: string | null) => void;
}) {
  const { i18n } = useTranslation();
  const row = active && payload?.length ? payload[0].payload : null;
  const day = row?.snap_date ?? null;
  useEffect(() => { onDay(day); }, [day, onDay]);
  if (!row) return null;
  return (
    <div className="rounded-md border border-line bg-surface shadow-md px-3 py-2 text-xs tabular-nums">
      <div className="text-subtle">{fmtDayShort(row.snap_date, i18n.language)}</div>
      <div className="font-semibold">{fmtMode(mode, modeValue(mode, row))}</div>
      <Change mode={mode} row={row} />
    </div>
  );
}

function DayChart({ mode, rows, onDay }: { mode: Mode; rows: DayRow[]; onDay: (d: string | null) => void }) {
  const { t, i18n } = useTranslation();
  const eventLabel = useEventLabel();
  const data = useMemo<ChartPoint[]>(() => rows.map(r => ({ ...r, y: modeValue(mode, r) })), [rows, mode]);
  const tick = { fontSize: 11, fill: 'var(--color-subtle)' };
  return (
    <div className="h-72 sm:h-96 [&_*:focus]:outline-none" role="img"
      aria-label={t('fundDayBalance.chartAria', { mode: t(`fundDayBalance.mode.${mode}`), count: rows.length })}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 24, right: 12, bottom: 4, left: 4 }}>
          <defs>
            <linearGradient id="fundDayFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={LINE_COLOR} stopOpacity={0.25} />
              <stop offset="100%" stopColor={LINE_COLOR} stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke="var(--color-line)" strokeDasharray="3 3" />
          <XAxis dataKey="snap_date" tickFormatter={(v: string) => fmtDayShort(v, i18n.language)} minTickGap={28}
            tick={tick} tickLine={false} axisLine={{ stroke: 'var(--color-line)' }} />
          <YAxis domain={['auto', 'auto']} tickFormatter={(v: number) => fmtAxis(mode, v)} width={56}
            tick={tick} tickLine={false} axisLine={false} />
          <Tooltip cursor={{ stroke: 'var(--color-subtle)', strokeWidth: 1 }} wrapperStyle={{ zIndex: 20 }} isAnimationActive={false}
            content={<PointTip mode={mode} onDay={onDay} />} />
          {/* Straight from day to day: a curve would show values no day had. */}
          <Area type="linear" dataKey="y" stroke={LINE_COLOR} strokeWidth={2} fill="url(#fundDayFill)" baseValue="dataMin"
            dot={rows.length <= 31 ? { r: 2, fill: LINE_COLOR, strokeWidth: 0 } : false}
            activeDot={{ r: 5, fill: LINE_COLOR, stroke: 'var(--color-bg)', strokeWidth: 2 }} isAnimationActive={false} />
          {data.filter(r => r.capital_event).map((r, n) => (
            <ReferenceLine key={r.snap_date} x={r.snap_date} stroke="var(--color-fg)" strokeDasharray="4 4" strokeOpacity={0.7}
              label={{
                value: eventLabel(r), fill: 'var(--color-fg)', fontSize: 11,
                // Each on its own line: on a phone two labels meet in the middle.
                dy: (n % 4) * 16,
                // Read away from the nearer edge, so the words never run off the plot.
                position: rows.indexOf(rows.find(x => x.snap_date === r.snap_date)!) < rows.length / 2 ? 'insideTopLeft' : 'insideTopRight',
              }} />
          ))}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** The day's balance sheet. ⛔ Line order = the LINE report every morning. */
function DayStatement({ row: r, mode }: { row: DayRow; mode: Mode }) {
  const { t, i18n } = useTranslation();
  const eventLabel = useEventLabel();
  const line = (key: string, value: string, level: 0 | 1 | 2 = 0, gap = false) => (
    <div className={`flex items-baseline gap-3 ${gap ? 'mt-1.5' : ''} ${level === 0 ? 'text-sm' : 'text-xs text-subtle'} ${level === 1 ? 'pl-3' : level === 2 ? 'pl-6' : ''}`}>
      <span className="min-w-0 flex-1">{t(`fundDayBalance.line.${key}`, { pct: r.expected_percent })}</span>
      <span className="tabular-nums shrink-0">{value}</span>
    </div>
  );
  return (
    <div className="rounded-lg border border-line overflow-hidden" data-testid="fund-day-statement" data-day={r.snap_date}>
      <div className="px-3 py-2 bg-surface border-b border-line flex flex-col gap-0.5">
        <div className="flex flex-wrap items-center gap-x-2 text-sm font-medium">
          <span>{fmtDayLong(r.snap_date, i18n.language)} · 09:00</span>
          <SourceBadge row={r} />
        </div>
        <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
          <span className="font-semibold tabular-nums">{fmtMode(mode, modeValue(mode, r))}</span>
          <span className="text-xs text-subtle">{t(`fundDayBalance.unit.${mode}`)}</span>
          <Change mode={mode} row={r} className="text-xs" />
        </div>
      </div>
      <div className="px-3 py-2 flex flex-col gap-0.5">
        {line('has_total', fmtBaht(r.has_total))}
        {line('cash', fmtBaht(r.cash), 1)}
        {line('receivables', fmtBaht(r.receivables), 1)}
        {line('to_collect', fmtBaht(r.to_collect), 2)}
        {line('slip_pending', fmtBaht(r.slip_pending), 2)}
        {line('owed_total', fmtBaht(r.owed_total), 0, true)}
        {line('usable_cash', fmtBaht(r.usable_cash), 0, true)}
        {line('owners_total', fmtBaht(r.owners_total), 0, true)}
        {line('capital_in', fmtBaht(r.capital_in), 1)}
        {line('remainder', fmtBaht(r.remainder), 1)}
        {line('remainder_expected', fmtBaht(r.remainder_expected), 2)}
        {line('units', fmtBaht(r.units), 0, true)}
        {line('nav_per_unit', fmtNav(r.nav_per_unit))}
      </div>
      {r.capital_event && (
        <div className="px-3 py-2 border-t border-line text-sm font-medium" data-testid="fund-day-statement-event">{eventLabel(r)}</div>
      )}
    </div>
  );
}

/** Every day's figures, newest first. */
function DayTable({ mode, rows }: { mode: Mode; rows: DayRow[] }) {
  const { t, i18n } = useTranslation();
  const eventLabel = useEventLabel();
  const [all, setAll] = useState(false);
  const newest = useMemo(() => [...rows].reverse(), [rows]);
  const list = all ? newest : newest.slice(0, TABLE_FIRST);
  const cols: [string, (r: DayRow) => string][] = [
    ['cash', r => fmtBaht(r.cash)],
    ['receivables', r => fmtBaht(r.receivables)],
    ['slip_pending', r => fmtBaht(r.slip_pending)],
    ['owed_total', r => fmtBaht(r.owed_total)],
    ['usable_cash', r => fmtBaht(r.usable_cash)],
    ['owners_total', r => fmtBaht(r.owners_total)],
    ['capital_in', r => fmtBaht(r.capital_in)],
    mode === 'nav' ? ['remainder', r => fmtBaht(r.remainder)] : ['nav_per_unit', r => fmtNav(r.nav_per_unit)],
    ['units', r => fmtBaht(r.units)],
  ];
  const th = 'font-medium text-subtle whitespace-nowrap px-3 py-2 border-b border-line';
  const td = 'whitespace-nowrap px-3 py-1.5 border-b border-line-subtle';
  return (
    <div className="flex flex-col gap-2">
      <h2 className="text-sm font-medium">{t('fundDayBalance.tableTitle')}</h2>
      <div className="rounded-lg border border-line overflow-x-auto better-scroll">
        <table className="w-full text-xs tabular-nums border-separate border-spacing-0" data-testid="fund-day-table">
          <thead>
            <tr>
              <th className={`${th} text-left sticky left-0 bg-bg`}>{t('fundDayBalance.col.date')}</th>
              <th className={`${th} text-right`}>{t(`fundDayBalance.mode.${mode}`)}</th>
              <th className={`${th} text-right`}>{t('fundDayBalance.col.change')}</th>
              {cols.map(([k]) => <th key={k} className={`${th} text-right`}>{t(`fundDayBalance.line.${k}`)}</th>)}
            </tr>
          </thead>
          <tbody>
            {list.map(r => (
              <tr key={r.snap_date} className={r.capital_event ? 'bg-surface' : undefined} data-day={r.snap_date}>
                <td className={`${td} sticky left-0 ${r.capital_event ? 'bg-surface' : 'bg-bg'}`}>
                  <span className="inline-flex items-center gap-2">{fmtDayShort(r.snap_date, i18n.language)} <SourceBadge row={r} /></span>
                  {r.capital_event && <div className="font-medium">{eventLabel(r)}</div>}
                </td>
                <td className={`${td} text-right font-semibold`}>{fmtMode(mode, modeValue(mode, r))}</td>
                <td className={`${td} text-right`}>{r.change ? <Change mode={mode} row={r} /> : '—'}</td>
                {cols.map(([k, f]) => <td key={k} className={`${td} text-right`}>{f(r)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {newest.length > list.length && (
        <div><Button size="sm" variant="outline" onClick={() => setAll(true)}>{t('fundDayBalance.showAll', { count: newest.length })}</Button></div>
      )}
    </div>
  );
}

export function FundDayBalancePage() {
  const { t, i18n } = useTranslation();
  useDateCalendar();
  const { hasPermission, isLoading: permsLoading } = useMyPermissions();
  const allowed = hasPermission(FUND_DAY_BALANCE_PERMISSION);
  const [mode, setMode] = useState<Mode>('nav');
  const [days, setDays] = useState<RangeDays>(30);
  const [pointed, setPointed] = useState<string | null>(null);
  const { base, shown } = useFundDaySnapshots(days, allowed);

  if (!permsLoading && !allowed) return <Navigate to="/admin" replace />;

  const data = base.data;
  const view = shown.data;
  const rows = view?.rows ?? [];
  const statementRow = rows.find(r => r.snap_date === pointed) ?? data?.latest ?? null;
  const error = shown.error ?? base.error;
  const denied = !!error && NO_ACCESS.has(errorCode(error));
  const ready = !!data?.available && !!data.latest;

  const errorNotice = !!error && (
    <div className={`alert ${denied ? 'alert-warning' : 'alert-danger'}`} role="alert" data-testid="fund-day-error" data-code={errorCode(error)}>
      {denied ? <Lock size={16} className="shrink-0" /> : <AlertTriangle size={16} className="shrink-0" />}
      <div className="flex-1">{translateApiError(error, t)}</div>
      {denied ? (
        <Link to="/admin" className="btn btn-outline-default btn-sm no-underline shrink-0">{t('fundDayBalance.backToDashboard')}</Link>
      ) : RANGE_REFUSED.has(errorCode(error)) ? (
        <Button size="sm" variant="outline" onClick={() => setDays(30)}>{t('fundDayBalance.backTo30')}</Button>
      ) : (
        <Button size="sm" variant="outline" onClick={() => { void (shown.error ? shown : base).refetch(); }}>{t('common.retry')}</Button>
      )}
    </div>
  );

  const toggle = <V extends string | number>(label: string, value: V, options: V[], name: (v: V) => string, pick: (v: V) => void) => (
    <div className="btn-group" role="group" aria-label={label}>
      {options.map(o => (
        <Button key={String(o)} size="sm" variant={o === value ? 'solid' : 'outline'} color={o === value ? 'primary' : 'default'}
          aria-pressed={o === value} onClick={() => { setPointed(null); pick(o); }}>
          {name(o)}
        </Button>
      ))}
    </div>
  );
  const controls: ReactNode = ready && (
    <div className="flex flex-wrap items-center gap-2">
      {toggle<Mode>(t('fundDayBalance.modeLabel'), mode, ['nav', 'remainder'], v => t(`fundDayBalance.mode.${v}`), setMode)}
      {toggle<RangeDays>(t('fundDayBalance.rangeLabel'), days, RANGES, v => t(`fundDayBalance.range.${v}`), setDays)}
    </div>
  );

  return (
    <PageNav panels={['list']} className="h-dvh overflow-hidden">
      {({ isMobile }) => (
        <>
          <MobileHeader className="mobile-header-bordered md:hidden">
            <div className="mobile-header-start">
              <button
                className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current"
                aria-label={t('nav.openMenu', { defaultValue: 'Open menu' })}
                onClick={() => window.dispatchEvent(new CustomEvent('sidemenu:open'))}
              >
                <ArrowRightFromLine size={18} />
              </button>
            </div>
            <div className="mobile-header-title mobile-header-title-truncate">{t('fundDayBalance.title')}</div>
            <div className="mobile-header-end w-nav" />
          </MobileHeader>

          <div className={isMobile ? 'pagenav-panels flex-1 min-h-0' : 'flex flex-1 min-h-0'}>
            <PageNavPanel id="list" className="flex-1 min-w-0 min-h-0 flex flex-col" mobileClassName="flex flex-col">
              <div className="flex-none px-4 py-2.5 border-b border-line flex flex-col gap-2" data-testid="fund-day-header">
                <div>
                  <h1 className="heading-2 max-md:hidden">{t('fundDayBalance.title')}</h1>
                  {data && <div className="text-subtle text-sm">{data.company.name} · {t('fundDayBalance.asOfNine')}</div>}
                </div>
                {controls}
              </div>

              <div className="flex-1 min-h-0 overflow-auto better-scroll">
                <div className="@container p-4 flex flex-col gap-4 max-w-7xl mx-auto min-w-0">
                  {errorNotice}

                  {!data && !error && (
                    <div className="p-8 flex items-center justify-center text-subtler text-sm">
                      <Loader2 size={16} className="animate-spin mr-2" />{t('common.loading')}
                    </div>
                  )}

                  {data && !ready && (
                    <div className="py-16 flex flex-col items-center gap-2 text-center" data-testid="fund-day-empty">
                      <CalendarClock size={32} strokeWidth={1.5} className="text-subtler" />
                      <div className="font-medium">{t('fundDayBalance.empty.title')}</div>
                      <div className="text-sm text-subtle max-w-md">{t('fundDayBalance.empty.body')}</div>
                    </div>
                  )}

                  {data?.latest && ready && (
                    <>
                      <Hero mode={mode} latest={data.latest} />
                      {view && (
                        <div className={`flex flex-col gap-4 min-w-0 transition-opacity ${shown.isPlaceholderData ? 'opacity-60' : ''}`} aria-busy={shown.isFetching}>
                          <div className="grid grid-cols-1 @min-[58rem]:grid-cols-[minmax(0,1fr)_19rem] gap-4 items-start">
                            <div className="rounded-lg border border-line p-3 min-w-0">
                              {rows.length > 0
                                ? <DayChart mode={mode} rows={rows} onDay={setPointed} />
                                : <div className="py-16 text-center text-sm text-subtle" data-testid="fund-day-no-rows">{t('fundDayBalance.noRowsInRange')}</div>}
                              <p className="text-xs text-subtle mt-2">{t(`fundDayBalance.modeNote.${mode}`)}</p>
                              {rows.length > 0 && view.available && view.available.from > view.range.from && (
                                <p className="text-xs text-subtle mt-1" data-testid="fund-day-short">
                                  {t('fundDayBalance.shortRange', { from: fmtDayLong(view.available.from, i18n.language) })}
                                </p>
                              )}
                            </div>
                            {statementRow && <DayStatement row={statementRow} mode={mode} />}
                          </div>
                          {rows.length > 0 && <DayTable key={days} mode={mode} rows={rows} />}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            </PageNavPanel>
          </div>
        </>
      )}
    </PageNav>
  );
}
