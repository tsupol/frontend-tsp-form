// 0–5 score picker for the credit team's assessment score (#7, 2026-12-12).
//
// A joined row of number buttons 0 1 2 3 4 5 — the work order's pick (§6.3: not
// stars, so it never reads as the D-score stars on the same page). Each number
// carries its own colour, red at 0 through amber to green at 5: tinted until
// chosen, solid when chosen, so the scale reads at a glance and the row stays
// one control wide. One press saves; pressing the current value does nothing.
// Joined by tsp-form's .btn-group; colours: .score-scale-* in app.css, mixed from the status tokens.
//
// ScoreChip is the read-only form: the chosen number as a Badge in its colour.

import { Badge, Button } from 'tsp-form';

interface ScoreScaleInputProps {
  value: number | null;
  /** Called with the picked value; never with the current one. */
  onChange: (value: number) => void;
  /** Greys the row while a save is in flight. */
  busy?: boolean;
  min?: number;
  max?: number;
  /** aria label of the whole group, e.g. the category name. */
  label: string;
}

export function ScoreScaleInput({ value, onChange, busy = false, min = 0, max = 5, label }: ScoreScaleInputProps) {
  const nums = Array.from({ length: max - min + 1 }, (_, i) => min + i);
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-busy={busy}
      className={`btn-group score-scale ${busy ? 'opacity-60 pointer-events-none' : ''}`}
    >
      {nums.map(n => (
        <Button
          key={n}
          size="sm"
          variant="outline"
          role="radio"
          aria-checked={value === n}
          aria-label={`${n}/${max}`}
          data-score={n}
          className="score-scale-btn tabular-nums"
          onClick={() => { if (!busy && n !== value) onChange(n); }}
        >
          {n}
        </Button>
      ))}
    </div>
  );
}

export function ScoreChip({ value, max = 5, label }: { value: number; max?: number; label: string }) {
  return (
    <Badge size="sm" data-score={value} aria-label={`${label} ${value}/${max}`} className="score-chip tabular-nums">
      {value}/{max}
    </Badge>
  );
}
