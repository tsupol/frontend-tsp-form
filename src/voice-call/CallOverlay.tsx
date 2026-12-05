// What a call puts on the screen, on every page: the box of a call coming in, and
// the strip of the call being made or talked in.
import { Component, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeftRight, Mic, MicOff, Phone, PhoneIncoming, PhoneOff, Volume2, X } from 'lucide-react';
import { Badge, Button, IconText, Modal } from 'tsp-form';
import { useVoiceCall, type UiCall } from './CallProvider';
import { CallQuality } from './CallQuality';
import { clock, endText, forAccountText, qualityHint } from './voiceCall';

/** The time now, while something on the screen counts it. */
function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

/** Calling may fail; the page under it may not. */
class Quiet extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: unknown) { console.error('[voice-call]', e); }
  render() { return this.state.failed ? null : this.props.children; }
}

function IncomingBox() {
  const { call, answer, hangUp } = useVoiceCall();
  const { t } = useTranslation();
  const open = call?.phase === 'incoming';
  // Kept while the box closes: the call is gone (or answered) by then.
  const last = useRef<UiCall | null>(null);
  if (open) last.current = call;
  const shown = last.current;
  const now = useNow(open);
  // Two presses of one button must not become two answers.
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setBusy(false); }, [open]);
  const press = (act: () => Promise<void>) => { setBusy(true); void act(); };
  const left = shown?.ring_until ? Math.ceil(Math.max(0, Date.parse(shown.ring_until) - now) / 1000) : null;
  return (
    // No onClose: a click outside or Esc must neither lose nor decline a call.
    <Modal open={open} width="100%" maxWidth="22rem" ariaLabel={t('voiceCall.incoming.title')}>
      <div className="modal-content flex flex-col items-center gap-1 text-center min-w-0" data-testid="call-incoming">
        <div className="w-16 h-16 mt-2 mb-2 rounded-full bg-success-soft text-success-fg flex items-center justify-center">
          <PhoneIncoming size={28} className="animate-pulse" />
        </div>
        <div className="text-sm text-subtle">{t('voiceCall.incoming.title')}</div>
        <div className="text-xl font-semibold max-w-full break-words">{shown?.peer.name}</div>
        {shown?.peer.branch_name && <div className="text-sm text-subtle">{shown.peer.branch_name}</div>}
        {shown?.for_account && (
          <Badge size="sm" color="info" className="mt-1 max-w-full" truncate data-testid="call-for-account">{forAccountText(t, shown.for_account)}</Badge>
        )}
        {left != null && <div className="text-xs text-subtle tabular-nums mt-1">{t('voiceCall.incoming.left', { s: left })}</div>}
      </div>
      <div className="modal-footer">
        <Button className="flex-1" color="danger" startIcon={<PhoneOff />} disabled={busy} onClick={() => press(hangUp)}>
          {t('voiceCall.action.decline')}
        </Button>
        <Button className="flex-1" color="success" startIcon={<Phone />} disabled={busy} onClick={() => press(answer)}>
          {t('voiceCall.action.answer')}
        </Button>
      </div>
    </Modal>
  );
}

/** Thai words sit high in this font; tsp-form's IconText and Badge move them down this much. */
const SHIFT = { transform: 'translateY(var(--text-shift-y, 0px))' } as const;

function statusText(c: UiCall, t: ReturnType<typeof useTranslation>['t']): string {
  if (c.error) return c.error;
  if (c.phase === 'ended') return endText(t, c.role, c.end_reason, c.ended_by);
  if (c.phase === 'elsewhere') return t('voiceCall.status.elsewhere');
  if (c.reconnecting) return t('voiceCall.status.reconnecting');
  if (c.phase === 'active') return t('voiceCall.status.talking');
  if (c.phase === 'connecting') return t('voiceCall.status.connecting');
  return t(c.state === 'RINGING' ? 'voiceCall.status.ringing' : 'voiceCall.status.calling');
}

