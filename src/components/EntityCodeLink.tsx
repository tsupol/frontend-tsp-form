// A code (contract, bill, fund document, payment request, …) shown as a link to
// the page that opens it. One component so every screen links a code the same
// way and — the reason it exists — as a real <a>, which a plain button calling
// navigate() is not: only an <a href> gives the browser something to ctrl-click,
// middle-click, hover for the address, or copy. The project rule
// (.claude/tsp-form-guide-here.md "Anything that opens another page honours
// ctrl/middle click") applies to every code on screen; this makes following it
// the default instead of something each caller has to remember.
//
// No target → plain text (a code with nowhere to go is not a link). Inside a
// clickable row, pass stopPropagation so the link wins the click. Inside a modal it
// opens in a new tab (modalLinkTargetRef).
import type { ReactNode, MouseEvent } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import { IconText } from 'tsp-form';
import { formatEntityCode } from '../lib/format';
import { modalLinkTargetRef } from '../lib/modalLinkTarget';

interface EntityCodeLinkProps {
  /** Where the code opens. Null renders the code as plain text. */
  to: string | null | undefined;
  /** The raw code; run through formatEntityCode for display. */
  code: string | null | undefined;
  /** Trailing icon. Defaults to ExternalLink; pass null for none. */
  icon?: ReactNode;
  /** Placeholder when there is no code at all. */
  fallback?: string;
  /** Extra classes on the link / span (sizing, weight, truncate). */
  className?: string;
  /** Stop a parent row's onClick from also firing. */
  stopPropagation?: boolean;
}

export function EntityCodeLink({
  to,
  code,
  icon,
  fallback = '—',
  className,
  stopPropagation,
}: EntityCodeLinkProps) {
  const label = code ? formatEntityCode(code) : fallback;
  const end = icon === undefined ? <ExternalLink /> : icon;

  if (!to || !code) {
    return <span className={`entity-code ${className ?? ''}`}>{label}</span>;
  }

  // IconText, not a hand-made inline-flex: it centres the icon on the words and
  // keeps the words on the baseline of the text beside them (Ton 2026-12-14).
  // The ↗ is 11px on the baseline at every font size (src/app.css).
  return (
    <Link
      to={to}
      ref={modalLinkTargetRef}
      onClick={stopPropagation ? (e: MouseEvent) => e.stopPropagation() : undefined}
      className={`entity-code text-primary-fg no-underline hover:underline ${className ?? ''}`}
    >
      {end ? <IconText endIcon={end} className="align-baseline">{label}</IconText> : label}
    </Link>
  );
}
