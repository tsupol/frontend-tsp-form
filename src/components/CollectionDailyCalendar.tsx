import { useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Badge, PopOver } from 'tsp-form';
import { fmtCompact, type DayHoliday } from './ContractsOpenedChart';
import { CollectionDayTip, CollectionStrip, SWATCH_TEXT_SHIFT } from './CollectionDailyChart';
import { CALENDAR_GROUPS, GROUP_COLOR, shownFigure, type CollectionDay } from '../pages/accounting/collectionDailyTypes';

/* ───────────────────────────────────────────────────────────────────────────
 * Calendar view of เก็บค่างวด(รายวัน) — the same `days[]` as the bars, laid
 * out Sunday→Saturday like the รายงานเปิดสัญญา calendar. Each day (§5.4):
 * paid/due contracts · collected/expected abbreviated · the bar's colours as
 * a horizontal strip (full strip = expected_total) · the RPC's % · a count per
 * action group (slip / promised / broken / no promise) when above 0. A day
 * with no installment stays blank. Weekends shaded, company holidays named.
 * Mouse: hover shows a two-line tip, click opens its contract list (the
 * full detail heads that list).
 * Touch: a tap opens the list straight away (the cell already carries the
 * figures; there is no hover to wait for).
 * Today is the RPC's `is_today`, never the device clock.
 * ─────────────────────────────────────────────────────────────────────────── */

