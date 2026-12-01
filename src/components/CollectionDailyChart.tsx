import { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { fmtCurrency } from '../lib/format';
import { DateTime } from './DateTime';
import { fmtCompact } from './ContractsOpenedChart';
import {
  COLOR_CLOSED, COLOR_COLLECTED, COLOR_NOT_DUE, COLOR_PROMISED, COLOR_SLIP, COLOR_UNPAID,
  GROUP_CODES, GROUP_COLOR, collectedLabelKey, segmentsOf,
  type CollectionDay, type CollectionFigures, type GroupCode,
} from '../pages/accounting/collectionDailyTypes';

/* ───────────────────────────────────────────────────────────────────────────
 * เก็บค่างวด(รายวัน) bars — ONE bar per day, height = `expected_total`,
 * split bottom → top by §3 "สีในแท่ง": collected · slip waiting · promised ·
 * broken + no promise (one red block, no line between) · not due · closed.
 * Each segment is one RPC field; nothing is summed here. No minimum segment
 * height (a thin part would make the whole bar the wrong height) — small
 * amounts are read from the hover.
 * Spec: UI_FEEDBACK/2026-12-01_IMPLEMENT_collection_daily_1857.md §3, §5.5
 * ─────────────────────────────────────────────────────────────────────────── */

const SEGMENT_KEYS = ['collected', 'SLIP_PENDING', 'PROMISED', 'BROKEN', 'NO_PROMISE', 'NOT_DUE', 'CLOSED'] as const;
type SegmentKey = typeof SEGMENT_KEYS[number];

const SEGMENT_FILL: Record<SegmentKey, string> = {
  collected: COLOR_COLLECTED,
  SLIP_PENDING: COLOR_SLIP,
  PROMISED: COLOR_PROMISED,
  BROKEN: COLOR_UNPAID,
  NO_PROMISE: COLOR_UNPAID,
  NOT_DUE: COLOR_NOT_DUE,
  CLOSED: COLOR_CLOSED,
};

type BarPoint = Record<SegmentKey, number> & {
  day: string;
  dayNum: number;
  pctLabel: string;
  /** The highest segment with money in it — the % label sits on it. */
  topKey: SegmentKey | null;
  src: CollectionDay;
};

const PCT_LABEL_STYLE = { fontSize: 9, fontWeight: 600, fill: 'var(--color-subtle)' };

export const CollectionDailyChart = memo(function CollectionDailyChart({ days, onDayClick, showBranches, isTouch }: {
  days: CollectionDay[];
  /** Mouse: opens the day's contract list. Touch: selects the day (the page
   *  then shows its figures and a "ดูรายสัญญา" button — no hover on touch). */
  onDayClick: (day: CollectionDay) => void;
  /** Several branches in play → the hover gets the per-branch table. */
  showBranches: boolean;
  isTouch: boolean;
}) {
  const points = useMemo<BarPoint[]>(() => days.map(d => {
    const segs = Object.fromEntries(segmentsOf(d).map(s => [s.key, s.value])) as Record<SegmentKey, number>;
    const topKey = [...SEGMENT_KEYS].reverse().find(k => segs[k] > 0) ?? null;
    return {
      ...segs,
      topKey,
      day: d.day,
      dayNum: Number(d.day.slice(8, 10)),
      // The RPC's %, rounded for the narrow bar top; the hover has it exact.
      pctLabel: d.expected_total > 0 && d.collection_pct != null ? `${Math.round(d.collection_pct)}%` : '',
      src: d,
    };
  }), [days]);
  const wide = useMemo(() => window.matchMedia('(min-width: 640px)').matches, []);

  return (
    // A click focuses the chart's svg; its browser focus ring drew a white box
    // across the plot. Keyboard users still get the tooltip from the arrows.
    <div className="w-full h-full [&_*:focus]:outline-none">
    <ResponsiveContainer width="100%" height="100%">
      <BarChart
        data={points}
        margin={{ top: wide ? 16 : 8, right: 8, bottom: 4, left: 8 }}
        barCategoryGap="12%"
        style={{ cursor: 'pointer' }}
        // Mouse: anywhere in a day's column (the hover already tracks it).
        // Touch: the tapped segment says its own day (below) — the chart-level
        // index is not set by a tap and pointed every tap at day 1.
        onClick={isTouch ? undefined : (state) => {
          const i = Number(state?.activeIndex);
          if (Number.isInteger(i) && points[i]) onDayClick(points[i].src);
        }}
      >
        <CartesianGrid vertical={false} stroke="var(--color-line)" strokeDasharray="3 3" />
        <XAxis
          dataKey="dayNum"
          tick={{ fontSize: 10, fill: 'var(--color-subtle)' }}
          tickLine={false}
          axisLine={{ stroke: 'var(--color-line)' }}
          interval="preserveStartEnd"
          minTickGap={4}
        />
        <YAxis
          tick={{ fontSize: 10, fill: 'var(--color-subtle)' }}
          tickLine={false}
          axisLine={false}
          width={44}
          tickFormatter={fmtCompact}
        />
        <Tooltip
          cursor={{ fill: 'var(--color-surface-hover)' }}
          // Touch has no hover: the tap selects the day and the page shows its
          // card under the chart instead. The tooltip stays live (it is what
          // tells onClick which day was tapped — forcing it inactive made
          // every tap land on day 1) but draws nothing.
          allowEscapeViewBox={{ x: false, y: showBranches }}
          position={showBranches ? { y: 0 } : undefined}
          wrapperStyle={{ zIndex: 20 }}
          content={isTouch ? () => null : <ChartTooltip showBranches={showBranches} />}
        />
        {SEGMENT_KEYS.map((key, i) => (
          <Bar
            key={key}
            dataKey={key}
            stackId="a"
            fill={SEGMENT_FILL[key]}
            isAnimationActive={false}
            onClick={isTouch ? (entry: { payload?: BarPoint }) => { if (entry?.payload) onDayClick(entry.payload.src); } : undefined}
            radius={i === SEGMENT_KEYS.length - 1 ? [2, 2, 0, 0] : undefined}
          >
            {wide && (
              // recharts draws no label on a zero-height segment, so every
              // segment carries one and only a day's top segment fills it in.
              <LabelList
                dataKey={(p: BarPoint) => (p.topKey === key ? p.pctLabel : '')}
                position="top"
                style={PCT_LABEL_STYLE}
              />
            )}
          </Bar>
        ))}
      </BarChart>
    </ResponsiveContainer>
    </div>
  );
});

interface TooltipPayloadItem { payload: BarPoint }
function ChartTooltip({ active, payload, showBranches }: { active?: boolean; payload?: TooltipPayloadItem[]; showBranches: boolean }) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="rounded-md border border-line bg-surface shadow-md px-3 py-2 text-xs">
      <CollectionDayBreakdown day={payload[0].payload.src} showBranches={showBranches} />
    </div>
  );
}

