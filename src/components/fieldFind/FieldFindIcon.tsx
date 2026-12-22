// UI 187 — the radar: "the system is looking for this contract's phone right now" (an open
// field-find job). BE's drawing, unchanged (nnf UI_SUMMARY/187_CONTRACT_FIELD_FIND_REFERENCE/
// FieldFindIcon.tsx). Three redraws of ours were compared with it at 16 / 20 / 24 beside the
// runner, the home pin and Lucide's circles; Ton kept BE's (2026-12-22).
// Colour: --field-find in src/chart-theme.css.
import type { IconSize } from '../paySignal/iconGrid';

export function FieldFindIcon({ size = 16 }: { size?: IconSize }) {
  return (
    <svg
      width={size} height={size} viewBox="0 0 24 24" aria-hidden
      className="inline-block shrink-0 align-middle" style={{ color: 'var(--field-find)' }}
    >
      {/* sweep, 12 o'clock to 2 o'clock */}
      <path d="M12 12 L12 3 A9 9 0 0 1 19.79 7.5 Z" fill="currentColor" opacity={0.38} />
      <g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        <circle cx={12} cy={12} r={9} strokeWidth={2} />
        <circle cx={12} cy={12} r={4.6} strokeWidth={1.5} opacity={0.6} />
        <path d="M12 12 L19.4 7.7" strokeWidth={2} />
      </g>
      <circle cx={12} cy={12} r={1.9} fill="currentColor" />
    </svg>
  );
}
