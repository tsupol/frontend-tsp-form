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
//
// ⛔ Everything waited for here may come late, never, or after the call it was for
// is over: after each wait, look again whether that call is still the one going on.
// The microphone never waits for an answer from the backend to be turned off.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiClient, ApiError } from '../lib/api';
import { wsClient } from '../lib/api/ws';
import { joinCall, JoinAborted, LoadError, MicError, tones, type CallMedia } from './media';
import { levelFromLoss, liveStats, NetMeter, PEER_GONE_AFTER_MS, type NetLevels } from './quality';
import type {
  AnswerResult, CallJson, CallOptions, CallSignal, CallState, Current, EndReason, Handoff, Incoming, Me, MediaGrant, PresenceSignal, QualitySummary, Recent, Side, StandIn, StartResult,
} from './types';
import { callErrorText, DIRECTORY_KEY, mediaErrorText, OPTIONS_KEY, personName, RECENT_KEY, useCallMe } from './voiceCall';
import { onPhone, rememberCallerOnPhone } from './phone';

const TAB_KEY = 'voiceCall.tab';
const JOINED_KEY = 'voiceCall.joined';
const ENDED_SHOWN_MS = 4000;
/** Why it ended is waited for this long; after that it says only that it ended, and the reason is filled in when it comes. */
const END_REASON_WAIT_MS = 2500;
/** A request not answered by now counts as lost. */
const REQUEST_MS = 8000;
/** Getting into the voice room is tried again until this long has passed; the backend gives both sides 20 s. */
const JOIN_MS = 12_000;
/** A call still ringing here this long after its time is asked about. */
const RING_GRACE_MS = 3000;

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

/** elsewhere = the sound of this call is in another tab of mine.
 *  phone = this person's leg is on a phone through a QR: the computer never joins the sound (phone.ts). */
export type Phase = 'outgoing' | 'incoming' | 'connecting' | 'active' | 'elsewhere' | 'phone' | 'ended';

