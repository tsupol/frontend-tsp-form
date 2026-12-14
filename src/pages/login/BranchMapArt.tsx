import clsx from 'clsx';

// Decorative "branch map" for the login page: five region hubs around the NNF mark,
// each with a handful of branch dots. Drawn once from a fixed seed so it never moves
// between loads. Colours come from `.login-map` in app.css (follow the theme).

const W = 880;
const H = 900;

function seeded(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Pt = { x: number; y: number };

const MAP = (() => {
  const rnd = seeded(5);
  const center: Pt = { x: W * 0.52, y: H * 0.5 };
  const r1 = 270;
  const r2 = 115;
  const hubs: { at: Pt; branches: Pt[] }[] = [];
  for (let k = 0; k < 5; k++) {
    const a = -Math.PI / 2 + (k * 2 * Math.PI) / 5 + 0.3;
    const at = { x: center.x + r1 * Math.cos(a) * 1.25, y: center.y + r1 * Math.sin(a) };
    const branches: Pt[] = [];
    for (let j = 0; j < 8; j++) {
      const b = rnd() * 2 * Math.PI;
      const d = r2 * (0.45 + rnd() * 0.75);
      branches.push({ x: at.x + d * Math.cos(b) * 1.2, y: at.y + d * Math.sin(b) });
    }
    hubs.push({ at, branches });
  }
  return { center, hubs };
})();

// fit 'cover' fills a band and crops the edges; 'contain' shows the whole map.
export function BranchMapArt({ className, fit = 'cover' }: { className?: string; fit?: 'cover' | 'contain' }) {
  const { center, hubs } = MAP;
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio={fit === 'cover' ? 'xMidYMid slice' : 'xMidYMid meet'}
      aria-hidden="true"
      className={clsx('login-map', className)}
    >
      {hubs.map((h, i) => (
        <g key={i}>
          <line x1={center.x} y1={center.y} x2={h.at.x} y2={h.at.y} className="login-map-trunk" />
          {h.branches.map((b, j) => (
            <line key={j} x1={h.at.x} y1={h.at.y} x2={b.x} y2={b.y} className="login-map-twig" />
          ))}
          {h.branches.map((b, j) => (
            <circle key={j} cx={b.x} cy={b.y} r={3.5} className="login-map-branch" />
          ))}
          <circle cx={h.at.x} cy={h.at.y} r={7} className="login-map-hub" />
        </g>
      ))}
      <circle cx={center.x} cy={center.y} r={24} className="login-map-core" />
      <g
        transform={`translate(${center.x},${center.y}) scale(0.32) translate(-49,-51)`}
        fill="none"
        stroke="#fff"
        strokeWidth={10}
        strokeLinecap="round"
      >
        <path d="M47 84 V40 A22 22 0 0 1 69 18" />
        <path d="M29 48 H67" />
      </g>
    </svg>
  );
}
