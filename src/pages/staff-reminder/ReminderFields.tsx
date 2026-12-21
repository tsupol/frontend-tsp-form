// The fields of a staff reminder (WO 2026-12-13 staff_personal_reminder_1992 §4.1):
// kind · when · note. One set, used by the tick in the contact form, the "เตือนฉัน"
// window, the edit window, and (when only) the snooze window and the on-screen card.
//
// When: quick picks "อีก 1 ชม." · "วันนี้ 17:00" · "พรุ่งนี้ 10:00" · "เลือกเอง" (the
// same date field + time list as appointments, 5-minute steps). A quick pick whose
// time has passed today is hidden. "อีก 1 ชม." = the server's now + 60 minutes,
// rounded UP to the next whole minute (the DB cuts seconds; WO §4.1). Every
// "today/tomorrow" is the Bangkok day by the server's clock, and every time is sent
// with +07:00.

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, InputDatePicker, InputTimePicker, TextArea } from 'tsp-form';
import { Keyboard } from 'lucide-react';
import { makeDatePickerFormat, toLocalDateStr } from '../../lib/format';
import { DateTime } from '../../components/DateTime';
import { bangkokNow, promiseTimeList } from '../../components/appointmentReminder';
import { useReminderNames, type ReminderKind, type ReminderOptions } from './staffReminderApi';
import {
  HOUR_CHOICES, STEP_MINUTES, TODAY_PICK, TOMORROW_PICK, dayWordOf, resolveWhen, type QuickPick, type ReminderDraft, type WhenPick,
} from './reminderTime';

/** "พรุ่งนี้ · 14 ธ.ค. 2026 10:00" — the one way a reminder's time is written. */
export function ReminderWhenText({ iso, className = '' }: { iso: string; className?: string }) {
  const { t } = useTranslation();
  const word = dayWordOf(iso);
  return (
    <span className={`tabular-nums ${className}`}>
      {word && <>{t(`staffReminder.day.${word}`)} · </>}
      <DateTime value={iso} showTime />
    </span>
  );
}

