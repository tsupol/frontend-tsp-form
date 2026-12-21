import { Fragment, memo, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import {
  Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { fmtCurrency } from '../lib/format';
import { DateTime } from './DateTime';
import { SegmentBar } from './SegmentBar';
import { fmtCompact } from './ContractsOpenedChart';
import {
  COLOR_CLOSED, COLOR_COLLECTED, COLOR_NOT_DUE, COLOR_PROMISED, COLOR_SLIP, COLOR_UNPAID, COLOR_WAIT_LEGAL, COLOR_WAIT_REPO,
  GROUP_COLOR, collectedLabelKey, groupLabelKey, segmentsOf, shownFigure,
  type CollectionDay, type CollectionFigures, type ShownGroup,
} from '../pages/accounting/collectionDailyTypes';
import { Baht } from './Baht';

/* ───────────────────────────────────────────────────────────────────────────
 * เก็บค่างวด(รายวัน) bars — ONE bar per day, height = `expected_total`,
 * split bottom → top by §3 "สีในแท่ง": collected · slip waiting · promised ·
 * broken + no promise (one red block, no line between) · with the repo team
 * (violet) · awaiting legal action (blue) — WO 1988 §4 / WO 2070 · not due · closed.
 * Each segment is one RPC field; nothing is summed here. No minimum segment
 * height (a thin part would make the whole bar the wrong height) — small
 * amounts are read from the hover.
 * Spec: UI_FEEDBACK/2026-12-01_IMPLEMENT_collection_daily_1857.md §3, §5.5
 * ─────────────────────────────────────────────────────────────────────────── */

const SEGMENT_KEYS = ['collected', 'SLIP_PENDING', 'PROMISED', 'BROKEN', 'NO_PROMISE', 'WAIT_FOR_REPO', 'WAIT_FOR_LEGAL', 'NOT_DUE', 'CLOSED'] as const;
type SegmentKey = typeof SEGMENT_KEYS[number];

const SEGMENT_FILL: Record<SegmentKey, string> = {
  collected: COLOR_COLLECTED,
  SLIP_PENDING: COLOR_SLIP,
  PROMISED: COLOR_PROMISED,
  BROKEN: COLOR_UNPAID,
  NO_PROMISE: COLOR_UNPAID,
  WAIT_FOR_REPO: COLOR_WAIT_REPO,
  WAIT_FOR_LEGAL: COLOR_WAIT_LEGAL,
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

export const CollectionDailyChart = memo(function CollectionDailyChart({ days, onDayClick, isTouch }: {
  days: CollectionDay[];
  /** Mouse: opens the day's contract list. Touch: selects the day (the page
   *  then shows its figures and a "ดูรายสัญญา" button — no hover on touch). */
  onDayClick: (day: CollectionDay) => void;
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
          wrapperStyle={{ zIndex: 20 }}
          content={isTouch ? () => null : <ChartTooltip />}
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
function ChartTooltip({ active, payload }: { active?: boolean; payload?: TooltipPayloadItem[] }) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="rounded-md border border-line bg-surface-elevated shadow-md px-3 py-2 text-xs">
      <CollectionDayTip day={payload[0].payload.src} />
    </div>
  );
}

/** Text sits high in its line box in this font (room for Thai marks below), so a
 *  swatch centred on the line sits low. Words beside a swatch move down 0.12em: measured
 *  on screen 2026-12-14, that centres the swatch on "Collected" and on "เก็บได้แล้ว"
 *  (the theme's --text-shift-y, .06em, left it 1–2px low). Shared with the calendar. */
export const SWATCH_TEXT_SHIFT = { transform: 'translateY(0.12em)' } as const;
const TEXT_SHIFT = SWATCH_TEXT_SHIFT;

/** Legend — 5 entries (§3), plus "สัญญาปิดแล้ว" when the month has some.
 *  The red entry is the one block of broken + no promise. */
export function CollectionLegend({ totals }: { totals: CollectionFigures }) {
  const { t } = useTranslation();
  const items: { color: string; label: string }[] = [
    { color: COLOR_COLLECTED, label: t('collectionDaily.legendCollected') },
    { color: COLOR_SLIP, label: t('collectionDaily.legendSlip') },
    { color: COLOR_PROMISED, label: t('collectionDaily.legendPromised') },
    { color: COLOR_UNPAID, label: t('collectionDaily.legendUnpaid') },
  ];
  // WO 2070 §3.3 — one per status, each only when the month has some, like "closed".
  if ((shownFigure(totals.groups, 'WAIT_FOR_REPO')?.remaining ?? 0) > 0) items.push({ color: COLOR_WAIT_REPO, label: t('dunningZone.WAIT_FOR_REPO') });
  if ((shownFigure(totals.groups, 'WAIT_FOR_LEGAL')?.remaining ?? 0) > 0) items.push({ color: COLOR_WAIT_LEGAL, label: t('dunningZone.WAIT_FOR_LEGAL') });
  items.push({ color: COLOR_NOT_DUE, label: t('collectionDaily.legendNotDue') });
  if ((totals.groups.CLOSED?.remaining ?? 0) > 0) items.push({ color: COLOR_CLOSED, label: t('collectionDaily.legendClosed') });
  return (
    <div className="flex items-center gap-x-4 gap-y-1 flex-wrap text-xs text-subtle">
      {items.map(it => (
        <span key={it.label} className="inline-flex items-center gap-1.5">
          <span className="w-3 h-3 rounded-sm shrink-0" style={{ background: it.color }} />
          <span style={TEXT_SHIFT}>{it.label}</span>
        </span>
      ))}
    </div>
  );
}

/** One day in two lines — the bar hover, the calendar hover and the touch
 *  card. The full detail sits at the top of the day's list (§4), so a hover
 *  never needs to be reached into. */
export function CollectionDayTip({ day }: { day: CollectionDay }) {
  const { t } = useTranslation();
  // One row per part of the bar, in the bar's order; every figure is one RPC field.
  const rows: { key: string; color: string; label: string; installments: number; amount: number }[] = [
    { key: 'collected', color: COLOR_COLLECTED, label: t(collectedLabelKey(day)), installments: day.installments_paid, amount: day.collected_total },
    ...TIP_GROUPS
      .map(g => ({ g, f: shownFigure(day.groups, g) }))
      .filter(({ f }) => (f?.installments ?? 0) > 0 || (f?.remaining ?? 0) > 0)
      .map(({ g, f }) => ({ key: g, color: GROUP_COLOR[g], label: t(groupLabelKey(g)), installments: f?.installments ?? 0, amount: f?.remaining ?? 0 })),
  ];
  return (
    <div className="tabular-nums flex flex-col gap-2 min-w-56">
      <div className="flex items-baseline justify-between gap-4">
        <span className="font-semibold">
          <DateTime value={day.day} showTime={false} />
          {day.is_today && <span className="text-primary-fg"> · {t('collectionDaily.today')}</span>}
        </span>
        {day.expected_total > 0 && (
          <span className="font-semibold">{day.collection_pct == null ? '-' : `${day.collection_pct}%`}</span>
        )}
      </div>
      {day.expected_total === 0 ? (
        <div className="text-subtle">{t('collectionDaily.noDue')}</div>
      ) : (
        <>
          <div className="text-subtle">{t('collectionDaily.contractsPaidOfDue', { paid: day.contracts_paid, due: day.contracts_due })}</div>
          <CollectionStrip figures={day} />
          <div className="grid grid-cols-[auto_1fr_auto_auto] items-center gap-x-2 gap-y-1">
            {rows.map(r => (
              <Fragment key={r.key}>
                <span className="w-2.5 h-2.5 rounded-sm" style={{ background: r.color }} />
                <span className="truncate" style={TEXT_SHIFT}>{r.label}</span>
                <span className="text-right text-subtle" style={TEXT_SHIFT}>{t('collectionDaily.tipInstallments', { count: r.installments })}</span>
                <span className="text-right" style={TEXT_SHIFT}><Baht value={r.amount} /></span>
              </Fragment>
            ))}
          </div>
          <div className="flex justify-between gap-4 border-t border-line pt-1.5">
            <span className="text-subtle">{t('collectionDaily.expected')}</span>
            <span className="font-semibold"><Baht value={day.expected_total} /></span>
          </div>
        </>
      )}
    </div>
  );
}

/** The hover's rows after the green one, in the bar's order (bottom → top). The repo / legal
 *  group is two lines, one per status (owner, WO 2070 §3.4: "เมื่อชี้ ก็แยกให้ด้วย"). */
const TIP_GROUPS: ShownGroup[] = ['SLIP_PENDING', 'PROMISED', 'BROKEN', 'NO_PROMISE', 'WAIT_FOR_REPO', 'WAIT_FOR_LEGAL', 'NOT_DUE', 'CLOSED'];

/** One day split by branch — the folded part of the day list's header. */
/** The first and last columns carry their own side padding, so a hovered row's
 *  highlight reaches a little past the text; the caller pulls the box out by
 *  the same amount to keep the text on its edge.
 *  `onPick` makes each branch pressable (the day list narrows to it; the
 *  picked one shows an × and pressing it again clears). The header row stays
 *  put while a long table scrolls in its box, and the picked row is scrolled
 *  into view. */
export function CollectionBranchTable({ day, picked, onPick }: {
  day: CollectionDay;
  picked?: string;
  onPick?: (branchId: number) => void;
}) {
  const { t } = useTranslation();
  const pickedRow = useRef<HTMLTableRowElement>(null);
  useEffect(() => { pickedRow.current?.scrollIntoView({ block: 'nearest' }); }, [picked]);
  const th = 'sticky top-0 bg-surface font-normal pb-1 border-b border-line whitespace-nowrap';
  return (
    <table className="w-full tabular-nums text-xs">
      <thead>
        <tr className="text-subtle">
          <th className={`${th} text-left pl-2 pr-3`}>{t('collectionDaily.colBranch')}</th>
          <th className={`${th} text-right pl-2`}>{t('collectionDaily.colContracts')}</th>
          <th className={`${th} text-right pl-3`}>{t('collectionDaily.expected')}</th>
          <th className={`${th} text-right pl-3`}>{t(collectedLabelKey(day))}</th>
          <th className={`${th} text-right pl-3 pr-3`}>%</th>
        </tr>
      </thead>
      <tbody className="[&>tr:first-child>td]:pt-1">
        {day.by_branch.map(b => (
          <tr
            key={b.branch_id}
            ref={picked === String(b.branch_id) ? pickedRow : undefined}
            onClick={onPick ? () => onPick(b.branch_id) : undefined}
            className={onPick ? `cursor-pointer hover:bg-surface-hover ${picked === String(b.branch_id) ? 'bg-surface-hover' : ''}` : undefined}
            data-branch-id={b.branch_id}
          >
            <td className="text-left py-0.5 pl-2 pr-3 whitespace-nowrap">
              {onPick ? (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 text-primary-fg hover:underline cursor-pointer"
                  onClick={(e) => { e.stopPropagation(); onPick(b.branch_id); }}
                  aria-pressed={picked === String(b.branch_id)}
                  aria-label={picked === String(b.branch_id) ? t('collectionDaily.clearDayBranch', { name: b.branch_name }) : undefined}
                  data-testid={picked === String(b.branch_id) ? 'collection-day-branch-picked' : undefined}
                >
                  {b.branch_name}
                  {picked === String(b.branch_id) && <X size={12} className="shrink-0" />}
                </button>
              ) : b.branch_name}
            </td>
            <td className="text-right py-0.5 pl-2">{b.contracts_paid}/{b.contracts_due}</td>
            <td className="text-right py-0.5 pl-3">{fmtCurrency(b.expected_total)}</td>
            <td className="text-right py-0.5 pl-3">{fmtCurrency(b.collected_total)}</td>
            <td className="text-right py-0.5 pl-3 pr-3">{b.collection_pct == null ? '-' : b.collection_pct}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Horizontal version of the bar for a calendar cell or a card: full width =
 *  `expected_total`, same colours and order, each part one RPC field. */
export function CollectionStrip({ figures, className = '' }: { figures: CollectionFigures; className?: string }) {
  if (figures.expected_total <= 0) return null;
  return (
    <SegmentBar
      className={className}
      max={figures.expected_total}
      segments={segmentsOf(figures).map(s => ({ value: s.value, color: s.color }))}
    />
  );
}
