import type { ReactNode } from 'react';
import { RadioCircle } from 'tsp-form';

/**
 * One choice of a pick-one list, drawn as a card: the whole card is the click
 * target, the picked one is tinted. For choices that carry figures or several
 * lines, where a bare RadioGroup row does not read as a choice.
 * Used by the SMS match list, the payoff tier choice and the slip payoff's
 * insurance choice. `disabled` = a choice that exists but can't be taken; its
 * children say why.
 */
export function PickRow({ selected, dim = false, disabled = false, onPick, children, testId }: {
  selected: boolean;
  dim?: boolean;
  disabled?: boolean;
  onPick: () => void;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <button
      type="button"
      onClick={onPick}
      disabled={disabled}
      data-testid={testId}
      className={`w-full text-left flex items-start gap-3 rounded-md border px-3 py-2.5 transition-colors ${
        disabled ? 'border-line bg-bg cursor-not-allowed opacity-60'
          : selected ? 'cursor-pointer border-primary bg-primary-soft' : 'cursor-pointer border-line bg-bg hover:bg-surface-hover'
      }`}
    >
      <RadioCircle checked={selected} className="mt-0.5" />
      <div className={`flex-1 min-w-0 flex flex-col gap-1.5 ${dim && !selected ? 'opacity-60' : ''}`}>{children}</div>
    </button>
  );
}