export interface UiCall {
  call_uid: string;
  role: 'caller' | 'callee';
  /** CUSTOMER = a call to a customer's NNF app from a contract (work order 2026-12-05). */
  kind: 'INTERNAL' | 'CUSTOMER';
  contract_id: number | null;
  phase: Phase;
  state: CallState;
  rev: number;
  peer: { user_id: number; name: string; branch_name?: string | null };
  /** A call to one of this person's linked accounts, not to the one signed in. */
  for_account: StandIn | null;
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
/** A lessee of a contract, from fn_voice_call_options. `sub` is the line under the name. */
export type CustomerCallee = { contract_id: number; customer_id: number; name: string; sub?: string | null };

interface VoiceCall {
  me: Me | undefined;
  /** Calling exists for this person. */
  available: boolean;
  online: ReadonlySet<number>;
  call: UiCall | null;
  /** In a call, or one is ringing. */
  inCall: boolean;
  startCall: (person: Callee) => Promise<void>;
  startCustomerCall: (person: CustomerCallee) => Promise<void>;
  answer: () => Promise<void>;
  hangUp: () => Promise<void>;
  moveHere: () => Promise<void>;
  toggleMute: () => Promise<void>;
  dismiss: () => void;
  refreshMe: () => Promise<unknown>;
  /** A phone took the call through a QR (handoff CLAIMED): the screen shows it as on the phone. */
  phoneClaimed: (h: Handoff, shown: Pick<UiCall, 'peer' | 'kind' | 'contract_id'>) => void;
}

const nothing = async () => {};
const NONE: ReadonlySet<number> = new Set();
/** Outside the provider there is simply no calling: never a crash. */
const CallCtx = createContext<VoiceCall>({
  me: undefined, available: false, online: NONE, call: null, inCall: false, startCall: nothing, startCustomerCall: nothing, answer: nothing,
  hangUp: nothing, moveHere: nothing, toggleMute: nothing, dismiss: () => {}, refreshMe: nothing, phoneClaimed: () => {},
});
export const useVoiceCall = () => useContext(CallCtx);

const rpc = <T,>(fn: string, body: Record<string, unknown> = {}) => apiClient.rpc<T>(fn, body);
const wait = (ms: number) => new Promise<null>(res => { setTimeout(() => res(null), ms); });
/** For the requests that give the same result when sent again: a network failure is tried again, a refusal is final. */
async function ask<T>(fn: string, body: Record<string, unknown> = {}, tries = 3): Promise<T> {
  for (let n = 1; ; n++) {
    try {
      return await Promise.race([
        rpc<T>(fn, body),
        wait(REQUEST_MS).then(() => { throw new Error(`${fn}: no answer`); }),
      ]);
    } catch (e) {
      if (e instanceof ApiError || n >= tries) throw e;
      await wait(1000 * n);
    }
  }
}
type End = { end_reason: EndReason | null; ended_by: Side | null };
/** Tells the backend this side hung up. Never waited for before the sound is off. */
const tellEnd = (c: Pick<UiCall, 'role' | 'call_uid' | 'leg_uid'>): Promise<End | null> => (c.role === 'caller'
  ? ask<End>('fn_voice_call_end', { p_call_uid: c.call_uid }, 4)
  : ask<End>('fn_voice_call_callee_end', { p_call_uid: c.call_uid, p_leg_uid: c.leg_uid }, 4)
).catch(() => null);
const codeOf = (e: unknown) => (e instanceof ApiError ? e.code : '');
const isPending = (c: UiCall) => c.call_uid.startsWith('pending:');
const isLive = (c: UiCall | null): c is UiCall => !!c && c.phase !== 'ended';
const isWaiting = (s: CallState) => s === 'DIALING' || s === 'RINGING';

const blank = (p: Pick<UiCall, 'call_uid' | 'role' | 'phase' | 'state' | 'peer'> & Partial<UiCall>): UiCall => ({
  kind: 'INTERNAL', contract_id: null, rev: 0, for_account: null, leg_uid: null, ring_until: null, connected_at: null, muted: false, reconnecting: false,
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
  // A customer call reports on this person's own channel too, whether or not
  // they take colleagues' calls: `own` is for colleague calling, mineChannel for both.
  const channels = me?.feature_on ? me.channels : null;
  const mineChannel = channels?.mine ?? null;
  const presenceChannel = me?.profile.enabled ? channels?.presence ?? null : null;
  const ownOn = !!me?.profile.enabled && !!mineChannel && !!presenceChannel;
  // Linked accounts' calls ring here whether or not this account takes calls
  // (work order 2026-12-05 §2); a fresh list comes with each sign-in's `me`.
  const standKey = (me?.stand_ins ?? []).map(s => s.channel).join('|');
  const meRef = useRef(me);
  meRef.current = me;
  /** Which linked account a call to `calleeId` is for; null = the one signed in. */
  const standInFor = useCallback((calleeId: number | null | undefined): StandIn | null => {
    const m = meRef.current;
    if (!m || calleeId == null || calleeId === m.user_id) return null;
    return m.stand_ins?.find(s => s.user_id === calleeId) ?? null;
  }, []);

  const [call, setCallState] = useState<UiCall | null>(null);
  const callRef = useRef<UiCall | null>(null);
  const setCall = useCallback((next: UiCall | null) => { callRef.current = next; setCallState(next); }, []);
  /** Changes the call only while it is still that one and not over. */
  const patch = useCallback((uid: string, p: Partial<UiCall>) => {
    const c = callRef.current;
    if (isLive(c) && c.call_uid === uid) setCall({ ...c, ...p });
  }, [setCall]);

  const media = useRef<CallMedia | null>(null);
  /** The sound room this tab is in, or on its way into. Aborted = out, with the microphone off. */
  const room = useRef<AbortController | null>(null);
  /** The call known to be over, while why is being asked. */
  const ending = useRef<string | null>(null);
  /** Calls that ended on this screen: an answer that was on its way must not bring one back. */
  const over = useRef(new Set<string>());
  const notice = useRef<Notification | null>(null);
  /** One for each time this tab enters the sound room. */
  const meter = useRef<NetMeter | null>(null);
  const sampler = useRef<ReturnType<typeof setInterval> | null>(null);
  const qualitySent = useRef(new Set<string>());
  /** The newest word of each call heard on the socket. */
  const heard = useRef(new Map<string, { state: CallState; rev: number }>());
  const asking = useRef(new Set<string>());
  const [online, setOnline] = useState<ReadonlySet<number>>(NONE);

  /** Still the call on the screen, and not known to be over. */
  const isOn = useCallback((uid: string) => {
    const c = callRef.current;
    return isLive(c) && c.call_uid === uid && ending.current !== uid;
  }, []);

  /** Stops the ringing, and takes back the browser's notice of it. */
  const hush = useCallback(() => {
    tones.stop();
    try { notice.current?.close(); } catch { /* already gone */ }
    notice.current = null;
  }, []);

  /** Lets go of this tab's sound; the quality summary goes once per leg, at the end. */
  const releaseMedia = useCallback((c: UiCall, sendQuality: boolean) => {
    room.current?.abort();
    room.current = null;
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
  }, []);

  /** The history, and who is on a call. */
  const refresh = useCallback(() => {
    void qc.invalidateQueries({ queryKey: RECENT_KEY });
    void qc.invalidateQueries({ queryKey: DIRECTORY_KEY });
    void qc.invalidateQueries({ queryKey: OPTIONS_KEY }); // who on a contract can be called now
  }, [qc]);

  /** The screen says over before the backend knows: what it says of the call is read again once it does. */
  const sayEnd = useCallback((c: Pick<UiCall, 'role' | 'call_uid' | 'leg_uid'>) => tellEnd(c).finally(refresh), [refresh]);

  /** Over on this screen: sound off, why it ended shown for a moment; an error stays until it is closed. */
  const finish = useCallback((uid: string, reason: EndReason | null, by: Side | null, error: string | null = null) => {
    const c = callRef.current;
    if (!c || c.call_uid !== uid) return;
    if (c.phase === 'ended') { // why it ended came late
      if (reason && !c.end_reason) setCall({ ...c, end_reason: reason, ended_by: by });
      return;
    }
    over.current.add(uid);
    hush();
    releaseMedia(c, true);
    if (joinedHere(uid)) markJoined(null);
    setCall({ ...c, phase: 'ended', state: 'ENDED', end_reason: reason, ended_by: by, error, reconnecting: false });
    if (!error) {
      setTimeout(() => {
        const x = callRef.current;
        if (x && x.call_uid === uid && x.phase === 'ended') setCall(null);
      }, ENDED_SHOWN_MS);
    }
    refresh();
  }, [hush, refresh, releaseMedia, setCall]);

  /** Over, whoever said so: the sound goes off now, and why is shown when it is known. */
  const endWith = useCallback(async (c: UiCall, why: Promise<End | null>, otherwise: End = { end_reason: null, ended_by: null }) => {
    const uid = c.call_uid;
    ending.current = uid;
    hush();
    releaseMedia(c, true);
    patch(uid, { reconnecting: false });
    const known = await Promise.race([why, wait(END_REASON_WAIT_MS)]);
    finish(uid, known?.end_reason ?? otherwise.end_reason, known?.ended_by ?? otherwise.ended_by);
    if (!known) void why.then(late => { if (late) finish(uid, late.end_reason, late.ended_by); });
  }, [finish, hush, patch, releaseMedia]);

  /** This person's leg is on a phone (QR): nothing of the call stays in this tab but the strip. */
  const toPhone = useCallback((uid: string, connectedAt?: string | null) => {
    const c = callRef.current;
    if (!isLive(c) || c.call_uid !== uid) return;
    hush();
    releaseMedia(c, false);
    if (joinedHere(uid)) markJoined(null);
    const at = c.connected_at ?? (connectedAt ? Date.parse(connectedAt) : null);
    if (c.phase !== 'phone' || at !== c.connected_at) setCall({ ...c, phase: 'phone', error: null, reconnecting: false, connected_at: at });
  }, [hush, releaseMedia, setCall]);

  /** The backend says it is over: the socket carries no reason, the history does. */
  const endedByDb = useCallback(async (uid: string) => {
    const c = callRef.current;
    if (!c || !isOn(uid)) return;
    // The history holds colleague calls only; a customer call's own record says why it ended.
    await endWith(c, c.kind === 'CUSTOMER'
      ? ask<CallJson>('fn_voice_call_timeline', { p_call_uid: uid }, 2).catch(() => null)
      : ask<Recent>('fn_voice_call_my_recent', { p_limit: 5 }, 2)
        .then(r => r.calls.find(x => x.call_uid === uid) ?? null).catch(() => null));
  }, [endWith, isOn]);

  const rejoinRef = useRef<(c: UiCall) => Promise<void>>(nothing);
  /** Out of the room: ask the backend whether the call ended; if it goes on, it is in another tab, or this one goes back in. */
  const afterDisconnect = useCallback(async (uid: string, moved: boolean) => {
    const mine = room.current;
    patch(uid, { reconnecting: true });
    let cur: Current | null = null;
    while (!cur) { // cannot ask = decide nothing, and ask again
      try {
        cur = await ask<Current>('fn_voice_call_current', {}, 1);
      } catch (e) {
        if (e instanceof ApiError && (e.httpStatus ?? 500) < 500) { finish(uid, null, null, callErrorText(e, tRef.current)); return; }
        await wait(2000);
      }
      if (!isOn(uid) || room.current !== mine) return;
    }
    const c = callRef.current;
    if (!c) return;
    if (cur.call?.call_uid === uid) {
      releaseMedia(c, false);
      if (!moved) { await rejoinRef.current(c); return; }
      if (joinedHere(uid)) markJoined(null);
      patch(uid, { phase: 'elsewhere', reconnecting: false });
      return;
    }
    await endedByDb(uid);
  }, [endedByDb, finish, isOn, patch, releaseMedia]);

  const startMedia = useCallback(async (uid: string, grant: MediaGrant) => {
    if (!isOn(uid)) return; // hung up while the way in was being asked for: the microphone is never opened
    room.current?.abort();
    const ctl = new AbortController();
    room.current = ctl;
    /** This way into the room still counts: not let go, and no newer one. */
    const mine = () => room.current === ctl && isOn(uid);
    const net = new NetMeter();
    meter.current = net;
    patch(uid, { net: net.levels(), muted: false, reconnecting: false });
    const showNet = (changed: boolean) => { if (changed && mine()) patch(uid, { net: net.levels() }); };
    // Two reasons to wait, kept apart: ending one must not hide the other.
    let meDown = false;
    let peerDown = false;
    let peerTimer: ReturnType<typeof setTimeout> | undefined;
    const showDown = () => { if (mine()) patch(uid, { reconnecting: meDown || peerDown }); };
    const enter = () => joinCall(grant, {
      onPeerJoined: () => {
        clearTimeout(peerTimer);
        const c = callRef.current;
        if (!mine() || !c) return;
        hush();
        peerDown = false;
        patch(uid, { phase: 'active', reconnecting: meDown, connected_at: c.connected_at ?? Date.now() });
        showNet(net.peerGone(false, Date.now()));
      },
      // Hung up, gone or reloading: it looks the same here. Only when neither an end nor
      // their return has come by then is it said; the backend waits 20 s for them.
      onPeerLeft: () => {
        clearTimeout(peerTimer);
        peerTimer = setTimeout(() => {
          if (!mine()) return;
          peerDown = true;
          showDown();
          showNet(net.peerGone(true, Date.now()));
        }, PEER_GONE_AFTER_MS);
      },
      onReconnecting: () => { meDown = true; showDown(); showNet(net.reconnecting(true, Date.now())); },
      onReconnected: () => { meDown = false; showDown(); showNet(net.reconnecting(false, Date.now())); },
      onDisconnected: moved => { if (mine()) void afterDisconnect(uid, moved); },
      onSpeaking: peer => { if (mine()) patch(uid, { peerSpeaking: peer }); },
      onMuted: muted => { if (mine()) patch(uid, { muted }); },
      onQuality: (side, level) => showNet(net.score(side, level, Date.now())),
    }, ctl.signal);
    const began = Date.now();
    let m: CallMedia | null = null;
    while (!m) {
      try {
        m = await enter();
      } catch (e) {
        if (e instanceof JoinAborted || !mine()) return; // the call is over, or is elsewhere: nothing went wrong in it
        if (e instanceof MicError || e instanceof LoadError || Date.now() - began > JOIN_MS) throw e;
        console.warn('[voice-call] joining again', e);
        // The room also closes when the call ends, and that word may still be on its way.
        const cur = await ask<Current>('fn_voice_call_current', {}, 1).catch(() => null);
        if (!mine()) return;
        if (cur && cur.call?.call_uid !== uid) { await endedByDb(uid); return; }
        await wait(500);
        if (!mine()) return;
      }
    }
    if (!mine()) { ctl.abort(); return; }
    media.current = m;
    markJoined(uid);
    if (sampler.current) clearInterval(sampler.current);
    sampler.current = setInterval(() => {
      void m.sample().then(x => {
        if (!mine()) return;
        liveStats.set({ rtt_ms: x.rtt, up_loss_pct: x.upLossPct, loss_pct: x.lossPct, jitter_ms: x.jitter, protocol: x.protocol, at: Date.now() });
        showNet(net.measured('me', levelFromLoss(x.upLossPct), Date.now()));
      }).catch(() => {});
    }, 2000);
  }, [afterDisconnect, endedByDb, hush, isOn, patch]);

  /** Back into a call that is already going on. */
  const rejoin = useCallback(async (c: UiCall) => {
    try {
      const g = c.role === 'callee'
        ? await ask<AnswerResult>('fn_voice_call_callee_rejoin', { p_call_uid: c.call_uid, p_leg_uid: c.leg_uid })
        : await ask<StartResult>('fn_voice_call_rejoin', { p_call_uid: c.call_uid });
      if (g.leg_uid) patch(c.call_uid, { leg_uid: g.leg_uid });
      await startMedia(c.call_uid, g);
    } catch (e) {
      // This leg is on a phone (QR): the call goes on there, and is shown as such.
      if (codeOf(e) === 'SALE.CONFLICT.VOICE_CALL_ON_PHONE') {
        if (c.role === 'caller') rememberCallerOnPhone(c.call_uid); // a reload then knows it without asking again
        toPhone(c.call_uid);
        return;
      }
      // The backend refused: over. The sound failed: the call goes on, and can be tried again.
      if (e instanceof ApiError) {
        finish(c.call_uid, null, null, callErrorText(e, tRef.current));
      } else if (isOn(c.call_uid)) {
        hush();
        patch(c.call_uid, { phase: 'elsewhere', error: mediaErrorText(e, tRef.current) });
      }
    }
  }, [finish, hush, isOn, patch, startMedia, toPhone]);
  rejoinRef.current = rejoin;

  // ── A call coming in ──────────────────────────────────────────────────────
  const ringHere = useCallback(async (uid: string) => {
    if (asking.current.has(uid) || over.current.has(uid)) return;
    asking.current.add(uid);
    try {
      const r = await ask<Incoming>('fn_voice_call_incoming', { p_call_uid: uid, p_tab_id: TAB_ID });
      if (r.action === 'STOP' || !r.leg_uid || !r.caller) return; // over, or answered in another tab
      if (isLive(callRef.current) || over.current.has(uid)) return;
      const c = blank({
        call_uid: uid, role: 'callee', phase: 'incoming', state: r.state, rev: r.rev, leg_uid: r.leg_uid, ring_until: r.deadline_at,
        peer: { user_id: r.caller.user_id, name: r.caller.calling_name, branch_name: r.caller.branch_name },
        for_account: standInFor(r.callee_user_id),
      });
      if (r.action === 'IN_CALL') { // this very tab answered, then reloaded
        const connected_at = r.connected_at ? Date.parse(r.connected_at) : null;
        if (onPhone(r, 'callee', r.leg_uid)) { setCall({ ...c, phase: 'phone', connected_at }); return; } // answered on a phone: never joined here
        const back: UiCall = { ...c, phase: 'connecting', connected_at };
        setCall(back);
        await rejoin(back);
        return;
      }
      // Ended or answered elsewhere while that answer was on its way.
      const later = heard.current.get(uid);
      if (later && later.rev > r.rev && !isWaiting(later.state)) return;
      setCall(c);
      tones.ringIncoming();
      notice.current = notifyHidden(uid, tRef.current('voiceCall.incoming.title'), r.caller.calling_name);
    } catch (e) {
      // NOT_FOUND = a call I am making from another tab.
      if (codeOf(e) !== 'SALE.NOT_FOUND.VOICE_CALL') console.warn('[voice-call] incoming', e);
    } finally {
      asking.current.delete(uid);
    }
  }, [rejoin, setCall, standInFor]);

  /** A call ringing here was answered, not here: on a phone through this tab's QR it stays as on the phone, else it goes. */
  const answeredAway = useCallback(async (c: UiCall) => {
    const cur = await ask<Current>('fn_voice_call_current', {}, 1).catch(() => null);
    const x = callRef.current;
    if (!x || x.call_uid !== c.call_uid || x.phase !== 'incoming') return;
    if (cur?.call?.call_uid === c.call_uid && onPhone(cur.call, 'callee', x.leg_uid)) toPhone(c.call_uid, cur.call.connected_at);
    else setCall(null);
  }, [setCall, toPhone]);

  const onSignal = useCallback((data: unknown) => {
    const s = data as CallSignal | null;
    if (!s?.call_uid || !s.state) return;
    const last = heard.current.get(s.call_uid);
    if (last && s.rev <= last.rev) return; // old, or said twice
    heard.current.set(s.call_uid, { state: s.state, rev: s.rev });
    if (s.state === 'ENDED') refresh();
    const c = callRef.current;
    if (c && c.call_uid === s.call_uid) {
      if (s.rev <= c.rev || c.phase === 'ended') return;
      if (s.state === 'ENDED') { void endedByDb(s.call_uid); return; }
      if (c.phase === 'incoming' && !isWaiting(s.state)) {
        hush(); // answered in another tab of mine, or on a phone through this tab's QR
        void answeredAway(c);
        return;
      }
      if (s.state === 'CONNECTING') hush(); // they answered: no more ringing to wait for
      patch(s.call_uid, {
        state: s.state, rev: s.rev,
        ...(s.state === 'CONNECTING' && c.phase === 'outgoing' ? { phase: 'connecting' as Phase } : {}),
        // On a phone no one joins the room here: the talk starts when the backend says so.
        ...(s.state === 'IN_CALL' && c.phase === 'phone' && c.connected_at == null ? { connected_at: Date.now() } : {}),
      });
      return;
    }
    if (isWaiting(s.state) && !isLive(c)) void ringHere(s.call_uid);
  }, [answeredAway, endedByDb, hush, patch, refresh, ringHere]);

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
    const before = callRef.current?.call_uid;
    let live: Current['call'];
    try { live = (await ask<Current>('fn_voice_call_current')).call; } catch { return; } // cannot ask = touch nothing
    const c = callRef.current;
    if (c && isPending(c)) return; // being made right now
    if (live && (over.current.has(live.call_uid) || ending.current === live.call_uid || heard.current.get(live.call_uid)?.state === 'ENDED')) return; // ended while the answer was on its way
    if (isLive(c) && c.call_uid !== before && c.call_uid !== live?.call_uid) return; // began while the answer was on its way
    if (!live) {
      if (isLive(c)) await endedByDb(c.call_uid);
      return;
    }
    if (isLive(c) && c.call_uid === live.call_uid) {
      const phone = onPhone(live, c.role, c.role === 'callee' ? c.leg_uid : null);
      if (c.phase === 'incoming' && live.my_answered_leg_uid) {
        if (phone) toPhone(c.call_uid, live.connected_at); // answered on a phone through this tab's QR
        else {
          hush();
          setCall(null);
        }
        return;
      }
      if (phone && c.phase !== 'phone') toPhone(c.call_uid, live.connected_at);
      if (live.rev > c.rev) patch(c.call_uid, { state: live.state, rev: live.rev });
      const x = callRef.current;
      if (x?.phase === 'phone' && x.connected_at == null && live.connected_at) patch(x.call_uid, { connected_at: Date.parse(live.connected_at) });
      return;
    }
    if (isLive(c)) finish(c.call_uid, null, null);
    const callee = live.my_side === 'COLLEAGUE';
    if (callee && !live.my_answered_leg_uid) { await ringHere(live.call_uid); return; } // still ringing
    const customer = live.kind === 'CUSTOMER';
    let name = live.display_name;
    let sub: string | null = null;
    if (customer) { // the customer is named by the contract's options, not the call
      const uid = live.call_uid;
      const o = live.contract_id != null
        ? await ask<CallOptions>('fn_voice_call_options', { p_contract_id: live.contract_id }, 1).catch(() => null) : null;
      const p = o?.people.find(x => x.customer_id === live.customer_id);
      name = p ? personName(p) : tRef.current('voiceCall.customer.peerFallback');
      sub = o?.contract_code_display ?? null;
      if (isLive(callRef.current) || heard.current.get(uid)?.state === 'ENDED') return;
    } else if (!callee) { // the call does not name who is being called; the history does
      const uid = live.call_uid;
      const r = await ask<Recent>('fn_voice_call_my_recent', { p_limit: 5 }, 1).catch(() => null);
      name = r?.calls.find(x => x.call_uid === uid)?.other_name ?? tRef.current('voiceCall.peer.colleague');
      if (isLive(callRef.current) || heard.current.get(uid)?.state === 'ENDED') return; // a call started meanwhile, or this one ended
    }
    // On a phone through a QR: shown as such, and the sound is never joined here (no rejoin).
    const phone = onPhone(live, callee ? 'callee' : 'caller', callee ? live.my_answered_leg_uid : null);
    const mine = !phone && joinedHere(live.call_uid);
    const back = blank({
      call_uid: live.call_uid, role: callee ? 'callee' : 'caller', state: live.state, rev: live.rev,
      phase: phone ? 'phone' : !mine ? 'elsewhere' : isWaiting(live.state) ? 'outgoing' : 'connecting',
      leg_uid: callee ? live.my_answered_leg_uid : null, ring_until: live.deadline_at,
      connected_at: live.connected_at ? Date.parse(live.connected_at) : null,
      kind: customer ? 'CUSTOMER' : 'INTERNAL', contract_id: live.contract_id ?? null,
      peer: { user_id: customer ? 0 : (callee ? live.staff_user_id : live.callee_user_id) ?? 0, name, branch_name: sub },
      for_account: callee ? standInFor(live.callee_user_id) : null,
    });
    setCall(back);
    if (!mine) return; // the sound is in another tab: never taken without being asked to
    if (!callee && isWaiting(live.state)) tones.ringBack();
    await rejoin(back);
  }, [endedByDb, finish, hush, patch, rejoin, ringHere, setCall, standInFor, toPhone]);

