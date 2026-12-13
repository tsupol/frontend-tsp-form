// The pixel grid shared by the contract status icons (PaySignalIcon, DunningZoneIcon). They sit in
// one slot, one at a time, so they share this box:
//
//   - square, like every UI icon (a Lucide icon at the same size fills the same slot)
//   - three sizes only: 16 beside 14px text (lists, chat), 20 in a header, 24 in a card
//   - 1 CSS px of padding all round; the drawing stays inside the live area
//   - drawn in DEVICE pixels: the viewBox is the box in device px, so at DPR 1.25 / 1.5 every
//     bar and outline edge lands on a whole pixel instead of between two (Chrome snaps the
//     <svg> box itself to the device grid)
//
// Measured 2026-12-13 at DPR 1, 1.25 and 2: bar edges sharp at all three.

import { useSyncExternalStore } from 'react';

export type IconSize = 16 | 20 | 24;

// One listener for every icon on the page: a matchMedia query on the current DPR (MDN's way to
// watch it: fires on browser zoom or a move to another monitor, then re-arms for the new value),
// plus `resize`, which zoom also fires. useSyncExternalStore re-renders only when the value moved.
// Not testable headless: CDP's DPR emulation fires neither event (checked 2026-12-13).
const listeners = new Set<() => void>();
let mql: MediaQueryList | null = null;
function notify() { listeners.forEach(l => l()); }
function arm() {
  mql = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
  mql.addEventListener('change', onChange, { once: true });
}
function onChange() {
  notify();
  arm();
}
function subscribe(l: () => void) {
  listeners.add(l);
  if (!mql) { arm(); window.addEventListener('resize', notify); }
  return () => {
    listeners.delete(l);
    if (listeners.size === 0 && mql) {
      mql.removeEventListener('change', onChange);
      window.removeEventListener('resize', notify);
      mql = null;
    }
  };
}

export function useDevicePixelRatio(): number {
  return useSyncExternalStore(subscribe, () => window.devicePixelRatio, () => 1);
}

/** The box in device px: `h` side, `p` padding, `L` live area; `css` is the side in CSS px.
 *  Keylines: a shape is drawn to the keyline of its proportion, not to the live area, so a wide
 *  shape and a square one read as the same size. Measured as INK (outer edges), matching Lucide's
 *  ink: Lucide's keylines are path centrelines (square 18, circle 20, wide 20×16 of 24) and its
 *  2px stroke adds 2 to each, so its square inks 20, its Signal 22×18. Our glyphs are filled, so
 *  their keyline is that ink box. (2026-12-14: the first cut used the centreline sizes as ink and
 *  every glyph came out ~2/24 smaller than the Lucide icons beside it, measured on Ton's screen.)
 *    wide   — 22 × 18 of 24: 6G tile, 5G, the signal bars (= Lucide Signal)
 *    square — 20 × 20 of 24: the runner, the scales (= Lucide Square) */
export function iconBox(size: IconSize, dpr: number) {
  const h = Math.round(size * dpr);
  const p = Math.max(1, Math.round(dpr));
  const L = h - 2 * p;
  const fit = (n: number) => Math.min(L, Math.round(h * n / 24));
  const wideW = fit(22), wideH = fit(18), sq = fit(20);
  return {
    h, p, L, css: h / dpr,
    /** Wide keyline: size and top-left corner, centred in the box. */
    wide: { w: wideW, h: wideH, x: Math.floor((h - wideW) / 2), y: Math.floor((h - wideH) / 2) },
    /** Square keyline: side and top-left corner. */
    square: { d: sq, o: Math.floor((h - sq) / 2) },
  };
}
