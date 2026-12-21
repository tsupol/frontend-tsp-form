// Time + draft logic of a staff reminder (WO 2026-12-13 staff_personal_reminder_1992 §4.1),
// kept apart from the fields so both the windows and the contact form share it.
// Every "today/tomorrow" is the Bangkok day by the server's clock; every time goes
// with +07:00 (WO §6).

import { serverNow } from '../../lib/api';
import { toLocalDateStr } from '../../lib/format';
import { bangkokNow } from '../../components/appointmentReminder';
import type { ReminderOptions } from './staffReminderApi';

export const STEP_MINUTES = 5;
export const TODAY_PICK = '17:00';
export const TOMORROW_PICK = '10:00';

export function bangkokParts(d: Date): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(d);
  const get = (k: string) => parts.find(p => p.type === k)?.value ?? '00';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` };
}

/** YYYY-MM-DD + n days (calendar arithmetic, no time zone involved). */
function addDays(dateStr: string, n: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const x = new Date(Date.UTC(y, m - 1, d + n));
  return x.toISOString().slice(0, 10);
}

/** A Bangkok wall time as ISO with its offset (WO §6: never without one). */
export function bangkokIso(dateStr: string, hhmm: string): string {
  return `${dateStr}T${hhmm}:00+07:00`;
}

/** Today / tomorrow by the Bangkok day, else null. */
export function dayWordOf(iso: string): 'today' | 'tomorrow' | null {
  const day = bangkokParts(new Date(iso)).date;
  const today = bangkokNow().date;
  if (day === today) return 'today';
  if (day === addDays(today, 1)) return 'tomorrow';
  return null;
}

// ── When pick ───────────────────────────────────────────────────────────────

export type QuickPick = 'HOUR' | 'TODAY' | 'TOMORROW' | 'CUSTOM' | 'KEEP';
/** `hours`: how far ahead "อีก x ชม." is (HOUR_CHOICES); left out = 1. */
export interface WhenPick { quick: QuickPick | null; date: Date | null; time: string | null; hours?: number }
export const HOUR_CHOICES = [1, 2, 3, 4, 6, 8] as const;
export const NO_WHEN: WhenPick = { quick: null, date: null, time: null };
export const KEEP_WHEN: WhenPick = { quick: 'KEEP', date: null, time: null };

export type WhenProblem = 'none' | 'past' | 'tooFar' | null;

/** The time a pick stands for, and what is wrong with it. `original` = the reminder's
 *  current time (edit window): KEEP sends it back unchanged, and the DB then checks
 *  nothing about it — a DUE reminder's note can be changed (WO §3.3). */
export function resolveWhen(p: WhenPick, maxDays: number | undefined, original?: string | null): { iso: string | null; problem: WhenProblem } {
  const now = bangkokNow();
  let iso: string | null = null;
  switch (p.quick) {
    case 'KEEP': return original ? { iso: original, problem: null } : { iso: null, problem: 'none' };
    case 'HOUR': {
      const ms = Math.ceil((serverNow().getTime() + (p.hours ?? 1) * 60 * 60_000) / 60_000) * 60_000;
      const b = bangkokParts(new Date(ms));
      iso = bangkokIso(b.date, b.time);
      break;
    }
    case 'TODAY': iso = bangkokIso(now.date, TODAY_PICK); break;
    case 'TOMORROW': iso = bangkokIso(addDays(now.date, 1), TOMORROW_PICK); break;
    case 'CUSTOM': iso = p.date && p.time ? bangkokIso(toLocalDateStr(p.date), p.time) : null; break;
    default: iso = null;
  }
  if (!iso) return { iso: null, problem: 'none' };
  if (Date.parse(iso) <= serverNow().getTime()) return { iso, problem: 'past' };
  if (maxDays != null && Date.parse(iso) > serverNow().getTime() + maxDays * 86_400_000) return { iso, problem: 'tooFar' };
  return { iso, problem: null };
}

// ── Draft ───────────────────────────────────────────────────────────────────

export interface ReminderDraft { kind: string | null; note: string; when: WhenPick }

export function emptyDraft(options: ReminderOptions | undefined): ReminderDraft {
  return { kind: options?.kinds.find(k => k.is_default)?.code ?? options?.kinds[0]?.code ?? null, note: '', when: NO_WHEN };
}

/** What still blocks saving, or null. */
export function draftProblem(d: ReminderDraft, options: ReminderOptions | undefined, original?: string | null):
  'loading' | 'when' | 'noteRequired' | 'noteTooLong' | null {
  if (!options) return 'loading';
  if (resolveWhen(d.when, options.max_days_ahead, original).problem !== null) return 'when';
  const kind = options.kinds.find(k => k.code === d.kind);
  if (kind?.note_required && !d.note.trim()) return 'noteRequired';
  if (d.note.trim().length > options.note_max_length) return 'noteTooLong';
  return null;
}

