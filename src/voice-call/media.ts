// The sound side of a call: the LiveKit room, the ringing, the chosen devices.
//
// ⛔ livekit-client is only ever loaded by the `import()` below, when a call or a
// test starts (612 KB). Nothing that loads with the app may import it.
import { levelOf, type Level, type Side } from './quality';
import type { MediaGrant, QualitySummary } from './types';

const DEVICE_KEY = 'voiceCall.devices';
export interface DevicePrefs { micId?: string; speakerId?: string }
export function loadDevicePrefs(): DevicePrefs {
  try { return JSON.parse(localStorage.getItem(DEVICE_KEY) || '{}') as DevicePrefs; } catch { return {}; }
}
export function saveDevicePrefs(p: DevicePrefs) {
  try { localStorage.setItem(DEVICE_KEY, JSON.stringify(p)); } catch { /* private window: not remembered */ }
}

type Sinkable = HTMLMediaElement & { setSinkId?: (id: string) => Promise<void> };
/** Safari has no choice of speaker. */
export const canPickSpeaker = typeof HTMLMediaElement !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype;
export async function playThrough(el: HTMLMediaElement, speakerId?: string) {
  if (speakerId) await (el as Sinkable).setSinkId?.(speakerId).catch(() => {});
  await el.play().catch(() => {});
}

/** The microphone could not be opened: the screen says which, not "cannot reach the voice server". */
export class MicError extends Error {
  readonly reason: 'blocked' | 'missing' | 'failed';
  readonly cause: unknown;
  constructor(cause: unknown) {
    super(`microphone: ${String((cause as Error | null)?.message ?? cause)}`);
    this.name = 'MicError';
    this.cause = cause;
    const n = (cause as Error | null)?.name;
    this.reason = n === 'NotAllowedError' || n === 'SecurityError' ? 'blocked'
      : n === 'NotFoundError' || n === 'OverconstrainedError' ? 'missing' : 'failed';
  }
}
/** The call ended (or left this tab) on the way in. Nothing went wrong, and the room and microphone are closed. */
export class JoinAborted extends Error {
  constructor() {
    super('the call ended while joining');
    this.name = 'JoinAborted';
  }
}
/** The sound code did not load (no network, or a version no longer on the server). */
export class LoadError extends Error {
  constructor(e: unknown) {
    super(String((e as Error | null)?.message ?? e));
    this.name = 'LoadError';
  }
}
const loadLivekit = () => import('livekit-client').catch((e: unknown) => { throw new LoadError(e); });

const MIC = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

export interface RoomHandlers {
  onPeerJoined: () => void;
  onPeerLeft: () => void;
  onReconnecting: () => void;
  onReconnected: () => void;
  /** Out of the room: moved = another tab of mine took over; else the call ended, or the network stayed away too long. */
  onDisconnected: (moved: boolean) => void;
  onSpeaking: (peer: boolean) => void;
  /** This side's microphone, also when it is pulled out and nothing can take its place. */
  onMuted: (muted: boolean) => void;
  /** The server's score of one side's connection. */
  onQuality: (side: Side, level: Level) => void;
}

export interface CallMedia {
  setMuted(muted: boolean): Promise<void>;
  sample(): Promise<Sample>;
  summary(talkMs: number | null): Omit<QualitySummary, 'bad_ms_me' | 'bad_ms_peer' | 'worst_me' | 'worst_peer'>;
  leave(): Promise<void>;
}

/** Loss is over the last 6 s (3 samples) unless it says total. */
export interface Sample {
  rtt: number | null;
  /** What this side sent that never reached the server: this side's network for sure. */
  upLossPct: number | null;
  lossPct: number | null;
  lossTotalPct: number | null;
  jitter: number | null;
  protocol: string | null;
  packets: number | null;
}

/** The way in use to the server. Taken from the transport: on a bad network the
 *  pair in use may not read "succeeded". */
function pathOf(report: RTCStatsReport | undefined): { rtt: number | null; protocol: string | null } {
  let pairId: string | null = null;
  let rtt: number | null = null;
  let protocol: string | null = null;
  report?.forEach(v => {
    const r = v as Record<string, unknown>;
    if (r.type === 'transport' && r.selectedCandidatePairId) pairId = String(r.selectedCandidatePairId);
  });
  report?.forEach(v => {
    const r = v as Record<string, unknown>;
    if (r.type !== 'candidate-pair' || !(pairId ? r.id === pairId : r.nominated && r.state === 'succeeded')) return;
    if (r.currentRoundTripTime != null) rtt = Math.round(Number(r.currentRoundTripTime) * 1000);
    const remote = report.get(String(r.remoteCandidateId)) as Record<string, unknown> | undefined;
    protocol = (remote?.protocol as string | undefined) ?? protocol;
  });
  return { rtt, protocol };
}

