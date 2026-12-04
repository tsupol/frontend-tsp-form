// "งบดุลกองทุนรายวัน" — a fund company's balance sheet, one point a day, read like
// a share price (UI_SUMMARY/174, work order 2026-12-02 fund_day_balance_174).
//
// Two ways to look at the same rows: what one unit is worth, or what is left
// after the capital. Switching between them never asks the backend again.
//
// ⛔ Every figure, change and direction is the backend's. The order of the lines
// in the day's statement is the order of the LINE report — do not rearrange.

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate } from 'react-router-dom';
import { Badge, Button, DataTable, MobileHeader, PageNav, PageNavPanel, type ColumnDef } from 'tsp-form';
import { AlertTriangle, ArrowRightFromLine, CalendarClock, ChartLine, Loader2, Lock, RefreshCw, Table2 } from 'lucide-react';
import { Area, CartesianGrid, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useMyPermissions } from '../../hooks/useMyPermissions';
import { translateApiError } from '../../lib/apiErrors';
import { useDateCalendar } from '../../lib/datePref';
import {
  ARROW, DIRECTION_CLASS, FUND_DAY_BALANCE_PERMISSION, NO_ACCESS, RANGES, RANGE_REFUSED,
  direction, errorCode, fmtAxis, fmtBaht, fmtChange, fmtDayLong, fmtDayShort, fmtMode, fmtNav, fmtShort,
  fmtTime, isNow, modeValue, useFundDaySnapshots,
  type AnyRow, type DayRow, type Mode, type NowRow, type RangeDays,
} from './fundDayBalance';

const DEFAULT_PAGE_SIZE = 50;
type ReportView = 'chart' | 'table';
const VIEW_KEY = 'fundDayBalance.view';

/** The chart first; the last view is remembered on this device. */
function readView(): ReportView {
  try { return localStorage.getItem(VIEW_KEY) === 'table' ? 'table' : 'chart'; } catch { return 'chart'; }
}

// One meaning per colour on this page: blue = the owners' share (the line, its value, its
// bar), amber = owed to others, red = below zero or down, green = up, purple = capital in
// or out, cyan = now. Everything else is grey.
const LINE_COLOR = 'var(--color-primary-fg)';
const EVENT_COLOR = 'var(--color-secondary-fg)';

/** A figure below zero never looks like the others. */
const signClass = (n: number, otherwise = '') => (n < 0 ? 'text-danger-fg' : otherwise);
/** Where "now" stands on the day axis, and what pointing at it is called. */
const NOW = 'now';

