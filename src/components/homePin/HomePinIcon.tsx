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

import { useId } from 'react';
import type { IconSize } from '../paySignal/iconGrid';

const PIN = 'M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0';

export function HomePinIcon({ size, className }: { size: IconSize; className?: string }) {
  // useId has ':' — not safe inside url(#…)
  const id = 'hp' + useId().replace(/[^a-zA-Z0-9_-]/g, '');
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden>
      <mask id={id} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
        <rect width="24" height="24" fill="#fff" />
        <g transform="translate(12 12) scale(1.1) translate(-12 -12)">
          <path
            d="M12 6.4 17 10.9h-1.5v3.7a.7.7 0 0 1-.7.7H9.2a.7.7 0 0 1-.7-.7v-3.7H7z"
            fill="#000" stroke="#000" strokeWidth={0.6} strokeLinejoin="round"
          />
          <rect x="11" y="12.4" width="2" height="2.9" rx="0.4" fill="#fff" />
        </g>
      </mask>
      <path
        d={PIN}
        fill="currentColor" stroke="currentColor" strokeWidth={2} strokeLinejoin="round"
        mask={`url(#${id})`}
      />
    </svg>
  );
}
