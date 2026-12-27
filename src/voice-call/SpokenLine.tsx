// What an overdue-notice call said and how far the customer listened
// (IMPLEMENT 2026-12-24 overdue_call_spoken_2084): one short line under the call,
// the whole sentence on tap, the part already heard strong and the rest faint.
//
// - The words, the amount and the point of hanging up are all the backend's
//   (`spoken`): the sentence is the one of that day, never written here, and the
//   point is never worked out from talk_seconds (it counts the ring and the tail).
// - A phrase cut in the middle is coloured by a gradient, not by splitting the
//   string: Thai vowels and tone marks come apart when cut.

import { useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { CircleHelp, Ear, EarOff, type LucideIcon } from 'lucide-react';
import { Chevron, IconText } from 'tsp-form';
import { fmtCurrency } from '../lib/format';

export type SpokenResult =
  | 'HEARD_ALL' | 'HEARD_AMOUNT' | 'LEFT_BEFORE_AMOUNT' | 'LEFT_BEFORE_SPEECH' | 'NOT_PLAYED' | 'UNKNOWN';

export interface SpokenPhrase { text: string; from_ms: number; to_ms: number }

export interface Spoken {
  installments: number;
  amount: number;
  result: SpokenResult;
  /** mig 2088: stayed until the words "ยอดค้างชำระ" were said, which is when the backend counts the
   *  customer as told and stops calling. Absent only before that migration. */
  heard_notice?: boolean;
  /** null = nothing was played, or not known. */
  heard_ms: number | null;
  total_ms: number | null;
  amount_end_ms: number | null;
  /** null = the sentence was not kept. */
  script: SpokenPhrase[] | null;
}

/** HEARD_NOTICE is ours, not a code of the backend: told, but hung up before the amount ended. */
type LineKey = SpokenResult | 'HEARD_NOTICE';
const lineKeyOf = (s: Spoken): LineKey =>
  s.result === 'LEFT_BEFORE_AMOUNT' && s.heard_notice ? 'HEARD_NOTICE' : s.result;

/** NOT_PLAYED has no line: the call's own outcome already says it. The ones who
 *  never heard the notice stand out: they are who the staff must tell again. */
const RESULT: Partial<Record<LineKey, { Icon: LucideIcon; tone: string; told: boolean }>> = {
  HEARD_ALL: { Icon: Ear, tone: '', told: true },
  HEARD_AMOUNT: { Icon: Ear, tone: '', told: true },
  HEARD_NOTICE: { Icon: Ear, tone: '', told: true },
  LEFT_BEFORE_AMOUNT: { Icon: EarOff, tone: 'text-warning-fg', told: true },
  LEFT_BEFORE_SPEECH: { Icon: EarOff, tone: 'text-warning-fg', told: false },
  UNKNOWN: { Icon: CircleHelp, tone: 'text-subtle', told: false },
};

const HEARD = 'text-fg';
const UNHEARD = 'text-subtler';

function Phrase({ phrase, heardMs }: { phrase: SpokenPhrase; heardMs: number | null }) {
  const { text, from_ms, to_ms } = phrase;
  if (heardMs == null) return <span className={HEARD}>{text}</span>;
  const share = heardMs >= to_ms ? 1 : heardMs <= from_ms ? 0 : (heardMs - from_ms) / (to_ms - from_ms);
  const at = `${share * 100}%`;
  // Every phrase takes the gradient, also the all and none ones: clipped text is
  // drawn thinner than plain text, so a mix of the two looks like two weights.
  const style: CSSProperties = {
    backgroundImage: `linear-gradient(to right, var(--color-fg) ${at}, var(--color-subtler) ${at})`,
    WebkitBackgroundClip: 'text',
    backgroundClip: 'text',
    color: 'transparent',
  };
  return <span style={style} data-heard={share === 1 ? 'all' : share === 0 ? 'none' : 'part'}>{text}</span>;
}

export function SpokenLine({ spoken, ended }: { spoken: Spoken | null | undefined; ended: boolean }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const lineKey = spoken && ended ? lineKeyOf(spoken) : undefined;
  const look = lineKey && RESULT[lineKey];
  if (!spoken || !look) return null;

  const { script, heard_ms, result } = spoken;
  const { Icon, tone, told } = look;
  const canOpen = !!script?.length;
  // Two pieces, so a narrow row puts the result on its own line instead of cutting it.
  const line = (
    <span className="flex flex-wrap items-baseline gap-x-1.5 text-xs text-left">
      {told && <span>{t('voiceCall.contractLog.spoken.told', { amount: fmtCurrency(spoken.amount) })}</span>}
      <IconText
        className={tone}
        startIcon={<Icon className={tone || 'text-subtle'} />}
        endIcon={canOpen ? <Chevron direction="down" open={open} className="text-subtle" /> : undefined}
      >
        {t(`voiceCall.contractLog.spoken.${lineKey}`)}
      </IconText>
    </span>
  );
  if (!canOpen) return <div className="min-w-0 flex" data-testid="call-spoken" data-result={result}>{line}</div>;

  return (
    <div className="flex flex-col gap-1 min-w-0" data-testid="call-spoken" data-result={result}>
      <button
        type="button"
        className="self-start max-w-full flex py-1 -my-1 bg-transparent border-none px-0 cursor-pointer hover:underline"
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
      >
        {line}
      </button>
      {open && (
        <div className="mt-1 rounded-md bg-bg border border-line px-3 py-2 flex flex-col gap-1.5" data-testid="call-spoken-script">
          <div className="text-sm">
            {script.map((p, i) => (
              <span key={i}>{i > 0 && ' '}<Phrase phrase={p} heardMs={heard_ms} /></span>
            ))}
          </div>
          {heard_ms != null && result !== 'HEARD_ALL' && (
            <div className="text-xs text-subtle">
              <span className={HEARD}>{t('voiceCall.contractLog.spoken.legendHeard')}</span>
              {' · '}
              <span className={UNHEARD}>{t('voiceCall.contractLog.spoken.legendUnheard')}</span>
              {' · '}
              {t('voiceCall.contractLog.spoken.approx')}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
