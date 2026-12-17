// A money summary built from boxes: what a page like งบดุลกองทุน (fund-balance-sheet) is made of.
// Reach for these on any page that sums money into sections, sub-sections and their parts,
// so every money page reads the same way (Ton 12-17: "a good page for summing money").
//
//   <MoneyColumns>
//     <MoneyStack>
//       <MoneyBox title="กองทุนมีอะไร" total={…}>        a section, its total in the header
//         <MoneyItem>                                   a sub-section: one line and its parts
//           <MoneyLine label="เงินสด" value={…} />
//           <MoneyParts>                                the children, in a bracket
//             <MoneyLine part label="บัญชีรับ" value={…} />
//           </MoneyParts>
//         </MoneyItem>
//       </MoneyBox>
//     </MoneyStack>
//   </MoneyColumns>
//
// What each piece decides, and why — each one fixed a misreading on the fund balance sheet:
// - Each sub-section is its own <MoneyItem>, with a band between items. With only a row
//   line between them, the line after a list of parts read as the total of that list.
// - Only parts go in <MoneyParts>. A figure about the line that is not one of its parts
//   (an estimate, an overdue share) goes in the line's `sub`, never in the figure column.
// - A line's figure sits on the baseline of its LAST line of text (with a `sub`, next to the
//   sub), and parts run full width so every figure ends on the same right edge.
// - A part's label is faint, its figure normal text colour: the eye finds the figures.
// - A state Badge sits next to the figure, and `valueCh` (see figureCh) gives every figure
//   of a list one width so the badges stand in one column.
// - Colour says money gained or lost, from the owner's side (moneyTone), never up or down.
//
// ⛔ Every figure comes from the backend. These pieces show figures; they never add them up.

import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { IconText } from 'tsp-form';
import { ExternalLink } from 'lucide-react';
import { fmtCurrency } from '../lib/format';

/** The colour of a money figure, from the owner's side:
 *  - `gainLoss`: money gained or lost — green above 0, red below (a remainder, bank interest
 *    against a bank fee). Not money won back from a loss, nor money that is partly someone
 *    else's (a damage recovery): no colour for those;
 *  - `negativeRed`: a balance that should not go below 0 — red only then (cash, usable cash);
 *  - neither: the owners' own money moving (a top-up, a withdrawal, a transfer) — no colour.
 *  Orange is for what needs attention (overdue), set where it is used. */
export function moneyTone(value: number, { gainLoss, negativeRed }: { gainLoss?: boolean; negativeRed?: boolean }) {
  if (value < 0 && (gainLoss || negativeRed)) return 'text-danger-fg';
  if (value > 0 && gainLoss) return 'text-success-fg';
  return '';
}

/** The longest of these figures, in characters: pass it to every line of the list as
 *  `valueCh` (tabular digits, so one ch per character). */
export function figureCh(values: number[]) {
  return Math.max(0, ...values.map(v => fmtCurrency(v).length));
}

/** Two stacks side by side when the page's own width fits two 25rem columns (816px: a
 *  1280 screen with both menus open), one under the other below that — the page's width,
 *  not the screen's, so opening or folding a side menu moves them the same way. */
export function MoneyColumns({ children }: { children: ReactNode }) {
  return <div className="grid gap-4 items-start grid-cols-[repeat(auto-fit,minmax(min(25rem,100%),1fr))]">{children}</div>;
}

/** One column of boxes, each as tall as its own content: a grid of rows left a hole beside
 *  every short box. */
export function MoneyStack({ children, testId }: { children: ReactNode; testId?: string }) {
  return <div className="flex flex-col gap-4 min-w-0" data-testid={testId}>{children}</div>;
}

/** A section: heading with its total (none when its items never add up to one figure),
 *  then its items, each a <MoneyItem>, a band of the header's colour between them. */
export function MoneyBox({ title, total, delta, children, testId }: {
  title: ReactNode;
  total?: number;
  /** A line under the heading, such as the change against last month. */
  delta?: ReactNode;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <div className="rounded-lg border border-line overflow-hidden flex flex-col" data-testid={testId}>
      <div className="px-3 py-2 bg-surface border-b border-line">
        <div className="flex items-baseline gap-2">
          <span className="text-sm font-medium flex-1">{title}</span>
          {total != null && <span className="text-base font-semibold tabular-nums">{fmtCurrency(total)}</span>}
        </div>
        {delta}
      </div>
      <div className="flex flex-col gap-1.5 bg-surface">{children}</div>
    </div>
  );
}

