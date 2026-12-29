// "On the slip vs in the notice", line by line (work order 2110 §3.1): both values on every
// line, and a frame only round the lines the reviewer must look at. Red = does not match,
// yellow = the system could not tell; each also says so in words with its own icon, so they
// stay apart without colour. The yellow frame is dashed so it doesn't pass for an alert; no
// fill; the hint takes the frame's colour so it doesn't read as one more value; a framed
// line gets more room above and below than a plain one (Ton 2026-12-29).
//
// Drawn straight from the database's checks[]: no value is compared here, and neither name
// is ever cut short, since comparing them is the reviewer's job.
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { IconText } from 'tsp-form';
import { Check, CircleHelp, X } from 'lucide-react';
import { DateTime } from './DateTime';
import { bangkokTime } from '../lib/format';
import { slipMoneyAmount, type SlipMoneyCheckLine, type SlipMoneyRead } from '../lib/slipMoney';

const bangkokDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });

/** The time alone, with its date when the two sides fall on different days. */
function TimeValue({ value, other }: { value: string; other: string | null }) {
  if (other && bangkokDay(value) !== bangkokDay(other)) return <DateTime value={value} showTime />;
  return <>{bangkokTime(value)}</>;
}

/** "17681 min" says nothing: hours past an hour, days past a day. */
function apartText(t: TFunction, minutes: number): string {
  if (minutes < 60) return t('slipMoney.apartMinutes', { count: minutes });
  if (minutes < 24 * 60) return t('slipMoney.apartHours', { count: Math.floor(minutes / 60) });
  return t('slipMoney.apartDays', { count: Math.floor(minutes / (24 * 60)) });
}

const FRAME = {
  MATCH: 'border-transparent py-1',
  DIFF: 'border-danger py-2.5',
  CANNOT_TELL: 'border-dashed border-warning py-2.5',
} as const;

// The columns belong to the table; every line is a subgrid of it, so the values line up
// however long one line's verdict is. A line reaches 6px past the text around the table on
// both sides (border 1 + padding 5): a frame has room, and the words still start where the
// card's other words start.
//
// Wide: label · slip · notice · verdict. Narrow: label and verdict, then the two values
// side by side under them, each with its own heading.
export function SlipMoneyChecks({ checks, confirmName }: { checks: SlipMoneyCheckLine[]; confirmName: string }) {
  const { t } = useTranslation();
  return (
    <div className="@container -mx-1.5 text-sm" data-testid="slip-money-checks">
      <div className="grid gap-x-3 gap-y-1 grid-cols-2 @min-[32rem]:grid-cols-[calc(4.5rem_+_6px)_minmax(0,1fr)_minmax(0,1fr)_auto]">
        <div className="hidden @min-[32rem]:grid col-span-full grid-cols-subgrid px-1.5 text-xs text-subtle">
          <span className="col-start-2">{t('slipMoney.onSlip')}</span>
          <span>{confirmName}</span>
        </div>
        {checks.map(c => <CheckLine key={c.key} check={c} confirmName={confirmName} />)}
      </div>
    </div>
  );
}