function Strip() {
  const { call, hangUp, moveHere, toggleMute, dismiss } = useVoiceCall();
  const { t } = useTranslation();
  const talking = call?.phase === 'active' && call.connected_at != null;
  const now = useNow(talking);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setBusy(false); }, [call?.call_uid, call?.phase]);
  if (!call || call.phase === 'incoming') return null;

  const ended = call.phase === 'ended';
  // This tab is in the sound room; the other side shows once they are in it too.
  const inRoom = call.phase === 'outgoing' || call.phase === 'connecting' || call.phase === 'active';
  const showPeer = call.phase === 'active';
  const hint = inRoom ? qualityHint(call.net, showPeer, call.peer.name, t) : null;
  const look = call.error
    ? 'bg-danger-soft border-danger-border text-danger-fg'
    : ended || call.phase === 'elsewhere'
      ? 'bg-surface border-line'
      : call.reconnecting
        ? 'bg-warning-soft border-warning-border text-warning-fg'
        : 'bg-success-soft border-success-border text-success-fg';
  // The status in another colour than the name, so the two don't read as one name.
  // An error or a reconnect keeps the strip's colour: there the words are the warning.
  const statusTone = call.error || call.reconnecting ? '' : ended || call.phase === 'elsewhere' ? 'text-subtle' : 'text-fg';
  const press = (act: () => Promise<void>) => { setBusy(true); void act().finally(() => setBusy(false)); };
  return (
    // Above an open modal on a wide screen: a call can be muted or hung up there too.
    <div
      data-testid="call-strip"
      data-phase={call.phase}
      className={`relative md:z-[1090] flex items-center gap-2 px-4 py-1.5 border-b text-sm ${look}`}
    >
      <div className="min-w-0 flex-1 flex flex-wrap items-center gap-x-2">
        <IconText className="font-semibold min-w-0" truncate startIcon={ended ? <PhoneOff /> : <Phone />}>{call.peer.name}</IconText>
        {/* IconText moves its words down by --text-shift-y: the words beside it move the same, or they sit higher. */}
        {call.for_account && <span className="text-xs min-w-0 break-words" style={SHIFT} data-testid="call-for-account">{forAccountText(t, call.for_account)}</span>}
        <span role="status" className={`min-w-0 break-words ${statusTone}`} style={SHIFT} data-testid="call-status">{statusText(call, t)}</span>
        {talking && <span className={`tabular-nums ${statusTone}`} style={SHIFT}>{clock((now - call.connected_at!) / 1000)}</span>}
        {call.phase === 'active' && call.peerSpeaking && <Volume2 size={14} aria-hidden />}
        {inRoom && <CallQuality net={call.net} showPeer={showPeer} />}
        {hint && <span className={`basis-full text-xs ${hint.lost ? 'text-danger-fg' : 'text-warning-fg'}`} data-testid="call-net-hint">{hint.text}</span>}
      </div>
      <div className="flex items-center gap-2 shrink-0">
        {call.phase === 'active' && (
          <Button size="sm" variant={call.muted ? 'solid' : 'outline'} color="default" startIcon={call.muted ? <MicOff /> : <Mic />}
            aria-pressed={call.muted} aria-label={t(call.muted ? 'voiceCall.action.unmute' : 'voiceCall.action.mute')} onClick={() => { void toggleMute(); }}>
            <span className="max-sm:hidden">{t(call.muted ? 'voiceCall.action.unmute' : 'voiceCall.action.mute')}</span>
          </Button>
        )}
        {call.phase === 'elsewhere' && (
          <Button size="sm" variant="outline" startIcon={<ArrowLeftRight />} disabled={busy} onClick={() => press(moveHere)}>
            {t('voiceCall.action.moveHere')}
          </Button>
        )}
        {ended ? (
          <Button size="sm" variant="ghost" startIcon={<X />} aria-label={t('voiceCall.action.close')} onClick={dismiss} />
        ) : (
          <Button size="sm" color="danger" startIcon={<PhoneOff />} disabled={busy} onClick={() => press(hangUp)}>
            {t(call.phase === 'active' || call.phase === 'elsewhere' ? 'voiceCall.action.hangUp' : 'voiceCall.action.cancel')}
          </Button>
        )}
      </div>
    </div>
  );
}

export const CallIncoming = () => <Quiet><IncomingBox /></Quiet>;
export const CallStrip = () => <Quiet><Strip /></Quiet>;
