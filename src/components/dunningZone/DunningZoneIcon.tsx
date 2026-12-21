// Icon for contracts that are with the repo team / legal team (UI sheet 2026-12-13 · mig 1988).
// Shown INSTEAD of PaySignalIcon (UI 180) when dunning_status is WAIT_FOR_REPO / WAIT_FOR_LEGAL.
//
// What must match: WAIT_FOR_REPO = person running away · WAIT_FOR_LEGAL = court scales (owner 12-13) ·
// the value comes from the DB only (dunning_status) — never derived from overdue days / contract state.
// Colour = which team holds the contract (owner 12-13: colour that helps communicate):
//   violet = repo team · blue = legal team. Both are OUTSIDE the pay-signal scale (green → yellow → orange → red),
//   so the icon is never read as a pay score.
// The row / card itself is NOT greyed. The same violet / blue draw the two statuses on เก็บค่างวด(รายวัน) (WO 2070):
// the values live once, as CSS tokens in src/chart-theme.css (--dunning-zone-*), read by this icon and that page.
//
// Shapes and colours are those of nnf UI_SUMMARY/180_PAY_SIGNAL_REFERENCE/DunningZoneIcon.tsx (WO 1988 §2b).
// The line work is redrawn on the pay signal's box (../paySignal/iconGrid.ts: square, 16/20/24, device
// px, square keyline 20 of 24, = Lucide Square's ink) so one replaces the other in the same slot and reads the same size as 6G and
// the bars on the wide keyline (Ton 2026-12-13): the runner has one limb weight and two speed lines instead of three; the
// scales' post, beam and base are whole-pixel rects and the pans are narrower, to fit a square.
import { iconBox, useDevicePixelRatio, type IconSize } from "../paySignal/iconGrid";

export type DunningZone = "WAIT_FOR_REPO" | "WAIT_FOR_LEGAL";

const TOKEN: Record<DunningZone, string> = { WAIT_FOR_REPO: "--dunning-zone-repo", WAIT_FOR_LEGAL: "--dunning-zone-legal" };

/** The status's colour as a CSS value (src/chart-theme.css): follows the theme, or one theme's
 *  shade when the ground does not follow it. The one source for every violet / blue of a status. */
export function dunningZoneColor(status: DunningZone, theme?: "light" | "dark"): string {
  return `var(${TOKEN[status]}${theme ? `-${theme}` : ""})`;
}

export function isDunningZone(status: string | null | undefined): status is DunningZone {
  return status === "WAIT_FOR_REPO" || status === "WAIT_FOR_LEGAL";
}

/** Running person, drawn on a 16-unit grid; its ink (x 0.5–15.4, y 1–15.6) is scaled to the square
 *  keyline's side and centred in the box. */
function Runner({ c, h, d }: { c: string; h: number; d: number }) {
  return (
    <g transform={`translate(${h / 2} ${h / 2}) scale(${d / 14.9}) translate(-7.95 -8.3)`} fill="none" stroke={c} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      {/* speed lines behind the runner: same weight, lighter by opacity only */}
      <path d="M1.5 4.5 H4 M1.5 8 H3" opacity={0.5} />
      {/* head · torso (leaning forward) · arms · legs — running to the right */}
      <circle cx={11.6} cy={2.9} r={1.9} fill={c} stroke="none" />
      <path d="M9.8 6.1 L7.4 10" />
      <path d="M9.8 6.4 L12.4 8 L14.4 6.6 M9.5 6.2 L6.6 6.3 L5 8.3" />
      <path d="M7.4 10 L10.6 11 L10 14.6 M7.4 10 L5.2 12.2 L2.2 11.6" />
    </g>
  );
}

/** Court scales, built in device px so the post, beam and base land on whole pixels, inside the
 *  square keyline (its square: corner `p`, side `L`). */
function Scales({ c, h, p, L }: { c: string; h: number; p: number; L: number }) {
  const s = Math.max(2, Math.round(h / 10));            // post / beam / base thickness
  const cx = Math.floor(h / 2) - Math.floor(s / 2);     // post left edge
  const ph = Math.max(2, Math.round(L * 0.17));         // pan half width
  const pl = p + ph, pr = p + L - ph;                   // pan centres = beam ends
  const knobR = s * 0.8;
  const beamY = p + Math.round(knobR * 2);
  const rimY = p + Math.round(L * 0.6), depth = Math.max(2, Math.round(L * 0.17));
  const baseW = Math.round(L * 0.5), baseX = Math.round((h - baseW) / 2);
  const sw = Math.max(1, Math.round(h / 18));          // strings
  const hang = beamY + s / 2;
  return (
    <g fill={c}>
      <rect x={cx} y={beamY} width={s} height={p + L - beamY - s} />
      <rect x={baseX} y={p + L - s} width={baseW} height={s} rx={s / 2} />
      <rect x={pl} y={beamY} width={pr - pl} height={s} rx={s / 2} />
      <circle cx={cx + s / 2} cy={p + knobR} r={knobR} />
      <path d={`M${pl} ${hang} L${pl - ph + sw} ${rimY} M${pl} ${hang} L${pl + ph - sw} ${rimY} M${pr} ${hang} L${pr - ph + sw} ${rimY} M${pr} ${hang} L${pr + ph - sw} ${rimY}`}
            stroke={c} strokeWidth={sw} fill="none" strokeLinecap="round" />
      <path d={`M${pl - ph} ${rimY} H${pl + ph} A${ph} ${depth} 0 0 1 ${pl - ph} ${rimY} Z M${pr - ph} ${rimY} H${pr + ph} A${ph} ${depth} 0 0 1 ${pr - ph} ${rimY} Z`} />
    </g>
  );
}

export function DunningZoneIcon({
  status,
  size = 16,
  theme,
  title, // i18n text, e.g. "รอทีมยึด ตั้งแต่ {dunning_status_at} — {dunning_status_reason}" — also the aria-label
}: {
  status: DunningZone;
  size?: IconSize; // side of the square box in CSS px
  theme?: "light" | "dark";
  title?: string;
}) {
  const dpr = useDevicePixelRatio();
  const { h, css, square } = iconBox(size, dpr);
  // The colour reaches the drawing as currentColor: a var() is set on the svg's style.
  const c = "currentColor";
  return (
    <svg width={css} height={css} viewBox={`0 0 ${h} ${h}`} role="img" aria-label={title}
         className="inline-block shrink-0 align-middle" style={{ color: dunningZoneColor(status, theme) }}>
      {title ? <title>{title}</title> : null}
      {status === "WAIT_FOR_REPO"
        ? <Runner c={c} h={h} d={square.d} />
        : <Scales c={c} h={h} p={square.o} L={square.d} />}
    </svg>
  );
}

// Example use (same slot as the pay signal):
//   isDunningZone(row.dunning_status)
//     ? <DunningZoneIcon status={row.dunning_status} size={16} title={t(zoneText(row))} />
//     : <PaySignalIcon value={row.pay_signal} size={16} />
// Chat list / chat header have no pay signal: draw DunningZoneIcon only when isDunningZone(...) is true, otherwise nothing.
