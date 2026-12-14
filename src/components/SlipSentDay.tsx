// Which day a slip was sent, by the customer or by staff for them. The colour says how long the customer has
// been waiting, so only a slip still waiting for review has one: today green,
// yesterday orange, older red. On a reviewed slip nobody waits: plain grey, else
// orange reads as a warning on an approved slip and green as passed on a rejected
// one. Days are counted in Bangkok time from submitted_at (owner request 2026-11-05).

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge } from 'tsp-form';
import { bangkokDaysAgo, bangkokTime, formatDateTime } from '../lib/format';

// The band keeps a plain fill; its border and the word carry the colour, the
// same way for every day (Ton 2026-12-14: a whole green band for "today" but
// only a red word for "23 days ago" read as two different things; then: colour
// the border too, so the state reads at a glance). One size for every word: lg.
const BORDER = {
  today: 'border-success-border',
  yesterday: 'border-warning-border',
  overdue: 'border-danger-border',
  reviewed: 'border-line',
} as const;

const WORD = {
  today: 'text-lg text-success-fg',
  yesterday: 'text-lg text-warning-fg',
  overdue: 'text-lg text-danger-fg',
  reviewed: 'text-lg',
} as const;

const BADGE_COLOR = { today: 'success', yesterday: 'warning', overdue: 'danger' } as const;

function useSentDay(submittedAt: string | null | undefined, waiting: boolean) {
  const { t } = useTranslation();
  const days = bangkokDaysAgo(submittedAt);
  if (days == null) return null;
  const tone = !waiting ? 'reviewed' : days <= 0 ? 'today' : days === 1 ? 'yesterday' : 'overdue';
  const word = days <= 0
    ? t('paymentSubmissions.sentToday')
    : days === 1
      ? t('paymentSubmissions.sentYesterday')
      : t('paymentSubmissions.sentDaysAgo', { n: days });
  return { tone, word, days } as const;
}

interface SentDayProps {
  submittedAt: string | null | undefined;
  /** The slip is still waiting for review (PENDING_REVIEW). */
  waiting: boolean;
}

/** The word alone, for the slip list: a Badge, or plain grey text when it is
 *  only history (a grey box read as a button). */
export function SlipSentDayTag({ submittedAt, waiting }: SentDayProps) {
  const day = useSentDay(submittedAt, waiting);
  if (!day) return null;
  if (day.tone === 'reviewed') {
    return (
      <span className="text-xs text-subtle relative top-px" data-testid="slip-sent-day" data-sent-day={day.tone}>{day.word}</span>
    );
  }
  return (
    <Badge
      size="xs"
      color={BADGE_COLOR[day.tone]}
      data-testid="slip-sent-day"
      data-sent-day={day.tone}
    >
      {day.word}
    </Badge>
  );
}

/** A band with the word, the time and the date, for the top of the review panel.
 *  `end` stands at its right edge. */
export function SlipSentDayBand({ submittedAt, waiting, byStaff, end }: SentDayProps & { byStaff: boolean; end?: ReactNode }) {
  const { t, i18n } = useTranslation();
  const day = useSentDay(submittedAt, waiting);
  if (!day || !submittedAt) return end ? <div className="flex justify-end">{end}</div> : null;
  return (
    // The words wrap inside their own column; `end` keeps the right edge of the
    // first line, centred on it (h-7 = the text-lg line): it is a box, like a badge.
    // As one more wrapping item, a narrow pane (iPad portrait) dropped it under the
    // time, beside empty space (Ton 2026-12-14).
    <div
      className={`flex items-start gap-3 px-3 py-2 rounded-md border bg-surface text-subtle ${BORDER[day.tone]}`}
      data-testid="slip-sent-day-band"
      data-sent-day={day.tone}
    >
      <div className="flex-1 min-w-0 flex items-baseline gap-x-3 gap-y-1 flex-wrap">
        <span className="text-sm">{t(byStaff ? 'paymentSubmissions.sentByStaff' : 'paymentSubmissions.sentBy')}</span>
        <span className={`font-bold ${WORD[day.tone]}`}>{day.word}</span>
        <span className="text-sm tabular-nums">
          {bangkokTime(submittedAt)} · {formatDateTime(submittedAt, i18n.language, false)}
        </span>
      </div>
      {end && <div className="shrink-0 h-7 flex items-center">{end}</div>}
    </div>
  );
}
