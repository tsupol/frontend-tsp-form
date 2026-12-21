// Appointment time + reminder (IMPLEMENT 2026-12-12 appointment_time_and_reminder_1969_1972,
// NOTICE 2026-12-12 appointment_time_reminder_fields_1981_1982). Shared by every window
// that books or moves a payment appointment (contract page, chat, dunning queue) and the
// "reminder of this appointment" window.
//
// - A booking always has a time (IMPLEMENT 2026-12-21 2064): it starts on 18:00
//   (defaultPromiseTime) and the user moves it, in steps of `time_step_minutes` (15).
//   The DB still accepts no time; the screen is the guard. Reminder choices, their
//   defaults, the lead minutes and whether the team choice can be taken all come from
//   fn_appointment_remind_options — none of them is written here (WO §8).
// - Default: a timed appointment → default_scope_timed (SELF); untimed →
//   default_scope_untimed (NONE). Since 2064 a booking is always timed, so untimed is
//   left only for an old appointment in the set-reminder window. Once the user picks
//   a choice it stays (WO §3.2).
// - Untimed + a reminder → a reminder hour must be picked (07:00–22:00, hourly; WO §3.2
//   — §2 says 08–20, §3.2 07–22: we use 07–22). Old untimed appointments only.
// - "Today" and "now" are Bangkok time by the server's clock (serverNow), never the
//   device's: the DB refuses a time that has passed (WO §3).
// - Values go as "HH:MM", never "" (WO §3.3); a booking always sends p_promise_time.

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { FormErrorMessage, IconText, InputTimePicker } from 'tsp-form';
import { apiClient, serverNow } from '../lib/api';
import { PickList, PickRow } from './PickRow';
import { DateTime } from './DateTime';

/** An appointment's day and, when it has one, its time ("13 ธ.ค. 2026 14:15") — the
 *  one way every screen writes it. */
export function AppointmentWhen({ date, time }: { date: string; time?: string | null }) {
  return <span className="tabular-nums"><DateTime value={date} showTime={false} />{time ? ` ${time}` : ''}</span>;
}

// ── Icons (owner's pick, UI_SUMMARY/50_APPOINTMENT_REMINDER_REFERENCE) ────────

type IconProps = { className?: string };
const svg = (children: ReactNode) => ({ className }: IconProps) => (
  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">{children}</svg>
);
export const ReminderNoneIcon = svg(<>
  <path d="M8.7 3A6 6 0 0 1 18 8a21.3 21.3 0 0 0 .6 5" /><path d="M17 17H3s3-2 3-9a4.67 4.67 0 0 1 .3-1.7" />
  <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /><path d="m2 2 20 20" />
</>);
export const ReminderSelfIcon = svg(<>
  <path d="M4.3 6.8a4.3 4.3 0 0 1 8.6 0c0 5 2.2 6.4 2.2 6.4H2.1s2.2-1.4 2.2-6.4" /><path d="M7.4 16.2a1.4 1.4 0 0 0 2.4 0" />
  <circle cx="18.6" cy="13.6" r="2.4" /><path d="M14.2 21.8a4.4 4.4 0 0 1 8.8 0" />
</>);
export const ReminderTeamIcon = svg(<>
  <g transform="translate(5.4 0.6) scale(0.55)">
    <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" strokeWidth="3.4" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" strokeWidth="3.4" />
  </g>
  <circle cx="4.6" cy="16.6" r="1.9" /><path d="M1.4 22.6a3.2 3.2 0 0 1 6.4 0" />
  <circle cx="12" cy="16.6" r="1.9" /><path d="M8.8 22.6a3.2 3.2 0 0 1 6.4 0" />
  <circle cx="19.4" cy="16.6" r="1.9" /><path d="M16.2 22.6a3.2 3.2 0 0 1 6.4 0" />
</>);
export const ReminderDoneIcon = svg(<>
  <path d="M4.3 6.8a4.3 4.3 0 0 1 8.6 0c0 5 2.2 6.4 2.2 6.4H2.1s2.2-1.4 2.2-6.4" /><path d="M7.4 16.2a1.4 1.4 0 0 0 2.4 0" />
  <path d="m14.2 17.6 2.7 2.7 5.6-6" />
</>);

export type RemindScope = 'NONE' | 'SELF' | 'TEAM';

const SCOPE_ICON: Record<RemindScope, (p: IconProps) => ReactNode> = {
  NONE: ReminderNoneIcon, SELF: ReminderSelfIcon, TEAM: ReminderTeamIcon,
};

/**
 * The reminder mark beside an appointment (NOTICE §2): grey bell crossed = no reminder,
 * green bell + person / + team = will remind at HH:MM, grey bell + tick = already done.
 * Never an icon alone — the team icon is too detailed to read without words (WO §3.6),
 * and it is drawn at 18px. Nothing when there is no appointment (scope null).
 */
