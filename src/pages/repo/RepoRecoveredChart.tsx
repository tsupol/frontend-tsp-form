import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import { DateTime } from '../../components/DateTime';
import type { RepoRecoveredDay } from './repoRecoveredApi';

/* ───────────────────────────────────────────────────────────────────────────
 * รายงานยึดเครื่อง — one bar per day of the month, height = recovered_count.
 * Same look as the รายงานเปิดสัญญา bars (grid, axes, palette slot, count over
 * the bar); recovery counts are a single figure, so one series, no stack.
 *
 * The rows are fn_repo_recovered_monthly's as sent: every day of the month,
 * zero-filled, sorted. Nothing is summed or derived here.
 *
 * Clicking anywhere in a day's column (a zero day too) picks that day; the
 * caller decides what a second click on the same day means.
 * Spec: UI_FEEDBACK/2026-11-28_IMPLEMENT_repo_recovered_menu_and_report_1806.md §5
 * ─────────────────────────────────────────────────────────────────────────── */

const COLOR_BAR = 'var(--chart-4)';
const COLOR_PICKED = 'var(--chart-1)';
const COUNT_LABEL_STYLE = { fontSize: 11, fontWeight: 600, fill: 'var(--color-fg)' };
const countLabel = (v: unknown) => (Number(v) > 0 ? String(v) : '');

interface Point extends RepoRecoveredDay { dayNum: number }

export const RepoRecoveredChart = memo(function RepoRecoveredChart({ days, pickedDay, onPickDay }: {
  days: RepoRecoveredDay[];
  pickedDay: string | null;
  onPickDay: (day: string) => void;
}) {
  const points: Point[] = days.map((d) => ({ ...d, dayNum: Number(d.day.slice(8, 10)) }));
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart
        data={points}
        margin={{ top: 18, right: 8, bottom: 4, left: 8 }}
        barCategoryGap="12%"
        onClick={(state) => {
          const i = Number(state?.activeTooltipIndex);
          if (Number.isInteger(i) && points[i]) onPickDay(points[i].day);
        }}
        style={{ cursor: 'pointer' }}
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
          width={32}
          allowDecimals={false}
        />
        <Tooltip
          cursor={{ fill: 'var(--color-surface-hover)' }}
          wrapperStyle={{ zIndex: 20 }}
          content={<DayTooltip />}
        />
        <Bar dataKey="recovered_count" fill={COLOR_BAR} radius={[2, 2, 0, 0]}>
          {points.map((p) => (
            <Cell key={p.day} fill={p.day === pickedDay ? COLOR_PICKED : COLOR_BAR} />
          ))}
          <LabelList
            dataKey="recovered_count"
            position="top"
            // In style, not the fill attribute: an SVG attribute doesn't resolve var(--…).
            style={COUNT_LABEL_STYLE}
            formatter={countLabel}
          />
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
});

function DayTooltip({ active, payload }: { active?: boolean; payload?: Array<{ payload: Point }> }) {
  const { t } = useTranslation();
  if (!active || !payload || payload.length === 0) return null;
  const p = payload[0].payload;
  return (
    <div className="rounded-md border border-line bg-surface shadow-md px-3 py-2 text-xs min-w-40">
      <div className="font-semibold mb-1"><DateTime value={p.day} showTime={false} /></div>
      <div className="flex items-center justify-between gap-4">
        <span className="text-subtle">{t('repo.recoveredReport.tipCount')}</span>
        <span className="tabular-nums font-semibold">{p.recovered_count}</span>
      </div>
      <div className="flex items-center justify-between gap-4">
        <span className="text-subtle">{t('repo.recoveredReport.tipMine')}</span>
        <span className="tabular-nums">{p.mine_count}</span>
      </div>
      <div className="text-subtler mt-1">{t('repo.recoveredReport.tipClick')}</div>
    </div>
  );
}
