// Baht — a money figure whose ฿ is smaller and quieter than the digits, so the eye reads the
// number (Ton 2026-12-18, overdue-aging report; the same ask as the Simulation KPIs 12-17).
//
// The sign is 0.75em of the figure, never under 12px (the app's smallest text), regular weight,
// in the muted colour. A figure that is itself muted (a zero row) passes `muted`: the sign then
// keeps the figure's colour instead of turning darker than it.
//
// Baseline (Ton 2026-12-18): Noto Sans Thai draws ฿ with its bowl 0.033em above the baseline
// (only the stem reaches below), so unmoved it floats over the digits' feet. At 12–14px that is
// ~0.4px, and text lands on whole device px. Measured on the pixels: at 1.25× and 1.5× the bowl
// ends ~0.7 device px above the digits' feet, so the sign moves down one device px (it then ends
// ~0.3 below). At 1× the gap is under half a pixel, and at 2× the bowl already sits on the line
// (any nudge there moved it 2 device px down), so neither moves. An em nudge does not work:
// 0.033em was rounded away.

import { fmtCurrency } from '../lib/format';

type Props = {
  value: number | string | null | undefined;
  /** The figure is already muted (text-subtler etc.): the sign inherits its colour. */
  muted?: boolean;
  className?: string;
};

export function Baht({ value, muted = false, className }: Props) {
  if (value === null || value === undefined || value === '') return <span className={className}>—</span>;
  const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
  const nudge = dpr > 1 && dpr < 2 ? 1 / dpr : 0;
  return (
    <span className={`whitespace-nowrap ${className ?? ''}`}>
      <span
        data-baht-sign
        className={`font-normal ${muted ? '' : 'text-subtle'}`}
        style={{ fontSize: 'max(12px, 0.75em)', marginRight: '0.08em', position: 'relative', top: nudge }}
      >
        ฿
      </span>
      {fmtCurrency(Number(value))}
    </span>
  );
}
