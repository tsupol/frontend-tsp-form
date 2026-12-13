// Pay signal (BE UI 180, mig 1919): how fast a customer pays, drawn like a phone's
// signal. The value comes from the backend only (`pay_signal`, 0–6 or null); this
// file draws it and computes nothing.
//
//   6  paid before the due date  → "6G" in a soft green tile (the one to spot)
//   5  paid on the due date      → "5G" in green
//   4…1 paid late                → that many of 4 rising bars, green → red
//   0  overdue, not paid         → grey bars + a small red ✕ in the empty corner
//                                   above the short bars (a phone's "no signal")
//   null  first installment not due yet → faint empty outlines, "new" (≠ 0)
//
// Box and pixel grid: iconGrid.ts (square, 16/20/24, drawn in device px). 6G, 5G and the bars all
// sit on the WIDE keyline (22×18 of 24, = Lucide Signal's ink), so they read as one size beside the runner / scales on
// the square one (20 of 24). The bars are a wide group like a phone's status bar, not a full-height
// square.
// Weight: every value is about as heavy as a Lucide square at the same size. The 6G tile
// is soft (30% fill + 1px border, Ton 2026-12-13) because a solid one weighed twice the
// full bars (measured at 16: solid 146, soft 70, four bars 67, Lucide square 88).

import { iconBox, useDevicePixelRatio, type IconSize } from './iconGrid';

export type PaySignalValue = 0 | 1 | 2 | 3 | 4 | 5 | 6 | null;

// Colour per level, theme tokens only (they follow data-theme=dark). There is no
// orange token, so level 2 mixes warning into danger.
const LEVEL_COLOR: Record<number, string> = {
  4: 'var(--color-success)',
  3: 'var(--color-warning)',
  2: 'color-mix(in oklab, var(--color-warning) 45%, var(--color-danger))',
  1: 'var(--color-danger)',
};

export function PaySignalIcon({ value, size = 16 }: {
  value: PaySignalValue;
  /** Side of the square box in CSS px. */
  size?: IconSize;
}) {
  const dpr = useDevicePixelRatio();
  const { h, css, wide } = iconBox(size, dpr);
  const svgProps = {
    width: css, height: css, viewBox: `0 0 ${h} ${h}`, 'aria-hidden': true as const,
    className: 'inline-block shrink-0 align-middle', 'data-pay-signal': value === null ? 'new' : String(value),
  };
  // Text centred on the box; +0.5 because "central" sits a hair high in the app font.
  const text = { x: h / 2, y: h / 2 + 0.5, textAnchor: 'middle' as const, dominantBaseline: 'central' as const, fontWeight: 800, fill: 'var(--color-success-fg)' };

  if (value === 6) {
    const r = Math.max(2, Math.round(h * 0.16));
    return (
      <svg {...svgProps}>
        {/* 30%, not --color-success-soft (8% dark / 15% light): the token weighed 55 and read
            as a bare outline in the dark list; Ton picked this weight (70). */}
        <rect x={wide.x + 0.5} y={wide.y + 0.5} width={wide.w - 1} height={wide.h - 1} rx={r}
              fill="color-mix(in oklab, var(--color-success) 30%, transparent)" stroke="var(--color-success)" strokeWidth={1} />
        <text {...text} fontSize={Math.round(wide.h * 0.72)} letterSpacing={-0.4}>6G</text>
      </svg>
    );
  }
  if (value === 5) {
    return (
      <svg {...svgProps}>
        <text {...text} fontSize={Math.round(wide.h * 1.05)} letterSpacing={-0.6}>5G</text>
      </svg>
    );
  }

  // Four bars on the wide keyline, in whole device pixels: bar ≈ a fifth of the width, gap about a
  // third of a bar (a phone's status bar), the tallest bar = the keyline's height, centred.
  // Whole pixels rarely divide the width evenly: the 0–3px left over goes into the gaps,
  // symmetrically (1 → the middle gap, 2 → the outer two, 3 → all three), so the group always
  // spans the full keyline width like 6G (2026-12-14: it fell up to 3px short, 15 of 18 at 16).
  const gap = Math.max(1, Math.round(wide.w * 0.2 * 0.35));
  const bw = Math.max(2, Math.floor((wide.w - 3 * gap) / 4));
  const left = Math.max(0, wide.w - (4 * bw + 3 * gap));
  const extra = [[0, 0, 0], [0, 1, 0], [1, 0, 1], [1, 1, 1]][Math.min(3, left)];
  const xs0 = [0, 1, 2, 3].map(i => i * (bw + gap) + extra.slice(0, i).reduce((a, b) => a + b, 0));
  const x0 = wide.x + Math.floor((wide.w - (xs0[3] + bw)) / 2);
  const bottom = wide.y + wide.h;
  const rx = bw >= 4 ? 1 : 0;
  const isNew = value === null;
  const lit = isNew ? 0 : value;
  // ✕ over the two short bars, in the empty top-left corner.
  const xs = Math.round(wide.h * 0.5), xw = Math.max(1.5, h / 10), xa = wide.y + xw / 2, xz = wide.y + xs - xw / 2;
  return (
    <svg {...svgProps}>
      {[0, 1, 2, 3].map(i => {
        const bh = Math.max(2, Math.round(wide.h * (i + 1) / 4)), x = x0 + xs0[i], y = bottom - bh;
        if (isNew) {
          // "new": an empty outline per bar, fainter than the unlit bars of 0–4. A bar under
          // 3 device px can't hold an outline (it fills in), so it becomes a 1px line instead.
          return bw >= 3
            ? <rect key={i} x={x + 0.5} y={y + 0.5} width={bw - 1} height={bh - 1} rx={rx} fill="none" stroke="var(--color-subtler)" strokeWidth={1} />
            : <rect key={i} x={x + Math.floor(bw / 2)} y={y} width={1} height={bh} fill="var(--color-subtler)" />;
        }
        // Unlit bars take their colour from .pay-signal-unlit (app.css), per theme.
        return <rect key={i} x={x} y={y} width={bw} height={bh} rx={rx}
                     {...(i < lit ? { fill: LEVEL_COLOR[lit] } : { className: 'pay-signal-unlit' })} />;
      })}
      {value === 0 && (
        <path d={`M${x0 + xw / 2} ${xa} L${x0 + xs - xw / 2} ${xz} M${x0 + xs - xw / 2} ${xa} L${x0 + xw / 2} ${xz}`}
              stroke="var(--color-danger)" strokeWidth={xw} strokeLinecap="round" />
      )}
    </svg>
  );
}
