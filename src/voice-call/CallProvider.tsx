// Calling between colleagues (UI_SUMMARY/175). One per tab, round every page, so
// a call can come in anywhere in /admin.
//
// ⛔ The call lives in the backend. A socket message is only a sign to look
// ({call_uid, state, rev}); how long it rings and why it ended are never timed or
// decided here.
// ⛔ Nothing that goes wrong here may reach another page: every failure is caught,
// and the worst that happens is that nobody can call.
//
// Tabs: the sound is in one tab only. TAB_ID (sessionStorage) tells the backend
// which tab this is, and survives a reload; JOINED_KEY is the call this tab holds
// the sound of, so a reload goes back in by itself while another tab only offers
// to take it over. Closing the tab does not hang up: it looks the same as a
// reload, and the backend ends the call after waiting.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiClient, ApiError } from '../lib/api';
import { wsClient } from '../lib/api/ws';
import { joinCall, tones, type CallMedia } from './media';
import { levelFromLoss, liveStats, NetMeter, type NetLevels } from './quality';
import type {
  AnswerResult, CallSignal, CallState, Current, EndReason, Incoming, Me, MediaGrant, PresenceSignal, QualitySummary, Recent, Side, StartResult,
} from './types';
import { callErrorText, DIRECTORY_KEY, mediaErrorText, RECENT_KEY, useCallMe } from './voiceCall';

const TAB_KEY = 'voiceCall.tab';
const JOINED_KEY = 'voiceCall.joined';
const ENDED_SHOWN_MS = 4000;

const newId = () => crypto.randomUUID();
const TAB_ID = (() => {
  try {
    const kept = sessionStorage.getItem(TAB_KEY);
    if (kept) return kept;
    const made = newId();
    sessionStorage.setItem(TAB_KEY, made);
    return made;
  } catch { return newId(); }
})();
const joinedHere = (uid: string) => { try { return sessionStorage.getItem(JOINED_KEY) === uid; } catch { return false; } };
const markJoined = (uid: string | null) => {
  try {
    if (uid) sessionStorage.setItem(JOINED_KEY, uid);
    else sessionStorage.removeItem(JOINED_KEY);
  } catch { /* private window */ }
};

/** elsewhere = the sound of this call is in another tab of mine. */
export type Phase = 'outgoing' | 'incoming' | 'connecting' | 'active' | 'elsewhere' | 'ended';

export interface UiCall {
  call_uid: string;
  role: 'caller' | 'callee';
  phase: Phase;
  state: CallState;
  rev: number;
  peer: { user_id: number; name: string; branch_name?: string | null };
  leg_uid: string | null;
  ring_until: string | null;
  /** When talking began. */
  connected_at: number | null;
  muted: boolean;
  reconnecting: boolean;
  /** How good the connection is, on each side. The numbers are in liveStats, not here. */
  net: NetLevels;
  peerSpeaking: boolean;
  end_reason: EndReason | null;
  ended_by: Side | null;
  /** Ready to show. */
  error: string | null;
}

type Callee = { user_id: number; calling_name: string; branch_name?: string | null };

interface VoiceCall {
  me: Me | undefined;
  /** Calling exists for this person. */
  available: boolean;
  online: ReadonlySet<number>;
  call: UiCall | null;
  /** In a call, or one is ringing. */
  inCall: boolean;
  startCall: (person: Callee) => Promise<void>;
  answer: () => Promise<void>;
  hangUp: () => Promise<void>;
  moveHere: () => Promise<void>;
  toggleMute: () => Promise<void>;
  dismiss: () => void;
  refreshMe: () => Promise<unknown>;
}

const nothing = async () => {};
const NONE: ReadonlySet<number> = new Set();
/** Outside the provider there is simply no calling: never a crash. */
const CallCtx = createContext<VoiceCall>({
  me: undefined, available: false, online: NONE, call: null, inCall: false, startCall: nothing, answer: nothing,
  hangUp: nothing, moveHere: nothing, toggleMute: nothing, dismiss: () => {}, refreshMe: nothing,
});
export const useVoiceCall = () => useContext(CallCtx);

