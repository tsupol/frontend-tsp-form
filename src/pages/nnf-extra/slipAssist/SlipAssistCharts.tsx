/* The month of ช่วยตรวจสลิป as bars and as a calendar, and one shop table for the month and for a
 * day. One bar per day, height = `slip_count`, split by what the system found; "only flagged"
 * leaves out what matched, since about 91% does and the part worth looking at was a hairline.
 * Same looks as โทรแจ้งค้างชำระ, the page this one is modelled on (work order 2095 §1). */

import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { X } from 'lucide-react';
import { PopOver } from 'tsp-form';
import { DateTime } from '../../../components/DateTime';
import { SegmentBar } from '../../../components/SegmentBar';
import { useMediaQuery } from '../../../hooks/useMediaQuery';
import { SWATCH_TEXT_SHIFT } from '../../../components/CollectionDailyChart';
import { useDayHover, useMonthGrid } from '../../../components/monthGrid';
import { FLAGGED_PARTS, PARTS, PART_COLOR, partCount, shownCount, type BranchSlips, type Part, type SlipDay, type SlipsWaiting } from './slipAssistApi';

const partsOf = (flaggedOnly: boolean) => (flaggedOnly ? FLAGGED_PARTS : PARTS);

type BarPoint = Record<Part, number> & { dayNum: number; topKey: Part | null; shown: number; src: SlipDay };

