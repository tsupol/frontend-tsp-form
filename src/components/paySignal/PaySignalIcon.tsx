// Pay signal (BE UI 180, mig 1919): how fast a customer pays, drawn like a phone's
// signal. The value comes from the backend only (`pay_signal`, 0–6 or null); this
// file draws it and computes nothing.
//
//   6  paid before the due date  → "6G" in a solid green tile (the one to spot)
//   5  paid on the due date      → "5G" in green
//   4…1 paid late                → that many of 4 rising bars, green → red
//   0  overdue, not paid         → grey bars + a small red ✕ in the empty corner
//                                   above the short bars (a phone's "no signal")
//   null  first installment not due yet → faint empty outlines, "new" (≠ 0)
//
// Every value is the same width and the bars sit centred like 6G/5G, so a column
// of icons lines up with no empty strip on one side.

export type PaySignalValue = 0 | 1 | 2 | 3 | 4 | 5 | 6 | null;

// Colour per level, theme tokens only (they follow data-theme=dark). There is no
// orange token, so level 2 mixes warning into danger.
const LEVEL_COLOR: Record<number, string> = {
  4: 'var(--color-success)',
  3: 'var(--color-warning)',
  2: 'color-mix(in oklab, var(--color-warning) 45%, var(--color-danger))',
  1: 'var(--color-danger)',
};

const BARS = [
  { x: 10.5, h: 6 },
  { x: 15.5, h: 10 },
  { x: 20.5, h: 14 },
  { x: 25.5, h: 18 },
];
const BOTTOM = 21;

export function PaySignalIcon({ value, size = 20 }: {
  value: PaySignalValue;
  /** Height in px; the width is size × 40/24. */
  size?: number;
}) {
  const w = (size * 40) / 24;
  const svgProps = {
    width: w, height: size, viewBox: '0 0 40 24', 'aria-hidden': true as const,
    className: 'inline-block shrink-0 align-middle', 'data-pay-signal': value === null ? 'new' : String(value),
  };

  if (value === 6) {
    return (
      <svg {...svgProps}>
        <rect x={1} y={1} width={38} height={22} rx={5} fill="var(--color-success)" />
        <text x={20} y={12.5} textAnchor="middle" dominantBaseline="central" fontSize={16} fontWeight={800}
              fill="var(--color-success-contrast)" letterSpacing={-0.3}>6G</text>
      </svg>
    );
  }
  if (value === 5) {
    return (
      <svg {...svgProps}>
        <text x={20} y={12.5} textAnchor="middle" dominantBaseline="central" fontSize={19} fontWeight={800}
              fill="var(--color-success-fg)" letterSpacing={-0.3}>5G</text>
      </svg>
    );
  }

  const isNew = value === null;
  const lit = isNew ? 0 : value;
  return (
    <svg {...svgProps}>
      {BARS.map((b, i) => isNew ? (
        // "new": an empty outline per bar, fainter than the unlit bars of 0–4.
        <rect key={i} x={b.x + 0.5} y={BOTTOM - b.h + 0.5} width={3} height={b.h - 1} rx={1}
              fill="none" stroke="var(--color-subtler)" strokeWidth={1} />
      ) : (
        // Unlit bars take their colour from .pay-signal-unlit (app.css), per theme.
        <rect key={i} x={b.x} y={BOTTOM - b.h} width={4} height={b.h} rx={1}
              {...(i < lit ? { fill: LEVEL_COLOR[lit] } : { className: 'pay-signal-unlit' })} />
      ))}
      {value === 0 && (
        <path d="M11 3.5 L16 8.5 M16 3.5 L11 8.5" stroke="var(--color-danger)" strokeWidth={2.2} strokeLinecap="round" />
      )}
    </svg>
  );
}
