/* The month of โทรแจ้งค้างชำระ as bars and as a calendar, and one shop table for the month and
 * for a day. One bar per day, height = `rung_count` (people), split by outcome; the backend
 * guarantees the four add up to it. Same looks as เก็บค่างวด(รายวัน), the page this one is
 * modelled on (UI 189 §1). */

import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { X } from 'lucide-react';
import { PopOver } from 'tsp-form';
import { Baht } from '../../../components/Baht';
import { DateTime } from '../../../components/DateTime';
import { SegmentBar } from '../../../components/SegmentBar';
import { SWATCH_TEXT_SHIFT } from '../../../components/CollectionDailyChart';
import { useDayHover, useMonthGrid } from '../../../components/monthGrid';
import { OUTCOMES, OUTCOME_COLOR, outcomeCount, type BranchFigures, type CallDay, type CallFigures, type Outcome } from './overdueCallApi';

type BarPoint = Record<Outcome, number> & { dayNum: number; topKey: Outcome | null; src: CallDay };

export const OverdueCallChart = memo(function OverdueCallChart({ days, onDayClick, isTouch }: {
  days: CallDay[];
  /** Mouse: opens the day's list. Touch: selects the day (there is no hover to read first). */
  onDayClick: (day: CallDay) => void;
  isTouch: boolean;
}) {
  const points = useMemo<BarPoint[]>(() => days.map(d => ({
    HEARD: d.heard_count, EARLY: d.early_count, MISSED: d.missed_count, FAULT: d.fault_count,
    topKey: [...OUTCOMES].reverse().find(o => outcomeCount(d, o) > 0) ?? null,
    dayNum: Number(d.day.slice(8, 10)),
    src: d,
  })), [days]);
  return (
    // A click focuses the chart's svg; its focus ring drew a box across the plot.
    <div className="w-full h-full [&_*:focus]:outline-none" data-testid="overdue-call-bars">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart
          data={points}
          margin={{ top: 16, right: 8, bottom: 4, left: 8 }}
          barCategoryGap="12%"
          style={{ cursor: 'pointer' }}
          onClick={isTouch ? undefined : (state) => {
            const i = Number(state?.activeIndex);
            if (Number.isInteger(i) && points[i]) onDayClick(points[i].src);
          }}
        >
          <CartesianGrid vertical={false} stroke="var(--color-line)" strokeDasharray="3 3" />
          <XAxis dataKey="dayNum" tick={{ fontSize: 10, fill: 'var(--color-subtle)' }} tickLine={false}
            axisLine={{ stroke: 'var(--color-line)' }} interval="preserveStartEnd" minTickGap={4} />
          <YAxis tick={{ fontSize: 10, fill: 'var(--color-subtle)' }} tickLine={false} axisLine={false} width={32} allowDecimals={false} />
          <Tooltip cursor={{ fill: 'var(--color-surface-hover)' }} wrapperStyle={{ zIndex: 20 }}
            content={isTouch ? () => null : <ChartTooltip />} />
          {OUTCOMES.map(o => (
            <Bar key={o} dataKey={o} stackId="a" fill={OUTCOME_COLOR[o]} isAnimationActive={false}
              onClick={isTouch ? (entry: { payload?: BarPoint }) => { if (entry?.payload) onDayClick(entry.payload.src); } : undefined}>
              {/* Every part carries the label and only the day's top one fills it in: recharts
                  draws none on a part of zero height. */}
              <LabelList dataKey={(p: BarPoint) => (p.topKey === o ? p.src.rung_count : '')} position="top"
                style={{ fontSize: 10, fontWeight: 600, fill: 'var(--color-subtle)' }} />
            </Bar>
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
});

function ChartTooltip({ active, payload }: { active?: boolean; payload?: { payload: BarPoint }[] }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border border-line bg-surface-elevated shadow-md px-3 py-2 text-xs">
      <CallDayTip day={payload[0].payload.src} />
    </div>
  );
}

export function CallLegend() {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-x-4 gap-y-1 flex-wrap text-xs text-subtle">
      {OUTCOMES.map(o => (
        <span key={o} className="inline-flex items-center gap-1.5">
          <span className="w-3 h-3 rounded-sm shrink-0" style={{ background: OUTCOME_COLOR[o] }} />
          <span style={SWATCH_TEXT_SHIFT}>{t(`overdueCall.outcome.${o}`)}</span>
        </span>
      ))}
    </div>
  );
}

function CallStrip({ figures }: { figures: CallFigures }) {
  if (figures.rung_count <= 0) return null;
  return (
    <SegmentBar max={figures.rung_count}
      segments={OUTCOMES.map(o => ({ value: outcomeCount(figures, o), color: OUTCOME_COLOR[o] }))} />
  );
}

const TIP_BRANCHES = 6;

/** One day: the bar's hover, the calendar's hover and the touch card. */
export function CallDayTip({ day }: { day: CallDay }) {
  const { t } = useTranslation();
  const branches = day.by_branch.length > 1 ? day.by_branch : [];
  return (
    <div className="tabular-nums flex flex-col gap-2 min-w-56">
      <div className="flex items-baseline justify-between gap-4">
        <span className="font-semibold">
          <DateTime value={day.day} showTime={false} />
          {day.is_today && <span className="text-primary-fg"> · {t('collectionDaily.today')}</span>}
        </span>
        {day.rung_count > 0 && <span className="font-semibold">{t('overdueCall.people', { count: day.rung_count })}</span>}
      </div>
      {day.rung_count === 0 ? <div className="text-subtle">{t('overdueCall.noCalls')}</div> : (
        <>
          <CallStrip figures={day} />
          <div className="grid grid-cols-[auto_1fr_auto] items-center gap-x-2 gap-y-1">
            {OUTCOMES.filter(o => outcomeCount(day, o) > 0).map(o => (
              <div key={o} className="contents">
                <span className="w-2.5 h-2.5 rounded-sm" style={{ background: OUTCOME_COLOR[o] }} />
                <span style={SWATCH_TEXT_SHIFT}>{t(`overdueCall.outcome.${o}`)}</span>
                <span className="text-right" style={SWATCH_TEXT_SHIFT}>{outcomeCount(day, o)}</span>
              </div>
            ))}
          </div>
          {day.paid_after_count > 0 && (
            <div className="flex justify-between gap-4 border-t border-line pt-1.5">
              <span className="text-subtle">{t('overdueCall.paidAfter')}</span>
              <span>{day.paid_after_count} · <Baht value={day.paid_after_amount} /></span>
            </div>
          )}
          {branches.length > 0 && (
            <div className="border-t border-line pt-1.5 grid grid-cols-[1fr_auto] gap-x-4 gap-y-0.5 text-subtle">
              {branches.slice(0, TIP_BRANCHES).map(b => (
                <div key={b.branch_id} className="contents"><span className="truncate">{b.branch_name}</span><span className="text-right">{b.rung_count}</span></div>
              ))}
              {branches.length > TIP_BRANCHES && <span>{t('overdueCall.moreBranches', { count: branches.length - TIP_BRANCHES })}</span>}
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function OverdueCallCalendar({ month, days, waitingToday, selectedDay, onDayClick }: {
  month: Date;
  days: CallDay[];
  /** People the system will still call today; null = not known or not this month. */
  waitingToday: number | null;
  selectedDay: string | null;
  onDayClick: (day: CallDay) => void;
}) {
  const { t, i18n } = useTranslation();
  const dayByIso = useMemo(() => new Map(days.map(d => [d.day, d])), [days]);
  const { cells, weekdayLabels } = useMonthGrid(month, i18n.language);
  const { hoverDay, anchorRef, close, scheduleClose, openAt } = useDayHover();
  const hoverPoint = hoverDay ? dayByIso.get(hoverDay) : undefined;

  return (
    <div className="select-none" data-testid="overdue-call-calendar">
      <div className="grid grid-cols-7">
        {weekdayLabels.map((label, i) => (
          <div key={i} className={`text-center text-xs py-1.5 text-subtle ${i === 0 || i === 6 ? 'bg-surface-hover' : ''} ${i === 0 ? 'rounded-tl-md' : ''} ${i === 6 ? 'rounded-tr-md' : ''}`}>
            {label}
          </div>
        ))}
        {cells.map(c => {
          const d = c.inMonth ? dayByIso.get(c.iso) : undefined;
          const called = !!d && d.rung_count > 0;
          const waiting = d?.is_today && waitingToday ? waitingToday : 0;
          return (
            <div key={c.iso} className={`p-0.5 sm:p-1 min-w-0 ${c.weekend ? 'bg-surface-hover' : ''}`}>
              <div
                role={d ? 'button' : undefined}
                tabIndex={d ? 0 : undefined}
                data-day={c.iso}
                className={`@container h-full min-h-16 sm:min-h-[6.25rem] rounded-md border px-1 sm:px-1.5 py-1 flex flex-col gap-0.5 min-w-0 bg-surface
                  ${d?.is_today ? 'border-primary border-2' : 'border-line-subtle'}
                  ${d ? 'cursor-pointer hover:border-primary' : ''}
                  ${selectedDay === c.iso ? 'border-primary bg-primary-soft' : ''}
                  ${d?.is_future ? 'opacity-50' : ''}
                  ${!c.inMonth ? 'opacity-40 border-transparent bg-transparent' : ''}`}
                onPointerEnter={called ? (e) => { if (e.pointerType === 'mouse') openAt(e.currentTarget, c.iso); } : undefined}
                onPointerLeave={called ? (e) => { if (e.pointerType === 'mouse') scheduleClose(); } : undefined}
                onClick={d ? () => { close(); onDayClick(d); } : undefined}
                onKeyDown={d ? (e) => {
                  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onDayClick(d); }
                } : undefined}
              >
                <span className={`text-xs tabular-nums ${d?.is_today ? 'text-primary-fg font-semibold' : 'text-subtle'}`}>{c.dayNum}</span>
                {waiting > 0 && (
                  <span className="text-[10px] leading-tight text-primary-fg" data-testid="overdue-call-cell-waiting">{t('overdueCall.cellWaiting', { count: waiting })}</span>
                )}
                {called && (
                  <div className="mt-auto flex flex-col gap-0.5 min-w-0">
                    <span className="text-xs sm:text-sm font-semibold tabular-nums leading-tight">
                      {d.rung_count}
                      <span className="font-normal text-subtle max-sm:hidden @max-[4rem]:hidden"> {t('overdueCall.peopleUnit', { count: d.rung_count })}</span>
                    </span>
                    <CallStrip figures={d} />
                    <div className="flex flex-wrap gap-x-1.5 max-sm:hidden">
                      {OUTCOMES.filter(o => outcomeCount(d, o) > 0).map(o => (
                        <span key={o} className="inline-flex items-center gap-0.5 text-[10px] leading-4 tabular-nums text-subtle">
                          <span className="w-1.5 h-1.5 rounded-full" style={{ background: OUTCOME_COLOR[o] }} />
                          <span style={SWATCH_TEXT_SHIFT}>{outcomeCount(d, o)}</span>
                        </span>
                      ))}
                    </div>
                    {d.paid_after_count > 0 && (
                      <span className="text-[10px] leading-tight text-subtle max-sm:hidden">{t('overdueCall.cellPaid', { count: d.paid_after_count })}</span>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <PopOver isOpen={!!hoverPoint} onClose={close} triggerRef={anchorRef} placement="bottom" align="center" maxWidth="22rem" className="bg-surface-elevated">
        <div className="px-3 py-2 text-xs pointer-events-none">{hoverPoint && <CallDayTip day={hoverPoint} />}</div>
      </PopOver>
    </div>
  );
}

/** The month or a day split by shop. `waiting` adds today's column, and the shops that only have
 *  someone waiting. Pressing a shop narrows to it; pressing the picked one shows all again. */
export function CallBranchTable({ rows, waiting, picked, onPick }: {
  rows: BranchFigures[];
  waiting?: { branch_id: number; branch_name: string; waiting_count: number }[];
  picked: string;
  onPick: (branchId: string) => void;
}) {
  const { t } = useTranslation();
  const waitingOf = new Map(waiting?.map(w => [w.branch_id, w.waiting_count]));
  const shown: { branch_id: number; branch_name: string; f: BranchFigures | null }[] = [
    ...rows.map(f => ({ branch_id: f.branch_id, branch_name: f.branch_name, f })),
    ...(waiting ?? []).filter(w => !rows.some(r => r.branch_id === w.branch_id)).map(w => ({ ...w, f: null })),
  ];
  const th = 'sticky top-0 bg-surface font-normal pb-1 border-b border-line align-bottom text-right pl-3';
  const td = 'text-right py-1 pl-3';
  return (
    <table className="w-full tabular-nums text-xs" data-testid="overdue-call-branches">
      <thead>
        <tr className="text-subtle">
          <th className={`${th} !text-left !pl-2`}>{t('collectionDaily.colBranch')}</th>
          {waiting && <th className={th}>{t('overdueCall.colWaiting')}</th>}
          <th className={th}>{t('overdueCall.colCalled')}</th>
          <th className={th}>{t('overdueCall.outcome.HEARD')}</th>
          <th className={th}>{t('overdueCall.outcome.MISSED')}</th>
          <th className={`${th} pr-3`}>{t('overdueCall.paidAfter')}</th>
        </tr>
      </thead>
      <tbody>
        {shown.map(({ branch_id, branch_name, f }) => {
          const on = picked === String(branch_id);
          return (
            <tr key={branch_id} className={`cursor-pointer hover:bg-surface-hover ${on ? 'bg-surface-hover' : ''}`}
              onClick={() => onPick(on ? '' : String(branch_id))} data-branch-id={branch_id}>
              <td className="text-left py-1 pl-2 pr-1">
                <button type="button" className="inline-flex items-center gap-1 text-left text-primary-fg hover:underline cursor-pointer" aria-pressed={on}
                  onClick={(e) => { e.stopPropagation(); onPick(on ? '' : String(branch_id)); }}>
                  {branch_name}{on && <X size={12} className="shrink-0" />}
                </button>
              </td>
              {waiting && <td className={td}>{waitingOf.get(branch_id) ?? '-'}</td>}
              <td className={td}>{f?.rung_count ?? '-'}</td>
              <td className={td}>{f?.heard_count ?? '-'}</td>
              <td className={td}>{f?.missed_count ?? '-'}</td>
              <td className={`${td} pr-3`}>{f?.paid_after_count ?? '-'}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
