import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Button, Tooltip } from 'tsp-form';
import { Bar, BarChart, CartesianGrid, LabelList, ReferenceLine, Tooltip as ChartTooltip, XAxis, YAxis } from 'recharts';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Info, RefreshCw, TriangleAlert } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { formatDateTime, parseLocalDate, toLocalDateStr } from '../../lib/format';
import { DatePicker } from '../../components/DatePicker';
import { MonthPicker } from '../../components/MonthPicker';
import { DateTime } from '../../components/DateTime';
import { panelTargetKey, type SimPanelTarget } from './simulationTypes';
import { useBoxSize } from '../../hooks/useBoxSize';
import { SimWindow } from './SimWindow';
import type { WindowStack } from './useWindowStack';

// The staff window (UI 177 · IMPLEMENT 2026-12-06 simulation_staff_online): who had the NNF web
// open, from when to when, for one shop, the whole company or one pool room of the company
// building (only its members, pool IMPLEMENT 2026-12-06) — a day as a timeline, a month as a
// person × day grid. "Online" means the web was open, never that someone was working, so the
// words stay neutral (§8 last row). Every figure is the RPC's; the screen only counts people,
// takes the earliest real first_in, an average, people per hour and the heat step (§6).
// Asked once per open / day / month / view switch / refresh — never on a timer, focus or
// reconnect (§7), and the answer lives in memory only (gcTime 0; logout clears the cache).

interface Account { user_id: number; username: string; display_name: string | null }
interface Scope {
  level: 'BRANCH' | 'COMPANY' | 'POOL';
  company_id: number | null;
  branch_id: number | null;
  branch_type: string | null;
  /** POOL only (mig 1915); null for a shop or the whole company. */
  pool_id: number | null;
  pool_kind: string | null;
  pool_name: string | null;
}

/** Whose staff the window shows: a shop, the whole company, or a pool room of the company
 *  building (IMPLEMENT 2026-12-06 simulation_staff_online_pool) — only its members, as the RPC
 *  answers for p_pool_id; never the company's answer cut down here. */
export type StaffTarget = SimPanelTarget | { scope: 'pool'; poolId: number; name: string };
const staffTargetKey = (t: StaffTarget) => (t.scope === 'pool' ? `p${t.poolId}` : panelTargetKey(t));
interface Person {
  person_user_id: number;
  accounts: Account[] | null;
  role_code: string | null;
  branch_id: number | null;
  branch_name: string | null;
  first_in: string;
  last_out: string;
  online_min: number;
  period_count: number;
  longest_break_min: number;
  periods: [number, number][];
  min_by_hour: number[];
  carried_in: boolean;
  on_at_close: boolean;
  overlap_min: number;
  incomplete: boolean;
}
interface Absent { user_id: number; username: string; display_name: string | null; role_code: string | null; branch_id: number | null; branch_name: string | null }
interface DayRes {
  date: string;
  is_today: boolean;
  source: 'LIVE' | 'SUMMARY';
  window_start_min: number;
  window_end_min: number;
  now_min: number | null;
  recorded_since: string | null;
  recorded: boolean;
  scope: Scope;
  incomplete: boolean;
  people: Person[];
  absent: Absent[];
}
interface MonthCell { online_min: number; first_in: string; last_out: string; period_count: number; carried_in: boolean; on_at_close: boolean; incomplete: boolean }
interface MonthPerson {
  person_user_id: number;
  accounts: Account[] | null;
  role_code: string | null;
  branch_id: number | null;
  branch_name: string | null;
  total_min: number;
  days_on: number;
  days: Record<string, MonthCell>;
}
interface MonthRes {
  month: string;
  today: string;
  days_in_month: number;
  recorded_since: string | null;
  recorded: boolean;
  scope: Scope;
  people: MonthPerson[];
}

const pad = (n: number) => String(n).padStart(2, '0');
/** Minutes → "h:mm", rounded to whole minutes first (§6: 327.4 → 327 → "5:27"). */
const hm = (min: number) => { const m = Math.round(min); return `${Math.floor(m / 60)}:${pad(m % 60)}`; };
const clock = (min: number) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
const shiftDay = (date: string, k: number) => { const d = parseLocalDate(date)!; d.setDate(d.getDate() + k); return toLocalDateStr(d); };
/** The Thai calendar day of an ISO instant. */
const bkkDate = (iso: string) => new Date(new Date(iso).getTime() + 7 * 3600_000).toISOString().slice(0, 10);
const nameOf = (p: { accounts: Account[] | null; person_user_id: number }) =>
  p.accounts?.length ? p.accounts.map(a => a.display_name ?? a.username).join(' + ') : `#${p.person_user_id}`;
