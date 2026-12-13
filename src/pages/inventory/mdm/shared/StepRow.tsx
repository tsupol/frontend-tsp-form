// One row of the readiness checklist: numbered dot, connector line, title, and
// an optional body slot.
//
// Its own file because steps 1–5 (EnrollChecklist) and steps 6–7
// (EnrollReadinessSteps) both draw it, and the two screens must not drift. It
// was copied between three files before 2026-08-17 — the dot geometry and the
// done/current/todo colours had already diverged (one copy had lost the
// motion-safe transitions), which is exactly the drift this consolidation is
// for.

import type { ReactNode } from 'react';

/** `blocked` = the current step, but it cannot be done here until the user
 *  fixes something first (e.g. a device with no serial) — drawn as a warning so
 *  it doesn't read like an ordinary next step. */
export type StepStatus = 'done' | 'current' | 'blocked' | 'todo';

// Solid fills, not tsp-form's Badge: Badge's "solid" is a soft tint in this
// theme, and the bright fill is what shows how far the flow has got.
const DOT_CLASS: Record<StepStatus, string> = {
  done: 'bg-success border-success text-success-contrast',
  current: 'bg-primary border-primary text-primary-contrast',
  blocked: 'bg-warning border-warning text-warning-contrast',
  todo: 'bg-surface border-subtler text-subtle',
};

export function StepRow({
  n, title, where, state, last, children,
}: {
  n: number;
  title: string;
  where?: string;
  state: StepStatus;
  last?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className="flex gap-3">
      <div className="flex flex-col items-center shrink-0">
        {/* The step number sits in the dot; the dot's colour says done / now /
            blocked / not yet. The digit moves down by the theme's
            --text-shift-y (as UserAvatar does), or it sits ~1px high in the
            Thai font. motion-safe: the colour change is the only cue that the
            flow moved forward, so it transitions rather than snapping. */}
        <div className={`w-5 h-5 rounded-full flex items-center justify-center border text-[11px] font-semibold tabular-nums motion-safe:transition-colors motion-safe:duration-200 ${DOT_CLASS[state]}`}>
          <span style={{ transform: 'translateY(var(--text-shift-y, 0px))' }}>{n}</span>
        </div>
        {/* 1px: line-coloured (10% white) vanishes at this width, so the
            not-yet line is the solid subtler grey. */}
        {!last && <div className={`w-px flex-1 min-h-[0.75rem] my-1 motion-safe:transition-colors motion-safe:duration-200 ${state === 'done' ? 'bg-success' : 'bg-subtler'}`} />}
      </div>
      <div className="pb-3 min-w-0 flex-1">
        <div className={`text-sm font-medium leading-snug motion-safe:transition-colors ${
          state === 'current' ? 'text-primary-fg'
            : state === 'blocked' ? 'text-warning-fg'
              : state === 'done' ? 'text-success-fg' : 'text-fg'
        }`}>
          {title}
        </div>
        {where && <div className="text-xs text-subtle leading-snug mt-0.5">{where}</div>}
        {children && <div className="mt-2">{children}</div>}
      </div>
    </div>
  );
}
