// UI 185 — the home pin: "the system knows where this contract's customer lives".
// BE's reference drawing (UI_SUMMARY/185_CONTRACT_HOME_PIN_REFERENCE/HomePinIcon.tsx, owner's
// design A): a solid map pin with the house cut out by a mask, so it is see-through on any
// background (a selected row too). Colour = currentColor.
//
// The pin is Lucide's MapPin outline, filled AND stroked 2 with round joins (Ton 2026-12-16):
//   - BE drew the solid pin on Lucide's centre lines, so its ink came out 2 units smaller than
//     MapPin beside it (ink box at DPR 1.25, device px: 14x18 / 17x21 / 20x26 at 16 / 20 / 24
//     against MapPin's 16x18 / 19x23 / 24x28).
//   - A first fix scaled it 1.1x: right size at 16/20, but the bottom tip stayed sharp, a filled
//     corner where MapPin's is rounded by its stroke. Ton: "ปลายด้านล่างแหลมไป".
//   The stroke gives exactly MapPin's outer edge, tip included. The house keeps the 1.1x size
//   Ton approved (the mask is not stroked, so the hole stays as drawn).
//   Ton then tried three blunter tips (radius 1.8, 3.4, a tag) and came back to this one.
// Ton also saw two outline versions and kept the solid one.
//
// `ring` (WO 2072, owner 2026-12-22, design A "วงแหวนที่พื้น"): a ring on the ground under the tip,
// for a person who may open this contract's map. A second mask, the pin's outline widened to 3.8,
// keeps a thin gap between ring and pin.
// BE hung the ring below the full-size pin: the ink came out 23 of 24 tall and stood taller than
// every icon beside it (Ton 2026-12-22: "ดูสูงเกินไป เพราะมีห่วงอยู่ด้านล่าง"). With a ring the pin is
// therefore a little shorter (head radius 7.5 instead of 8, shorter tip) and stands inside the
// ring: pin + ring together ink 21.7 of 24. A first cut at 20.4, the radar's height, looked too
// short to Ton; this is halfway between the two. The plain pin is unchanged.

import { useId } from 'react';
import type { IconSize } from '../paySignal/iconGrid';

/** `house`: where the cut-out house sits (its centre's y) and its size. */
const PLAIN = { d: 'M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0', houseY: 10.74, houseScale: 1.1 };
const RINGED = { d: 'M19.5 9.8c0 4.6-5 9.1-6.8 10.65a1.1 1.1 0 0 1-1.4 0C9.5 18.9 4.5 14.4 4.5 9.8a7.5 7.5 0 0 1 15 0', houseY: 10.47, houseScale: 1.075 };

export function HomePinIcon({ size, className, ring = false }: { size: IconSize; className?: string; ring?: boolean }) {
  // useId has ':' — not safe inside url(#…)
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const id = 'hp' + uid;
  const gapId = 'hg' + uid;
  const pin = ring ? RINGED : PLAIN;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      <mask id={id} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
        <rect width="24" height="24" fill="#fff" />
        {/* The house is drawn around (12, 10.85). */}
        <g transform={`translate(12 ${pin.houseY}) scale(${pin.houseScale}) translate(-12 -10.85)`}>
          <path
            d="M12 6.4 17 10.9h-1.5v3.7a.7.7 0 0 1-.7.7H9.2a.7.7 0 0 1-.7-.7v-3.7H7z"
            fill="#000" stroke="#000" strokeWidth={0.6} strokeLinejoin="round"
          />
          <rect x="11" y="12.4" width="2" height="2.9" rx="0.4" fill="#fff" />
        </g>
      </mask>
      {ring && (
        <>
          <mask id={gapId} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
            <rect width="24" height="24" fill="#fff" />
            <path d={pin.d} fill="#000" stroke="#000" strokeWidth={3.8} strokeLinejoin="round" />
          </mask>
          <ellipse
            cx={12} cy={19.6} rx={9.7} ry={2.6}
            fill="none" stroke="currentColor" strokeWidth={1.55}
            mask={`url(#${gapId})`}
          />
        </>
      )}
      <path
        d={pin.d}
        fill="currentColor" stroke="currentColor" strokeWidth={2} strokeLinejoin="round"
        mask={`url(#${id})`}
      />
    </svg>
  );
}