export const SlipAssistChart = memo(function SlipAssistChart({ days, flaggedOnly, onDayClick, isTouch }: {
  days: SlipDay[];
  flaggedOnly: boolean;
  /** Mouse: opens the day's list. Touch: selects the day (there is no hover to read first). */
  onDayClick: (day: SlipDay) => void;
  isTouch: boolean;
}) {
  const parts = partsOf(flaggedOnly);
  const isPhone = useMediaQuery('(max-width: 639px)');
  const points = useMemo<BarPoint[]>(() => days.map(d => ({
    MATCH: partCount(d, 'MATCH'), UNREADABLE: partCount(d, 'UNREADABLE'), READING: partCount(d, 'READING'),
    FLAGGED: partCount(d, 'FLAGGED'), AUTO_REJECTED: partCount(d, 'AUTO_REJECTED'),
    topKey: [...partsOf(flaggedOnly)].reverse().find(p => partCount(d, p) > 0) ?? null,
    shown: shownCount(d, flaggedOnly),
    dayNum: Number(d.day.slice(8, 10)),
    src: d,
  })), [days, flaggedOnly]);
  // 31 bars on a phone are 10px apart: three-digit figures ran into each other, and a tap says them.
  const hasRoomForFigures = !isPhone || points.every(p => p.shown < 100);
  return (
    // A click focuses the chart's svg; its focus ring drew a box across the plot.
    <div className="w-full h-full [&_*:focus]:outline-none" data-testid="slip-assist-bars">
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
          {parts.map(p => (
            <Bar key={p} dataKey={p} stackId="a" fill={PART_COLOR[p]} isAnimationActive={false}
              onClick={isTouch ? (entry: { payload?: BarPoint }) => { if (entry?.payload) onDayClick(entry.payload.src); } : undefined}>
              {/* Every part carries the label and only the day's top one fills it in: recharts
                  draws none on a part of zero height. */}
              <LabelList dataKey={(b: BarPoint) => (hasRoomForFigures && b.topKey === p ? b.shown : '')} position="top"
                style={{ fontSize: isPhone ? 8 : 10, fontWeight: 600, fill: 'var(--color-subtle)' }} />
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
      <SlipDayTip day={payload[0].payload.src} />
    </div>
  );
}

export function SlipLegend({ flaggedOnly }: { flaggedOnly: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-x-4 gap-y-1 flex-wrap text-xs text-subtle" data-testid="slip-assist-legend">
      {partsOf(flaggedOnly).map(p => (
        <span key={p} className="inline-flex items-center gap-1.5">
          <span className="w-3 h-3 rounded-sm shrink-0" style={{ background: PART_COLOR[p] }} />
          <span style={SWATCH_TEXT_SHIFT}>{t(`slipAssist.part.${p}`)}</span>
        </span>
      ))}
    </div>
  );
}

function SlipStrip({ day, flaggedOnly }: { day: SlipDay; flaggedOnly: boolean }) {
  const max = shownCount(day, flaggedOnly);
  if (max <= 0) return null;
  return <SegmentBar max={max} segments={partsOf(flaggedOnly).map(p => ({ value: partCount(day, p), color: PART_COLOR[p] }))} />;
}

const TIP_BRANCHES = 6;

/** One day: the bar's hover, the calendar's hover and the touch card. Always the whole day. */
export function SlipDayTip({ day }: { day: SlipDay }) {
  const { t } = useTranslation();
  const branches = day.by_branch.length > 1 ? day.by_branch : [];
  const flags = ([['DUPLICATE', day.duplicate_count], ['AMOUNT_DIFF', day.amount_diff_count], ['DATE_DIFF', day.date_diff_count]] as const).filter(([, n]) => n > 0);
  return (
    <div className="tabular-nums flex flex-col gap-2 min-w-56">
      <div className="flex items-baseline justify-between gap-4">
        <span className="font-semibold">
          <DateTime value={day.day} showTime={false} />
          {day.is_today && <span className="text-primary-fg"> · {t('collectionDaily.today')}</span>}
        </span>
        {day.slip_count > 0 && <span className="font-semibold">{t('slipAssist.slips', { count: day.slip_count })}</span>}
      </div>
      {day.slip_count === 0 ? <div className="text-subtle">{t('slipAssist.noSlips')}</div> : (
        <>
          <SlipStrip day={day} flaggedOnly={false} />
          <div className="grid grid-cols-[auto_1fr_auto] items-center gap-x-2 gap-y-1">
            {PARTS.filter(p => partCount(day, p) > 0).map(p => (
              <div key={p} className="contents">
                <span className="w-2.5 h-2.5 rounded-sm" style={{ background: PART_COLOR[p] }} />
                <span style={SWATCH_TEXT_SHIFT}>{t(`slipAssist.part.${p}`)}</span>
                <span className="text-right" style={SWATCH_TEXT_SHIFT}>{partCount(day, p)}</span>
                {p === 'FLAGGED' && (
                  <span className="col-start-2 col-span-2 text-subtle">
                    {flags.map(([f, n]) => `${t(`slipAssist.result.${f}`)} ${n}`).join(' · ')}
                  </span>
                )}
              </div>
            ))}
          </div>
          {day.waiting_count > 0 && (
            <div className="flex justify-between gap-4 border-t border-line pt-1.5">
              <span className="text-subtle">{t('slipAssist.waiting')}</span><span>{day.waiting_count}</span>
            </div>
          )}
          {branches.length > 0 && (
            <div className="border-t border-line pt-1.5 grid grid-cols-[1fr_auto] gap-x-4 gap-y-0.5 text-subtle">
              {branches.slice(0, TIP_BRANCHES).map(b => (
                <div key={b.branch_id} className="contents"><span className="truncate">{b.branch_name}</span><span className="text-right">{b.slip_count}</span></div>
              ))}
              {branches.length > TIP_BRANCHES && <span>{t('overdueCall.moreBranches', { count: branches.length - TIP_BRANCHES })}</span>}
            </div>
          )}
        </>
      )}
    </div>
  );
}

export function SlipAssistCalendar({ month, days, flaggedOnly, selectedDay, onDayClick }: {
  month: Date;
  days: SlipDay[];
  flaggedOnly: boolean;
  selectedDay: string | null;
  onDayClick: (day: SlipDay) => void;
}) {
  const { t, i18n } = useTranslation();
  const dayByIso = useMemo(() => new Map(days.map(d => [d.day, d])), [days]);
  const { cells, weekdayLabels } = useMonthGrid(month, i18n.language);
  const { hoverDay, anchorRef, close, scheduleClose, openAt } = useDayHover();
  const hoverPoint = hoverDay ? dayByIso.get(hoverDay) : undefined;

  return (
    <div className="select-none" data-testid="slip-assist-calendar">
      <div className="grid grid-cols-7">
        {weekdayLabels.map((label, i) => (
          <div key={i} className={`text-center text-xs py-1.5 text-subtle ${i === 0 || i === 6 ? 'bg-surface-hover' : ''} ${i === 0 ? 'rounded-tl-md' : ''} ${i === 6 ? 'rounded-tr-md' : ''}`}>
            {label}
          </div>
        ))}
        {cells.map(c => {
          const d = c.inMonth ? dayByIso.get(c.iso) : undefined;
          const shown = d ? shownCount(d, flaggedOnly) : 0;
          const hasSlips = !!d && d.slip_count > 0;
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
                onPointerEnter={hasSlips ? (e) => { if (e.pointerType === 'mouse') openAt(e.currentTarget, c.iso); } : undefined}
                onPointerLeave={hasSlips ? (e) => { if (e.pointerType === 'mouse') scheduleClose(); } : undefined}
                onClick={d ? () => { close(); onDayClick(d); } : undefined}
                onKeyDown={d ? (e) => {
                  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onDayClick(d); }
                } : undefined}
              >
                <span className={`text-xs tabular-nums ${d?.is_today ? 'text-primary-fg font-semibold' : 'text-subtle'}`}>{c.dayNum}</span>
                {d && d.waiting_count > 0 && (
                  <span className="text-[10px] leading-tight text-primary-fg" data-testid="slip-assist-cell-waiting">{t('slipAssist.cellWaiting', { count: d.waiting_count })}</span>
                )}
                {d && shown > 0 && (
                  <div className="mt-auto flex flex-col gap-0.5 min-w-0">
                    <span className="text-xs sm:text-sm font-semibold tabular-nums leading-tight">
                      {shown}
                      <span className="font-normal text-subtle max-sm:hidden @max-[4rem]:hidden"> {t('slipAssist.slipsUnit', { count: shown })}</span>
                    </span>
                    <SlipStrip day={d} flaggedOnly={flaggedOnly} />
                    <div className="flex flex-col max-sm:hidden @max-[4rem]:hidden">
                      {FLAGGED_PARTS.filter(p => partCount(d, p) > 0).map(p => (
                        <span key={p} className="flex items-center gap-1 text-[10px] leading-4 tabular-nums text-subtle min-w-0">
                          <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: PART_COLOR[p] }} />
                          <span className="truncate" style={SWATCH_TEXT_SHIFT}>{t(`slipAssist.partShort.${p}`)} {partCount(d, p)}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <PopOver isOpen={!!hoverPoint} onClose={close} triggerRef={anchorRef} placement="bottom" align="center" maxWidth="22rem" className="bg-surface-elevated">
        <div className="px-3 py-2 text-xs pointer-events-none">{hoverPoint && <SlipDayTip day={hoverPoint} />}</div>
      </PopOver>
    </div>
  );
}

/** The month or a day split by shop. `waitingNow` (the month's table) puts what waits right now in
 *  the waiting column, and adds the shops that only have that; a day shows its own. Pressing a shop
 *  narrows to it; pressing the picked one shows all again. */
export function SlipBranchTable({ rows, waitingNow, picked, onPick }: {
  rows: BranchSlips[];
  waitingNow?: SlipsWaiting['by_branch'];
  picked: string;
  onPick: (branchId: string) => void;
}) {
  const { t } = useTranslation();
  const now = new Map(waitingNow?.map(w => [w.branch_id, w.waiting_count]));
  const shown: { branch_id: number; branch_name: string; f: BranchSlips | null }[] = [
    ...rows.map(f => ({ branch_id: f.branch_id, branch_name: f.branch_name, f })),
    ...(waitingNow ?? []).filter(w => !rows.some(r => r.branch_id === w.branch_id)).map(w => ({ ...w, f: null })),
  ];
  const th = 'sticky top-0 bg-surface font-normal pb-1 border-b border-line align-bottom text-right pl-3';
  const td = 'text-right py-1 pl-3';
  return (
    <table className="w-full tabular-nums text-xs" data-testid="slip-assist-branches">
      <thead>
        <tr className="text-subtle">
          <th className={`${th} !text-left !pl-2`}>{t('collectionDaily.colBranch')}</th>
          <th className={th}>{t('slipAssist.colSlips')}</th>
          <th className={th}>{t('slipAssist.part.FLAGGED')}</th>
          <th className={th}>{t('slipAssist.part.AUTO_REJECTED')}</th>
          <th className={`${th} pr-3`}>{t(waitingNow ? 'slipAssist.waitingNow' : 'slipAssist.waiting')}</th>
        </tr>
      </thead>
      <tbody>
        {shown.map(({ branch_id, branch_name, f }) => {
          const on = picked === String(branch_id);
          const waiting = waitingNow ? now.get(branch_id) ?? 0 : f?.waiting_count ?? 0;
          return (
            <tr key={branch_id} className={`cursor-pointer hover:bg-surface-hover ${on ? 'bg-surface-hover' : ''}`}
              onClick={() => onPick(on ? '' : String(branch_id))} data-branch-id={branch_id}>
              <td className="text-left py-1 pl-2 pr-1">
                <button type="button" className="inline-flex items-center gap-1 text-left text-primary-fg hover:underline cursor-pointer" aria-pressed={on}
                  onClick={(e) => { e.stopPropagation(); onPick(on ? '' : String(branch_id)); }}>
                  {branch_name}{on && <X size={12} className="shrink-0" />}
                </button>
              </td>
              <td className={td}>{f?.slip_count ?? '-'}</td>
              <td className={td}>{f?.flagged_count ?? '-'}</td>
              <td className={td}>{f?.auto_rejected_count ?? '-'}</td>
              <td className={`${td} pr-3`}>{waiting || '-'}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