/** A sub-section: its line and all its parts, framed so the band before the next item shows. */
export function MoneyItem({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <div
      className="flex flex-col divide-y divide-line-subtle bg-bg border-y border-line first:border-t-0 last:border-b-0"
      data-testid={testId}
    >
      {children}
    </div>
  );
}

/** The parts of the line above it, inside a bracket: a split (บัญชีรับ / บัญชีจ่าย) or the
 *  steps that give it (หัก …). Its lines take `part`. Renders nothing without children. */
export function MoneyParts({ children, testId, className = '' }: {
  children: ReactNode;
  testId?: string;
  className?: string;
}) {
  if (Array.isArray(children) ? children.length === 0 : !children) return null;
  return (
    <div
      className={`ml-6 border-l-2 border-line-subtle flex flex-col divide-y divide-line-subtle ${className}`}
      data-testid={testId}
    >
      {children}
    </div>
  );
}

/** One line: label, figure, an optional note under the label, and a way in.
 *  Every way in opens another page, so it carries the ↗ of a link, never a chevron
 *  (a chevron promises the detail opens here). */
export function MoneyLine({ label, value, sub, to, badge, note, indent, part, strong, negativeRed, gainLoss, signed, valueCh }: {
  label: ReactNode;
  value?: number | null;
  /** About this line but not one of its parts: words, or a figure inside words. */
  sub?: ReactNode;
  to?: string;
  /** A state the line is in, one of several: a Badge. */
  badge?: ReactNode;
  /** Words where a figure will be, saying why it is not there yet: plain text, not a Badge. */
  note?: ReactNode;
  /** Small and indented, for a list under a line with no bracket. */
  indent?: boolean;
  /** A line inside <MoneyParts>: small, the bracket gives the indent. */
  part?: boolean;
  strong?: boolean;
  /** A balance that should not go below 0: red only then (see moneyTone). */
  negativeRed?: boolean;
  /** Money gained or lost: green above 0, red below (see moneyTone). */
  gainLoss?: boolean;
  /** Show a + on a positive figure (a signed movement). */
  signed?: boolean;
  /** One width for every figure of a list (figureCh), so the badges before the figures
   *  stand in one column instead of following each figure's width. */
  valueCh?: number;
}) {
  const small = indent || part;
  const tone = value != null ? moneyTone(value, { gainLoss, negativeRed }) : '';
  // The figure sits on the baseline of the block's LAST line: with a sub under the label it
  // lines up with the sub, next to the parts below it. gap-4: a cut label (…) never runs up
  // against the figure.
  const body = (
    <div className="flex items-baseline-last gap-4 min-w-0">
      <div className="flex-1 min-w-0">
        {/* Baseline, not centre: label and note come in different sizes. */}
        <div className="flex items-baseline gap-2 min-w-0">
          <span className={`flex-1 min-w-0 truncate ${strong ? 'text-sm font-medium' : small ? 'text-xs text-subtle' : 'text-sm'}`}>
            {/* align-baseline: inside this span IconText is vertical-align middle, 1.2px off the figure's baseline. */}
            {to ? <IconText truncate className="align-baseline" endIcon={<ExternalLink />}>{label}</IconText> : label}
          </span>
          {badge}
          {note && <span className="text-xs text-warning-fg shrink-0">{note}</span>}
        </div>
        {sub && <div className="text-xs text-subtle mt-0.5">{sub}</div>}
      </div>
      {value != null && (
        <span
          className={`tabular-nums shrink-0 text-right ${small ? 'text-xs' : strong ? 'text-sm font-semibold' : 'text-sm'} ${tone}`}
          style={valueCh ? { minWidth: `${valueCh}ch` } : undefined}
        >
          {signed && value > 0 ? '+' : ''}{fmtCurrency(value)}
        </span>
      )}
    </div>
  );
  const cls = `block px-3 py-1.5 ${indent ? 'pl-6' : ''}`;
  return to
    ? <Link to={to} className={`${cls} hover:bg-surface-hover transition-colors`}>{body}</Link>
    : <div className={cls}>{body}</div>;
}