  // Still ringing after its time: the word that it ended was lost. Asked, not decided.
  const ringUid = call?.phase === 'incoming' ? call.call_uid : null;
  const ringUntil = call?.ring_until ?? null;
  useEffect(() => {
    if (!ringUid || !ringUntil) return;
    let again: ReturnType<typeof setInterval> | undefined;
    const first = setTimeout(() => {
      void resync();
      again = setInterval(() => { void resync(); }, 5000);
    }, Math.max(0, Date.parse(ringUntil) - Date.now()) + RING_GRACE_MS);
    return () => { clearTimeout(first); clearInterval(again); };
  }, [ringUid, ringUntil, resync]);

  useEffect(() => {
    const own = ownOn && !!mineChannel && !!presenceChannel;
    const stand = standKey ? standKey.split('|') : [];
    if (!own && stand.length === 0) return;
    const offs = [
      // Without its own calling on, an account never says it is online in its company.
      ...(own ? [wsClient.subscribe(mineChannel, onSignal), wsClient.subscribe(presenceChannel, onPresence)] : []),
      // Subscribing a linked account's channel is what makes that account online (nnf-ws).
      ...stand.map(ch => wsClient.subscribe(ch, onSignal)),
      wsClient.onHello(() => { void resync(); }),
    ];
    void resync();
    return () => {
      offs.forEach(off => off());
      setOnline(NONE);
    };
  }, [ownOn, mineChannel, presenceChannel, standKey, onSignal, onPresence, resync]);