export function ReminderMark({ scope, remindTime, reminded, long = false, className = '' }: {
  scope: string | null | undefined;
  remindTime?: string | null;
  reminded?: boolean | null;
  /** Name the choice in words too ("เตือนทั้งทีมทวง 14:10") — done steps and windows. */
  long?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  if (!scope) return null;
  const s = (['NONE', 'SELF', 'TEAM'].includes(scope) ? scope : 'SELF') as RemindScope;
  let Icon = SCOPE_ICON[s];
  let tone = 'text-success-fg';
  let text: string;
  if (s === 'NONE') { tone = 'text-subtler'; text = t('appointmentReminder.markNone'); }
  else if (reminded) {
    Icon = ReminderDoneIcon; tone = 'text-subtle';
    text = long
      ? `${t(`appointmentReminder.scope.${s}`)}${remindTime ? ` ${remindTime}` : ''} · ${t('appointmentReminder.markDone')}`
      : t('appointmentReminder.markDone');
  }
  else if (long) text = `${t(`appointmentReminder.scope.${s}`)}${remindTime ? ` ${remindTime}` : ''}`;
  else text = remindTime ? t('appointmentReminder.markAt', { time: remindTime }) : t(`appointmentReminder.scope.${s}`);
  return (
    <IconText
      startIcon={<Icon />}
      className={`text-xs [--icon-text-icon-size:18px] ${tone} ${className}`}
      data-reminder={reminded && s !== 'NONE' ? 'DONE' : s}
    >
      {text}
    </IconText>
  );
}

// ── Options (fn_appointment_remind_options) ──────────────────────────────────

export interface RemindScopeOption {
  code: RemindScope;
  sends: boolean;
  notifies_team: boolean;
  lead_minutes: number | null;
  available: boolean;
  unavailable_reason: string | null;
}
export interface RemindOptions {
  contract_id: number;
  time_step_minutes: number;
  team_member_count: number;
  default_scope_timed: RemindScope;
  default_scope_untimed: RemindScope;
  scopes: RemindScopeOption[];
}

export function useRemindOptions(contractId: number, enabled: boolean) {
  return useQuery({
    queryKey: ['appointment-remind-options', contractId],
    queryFn: () => apiClient.rpc<RemindOptions>('fn_appointment_remind_options', { p_contract_id: contractId }),
    enabled,
    staleTime: 0,
  });
}

/** An appointment row with its time and reminder (v_contract_appointments, mig 1981a). */
export interface AppointmentReminderRow {
  id: number;
  status: string;
  promise_date: string;
  promise_time: string | null;
  remind_scope: RemindScope;
  remind_time: string | null;
  remind_lead_minutes: number | null;
  remind_user_id: number | null;
  reminded_at: string | null;
  remind_result: string | null;
}

/** The appointment's own time + reminder, for filling a window (NOTICE §3). */
export function useAppointmentReminderRow(appointmentId: number | null | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ['appointment-reminder-row', appointmentId],
    queryFn: async () => (await apiClient.get<AppointmentReminderRow[]>(
      `/v_contract_appointments?id=eq.${appointmentId}&select=id,status,promise_date,promise_time,remind_scope,remind_time,remind_lead_minutes,remind_user_id,reminded_at,remind_result`,
    ))[0] ?? null,
    enabled: enabled && !!appointmentId,
    staleTime: 0,
  });
}

// ── Bangkok clock + time lists ──────────────────────────────────────────────

/** Today (YYYY-MM-DD) and minutes since midnight, Bangkok time by the server's clock. */
export function bangkokNow(): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(serverNow());
  const get = (k: string) => parts.find(p => p.type === k)?.value ?? '00';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, minutes: Number(get('hour')) * 60 + Number(get('minute')) };
}

const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Appointment times of the day, every `step` minutes; for today only those still ahead. */
export function promiseTimeList(dateStr: string, step: number): string[] {
  const now = bangkokNow();
  const out: string[] = [];
  for (let m = 0; m < 24 * 60; m += step) if (dateStr !== now.date || m > now.minutes) out.push(hhmm(m));
  return out;
}

/** The time a booking starts on when nobody has picked one (IMPLEMENT 2026-12-21 2064 §3):
 *  18:00, or — today, once 18:00 has passed — the first time still ahead (the DB refuses a
 *  passed time). null only when today has no time left. The DB has no default and still
 *  accepts an untimed appointment; the screen is what makes every booking carry a time. */
