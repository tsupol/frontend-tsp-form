// A figure that reacts when it changes, the way a game counter does: it takes the
// accent colour while the value keeps moving (a slider being dragged), and glows
// once as it fades back when it comes to rest, so the eye lands on the numbers that moved.
// Only a figure whose value changed reacts; the first render is quiet.
//
// Trial here first (see memory: looks are tried in this app, then moved into tsp-form).

import { useEffect, useRef, useState, type ReactNode } from 'react';

/** How long the value must stay put before it counts as settled. */
const SETTLE_MS = 350;

type Phase = 'idle' | 'changing' | 'settled';

export function LiveNumber({ value, children, className = '' }: {
  /** What is compared between renders — the shown text is usually enough. */
  value: string | number | null | undefined;
  /** What is shown; defaults to the value itself. */
  children?: ReactNode;
  className?: string;
}) {
  const [phase, setPhase] = useState<Phase>('idle');
  // Every settle passes through 'changing' first, so the pop class is always
  // added fresh and replays without remounting.
  const prev = useRef(value);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (prev.current === value) return;
    prev.current = value;
    setPhase('changing');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setPhase('settled');
    }, SETTLE_MS);
  }, [value]);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  return (
    <span
      className={`live-number ${phase === 'changing' ? 'live-number-changing' : ''} ${phase === 'settled' ? 'live-number-settled' : ''} ${className}`}
      onAnimationEnd={() => setPhase('idle')}
      data-phase={phase}
    >
      {children ?? value}
    </span>
  );
}
