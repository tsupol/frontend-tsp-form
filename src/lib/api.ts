import { config } from '../config/config';
import { rewritePartnerViewPath } from './partnerViews';
import { tabAccessToken } from './tabAccount';

const API_BASE_URL = config.apiUrl;

// ============================================================================
// Error Types
// ============================================================================

export class ApiError extends Error {
  public code: string;
  public messageKey?: string;
  public messageParams?: Record<string, unknown>;
  public isAuthError: boolean;
  public httpStatus?: number;
  public fieldErrors?: FieldError[] | null;
  /** Backend's `error.ctx` — a sibling of `params`, not part of it. Carries
   *  the *variant* of an otherwise generic code, so a screen can say something
   *  more useful than the catalog string (e.g. one
   *  MDM.AUTH.PERMISSION_DENIED means "this email already has a live key —
   *  rotating it is reserved for company admins", ctx.reason =
   *  `active_key_exists_rotation_reserved`). Never translated by code; read
   *  the specific key you care about. */
  public ctx?: Record<string, unknown>;
  /** Backend's `error.trace_id` — shown with the code when a screen has no
   *  translation for it, so the user can quote it to the DB team. */
  public traceId?: string;

  constructor(opts: {
    code: string;
    message: string;
    messageKey?: string;
    messageParams?: Record<string, unknown>;
    isAuthError: boolean;
    httpStatus?: number;
    fieldErrors?: FieldError[] | null;
    ctx?: Record<string, unknown>;
    traceId?: string;
  }) {
    super(opts.message);
    this.traceId = opts.traceId;
    this.name = 'ApiError';
    this.code = opts.code;
    this.messageKey = opts.messageKey;
    this.messageParams = opts.messageParams;
    this.isAuthError = opts.isAuthError;
    this.httpStatus = opts.httpStatus;
    this.fieldErrors = opts.fieldErrors;
    this.ctx = opts.ctx;
  }
}

// ============================================================================
// V2 Envelope Format
// ============================================================================

// Success: {ok: true, data: T, meta?: {...}}
interface V2Success<T> {
  ok: true;
  data: T;
  meta?: {
    trace_id?: string;
    server_time?: string;
  };
}

// Error: {ok: false, error: {code, message, ...}}
interface V2Error {
  ok: false;
  error: {
    code: string;
    message: string;
    message_key?: string;
    params?: Record<string, unknown>;
    /** Sibling of `params` — see ApiError.ctx. */
    ctx?: Record<string, unknown>;
    trace_id?: string;
    http_status?: number;
    field_errors?: Array<{ field: string; message: string }> | null;
  };
}

export type FieldError = { field: string; message: string };

function isV2Success<T>(data: unknown): data is V2Success<T> {
  return (
    typeof data === 'object' &&
    data !== null &&
    'ok' in data &&
    (data as V2Success<T>).ok === true &&
    'data' in data
  );
}

function isV2Error(data: unknown): data is V2Error {
  return (
    typeof data === 'object' &&
    data !== null &&
    'ok' in data &&
    (data as V2Error).ok === false &&
    'error' in data &&
    typeof (data as V2Error).error === 'object'
  );
}

// ============================================================================
// Auth Error Detection
// ============================================================================

const AUTH_ERROR_CODES = [
  'PGRST301', // JWT expired
  'PGRST302', // JWT invalid
  'PGRST303', // JWT expired
  'PGRST116', // JWT required
  // Genuine session-death codes (401) raised by auth.refresh — these DO mean the
  // session is gone and the user must re-login. Kept distinct from business 401s
  // like USER.AUTH.INVALID_CURRENT_PASSWORD, which must surface on the calling screen.
  'AUTH.AUTH.SESSION_TAKEN_OVER',
  'AUTH.AUTH.REFRESH_FAILED',
  'AUTH.CUSTOMER.REFRESH_FAILED',
];

const AUTH_ERROR_MESSAGES = [
  'AUTH_SESSION_REVOKED',
  'AUTH_SESSION_EXPIRED',
  'AUTH_INVALID_REFRESH',
  'JWT expired',
];

function isAuthError(code: string, message: string): boolean {
  if (AUTH_ERROR_CODES.includes(code)) return true;
  if (AUTH_ERROR_MESSAGES.some(msg => message.includes(msg))) return true;
  return false;
}

// ============================================================================
// Auth Error Handler & Token Refresh
// ============================================================================