function isoDate(y: number, m: number, d: number): string {
  return `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

interface Cell { iso: string; dayNum: number; inMonth: boolean; weekend: boolean }

export function CollectionDailyCalendar({ month, days, holidaysByDay, showCompany, selectedDay, onDayClick }: {
  month: Date;
  days: CollectionDay[];
  holidaysByDay: Map<string, DayHoliday[]>;
  showCompany: boolean;
  selectedDay: string | null;
  onDayClick: (day: CollectionDay) => void;
}) {
  const { t, i18n } = useTranslation();
  const dayByIso = useMemo(() => new Map(days.map(d => [d.day, d])), [days]);

  const cells = useMemo<Cell[]>(() => {
    const y = month.getFullYear();
    const m = month.getMonth();
    const lead = new Date(y, m, 1).getDay();
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const total = Math.ceil((lead + daysInMonth) / 7) * 7;
    const out: Cell[] = [];
    for (let i = 0; i < total; i++) {
      const d = new Date(y, m, 1 - lead + i);
      const dow = d.getDay();
      out.push({
        iso: isoDate(d.getFullYear(), d.getMonth(), d.getDate()),
        dayNum: d.getDate(),
        inMonth: d.getMonth() === m,
        weekend: dow === 0 || dow === 6,
      });
    }
    return out;
  }, [month]);

  const weekdayLabels = useMemo(() => {
    const locale = i18n.language === 'th' ? 'th-TH' : 'en-GB';
    return Array.from({ length: 7 }, (_, i) =>
      new Date(2023, 0, 1 + i).toLocaleDateString(locale, { weekday: 'short' }));
  }, [i18n.language]);

  // One hover tip for the grid, anchored to the day under the mouse. Nothing
  // in it is reachable, so it closes as soon as the pointer leaves the day.
  const [hoverDay, setHoverDay] = useState<string | null>(null);
  const anchorRef = useRef<HTMLElement | null>(null);
  const closeTimer = useRef<number | undefined>(undefined);
  const cancelClose = () => window.clearTimeout(closeTimer.current);
  const scheduleClose = () => {
    cancelClose();
    closeTimer.current = window.setTimeout(() => setHoverDay(null), 80);
  };
  const openAt = (el: HTMLElement, iso: string) => {
    cancelClose();
    if (hoverDay === iso) return;
    anchorRef.current = el;
    if (hoverDay) flushSync(() => setHoverDay(null));
    setHoverDay(iso);
  };
  const hoverPoint = hoverDay ? dayByIso.get(hoverDay) : undefined;
  const hoverHolidays = hoverDay ? holidaysByDay.get(hoverDay) : undefined;

  return (
    <div className="select-none">
      <div className="grid grid-cols-7">
        {weekdayLabels.map((label, i) => (
          <div
            key={i}
            className={`text-center text-xs py-1.5 ${i === 0 || i === 6 ? 'bg-surface-hover text-subtle' : 'text-subtle'} ${i === 0 ? 'rounded-tl-md' : ''} ${i === 6 ? 'rounded-tr-md' : ''}`}
          >
            {label}
          </div>
        ))}

        {cells.map(c => {
          const d = c.inMonth ? dayByIso.get(c.iso) : undefined;
          const holidays = c.inMonth ? holidaysByDay.get(c.iso) : undefined;
          const hasDue = !!d && d.expected_total > 0;
          const hasTip = hasDue || !!holidays?.length;
          const interactive = !!d;
          const isToday = !!d?.is_today;
          const chips = d ? CALENDAR_GROUPS.filter(g => (shownFigure(d.groups, g)?.installments ?? 0) > 0) : [];
          return (
            <div key={c.iso} className={`p-0.5 sm:p-1 min-w-0 ${c.weekend ? 'bg-surface-hover' : ''}`}>
              <div
                role={interactive ? 'button' : undefined}
                tabIndex={interactive ? 0 : undefined}
                data-day={c.iso}
                className={`@container h-full min-h-16 sm:min-h-[6.25rem] rounded-md border px-1 sm:px-1.5 py-1 flex flex-col gap-0.5 min-w-0 bg-surface
                  ${isToday ? 'border-primary border-2' : 'border-line-subtle'}
                  ${interactive ? 'cursor-pointer hover:border-primary' : ''}
                  ${selectedDay === c.iso ? 'border-primary bg-primary-soft' : ''}
                  ${!c.inMonth ? 'opacity-40 border-transparent bg-transparent' : ''}`}
                onPointerEnter={hasTip ? (e) => { if (e.pointerType === 'mouse') openAt(e.currentTarget, c.iso); } : undefined}
                onPointerLeave={hasTip ? (e) => { if (e.pointerType === 'mouse') scheduleClose(); } : undefined}
                onClick={d ? () => { setHoverDay(null); onDayClick(d); } : undefined}
                onKeyDown={d ? (e) => {
                  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onDayClick(d); }
                } : undefined}
              >
                <div className="flex items-start justify-between gap-1 min-w-0">
                  <span className={`text-xs tabular-nums ${isToday ? 'text-primary-fg font-semibold' : 'text-subtle'}`}>
                    {c.dayNum}
                  </span>
                  {holidays && holidays.length > 0 && (
                    <span className="w-1.5 h-1.5 mt-1 rounded-full bg-warning sm:hidden" />
                  )}
                  {d && hasDue && (
                    <span className="text-[10px] tabular-nums text-subtle max-sm:hidden">
                      {d.collection_pct == null ? '-' : `${d.collection_pct}%`}
                    </span>
                  )}
                </div>
                {/* The holiday has its own row under the day number, the cell's full width
                    (it was squeezed beside the number). Still cut in a narrow cell, so a
                    holiday opens the hover too (Ton 2026-12-14). */}
                {holidays && holidays.length > 0 && (
                  <div className="flex min-w-0 max-sm:hidden">
                    <Badge size="xs" color="warning" truncate>
                      {holidays.length > 1 && showCompany
                        ? t('contractsOpened.holidayCompanies', { count: holidays.length })
                        : holidays[0].description}
                    </Badge>
                  </div>
                )}
                {d && hasDue && (
                  <div className="mt-auto flex flex-col gap-0.5 min-w-0">
                    <span className="text-xs sm:text-sm font-semibold tabular-nums leading-tight">
                      {d.contracts_paid}/{d.contracts_due}
                      {/* The unit drops out when the cell is narrow (list open beside it). */}
                      <span className="font-normal text-subtle max-sm:hidden @max-[6rem]:hidden"> {t('collectionDaily.contractsUnit')}</span>
                    </span>
                    <span className="text-[10px] tabular-nums text-subtle leading-tight max-sm:hidden">
                      {fmtCompact(d.collected_total)}/{fmtCompact(d.expected_total)}
                    </span>
                    <CollectionStrip figures={d} />
                    {chips.length > 0 && (
                      <div className="flex flex-wrap gap-x-1.5 max-sm:hidden">
                        {chips.map(g => (
                          <span key={g} className="inline-flex items-center gap-0.5 text-[10px] leading-4 tabular-nums text-subtle">
                            <span className="w-1.5 h-1.5 rounded-full" style={{ background: GROUP_COLOR[g] }} />
                            {/* A narrow cell (list open beside it) keeps dot + count only — the
                                name wrapped word by word there (Ton 2026-12-14). The legend
                                above and the cell's hover still name the group. */}
                            {/* Text sits high in this font: the words move down to centre on the dot. */}
                            <span className="inline-flex gap-0.5" style={SWATCH_TEXT_SHIFT}>
                              <span className="@max-[6rem]:hidden">{t(`collectionDaily.groupShort.${g}`)}</span>
                              {shownFigure(d.groups, g)?.installments}
                            </span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <PopOver
        isOpen={!!hoverPoint || !!hoverHolidays?.length}
        onClose={() => setHoverDay(null)}
        triggerRef={anchorRef}
        placement="bottom"
        align="center"
        maxWidth="22rem"
        className="bg-surface-elevated"
      >
        <div className="px-3 py-2 text-xs pointer-events-none">
          {hoverHolidays?.map((h, i) => (
            <div key={i} className="text-warning-fg mb-1">{showCompany ? `${h.company_name}: ${h.description}` : h.description}</div>
          ))}
          {hoverPoint && <CollectionDayTip day={hoverPoint} />}
        </div>
      </PopOver>
    </div>
  );
}