  // Someone who takes no colleague calls may still call customers: a customer
  // call left going (a reload) is looked for once, and while one is on, their
  // own channel is listened to for it.
  const quiet = !!mineChannel && !ownOn && !standKey;
  const customerLive = isLive(call) && call.kind === 'CUSTOMER';
  useEffect(() => {
    if (quiet) void resync();
  }, [quiet, resync]);
  useEffect(() => {
    // Linked accounts' channels don't carry this account's own calls: ownOn alone decides.
    if (ownOn || !customerLive || !mineChannel) return;
    const offs = [wsClient.subscribe(mineChannel, onSignal), wsClient.onHello(() => { void resync(); })];
    return () => offs.forEach(off => off());
  }, [ownOn, customerLive, mineChannel, onSignal, resync]);

  // Another person signed in (or nobody): their call is not this one's.
  useEffect(() => () => {
    const c = callRef.current;
    if (!c) return;
    hush();
    releaseMedia(c, false);
    setCall(null);
  }, [userId, hush, releaseMedia, setCall]);

  // ── What the person does ──────────────────────────────────────────────────
  /** Makes a call: a colleague (start_internal) or a customer (start). */
  const dial = useCallback(async (
    shown: Pick<UiCall, 'peer' | 'kind' | 'contract_id'>,
    fn: string,
    body: (requestId: string) => Record<string, unknown>,
  ) => {
    const before = callRef.current;
    if (isLive(before)) return;
    const requestId = newId();
    const pending = `pending:${requestId}`;
    setCall(blank({ call_uid: pending, role: 'caller', phase: 'outgoing', state: 'DIALING', ...shown }));
    let r: StartResult;
    try {
      // The same request id is the same call, so it may be sent again.
      r = await ask<StartResult>(fn, body(requestId));
    } catch (e) {
      if (codeOf(e) === 'SALE.CONFLICT.VOICE_CALL_STAFF_BUSY') { // a call of mine is still on: show that one
        setCall(null);
        void resync();
        return;
      }
      finish(pending, null, null, callErrorText(e, tRef.current));
      if (shown.kind === 'CUSTOMER') refresh(); // who can be called has changed
      return;
    }
    const c = callRef.current;
    if (!isLive(c) || c.call_uid !== pending) { // hung up while waiting: end it, and never open the microphone
      over.current.add(r.call_uid);
      void sayEnd({ role: 'caller', call_uid: r.call_uid, leg_uid: r.leg_uid ?? null });
      return;
    }
    const later = heard.current.get(r.call_uid);
    const now = later && later.rev > r.rev ? later : r;
    setCall({ ...c, call_uid: r.call_uid, state: now.state, rev: now.rev, leg_uid: r.leg_uid ?? null, ring_until: r.deadline_at });
    if (now.state === 'ENDED') { await endedByDb(r.call_uid); return; }
    tones.ringBack();
    try {
      await startMedia(r.call_uid, r);
    } catch (e) { // no way to the sound: hang up now rather than let it ring for nothing
      console.warn('[voice-call] media', e);
      void sayEnd({ role: 'caller', call_uid: r.call_uid, leg_uid: r.leg_uid ?? null });
      finish(r.call_uid, 'CANCELLED', 'STAFF', mediaErrorText(e, tRef.current));
    }
  }, [endedByDb, finish, refresh, resync, sayEnd, setCall, startMedia]);

