// Company holidays as periods, each with its own customer replies (UI 190, mig 2092/2093).
// Every date, permission, preview and warning comes from the three RPCs; nothing is worked out here.

import type { TFunction } from 'i18next';
import { ApiError } from '../../../lib/api';
import { getLocale, parseLocalDate } from '../../../lib/format';

export type ReplyKind = 'slip' | 'message';
export const REPLY_KINDS: ReplyKind[] = ['slip', 'message'];

export interface HolidayReply {
  is_enabled: boolean;
  /** Stored form, with the tokens. null = no record (an old holiday entered day by day). */
  text: string | null;
  /** What the customer gets, dates filled in by the backend. */
  preview: string | null;
}

export interface HolidayChange {
  changed_at: string;
  changed_by_name: string | null;
  field: string;
  old_value: unknown;
  new_value: unknown;
}

export interface HolidayPeriod {
  /** null = entered day by day on the old screen, has no messages of its own yet. */
  period_id: number | null;
  name: string;
  start_date: string;
  end_date: string;
  day_count: number;
  next_open_date: string;
  quiet_until_date: string;
  status: 'UPCOMING' | 'ACTIVE' | 'PAST';
  is_reply_ready: boolean;
  slip: HolidayReply;
  message: HolidayReply;
  can_edit_start: boolean;
  can_edit_days: boolean;
  can_edit_texts: boolean;
  can_cancel: boolean;
  created_at: string | null;
  created_by_name: string | null;
  updated_at: string | null;
  updated_by_name: string | null;
  history: HolidayChange[];
}

export interface HolidayBook {
  company_id: number;
  company_name: string;
  today: string;
  can_manage_days: boolean;
  can_manage_texts: boolean;
  max_days: number;
  max_text_length: number;
  default_texts: Record<ReplyKind, string>;
  upcoming: HolidayPeriod[];
  past: HolidayPeriod[];
}

export interface HolidaySaveResult {
  is_preview: boolean;
  period: HolidayPeriod;
  warnings: { code: string; field: ReplyKind }[];
}

export interface HolidayCancelResult {
  period_id: number | null;
  result: 'CANCELLED' | 'SHORTENED';
  removed_day_count: number;
}

const RANGE = '{holiday_range}';
const NEXT_OPEN = '{next_open}';

/** The two tokens as the user reads them in the box. The braces stay, so a half-deleted one is
 *  still refused by the backend (HOLIDAY_TEXT_UNKNOWN_TOKEN) instead of reaching a customer. */
export function tokenLabels(t: TFunction): { token: string; label: string }[] {
  return [
    { token: RANGE, label: `{${t('settings.holidays.tokenRange')}}` },
    { token: NEXT_OPEN, label: `{${t('settings.holidays.tokenOpen')}}` },
  ];
}

export const toShown = (stored: string, t: TFunction): string =>
  tokenLabels(t).reduce((s, x) => s.replaceAll(x.token, x.label), stored);

export const toStored = (shown: string, t: TFunction): string =>
  tokenLabels(t).reduce((s, x) => s.replaceAll(x.label, x.token), shown);

/** "13–15 เม.ย. 2027": the month and year once when both days share them. */
export function formatHolidayRange(from: string, to: string, lang: string): string {
  const a = parseLocalDate(from);
  const b = parseLocalDate(to);
  if (!a || !b) return '—';
  return new Intl.DateTimeFormat(getLocale(lang), { day: 'numeric', month: 'short', year: 'numeric' }).formatRange(a, b);
}

/** "ศ. 16 เม.ย. 2027" */
export function formatHolidayDay(iso: string, lang: string): string {
  return parseLocalDate(iso)?.toLocaleDateString(getLocale(lang), {
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
  }) ?? '—';
}

export type HolidayField = 'name' | 'dates' | ReplyKind;

/** Which part of the form an error is about, so it shows there. null = the whole form. */
export function holidayErrorField(err: unknown): HolidayField | null {
  if (!(err instanceof ApiError)) return null;
  switch (err.code) {
    case 'CONFIG.VALIDATION.HOLIDAY_NAME_REQUIRED':
      return 'name';
    case 'CONFIG.VALIDATION.HOLIDAY_DATE_INVALID':
    case 'CONFIG.VALIDATION.HOLIDAY_RANGE_INVALID':
    case 'CONFIG.VALIDATION.HOLIDAY_IN_PAST':
    case 'CONFIG.CONFLICT.HOLIDAY_OVERLAP':
    case 'CONFIG.STATE.HOLIDAY_START_LOCKED':
      return 'dates';
    case 'CONFIG.VALIDATION.HOLIDAY_TEXT_REQUIRED':
    case 'CONFIG.VALIDATION.HOLIDAY_TEXT_TOO_LONG':
    case 'CONFIG.VALIDATION.HOLIDAY_TEXT_UNKNOWN_TOKEN': {
      const field = err.messageParams?.field;
      return field === 'slip' || field === 'message' ? field : null;
    }
    default:
      return null;
  }
}