const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Quick picks + (เลือกเอง) date and time, and the chosen time as a sentence. */
export function WhenField({ value, onChange, maxDays, original, disabled }: {
  value: WhenPick;
  onChange: (v: WhenPick) => void;
  maxDays: number | undefined;
  /** The reminder's current time: offers "keep" (edit window). */
  original?: string | null;
  disabled?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const [isTyping, setIsTyping] = useState(false);
  const now = bangkokNow();
  const showToday = now.minutes < minutesOf(TODAY_PICK);
  const resolved = resolveWhen(value, maxDays, original);

  // The calendar: device-local days for the picker; the time list trims by Bangkok now.
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const maxDate = new Date(today); maxDate.setDate(maxDate.getDate() + (maxDays ?? 90));
  const dateStr = toLocalDateStr(value.date);
  const times = dateStr ? promiseTimeList(dateStr, STEP_MINUTES) : [];
  // A time no longer offered (today, already passed) stays shown, marked; resolveWhen says "passed".
  const timeGone = !!value.time && !!dateStr && !times.includes(value.time);

  const picks: { code: QuickPick; label: string }[] = [
    ...(original ? [{ code: 'KEEP' as const, label: t('staffReminder.when.keep') }] : []),
    { code: 'HOUR', label: t('staffReminder.when.hour', { count: value.quick === 'HOUR' ? (value.hours ?? 1) : 1 }) },
    ...(showToday ? [{ code: 'TODAY' as const, label: t('staffReminder.when.today', { time: TODAY_PICK }) }] : []),
    { code: 'TOMORROW', label: t('staffReminder.when.tomorrow', { time: TOMORROW_PICK }) },
    { code: 'CUSTOM', label: t('staffReminder.when.custom') },
  ];

  return (
    <div className="flex flex-col gap-1.5" data-testid="reminder-when">
      <div className="flex items-center gap-1.5 flex-wrap" role="radiogroup" aria-label={t('staffReminder.when.label')}>
        {picks.map(p => (
          <Button
            key={p.code}
            size="sm"
            variant={value.quick === p.code ? 'solid' : 'outline'}
            color={value.quick === p.code ? 'primary' : 'default'}
            role="radio"
            aria-checked={value.quick === p.code}
            disabled={disabled}
            data-when={p.code}
            onClick={() => onChange({ ...value, quick: p.code })}
          >
            {p.label}
          </Button>
        ))}
      </div>
      {/* "อีก x ชม.": how many hours, one tap each. */}
      {value.quick === 'HOUR' && (
        <div className="flex items-center gap-1.5 flex-wrap" role="radiogroup" aria-label={t('staffReminder.when.hoursLabel')} data-testid="reminder-hours">
          {HOUR_CHOICES.map(h => {
            const on = (value.hours ?? 1) === h;
            return (
              <Button key={h} size="xs" variant={on ? 'solid' : 'outline'} color={on ? 'primary' : 'default'}
                role="radio" aria-checked={on} disabled={disabled} data-hours={h}
                onClick={() => onChange({ ...value, hours: h })}>
                {t('staffReminder.when.hoursN', { count: h })}
              </Button>
            );
          })}
        </div>
      )}
      {value.quick === 'CUSTOM' && (
        <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-2">
          <InputDatePicker
            value={value.date}
            onChange={(d) => onChange({ ...value, date: d })}
            placeholder="DD/MM/YYYY"
            endIcon={<Keyboard size={16} />}
            onEndIconClick={() => setIsTyping(v => !v)}
            locale={i18n.language}
            calendar="gregorian"
            dateFormat={makeDatePickerFormat(i18n.language)}
            datePickerProps={{ minDate: today, maxDate }}
            typingMode={isTyping}
            onTypingModeChange={setIsTyping}
            typingMask="##/##/####"
            typingPlaceholder="DD/MM/YYYY"
            parseTypedDate={(raw) => {
              if (raw.length !== 8) return null;
              const day = parseInt(raw.slice(0, 2), 10);
              const month = parseInt(raw.slice(2, 4), 10);
              let year = parseInt(raw.slice(4, 8), 10);
              if (year > 2400) year -= 543;
              if (month < 1 || month > 12 || day < 1 || day > 31) return null;
              const d = new Date(year, month - 1, day);
              if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
              // Mirror min/max — typed days outside the range are rejected too.
              if (d < today || d > maxDate) return null;
              return d;
            }}
            disabled={disabled}
          />
          <div data-testid="reminder-time">
            <InputTimePicker
              value={value.time}
              onChange={(v) => { if (v) onChange({ ...value, time: v }); }}
              minuteStep={STEP_MINUTES}
              minTime={times[0]}
              placeholder={t('staffReminder.when.timePick')}
              labels={{ hour: t('timePicker.hour'), minute: t('timePicker.minute'), done: t('common.done') }}
              typingPlaceholder={t('timePicker.typingPlaceholder')}
              error={timeGone}
              disabled={disabled || !value.date || times.length === 0}
            />
          </div>
        </div>
      )}
      {resolved.iso && (
        <div className="text-sm" data-testid="reminder-when-text">
          <span className="text-subtle">{t('staffReminder.when.willRemind')} </span>
          <ReminderWhenText iso={resolved.iso} className="font-medium" />
        </div>
      )}
      {resolved.problem === 'past' && (
        <span className="text-xs text-danger-fg">{t('staffReminder.when.passed')}</span>
      )}
      {resolved.problem === 'tooFar' && (
        <span className="text-xs text-danger-fg">{t('staffReminder.when.tooFar', { count: maxDays })}</span>
      )}
    </div>
  );
}

// ── Kind + when + note ──────────────────────────────────────────────────────

export function ReminderFields({ value, onChange, options, original, originalKind, disabled }: {
  value: ReminderDraft;
  onChange: (v: ReminderDraft) => void;
  options: ReminderOptions | undefined;
  /** Edit window: the reminder's current time. */
  original?: string | null;
  /** Edit window: the reminder's own kind, kept selectable even if switched off since. */
  originalKind?: { code: string; name: string } | null;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const names = useReminderNames();
  if (!options) return <div className="text-sm text-subtle">{t('common.loading')}</div>;
  const kinds: { code: string; label: string; k?: ReminderKind }[] = options.kinds.map(k => ({ code: k.code, label: names.kind(k), k }));
  if (originalKind && !kinds.some(k => k.code === originalKind.code)) kinds.unshift({ code: originalKind.code, label: originalKind.name });
  const kind = options.kinds.find(k => k.code === value.kind);
  const needsNote = !!kind?.note_required;
  const noteLen = value.note.trim().length;
  return (
    <div className="flex flex-col gap-3" data-testid="reminder-fields">
      <div className="flex flex-col gap-1.5">
        <div className="form-label mb-0">{t('staffReminder.kindLabel')}</div>
        <div className="flex items-center gap-1.5 flex-wrap" role="radiogroup" aria-label={t('staffReminder.kindLabel')}>
          {kinds.map(k => (
            <Button
              key={k.code}
              size="sm"
              variant={value.kind === k.code ? 'solid' : 'outline'}
              color={value.kind === k.code ? 'primary' : 'default'}
              role="radio"
              aria-checked={value.kind === k.code}
              disabled={disabled}
              data-kind={k.code}
              onClick={() => onChange({ ...value, kind: k.code })}
            >
              {k.label}
            </Button>
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <div className="form-label mb-0">{t('staffReminder.when.label')} *</div>
        <WhenField
          value={value.when}
          onChange={(w) => onChange({ ...value, when: w })}
          maxDays={options.max_days_ahead}
          original={original}
          disabled={disabled}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <div className="form-label mb-0">{t('staffReminder.noteLabel')}{needsNote ? ' *' : ''}</div>
        <TextArea
          className="w-full"
          rows={2}
          value={value.note}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, note: e.target.value })}
          placeholder={needsNote ? t('staffReminder.notePlaceholderRequired') : t('staffReminder.notePlaceholder')}
          data-testid="reminder-note"
        />
        {needsNote && !value.note.trim() && <span className="text-xs text-subtler">{t('staffReminder.noteRequired')}</span>}
        {noteLen > options.note_max_length && (
          <span className="text-xs text-danger-fg">{t('staffReminder.noteTooLong', { max: options.note_max_length, length: noteLen })}</span>
        )}
      </div>
    </div>
  );
}
