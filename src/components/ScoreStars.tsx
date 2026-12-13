// 1–5 stars for the credit team's assessment score (#7, work order ฉบับ 6 §5b).
//
// Five stars, the lit ones in the colour of the score's level (1 red → 5 green,
// the work order's colour table, in app.css .score-stars), then the score as a
// number in the same colour. Not the D-score's gold: that is another score on the
// same pages.
//
// Editable: press star k = k (1–5); pressing the current value does nothing.
// Hovering previews the level's colour before the press. No way to give 0 (Ton
// 2026-12-14: star ratings start at 1, a 0 below "bad" only confuses; BE asked to
// drop it).
//
// A 0 already saved still shows, unlike "not scored" (no dashed stars, Ton):
// - 0    → five unlit stars with a red edge + a red 0;
// - null → five plain unlit stars + "ยังไม่ให้".

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Star } from 'lucide-react';
import { Button } from 'tsp-form';

const STARS = [1, 2, 3, 4, 5];

interface ScoreStarsProps {
  value: number | null;
  /** Given = the stars and the 0 button can be pressed. */
  onChange?: (value: number) => void;
  /** Greys the control while a save is in flight. */
  busy?: boolean;
  /** Category name, for the screen reader. */
  label: string;
}

export function ScoreStars({ value, onChange, busy = false, label }: ScoreStarsProps) {
  const { t } = useTranslation();
  const [hover, setHover] = useState<number | null>(null);
  const editable = !!onChange;
  const shown = editable && hover != null ? hover : value;
  const pick = (n: number) => { if (!busy && n !== value) onChange?.(n); };
  const lit = (n: number) => (shown != null && n <= shown ? '' : undefined);
  const preview = (n: number) => ({
    onMouseEnter: () => setHover(n),
    onFocus: () => setHover(n),
    onBlur: () => setHover(null),
  });

  return (
    <div
      className={`score-stars inline-flex items-center gap-2 ${busy ? 'opacity-60 pointer-events-none' : ''}`}
      data-score={shown ?? undefined}
      aria-busy={busy || undefined}
    >
      {editable ? (
        <div role="radiogroup" aria-label={label} className="inline-flex items-center" onMouseLeave={() => setHover(null)}>
          {STARS.map(n => (
            <Button
              key={n}
              size="sm"
              variant="ghost"
              role="radio"
              aria-checked={value === n}
              aria-label={`${n}/5`}
              className="score-star-btn"
              startIcon={<Star className="score-star" data-lit={lit(n)} />}
              onClick={() => pick(n)}
              {...preview(n)}
            />
          ))}
        </div>
      ) : (
        <span
          role="img"
          aria-label={`${label} ${value == null ? t('creditScore.none') : `${value}/5`}`}
          className="score-stars-static inline-flex items-center"
        >
          {STARS.map(n => <Star key={n} className="score-star" data-lit={lit(n)} />)}
        </span>
      )}
      <ScoreNumber value={shown} />
    </div>
  );
}

/** "3/5" with the score in its level's colour, or "ยังไม่ให้". Fixed width so rows line up. */
export function ScoreNumber({ value }: { value: number | null }) {
  const { t } = useTranslation();
  return (
    <span className="inline-flex items-baseline min-w-[3.5rem] whitespace-nowrap" aria-hidden>
      {value == null ? (
        <span className="text-xs text-subtler">{t('creditScore.none')}</span>
      ) : (
        <>
          <span className="score-number tabular-nums">{value}</span>
          <span className="text-xs text-subtle">/5</span>
        </>
      )}
    </span>
  );
}