const usernamesOf = (p: { accounts: Account[] | null }) => p.accounts?.map(a => a.username).join(' + ') ?? '';
/** 5 steps of 2 hours (§6b): < 2 · 2–4 · 4–6 · 6–8 · 8 h or more. */
const heatStep = (min: number) => Math.min(4, Math.floor(min / 120));

// Timeline geometry. Both charts get the same width, name column and summary column, so an
// hour in the timeline sits exactly over the same hour in the per-hour bars below it.
// They widen with the window; below this they scroll sideways.
const MIN_W = 880;
const NAME_W = 176;
const SUM_W = 124;
const ROW_H = 28;
const BAR_H = 12;
const AXIS_H = 22;
const HOURS_H = 84, NOW_LANE = 14;
// Recharts styling shared with the app's report charts (RepoRecoveredChart, CollectionDailyChart).
const TICK = { fontSize: 10, fill: 'var(--color-subtle)' };
const COUNT_LABEL_STYLE = { fontSize: 11, fontWeight: 600, fill: 'var(--color-fg)' };
const BAR_FILL = 'var(--chart-1)';

type ChartRow =
  | { key: string; kind: 'group'; label: string; n: number; span: [number, number] }
  | { key: string; kind: 'person'; p: Person; span: [number, number] };
type ShapeProps = { x: number; y: number; width: number; height: number; payload: ChartRow };
type TickProps = { x: number; y: number; payload: { value: string } };

