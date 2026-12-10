// One QR a phone scans to make or take a call (work order 2026-12-10 voice_call_qr_phone).
// The QR is data.url exactly as the backend gives it. While it shows, its state is
// asked every 2 s; a QR closed before it is scanned is cancelled. Nothing polls
// once it is scanned, closed or gone from the screen.

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../lib/api';
import type { Handoff, HandoffTarget } from './types';

const POLL_MS = 2000;

const createBody = (x: HandoffTarget): Record<string, unknown> => (
  x.kind === 'START_CUSTOMER' ? { p_kind: x.kind, p_contract_id: x.contract_id, p_customer_id: x.customer_id }
  : x.kind === 'START_STAFF' ? { p_kind: x.kind, p_callee_user_id: x.callee_user_id }
  : { p_kind: x.kind, p_call_uid: x.call_uid, p_leg_uid: x.leg_uid });

const cancel = (uid: string) => {
  void apiClient.rpc<Handoff>('fn_voice_call_handoff_cancel', { p_handoff_uid: uid }).catch(() => {});
};

/** Scanned, and the phone has the call (a very short call may already be DONE when it is first seen). */
export const claimed = (h: Handoff) =>
  h.state === 'CLAIMED' || (h.state === 'DONE' && !!h.call_uid && (h.close_reason === 'CALL_ENDED' || h.close_reason === 'PHONE_HUNG_UP'));

/**
 * One QR for `target` while it is not null: made when it is set, made again by
 * `renew`, cancelled when it goes (unless already scanned). The last one is kept
 * after that, for a window that is closing.
 */
export function usePhoneHandoff(target: HandoffTarget | null, onClaimed: (h: Handoff) => void) {
  const [made, setMade] = useState<Handoff | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [creating, setCreating] = useState(false);
  /** Only the newest request counts: an older answer is cancelled, never shown. */
  const gen = useRef(0);
  /** The newest state known of the QR on show, to know whether closing it must cancel it. */
  const known = useRef<Handoff | null>(null);
  const claimedRef = useRef(onClaimed);
  claimedRef.current = onClaimed;
  const told = useRef<string | null>(null);
  const key = target ? JSON.stringify(target) : null;

  const renew = useCallback(async () => {
    if (!key) return;
    const mine = ++gen.current;
    setCreating(true);
    setError(null);
    try {
      // Making a new one ends this person's older QR that was not scanned.
      const h = await apiClient.rpc<Handoff>('fn_voice_call_handoff_create', createBody(JSON.parse(key) as HandoffTarget));
      if (mine !== gen.current) { cancel(h.handoff_uid); return; }
      known.current = h;
      setMade(h);
    } catch (e) {
      if (mine === gen.current) setError(e);
    } finally {
      if (mine === gen.current) setCreating(false);
    }
  }, [key]);

  useEffect(() => {
    if (!key) return;
    const g = gen;
    setMade(null);
    known.current = null;
    // A tick later: a mount undone at once (StrictMode, a window opened and shut) makes none.
    const first = setTimeout(() => { void renew(); }, 0);
    return () => {
      clearTimeout(first);
      g.current++;
      const h = known.current;
      if (h && h.state === 'WAITING') cancel(h.handoff_uid);
      known.current = null;
      setCreating(false);
    };
  }, [key, renew]);

  const uid = key && made ? made.handoff_uid : null;
  const q = useQuery({
    queryKey: ['voice-call', 'handoff', uid],
    queryFn: () => apiClient.rpc<Handoff>('fn_voice_call_handoff_status', { p_handoff_uid: uid }),
    enabled: !!uid,
    refetchInterval: query => ((query.state.data?.state ?? 'WAITING') === 'WAITING' ? POLL_MS : false),
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: false,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const polled = q.data && q.data.handoff_uid === made?.handoff_uid ? q.data : null;

  useEffect(() => {
    if (!polled || !uid) return;
    known.current = polled;
    if (claimed(polled) && told.current !== polled.handoff_uid) {
      told.current = polled.handoff_uid;
      claimedRef.current(polled);
    }
  }, [polled, uid]);

  // The status has no url: the QR is always the one create gave.
  const handoff: Handoff | null = made ? { ...made, ...(polled ?? {}), url: made.url } : null;
  return { handoff, error, creating, renew };
}
