// The pencil after a value that can be edited or corrected in place (an IMEI, a TPA
// reference, a warranty date). One component so every pencil in the app looks and sits
// the same: a ghost xs icon Button, its name in a Tooltip (an iPad shows it on tap).
//
// - The pencil is 10px (Ton 2026-12-17: tsp-form's 12px for an xs button read too big
//   beside 12-14px values). tsp-form sizes a button's icon from the button's size in CSS,
//   so the smaller size has to win over that rule: hence the `!`.
// - `-my-1`: the button is 22px; on a 20px value line it made the line 1.8px taller than
//   the one beside it, and its value sat that much lower (measured 2026-12-17).
// - Disabled with a reason: the Tooltip hangs on a wrapper span, because a disabled
//   button fires no hover.
import { Pencil } from 'lucide-react';
import { Button, Tooltip } from 'tsp-form';
import type { ReactNode } from 'react';

export function EditIconButton({ label, onClick, disabled = false, tooltip }: {
  /** What pressing it does ("Correct IMEI"); the button's name and its tooltip. */
  label: string;
  onClick: () => void;
  disabled?: boolean;
  /** Tooltip in place of `label`, e.g. why it is disabled. */
  tooltip?: ReactNode;
}) {
  const button = (
    <Button
      variant="ghost"
      size="xs"
      className="-my-1 shrink-0"
      startIcon={<Pencil className="!w-2.5 !h-2.5" />}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    />
  );
  return (
    <Tooltip content={tooltip ?? label}>
      {disabled ? <span className="inline-flex shrink-0">{button}</span> : button}
    </Tooltip>
  );
}
