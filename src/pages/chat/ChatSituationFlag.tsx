import { useState, type ReactNode } from 'react';
import type { TFunction } from 'i18next';
import { Button, IconText, PopOver } from 'tsp-form';
import { Flag, UserRound } from 'lucide-react';
import { DateTime } from '../../components/DateTime';
import { fmtCurrency } from '../../lib/format';
import { collectorColor, situationColor, situationText } from '../../lib/situation';
import { contractStateLabel } from './chatStatus';
import type { ChatInboxRow } from './chatTypes';
import { promiseText } from './ChatAppointment';
import { Baht } from '../../components/Baht';

const baht = (n: number | null | undefined) => `${fmtCurrency(n ?? 0)} ฿`;

/**
 * The customer-situation flag at the start of a chat row (owner 11-11, UI 66 §5b):
 * every row has one, green included, so staff see at a glance which room needs
 * focus. Pressing it opens a box saying what the colour means and the figures
 * behind it. The row itself stays the "open this room" target — the flag stops
 * the click from reaching it.
 */
export function ChatSituationFlag({ row, t }: { row: ChatInboxRow; t: TFunction }) {
  const [open, setOpen] = useState(false);
  const code = row.situation_code ?? null;
  const color = situationColor(code);
  const label = situationText(t, code, row.overdue_days);

  return (
    <PopOver
      isOpen={open}
      onClose={() => setOpen(false)}
      placement="bottom"
      align="start"
      maxWidth="300px"
      trigger={
        <Button
          variant="ghost"
          size="xs"
          className="shrink-0 -ml-1"
          // 1px down: unshifted, the flag's ink sat above the home pin's beside the name (header
          // 1.2px, list 0.4px); 1.6px overshot to 0.9px below (measured, Ton 2026-12-16: "ธงมันอยู่
          // สูงไป"). --text-shift-y gave only 0.6px here: its em is the 12px icon's, not the name's.
          startIcon={<Flag color={color} fill={color} className="translate-y-px" />}
          aria-label={label}
          aria-expanded={open}
          data-situation={code ?? 'NONE'}
          onClick={(e) => { e.stopPropagation(); setOpen(o => !o); }}
          onKeyDown={(e) => e.stopPropagation()}
        />
      }
    >
      {/* Clicks inside the box must not open the room underneath. */}
      <div className="p-3 flex flex-col gap-2 text-sm" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-1.5 font-medium">
          <Flag size={14} color={color} fill={color} className="shrink-0" />
          <span>{label}</span>
        </div>
        <p className="text-xs text-subtle">{t(`situation.desc.${code ?? 'NONE'}`)}</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
          <SituationFacts row={row} t={t} />
          {/* The promise as the row words it, under every flag colour (mig 1853) —
              not appointment_date, which outlives payment and drops a passed one. */}
          {row.promise_date && promiseText(row, t) && (
            <Fact label={t('situation.fact.appointment')}>
              <DateTime value={row.promise_date} showTime={false} /> · {promiseText(row, t)}
            </Fact>
          )}
          {row.collector_name && (
            <Fact label={t('situation.fact.collector')}>
              <IconText startIcon={<UserRound />} style={{ color: collectorColor(code) }}>
                {row.collector_name}
              </IconText>
            </Fact>
          )}
        </dl>
      </div>
    </PopOver>
  );
}

/** "ค้าง N งวด · D วัน · ฿X" — what is owed, readable without opening the flag (owner 11-15,
 *  UI 66 §5b). Only when is_overdue; all three figures as the view sends them (the amount is
 *  what is still short after part payments, never rebuilt from the installments); a paused
 *  contract carries overdue installments with 0 days → no day part. Chat row + room header. */
export function ChatOverdueLine({ row, t, className = '' }: { row: ChatInboxRow; t: TFunction; className?: string }) {
  if (row.is_overdue !== true) return null;
  return (
    <span className={`font-medium ${className}`} style={{ color: situationColor(row.situation_code) }} data-testid="chat-overdue-line">
      {t('chat.overdueLine.count', { count: row.overdue_count ?? 0 })}
      {row.overdue_days ? <>{' · '}{t('chat.overdueLine.days', { count: row.overdue_days })}</> : null}
      {' · '}<Baht value={row.overdue_amount ?? 0} muted />
    </span>
  );
}

/** Who holds the contract as collector — flag colour when not green, muted on a green row,
 *  where the job is just still with them after payment (owner 11-11). Chat row + room header. */
export function ChatCollectorName({ row, className = '' }: { row: ChatInboxRow; className?: string }) {
  if (!row.collector_name) return null;
  // IconText: the icon follows the font size and sits centred on the words.
  return (
    <IconText
      truncate
      startIcon={<UserRound />}
      className={`min-w-0 max-w-full ${className}`}
      style={{ color: collectorColor(row.situation_code) }}
      data-testid="chat-collector"
    >
      {row.collector_name}
    </IconText>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-subtle">{label}</dt>
      <dd>{children}</dd>
    </>
  );
}

/** The figures that explain each colour (UI 66 §5b table, last column). Missing values are skipped. */
function SituationFacts({ row, t }: { row: ChatInboxRow; t: TFunction }) {
  const lastPaid = row.last_payment_date
    ? <Fact label={t('situation.fact.lastPaid')}><DateTime value={row.last_payment_date} showTime={false} /></Fact>
    : null;
  switch (row.situation_code) {
    case 'CURRENT':
      return (
        <>
          {row.next_due_date && (
            <Fact label={t('situation.fact.nextDue')}>
              <DateTime value={row.next_due_date} showTime={false} /> · {baht(row.next_due_amount)}
            </Fact>
          )}
          {lastPaid}
        </>
      );
    case 'DUE_TODAY':
      return (
        <>
          <Fact label={t('situation.fact.dueToday')}>{baht(row.next_due_amount)}</Fact>
          {lastPaid}
        </>
      );
    case 'IN_GRACE':
    case 'OVERDUE':
      return (
        <>
          <Fact label={t('situation.fact.overdue')}>
            {t('situation.fact.installments', { count: row.overdue_count ?? 0 })} · {baht(row.overdue_amount)}
          </Fact>
          {row.next_due_date && (
            <Fact label={t('situation.fact.since')}><DateTime value={row.next_due_date} showTime={false} /></Fact>
          )}
          {lastPaid}
        </>
      );
    case 'PAUSED':
      return row.next_due_date
        ? <Fact label={t('situation.fact.nextDue')}><DateTime value={row.next_due_date} showTime={false} /></Fact>
        : null;
    case 'COMPLETED':
      return lastPaid;
    default:
      return row.contract_state
        ? <Fact label={t('situation.fact.contractState')}>{contractStateLabel(row.contract_state, t)}</Fact>
        : null;
  }
}