export const DEFAULT_PROMISE_TIME = '18:00';
const FALLBACK_STEP = 15;
export function defaultPromiseTime(dateStr: string, step = FALLBACK_STEP): string | null {
  const times = promiseTimeList(dateStr, step);
  return times.includes(DEFAULT_PROMISE_TIME) ? DEFAULT_PROMISE_TIME : (times[0] ?? null);
}

const REMIND_FIRST = 7 * 60;
const REMIND_LAST = 22 * 60;
/** Reminder hours for an untimed appointment (07:00–22:00); for today only those still ahead. */
export function remindTimeList(dateStr: string): string[] {
  const now = bangkokNow();
  const out: string[] = [];
  for (let m = REMIND_FIRST; m <= REMIND_LAST; m += 60) if (dateStr !== now.date || m > now.minutes) out.push(hhmm(m));
  return out;
}

// ── Form state ───────────────────────────────────────────────────────────────

export interface ReminderValue {
  /** The user's own pick (or the replaced appointment's time); null = follow
   *  defaultPromiseTime for the date, so a date change moves it until the user picks. */
  promiseTime: string | null;
  /** The user's own pick; null = follow the default for timed / untimed. */
  scope: RemindScope | null;
  remindTime: string | null;
}
export const EMPTY_REMINDER: ReminderValue = { promiseTime: null, scope: null, remindTime: null };

/** Start values from an existing appointment (reschedule / set reminder; NOTICE §3).
 *  A scope equal to the default for its timed/untimed state is not kept as a pick, so
 *  an old untimed NONE appointment moved to a time gets the timed default (WO §3.2). */
export function reminderFromRow(row: AppointmentReminderRow | null | undefined, options?: RemindOptions): ReminderValue {
  if (!row) return EMPTY_REMINDER;
  const def = options ? (row.promise_time ? options.default_scope_timed : options.default_scope_untimed) : null;
  return {
    promiseTime: row.promise_time,
    scope: row.remind_scope === def ? null : row.remind_scope,
    // The system worked the reminder out from the time (lead minutes) → not a hand-picked hour.
    remindTime: row.remind_lead_minutes == null ? row.remind_time : null,
  };
}

/** What the window shows and sends, worked out from the value + options + date.
 *  `checkPromiseTime` false = the set-reminder window, where the time is the booked
 *  one and is not changed (a passed time must not block changing the reminder). */
export function resolveReminder(v: ReminderValue, options: RemindOptions | undefined, dateStr: string, checkPromiseTime = true) {
  const step = options?.time_step_minutes ?? FALLBACK_STEP;
  // A booking always carries a time (2064): the pick, else the default for the date.
  // The set-reminder window shows the booked time as it is, untimed or not.
  const promiseTime = checkPromiseTime ? (v.promiseTime ?? defaultPromiseTime(dateStr, step)) : v.promiseTime;
  const timed = !!promiseTime;
  const fallback = options ? (timed ? options.default_scope_timed : options.default_scope_untimed) : 'NONE';
  // No date picked yet → the whole day's lists, trimmed once a date is in.
  const remindHours = remindTimeList(dateStr);
  // Untimed today after the last reminder hour: nothing left to remind at (WO §3.2).
  const noHoursLeft = !timed && !!dateStr && remindHours.length === 0;
  const picked = v.scope ?? fallback;
  const pickedOption = options?.scopes.find(s => s.code === picked);
  const scope: RemindScope = noHoursLeft ? 'NONE' : (pickedOption && !pickedOption.available ? 'NONE' : picked);
  const needsRemindTime = !timed && scope !== 'NONE';
  const remindTime = needsRemindTime && v.remindTime && remindHours.includes(v.remindTime) ? v.remindTime : null;
  const promiseTimes = promiseTimeList(dateStr, step);
  const promiseTimeOk = !checkPromiseTime || (!!promiseTime && promiseTimes.includes(promiseTime));
  const valid = promiseTimeOk && (!needsRemindTime || !!remindTime);
  const lead = options?.scopes.find(s => s.code === scope)?.lead_minutes ?? null;
  return { promiseTime, scope, needsRemindTime, remindTime, remindHours, step, promiseTimes, promiseTimeOk, noHoursLeft, valid, lead };
}

/** The three new RPC parameters (same names on every create RPC and set_reminder). */
export function reminderParams(r: ReturnType<typeof resolveReminder>, withTime = true): Record<string, string> {
  const p: Record<string, string> = { p_remind_scope: r.scope };
  if (withTime && r.promiseTime) p.p_promise_time = r.promiseTime;
  if (r.needsRemindTime && r.remindTime) p.p_remind_time = r.remindTime;
  return p;
}

// ── Fields ───────────────────────────────────────────────────────────────────

/** The appointment time picker. Required, no clear (2064): it starts on 18:00 and the
 *  user moves it; `value` is the resolved time (resolveReminder().promiseTime). */
