import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Phone } from 'lucide-react';
import { IconText } from 'tsp-form';
import { SimNum } from './SimTile';
import type { OverdueCallSummary } from './useOverdueCalls';

// Today's overdue-notice calls on the shop card and on the branch card (work order 2085).
// Not pressable, so no border: the outlined boxes right above it are buttons.

export function SimCalls({ summary, forecast, notices = [], ...rest }: {
  /** Absent = the shop has nobody on today's list. */
  summary: OverdueCallSummary | undefined;
  /** Before 08:00 the list is only expected. */
  forecast: boolean;
  /** Something wrong with the calling itself, one line each. */
  notices?: string[];
  'data-testid'?: string;
}) {
  const { t } = useTranslation();
  const s = summary && summary.todo_count > 0 ? summary : null;
  const parts: ReactNode[] = !s ? [t('simulation.calls.none')]
    : forecast ? [<SimNum n={s.todo_count} label={n => t('simulation.calls.forecast', { n, count: s.todo_count })} />]
    : [
      <SimNum n={`${s.rung_count}/${s.todo_count}`} label={n => t('simulation.calls.rung', { n, count: s.todo_count })} />,
      <SimNum n={s.answered_count} label={n => t('simulation.calls.answered', { n })} />,
      <SimNum n={s.heard_count} label={n => t('simulation.calls.heard', { n })} />,
      ...(s.paid_after_count > 0 ? [<SimNum n={s.paid_after_count} label={n => t('simulation.calls.paidAfter', { n })} />] : []),
    ];
  return (
    <div className="sim__calls" {...rest}>
      <div className="sim__calls-head">
        <IconText startIcon={<Phone />}>{t('simulation.calls.title')}</IconText>
        {s && !forecast && <strong>{t('simulation.calls.count', { n: s.call_count, count: s.call_count })}</strong>}
      </div>
      {notices.map(text => <div key={text} className="sim__calls-notice">{text}</div>)}
      <div className="sim__calls-facts">{parts.map((part, i) => <span key={i}>{part}</span>)}</div>
    </div>
  );
}