type AuthErrorCallback = (details: { code: string; message: string }) => void;
let onAuthError: AuthErrorCallback | null = null;

export function setAuthErrorHandler(callback: AuthErrorCallback | null) {
  onAuthError = callback;
}

function triggerAuthError(code: string, message: string) {
  console.error('[API] Auth error:', code, message);
  if (onAuthError) {
    onAuthError({ code, message });
  }
}

// Token refresher — set by AuthContext to avoid circular imports
type TokenRefresher = () => Promise<boolean>;
let tokenRefresher: TokenRefresher | null = null;
let refreshInFlight: Promise<boolean> | null = null;

export function setTokenRefresher(fn: TokenRefresher | null) {
  tokenRefresher = fn;
}

/** Attempt a token refresh, deduplicating concurrent calls. */
async function tryRefreshToken(): Promise<boolean> {
  if (!tokenRefresher) return false;
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = tokenRefresher().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

// ============================================================================
// Read-only viewer (COMPANY_VIEWER mig 1551 / HOLDING_VIEWER)
// ============================================================================

// The DB runs every request of a viewer session in a read-only transaction, so
// a write never lands — it dies as HTTP 500 (SYSTEM.INTERNAL.UNEXPECTED when the
// RPC wraps its errors, raw 25006 when it does not). Two things follow here:
// whichever of the two shapes comes back is given the one message the screen
// should show: "this account can only view". Writes are not refused up front:
// many RPCs are reads (counters, reports, available_actions) and the backend's
// allowlist is the only honest list of what a viewer may call.
let readOnlyViewer = false;
export function setReadOnlyViewer(on: boolean) { readOnlyViewer = on; }
export const READ_ONLY_VIEWER_CODE = 'AUTH.READ_ONLY_VIEWER';

function readOnlyViewerError(): ApiError {
  return new ApiError({
    code: READ_ONLY_VIEWER_CODE,
    message: 'This account can only view',
    messageKey: READ_ONLY_VIEWER_CODE,
    isAuthError: false,
    httpStatus: 403,
  });
}

/** A viewer's write that reached the DB and died there — either shape. */
function isReadOnlyTxnError(code: string, message: string, httpStatus?: number): boolean {
  if (!readOnlyViewer) return false;
  if (code === '25006' || /read-only transaction/i.test(message)) return true;
  return httpStatus === 500 && code === 'SYSTEM.INTERNAL.UNEXPECTED';
}

// ============================================================================
// Response Handling
// ============================================================================

function makeV2ApiError(err: V2Error['error'], httpStatus?: number): ApiError {
  const status = httpStatus ?? err.http_status;
  // A v2 envelope carries a real business code, so trust the code — NOT the bare
  // 401 status. The backend uses 401 for business failures too (e.g.
  // USER.AUTH.INVALID_CURRENT_PASSWORD when the typed current password is wrong).
  // Treating every 401 as a dead session bounced the user to /login before the
  // calling screen could show the real error — production users then believed their
  // password had changed and got locked out. Only genuine session/token codes redirect.
  const auth = isAuthError(err.code, err.message);
  if (isReadOnlyTxnError(err.code, err.message, status)) return readOnlyViewerError();

  return new ApiError({
    code: err.code,
    message: err.message,
    messageKey: err.message_key,
    messageParams: err.params,
    isAuthError: auth,
    httpStatus: status,
    fieldErrors: err.field_errors ?? null,
    ctx: err.ctx,
    traceId: err.trace_id,
  });
}

// ── Server clock ─────────────────────────────────────────────────────────────
// Every RPC answer carries meta.server_time. A screen that must decide "has this
// time passed already?" the way the DB will (the appointment time lists, WO
// 1969 §3) reads serverNow(), not the user's own clock, which may be off.
let serverOffsetMs = 0;
function noteServerTime(iso: string | undefined) {
  if (!iso) return;
  const ms = Date.parse(iso);
  if (!Number.isNaN(ms)) serverOffsetMs = ms - Date.now();
}
/** Now, by the server's clock as of the last RPC answer (the device's clock until one arrives). */
export function serverNow(): Date {
  return new Date(Date.now() + serverOffsetMs);
}

function parseResponseData<T>(data: unknown, endpoint: string): T {
  if (isV2Error(data)) {
    throw makeV2ApiError(data.error);
  }

  if (isV2Success<T>(data)) {
    noteServerTime(data.meta?.server_time);
    return data.data;
  }

  // View/table queries return plain arrays — that's fine
  if (Array.isArray(data)) {
    return data as T;
  }

  // Anything else is non-v2 — log it
  console.error(`[API] Non-v2 envelope from ${endpoint}. Expected {ok, data} or {ok, error}. Got:`, data);
  return data as T;
}

// ============================================================================
// API Client
// ============================================================================

export class ApiClient {
  private getHeaders(includeAuth: boolean = true): HeadersInit {
    const headers: HeadersInit = {
      'Content-Type': 'application/json',
    };

    if (includeAuth) {
      // Throws (nothing sent) when another tab changed the browser's user account.
      const token = tabAccessToken();
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }
    }

    return headers;
  }

  private makeNonV2Error(data: unknown, endpoint: string, status: number): ApiError {
    // PostgREST returns 401 + code "42501" for permission denied — treat as 403, not auth error.
    // For nnf_partner (deal-partner shop) sessions this is the expected shape for anything
    // outside the whitelist, so it isn't logged as an error.
    const pgCode = typeof data === 'object' && data !== null && 'code' in data ? (data as { code: string }).code : '';
    const isPermissionDenied = pgCode === '42501';

    if (!isPermissionDenied) {
      console.error(`[API] Non-v2 error from ${endpoint} (HTTP ${status}). Expected {ok, error}. Got:`, data);
    }

    // RAISE'd business errors (RPCs) come back as raw PostgREST bodies
    // {code:"P0001", message:"AUTH.AUTH.FORBIDDEN"} — not a v2 envelope. Surface
    // the raw message so callers can branch on it (e.g. FORBIDDEN scope checks).
    let pgMessage = typeof data === 'object' && data !== null && 'message' in data
      ? (data as { message: string }).message : '';
    // The session gate (below) packs its own {code, message} into that message
    // as JSON text. Unpack it, or the raw JSON reaches the login page as both
    // the code and the sentence the user reads.
    let pgInnerCode = '';
    if (pgMessage.startsWith('{')) {
      try {
        const inner = JSON.parse(pgMessage) as { code?: unknown; message?: unknown };
        if (typeof inner.code === 'string') {
          pgInnerCode = inner.code;
          pgMessage = typeof inner.message === 'string' ? inner.message : inner.code;
        }
      } catch { /* not JSON — keep the message as it came */ }
    }

    // A revoked or expired session is raised by the request gate before any
    // view or RPC runs, and arrives as HTTP 400 {code:"P0001", hint:"status=401",
    // message:'{"code":"AUTH_SESSION_REVOKED",…}'} — not a 401. Treat it as the
    // auth error it is, or the user stays on a page where every read silently
    // fails (seen 2026-10-02: a section spinning forever after sign-in elsewhere).
    const auth = !isPermissionDenied && (status === 401 || isAuthError(pgInnerCode, pgInnerCode || pgMessage));

    if (isReadOnlyTxnError(pgCode || pgInnerCode, pgMessage, status)) return readOnlyViewerError();

    const errorCode = isPermissionDenied ? 'PERMISSION_DENIED' : (pgInnerCode || pgMessage || `HTTP_${status}`);
    const errorMessage = isPermissionDenied
      ? `Permission denied: ${endpoint}`
      : (pgMessage || `Request failed: ${endpoint} (HTTP ${status})`);

    return new ApiError({
      code: errorCode,
      message: errorMessage,
      // Lets the standard catch-block pattern render a translated "no
      // permission" line instead of the raw "Permission denied: /v_x" string.
      messageKey: isPermissionDenied ? 'auth.forbidden' : undefined,
      isAuthError: auth,
      httpStatus: isPermissionDenied ? 403 : status,
    });
  }

  /**
   * Core fetch method. All requests go through here.
   * Returns { response, data } so callers can read headers if needed.
   * Handles auth retry: on auth error, refreshes token and retries once.
   */
  private async _fetch(
    endpoint: string,
    options: RequestInit = {},
    includeAuth: boolean = true,
  ): Promise<{ response: Response; data: unknown }> {
    const doFetch = async () => {
      const base = API_BASE_URL.replace(/\/+$/, '');
      let path = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
      // DEAL_PARTNER sessions read the v_partner_* view set — one rewrite
      // point for every view call in the app (NOTICE 2026-09-11).
      path = rewritePartnerViewPath(path);
      const url = `${base}${path}`;
      const headers = { ...this.getHeaders(includeAuth), ...options.headers as Record<string, string> };
      const response = await fetch(url, { ...options, headers });
      const text = await response.text();
      const data = text ? JSON.parse(text) : null;
      return { response, data };
    };

    const buildError = (response: Response, data: unknown): ApiError => {
      if (isV2Error(data)) return makeV2ApiError(data.error, response.status);
      return this.makeNonV2Error(data, endpoint, response.status);
    };

    let result = await doFetch();

    if (!result.response.ok) {
      const error = buildError(result.response, result.data);

      // If it's an auth error and we have a refresher, try to refresh and retry once
      if (error.isAuthError && includeAuth) {
        const refreshed = await tryRefreshToken();
        if (refreshed) {
          // Retry with the new token
          result = await doFetch();
          if (!result.response.ok) {
            const retryError = buildError(result.response, result.data);
            if (retryError.isAuthError) triggerAuthError(retryError.code, retryError.message);
            throw retryError;
          }
          return result;
        }

        // Refresh failed — session is truly dead
        triggerAuthError(error.code, error.message);
      }

      if (!error.isAuthError) throw error;
      // Auth error with no successful refresh — already triggered above
      throw error;
    }

    return result;
  }

  async request<T>(
    endpoint: string,
    options: RequestInit = {},
    includeAuth: boolean = true
  ): Promise<T> {
    const { data } = await this._fetch(endpoint, options, includeAuth);
    return parseResponseData<T>(data, endpoint);
  }

  async get<T>(endpoint: string, includeAuth: boolean = true): Promise<T> {
    return this.request<T>(endpoint, { method: 'GET' }, includeAuth);
  }

  async getPaginated<T>(
    endpoint: string,
    { page = 1, pageSize = 15, includeAuth = true }: { page?: number; pageSize?: number; includeAuth?: boolean } = {}
  ): Promise<{ data: T[]; totalCount: number }> {
    const offset = (page - 1) * pageSize;
    const rangeEnd = offset + pageSize - 1;

    const { response, data } = await this._fetch(
      endpoint,
      {
        method: 'GET',
        headers: {
          'Range-Unit': 'items',
          'Range': `${offset}-${rangeEnd}`,
          'Prefer': 'count=exact',
        },
      },
      includeAuth,
    );

    // Parse Content-Range: 0-14/100
    const contentRange = response.headers.get('Content-Range') ?? '';
    const match = contentRange.match(/\/(\d+)/);
    const totalCount = match ? parseInt(match[1], 10) : (Array.isArray(data) ? data.length : 0);

    return { data: parseResponseData<T[]>(data, endpoint), totalCount };
  }

  /** Row count only: `limit=0` + `count=exact` → `[]` body, total from `Content-Range: *\/N`.
   *  Skips the row-fetch pass that a 1-row page would still run (NOTICE 2026-10-18). */
  async count(endpoint: string, includeAuth: boolean = true): Promise<number> {
    const sep = endpoint.includes('?') ? '&' : '?';
    const { response } = await this._fetch(
      `${endpoint}${sep}limit=0`,
      { method: 'GET', headers: { 'Prefer': 'count=exact' } },
      includeAuth,
    );
    const match = (response.headers.get('Content-Range') ?? '').match(/\/(\d+)/);
    return match ? parseInt(match[1], 10) : 0;
  }

  async post<T>(endpoint: string, body?: unknown, includeAuth: boolean = true): Promise<T> {
    return this.request<T>(
      endpoint,
      {
        method: 'POST',
        body: body ? JSON.stringify(body) : undefined,
      },
      includeAuth
    );
  }

  async patch<T>(endpoint: string, body?: unknown, includeAuth: boolean = true): Promise<T> {
    return this.request<T>(
      endpoint,
      {
        method: 'PATCH',
        body: body ? JSON.stringify(body) : undefined,
      },
      includeAuth
    );
  }

  async delete<T>(endpoint: string, includeAuth: boolean = true): Promise<T> {
    return this.request<T>(endpoint, { method: 'DELETE' }, includeAuth);
  }

  async rpc<T>(functionName: string, params?: unknown, includeAuth: boolean = true): Promise<T> {
    return this.post<T>(`/rpc/${functionName}`, params, includeAuth);
  }
}

export const apiClient = new ApiClient();