function useEventLabel() {
  const { t } = useTranslation();
  return (r: AnyRow) => {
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

function NotStoredBadge() {
  const { t } = useTranslation();
  return <Badge size="xs" color="info">{t('fundDayBalance.now.badge')}</Badge>;
}

const CHANGE_BADGE = { up: 'success', down: 'danger', flat: 'default' } as const;

/** The change beside the big figure: a filled chip. */
function ChangeBadge({ mode, row }: { mode: Mode; row: AnyRow }) {
  const dir = direction(mode, row);
  if (!dir) return null;
  return (
    <Badge size="md" color={CHANGE_BADGE[dir]} className="tabular-nums whitespace-nowrap self-center">
      {ARROW[dir]} {fmtChange(mode, row)}
    </Badge>
  );
}

function Change({ mode, row, className = '' }: { mode: Mode; row: AnyRow; className?: string }) {
  const dir = direction(mode, row);
  if (!dir) return null;
  return <span className={`tabular-nums whitespace-nowrap ${DIRECTION_CLASS[dir]} ${className}`}>{ARROW[dir]} {fmtChange(mode, row)}</span>;
}

/** The big figure is now (or the fund's newest day), never the day pointed at. */
function Hero({ mode, row, nowFailed, refreshing, onRefresh }: {
  mode: Mode; row: AnyRow; nowFailed: ReactNode; refreshing: boolean; onRefresh: () => void;
}) {
  const { t, i18n } = useTranslation();
  return (
    <div className="flex flex-col gap-1" data-testid="fund-day-hero">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className={`text-4xl font-semibold tabular-nums ${signClass(modeValue(mode, row))}`}>{fmtMode(mode, modeValue(mode, row))}</span>
        <span className="text-subtle whitespace-nowrap">{t(`fundDayBalance.unit.${mode}`)}</span>
        <ChangeBadge mode={mode} row={row} />
      </div>
      <div className="text-xs text-subtle flex flex-wrap items-center gap-x-2 gap-y-1">
        {isNow(row) ? (
          <>
            <span className="text-info-fg font-medium" data-testid="fund-day-now">{t('fundDayBalance.now.at', { time: fmtTime(row.as_of) })}</span>
            {row.change && <span>{t('fundDayBalance.now.vsNine', { day: fmtDayShort(row.change.since, i18n.language) })}</span>}
            <Button size="xs" variant="outline" startIcon={<RefreshCw className={refreshing ? 'animate-spin' : ''} />}
              disabled={refreshing} onClick={onRefresh} data-testid="fund-day-refresh">
              {t('fundDayBalance.now.refresh')}
            </Button>
          </>
        ) : (
          <>
            <span>{fmtDayLong(row.snap_date, i18n.language)} · 09:00</span>
            {row.change && <span>{t('fundDayBalance.vsDay', { day: fmtDayShort(row.change.since, i18n.language) })}</span>}
            <SourceBadge row={row} />
          </>
        )}
      </div>
      {nowFailed}
      {mode === 'nav' && (
        <div className="text-sm" data-testid="fund-day-units">
          <span className="text-subtle">{t('fundDayBalance.line.units')}</span> <span className="tabular-nums">{fmtBaht(row.units)}</span>
        </div>
      )}
    </div>
  );
}

/** A stored day stands on the solid line, now on the dashed one; the newest day on both. */
interface ChartPoint { x: string; row: AnyRow; y?: number; yNow?: number }

/** The small box at the pointer; it also tells the page which day that is. */
function PointTip({ active, payload, mode, onDay }: {
  active?: boolean; payload?: { payload: ChartPoint }[]; mode: Mode; onDay: (d: string | null) => void;
}) {
  const { t, i18n } = useTranslation();
  const point = active && payload?.length ? payload[0].payload : null;
  const day = point?.x ?? null;
  useEffect(() => { onDay(day); }, [day, onDay]);
  if (!point) return null;
  const { row } = point;
  return (
    <div className="rounded-md border border-line bg-surface shadow-md px-3 py-2 text-xs tabular-nums">
      <div className="text-subtle">{isNow(row) ? t('fundDayBalance.now.at', { time: fmtTime(row.as_of) }) : fmtDayShort(row.snap_date, i18n.language)}</div>
      <div className="font-semibold">{fmtMode(mode, modeValue(mode, row))}</div>
      <Change mode={mode} row={row} />
    </div>
  );
}

function DayChart({ mode, rows, now, onDay }: { mode: Mode; rows: DayRow[]; now: NowRow | null; onDay: (d: string | null) => void }) {
  const { t, i18n } = useTranslation();
  const eventLabel = useEventLabel();
  const data = useMemo<ChartPoint[]>(() => {
    const points: ChartPoint[] = rows.map(r => ({ x: r.snap_date, row: r, y: modeValue(mode, r) }));
    if (!now) return points;
    const last = points[points.length - 1];
    if (last) last.yNow = last.y;
    return [...points, { x: NOW, row: now, yNow: modeValue(mode, now) }];
  }, [rows, now, mode]);
  const tick = { fontSize: 11, fill: 'var(--color-subtle)' };
  return (
    <div className="h-72 sm:h-96 [&_*:focus]:outline-none" role="img"
      aria-label={t('fundDayBalance.chartAria', { mode: t(`fundDayBalance.mode.${mode}`), count: rows.length })}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 24, right: now ? 30 : 12, bottom: 4, left: 4 }}>
          <defs>
            <linearGradient id="fundDayFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={LINE_COLOR} stopOpacity={0.35} />
              <stop offset="100%" stopColor={LINE_COLOR} stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke="var(--color-line)" strokeDasharray="3 3" />
          <XAxis dataKey="x" tickFormatter={(v: string) => (v === NOW ? t('fundDayBalance.now.label') : fmtDayShort(v, i18n.language))}
            minTickGap={28} interval={now ? 'preserveEnd' : undefined}
            tick={tick} tickLine={false} axisLine={{ stroke: 'var(--color-line)' }} />
          <YAxis domain={['auto', 'auto']} tickFormatter={(v: number) => fmtAxis(mode, v)} width={56}
            tick={tick} tickLine={false} axisLine={false} />
          <Tooltip cursor={{ stroke: 'var(--color-subtle)', strokeWidth: 1 }} wrapperStyle={{ zIndex: 20 }} isAnimationActive={false}
            content={<PointTip mode={mode} onDay={onDay} />} />
          {/* Straight from day to day: a curve would show values no day had. */}
          <Area type="linear" dataKey="y" stroke={LINE_COLOR} strokeWidth={2} fill="url(#fundDayFill)" baseValue="dataMin"
            dot={rows.length <= 31 ? { r: 2, fill: LINE_COLOR, strokeWidth: 0 } : false}
            activeDot={{ r: 5, fill: LINE_COLOR, stroke: 'var(--color-bg)', strokeWidth: 2 }} isAnimationActive={false} />
          {now && (
            <Line type="linear" dataKey="yNow" stroke={LINE_COLOR} strokeWidth={2} strokeDasharray="5 4" isAnimationActive={false}
              // Hollow, on now only: the newest day already has its own dot.
              dot={p => (p.payload.x === NOW
                ? <circle key={NOW} cx={p.cx} cy={p.cy} r={4} fill="var(--color-bg)" stroke={LINE_COLOR} strokeWidth={2} data-testid="fund-day-now-dot" />
                : <g key={p.payload.x} />)}
              activeDot={p => (p.payload.x === NOW
                ? <circle key={NOW} cx={p.cx} cy={p.cy} r={6} fill="var(--color-bg)" stroke={LINE_COLOR} strokeWidth={2} />
                : <g key={p.payload.x} />)} />
          )}
          {data.filter(p => p.row.capital_event).map((p, n) => (
            <ReferenceLine key={p.x} x={p.x} stroke={EVENT_COLOR} strokeDasharray="4 4"
              label={{
                value: eventLabel(p.row), fill: EVENT_COLOR, fontSize: 11, fontWeight: 600,
                // Each on its own line: on a phone two labels meet in the middle.
                dy: (n % 4) * 16,
                // Read away from the nearer edge, so the words never run off the plot.
                position: data.indexOf(p) < data.length / 2 ? 'insideTopLeft' : 'insideTopRight',
              }} />
          ))}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** The day's balance sheet. ⛔ Line order = the LINE report every morning. */
function DayStatement({ row: r, mode }: { row: AnyRow; mode: Mode }) {
  const { t, i18n } = useTranslation();
  const eventLabel = useEventLabel();
  const line = (key: string, n: number, { level = 0, tone = '', fmt = fmtBaht }: { level?: 0 | 1 | 2; tone?: string; fmt?: (n: number) => string } = {}) => (
    <div className={`flex items-baseline gap-3 ${level === 0 ? 'text-sm' : 'text-xs'} ${level === 1 ? 'pl-3' : level === 2 ? 'pl-6' : ''}`}>
      <span className="min-w-0 flex-1 text-subtle">{t(`fundDayBalance.line.${key}`, { pct: r.expected_percent })}</span>
      <span className={`tabular-nums shrink-0 ${level === 0 ? 'font-semibold' : ''} ${signClass(n, tone || (level === 0 ? '' : 'text-subtle'))}`}>{fmt(n)}</span>
    </div>
  );
  const group = 'px-3 py-2 flex flex-col gap-0.5';
  return (
    <div className="rounded-lg border border-line overflow-hidden" data-testid="fund-day-statement" data-day={isNow(r) ? NOW : r.snap_date}>
      <div className="px-3 py-2 bg-surface border-b border-line flex flex-col gap-0.5">
        <div className="flex flex-wrap items-center gap-x-2 text-sm font-medium">
          {isNow(r) ? (
            <>
              <span>{t('fundDayBalance.now.at', { time: fmtTime(r.as_of) })} · {fmtDayLong(r.date, i18n.language)}</span>
              <NotStoredBadge />
            </>
          ) : (
            <>
              <span>{fmtDayLong(r.snap_date, i18n.language)} · 09:00</span>
              <SourceBadge row={r} />
            </>
          )}
        </div>
        <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
          <span className={`font-semibold tabular-nums ${signClass(modeValue(mode, r))}`}>{fmtMode(mode, modeValue(mode, r))}</span>
          <span className="text-xs text-subtle whitespace-nowrap">{t(`fundDayBalance.unit.${mode}`)}</span>
          <Change mode={mode} row={r} className="text-xs" />
        </div>
      </div>
      <div className="divide-y divide-line-subtle">
        <div className={group}>
          {line('has_total', r.has_total)}
          {/* What the fund has = owed to others + the owners' share. Widths only. */}
          {r.has_total > 0 && r.owed_total >= 0 && r.owners_total >= 0 && (
            <div className="flex gap-0.5 h-1.5 my-1 rounded-full overflow-hidden" aria-hidden data-testid="fund-day-split">
              <div className="bg-warning" style={{ flexGrow: r.owed_total }} />
              <div className="bg-primary-fg" style={{ flexGrow: r.owners_total }} />
            </div>
          )}
          {line('cash', r.cash, { level: 1 })}
          {line('receivables', r.receivables, { level: 1 })}
          {line('to_collect', r.to_collect, { level: 2 })}
          {line('slip_pending', r.slip_pending, { level: 2 })}
        </div>
        <div className={group}>{line('owed_total', r.owed_total, { tone: 'text-warning-fg' })}</div>
        <div className={`${group} ${r.usable_cash < 0 ? 'bg-danger-soft' : ''}`}>{line('usable_cash', r.usable_cash)}</div>
        <div className={group}>
          {line('owners_total', r.owners_total, { tone: 'text-primary-fg' })}
          {line('capital_in', r.capital_in, { level: 1 })}
          {line('remainder', r.remainder, { level: 1, tone: mode === 'remainder' ? 'text-primary-fg' : '' })}
          {line('remainder_expected', r.remainder_expected, { level: 2 })}
        </div>
        <div className={group}>
          {line('units', r.units)}
          {line('nav_per_unit', r.nav_per_unit, { tone: 'text-primary-fg', fmt: fmtNav })}
        </div>
      </div>
      {r.capital_event && (
        <div className="px-3 py-2 border-t border-line text-sm font-medium text-secondary-fg" data-testid="fund-day-statement-event">{eventLabel(r)}</div>
      )}
    </div>
  );
}

/** Every day's figures, newest first, with now on top of the first page (it is not
 *  one of the counted days). Fills the screen and scrolls in itself:
 *  the head, the date column and the pages stay in view. */
function DayTable({ mode, rows, now, refreshing, onRefresh }: {
  mode: Mode; rows: DayRow[]; now: NowRow | null; refreshing: boolean; onRefresh: () => void;
}) {
  const { t, i18n } = useTranslation();
  const eventLabel = useEventLabel();
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const newest = useMemo(() => [...rows].reverse(), [rows]);
  const page = useMemo<AnyRow[]>(() => {
    const from = pageIndex * pageSize;
    const days = newest.slice(from, from + pageSize);
    return now && pageIndex === 0 ? [now, ...days] : days;
  }, [newest, now, pageIndex, pageSize]);
  const boxRef = useRef<HTMLDivElement>(null);
  const num = (key: string, title: string, f: (r: AnyRow) => ReactNode, className = ''): ColumnDef<AnyRow> => ({
    id: key,
    header: () => <div className="text-right">{title}</div>,
    cell: ({ row }) => <div className={`text-right tabular-nums whitespace-nowrap ${className}`}>{f(row.original)}</div>,
  });
  const baht = (key: 'cash' | 'receivables' | 'slip_pending' | 'owed_total' | 'usable_cash' | 'owners_total' | 'capital_in' | 'remainder' | 'units') =>
    num(key, t(`fundDayBalance.line.${key}`), r => <span className={signClass(r[key], 'text-subtle')}>{fmtBaht(r[key])}</span>);
  const columns: ColumnDef<AnyRow>[] = [
    {
      id: 'date',
      header: t('fundDayBalance.col.date'),
      cell: ({ row: { original: r } }) => (
        <div className="whitespace-nowrap">
          {isNow(r) ? (
            <div data-testid="fund-day-now-row">
              <div className="flex items-center gap-1">
                <span className="font-medium text-info-fg">{t('fundDayBalance.now.at', { time: fmtTime(r.as_of) })}</span>
                <Button size="xs" variant="ghost" className="btn-icon-xs" startIcon={<RefreshCw className={refreshing ? 'animate-spin' : ''} />}
                  aria-label={t('fundDayBalance.now.refresh')} disabled={refreshing} onClick={onRefresh} />
              </div>
              <NotStoredBadge />
            </div>
          ) : (
            <span className="inline-flex items-center gap-2">{fmtDayShort(r.snap_date, i18n.language)} <SourceBadge row={r} /></span>
          )}
          {r.capital_event && <div className="font-medium text-secondary-fg">{eventLabel(r)}</div>}
        </div>
      ),
    },
    num('value', t(`fundDayBalance.mode.${mode}`), r => <span className={signClass(modeValue(mode, r), 'text-primary-fg')}>{fmtMode(mode, modeValue(mode, r))}</span>, 'font-semibold'),
    num('change', t('fundDayBalance.col.change'), r => (r.change ? (
      <>
        <Change mode={mode} row={r} />
        {isNow(r) && <div className="text-subtle">{t('fundDayBalance.now.vsNine', { day: fmtDayShort(r.change.since, i18n.language) })}</div>}
      </>
    ) : '—')),
    baht('cash'),
    baht('receivables'),
    baht('slip_pending'),
    baht('owed_total'),
    baht('usable_cash'),
    baht('owners_total'),
    baht('capital_in'),
    mode === 'nav' ? baht('remainder') : num('nav_per_unit', t('fundDayBalance.line.nav_per_unit'), r => fmtNav(r.nav_per_unit), 'text-subtle'),
    baht('units'),
  ];
  return (
    <div ref={boxRef} className="flex-1 min-h-0" data-testid="fund-day-table">
      <DataTable<AnyRow>
        outlined
        data={page}
        rowCount={newest.length}
        columns={columns}
        tableClassName="text-xs sticky-first-col"
        enablePagination
        pageIndex={pageIndex}
        pageSize={pageSize}
        pageSizeOptions={[20, 50, 100]}
        onPageChange={p => {
          setPageIndex(p.pageIndex);
          setPageSize(p.pageSize);
          // A new page is read from its first day.
          boxRef.current?.querySelector('.data-table-content')?.scrollTo({ top: 0 });
        }}
      />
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
  const [reportView, setReportView] = useState<ReportView>(readView);
  const pickView = (v: ReportView) => {
    setPointed(null);
    setReportView(v);
    try { localStorage.setItem(VIEW_KEY, v); } catch { /* private window: not remembered */ }
  };
  const { base, shown, newest, refresh } = useFundDaySnapshots(days, allowed);

  if (!permsLoading && !allowed) return <Navigate to="/admin" replace />;

  const data = base.data;
  const view = shown.data;
  const rows = view?.rows ?? [];
  const now = newest?.now_status === 'OK' ? newest.now ?? null : null;
  const appended = now && view?.now?.append_to_range ? now : null;
  const heroRow: AnyRow | null = now ?? newest?.latest ?? null;
  const statementRow: AnyRow | null = rows.find(r => r.snap_date === pointed) ?? heroRow;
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

  const shortNote = rows.length > 0 && view?.available && view.available.from > view.range.from && (
    <p className="text-xs text-subtle mt-1" data-testid="fund-day-short">
      {t('fundDayBalance.shortRange', { from: fmtDayLong(view.available.from, i18n.language) })}
    </p>
  );
  const nowFailed = newest?.now_status === 'FAILED' && (
    <div className="text-xs text-warning-fg" data-testid="fund-day-now-failed">{t('fundDayBalance.now.failed')}</div>
  );
  const tableOn = reportView === 'table' && ready && rows.length > 0;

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
      <div className="btn-group" role="group" aria-label={t('fundDayBalance.viewLabel')}>
        {(['chart', 'table'] as const).map(v => (
          <Button key={v} size="sm" variant={v === reportView ? 'solid' : 'outline'} color={v === reportView ? 'primary' : 'default'}
            startIcon={v === 'chart' ? <ChartLine /> : <Table2 />} aria-pressed={v === reportView} aria-label={t(`fundDayBalance.view.${v}`)}
            onClick={() => pickView(v)}>
            <span className="max-sm:hidden">{t(`fundDayBalance.view.${v}`)}</span>
          </Button>
        ))}
      </div>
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

              {tableOn ? (
                <div className={`flex-1 min-h-0 p-4 flex flex-col gap-3 transition-opacity ${shown.isPlaceholderData ? 'opacity-60' : ''}`} aria-busy={shown.isFetching}>
                  {errorNotice}
                  {nowFailed}
                  <DayTable key={days} mode={mode} rows={rows} now={appended} refreshing={shown.isFetching} onRefresh={() => { void refresh(); }} />
                  {shortNote}
                </div>
              ) : (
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

                    {heroRow && ready && (
                      <>
                        <Hero mode={mode} row={heroRow} nowFailed={nowFailed}
                          refreshing={shown.isFetching} onRefresh={() => { void refresh(); }} />
                        {view && (
                          <div className={`grid grid-cols-1 @min-[46rem]:grid-cols-[minmax(0,1fr)_18rem] gap-4 items-start min-w-0 transition-opacity ${shown.isPlaceholderData ? 'opacity-60' : ''}`} aria-busy={shown.isFetching}>
                            <div className="rounded-lg border border-line p-3 min-w-0">
                              {rows.length > 0
                                ? <DayChart mode={mode} rows={rows} now={appended} onDay={setPointed} />
                                : <div className="py-16 text-center text-sm text-subtle" data-testid="fund-day-no-rows">{t('fundDayBalance.noRowsInRange')}</div>}
                              <p className="text-xs text-subtle mt-2">{t(`fundDayBalance.modeNote.${mode}`)}</p>
                              {shortNote}
                            </div>
                            {statementRow && <DayStatement row={statementRow} mode={mode} />}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>
              )}
            </PageNavPanel>
          </div>
        </>
      )}
    </PageNav>
  );
}