function CheckLine({ check: c, confirmName }: { check: SlipMoneyCheckLine; confirmName: string }) {
  const { t } = useTranslation();
  const value = (side: 'slip' | 'notice') => {
    const v = side === 'slip' ? c.slip_value : c.notice_value;
    const other = side === 'slip' ? c.notice_value : c.slip_value;
    if (v == null) {
      return <span className="text-subtle">{t(side === 'slip' ? 'slipMoney.unreadable' : 'slipMoney.notInNotice')}</span>;
    }
    if (c.key === 'AMOUNT') return <>{slipMoneyAmount(v)}</>;
    if (c.key === 'TIME') return <TimeValue value={String(v)} other={other == null ? null : String(other)} />;
    return <>{v}</>;
  };
  const apart = c.key === 'TIME' && c.minutes_apart ? c.minutes_apart : 0;
  const verdict = c.result === 'MATCH'
    ? <IconText className="text-success-fg" startIcon={<Check />}>{apart ? t('slipMoney.matchApart', { apart: apartText(t, apart) }) : t('slipMoney.match')}</IconText>
    : c.result === 'DIFF'
      ? <IconText className="text-danger-fg font-medium" startIcon={<X />}>{t('slipMoney.diff')}</IconText>
      : <IconText className="text-warning-fg font-medium" startIcon={<CircleHelp />}>{t('slipMoney.cannotTell')}</IconText>;
  const hint = c.result === 'DIFF'
    ? (c.key === 'NAME' ? t('slipMoney.diffName') : apart ? apartText(t, apart) : '')
    : c.result === 'CANNOT_TELL'
      ? (c.key === 'ACCOUNT' && c.why === 'SLIP_UNREAD'
        ? t('slipMoney.why_SLIP_UNREAD_ACCOUNT')
        : c.why ? t(`slipMoney.why_${c.why}`, { defaultValue: '' }) : '')
      : '';

  return (
    <div
      className={`col-span-full grid grid-cols-subgrid gap-y-0.5 @min-[32rem]:items-baseline rounded-md border px-[5px] ${FRAME[c.result]}`}
      data-check={c.key}
      data-result={c.result}
    >
      <span className="text-subtle">{t(`slipMoney.key_${c.key}`, { defaultValue: c.key })}</span>
      <span className="text-right @min-[32rem]:order-last">{verdict}</span>
      <Side heading={t('slipMoney.onSlip')}>{value('slip')}</Side>
      <Side heading={confirmName}>{value('notice')}</Side>
      {hint && <span className={`${c.result === 'DIFF' ? 'text-danger-fg' : 'text-warning-fg'} order-last text-xs col-span-full @min-[32rem]:col-start-2 @min-[32rem]:col-end-[-1]`}>{hint}</span>}
    </div>
  );
}

function Side({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <span className="min-w-0 break-words font-medium tabular-nums">
      <span className="block text-xs font-normal text-subtle @min-[32rem]:hidden">{heading}</span>
      {children}
    </span>
  );
}

/** The notice exactly as the phone received it, under the lines it was read into. */
export function NoticeText({ text }: { text: string }) {
  const { t } = useTranslation();
  return (
    <div className="@container text-sm">
      <div className="grid gap-x-3 @min-[32rem]:grid-cols-[4.5rem_minmax(0,1fr)] items-baseline">
        <span className="text-xs text-subtle @min-[32rem]:text-sm">{t('slipMoney.fullText')}</span>
        <span className="min-w-0 whitespace-pre-wrap break-words" data-testid="slip-money-text">{text}</span>
      </div>
    </div>
  );
}

/** No notice to compare with: what the system read off the slip, and a frame round a value
 *  it could not read. No verdict. */
export function SlipMoneyReadValues({ slip }: { slip: SlipMoneyRead }) {
  const { t } = useTranslation();
  const rows: { key: string; value: ReactNode | null }[] = [
    { key: 'AMOUNT', value: slip.read_amount == null ? null : slipMoneyAmount(slip.read_amount) },
    { key: 'TIME', value: slip.read_transfer_at == null ? null : <DateTime value={slip.read_transfer_at} showTime /> },
    { key: 'NAME', value: slip.read_sender_name },
  ];
  return (
    <div className="-mx-1.5 text-sm" data-testid="slip-money-read">
      <div className="px-1.5 pb-1 text-xs text-subtle">{t('slipMoney.readOffSlip')}</div>
      <div className="flex flex-col gap-1">
        {rows.map(r => (
          <div
            key={r.key}
            className={`rounded-md border px-[5px] grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3 items-baseline ${r.value == null ? FRAME.CANNOT_TELL : FRAME.MATCH}`}
            data-check={r.key}
            data-result={r.value == null ? 'UNREAD' : 'READ'}
          >
            <span className="text-subtle">{t(`slipMoney.key_${r.key}`)}</span>
            {r.value == null
              ? <span><IconText className="text-warning-fg font-medium" startIcon={<CircleHelp />}>{t('slipMoney.unreadable')}</IconText> <span className="text-xs text-warning-fg">{t('slipMoney.lookAtPicture')}</span></span>
              : <span className="min-w-0 break-words font-medium tabular-nums">{r.value}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}