/** Lost out of all sent, over the last 3 samples of two running counters. */
function lossWindow() {
  const win: { got: number; lost: number }[] = [];
  let prevGot = 0;
  let prevLost = 0;
  return (got: number, lost: number): number | null => {
    win.push({ got: Math.max(0, got - prevGot), lost: Math.max(0, lost - prevLost) });
    if (win.length > 3) win.shift();
    prevGot = got;
    prevLost = lost;
    const g = win.reduce((n, x) => n + x.got, 0);
    const l = win.reduce((n, x) => n + x.lost, 0);
    return g + l > 0 ? (100 * l) / (g + l) : null; // nothing came at all: not known, not 0
  };
}

/** Into the room with the microphone on, and the other side's sound playing.
 *
 * ⛔ The microphone belongs to this function: opened here, closed here on every way
 * out. Left to the library (setMicrophoneEnabled), it stays open when the call ends
 * while the browser is still asking for permission (found by the backend team).
 * Aborting `signal` closes the room and the microphone at any point, before or after
 * this returns; whatever was being waited for then ends in JoinAborted. */
export async function joinCall(grant: MediaGrant, handlers: RoomHandlers, signal: AbortSignal): Promise<CallMedia> {
  const lk = await loadLivekit();
  if (signal.aborted) throw new JoinAborted();
  const prefs = loadDevicePrefs();
  const room = new lk.Room({
    adaptiveStream: false,
    dynacast: false,
    // ⛔ One connection for both directions (the default) fails now and then when this side
    // enters a room the other is already sending in: their sound and this microphone are
    // negotiated at once ("Transceiver not found based on m-line index", seen 2026-12-04).
    singlePeerConnection: false,
    audioOutput: prefs.speakerId && canPickSpeaker ? { deviceId: prefs.speakerId } : undefined,
    publishDefaults: { audioPreset: lk.AudioPresets.speech, dtx: true, red: true },
  });
  const audioEls = new Set<HTMLMediaElement>();
  const samples: Sample[] = [];
  const inLoss = lossWindow();
  const upLoss = lossWindow();
  let reconnects = 0;
  let left = false;
  let connected = false;
  /** Put out of the room before being in. */
  let broke = false;
  /** This side is in, sound and all. Until then nobody is talking, whoever else is in the room. */
  let inside = false;
  let mic: Awaited<ReturnType<typeof lk.createLocalAudioTrack>> | null = null;

  const leave = async () => {
    left = true;
    mic?.stop();
    audioEls.forEach(el => el.remove());
    audioEls.clear();
    await room.disconnect().catch(() => {});
  };
  signal.addEventListener('abort', () => { void leave(); }, { once: true });

  room
    // A new connection of theirs: its own score (the event below comes only when it changes), not the old one's.
    .on(lk.RoomEvent.ParticipantConnected, p => {
      if (!inside) return;
      handlers.onQuality('peer', levelOf(p.connectionQuality));
      handlers.onPeerJoined();
    })
    .on(lk.RoomEvent.ParticipantDisconnected, () => { if (inside) handlers.onPeerLeft(); })
    .on(lk.RoomEvent.Reconnecting, () => { reconnects++; handlers.onReconnecting(); })
    .on(lk.RoomEvent.Reconnected, () => handlers.onReconnected())
    .on(lk.RoomEvent.Disconnected, reason => {
      if (left || !connected) return; // a room never reached fails below
      const moved = reason === lk.DisconnectReason.DUPLICATE_IDENTITY;
      broke = !inside && !moved;
      void leave(); // nobody hears this microphone any more
      if (!broke) handlers.onDisconnected(moved);
    })
    .on(lk.RoomEvent.TrackMuted, (_, p) => { if (p === room.localParticipant) handlers.onMuted(true); })
    .on(lk.RoomEvent.TrackUnmuted, (_, p) => { if (p === room.localParticipant) handlers.onMuted(false); })
    .on(lk.RoomEvent.TrackSubscribed, track => {
      if (left || track.kind !== lk.Track.Kind.Audio) return;
      const el = track.attach();
      el.style.display = 'none';
      document.body.appendChild(el);
      audioEls.add(el);
    })
    .on(lk.RoomEvent.TrackUnsubscribed, track => track.detach().forEach(el => { el.remove(); audioEls.delete(el); }))
    .on(lk.RoomEvent.ActiveSpeakersChanged, speakers => handlers.onSpeaking(speakers.some(s => s !== room.localParticipant)))
    .on(lk.RoomEvent.ConnectionQualityChanged, (q, p) => handlers.onQuality(p === room.localParticipant ? 'me' : 'peer', levelOf(q)));

  try {
    await room.connect(grant.url, grant.token);
    connected = true;
    if (left) throw new JoinAborted();
    // The browser may ask for permission here, for as long as the person takes.
    try { mic = await lk.createLocalAudioTrack({ ...MIC, deviceId: prefs.micId }); } catch (e) { throw new MicError(e); }
    if (left) throw new JoinAborted();
    await room.localParticipant.publishTrack(mic);
    if (left) throw new JoinAborted();
  } catch (e) {
    // Not in after all: never stay in the room, or leave the microphone open, behind a failed call.
    const failure = broke ? new Error('the voice room closed while joining') : left ? new JoinAborted() : e;
    void leave();
    throw signal.aborted ? new JoinAborted() : failure;
  }
  inside = true;
  // The caller is usually in already.
  const first = [...room.remoteParticipants.values()][0];
  if (first) {
    handlers.onQuality('peer', levelOf(first.connectionQuality));
    handlers.onPeerJoined();
  }

  return {
    async setMuted(muted) { await (muted ? mic?.mute() : mic?.unmute()); },
    async sample() {
      const isAudio = (p: { track?: { kind: string } }) => p.track?.kind === lk.Track.Kind.Audio;
      const out = await room.localParticipant.getTrackPublications().find(isAudio)?.track?.getRTCStatsReport?.();
      const s: Sample = { ...pathOf(out), upLossPct: null, lossPct: null, lossTotalPct: null, jitter: null, packets: null };
      let sent: number | null = null;
      let upLost: number | null = null;
      out?.forEach(v => {
        const r = v as Record<string, unknown>;
        if (r.type === 'outbound-rtp' && r.kind === 'audio') sent = Number(r.packetsSent ?? 0);
        if (r.type === 'remote-inbound-rtp' && r.kind === 'audio') upLost = Math.max(0, Number(r.packetsLost ?? 0));
      });
      if (sent != null && upLost != null) s.upLossPct = upLoss(Math.max(0, sent - upLost), upLost);
      const peer = [...room.remoteParticipants.values()][0];
      const inb = await peer?.getTrackPublications().find(isAudio)?.track?.getRTCStatsReport?.();
      inb?.forEach(v => {
        const r = v as Record<string, unknown>;
        if (r.type !== 'inbound-rtp' || r.kind !== 'audio') return;
        const got = Number(r.packetsReceived ?? 0);
        const lost = Math.max(0, Number(r.packetsLost ?? 0));
        s.lossPct = inLoss(got, lost);
        s.lossTotalPct = got + lost > 0 ? (100 * lost) / (got + lost) : null;
        s.packets = got;
        s.jitter = r.jitter != null ? Math.round(Number(r.jitter) * 1000) : null;
      });
      // The score of someone already in the room when this side came in is set with no
      // event for it, so it is read here too (else the one who answers never sees it).
      const known = levelOf(peer?.connectionQuality);
      if (known !== 'unknown') handlers.onQuality('peer', known);
      if (s.rtt != null || s.lossPct != null || s.upLossPct != null) samples.push(s);
      return s;
    },
    summary(talkMs) {
      const all = (f: (x: Sample) => number | null) => samples.map(f).filter((x): x is number => x != null);
      const max = (xs: number[]) => (xs.length ? Math.max(...xs) : null);
      const rtts = all(x => x.rtt);
      const round2 = (n: number | null | undefined) => (n == null ? null : Number(n.toFixed(2)));
      return {
        protocol: samples.map(x => x.protocol).find(Boolean) ?? null,
        rtt_avg_ms: rtts.length ? Math.round(rtts.reduce((a, b) => a + b, 0) / rtts.length) : null,
        rtt_max_ms: max(rtts),
        loss_pct_max: round2(max(all(x => x.lossPct))),
        loss_pct_total: round2(samples.at(-1)?.lossTotalPct),
        up_loss_pct_max: round2(max(all(x => x.upLossPct))),
        jitter_max_ms: max(all(x => x.jitter)),
        reconnects,
        packets_received: max(all(x => x.packets)),
        talk_ms: talkMs,
        browser: navigator.userAgent.slice(0, 160),
      };
    },
    leave,
  };
}