/** Mouse points to open the detail; a finger taps (the same row again or anywhere else closes). */
function usePointerKind() {
  const kind = useRef<string>('mouse');
  return { onPointerDown: (e: React.PointerEvent) => { kind.current = e.pointerType; }, isMouse: () => kind.current === 'mouse' };
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function DayView({ res, wide }: { res: DayRes; wide: boolean }) {
  const { t } = useTranslation();
  const [showAbsent, setShowAbsent] = useState(false);
  const people = res.people;
  const role = (code: string | null) => (code ? t(`role.${code}`, { defaultValue: code }) : '—');
  const companyLevel = t('staffOnline.companyLevel');
  const lo = res.window_start_min;
  const hi = res.window_end_min;
  const hourTicks = Array.from({ length: (hi - lo) / 60 + 1 }, (_, i) => lo + i * 60);
  const hourLabel = (min: number) => ((min / 60) % 2 === 1 ? `${pad(min / 60)}:00` : '');
  // Group headers only for the whole company; the RPC's order decides the groups' order.
  const rows = useMemo(() => {
    const out: ChartRow[] = [];
    let last: number | null | undefined;
    people.forEach(p => {
      if (wide && p.branch_id !== last) {
        last = p.branch_id;
        out.push({ key: `g${p.branch_id ?? 0}`, kind: 'group', label: p.branch_name ?? companyLevel, n: people.filter(q => q.branch_id === p.branch_id).length, span: [lo, hi] });
      }
      out.push({ key: `p${p.person_user_id}`, kind: 'person', p, span: [lo, hi] });
    });
    return out;
  }, [people, wide, companyLevel, lo, hi]);
  const byKey = useMemo(() => new Map(rows.map(r => [r.key, r])), [rows]);
  const perHour = hourTicks.slice(0, -1).map((m, h) => ({ mid: m + 30, n: people.filter(p => (p.min_by_hour[h] ?? 0) > 0).length }));
  // "Now" exists only today and inside the counted hours (§3a now_min).
  const inWindow = res.is_today && res.now_min != null && res.now_min >= lo && res.now_min <= hi;
  const nowOnline = inWindow ? people.filter(p => p.on_at_close).length : null;
  // First in never counts a tab left open overnight, or every day would say 07:00 (§6a).
  const real = people.filter(p => !p.carried_in);
  const firstIn = real.length ? real.map(p => p.first_in).sort()[0] : null;
  const avg = people.length ? people.reduce((a, p) => a + p.online_min, 0) / people.length : 0;
  const which = res.is_today ? 'today' : 'thatDay';
  // Not recorded / before recording started are never shown as "nobody online" (§7).
  const notRecorded = !res.recorded;
  const before = !notRecorded && people.length === 0 && (!res.recorded_since || res.date < bkkDate(res.recorded_since));
  const normal = !notRecorded && !before;
  const [widthBox, box] = useBoxSize({ w: MIN_W, h: 0 });
  const W = Math.max(MIN_W, box.w);
  const plotW = W - NAME_W - SUM_W;

  // One shape per row: the bar spans the whole window [lo, hi], so its x/width ARE the hour
  // scale — every period is placed inside it. Groups draw a band only.
  const RowShape = (props: unknown) => {
    const { x, y, width, height, payload: r } = props as ShapeProps;
    const xOf = (min: number) => x + ((Math.max(lo, Math.min(hi, min)) - lo) / (hi - lo)) * width;
    // The band sits in the bars' layer, above the hour grid, so it redraws the grid's lines
    // across itself (Ton: the lines must cross the group bands), dashes in step with the grid's.
    if (r.kind === 'group') {
      const top = y + 3;
      return (
        <g>
          <rect x={0} y={top} width={W} height={height - 6} rx={3} fill="var(--color-surface-shallow)" />
          {hourTicks.map(h => (
            <line key={h} x1={xOf(h)} x2={xOf(h)} y1={top} y2={top + height - 6}
              stroke="var(--color-line)" strokeDasharray="3 3" strokeDashoffset={(top - AXIS_H) % 6} />
          ))}
        </g>
      );
    }
    const p = r.p;
    const cy = y + height / 2;
    return (
      <g data-testid="staff-row">
        {p.periods.map(([a, b], j) => {
          const xa = xOf(a);
          const carried = p.carried_in && j === 0;
          return (
            <rect key={j} x={xa} y={cy - BAR_H / 2} width={Math.max(2, xOf(b) - xa)} height={BAR_H} rx={2}
              fill={BAR_FILL} fillOpacity={carried ? 0.4 : 1}
              stroke={carried ? BAR_FILL : 'none'} strokeDasharray={carried ? '3 2' : undefined} />
          );
        })}
        {p.on_at_close && inWindow && <circle cx={xOf(p.periods[p.periods.length - 1]?.[1] ?? lo)} cy={cy} r={3.5} fill="var(--color-success)" stroke="var(--color-surface)" strokeWidth={1} />}
      </g>
    );
  };

  const NameTick = (props: unknown) => {
    const { y, payload } = props as TickProps;
    const r = byKey.get(payload.value);
    if (!r) return null;
    const left = 8;
    if (r.kind === 'group') {
      return <text x={left} y={y + 4} fontSize={11.5} fontWeight={600} fill="var(--color-fg)">{clip(r.label, 40)} · {t('staffOnline.people', { count: r.n })}</text>;
    }
    const nAcc = r.p.accounts?.length ?? 0;
    return (
      <g>
        <text x={left} y={y - 1} fontSize={11.5} fontWeight={600} fill="var(--color-fg)">{clip(nameOf(r.p), 24)}</text>
        <text x={left} y={y + 10} fontSize={9.5} fill="var(--color-subtle)">{role(r.p.role_code)}{nAcc > 1 ? ` · ${t('staffOnline.accounts', { count: nAcc })}` : ''}</text>
      </g>
    );
  };

  const SumTick = (props: unknown) => {
    const { y, payload } = props as TickProps;
    const r = byKey.get(payload.value);
    if (!r || r.kind === 'group') return null;
    const p = r.p;
    const right = W - 6;
    return (
      <g style={{ fontVariantNumeric: 'tabular-nums' }}>
        <text x={right} y={y - 1} textAnchor="end" fontSize={11} fill="var(--color-fg)">
          {p.carried_in ? t('staffOnline.leftOpen') : p.first_in}–{p.on_at_close && inWindow ? t('staffOnline.now') : p.last_out}
        </text>
        <text x={right} y={y + 10} textAnchor="end" fontSize={9.5} fill="var(--color-subtle)">
          {t('staffOnline.hours', { hm: hm(p.online_min) })}{p.period_count > 1 ? ` · ${t('staffOnline.periods', { count: p.period_count })}` : ''}{p.incomplete ? ' ⚠' : ''}
        </text>
      </g>
    );
  };

  const RowTip = ({ active, payload }: { active?: boolean; payload?: Array<{ payload: ChartRow }> }) => {
    const r = active ? payload?.[0]?.payload : undefined;
    if (!r || r.kind === 'group') return null;
    const hv = r.p;
    return (
      <div className="rounded-md border border-line bg-surface shadow-md px-3 py-2 text-xs min-w-56 max-w-96 flex flex-col gap-1" data-testid="staff-row-detail">
        <div className="font-semibold text-sm">{nameOf(hv)}</div>
        <div className="text-subtle">{usernamesOf(hv)} · {role(hv.role_code)}{hv.branch_name ? ` · ${hv.branch_name}` : ''}</div>
        <div className="tabular-nums">{hv.periods.map(([a, b]) => `${clock(a)}–${clock(b)}`).join(' · ')}</div>
        <div className="text-subtle">
          {t('staffOnline.total', { hm: hm(hv.online_min) })}
          {hv.longest_break_min > 0 ? ` · ${t('staffOnline.longestGap', { hm: hm(hv.longest_break_min) })}` : ''}
        </div>
        {hv.carried_in && <div className="text-subtle">{t('staffOnline.carriedNote', { from: clock(lo) })}</div>}
        {hv.overlap_min > 0 && <div className="text-subtle">{t('staffOnline.overlapNote', { n: hv.overlap_min })}</div>}
        {hv.incomplete && <div className="text-warning-fg">⚠ {t('staffOnline.rowIncomplete')}</div>}
      </div>
    );
  };

  const HourTip = ({ active, payload }: { active?: boolean; payload?: Array<{ payload: { mid: number; n: number } }> }) => {
    const h = active ? payload?.[0]?.payload : undefined;
    if (!h) return null;
    return (
      <div className="rounded-md border border-line bg-surface shadow-md px-3 py-2 text-xs">
        <span className="tabular-nums">{clock(h.mid - 30)}–{clock(h.mid + 30)}</span> · <b>{t('staffOnline.people', { count: h.n })}</b>
      </div>
    );
  };

  // The absent accounts, under the same group headers as the timeline.
  const absentGroups = useMemo(() => {
    const out: { label: string | null; items: Absent[] }[] = [];
    res.absent.forEach(a => {
      const label = wide ? a.branch_name ?? companyLevel : null;
      const g = out.find(x => x.label === label);
      if (g) g.items.push(a); else out.push({ label, items: [a] });
    });
    return out;
  }, [res.absent, wide, companyLevel]);

  return (
    <>
      {res.incomplete && !notRecorded && (
        <div className="alert alert-warning mb-2" data-testid="staff-incomplete">
          <TriangleAlert size={16} /><span className="text-xs">{t(`staffOnline.incomplete_${which}`)}</span>
        </div>
      )}
      {notRecorded && <p className="sim__staff-empty" data-testid="staff-not-recorded">{t('staffOnline.notRecorded')}</p>}
      {before && <p className="sim__staff-empty" data-testid="staff-before">{t('staffOnline.beforeRecording')}</p>}
      {normal && (
        <div className="sim__staff-stats" data-testid="staff-stats">
          <div className="sim__kpi"><label>{t(`staffOnline.stat.online_${which}`)}</label><strong>{t('staffOnline.people', { count: people.length })}</strong></div>
          {nowOnline != null && (
            <div className="sim__kpi"><label>{t('staffOnline.stat.now')}</label><strong>{t('staffOnline.people', { count: nowOnline })}</strong><small>{t('staffOnline.stat.asOf', { time: clock(res.now_min ?? 0) })}</small></div>
          )}
          <div className="sim__kpi"><label>{t('staffOnline.stat.firstIn')}</label><strong className="tabular-nums">{firstIn ?? '—'}</strong><small>{t('staffOnline.stat.firstInSub')}</small></div>
          <div className="sim__kpi"><label>{t('staffOnline.stat.average')}</label><strong className="tabular-nums">{people.length ? t('staffOnline.hours', { hm: hm(avg) }) : '—'}</strong><small>{t('staffOnline.stat.averageSub')}</small></div>
        </div>
      )}
      {normal && people.length === 0 && (
        <p className="sim__staff-empty" data-testid="staff-nobody">{t(`staffOnline.nobody_${which}`, { from: clock(lo), to: clock(hi) })}</p>
      )}
      {normal && people.length > 0 && (
        <>
          <div ref={widthBox} className="sim__staff-scroll better-scroll [&_*:focus]:outline-none" data-testid="staff-timeline" role="img" aria-label={t('staffOnline.timelineLabel')}>
            <BarChart layout="vertical" data={rows} width={W} height={AXIS_H + rows.length * ROW_H + 4}
              margin={{ top: 0, right: 0, bottom: 4, left: 0 }} barCategoryGap={0}>
              <CartesianGrid horizontal={false} stroke="var(--color-line)" strokeDasharray="3 3" />
              <XAxis type="number" orientation="top" domain={[lo, hi]} ticks={hourTicks} tickFormatter={hourLabel}
                tick={TICK} tickLine={false} axisLine={{ stroke: 'var(--color-line)' }} height={AXIS_H} />
              <YAxis type="category" dataKey="key" width={NAME_W} tick={NameTick} tickLine={false} axisLine={false} interval={0} />
              <YAxis yAxisId="sum" orientation="right" type="category" dataKey="key" width={SUM_W} tick={SumTick} tickLine={false} axisLine={false} interval={0} />
              <ChartTooltip content={<RowTip />} cursor={{ fill: 'var(--color-surface-hover)' }} wrapperStyle={{ zIndex: 20 }} isAnimationActive={false} />
              {inWindow && res.now_min != null && <ReferenceLine x={res.now_min} stroke="var(--color-danger)" strokeDasharray="3 3" />}
              <Bar dataKey="span" shape={RowShape} isAnimationActive={false} />
            </BarChart>
          </div>
          <div className="sim__staff-scroll better-scroll mt-1 [&_*:focus]:outline-none" data-testid="staff-per-hour">
            <BarChart data={perHour} width={W} height={HOURS_H + (inWindow ? NOW_LANE : 0)} margin={{ top: 16 + (inWindow ? NOW_LANE : 0), right: SUM_W, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--color-line)" strokeDasharray="3 3" />
              <XAxis type="number" dataKey="mid" domain={[lo, hi]} ticks={hourTicks} tickFormatter={hourLabel}
                tick={TICK} tickLine={false} axisLine={{ stroke: 'var(--color-line)' }} allowDataOverflow />
              {/* Counts sit on the bars, so the axis keeps only its width (the hours line up)
                  and carries the chart's name. */}
              <YAxis width={NAME_W} tick={false} tickLine={false} axisLine={false} allowDecimals={false}
                label={{ value: t('staffOnline.perHour'), position: 'insideLeft', offset: 8, style: { fontSize: 11, fill: 'var(--color-subtle)', textAnchor: 'start' }, angle: 0 }} />
              <ChartTooltip content={<HourTip />} cursor={{ fill: 'var(--color-surface-hover)' }} wrapperStyle={{ zIndex: 20 }} isAnimationActive={false} />
              {inWindow && res.now_min != null && (
                <ReferenceLine x={res.now_min} stroke="var(--color-danger)" strokeDasharray="3 3"
                  label={(lp: { viewBox?: { x?: number } }) => {
                    // Its own lane above the counts, so no count can cover it; kept inside the plot.
                    const x = Math.min(Math.max(lp.viewBox?.x ?? 0, NAME_W + 32), W - SUM_W - 32);
                    return <text x={x} y={11} textAnchor="middle" fontSize={10} fill="var(--color-danger-fg)">{t('staffOnline.nowAt', { time: clock(res.now_min ?? 0) })}</text>;
                  }} />
              )}
              <Bar dataKey="n" fill={BAR_FILL} barSize={plotW / perHour.length - 6} radius={[2, 2, 0, 0]} isAnimationActive={false}>
                <LabelList dataKey="n" position="top" style={COUNT_LABEL_STYLE} formatter={(v: unknown) => (Number(v) > 0 ? String(v) : '')} />
              </Bar>
            </BarChart>
          </div>
          <div className="sim__staff-legend">
            <div className="sim__staff-legend-items">
              <span><i style={{ background: BAR_FILL }} />{t('staffOnline.legend.online')}</span>
              {people.some(p => p.carried_in) && <span><i className="sim__staff-swatch--carried" />{t('staffOnline.legend.carried', { from: clock(lo) })}</span>}
              {inWindow && <span><i className="sim__staff-swatch--dot" />{t('staffOnline.legend.stillOnline')}</span>}
            </div>
          </div>
        </>
      )}
      {normal && res.absent.length > 0 && (
        <div className="mt-3 border-t border-line pt-2" data-testid="staff-absent">
          <Button variant="ghost" size="sm" aria-expanded={showAbsent} onClick={() => setShowAbsent(v => !v)}
            endIcon={showAbsent ? <ChevronUp /> : <ChevronDown />}>
            {t(`staffOnline.absent_${which}`, { count: res.absent.length })}
          </Button>
          {showAbsent && (
            <div className="flex flex-col gap-3 mt-1 px-2" data-testid="staff-absent-list">
              {absentGroups.map(g => (
                <div key={g.label ?? 'all'} className="flex flex-col gap-1">
                  {g.label && <div className="text-xs font-semibold">{g.label} · {t('staffOnline.accounts', { count: g.items.length })}</div>}
                  <ul className="grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-x-4 gap-y-1 m-0 p-0 list-none">
                    {g.items.map(a => (
                      <li key={a.user_id} className="min-w-0 flex flex-col leading-tight py-0.5">
                        <span className="text-sm truncate">{a.display_name ?? a.username}</span>
                        <span className="text-xs text-subtle truncate">{role(a.role_code)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
}

function MonthView({ res, wide, onPickDay }: { res: MonthRes; wide: boolean; onPickDay: (date: string) => void }) {
  const { t, i18n } = useTranslation();
  const [hover, setHover] = useState<{ p: MonthPerson; date: string; c: MonthCell } | null>(null);
  const pointer = usePointerKind();
  const role = (code: string | null) => (code ? t(`role.${code}`, { defaultValue: code }) : '—');
  const companyLevel = t('staffOnline.companyLevel');
  const ym = res.month.slice(0, 7);
  const days = Array.from({ length: res.days_in_month }, (_, i) => `${ym}-${pad(i + 1)}`);
  // A faint dashed line between days, as the day view's hour grid, and a light tint on Saturday
  // and Sunday so the weeks read at a glance (Ton: a stripe, not a strong line). Today keeps its colour.
  const dayCol = (d: string, i: number) => {
    const wd = dow(d);
    return `sim__staff-day${wd === 6 || wd === 0 ? ' sim__staff-day--wkend' : ''}${i === days.length - 1 ? ' sim__staff-day--last' : ''}${d === res.today ? ' sim__staff-today' : ''}`;
  };
  const sinceDay = res.recorded_since ? bkkDate(res.recorded_since) : null;
  const dayLabel = (d: string) => formatDateTime(`${d}T12:00:00+07:00`, i18n.language, false);
  const dow = (d: string) => parseLocalDate(d)!.getDay();
  const people = res.people;

  // Mouse: point shows the line, a click opens that day. Finger: the first tap shows the line
  // (with a link), the same cell again opens the day (§6b).
  const onCell = (p: MonthPerson, d: string, c: MonthCell) => {
    if (pointer.isMouse() || (hover && hover.p.person_user_id === p.person_user_id && hover.date === d)) onPickDay(d);
    else setHover({ p, date: d, c });
  };

  if (!res.recorded) return <p className="sim__staff-empty" data-testid="staff-not-recorded">{t('staffOnline.notRecorded')}</p>;
  if (people.length === 0) return <p className="sim__staff-empty" data-testid="staff-month-empty">{t('staffOnline.monthEmpty')}</p>;

  let last: number | null | undefined;
  return (
    <>
      <p className="sim__staff-hoverline" data-testid="staff-month-line">
        {hover ? (
          <>
            <b>{nameOf(hover.p)}</b> · {dayLabel(hover.date)} · <span className="tabular-nums">
              {hover.c.carried_in ? t('staffOnline.leftOpen') : hover.c.first_in}–{hover.c.on_at_close && hover.date === res.today ? t('staffOnline.now') : hover.c.last_out}
            </span> · {t('staffOnline.total', { hm: hm(hover.c.online_min) })} · {t('staffOnline.periods', { count: hover.c.period_count })}
            {hover.c.incomplete ? ` · ${t('staffOnline.rowIncomplete')}` : ''}
            {' '}<button type="button" className="text-primary-fg hover:underline bg-transparent border-none p-0 cursor-pointer" onClick={() => onPickDay(hover.date)}>{t('staffOnline.openTimeline')}</button>
          </>
        ) : t('staffOnline.monthHint')}
      </p>
      <div className="sim__staff-scroll better-scroll">
        <table className="sim__staff-month" data-testid="staff-month">
          <thead>
            <tr>
              <th className="sim__staff-who" />
              {days.map((d, i) => (
                <th key={d} className={`${dayCol(d, i)}${dow(d) === 0 ? ' sim__staff-sun' : ''}`}>
                  {/* Every day up to today opens that day — the nightly summary may have missed it (§4). */}
                  <button type="button" disabled={d > res.today} aria-label={dayLabel(d)} onClick={() => onPickDay(d)}>{Number(d.slice(8))}</button>
                </th>
              ))}
              <th className="sim__staff-sum">{t('staffOnline.daysOn')}</th>
              <th className="sim__staff-sum">{t('staffOnline.avgPerDay')}</th>
            </tr>
          </thead>
          <tbody>
            {people.flatMap(p => {
              const head = wide && p.branch_id !== last;
              last = p.branch_id;
              const out: ReactNode[] = [];
              // The branch band, as in the day view: the day lines run across it.
              if (head) out.push(
                <tr key={`g${p.person_user_id}`} className="sim__staff-mgroup">
                  <td className="sim__staff-who">{p.branch_name ?? companyLevel}</td>
                  {days.map((d, i) => <td key={d} className={dayCol(d, i)} />)}
                  <td /><td />
                </tr>,
              );
              out.push(
                <tr key={p.person_user_id} data-testid="staff-month-row">
                  <td className="sim__staff-who"><b>{nameOf(p)}</b><small>{role(p.role_code)}</small></td>
                  {days.map((d, i) => {
                    const c = p.days[d];
                    const faded = d > res.today || !sinceDay || d < sinceDay;
                    const picked = hover?.p.person_user_id === p.person_user_id && hover.date === d;
                    return (
                      <td key={d} className={dayCol(d, i)}>
                        {c ? (
                          <button type="button" className={`sim__staff-cell sim__heat-${heatStep(c.online_min)}${picked ? ' sim__staff-cell--picked' : ''}`}
                            aria-label={`${nameOf(p)} ${dayLabel(d)} ${t('staffOnline.total', { hm: hm(c.online_min) })}`}
                            onPointerDown={pointer.onPointerDown}
                            onPointerEnter={e => { if (e.pointerType === 'mouse') setHover({ p, date: d, c }); }}
                            onPointerLeave={e => { if (e.pointerType === 'mouse') setHover(null); }}
                            onClick={() => onCell(p, d, c)}>
                            {c.incomplete ? '!' : c.carried_in ? '‹' : ''}
                          </button>
                        ) : (
                          <span className={`sim__staff-cell sim__staff-cell--off${faded ? ' sim__staff-cell--faded' : ''}`} />
                        )}
                      </td>
                    );
                  })}
                  <td className="sim__staff-sum">{p.days_on}</td>
                  <td className="sim__staff-sum">{hm(p.total_min / Math.max(1, p.days_on))}</td>
                </tr>,
              );
              return out;
            })}
          </tbody>
        </table>
      </div>
      {/* Two titled groups, each sample drawn as the real cell (Ton: the old one-line key was a grey wall). */}
      <div className="sim__staff-legend sim__staff-legend--titled" data-testid="staff-month-legend">
        <div>
          <h4>{t('staffOnline.legendTitle.heat')}</h4>
          <div className="sim__staff-legend-items">
            {[0, 1, 2, 3, 4].map(s => <span key={s}><span className={`sim__staff-cell sim__heat-${s}`} />{t(`staffOnline.heat.s${s}`)}</span>)}
          </div>
        </div>
        <div>
          <h4>{t('staffOnline.legendTitle.marks')}</h4>
          <div className="sim__staff-legend-items">
            <span><span className="sim__staff-cell sim__heat-4">‹</span>{t('staffOnline.mark.carried')}</span>
            <span><span className="sim__staff-cell sim__heat-4">!</span>{t('staffOnline.mark.incomplete')}</span>
            <span><span className="sim__staff-cell sim__staff-legend-blank" />{t('staffOnline.mark.blank')}</span>
          </div>
        </div>
      </div>
    </>
  );
}

export function SimulationStaff({ target, stack, onClose, onForbidden }: {
  target: StaffTarget;
  stack: WindowStack;
  onClose: () => void;
  onForbidden: (err: ApiError) => void;
}) {
  const { t, i18n } = useTranslation();
  const [view, setView] = useState<'day' | 'month'>('day');
  // null = today: asked without p_date, the answer's date + is_today decide (§7 "เราเลือก").
  const [date, setDate] = useState<string | null>(null);
  const [month, setMonth] = useState<string | null>(null);
  // Today as the database said it last — caps ›, the date picker and the month picker.
  const [today, setToday] = useState<string | null>(null);
  const wide = target.scope === 'company';
  // One scope id only — a pool never goes with p_branch_id / p_company_id (pool §2).
  const scopeParams = target.scope === 'branch' ? { p_branch_id: target.branch.id }
    : target.scope === 'pool' ? { p_pool_id: target.poolId }
    : { p_company_id: target.companyId };
  const key = staffTargetKey(target);

  const opts = { staleTime: 0, gcTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false, refetchOnMount: 'always' as const, retry: false };
  const dayQ = useQuery({
    queryKey: ['simulation', 'staff-day', key, date],
    queryFn: async () => {
      const r = await apiClient.rpc<DayRes>('fn_staff_online_day', date ? { p_date: date, ...scopeParams } : scopeParams);
      if (r.is_today) setToday(r.date);
      return r;
    },
    enabled: view === 'day',
    ...opts,
  });
  const monthQ = useQuery({
    queryKey: ['simulation', 'staff-month', key, month],
    queryFn: async () => {
      const r = await apiClient.rpc<MonthRes>('fn_staff_online_month', month ? { p_month: month, ...scopeParams } : scopeParams);
      setToday(r.today);
      return r;
    },
    enabled: view === 'month',
    ...opts,
  });
  const q = view === 'day' ? dayQ : monthQ;

  // Lost the permission while the window was open: close, say so, reload my-permissions (§5).
  const forbidden = q.error instanceof ApiError && q.error.code === 'AUTH.AUTH.FORBIDDEN';
  const reported = useRef<unknown>(null);
  if (forbidden && reported.current !== q.error) {
    reported.current = q.error;
    queueMicrotask(() => onForbidden(q.error as ApiError));
  }

  const errorText = (() => {
    if (!q.error || forbidden) return null;
    const code = q.error instanceof ApiError ? q.error.code : '';
    if (code === 'CORE.NOT_FOUND.BRANCH') return t('staffOnline.errBranch');
    if (code === 'CORE.NOT_FOUND.COMPANY') return t('staffOnline.errCompany');
    if (code === 'PARTNER.NOT_FOUND.POOL') return t('staffOnline.errPool');
    return t('staffOnline.errGeneric');
  })();

  const shownDate = date ?? dayQ.data?.date ?? today;
  const isToday = date == null || (dayQ.data?.date === date && dayQ.data.is_today) || (today != null && date >= today);
  const shownMonth = month ?? monthQ.data?.month ?? (today ? `${today.slice(0, 7)}-01` : null);
  const goDay = (d: string | null) => setDate(d && today && d >= today ? null : d);
  const toMonth = () => {
    const base = shownDate ?? today;
    setMonth(base ? `${base.slice(0, 7)}-01` : null);
    setView('month');
  };
  const pickDay = (d: string) => { goDay(d); setView('day'); };
  // The counted hours come from the last day answer; the month answer has none (§3a) → 07:00–23:00.
  const lastWin = useRef({ lo: 420, hi: 1380 });
  if (dayQ.data) lastWin.current = { lo: dayQ.data.window_start_min, hi: dayQ.data.window_end_min };
  const win = lastWin.current;
  const since = (view === 'day' ? dayQ.data?.recorded_since : monthQ.data?.recorded_since) ?? null;

  // A pool's header is its name from hq.pools[] (pool §2 "เราเลือก").
  const name = target.scope === 'branch' ? target.branch.name
    : target.scope === 'pool' ? target.name
    : `${target.name} · ${t('simulation.wholeCompany', { count: target.branchIds.length })}`;

  return (
    // 920: the timeline and per-hour charts are 880px wide.
    <SimWindow id="staff" openWidth={920} resizable maximizable stack={stack} onClose={onClose} className="sim__collect sim__staff-win"
      role="dialog" aria-label={`${t('staffOnline.title')} ${name}`} data-testid="sim-staff-window" data-scope={target.scope}
      head={<h3>{t('staffOnline.title')} · {name}</h3>}>
      <div className="sim__staff-toolbar">
        {view === 'day' ? (
          <div className="flex items-center gap-1.5" data-testid="staff-day-nav">
            <Button variant="outline" size="sm" aria-label={t('staffOnline.prevDay')} disabled={!shownDate}
              startIcon={<ChevronLeft />} onClick={() => shownDate && goDay(shiftDay(shownDate, -1))} />
            <div className="w-[9.5rem]">
              <DatePicker size="sm" value={parseLocalDate(shownDate)} aria-label={t('staffOnline.pickDate')}
                datePickerProps={today ? { maxDate: parseLocalDate(today)! } : undefined}
                onChange={d => { const s = toLocalDateStr(d); if (s) goDay(s); }} />
            </div>
            <Button variant="outline" size="sm" aria-label={t('staffOnline.nextDay')} disabled={!shownDate || isToday}
              startIcon={<ChevronRight />} onClick={() => shownDate && goDay(shiftDay(shownDate, 1))} />
            {!isToday && <Button variant="ghost" size="sm" data-testid="staff-today" onClick={() => setDate(null)}>{t('staffOnline.today')}</Button>}
          </div>
        ) : (
          <div data-testid="staff-month-nav">
            <MonthPicker value={parseLocalDate(shownMonth) ?? new Date()} lang={i18n.language}
              max={today ? parseLocalDate(`${today.slice(0, 7)}-01`)! : undefined}
              onChange={m => setMonth(toLocalDateStr(m))} />
          </div>
        )}
        <div className="flex items-center gap-1.5">
          <div className="btn-group" role="group" aria-label={t('staffOnline.viewLabel')}>
            {(['day', 'month'] as const).map(v => (
              <Button key={v} size="sm" variant={v === view ? 'solid' : 'outline'} color={v === view ? 'primary' : 'default'}
                aria-pressed={v === view} data-testid={`staff-view-${v}`}
                onClick={() => { if (v === view) return; if (v === 'month') toMonth(); else setView('day'); }}>
                {t(`staffOnline.view_${v}`)}
              </Button>
            ))}
          </div>
          <Tooltip content={t('staffOnline.refresh')}>
            <Button variant="ghost" size="sm" aria-label={t('staffOnline.refresh')} data-testid="staff-refresh"
              startIcon={<RefreshCw className={q.isFetching ? 'animate-spin' : undefined} />} onClick={() => q.refetch()} />
          </Tooltip>
        </div>
      </div>

      {errorText && <div className="alert alert-danger" data-testid="staff-error"><span className="text-sm">{errorText}</span></div>}
      {!q.error && !q.data && <p className="sim__staff-empty">{t('common.loading')}</p>}
      {!q.error && q.data && (
        <div className={q.isFetching ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
          {view === 'day' && dayQ.data && <DayView key={`${key}-${dayQ.data.date}`} res={dayQ.data} wide={wide} />}
          {view === 'month' && monthQ.data && <MonthView key={`${key}-${monthQ.data.month}`} res={monthQ.data} wide={wide} onPickDay={pickDay} />}
        </div>
      )}
      {/* What the numbers mean, under a line at the foot of both views (it used to crowd the title bar). */}
      <div className="sim__staff-notes" data-testid="staff-notes">
        <Info size={13} aria-hidden />
        <ul>
          <li>{t('staffOnline.note.online')}</li>
          <li>{t('staffOnline.note.window', { from: clock(win.lo), to: clock(win.hi) })}</li>
          <li>{t('staffOnline.note.linked')}</li>
          {since && <li data-testid="staff-since">{t('staffOnline.since')} <DateTime value={since} showTime /> — {t('staffOnline.sinceTail')}</li>}
        </ul>
      </div>
    </SimWindow>
  );
}
