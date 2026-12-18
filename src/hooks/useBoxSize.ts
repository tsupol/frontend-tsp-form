import { useCallback, useRef, useState } from 'react';

/** The inner size of a box, kept up to date while it changes (a window being resized). For a
 *  chart that draws in pixels: put `ref` on the box around it and draw at `w` × `h`.
 *  Two things keep the chart from shaking (Ton 2026-12-19, at 175% screen scale): the box must
 *  get its size from its parent and never show a scrollbar of its own because of the chart (put
 *  the scrolling box inside it), and the size is rounded DOWN, since `clientWidth` rounds up and
 *  a chart a fraction too wide brings a scrollbar, which narrows the box, which removes it again. */
export function useBoxSize(start: { w: number; h: number }) {
  const [size, setSize] = useState(start);
  const ro = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: HTMLElement | null) => {
    ro.current?.disconnect();
    ro.current = null;
    if (!el) return;
    if (typeof ResizeObserver === 'undefined') return;
    ro.current = new ResizeObserver(([entry]) => {
      const w = Math.floor(entry.contentRect.width);
      const h = Math.floor(entry.contentRect.height);
      setSize(s => (s.w === w && s.h === h ? s : { w, h }));
    });
    ro.current.observe(el);
  }, []);
  return [ref, size] as const;
}
