// Baht — a money figure whose ฿ is smaller and quieter than the digits, so the eye reads the
// number (Ton 2026-12-18, overdue-aging report; the same ask as the Simulation KPIs 12-17).
//
// The sign is 0.75em of the figure, never under 12px (the app's smallest text), regular weight,
// in the figure's own colour, faded (`[data-baht-sign]` in src/app.css): a red figure gets a
// pale red sign, a plain one a grey sign (Ton 2026-12-18 — a fixed grey sign on a red figure
// read as a different thing). A figure that is itself muted (a zero row) passes `muted`: the
// sign then takes the figure's colour as it is, so it never turns fainter than an already
// faint figure.
//
// A negative figure reads -฿500, the minus before the sign (fmtCurrency alone would give ฿-500).
// A value that is not a number shows — like a missing one, never NaN.
//
// Baseline: the sign sits on the digits' baseline as the font draws it, never nudged (Ton
// 2026-12-18: a hand-set 1px drop at 1.25×/1.5× zoom looked too low).

import { fmtCurrency } from '../lib/format';

type Props = {
  value: number | string | null | undefined;
  /** The figure is already muted (text-subtler etc.): the sign takes its colour unfaded. */
  muted?: boolean;
  className?: string;
};

export function Baht({ value, muted = false, className }: Props) {
  const n = value === null || value === undefined || value === '' ? NaN : Number(value);
  if (!Number.isFinite(n)) return <span className={className}>—</span>;
  return (
    <span className={`whitespace-nowrap ${className ?? ''}`}>
      {n < 0 && '-'}
      <span
        data-baht-sign
        data-baht-muted={muted || undefined}
        className="font-normal"
        style={{ fontSize: 'max(12px, 0.75em)', marginRight: '0.08em' }}
      >
        ฿
      </span>
      {fmtCurrency(Math.abs(n))}
    </span>
  );
}
