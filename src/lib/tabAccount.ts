/**
 * Which user account this browser tab loaded, and the guard that keeps the tab
 * from acting as anyone else.
 *
 * The tokens live in localStorage, which every tab of the browser shares. When
 * another tab switches user account, logs out or logs in as someone else, this
 * tab's screen (user, menus, cached data) still belongs to the old account but
 * its next request would carry the new account's token
 * (UI_FEEDBACK/2026-11-27_IMPLEMENT_user_switch_other_tabs.md).
 *
 * The account is read from `user_id` inside the token, never from "did the
 * token change": the token is replaced every ~55 min by a refresh of the SAME
 * account, and that must not disturb any tab.
 */

/** Set by AuthProvider once this tab knows who it is; null on the login page. */
let tabUserId: number | null = null;
let onMismatch: (() => void) | null = null;

export function setTabUserId(id: number | null) { tabUserId = id; }
export function getTabUserId(): number | null { return tabUserId; }
export function setAccountMismatchHandler(fn: (() => void) | null) { onMismatch = fn; }

let cachedToken: string | null = null;
let cachedUserId: number | null = null;

/** `user_id` claim of a JWT, or null when it can't be read. */
export function tokenUserId(token: string | null): number | null {
  if (!token) return null;
  if (token === cachedToken) return cachedUserId;
  let id: number | null = null;
  try {
    const payload = token.split('.')[1];
    if (payload) {
      const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/'));
      const claims = JSON.parse(json) as { user_id?: unknown };
      id = typeof claims.user_id === 'number' ? claims.user_id : Number(claims.user_id) || null;
    }
  } catch { id = null; }
  cachedToken = token;
  cachedUserId = id;
  return id;
}

export const ACCOUNT_CHANGED_CODE = 'AUTH.ACCOUNT_CHANGED_IN_OTHER_TAB';

export class AccountChangedError extends Error {
  readonly code = ACCOUNT_CHANGED_CODE;
  constructor() {
    super('The user account of this browser changed in another tab');
    this.name = 'AccountChangedError';
  }
}

function storedToken(): string | null {
  const t = localStorage.getItem('access_token');
  return !t || t === 'undefined' || t === 'null' ? null : t;
}

/**
 * The access token to send from this tab. Throws AccountChangedError, without
 * sending anything, when the stored token belongs to another account than the
 * one this tab loaded — the request would otherwise run in that account's name.
 */
export function tabAccessToken(): string | null {
  const token = storedToken();
  if (tabUserId === null || token === null) return token;
  const id = tokenUserId(token);
  if (id !== null && id !== tabUserId) {
    onMismatch?.();
    throw new AccountChangedError();
  }
  return token;
}
