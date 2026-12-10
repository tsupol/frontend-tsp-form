// Talking on a phone through a QR (work order 2026-12-10 voice_call_qr_phone, mig 1934).
// Some staff computers have no microphone or speaker: the call is made or taken
// on a phone that scans a QR, and the computer only shows it and can hang up.
//
// ⛔ A leg on the phone is never joined on the computer: the same identity in the
// sound room twice throws the phone out (LiveKit). The backend refuses it too
// (SALE.CONFLICT.VOICE_CALL_ON_PHONE), but the screen must not ask.

import { useEffect, useState } from 'react';
import type { TFunction } from 'i18next';
import { translateErrorCode } from '../lib/apiErrors';
import type { CallJson, Handoff } from './types';

export type Via = 'pc' | 'phone';

const VIA_KEY = 'voiceCall.via';
const PHONE_CALL_KEY = 'voiceCall.phoneCall';

/** The last way this computer chose, if it chose one. */
function keptVia(): Via | null {
  try {
    const v = localStorage.getItem(VIA_KEY);
    return v === 'pc' || v === 'phone' ? v : null;
  } catch { return null; }
}

export function keepVia(v: Via) {
  try { localStorage.setItem(VIA_KEY, v); } catch { /* private window */ }
}

/** Whether this computer has a microphone at all; unknown = yes. Asks no permission. */
async function hasMic(): Promise<boolean> {
  try {
    const all = await navigator.mediaDevices?.enumerateDevices?.();
    return !all || all.some(d => d.kind === 'audioinput');
  } catch { return true; }
}

/** What the call window opens on: the phone when this computer has no microphone, else its last choice. */
export async function defaultVia(): Promise<Via> {
  if (!(await hasMic())) return 'phone';
  return keptVia() ?? 'pc';
}

/** The choice this computer opens on, once a call window is open (null while it is being found out). */
export function useDefaultVia(open: boolean): Via | null {
  const [via, setVia] = useState<Via | null>(null);
  useEffect(() => {
    if (!open) return;
    let live = true;
    setVia(null);
    void defaultVia().then(v => { if (live) setVia(v); });
    return () => { live = false; };
  }, [open]);
  return via;
}

/** This computer gave the caller's leg of `callUid` to a phone, so a reload knows it
 *  (the caller's own leg is not in fn_voice_call_current). Kept per computer: every tab sees it. */
export function rememberCallerOnPhone(callUid: string) {
  try { localStorage.setItem(PHONE_CALL_KEY, callUid); } catch { /* private window */ }
}

const callerOnPhone = (callUid: string) => {
  try { return localStorage.getItem(PHONE_CALL_KEY) === callUid; } catch { return false; }
};

/**
 * Whether this person's own leg of `call` is on a phone.
 * `myLeg`: the leg known here (a callee's answered leg). For a caller it is not
 * in fn_voice_call_current: a call this computer handed to a phone is known here,
 * and a customer call has no other leg a phone could hold. Anything else that is
 * on a phone is caught by the backend's VOICE_CALL_ON_PHONE refusal of a rejoin.
 */
export function onPhone(call: Pick<CallJson, 'call_uid' | 'kind' | 'phone_leg_uid'>, side: 'caller' | 'callee', myLeg: string | null): boolean {
  // This computer gave the caller's leg to a phone: it stays there until the call ends (the
  // backend never lets the computer take it back). Checked first: phone_leg_uid names only the
  // newest leg on a phone, which is the callee's once both sides talk on phones.
  if (side === 'caller' && callerOnPhone(call.call_uid)) return true;
  const p = call.phone_leg_uid;
  if (!p) return false;
  if (myLeg) return p === myLeg;
  if (side === 'callee') return false;
  return call.kind === 'CUSTOMER';
}

/** The phone could not start or take the call, or the QR stopped working: why, in the screen's words. */
export function handoffCloseText(h: Pick<Handoff, 'state' | 'close_reason'> & { kind?: Handoff['kind'] }, t: TFunction): string | null {
  const r = h.close_reason;
  if (h.state === 'EXPIRED' || r === 'NOT_SCANNED') return t('voiceCall.phone.expired');
  if (!r || r === 'STAFF_CLOSED' || r === 'CALL_ENDED' || r === 'PHONE_HUNG_UP') return null;
  if (r === 'REPLACED') return t('voiceCall.phone.replaced');
  if (r === 'ANSWERED_ON_PC') return t('voiceCall.phone.answeredOnPc');
  // The status carries no error params: the general "no permission for this branch" would mislead here.
  if (r === 'SALE.AUTH.PERMISSION_DENIED' && h.kind === 'START_CUSTOMER') return t('voiceCall.customer.reason.NO_PERMISSION');
  // An error code of the calling system (uppercase, dotted): the catalog keys are lowercase.
  if (r.includes('.')) {
    return translateErrorCode(r, {}, t) || translateErrorCode(r.toLowerCase(), {}, t) || t('voiceCall.phone.failed');
  }
  return t('voiceCall.phone.failed');
}