export function PromiseTimeField({ value, onChange, times, step, disabled }: {
  value: string | null;
  onChange: (v: string) => void;
  /** resolveReminder().promiseTimes: every step of the day, today only those still ahead. */
  times: string[];
  /** Minutes between times (time_step_minutes). */
  step: number;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  // A time no longer offered (date moved to today, time passed) stays shown, marked,
  // so the user sees what to change; it fails validation.
  const passed = !!value && !times.includes(value);
  return (
    <div className="flex flex-col" data-testid="appointment-promise-time">
      <label className="form-label">{t('appointmentReminder.promiseTime')} *</label>
      <InputTimePicker
        value={value}
        onChange={(v) => { if (v) onChange(v); }}
        minuteStep={step}
        minTime={times[0]}
        placeholder={t('appointmentReminder.promiseTimePick')}
        labels={{ hour: t('timePicker.hour'), minute: t('timePicker.minute'), done: t('common.done') }}
        typingPlaceholder={t('timePicker.typingPlaceholder')}
        error={passed}
        disabled={disabled || times.length === 0}
      />
      <FormErrorMessage error={passed ? { message: t('appointmentReminder.promiseTimePassed') } : undefined} />
    </div>
  );
}

/** Reminder choice (cards with the owner's icons) + the reminder hour when one is needed. */
export function ReminderFields({ value, onChange, options, optionsError, resolved, promiseTime }: {
  value: ReminderValue;
  onChange: (v: ReminderValue) => void;
  options: RemindOptions | undefined;
  optionsError: boolean;
  resolved: ReturnType<typeof resolveReminder>;
  /** The appointment's time (fixed in the set-reminder window, the field in a booking). */
  promiseTime: string | null;
}) {
  const { t } = useTranslation();
  if (optionsError) {
    return <div className="alert alert-warning"><span>{t('appointmentReminder.optionsFailed')}</span></div>;
  }
  if (!options) return <div className="text-sm text-subtle">{t('common.loading')}</div>;
  return (
    <>
      <div className="flex flex-col">
        <label className="form-label">{t('appointmentReminder.label')}</label>
        <PickList label={t('appointmentReminder.label')}>
          {options.scopes.map(s => {
            const Icon = SCOPE_ICON[s.code] ?? ReminderSelfIcon;
            const blockedToday = resolved.noHoursLeft && s.code !== 'NONE';
            const disabled = !s.available || blockedToday;
            const selected = resolved.scope === s.code;
            const sub = !s.available
              ? t(`appointmentReminder.unavailable.${s.unavailable_reason ?? 'OTHER'}`, { defaultValue: t('appointmentReminder.unavailable.OTHER') })
              : blockedToday ? t('appointmentReminder.noHoursLeft')
                : s.code !== 'NONE' && promiseTime && s.lead_minutes != null ? t('appointmentReminder.leadHint', { count: s.lead_minutes })
                  : null;
            return (
              <PickRow key={s.code} selected={selected} disabled={disabled}
                onPick={() => onChange({ ...value, scope: s.code })} testId={`remind-scope-${s.code}`}>
                <span className={`inline-flex items-center gap-2 text-sm font-medium ${selected && s.code !== 'NONE' ? 'text-success-fg' : ''}`}>
                  <Icon className="w-[18px] h-[18px] shrink-0" />
                  {t(`appointmentReminder.scope.${s.code}`)}
                  {s.code === 'TEAM' && s.available && (
                    <span className="text-xs text-subtle font-normal">{t('appointmentReminder.teamCount', { count: options.team_member_count })}</span>
                  )}
                </span>
                {sub && <span className="text-xs text-subtle">{sub}</span>}
              </PickRow>
            );
          })}
        </PickList>
      </div>
      {resolved.needsRemindTime && (
        <div className="flex flex-col" data-testid="appointment-remind-time">
          <label className="form-label">{t('appointmentReminder.remindTime')} *</label>
          {/* Whole hours only (minuteStep 60: no minute row), 07:00–22:00, today only those ahead. */}
          <InputTimePicker
            value={resolved.remindTime}
            onChange={(v) => { if (v) onChange({ ...value, remindTime: v }); }}
            minuteStep={60}
            minTime={resolved.remindHours[0]}
            maxTime={resolved.remindHours[resolved.remindHours.length - 1]}
            placeholder={t('appointmentReminder.remindTimePick')}
            labels={{ hour: t('timePicker.hour'), minute: t('timePicker.minute'), done: t('common.done') }}
            typingPlaceholder={t('timePicker.typingPlaceholder')}
            disabled={resolved.remindHours.length === 0}
          />
        </div>
      )}
    </>
  );
}
