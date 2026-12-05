// What the calling screens share: routes, reads, and words for a call's end.
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { apiClient, ApiError } from '../lib/api';
import { translateApiError } from '../lib/apiErrors';
import { useAuth } from '../contexts/AuthContext';
import { MicError } from './media';
import { isBad, type NetLevels } from './quality';
import type { Directory, EndReason, Me, Recent, Side, StandIn } from './types';

export const CALL_SETTINGS_PATH = '/admin/settings/calling';

/** "ถึงบัญชี {calling name} · {company}": a call to one of this person's linked accounts. */
export function forAccountText(t: TFunction, s: StandIn | null | undefined): string {
  return s ? t('voiceCall.forAccount', { name: s.calling_name, company: s.company_name }) : t('voiceCall.forOtherAccount');
}
export const CALL_TEAM_PATH = '/admin/call-team';

/** A refusal is final; a network failure is tried again. */
const retryNot4xx = (n: number, e: unknown) => {
  const s = e instanceof ApiError ? e.httpStatus : undefined;
  return !(s && s >= 400 && s < 500) && n < 2;
};

/** Asked once per sign-in. Not answered (not live yet, or not for this account) = no calling. */
export function useCallMe() {
  const { user, isAuthenticated, needsHoldingSelect } = useAuth();
  const userId = user?.user_id ?? null;
  const q = useQuery({
    queryKey: ['voice-call', 'me', userId],
    queryFn: () => apiClient.rpc<Me>('fn_voice_call_me', {}),
    enabled: isAuthenticated && !needsHoldingSelect && userId != null,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: retryNot4xx,
  });
  return { ...q, userId };
}

export const DIRECTORY_KEY = ['voice-call', 'directory'];
export const RECENT_KEY = ['voice-call', 'recent'];

export function useCallDirectory(userId: number | undefined) {
  return useQuery({
    queryKey: [...DIRECTORY_KEY, userId],
    queryFn: () => apiClient.rpc<Directory>('fn_voice_call_directory', {}),
    enabled: userId != null,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    retry: retryNot4xx,
  });
}

export function useRecentCalls(userId: number | undefined) {
  return useInfiniteQuery({
    queryKey: [...RECENT_KEY, userId],
    queryFn: ({ pageParam }) => apiClient.rpc<Recent>('fn_voice_call_my_recent', { p_limit: 20, p_before_id: pageParam }),
    enabled: userId != null,
    initialPageParam: null as number | null,
    getNextPageParam: last => last.next_before_id,
    retry: retryNot4xx,
  });
}

/** The backend's refusal in the screen language, or "could not reach". */
export const callErrorText = (e: unknown, t: TFunction): string =>
  (e instanceof ApiError ? translateApiError(e, t) : t('voiceCall.error.network'));

/** Joining the sound failed: the microphone says what to do about it. */
export function mediaErrorText(e: unknown, t: TFunction): string {
  if (e instanceof ApiError) return translateApiError(e, t);
  if (e instanceof MicError) return t(`voiceCall.error.${e.reason === 'blocked' ? 'micBlocked' : e.reason === 'missing' ? 'micMissing' : 'mic'}`);
  return t('voiceCall.error.media');
}

/** The same in the tests of the settings page, where there is no call to make again. */
export function micTestErrorText(e: unknown, t: TFunction): string {
  if (e instanceof ApiError) return translateApiError(e, t);
  const mic = e instanceof MicError ? e : e instanceof DOMException ? new MicError(e) : null;
  if (mic) return t(mic.reason === 'blocked' ? 'voiceCall.settings.micDenied' : 'voiceCall.settings.micError');
  return t('voiceCall.error.network');
}

/** Why a call ended, as the person reading it sees it. */
export function endText(t: TFunction, mine: 'caller' | 'callee', reason: EndReason | null, by: Side | null): string {
  if (mine === 'callee' && reason === 'DECLINED') return t('voiceCall.end.DECLINED_ME');
  if (mine === 'callee' && reason === 'CANCELLED' && by === 'STAFF') return t('voiceCall.end.CANCELLED_CALLER');
  return t(`voiceCall.end.${reason ?? 'UNKNOWN'}`, { defaultValue: t('voiceCall.end.UNKNOWN') });
}

/** 42 → "0:42" */
export const clock = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** What to do about a weak side; this side first, as this person can change it. */
export function qualityHint(net: NetLevels, showPeer: boolean, name: string, t: TFunction): { text: string; lost: boolean } | null {
  if (isBad(net.me)) return { text: t(`voiceCall.net.hint.me_${net.me}`), lost: net.me === 'lost' };
  if (showPeer && isBad(net.peer)) return { text: t(`voiceCall.net.hint.peer_${net.peer}`, { name }), lost: net.peer === 'lost' };
  return null;
}
