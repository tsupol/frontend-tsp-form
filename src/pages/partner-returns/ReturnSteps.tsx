// The steps of one return document, top to bottom: what is done (with when and
// who), the step it waits on now, and what is still ahead.
//
// The backend sends no step list, only the facts each step leaves behind
// (`received_at`, `device_in_hand_at`, `buyback_issued_at`, …), so the panel
// builds the list from the resolution:
//   BUYBACK issued by the fund (mig 2011)  → issued → shop paid → fund confirmed
//   BUYBACK the old way                    → buyback money recorded
//   TO_WAREHOUSE                           → sent → warehouse received
//   not chosen yet                         → the buyback steps ahead when the
//                                            queue says the request is next,
//                                            else one "choose how it ends" step.
// A step reads done only from its own fact, so a document the backend moved
// some other way still reads true; it just shows fewer steps.
//
// Drawn like the history tab (`PartnerReturnTimeline`): a rail with one mark per
// step. Done = green check, current = primary dot, ahead = grey ring.

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Circle, CircleCheck, CircleDot, CircleX } from 'lucide-react';
import { DateTime } from '../../components/DateTime';

type StepState = 'done' | 'current' | 'todo' | 'void';

export interface ReturnStep {
  key: string;
  label: string;
  done: boolean;
  /** A cancelled document's last step. */
  void?: boolean;
  at?: string | null;
  by?: string | null;
  /** Anything under the step's line: a link, an amount, a note. */
  extra?: ReactNode;
}

/** While the document is open, the first step not done is the current one. */
export function ReturnSteps({ steps, isOpen }: { steps: ReturnStep[]; isOpen: boolean }) {
  const { t } = useTranslation();
  const currentIdx = isOpen ? steps.findIndex(s => !s.done && !s.void) : -1;

  return (
    <ol className="flex flex-col list-none p-0 m-0" data-box="return-steps">
      {steps.map((s, i) => {
        const state: StepState = s.void ? 'void' : s.done ? 'done' : i === currentIdx ? 'current' : 'todo';
        const last = i === steps.length - 1;
        return (
          <li key={s.key} className="flex gap-2.5" data-step={s.key} data-state={state}>
            <div className="flex flex-col items-center shrink-0">
              {/* As tall as the label's line, so the mark sits centred on it. */}
              <div className="h-5 flex items-center"><StepIcon state={state} /></div>
              {!last && <div className="w-px flex-1 bg-line" />}
            </div>
            <div className={`min-w-0 flex-1 ${last ? '' : 'pb-3'}`}>
              <div className={
                state === 'current' ? 'font-medium text-primary-fg'
                  : state === 'todo' ? 'text-subtle'
                  : state === 'void' ? 'font-medium text-danger-fg'
                  : 'font-medium'
              }>
                {s.label}
              </div>
              {(s.at || s.by) && (
                <div className="text-xs text-subtle">
                  {s.at && <DateTime value={s.at} showTime />}
                  {s.at && s.by && ' · '}
                  {s.by && t('partnerReturn.stepBy', { name: s.by })}
                </div>
              )}
              {s.extra && <div className="text-xs text-subtle mt-0.5 break-words">{s.extra}</div>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function StepIcon({ state }: { state: StepState }) {
  if (state === 'done') return <CircleCheck size={16} className="text-success-fg" />;
  if (state === 'current') return <CircleDot size={16} className="text-primary-fg" />;
  if (state === 'void') return <CircleX size={16} className="text-danger-fg" />;
  return <Circle size={16} className="text-subtler" />;
}
