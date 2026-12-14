import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { IconText } from 'tsp-form';
import { Check, Copy } from 'lucide-react';

/**
 * A record code that opens its own page and can be copied, for a panel header
 * (Ton 2026-12-14): the code itself is the link, the icon after it copies.
 * No external-link arrow — beside a copy icon it made two icons that each did
 * something different, and the blue code already says "link".
 */
export function CodeLink({
  code, to, onClick, className, testId,
}: {
  code: string;
  to: string;
  /** Runs before the route changes, e.g. to close the modal the code sits in. */
  onClick?: () => void;
  className?: string;
  testId?: string;
}) {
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
      className={`font-semibold tabular-nums min-w-0 ${className ?? ''}`}
      endIcon={copied ? <Check className="text-success-fg" /> : <Copy />}
      onEndIconClick={copy}
      endIconLabel={copied ? t('common.copied') : t('common.copy')}
      truncate
    >
      <Link to={to} className="text-primary-fg no-underline hover:underline" onClick={onClick} data-testid={testId}>
        {code}
      </Link>
    </IconText>
  );
}
