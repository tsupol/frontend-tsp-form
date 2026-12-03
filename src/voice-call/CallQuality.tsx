// How good the connection is during a call: bars for this side and the other, what to do
// when it is weak, and the numbers on a press. The levels come from quality.ts; the count
// of bars and the word say them, not the colour alone.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, PopOver } from 'tsp-form';
import { BARS, grade, liveStats, type Grade, type Level, type NetLevels } from './quality';

const BAR_COLOR: Record<Level, string> = {
  excellent: 'text-success-fg', good: 'text-success-fg', poor: 'text-warning-fg', lost: 'text-danger-fg', unknown: 'text-subtle',
};

function Bars({ level }: { level: Level }) {
  const on = BARS[level];
  return (
    <svg width="18" height="14" viewBox="0 0 18 14" aria-hidden focusable="false" data-level={level}
      className={`shrink-0 fill-current ${BAR_COLOR[level]} ${level === 'unknown' ? 'animate-pulse' : ''}`}>
      {[0, 1, 2, 3].map(i => (
        <rect key={i} x={i * 5} y={10 - i * 3} width="3" height={4 + i * 3} rx="1" opacity={i < on ? 1 : level === 'lost' ? 0.5 : 0.25} />
      ))}
    </svg>
  );
}

export function CallQuality({ net, showPeer }: { net: NetLevels; showPeer: boolean }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    // An open modal under the strip must not close with the same Esc.
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [open]);
  const word = (l: Level) => t(`voiceCall.net.level.${l}`);
  return (
    <PopOver isOpen={open} onClose={() => setOpen(false)} triggerClassName="flex" placement="bottom" align="start" width="19rem" maxWidth="calc(100vw - 2rem)" maxHeight="none" zIndex={1100}
      trigger={(
        <Button size="xs" variant="ghost" aria-expanded={open} data-testid="call-net" onClick={() => setOpen(o => !o)}
          aria-label={t('voiceCall.net.aria', { me: word(net.me), peer: showPeer ? word(net.peer) : '—' })}>
          <span className="flex items-center gap-3 text-fg">
            <span className="inline-flex items-center gap-1" data-side="me"><Bars level={net.me} />{t('voiceCall.net.me')}</span>
            {showPeer && <span className="inline-flex items-center gap-1" data-side="peer"><Bars level={net.peer} />{t('voiceCall.net.peer')}</span>}
          </span>
        </Button>
      )}>
      <Details net={net} showPeer={showPeer} />
    </PopOver>
  );
}

const GRADE_COLOR: Record<Grade, string> = { ok: '', warn: 'text-warning-fg', bad: 'text-danger-fg' };

/** Drawn again every 2 s, and only while it is open. */
function Details({ net, showPeer }: { net: NetLevels; showPeer: boolean }) {
  const { t } = useTranslation();
  const s = useSyncExternalStore(liveStats.subscribe, liveStats.get);
  const ms = (v: number | null | undefined) => (v == null ? '—' : t('voiceCall.net.ms', { n: v }));
  const pct = (v: number | null | undefined) => (v == null ? '—' : `${v < 10 ? v.toFixed(1) : Math.round(v)}%`);
  const side = (l: Level) => <span className="inline-flex items-center gap-1.5"><Bars level={l} />{t(`voiceCall.net.level.${l}`)}</span>;
  const value = (g: Grade | null, text: string) => <span className={`tabular-nums ${g ? GRADE_COLOR[g] : ''}`}>{text}</span>;
  return (
    <div className="p-3 text-sm" role="dialog" aria-label={t('voiceCall.net.title')} data-testid="call-net-box">
      <div className="font-semibold mb-2">{t('voiceCall.net.title')}</div>
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 [&>dt]:text-subtle [&>dd]:text-right [&>dd]:font-medium">
        <dt>{t('voiceCall.net.me')}</dt><dd>{side(net.me)}</dd>
        <dt>{t('voiceCall.net.peer')}</dt><dd>{showPeer ? side(net.peer) : '—'}</dd>
        <dt>{t('voiceCall.net.rtt')}</dt><dd>{value(grade('rtt_ms', s?.rtt_ms ?? null), ms(s?.rtt_ms))}</dd>
        <dt>{t('voiceCall.net.lossOut')}</dt><dd>{value(grade('loss_pct', s?.up_loss_pct ?? null), pct(s?.up_loss_pct))}</dd>
        <dt>{t('voiceCall.net.lossIn')}</dt><dd>{value(grade('loss_pct', s?.loss_pct ?? null), pct(s?.loss_pct))}</dd>
        <dt>{t('voiceCall.net.jitter')}</dt><dd>{value(grade('jitter_ms', s?.jitter_ms ?? null), ms(s?.jitter_ms))}</dd>
        <dt>{t('voiceCall.net.path')}</dt>
        <dd>{value(s?.protocol && s.protocol !== 'udp' ? 'warn' : null, !s?.protocol ? '—' : s.protocol === 'udp' ? 'UDP' : t('voiceCall.net.pathTcp'))}</dd>
      </dl>
      <div className="text-xs text-subtle mt-2">{t('voiceCall.net.note')}</div>
    </div>
  );
}