const rpc = <T,>(fn: string, body: Record<string, unknown> = {}) => apiClient.rpc<T>(fn, body);
const codeOf = (e: unknown) => (e instanceof ApiError ? e.code : '');
const isPending = (c: UiCall) => c.call_uid.startsWith('pending:');
const isLive = (c: UiCall | null): c is UiCall => !!c && c.phase !== 'ended';
const isWaiting = (s: CallState) => s === 'DIALING' || s === 'RINGING';

const blank = (p: Pick<UiCall, 'call_uid' | 'role' | 'phase' | 'state' | 'peer'> & Partial<UiCall>): UiCall => ({
  rev: 0, leg_uid: null, ring_until: null, connected_at: null, muted: false, reconnecting: false,
  net: { me: 'unknown', peer: 'unknown' },
  peerSpeaking: false, end_reason: null, ended_by: null, error: null, ...p,
});

export function CallProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  // Read when words are needed. Not a dependency: a change of language must not
  // drop and re-open the socket channels.
  const tRef = useRef(t);
  tRef.current = t;
  const qc = useQueryClient();
  const meQ = useCallMe();
  const { refetch: refetchMe, userId } = meQ;
  const me = meQ.data;
  const channels = me?.feature_on && me.profile.enabled ? me.channels : null;
  const mineChannel = channels?.mine ?? null;
  const presenceChannel = channels?.presence ?? null;

  const [call, setCallState] = useState<UiCall | null>(null);
  const callRef = useRef<UiCall | null>(null);
  const setCall = useCallback((next: UiCall | null) => { callRef.current = next; setCallState(next); }, []);
  /** Changes the call only while it is still that one and not over. */
  const patch = useCallback((uid: string, p: Partial<UiCall>) => {
    const c = callRef.current;
    if (isLive(c) && c.call_uid === uid) setCall({ ...c, ...p });
  }, [setCall]);

  const media = useRef<CallMedia | null>(null);
  /** One for each time this tab enters the sound room. */
  const meter = useRef<NetMeter | null>(null);
  const sampler = useRef<ReturnType<typeof setInterval> | null>(null);
  const qualitySent = useRef(new Set<string>());
  /** The newest word of each call heard on the socket. */
  const heard = useRef(new Map<string, { state: CallState; rev: number }>());
  const asking = useRef(new Set<string>());
  const [online, setOnline] = useState<ReadonlySet<number>>(NONE);

  /** Lets go of this tab's sound; the quality summary goes once per leg, at the end. */
  const releaseMedia = useCallback(async (c: UiCall, sendQuality: boolean) => {
    if (sampler.current) clearInterval(sampler.current);
    sampler.current = null;
    const m = media.current;
    media.current = null;
    const net = meter.current;
    meter.current = null;
    liveStats.set(null);
    if (!m) return;
    if (sendQuality && c.leg_uid && !qualitySent.current.has(c.leg_uid)) {
      qualitySent.current.add(c.leg_uid);
      const talkMs = c.connected_at ? Date.now() - c.connected_at : null;
      const stats: QualitySummary = {
        ...m.summary(talkMs),
        ...(net?.summary(Date.now()) ?? { bad_ms_me: 0, bad_ms_peer: 0, worst_me: null, worst_peer: null }),
      };
      void rpc('fn_voice_call_quality', { p_call_uid: c.call_uid, p_leg_uid: c.leg_uid, p_stats: stats }).catch(() => {});
    }
    await m.leave().catch(() => {});
  }, []);

  /** Over on this screen: sound off, why it ended shown for a moment. */
  const finish = useCallback((uid: string, reason: EndReason | null, by: Side | null, error: string | null = null) => {
    const c = callRef.current;
    if (!isLive(c) || c.call_uid !== uid) return;
    tones.stop();
    if (joinedHere(uid)) markJoined(null);
    setCall({ ...c, phase: 'ended', state: 'ENDED', end_reason: reason, ended_by: by, error, reconnecting: false });
    setTimeout(() => {
      const x = callRef.current;
      if (x && x.call_uid === uid && x.phase === 'ended') setCall(null);
    }, ENDED_SHOWN_MS);
    void releaseMedia(c, true);
    void qc.invalidateQueries({ queryKey: RECENT_KEY });
    void qc.invalidateQueries({ queryKey: DIRECTORY_KEY });
  }, [qc, releaseMedia, setCall]);

  /** The backend says it is over: the socket carries no reason, the history does. */
  const endedByDb = useCallback(async (uid: string) => {
    tones.stop();
    const r = await rpc<Recent>('fn_voice_call_my_recent', { p_limit: 5 }).catch(() => null);
    const row = r?.calls.find(x => x.call_uid === uid);
    finish(uid, row?.end_reason ?? null, row?.ended_by ?? null);
  }, [finish]);

  /** Out of the room: ask the backend whether the call ended or moved to another tab. */
  const afterDisconnect = useCallback(async (uid: string) => {
    let cur: Current;
    try { cur = await rpc<Current>('fn_voice_call_current'); } catch { return; } // cannot ask = decide nothing
    const c = callRef.current;
    if (!isLive(c) || c.call_uid !== uid) return;
    if (cur.call?.call_uid === uid) {
      void releaseMedia(c, false);
      if (joinedHere(uid)) markJoined(null);
      patch(uid, { phase: 'elsewhere', reconnecting: false });
      return;
    }
    await endedByDb(uid);
  }, [endedByDb, patch, releaseMedia]);

  const startMedia = useCallback(async (uid: string, grant: MediaGrant) => {
    const net = new NetMeter();
    meter.current = net;
    patch(uid, { net: net.levels() });
    const showNet = (changed: boolean) => { if (changed && meter.current === net) patch(uid, { net: net.levels() }); };
    const m = await joinCall(grant, {
      onPeerJoined: () => {
        const c = callRef.current;
        if (!isLive(c) || c.call_uid !== uid) return;
        tones.stop();
        patch(uid, { phase: 'active', reconnecting: false, connected_at: c.connected_at ?? Date.now() });
      },
      // The backend waits 20 s for them; here it only says so.
      onPeerLeft: () => { patch(uid, { reconnecting: true }); showNet(net.score('peer', 'lost', Date.now())); },
      onReconnecting: () => { patch(uid, { reconnecting: true }); showNet(net.reconnecting(true, Date.now())); },
      onReconnected: () => { patch(uid, { reconnecting: false }); showNet(net.reconnecting(false, Date.now())); },
      onDisconnected: () => { void afterDisconnect(uid); },
      onSpeaking: peer => patch(uid, { peerSpeaking: peer }),
      onQuality: (side, level) => showNet(net.score(side, level, Date.now())),
    });
    const c = callRef.current;
    // Hung up while the room was opening: no microphone may stay on.
    if (!isLive(c) || c.call_uid !== uid) { await m.leave().catch(() => {}); return; }
    const old = media.current;
    media.current = m;
    if (old) void old.leave().catch(() => {});
    markJoined(uid);
    if (sampler.current) clearInterval(sampler.current);
    sampler.current = setInterval(() => {
      void m.sample().then(x => {
        if (meter.current !== net) return;
        liveStats.set({ rtt_ms: x.rtt, up_loss_pct: x.upLossPct, loss_pct: x.lossPct, jitter_ms: x.jitter, protocol: x.protocol, at: Date.now() });
        showNet(net.measured('me', levelFromLoss(x.upLossPct), Date.now()));
      }).catch(() => {});
    }, 2000);
  }, [afterDisconnect, patch]);

  /** Back into a call that is already going on. */
  const rejoin = useCallback(async (c: UiCall) => {
    try {
      const g = c.role === 'callee'
        ? await rpc<AnswerResult>('fn_voice_call_callee_rejoin', { p_call_uid: c.call_uid, p_leg_uid: c.leg_uid })
        : await rpc<StartResult>('fn_voice_call_rejoin', { p_call_uid: c.call_uid });
      if (g.leg_uid) patch(c.call_uid, { leg_uid: g.leg_uid });
      await startMedia(c.call_uid, g);
    } catch (e) {
      // The backend refused: over. The sound failed: the call goes on, and can be tried again.
      if (e instanceof ApiError) {
        finish(c.call_uid, null, null, callErrorText(e, tRef.current));
      } else {
        tones.stop();
        patch(c.call_uid, { phase: 'elsewhere', error: mediaErrorText(e, tRef.current) });
      }
    }
  }, [finish, patch, startMedia]);

  // ── A call coming in ──────────────────────────────────────────────────────
  const ringHere = useCallback(async (uid: string) => {
    if (asking.current.has(uid)) return;
    asking.current.add(uid);
    try {
      const r = await rpc<Incoming>('fn_voice_call_incoming', { p_call_uid: uid, p_tab_id: TAB_ID });
      if (r.action === 'STOP' || !r.leg_uid || !r.caller) return; // over, or answered in another tab
      if (isLive(callRef.current)) return;
      const c = blank({
        call_uid: uid, role: 'callee', phase: 'incoming', state: r.state, rev: r.rev, leg_uid: r.leg_uid, ring_until: r.deadline_at,
        peer: { user_id: r.caller.user_id, name: r.caller.calling_name, branch_name: r.caller.branch_name },
      });
      if (r.action === 'IN_CALL') { // this very tab answered, then reloaded
        const back: UiCall = { ...c, phase: 'connecting', connected_at: r.connected_at ? Date.parse(r.connected_at) : null };
        setCall(back);
        await rejoin(back);
        return;
      }
      // Ended or answered elsewhere while that answer was on its way.
      const later = heard.current.get(uid);
      if (later && later.rev > r.rev && !isWaiting(later.state)) return;
      setCall(c);
      tones.ringIncoming();
      notifyHidden(uid, tRef.current('voiceCall.incoming.title'), r.caller.calling_name);
    } catch (e) {
      // NOT_FOUND = a call I am making from another tab.
      if (codeOf(e) !== 'SALE.NOT_FOUND.VOICE_CALL') console.warn('[voice-call] incoming', e);
    } finally {
      asking.current.delete(uid);
    }
  }, [rejoin, setCall]);

  const onSignal = useCallback((data: unknown) => {
    const s = data as CallSignal | null;
    if (!s?.call_uid || !s.state) return;
    const last = heard.current.get(s.call_uid);
    if (last && s.rev <= last.rev) return; // old, or said twice
    heard.current.set(s.call_uid, { state: s.state, rev: s.rev });
    const c = callRef.current;
    if (c && c.call_uid === s.call_uid) {
      if (s.rev <= c.rev || c.phase === 'ended') return;
      if (s.state === 'ENDED') { void endedByDb(s.call_uid); return; }
      if (c.phase === 'incoming' && !isWaiting(s.state)) {
        tones.stop(); // answered in another tab of mine
        setCall(null);
        return;
      }
      patch(s.call_uid, {
        state: s.state, rev: s.rev,
        ...(s.state === 'CONNECTING' && c.phase === 'outgoing' ? { phase: 'connecting' as Phase } : {}),
      });
      return;
    }
    if (isWaiting(s.state) && !isLive(c)) void ringHere(s.call_uid);
  }, [endedByDb, patch, ringHere, setCall]);

  const onPresence = useCallback((data: unknown) => {
    const p = data as PresenceSignal | null;
    if (p?.event === 'snapshot') setOnline(new Set(p.online));
    else if (p?.event === 'presence') {
      setOnline(prev => {
        const n = new Set(prev);
        if (p.online) n.add(p.user_id);
        else n.delete(p.user_id);
        return n;
      });
    }
  }, []);

  /** On opening, and whenever the socket comes back: what it said meanwhile is lost. */
  const resync = useCallback(async () => {
    let live: Current['call'];
    try { live = (await rpc<Current>('fn_voice_call_current')).call; } catch { return; } // cannot ask = touch nothing
    const c = callRef.current;
    if (c && isPending(c)) return; // being made right now
    if (!live) {
      if (isLive(c)) await endedByDb(c.call_uid);
      return;
    }
    if (isLive(c) && c.call_uid === live.call_uid) {
      if (c.phase === 'incoming' && live.my_answered_leg_uid) {
        tones.stop();
        setCall(null);
      } else if (live.rev > c.rev) {
        patch(c.call_uid, { state: live.state, rev: live.rev });
      }
      return;
    }
    if (isLive(c)) finish(c.call_uid, null, null);
    const callee = live.my_side === 'COLLEAGUE';
    if (callee && !live.my_answered_leg_uid) { await ringHere(live.call_uid); return; } // still ringing
    let name = live.display_name;
    if (!callee) { // the call does not name who is being called; the history does
      const uid = live.call_uid;
      const r = await rpc<Recent>('fn_voice_call_my_recent', { p_limit: 5 }).catch(() => null);
      name = r?.calls.find(x => x.call_uid === uid)?.other_name ?? tRef.current('voiceCall.peer.colleague');
      if (isLive(callRef.current)) return; // a call started meanwhile
    }
    const mine = joinedHere(live.call_uid);
    const back = blank({
      call_uid: live.call_uid, role: callee ? 'callee' : 'caller', state: live.state, rev: live.rev,
      phase: !mine ? 'elsewhere' : isWaiting(live.state) ? 'outgoing' : 'connecting',
      leg_uid: callee ? live.my_answered_leg_uid : null, ring_until: live.deadline_at,
      connected_at: live.connected_at ? Date.parse(live.connected_at) : null,
      peer: { user_id: (callee ? live.staff_user_id : live.callee_user_id) ?? 0, name },
    });
    setCall(back);
    if (!mine) return; // the sound is in another tab: never taken without being asked to
    if (!callee && isWaiting(live.state)) tones.ringBack();
    await rejoin(back);
  }, [endedByDb, finish, patch, rejoin, ringHere, setCall]);

  useEffect(() => {
    if (!mineChannel || !presenceChannel) return;
    const offs = [
      wsClient.subscribe(mineChannel, onSignal),
      wsClient.subscribe(presenceChannel, onPresence),
      wsClient.onHello(() => { void resync(); }),
    ];
    void resync();
    return () => {
      offs.forEach(off => off());
      setOnline(NONE);
    };
  }, [mineChannel, presenceChannel, onSignal, onPresence, resync]);

  // Another person signed in (or nobody): their call is not this one's.
  useEffect(() => () => {
    const c = callRef.current;
    if (!c) return;
    tones.stop();
    void releaseMedia(c, false);
    setCall(null);
  }, [userId, releaseMedia, setCall]);

  // ── What the person does ──────────────────────────────────────────────────
  const startCall = useCallback(async (person: Callee) => {
    const before = callRef.current;
    if (isLive(before)) return;
    const requestId = newId();
    const pending = `pending:${requestId}`;
    setCall(blank({
      call_uid: pending, role: 'caller', phase: 'outgoing', state: 'DIALING',
      peer: { user_id: person.user_id, name: person.calling_name, branch_name: person.branch_name },
    }));
    let r: StartResult;
    try {
      r = await rpc<StartResult>('fn_voice_call_start_internal', { p_callee_user_id: person.user_id, p_request_id: requestId });
    } catch (e) {
      finish(pending, null, null, callErrorText(e, tRef.current));
      return;
    }
    const c = callRef.current;
    if (!isLive(c) || c.call_uid !== pending) { // hung up while waiting: end it, and never open the microphone
      await rpc('fn_voice_call_end', { p_call_uid: r.call_uid }).catch(() => {});
      return;
    }
    const later = heard.current.get(r.call_uid);
    const now = later && later.rev > r.rev ? later : r;
    setCall({ ...c, call_uid: r.call_uid, state: now.state, rev: now.rev, leg_uid: r.leg_uid, ring_until: r.deadline_at });
    if (now.state === 'ENDED') { await endedByDb(r.call_uid); return; }
    tones.ringBack();
    try {
      await startMedia(r.call_uid, r);
    } catch (e) { // no way to the sound: hang up now rather than let it ring for nothing
      console.warn('[voice-call] media', e);
      await rpc('fn_voice_call_end', { p_call_uid: r.call_uid }).catch(() => {});
      finish(r.call_uid, 'CANCELLED', 'STAFF', mediaErrorText(e, tRef.current));
    }
  }, [endedByDb, finish, setCall, startMedia]);

  const answer = useCallback(async () => {
    const c = callRef.current;
    if (!c || c.phase !== 'incoming' || !c.leg_uid) return;
    const body = { p_call_uid: c.call_uid, p_leg_uid: c.leg_uid };
    tones.stop();
    patch(c.call_uid, { phase: 'connecting' });
    let g: AnswerResult;
    try {
      g = await rpc<AnswerResult>('fn_voice_call_callee_answer', body);
    } catch (e) {
      if (codeOf(e) === 'SALE.CONFLICT.VOICE_CALL_ANSWERED_ELSEWHERE') setCall(null);
      else finish(c.call_uid, null, null, callErrorText(e, tRef.current));
      return;
    }
    try {
      await startMedia(c.call_uid, g);
    } catch (e) { // answered without sound: hang up, so the caller is not left waiting
      console.warn('[voice-call] media', e);
      await rpc('fn_voice_call_callee_end', body).catch(() => {});
      finish(c.call_uid, 'CANCELLED', 'COLLEAGUE', mediaErrorText(e, tRef.current));
    }
  }, [finish, patch, setCall, startMedia]);

  /** Declines a ringing call, cancels one being made, hangs up one going on. */
  const hangUp = useCallback(async () => {
    const c = callRef.current;
    if (!isLive(c)) return;
    tones.stop();
    if (isPending(c)) { finish(c.call_uid, 'CANCELLED', 'STAFF'); return; } // startCall sees it and ends it
    type End = { end_reason: EndReason | null; ended_by: Side | null };
    const r = await (c.role === 'caller'
      ? rpc<End>('fn_voice_call_end', { p_call_uid: c.call_uid })
      : rpc<End>('fn_voice_call_callee_end', { p_call_uid: c.call_uid, p_leg_uid: c.leg_uid })
    ).catch(() => null);
    const declined = c.phase === 'incoming';
    finish(c.call_uid, r?.end_reason ?? (declined ? 'DECLINED' : null), r?.ended_by ?? (declined ? 'COLLEAGUE' : null));
  }, [finish]);

  /** The sound of a call held in another tab comes to this one. */
  const moveHere = useCallback(async () => {
    const c = callRef.current;
    if (!c || c.phase !== 'elsewhere') return;
    patch(c.call_uid, { phase: 'connecting', error: null });
    await rejoin(c);
  }, [patch, rejoin]);

  const toggleMute = useCallback(async () => {
    const c = callRef.current;
    const m = media.current;
    if (!c || !m) return;
    try { await m.setMuted(!c.muted); } catch { return; } // it stayed as it was, and the button says so
    patch(c.call_uid, { muted: !c.muted });
  }, [patch]);

  const dismiss = useCallback(() => {
    if (callRef.current?.phase === 'ended') setCall(null);
  }, [setCall]);

  const value = useMemo<VoiceCall>(() => ({
    me, available: !!me?.feature_on, online, call, inCall: isLive(call),
    startCall, answer, hangUp, moveHere, toggleMute, dismiss, refreshMe: refetchMe,
  }), [me, online, call, startCall, answer, hangUp, moveHere, toggleMute, dismiss, refetchMe]);

  return <CallCtx.Provider value={value}>{children}</CallCtx.Provider>;
}

/** The tab is behind another and the person allowed it: the browser says so too. */
function notifyHidden(uid: string, title: string, name: string) {
  try {
    if (!document.hidden || !('Notification' in window) || Notification.permission !== 'granted') return;
    const n = new Notification(title, { body: name, tag: uid, requireInteraction: true });
    n.onclick = () => { window.focus(); n.close(); };
  } catch { /* some phones refuse it here */ }
}
