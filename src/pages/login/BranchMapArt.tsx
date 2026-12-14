import { useEffect, useRef, useState, type CSSProperties } from 'react';
import clsx from 'clsx';

// Decorative "branch map" for the login page: the NNF mark with its region hubs, each
// with its branches. It is laid out for the box it sits in (measured), so it is never
// cropped, and the shape depends on the box:
// - tall or square (desktop panel): hubs round the mark on an orbit;
// - wide and short (the band above the form on iPad / phone): zoomed in on the mark
//   and two stations.
// Motion is CSS only (see `.login-map` in app.css): the lines draw in once, then a
// pulse runs from the mark to the hubs and lights their branches.

type Pt = { x: number; y: number };
type Hub = { at: Pt; trunk: string; delay: number; branches: (Pt & { delay: number })[] };
type MapLayout = { band: boolean; c: Pt; s: number; rx: number; ry: number; hubs: Hub[] };

const HUBS = 5;
const CYCLE_S = 7.5; // one round of pulses
const INTRO_S = 1.6; // pulses start after the draw-in

function seeded(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Per-branch jitter (o: angle, d: length) and pulse offsets, fixed once so the map
// looks the same on every load; only the scale follows the box.
const SHAPE = (() => {
  const rnd = seeded(11);
  return Array.from({ length: HUBS }, () =>
    Array.from({ length: 7 }, () => ({ o: rnd() - 0.5, d: 0.5 + rnd() * 0.5, delay: rnd() * 0.25 })),
  );
})();

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

// Branch lengths go long, short, long... so neighbouring dots never sit together.
const LENGTHS = [0.72, 1, 0.62, 0.94, 0.66, 1, 0.76];

// A hub's branches as an even fan round `out` (radians, away from the mark): equal
// steps with a little jitter, never a random spray, so no two branches bunch up.
// A branch that would leave the box is shortened along its own line, not pushed to
// the edge (pushing piled dots up along the border).
function fan(
  at: Pt,
  out: number,
  spread: number,
  reach: number,
  stretchX: number,
  box: { w: number; h: number },
  shape: (typeof SHAPE)[number],
) {
  const n = shape.length;
  const pad = 10;
  return shape.map((b, j) => {
    const ang = out + ((j + 0.5) / n - 0.5) * spread + b.o * (spread / n) * 0.35;
    const dx = Math.cos(ang) * stretchX;
    const dy = Math.sin(ang);
    let len = reach * (LENGTHS[j % LENGTHS.length] + (b.d - 0.75) * 0.12);
    if (dx > 0) len = Math.min(len, (box.w - pad - at.x) / dx);
    if (dx < 0) len = Math.min(len, (pad - at.x) / dx);
    if (dy > 0) len = Math.min(len, (box.h - pad - at.y) / dy);
    if (dy < 0) len = Math.min(len, (pad - at.y) / dy);
    len = Math.max(len, reach * 0.3);
    return { x: at.x + len * dx, y: at.y + len * dy, delay: b.delay };
  });
}

function wheelLayout(w: number, h: number): MapLayout {
  const m = Math.min(w, h);
  const s = clamp(m / 520, 0.55, 1);
  const reach = m * 0.17;
  const c: Pt = { x: w / 2, y: h / 2 };
  // A true circle whatever the panel's shape: a wide panel leaves room at the
  // sides rather than stretching the orbit into an oval.
  const r = Math.max(Math.min(w / 2, h / 2) - reach - 10 * s, m * 0.12);
  const rx = r;
  const ry = r;
  const hubs = SHAPE.map((branches, k) => {
    const a = -Math.PI / 2 + (k * 2 * Math.PI) / HUBS + 0.3;
    const at: Pt = { x: c.x + rx * Math.cos(a), y: c.y + ry * Math.sin(a) };
    // trunk bends a little, all the same way, so the map turns like a wheel
    const mid: Pt = { x: (c.x + at.x) / 2, y: (c.y + at.y) / 2 };
    const ctrl: Pt = { x: mid.x - (at.y - c.y) * 0.18, y: mid.y + (at.x - c.x) * 0.18 };
    return {
      at,
      trunk: `M${c.x},${c.y} Q${ctrl.x},${ctrl.y} ${at.x},${at.y}`,
      delay: INTRO_S + (k * CYCLE_S) / HUBS,
      branches: fan(at, a, Math.PI * 1.15, reach, 1, { w, h }, branches),
    };
  });
  return { band: false, c, s, rx, ry, hubs };
}

function bandLayout(w: number, h: number): MapLayout {
  // Zoomed in: the mark and two stations, drawn large for the band's height,
  // rather than a long route stretched across the whole width.
  const s = clamp(h / 150, 0.9, 1.6);
  const c: Pt = { x: w / 2, y: h / 2 };
  const reach = h * 0.42;
  const dx = Math.min(w * 0.3, h * 0.95);
  const left: Pt = { x: c.x - dx, y: c.y + h * 0.12 };
  const right: Pt = { x: c.x + dx, y: c.y - h * 0.12 };
  // S-curve with flat ends, so both legs read as one route through the mark
  const curve = (a: Pt, b: Pt) => {
    const mx = (a.x + b.x) / 2;
    return `M${a.x},${a.y} C${mx},${a.y} ${mx},${b.y} ${b.x},${b.y}`;
  };
  const hubs = [left, right].map((at, k) => {
    const up = at.y < c.y ? -1 : 1;
    const side = at.x < c.x ? -1 : 1;
    const out = Math.atan2(up * 0.8, side); // outward, tipped away from the route
    return {
      at,
      trunk: curve(c, at),
      delay: INTRO_S + k * (CYCLE_S / 2),
      branches: fan(at, out, Math.PI * 1.2, reach, 1.3, { w, h }, SHAPE[k + 1]),
    };
  });
  return { band: true, c, s, rx: 0, ry: 0, hubs };
}

const layout = (w: number, h: number) => (w / h > 1.6 ? bandLayout(w, h) : wheelLayout(w, h));

export function BranchMapArt({ className }: { className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize((prev) =>
        prev && Math.abs(prev.w - width) < 1 && Math.abs(prev.h - height) < 1
          ? prev
          : { w: Math.round(width), h: Math.round(height) },
      );
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const map = size && size.w > 0 && size.h > 0 ? layout(size.w, size.h) : null;

  return (
    <div ref={box} className={clsx('relative', className)} aria-hidden="true">
      {map && size && (
        <svg viewBox={`0 0 ${size.w} ${size.h}`} className="login-map absolute inset-0 w-full h-full">
          {!map.band && (
            <>
              {/* orbit the hubs sit on */}
              <ellipse cx={map.c.x} cy={map.c.y} rx={map.rx} ry={map.ry} className="login-map-orbit" />
              <ellipse cx={map.c.x} cy={map.c.y} rx={map.rx * 0.5} ry={map.ry * 0.5} className="login-map-orbit" />
            </>
          )}

          {map.hubs.map((hub, i) => {
            const timing = (extra = 0): CSSProperties =>
              ({ '--d': `${hub.delay + extra}s`, '--cycle': `${CYCLE_S}s` }) as CSSProperties;
            return (
              <g key={i}>
                <path d={hub.trunk} pathLength={1} className="login-map-trunk" style={{ '--i': i } as CSSProperties} />
                {hub.branches.map((b, j) => (
                  <line
                    key={j}
                    x1={hub.at.x}
                    y1={hub.at.y}
                    x2={b.x}
                    y2={b.y}
                    pathLength={1}
                    className="login-map-twig"
                    style={{ '--i': i } as CSSProperties}
                  />
                ))}
                {/* the pulse: along the trunk, then out along every branch */}
                <path d={hub.trunk} pathLength={1} className="login-map-pulse" style={timing()} />
                {hub.branches.map((b, j) => (
                  <line
                    key={j}
                    x1={hub.at.x}
                    y1={hub.at.y}
                    x2={b.x}
                    y2={b.y}
                    pathLength={1}
                    className="login-map-pulse-twig"
                    style={timing(b.delay * 0.4)}
                  />
                ))}
                {hub.branches.map((b, j) => (
                  <circle
                    key={j}
                    cx={b.x}
                    cy={b.y}
                    r={3.2 * map.s}
                    className="login-map-branch"
                    style={{ '--i': i, ...timing(b.delay * 0.4) } as CSSProperties}
                  />
                ))}
                <circle cx={hub.at.x} cy={hub.at.y} r={7 * map.s} className="login-map-ripple" style={timing()} />
                <circle cx={hub.at.x} cy={hub.at.y} r={7 * map.s} className="login-map-hub" style={{ '--i': i } as CSSProperties} />
                <circle cx={hub.at.x} cy={hub.at.y} r={2.6 * map.s} className="login-map-hub-dot" style={timing()} />
              </g>
            );
          })}

          <circle cx={map.c.x} cy={map.c.y} r={24 * map.s} className="login-map-core-ripple" />
          <circle cx={map.c.x} cy={map.c.y} r={24 * map.s} className="login-map-core" />
          <g
            transform={`translate(${map.c.x},${map.c.y}) scale(${0.32 * map.s}) translate(-49,-51)`}
            fill="none"
            stroke="#fff"
            strokeWidth={10}
            strokeLinecap="round"
          >
            <path d="M47 84 V40 A22 22 0 0 1 69 18" />
            <path d="M29 48 H67" />
          </g>
        </svg>
      )}
    </div>
  );
}
