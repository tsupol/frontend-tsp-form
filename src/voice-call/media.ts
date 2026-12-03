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

export interface RoomHandlers {
  onPeerJoined: () => void;
  onPeerLeft: () => void;
  onReconnecting: () => void;
  onReconnected: () => void;
  /** The server closed the room (the call ended, or moved to another tab), or the network stayed away too long. */
  onDisconnected: () => void;
  onSpeaking: (peer: boolean) => void;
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

/** Into the room with the microphone on, and the other side's sound playing. */
export async function joinCall(grant: MediaGrant, handlers: RoomHandlers): Promise<CallMedia> {
  const lk = await import('livekit-client');
  const prefs = loadDevicePrefs();
  const room = new lk.Room({
    adaptiveStream: false,
    dynacast: false,
    audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, deviceId: prefs.micId },
    audioOutput: prefs.speakerId && canPickSpeaker ? { deviceId: prefs.speakerId } : undefined,
    publishDefaults: { audioPreset: lk.AudioPresets.speech, dtx: true, red: true },
  });
  const audioEls = new Set<HTMLMediaElement>();
  const samples: Sample[] = [];
  const inLoss = lossWindow();
  const upLoss = lossWindow();
  let reconnects = 0;
  let left = false;

  const leave = async () => {
    left = true;
    audioEls.forEach(el => el.remove());
    audioEls.clear();
    await room.disconnect();
  };

  room
    .on(lk.RoomEvent.ParticipantConnected, () => handlers.onPeerJoined())
    .on(lk.RoomEvent.ParticipantDisconnected, () => handlers.onPeerLeft())
    .on(lk.RoomEvent.Reconnecting, () => { reconnects++; handlers.onReconnecting(); })
    .on(lk.RoomEvent.Reconnected, () => handlers.onReconnected())
    .on(lk.RoomEvent.Disconnected, () => { if (!left) handlers.onDisconnected(); })
    .on(lk.RoomEvent.TrackSubscribed, track => {
      if (track.kind !== lk.Track.Kind.Audio) return;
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
    await room.localParticipant.setMicrophoneEnabled(true);
  } catch (e) {
    // No microphone, or refused: never stay in the room behind a failed call.
    await leave().catch(() => {});
    throw e;
  }
  // The caller is usually in already.
  if (room.remoteParticipants.size > 0) handlers.onPeerJoined();

  return {
    async setMuted(muted) { await room.localParticipant.setMicrophoneEnabled(!muted); },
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

/** Alone in a test room for 3 s: UDP or TCP, and how far the server is. */
export async function networkCheck(grant: MediaGrant): Promise<NetResult> {
  const lk = await import('livekit-client');
  const room = new lk.Room();
  try {
    await room.connect(grant.url, grant.token);
    await room.localParticipant.setMicrophoneEnabled(true);
    await new Promise(r => setTimeout(r, 3000));
    const pub = room.localParticipant.getTrackPublications().find(p => p.track?.kind === lk.Track.Kind.Audio);
    const { rtt, protocol } = pathOf(await pub?.track?.getRTCStatsReport?.());
    return { ok: true, protocol, rtt_ms: rtt };
  } catch (e) {
    return { ok: false, protocol: null, rtt_ms: null, error: String((e as Error).message || e).slice(0, 200) };
  } finally {
    await room.disconnect().catch(() => {});
  }
}

// ── Ringing ─────────────────────────────────────────────────────────────────
// Made with WebAudio, so there is no file to load. A browser stays silent until
// the person has clicked once in the tab; nothing here may throw because of it.

let ctx: AudioContext | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

function beep(freqs: number[], seconds: number, volume: number) {
  try {
    ctx ??= new AudioContext();
    void ctx.resume().catch(() => {});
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
    if (timer) clearInterval(timer);
    timer = null;
  },
  testSpeaker(speakerId?: string) {
    try {
      ctx ??= new AudioContext();
      void ctx.resume().catch(() => {});
      const dest = ctx.createMediaStreamDestination();
      const osc = ctx.createOscillator();
      osc.frequency.value = 660;
      osc.connect(dest);
      osc.start();
      osc.stop(ctx.currentTime + 1);
      const el = new Audio();
      el.srcObject = dest.stream;
      void playThrough(el, speakerId);
    } catch { /* no sound on this device */ }
  },
};
