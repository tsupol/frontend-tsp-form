// SegmentBar — the app's one bar for "how a whole splits into parts" and "how far along".
// Chosen by Ton on /dev/bar-lab (2026-12-17): 6px tall, no inset padding, pieces 1px apart,
// only the two ends of the coloured run rounded, joins square. Meant to move into tsp-form later.
//
// Every edge sits on a whole device pixel. Widths and the gap are counted in device px and handed
// back as CSS px (device / dpr): counted in CSS px, a 1px gap at 125% scaling is 1.25 device px
// and draws as 1 or 2 px depending on where it lands, so the gaps look uneven and the edges blur.

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export type BarSegment = {
  value: number;
  /** A Tailwind background class (`bg-success`) … */
  className?: string;
  /** … or any CSS colour (`var(--color-info)`, `#22c55e`). */
  color?: string;
};

type Props = {
  segments: BarSegment[];
  /** The whole the pieces are part of. Without it the pieces fill the bar. */
  max?: number;
  /** Draw the part past the pieces (up to `max`) as an empty track. Off: the bar just ends there. */
  track?: boolean;
  /** Bar height in CSS px. */
  height?: number;
  className?: string;
};

const TRACK = 'color-mix(in srgb, var(--color-fg) 14%, transparent)';

export function SegmentBar({ segments, max, track = true, height = 6, className = '' }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [m, setM] = useState<{ w: number; x: number; y: number; dpr: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // The top is taken as if nothing were scrolled: scrolling moves by whole device px, so a bar
    // on the pixel grid at scroll 0 stays on it.
    let scroller: HTMLElement | null = el.parentElement;
    while (scroller && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    const measure = () => {
      const r = el.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const y = r.top + (scroller ? scroller.scrollTop : window.scrollY);
      setM(prev => (prev && prev.w === r.width && prev.x === r.left && prev.y === y && prev.dpr === dpr ? prev : { w: r.width, x: r.left, y, dpr }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener('resize', measure);
    return () => { ro.disconnect(); window.removeEventListener('resize', measure); };
  }, []);

  const dpr = m?.dpr ?? 1;
  const hDev = Math.round(height * dpr);

  let body: ReactNode = null;
  if (m && m.w > 0) {
    const shiftX = Math.ceil(m.x * dpr) - m.x * dpr;
    const shiftY = Math.ceil(m.y * dpr) - m.y * dpr;
    const totalDev = Math.max(0, Math.floor(m.w * dpr - shiftX));
    const gapDev = Math.max(1, Math.round(dpr));
    const segs = segments.filter(s => s.value > 0);
    const sum = segs.reduce((a, s) => a + s.value, 0);
    const minRun = segs.length * hDev + gapDev * Math.max(0, segs.length - 1);
    let runDev = max != null && max > 0 ? Math.round(totalDev * Math.min(1, sum / max)) : totalDev;
    if (segs.length) runDev = Math.min(totalDev, Math.max(runDev, minRun));
    const avail = Math.max(0, runDev - gapDev * Math.max(0, segs.length - 1));

    // A non-zero piece is at least as wide as the bar is tall; the rest share by value
    // (largest remainder), so the widths add up to the run exactly.
    const w = segs.map(() => 0);
    let free = avail;
    let rest = sum;
    segs.forEach((s, i) => { if ((s.value / sum) * avail < hDev) { w[i] = hDev; free -= hDev; rest -= s.value; } });
    free = Math.max(0, free);
    const ideal = segs.map((s, i) => (w[i] || rest <= 0 ? 0 : (s.value / rest) * free));
    ideal.forEach((x, i) => { if (!w[i]) w[i] = Math.floor(x); });
    let left = avail - w.reduce((a, b) => a + b, 0);
    ideal
      .map((x, i) => [x - Math.floor(x), i] as const)
      .filter(([, i]) => ideal[i] > 0)
      .sort((a, b) => b[0] - a[0])
      .forEach(([, i]) => { if (left > 0) { w[i]++; left--; } });

    const r = hDev / 2 / dpr;
    const showTrack = track && (max != null || segs.length === 0);
    body = (
      // Out of flow, so its px width never feeds the box's own width. In flow, inside a table
      // cell it was the cell's min-content: the table could only shrink one device px per
      // ResizeObserver pass, and a resize crawled over dozens of frames (Ton 2026-12-18).
      <div
        className="flex absolute left-0 top-0"
        style={{
          transform: `translate(${shiftX / dpr}px, ${shiftY / dpr}px)`,
          width: (showTrack ? totalDev : runDev) / dpr, height: hDev / dpr,
          background: TRACK, borderRadius: r, // also the colour of the 1px gaps
        }}
      >
        {segs.map((s, i) => {
          const first = i === 0;
          const last = i === segs.length - 1;
          return (
            <span
              key={i}
              className={`flex-none h-full ${s.className ?? ''}`}
              style={{
                width: w[i] / dpr, marginLeft: i ? gapDev / dpr : 0, background: s.color,
                borderRadius: `${first ? r : 0}px ${last ? r : 0}px ${last ? r : 0}px ${first ? r : 0}px`,
              }}
            />
          );
        })}
      </div>
    );
  }
  return <div ref={ref} aria-hidden data-segment-bar className={`relative w-full ${className}`} style={{ height: hDev / dpr }}>{body}</div>;
}