/** Legend — 5 entries (§3), plus "สัญญาปิดแล้ว" when the month has some.
 *  The red entry is the one block of broken + no promise. */
export function CollectionLegend({ totals }: { totals: CollectionFigures }) {
  const { t } = useTranslation();
  const items: { color: string; label: string }[] = [
    { color: COLOR_COLLECTED, label: t('collectionDaily.legendCollected') },
    { color: COLOR_SLIP, label: t('collectionDaily.legendSlip') },
    { color: COLOR_PROMISED, label: t('collectionDaily.legendPromised') },
    { color: COLOR_UNPAID, label: t('collectionDaily.legendUnpaid') },
    { color: COLOR_NOT_DUE, label: t('collectionDaily.legendNotDue') },
  ];
  if ((totals.groups.CLOSED?.remaining ?? 0) > 0) items.push({ color: COLOR_CLOSED, label: t('collectionDaily.legendClosed') });
  return (
    <div className="flex items-center gap-x-4 gap-y-1 flex-wrap text-xs text-subtle">
      {items.map(it => (
        <span key={it.label} className="inline-flex items-center gap-1.5">
          <span className="w-3 h-3 rounded-sm shrink-0" style={{ background: it.color }} />
          {it.label}
        </span>
      ))}
    </div>
  );
}

/** One day's figures — the bar hover, the calendar hover and the touch card.
 *  Colour is never the only cue: every coloured line carries its label and
 *  amount (§3). */
