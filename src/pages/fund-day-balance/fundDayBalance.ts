// งบรายวัน / Daily Balance — the shape of POST /rpc/fn_fund_day_snapshots
// (UI_SUMMARY/174, mig 1875–1878) and how its figures are written.
//
// ⛔ Formatting only: the change against the day before, the percentages, the
// totals, the units and the direction all come from the backend.

import { useQuery } from '@tanstack/react-query';
import { apiClient, ApiError } from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { getLocale } from '../../lib/format';

export const FUND_DAY_BALANCE_PERMISSION = 'FUND.DAY_BALANCE.VIEW';
export const FUND_DAY_BALANCE_PATH = '/admin/fund-day-balance';

/** LIVE = taken at 09:00 (no badge) · REBUILT = worked back from history · DEMO = DEV only. */
export type SnapshotSource = 'LIVE' | 'REBUILT' | 'DEMO';
export type CapitalEvent = 'START' | 'TOP_UP' | 'WITHDRAW' | null;

export interface DayChange {
  since: string;
  nav_per_unit: number;
  nav_pct: number | null;
  remainder: number;
  remainder_pct: number | null;
  /** The change of each line of the statement against the day before (mig 2050). */
  cash?: number;
  receivables?: number;
  to_collect?: number;
  slip_pending?: number;
  owed_total?: number;
  usable_cash?: number;
  owners_total?: number;
  capital_in?: number;
  units?: number;
  has_total?: number;
}

export interface DayRow {
  snap_date: string;
  as_of: string;
  source: SnapshotSource;
  has_total: number;
  cash: number;
  receivables: number;
  to_collect: number;
  slip_pending: number;
  owed_total: number;
  usable_cash: number;
  owners_total: number;
  capital_in: number;
  remainder: number;
  remainder_expected: number;
  expected_percent: number;
  capital_change: number;
  units: number;
  nav_per_unit: number;
  capital_event: CapitalEvent;
  /** null only on the fund's first day. */
  change: DayChange | null;
}

/** The figures worked out when asked, against the newest stored day. */
export interface NowRow extends Omit<DayRow, 'snap_date' | 'source' | 'change'> {
  date: string;
  change: (DayChange & { since_as_of: string }) | null;
  /** The range asked for reaches the newest stored day. The backend decides. */
  append_to_range: boolean;
}

/** A stored day, or now. */
export type AnyRow = DayRow | NowRow;
export const isNow = (r: AnyRow): r is NowRow => !('snap_date' in r);

export type NowStatus = 'OK' | 'NOT_CAPTURED' | 'NOT_STARTED' | 'FAILED';

export interface FundDaySnapshots {
  company: { id: number; name: string };
  range: { from: string; to: string; default_days: number; max_days: number };
  /** null = this fund has no daily balance yet. */
  available: { from: string; to: string } | null;
  /** The fund's newest day, whatever range was asked for. */
  latest: DayRow | null;
  expected_percent: number | null;
  /** Oldest first. */
  rows: DayRow[];
  now_status?: NowStatus;
  /** Only when now_status is OK. */
  now?: NowRow | null;
}

export type Mode = 'nav' | 'remainder';
export type RangeDays = 7 | 30 | 90 | 365;
export const RANGES: RangeDays[] = [7, 30, 90, 365];

/** Refusals that mean this person cannot open the page at all — nothing to retry. */
export const NO_ACCESS = new Set(['FUND.AUTH.ROLE_NOT_ALLOWED', 'AUTH.AUTH.FORBIDDEN', 'FUND.NOT_FOUND.COMPANY']);
export const RANGE_REFUSED = new Set(['FUND.VALIDATION.RANGE_INVALID', 'FUND.VALIDATION.RANGE_TOO_LONG']);

export const errorCode = (e: unknown) => (e instanceof ApiError ? e.code : '');

// ── Reads ───────────────────────────────────────────────────────────────────

/**
 * 30 days = `{}` (the backend picks the range). The other ranges count back from
 * `available.to` of that first answer — never from the device's today: before
 * 09:00 today has no row yet.
 */
