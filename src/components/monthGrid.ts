// What the month calendars of the daily reports share (เก็บค่างวด(รายวัน), โทรแจ้งค้างชำระ):
// the Sunday→Saturday cells of a month, the weekday names, and one hover tip for the whole grid.

import { useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

export interface MonthCell { iso: string; dayNum: number; inMonth: boolean; weekend: boolean }

const isoDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function useMonthGrid(month: Date, lang: string): { cells: MonthCell[]; weekdayLabels: string[] } {
  const y = month.getFullYear();
  const m = month.getMonth();
  const cells = useMemo(() => {
    const lead = new Date(y, m, 1).getDay();
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const total = Math.ceil((lead + daysInMonth) / 7) * 7;
    return Array.from({ length: total }, (_, i): MonthCell => {
      const d = new Date(y, m, 1 - lead + i);
      return { iso: isoDate(d), dayNum: d.getDate(), inMonth: d.getMonth() === m, weekend: d.getDay() === 0 || d.getDay() === 6 };
    });
  }, [y, m]);
  const weekdayLabels = useMemo(() => {
    const locale = lang === 'th' ? 'th-TH' : 'en-GB';
    return Array.from({ length: 7 }, (_, i) =>
      new Date(2023, 0, 1 + i).toLocaleDateString(locale, { weekday: 'short' }));
  }, [lang]);
  return { cells, weekdayLabels };
}

/** One hover tip for the grid, anchored to the day under the mouse. Nothing in it is
 *  reachable, so it closes as soon as the pointer leaves the day. */
export function useDayHover() {
  const [hoverDay, setHoverDay] = useState<string | null>(null);
  const anchorRef = useRef<HTMLElement | null>(null);
  const closeTimer = useRef<number | undefined>(undefined);
  const cancelClose = () => window.clearTimeout(closeTimer.current);
  useEffect(() => () => window.clearTimeout(closeTimer.current), []);
  return {
    hoverDay,
    anchorRef,
    close: () => setHoverDay(null),
    scheduleClose: () => {
      cancelClose();
      closeTimer.current = window.setTimeout(() => setHoverDay(null), 80);
    },
    openAt: (el: HTMLElement, iso: string) => {
      cancelClose();
      if (hoverDay === iso) return;
      anchorRef.current = el;
      if (hoverDay) flushSync(() => setHoverDay(null));
      setHoverDay(iso);
    },
  };
}