export function CollectionDayBreakdown({ day, showBranches }: { day: CollectionDay; showBranches: boolean }) {
  const { t } = useTranslation();
  const g = (c: GroupCode) => day.groups[c] ?? { installments: 0, remaining: 0 };
  const lines: { key: string; color: string; label: string; value: number }[] = [
    { key: 'collected', color: COLOR_COLLECTED, label: t(collectedLabelKey(day)), value: day.collected_total },
    { key: 'SLIP_PENDING', color: COLOR_SLIP, label: t('collectionDaily.group.SLIP_PENDING'), value: g('SLIP_PENDING').remaining },
    { key: 'PROMISED', color: COLOR_PROMISED, label: t('collectionDaily.group.PROMISED'), value: g('PROMISED').remaining },
    { key: 'BROKEN', color: COLOR_UNPAID, label: t('collectionDaily.group.BROKEN'), value: g('BROKEN').remaining },
    { key: 'NO_PROMISE', color: COLOR_UNPAID, label: t('collectionDaily.group.NO_PROMISE'), value: g('NO_PROMISE').remaining },
    { key: 'NOT_DUE', color: COLOR_NOT_DUE, label: t('collectionDaily.group.NOT_DUE'), value: g('NOT_DUE').remaining },
    { key: 'CLOSED', color: COLOR_CLOSED, label: t('collectionDaily.group.CLOSED'), value: g('CLOSED').remaining },
  ];
  const branches = showBranches && day.by_branch.length > 1 ? day.by_branch : null;

  return (
    <div className="min-w-56">
      <div className="font-semibold flex items-center gap-2">
        <DateTime value={day.day} showTime={false} />
        {day.is_today && <span className="text-primary-fg">{t('collectionDaily.today')}</span>}
      </div>
      {day.expected_total === 0 ? (
        <div className="text-subtle mt-1">{t('collectionDaily.noDue')}</div>
      ) : (
        <>
          <div className="text-subtle mb-1.5 tabular-nums">
            {t('collectionDaily.contractsPaidOfDue', { paid: day.contracts_paid, due: day.contracts_due })}
          </div>
          <TipLine label={t('collectionDaily.expected')} value={`฿${fmtCurrency(day.expected_total)}`} strong />
          {lines.filter(l => l.key === 'collected' || l.value > 0).map(l => (
            <TipLine key={l.key} dot={l.color} label={l.label} value={`฿${fmtCurrency(l.value)}`} />
          ))}
          <TipLine label={t('collectionDaily.pct')} value={day.collection_pct == null ? '-' : `${day.collection_pct}%`} strong />
          {/* Detail of the green part — not colours in the bar. */}
          {day.collected_total > 0 && (
            <div className="mt-1 pt-1 border-t border-line">
              <TipLine label={t('collectionDaily.collectedOnTime')} value={`฿${fmtCurrency(day.collected_on_time)}`} muted />
              <TipLine label={t('collectionDaily.collectedLate')} value={`฿${fmtCurrency(day.collected_late)}`} muted />
            </div>
          )}
          {/* Today: "ยังไม่จ่าย". A future day has no unpaid figure at all —
              its grey part is "ยังไม่ถึงกำหนด", never an amount owed. */}
          {!day.is_future && day.outstanding_total > 0 && (
            <TipLine
              label={t(day.is_today ? 'collectionDaily.unpaidToday' : 'collectionDaily.outstanding')}
              value={`฿${fmtCurrency(day.outstanding_total)}`}
              muted
            />
          )}
          {/* All seven groups by installment count. */}
          <div className="mt-1.5 pt-1 border-t border-line grid grid-cols-2 gap-x-4">
            {GROUP_CODES.map(c => (
              <TipLine key={c} dot={GROUP_COLOR[c]} label={t(`collectionDaily.group.${c}`)} value={String(g(c).installments)} muted={g(c).installments === 0} />
            ))}
          </div>
          {branches && (
            <table className="w-full tabular-nums mt-2">
              <thead>
                <tr className="text-subtle border-b border-line">
                  <th className="text-left font-normal pb-1 pr-3">{t('collectionDaily.colBranch')}</th>
                  <th className="text-right font-normal pb-1 pl-2">{t('collectionDaily.colContracts')}</th>
                  <th className="text-right font-normal pb-1 pl-3">{t('collectionDaily.expected')}</th>
                  <th className="text-right font-normal pb-1 pl-3">{t(collectedLabelKey(day))}</th>
                  <th className="text-right font-normal pb-1 pl-3">%</th>
                </tr>
              </thead>
              <tbody className="[&>tr:first-child>td]:pt-1">
                {branches.map(b => (
                  <tr key={b.branch_id}>
                    <td className="text-left py-0.5 pr-3 whitespace-nowrap">{b.branch_name}</td>
                    <td className="text-right py-0.5 pl-2">{b.contracts_paid}/{b.contracts_due}</td>
                    <td className="text-right py-0.5 pl-3">{fmtCurrency(b.expected_total)}</td>
                    <td className="text-right py-0.5 pl-3">{fmtCurrency(b.collected_total)}</td>
                    <td className="text-right py-0.5 pl-3">{b.collection_pct == null ? '-' : b.collection_pct}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </div>
  );
}

function TipLine({ label, value, strong, muted, dot }: { label: string; value: string; strong?: boolean; muted?: boolean; dot?: string }) {
  return (
    <div className={`flex items-center justify-between gap-4 ${muted ? 'text-subtler' : ''}`}>
      <span className={`inline-flex items-center gap-1.5 min-w-0 ${muted ? '' : 'text-subtle'}`}>
        {dot && <span className="w-2 h-2 rounded-sm shrink-0" style={{ background: dot }} />}
        <span className="truncate">{label}</span>
      </span>
      <span className={`tabular-nums ${strong ? 'font-semibold' : ''}`}>{value}</span>
    </div>
  );
}

/** Horizontal version of the bar for a calendar cell or a card: full width =
 *  `expected_total`, same colours and order, each part one RPC field. */
export function CollectionStrip({ figures, className = 'h-1.5' }: { figures: CollectionFigures; className?: string }) {
  if (figures.expected_total <= 0) return null;
  return (
    <div className={`flex w-full overflow-hidden rounded-sm bg-surface-hover ${className}`}>
      {segmentsOf(figures).filter(s => s.value > 0).map(s => (
        <span key={s.key} className="h-full" style={{ width: `${(s.value / figures.expected_total) * 100}%`, background: s.color }} />
      ))}
    </div>
  );
}