  const startCall = useCallback((person: Callee) => dial(
    { kind: 'INTERNAL', contract_id: null, peer: { user_id: person.user_id, name: person.calling_name, branch_name: person.branch_name } },
    'fn_voice_call_start_internal',
    requestId => ({ p_callee_user_id: person.user_id, p_request_id: requestId }),
  ), [dial]);

  // One request id per press (work order §1): pressing again is a new call.
  const startCustomerCall = useCallback((person: CustomerCallee) => dial(
    { kind: 'CUSTOMER', contract_id: person.contract_id, peer: { user_id: 0, name: person.name, branch_name: person.sub ?? null } },
    'fn_voice_call_start',
    requestId => ({ p_contract_id: person.contract_id, p_customer_id: person.customer_id, p_request_id: requestId }),
  ), [dial]);

  const answer = useCallback(async () => {
    const c = callRef.current;
    if (!c || c.phase !== 'incoming' || !c.leg_uid) return;
    hush();
    patch(c.call_uid, { phase: 'connecting' });
    let g: AnswerResult;
    try {
      g = await ask<AnswerResult>('fn_voice_call_callee_answer', { p_call_uid: c.call_uid, p_leg_uid: c.leg_uid });
    } catch (e) {
      if (!isOn(c.call_uid)) return;
      if (codeOf(e) === 'SALE.CONFLICT.VOICE_CALL_ANSWERED_ELSEWHERE') { setCall(null); return; }
      if (codeOf(e) === 'SALE.CONFLICT.VOICE_CALL_ON_PHONE') { toPhone(c.call_uid); return; } // the phone took it first
      if (!(e instanceof ApiError)) void sayEnd(c); // it may have arrived: the caller must not be left waiting
      finish(c.call_uid, null, null, callErrorText(e, tRef.current));
      return;
    }
    if (!isOn(c.call_uid)) { // hung up meanwhile
      void sayEnd(c);
      return;
    }
    try {
      await startMedia(c.call_uid, g);
    } catch (e) { // answered without sound: hang up, so the caller is not left waiting
      console.warn('[voice-call] media', e);
      void sayEnd(c);
      finish(c.call_uid, 'CANCELLED', 'COLLEAGUE', mediaErrorText(e, tRef.current));
    }
  }, [finish, hush, isOn, patch, sayEnd, setCall, startMedia, toPhone]);