export interface NetResult { ok: boolean; protocol: string | null; rtt_ms: number | null; error?: string }

/** Alone in a test room for 3 s: UDP or TCP, and how far the server is. A microphone
 *  that cannot be opened is thrown: it says nothing about the network. */
export async function networkCheck(grant: MediaGrant, signal: AbortSignal): Promise<NetResult> {
  const lk = await loadLivekit();
  if (signal.aborted) throw new JoinAborted();
  const room = new lk.Room();
  let mic: Awaited<ReturnType<typeof lk.createLocalAudioTrack>> | null = null;
  signal.addEventListener('abort', () => { mic?.stop(); void room.disconnect().catch(() => {}); }, { once: true });
  try {
    await room.connect(grant.url, grant.token);
    try { mic = await lk.createLocalAudioTrack(MIC); } catch (e) { throw new MicError(e); }
    if (signal.aborted) throw new JoinAborted();
    await room.localParticipant.publishTrack(mic);
    await new Promise(r => setTimeout(r, 3000));
    const pub = room.localParticipant.getTrackPublications().find(p => p.track?.kind === lk.Track.Kind.Audio);
    const { rtt, protocol } = pathOf(await pub?.track?.getRTCStatsReport?.());
    return { ok: true, protocol, rtt_ms: rtt };
  } catch (e) {
    if (e instanceof MicError || e instanceof JoinAborted) throw e;
    return { ok: false, protocol: null, rtt_ms: null, error: String((e as Error).message || e).slice(0, 200) };
  } finally {
    mic?.stop();
    await room.disconnect().catch(() => {});
  }
}

