// A contract mark that is only an icon, in the box of the marks that are buttons (Button ghost xs,
// px-1): 4px padding, its 1px clear border, its min height, and the shift the button gives its
// content (--text-shift-y of its own font size). So a mark sits at the same place whether or not
// this user can press it (measured), and marks can touch each other. No handler: a click on it
// belongs to the row.
import type { HTMLAttributes, ReactNode } from 'react';

export function MarkBox({ children, className = '', ...rest }: HTMLAttributes<HTMLSpanElement> & { children: ReactNode }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center px-1 border border-transparent min-h-[var(--height-control-xs,1.375rem)] text-[length:var(--text-control-xs,0.625rem)] ${className}`}
      {...rest}
    >
      <span className="inline-flex translate-y-[var(--text-shift-y,0px)]">{children}</span>
    </span>
  );
}
