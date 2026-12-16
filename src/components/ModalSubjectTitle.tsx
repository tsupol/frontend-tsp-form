// A modal's title with the record it acts on on the line under it: the record's
// code, then a few words that say which one it is (product, customer, …).
// The record used to sit in a bordered box at the top of the body; in the header
// it stays in view while the body scrolls, and the body starts with the form
// (Ton 2026-12-16).
//
// Goes inside `<div className="modal-header items-start">`; give the close button
// beside it `shrink-0`. Pass `to` whenever the record has a page, even when the
// modal was opened from that page: the code is a link everywhere (Ton 2026-12-16),
// so ctrl/middle-click opens the record in another tab.
// Reference build: InstallmentPaymentsModal (.claude/tsp-form-guide-here.md, "Record IDs").
import type { ReactNode } from 'react';
import { EntityCodeLink } from './EntityCodeLink';

export function ModalSubjectTitle({ title, code, codeLabel, to, codeBesideTitle, children }: {
  title: ReactNode;
  /** The record's code. */
  code: string | null | undefined;
  /** A word before the code, for when the code is not the record being made or
   *  changed (a clawback names the payout it settles: "Against payout FB-…"). */
  codeLabel?: ReactNode;
  /** The record's page. Leave out only when it has none. */
  to?: string | null;
  /** Put the code on the title's line, giving the line under it wholly to `children`.
   *  For when the sub line has a lot to hold (a device with its serial and IMEI). */
  codeBesideTitle?: boolean;
  /** The rest of the sub line, after the code. */
  children?: ReactNode;
}) {
  const link = <EntityCodeLink to={to} code={code} className="text-sm" />;
  const codeEl = codeLabel
    ? <span className="inline-flex items-baseline gap-1.5 min-w-0">{codeLabel}{link}</span>
    : link;
  if (codeBesideTitle) {
    return (
      <div className="min-w-0 flex flex-col gap-1.5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 min-w-0">
          <h2 className="modal-title">{title}</h2>
          {codeEl}
        </div>
        {children && <div className="min-w-0">{children}</div>}
      </div>
    );
  }
  return (
    <div className="min-w-0 flex flex-col gap-0.5">
      <h2 className="modal-title">{title}</h2>
      <div className="text-xs text-subtle font-normal flex flex-wrap items-baseline gap-x-3 gap-y-0.5 min-w-0">
        {codeEl}
        {children}
      </div>
    </div>
  );
}