export function useFundDaySnapshots(days: RangeDays, allowed: boolean) {
  const { user } = useAuth();
  const company = user?.company_id ?? null;
  const read = (body: Record<string, string>) => ({
    queryKey: ['fund-day-snapshots', company, body.p_from ?? null, body.p_to ?? null],
    queryFn: () => apiClient.rpc<FundDaySnapshots>('fn_fund_day_snapshots', body),
    // A refusal is final (403/422 asked once); network and 5xx get two more tries.
    retry: (n: number, e: unknown) => {
      const s = e instanceof ApiError ? e.httpStatus : undefined;
      return !(s && s < 500) && n < 2;
    },
    staleTime: 5 * 60_000, // one new row a day, at 09:00: no polling
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  const base = useQuery({ ...read({}), enabled: allowed });
  const to = base.data?.available?.to ?? null;
  const ranged = useQuery({
    ...read(to && days !== 30 ? { p_from: addDays(to, -(days - 1)), p_to: to } : {}),
    enabled: allowed && days !== 30 && !!to,
    placeholderData: (prev: FundDaySnapshots | undefined) => prev ?? base.data,
  });
  const shown = days === 30 ? base : ranged;
  // The newest answer speaks for "now", so the big figure, the chart's end and the
  // table's top row can never show two different times.
  const newest = ranged.data && !ranged.isPlaceholderData && ranged.dataUpdatedAt > base.dataUpdatedAt ? ranged.data : base.data;
  /** One call for what is on screen; a second only when a new 09:00 row has come since. */
  const refresh = async () => {
    const r = await shown.refetch();
    const newTo = r.data?.available?.to;
    if (shown !== base && newTo && newTo !== to) await base.refetch();
  };
  return { base, shown, newest, refresh };
}

// ── Writing figures ─────────────────────────────────────────────────────────

const two = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const four = new Intl.NumberFormat('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
const six = new Intl.NumberFormat('en-US', { minimumFractionDigits: 6, maximumFractionDigits: 6 });

/** Always two decimals: the figures stand in columns. Minus is "−" everywhere on this page. */
export const fmtBaht = (n: number) => two.format(n).replace('-', '−');
/** A unit's worth, and its change, at six decimals (work order 2026-12-04 nav6):
 *  a day that lost 34 baht moves it by −0.000011, which four decimals showed as a
 *  red "▼ −0.0000" that seemed not to move. */
export const fmtNav = (n: number) => six.format(n).replace('-', '−');
export const modeValue = (mode: Mode, r: AnyRow) => (mode === 'nav' ? r.nav_per_unit : r.remainder);
export const fmtMode = (mode: Mode, n: number) => (mode === 'nav' ? fmtNav(n) : fmtBaht(n));

/** Four decimals for a unit's worth on the axis (two repeat the same tick, six
 *  crowd it); baht short as K / M. */
export function fmtAxis(mode: Mode, n: number): string {
  if (mode === 'nav') return four.format(n).replace('-', '−');
  const a = Math.abs(n);
  const s = n < 0 ? '−' : '';
  if (a >= 1e6) return `${s}${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e4) return `${s}${(a / 1e3).toFixed(0)}K`;
  if (a >= 1e3) return `${s}${(a / 1e3).toFixed(1)}K`;
  return `${s}${a.toFixed(0)}`;
}

/** The size of a capital change: 2,000,000 → 2.00M · 500,000 → 500K. */
export const fmtShort = (n: number) => fmtAxis('remainder', Math.abs(n));

export type Direction = 'up' | 'down' | 'flat';
export function direction(mode: Mode, r: AnyRow): Direction | null {
  if (!r.change) return null;
  const d = mode === 'nav' ? r.change.nav_per_unit : r.change.remainder;
  return d > 0 ? 'up' : d < 0 ? 'down' : 'flat';
}
export const ARROW: Record<Direction, string> = { up: '▲', down: '▼', flat: '■' };
export const DIRECTION_CLASS: Record<Direction, string> = {
  up: 'text-success-fg', down: 'text-danger-fg', flat: 'text-subtle',
};

/** "+0.000247 (+0.02%)" · "−1,100.00 (−0.41%)" */
export function fmtChange(mode: Mode, r: AnyRow): string {
  if (!r.change) return '';
  const d = mode === 'nav' ? r.change.nav_per_unit : r.change.remainder;
  const p = mode === 'nav' ? r.change.nav_pct : r.change.remainder_pct;
  const sign = (n: number) => (n > 0 ? '+' : n < 0 ? '−' : '');
  const abs = mode === 'nav' ? fmtNav(Math.abs(d)) : fmtBaht(Math.abs(d));
  return `${sign(d)}${abs}${p == null ? '' : ` (${sign(p)}${two.format(Math.abs(p))}%)`}`;
}

// ── Days ────────────────────────────────────────────────────────────────────
// A day is a plain YYYY-MM-DD and stays in UTC throughout, so the device's time
// zone can never move it.

const toUtc = (d: string) => {
  const [y, m, dd] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, dd));
};

export function addDays(d: string, n: number): string {
  const at = toUtc(d);
  at.setUTCDate(at.getUTCDate() + n);
  return at.toISOString().slice(0, 10);
}

export const fmtDayShort = (d: string, lang: string) =>
  new Intl.DateTimeFormat(getLocale(lang), { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(toUtc(d));

export const fmtDayLong = (d: string, lang: string) =>
  new Intl.DateTimeFormat(getLocale(lang), {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
  }).format(toUtc(d));

/** "13:14", in Thailand whatever the device is set to. */
export const fmtTime = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' }).format(new Date(iso));