  /** The phone took the call through a QR (handoff CLAIMED, read by the QR window every 2 s). */
  const phoneClaimed = useCallback((h: Handoff, shown: Pick<UiCall, 'peer' | 'kind' | 'contract_id'>) => {
    const uid = h.call_uid;
    if (!uid || !h.leg_uid) return;
    if (h.kind === 'ANSWER') { toPhone(uid); void resync(); return; }
    rememberCallerOnPhone(uid);
    if (over.current.has(uid)) return;
    const c = callRef.current;
    if (isLive(c)) {
      if (c.call_uid === uid) toPhone(uid);
      return; // another call is on the screen: the backend allows one, so this one is already over
    }
    const later = heard.current.get(uid);
    setCall(blank({
      call_uid: uid, role: 'caller', phase: 'phone', ...shown, leg_uid: h.leg_uid,
      state: later?.state ?? h.call_state ?? 'DIALING', rev: later?.rev ?? 0,
    }));
    if (later?.state === 'ENDED') { void endedByDb(uid); return; }
    void resync(); // the newest state, and when the talk began
  }, [endedByDb, resync, setCall, toPhone]);

  /** Declines a ringing call, cancels one being made, hangs up one going on. */
  const hangUp = useCallback(async () => {
    const c = callRef.current;
    if (!c || !isOn(c.call_uid)) return;
    if (isPending(c)) { finish(c.call_uid, 'CANCELLED', 'STAFF'); return; } // startCall sees it and ends it
    await endWith(c, sayEnd(c), c.phase === 'incoming' ? { end_reason: 'DECLINED', ended_by: 'COLLEAGUE' } : undefined);
  }, [endWith, finish, isOn, sayEnd]);

  /** The sound of a call held in another tab comes to this one. */
  const moveHere = useCallback(async () => {
    const c = callRef.current;
    if (!c || c.phase !== 'elsewhere') return;
    patch(c.call_uid, { phase: 'connecting', error: null, reconnecting: false });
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
    startCall, startCustomerCall, answer, hangUp, moveHere, toggleMute, dismiss, refreshMe: refetchMe, phoneClaimed,
  }), [me, online, call, startCall, startCustomerCall, answer, hangUp, moveHere, toggleMute, dismiss, refetchMe, phoneClaimed]);

  return <CallCtx.Provider value={value}>{children}</CallCtx.Provider>;
}

/** The tab is behind another and the person allowed it: the browser says so too. */
function notifyHidden(uid: string, title: string, name: string): Notification | null {
  try {
    if (!document.hidden || !('Notification' in window) || Notification.permission !== 'granted') return null;
    const n = new Notification(title, { body: name, tag: uid, requireInteraction: true });
    n.onclick = () => { window.focus(); n.close(); };
    return n;
  } catch { return null; } // some phones refuse it here
}
