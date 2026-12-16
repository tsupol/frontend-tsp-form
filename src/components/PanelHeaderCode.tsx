// The record code at the head of a list + detail page's detail pane, with its
// copy icon. One component so every detail header looks the same: 14px mono
// code, 11px copy icon nudged 1px down so its ink centres on the digits
// (measured on partner-returns, Ton 2026-12-16). With `to`, the code itself is
// the link and the icon still copies, as CodeLink does (Ton 2026-12-14).
// The header row is `min-h-panel-header-h`; badges beside the code are
// `size="xs"` or smaller. See "Detail-pane header" in .claude/tsp-form-guide-here.md.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Copy, Check } from 'lucide-react';
import { IconText } from 'tsp-form';

interface PanelHeaderCodeProps {
  /** The code as shown and copied. */
  code: string;
  /** Set → the code is a link to this page; the icon still copies. */
  to?: string | null;
  /** Runs before the route changes (e.g. to close the panel the code sits in). */
  onClick?: () => void;
  /** Cut the code with … when the row is short of room (the row needs min-w-0). */
  truncate?: boolean;
  className?: string;
}

export function PanelHeaderCode({ code, to, onClick, truncate, className }: PanelHeaderCodeProps) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const copy = () => {
    navigator.clipboard.writeText(code).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <IconText
      className={`entity-code text-sm [--icon-text-icon-size:11px] ${truncate ? 'min-w-0' : 'shrink-0'} ${className ?? ''}`}
      endIcon={copied ? <Check className="text-success-fg translate-y-px" /> : <Copy className="translate-y-px" />}
      onEndIconClick={copy}
      endIconLabel={copied ? t('common.copied') : t('common.copy')}
      truncate={truncate}
    >
      {to ? (
        <Link to={to} className="text-primary-fg no-underline hover:underline" onClick={onClick}>
          {code}
        </Link>
      ) : code}
    </IconText>
  );
}