// ── Ringing ─────────────────────────────────────────────────────────────────
// Made with WebAudio, so there is no file to load. A browser stays silent until
// the person has clicked once in the tab; nothing here may throw because of it.

let ctx: AudioContext | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

/** Goes up each time a ringing stops. */
let ringing = 0;
let waking = false;

function beep(freqs: number[], seconds: number, volume: number) {
  try {
    const c = (ctx ??= new AudioContext());
    if (c.state === 'running') { play(c, freqs, seconds, volume); return; }
    // Not allowed to sound yet. Only one waits for the first click, and only if it
    // still rings by then: beeps started meanwhile would all play at once.
    if (waking) return;
    waking = true;
    const mine = ringing;
    void c.resume().then(() => { if (ringing === mine) play(c, freqs, seconds, volume); }).catch(() => {}).finally(() => { waking = false; });
  } catch { /* no sound on this device */ }
}

function play(ctx: AudioContext, freqs: number[], seconds: number, volume: number) {
  try {
    const gain = ctx.createGain();
    gain.gain.value = volume;
    gain.connect(ctx.destination);
    for (const f of freqs) {
      const osc = ctx.createOscillator();
      osc.frequency.value = f;
      osc.connect(gain);
      osc.start();
      osc.stop(ctx.currentTime + seconds);
    }
  } catch { /* no sound on this device */ }
}

function repeat(play: () => void, everyMs: number) {
  tones.stop();
  play();
  timer = setInterval(play, everyMs);
}

export const tones = {
  /** Someone is calling: two tones every 3 s. */
  ringIncoming() { repeat(() => beep([440, 480], 1.2, 0.12), 3000); },
  /** Waiting for an answer: 400 Hz, 1 s in 5, as a Thai telephone sounds. */
  ringBack() { repeat(() => beep([400], 1, 0.06), 5000); },
  stop() {
    ringing++;
    if (timer) clearInterval(timer);
    timer = null;
  },
  /** One 1-second beep. Through a chosen speaker only where the browser can pick one;
   *  iOS Safari kept an <audio> on a WebAudio stream sounding after the beep ended
   *  (Ohm's iPhone, 2026-12-05), so there it plays straight out, like the ringing. */
  testSpeaker(speakerId?: string) {
    try {
      const c = (ctx ??= new AudioContext());
      void c.resume().catch(() => {});
      const gain = c.createGain();
      gain.gain.value = 0.2;
      const osc = c.createOscillator();
      osc.frequency.value = 660;
      osc.connect(gain);
      if (!speakerId || !canPickSpeaker) {
        gain.connect(c.destination);
        osc.start();
        osc.stop(c.currentTime + 1);
        return;
      }
      const dest = c.createMediaStreamDestination();
      gain.connect(dest);
      osc.start();
      osc.stop(c.currentTime + 1);
      const el = new Audio();
      el.srcObject = dest.stream;
      void playThrough(el, speakerId);
      setTimeout(() => {
        el.pause();
        el.srcObject = null;
        dest.stream.getTracks().forEach((tr) => tr.stop());
        gain.disconnect();
      }, 1300);
    } catch { /* no sound on this device */ }
  },
};
