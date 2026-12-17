// BLOCKED notice for the bill-day preview (fund day close §D1) — see src/lib/billDay.ts.

import { useTranslation } from 'react-i18next';
import { CalendarClock } from 'lucide-react';
import { formatDateTime } from '../lib/format';
import { billDayReasonText, type BillDay } from '../lib/billDay';
import { useMediaQuery } from '../hooks/useMediaQuery';

/** BLOCKED: shown above the footer; the caller also disables its submit.
 *  On a phone it is a plain warning line, not a boxed alert: the box took a big
 *  share of the footer (Ton 2026-12-16). Same words at every width. No icon on
 *  the phone: IconText doesn't wrap, and this sentence needs to. */
export function BillDayBlockedNotice({ preview }: { preview: BillDay | null | undefined }) {
  const { t, i18n } = useTranslation();
  const isMobile = useMediaQuery('(max-width: 767px)');
  if (preview?.state !== 'BLOCKED') return null;
  const text = t('billDay.blocked', {
    reason: billDayReasonText(preview.reason_code, t),
    date: formatDateTime(preview.closed_date ?? preview.requested_date ?? null, i18n.language, false),
  });
  if (isMobile) {
    return <p className="text-xs text-warning-fg" role="status">{text}</p>;
  }
  return (
    <div className="alert alert-warning">
      <CalendarClock size={16} className="shrink-0" />
      <span>{text}</span>
    </div>
  );
}
