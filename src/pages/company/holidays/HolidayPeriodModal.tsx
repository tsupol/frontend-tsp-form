// Add, edit or look at one holiday: its days and the two messages customers get while the company is
// closed, saved together in one call (UI 190). The preview is the backend's own text, never ours.

import { useEffect, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert, Button, Chevron, FormErrorMessage, Input, InputDatePicker, MenuItem, Modal, PopOver, Switch, TextArea,
} from 'tsp-form';
import { AlertTriangle, Copy, Info, Keyboard, Plus } from 'lucide-react';
import { apiClient } from '../../../lib/api';
import { translateApiErrorNoRaw } from '../../../lib/apiErrors';
import { makeDatePickerFormat, parseLocalDate, toLocalDateStr } from '../../../lib/format';
import { useDateCalendar } from '../../../lib/datePref';
import { ConfirmDialog } from '../../../components/ConfirmDialog';
import { DateTime } from '../../../components/DateTime';
import { ModalErrorBand } from '../../../components/ModalErrorBand';
import { ActionDoneView } from '../../contracts/ActionDoneView';
import {
  REPLY_KINDS, formatHolidayDay, formatHolidayRange, holidayErrorField, toShown, toStored, tokenLabels,
  type HolidayBook, type HolidayChange, type HolidayPeriod, type HolidaySaveResult, type ReplyKind,
} from './holidayPeriods';

interface ReplyForm { on: boolean; text: string }
interface HolidayForm { name: string; start: string; end: string; slip: ReplyForm; message: ReplyForm }

const EMPTY: HolidayForm = {
  name: '', start: '', end: '', slip: { on: true, text: '' }, message: { on: true, text: '' },
};

/** A new holiday starts from the default messages, both on. One entered on the old screen has no
 *  messages of its own yet, so it starts the same way (UI 190 §6). */
function formOf(book: HolidayBook, period: HolidayPeriod | null): HolidayForm {
  const reply = (kind: ReplyKind): ReplyForm => ({
    on: period?.period_id != null ? period[kind].is_enabled : true,
    text: period?.[kind].text ?? book.default_texts[kind],
  });
  return {
    name: period?.name ?? '',
    start: period?.start_date ?? '',
    end: period?.end_date ?? '',
    slip: reply('slip'),
    message: reply('message'),
  };
}

/** DD/MM/YYYY typed input → Date. Accepts Buddhist Era years. */
function parseTypedDate(raw: string): Date | null {
  if (raw.length !== 8) return null;
  const day = Number(raw.slice(0, 2));
  const month = Number(raw.slice(2, 4));
  let year = Number(raw.slice(4, 8));
  if (year > 2400) year -= 543;
  const d = new Date(year, month - 1, day);
  return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day ? d : null;
}

export function HolidayPeriodModal({ open, onClose, book, period, sendCompany }: {
  open: boolean;
  onClose: () => void;
  book: HolidayBook;
  /** null = a new holiday. */
  period: HolidayPeriod | null;
  /** A user of several companies names the company in every call. */
  sendCompany: boolean;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  useDateCalendar();
  const queryClient = useQueryClient();

  const [form, setForm] = useState<HolidayForm>(EMPTY);
  const [initial, setInitial] = useState('');
  const [view, setView] = useState<'form' | 'done'>('form');
  const [result, setResult] = useState<HolidayPeriod | null>(null);
  const [shown, setShown] = useState<HolidaySaveResult | null>(null);
  const [asked, setAsked] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [saveError, setSaveError] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);

  const canDays = period ? period.can_edit_days : book.can_manage_days;
  const canStart = period ? period.can_edit_start : book.can_manage_days;
  const canTexts = period ? period.can_edit_texts : book.can_manage_texts;
  const readOnly = !canDays && !canTexts;

  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    // Cleared on closing too, or the last preview would flash in the next holiday opened.
    setAsked('');
    if (open) {
      const start = formOf(book, period);
      setForm(start);
      setInitial(JSON.stringify(start));
      setView('form');
      setResult(null);
      setShown(period ? { is_preview: false, period, warnings: [] } : null);
      setSubmitted(false);
      setSaveError(null);
      setConfirmClose(false);
    }
  }

  const set = (patch: Partial<HolidayForm>) => { setSaveError(null); setForm(f => ({ ...f, ...patch })); };
  const setReply = (kind: ReplyKind, patch: Partial<ReplyForm>) => {
    setSaveError(null);
    setForm(f => ({ ...f, [kind]: { ...f[kind], ...patch } }));
  };

  // null = leave as it is. What this user or this holiday can't change is never sent.
  const isNew = period?.period_id == null;
  const params = {
    p_period_id: period?.period_id ?? null,
    ...(sendCompany ? { p_company_id: book.company_id } : {}),
    p_name: canDays ? form.name.trim() : null,
    p_start_date: isNew || canStart ? form.start : null,
    p_end_date: isNew || canDays ? form.end : null,
    p_slip_enabled: canTexts ? form.slip.on : null,
    p_slip_text: canTexts ? form.slip.text : null,
    p_message_enabled: canTexts ? form.message.on : null,
    p_message_text: canTexts ? form.message.text : null,
  };
  const live = JSON.stringify(params);
  const complete = !!form.name.trim() && !!form.start && !!form.end;

  // The preview is asked for at once when the days change, 500 ms after the typing stops otherwise.
  const days = `${form.start}|${form.end}`;
  const askedDays = useRef('');
  const canAsk = open && view === 'form' && complete && !readOnly;
  useEffect(() => {
    if (!canAsk) return;
    const wait = askedDays.current === days ? 500 : 0;
    const id = window.setTimeout(() => { askedDays.current = days; setAsked(live); }, wait);
    return () => window.clearTimeout(id);
  }, [canAsk, days, live]);

  const preview = useQuery({
    queryKey: ['company-holiday-preview', book.company_id, asked],
    queryFn: () => apiClient.rpc<HolidaySaveResult>('fn_company_holiday_save', { ...JSON.parse(asked), p_preview: true }),
    enabled: canAsk && asked !== '',
    retry: false,
    gcTime: 0,
  });
  // A refused text or date keeps the last good preview on screen, faded.
  if (canAsk && preview.data && preview.data !== shown) setShown(preview.data);
  const previewStale = !readOnly && complete && (asked !== live || preview.isFetching || preview.isError);

  const liveError = saveError ?? (canAsk && asked === live ? preview.error : null);
  const errorField = holidayErrorField(liveError);
  const errorText = liveError ? translateApiErrorNoRaw(liveError, t) : '';
  const required = { message: t('common.required') };
  const nameError = submitted && !form.name.trim() ? required
    : errorField === 'name' ? { message: errorText } : undefined;
  const datesError = errorField === 'dates' ? errorText : '';

  const quiet = shown && shown.period.start_date === form.start && shown.period.end_date === form.end
    ? shown.period.quiet_until_date : null;

  const forceClose = () => { setConfirmClose(false); onClose(); };
  const handleClose = () => {
    if (view === 'form' && !readOnly && JSON.stringify(form) !== initial) { setConfirmClose(true); return; }
    forceClose();
  };

  const save = async () => {
    setSubmitted(true);
    if (!complete) return;
    setSaving(true);
    setSaveError(null);
    try {
      const saved = await apiClient.rpc<HolidaySaveResult>('fn_company_holiday_save', params);
      queryClient.invalidateQueries({ queryKey: ['company-holiday-periods'] });
      queryClient.invalidateQueries({ queryKey: ['company-holidays'] });
      setResult(saved.period);
      setView('done');
    } catch (err) {
      setSaveError(err);
    } finally {
      setSaving(false);
    }
  };

  // The band repeats an error that is also marked on its field: the field may be scrolled away.
  const bandText = saveError == null ? ''
    : errorField === 'slip' || errorField === 'message' ? `${t(`settings.holidays.${errorField}`)}: ${errorText}` : errorText;

  // Only holidays with messages of their own. Those from the old screen carry the defaults.
  const sources = [...book.upcoming, ...book.past]
    .filter(p => p.period_id != null && p.period_id !== period?.period_id && p.slip.text != null);

  const title = readOnly ? t('settings.holidays.viewHoliday')
    : period ? t('settings.holidays.editHoliday') : t('settings.holidays.addHoliday');

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth={view === 'done' ? '30rem' : '60rem'} width="100%" ariaLabel={title}>
        <div className="modal-header">
          <div className="min-w-0">
            <h2 className="modal-title">{title}</h2>
            {sendCompany && <div className="text-xs text-subtle truncate">{book.company_name}</div>}
          </div>
          <button type="button" className="modal-close-btn shrink-0" aria-label={t('common.close')} onClick={handleClose}>&times;</button>
        </div>

        {view === 'done' && result ? (
          <ActionDoneView
            headline={period ? t('settings.holidays.updated') : t('settings.holidays.added')}
            contractCode={result.name}
            detailRows={[
              { label: t('settings.holidays.dates'), value: formatHolidayRange(result.start_date, result.end_date, lang), emphasis: true },
              { label: t('settings.holidays.opens'), value: formatHolidayDay(result.next_open_date, lang) },
              { label: t('settings.holidays.replies'), value: t(`settings.holidays.${repliesKey(result)}`) },
            ]}
            onClose={forceClose}
          />
        ) : (
          <>
            <div className="modal-content flex flex-col gap-5 min-w-0">
              <div className="grid gap-x-4 gap-y-5 md:grid-cols-[1fr_12rem_12rem]">
                <div className="flex flex-col min-w-0">
                  <label className="form-label" htmlFor="holiday-name">{t('settings.holidays.name')}</label>
                  <Input
                    id="holiday-name"
                    value={form.name}
                    onChange={(e) => set({ name: e.target.value })}
                    placeholder={t('settings.holidays.namePlaceholder')}
                    disabled={!canDays}
                    error={!!nameError}
                    className="w-full"
                  />
                  <FormErrorMessage error={nameError} />
                </div>
                <DayField
                  label={t('settings.holidays.from')}
                  value={form.start}
                  min={book.today}
                  disabled={!canStart}
                  error={submitted && !form.start ? required : undefined}
                  marked={!!datesError}
                  // A one-day holiday is the common case: the last day follows until it is picked.
                  onChange={(start) => set({ start, end: form.end === form.start || form.end < start ? start : form.end })}
                />
                <DayField
                  label={t('settings.holidays.to')}
                  value={form.end}
                  min={form.start > book.today ? form.start : book.today}
                  disabled={!canDays}
                  error={submitted && !form.end ? required : undefined}
                  marked={!!datesError}
                  onChange={(end) => set({ end })}
                />
                {datesError && (
                  <div className="-mt-3 text-xs text-danger-fg md:col-start-2 md:col-span-2" role="alert">{datesError}</div>
                )}
              </div>

              {/* One from the old screen has no id, so the backend can't move it: it saves the new days
                  and leaves the old ones (UI 190 §6). */}
              {period && period.period_id == null && (form.start > period.start_date || form.end < period.end_date) && (
                <Alert
                  color="warning"
                  icon={<AlertTriangle />}
                  description={t('settings.holidays.oldDayStays', { dates: formatHolidayRange(period.start_date, period.end_date, lang) })}
                />
              )}

              {period?.status === 'ACTIVE' && canDays && !canStart && (
                <div className="text-xs text-subtle">{t('settings.holidays.startLocked')}</div>
              )}

              {!readOnly && (
                <Alert
                  color="info"
                  icon={<Info />}
                  description={quiet
                    ? <Trans i18nKey="settings.holidays.effect" values={{ date: formatHolidayDay(quiet, lang) }} components={{ b: <span className="text-fg font-medium" /> }} />
                    : t('settings.holidays.effectNoDate')}
                />
              )}

              {canTexts && sources.length > 0 && (
                <CopyMenu
                  sources={sources}
                  onPick={(p) => set({
                    slip: { ...form.slip, text: p.slip.text ?? form.slip.text },
                    message: { ...form.message, text: p.message.text ?? form.message.text },
                  })}
                />
              )}
              {!canTexts && !readOnly && (
                <div className="text-sm text-subtle">{t('settings.holidays.textsReadOnly')}</div>
              )}

              {readOnly && period?.slip.text == null ? (
                <div className="text-sm text-subtle">{t('settings.holidays.noTextRecord')}</div>
              ) : REPLY_KINDS.map(kind => (
                <ReplySection
                  key={kind}
                  kind={kind}
                  reply={form[kind]}
                  editable={canTexts}
                  max={book.max_text_length}
                  preview={shown?.period[kind].preview ?? null}
                  stale={previewStale}
                  error={errorField === kind ? errorText : ''}
                  manualDates={!!shown?.warnings.some(w => w.code === 'DATES_NOT_AUTOMATIC' && w.field === kind)}
                  onChange={(patch) => setReply(kind, patch)}
                />
              ))}

              {period && <HolidayHistory key={period.period_id ?? period.start_date} period={period} />}
            </div>

            <ModalErrorBand message={bandText} onDismiss={() => setSaveError(null)} />
            <div className="modal-footer">
              {readOnly ? (
                <Button onClick={forceClose}>{t('common.close')}</Button>
              ) : (
                <>
                  <Button onClick={handleClose}>{t('common.cancel')}</Button>
                  <Button color="primary" disabled={saving} onClick={save}>
                    {saving ? t('common.saving') : t('common.save')}
                  </Button>
                </>
              )}
            </div>
          </>
        )}
      </Modal>

      <ConfirmDialog
        open={confirmClose}
        onClose={() => setConfirmClose(false)}
        onConfirm={forceClose}
        title={t('common.unsavedChanges')}
        message={t('common.unsavedChangesMessage')}
        confirmLabel={t('common.discard')}
      />
    </>
  );
}

function repliesKey(p: HolidayPeriod): string {
  if (p.slip.is_enabled && p.message.is_enabled) return 'repliesBoth';
  if (p.slip.is_enabled) return 'repliesSlip';
  return p.message.is_enabled ? 'repliesMessage' : 'repliesNone';
}

function DayField({ label, value, min, disabled, error, marked, onChange }: {
  label: string;
  value: string;
  min: string;
  disabled: boolean;
  error?: { message: string };
  /** Red border without words: the sentence is under both dates. */
  marked?: boolean;
  onChange: (iso: string) => void;
}) {
  const { i18n } = useTranslation();
  const [typing, setTyping] = useState(false);
  return (
    <div className="flex flex-col min-w-0">
      <label className="form-label">{label}</label>
      <InputDatePicker
        value={parseLocalDate(value)}
        onChange={(d) => onChange(toLocalDateStr(d))}
        datePickerProps={{ minDate: parseLocalDate(min) ?? undefined }}
        dateFormat={makeDatePickerFormat(i18n.language)}
        locale={i18n.language}
        calendar="gregorian"
        endIcon={<Keyboard size={16} />}
        onEndIconClick={() => setTyping(v => !v)}
        typingMode={typing}
        onTypingModeChange={setTyping}
        typingMask="##/##/####"
        typingPlaceholder="DD/MM/YYYY"
        parseTypedDate={parseTypedDate}
        disabled={disabled}
        error={!!error || marked}
        aria-label={label}
      />
      <FormErrorMessage error={error} />
    </div>
  );
}

function CopyMenu({ sources, onPick }: { sources: HolidayPeriod[]; onPick: (p: HolidayPeriod) => void }) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <div>
      <PopOver
        isOpen={open}
        onClose={() => setOpen(false)}
        placement="bottom"
        align="start"
        maxWidth="340px"
        maxHeight="320px"
        trigger={
          <Button
            size="sm"
            variant="outline"
            startIcon={<Copy />}
            endIcon={<Chevron direction="down" open={open} />}
            aria-expanded={open}
            onClick={() => setOpen(v => !v)}
          >
            {t('settings.holidays.copyFrom')}
          </Button>
        }
      >
        <div className="py-1">
          <div className="px-3 py-1.5 text-xs text-subtle">{t('settings.holidays.copyHint')}</div>
          {sources.map(p => (
            <MenuItem
              key={p.period_id}
              label={`${p.name} · ${formatHolidayRange(p.start_date, p.end_date, i18n.language)}`}
              onClick={() => { setOpen(false); onPick(p); }}
            />
          ))}
        </div>
      </PopOver>
    </div>
  );
}

function ReplySection({ kind, reply, editable, max, preview, stale, error, manualDates, onChange }: {
  kind: ReplyKind;
  reply: ReplyForm;
  editable: boolean;
  max: number;
  preview: string | null;
  stale: boolean;
  error: string;
  manualDates: boolean;
  onChange: (patch: Partial<ReplyForm>) => void;
}) {
  const { t } = useTranslation();
  const box = useRef<HTMLTextAreaElement>(null);
  const shownText = toShown(reply.text, t);
  // Counted as it is stored, by character: the limit is the backend's.
  const length = [...reply.text].length;

  const insert = (label: string) => {
    const el = box.current;
    const from = el?.selectionStart ?? shownText.length;
    const to = el?.selectionEnd ?? shownText.length;
    onChange({ text: toStored(shownText.slice(0, from) + label + shownText.slice(to), t) });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(from + label.length, from + label.length);
    });
  };

  return (
    <section className="flex flex-col gap-3 border-t border-line pt-4" data-reply={kind}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">{t(`settings.holidays.${kind}`)}</h3>
          <div className="text-xs text-subtle">{t(`settings.holidays.${kind}Often`)}</div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-sm text-subtle">{reply.on ? t('settings.holidays.on') : t('settings.holidays.off')}</span>
          <Switch
            checked={reply.on}
            disabled={!editable}
            onChange={(e) => onChange({ on: e.target.checked })}
            aria-label={t(`settings.holidays.${kind}`)}
          />
        </div>
      </div>

      {!reply.on ? (
        <Alert color="warning" icon={<AlertTriangle />} description={t('settings.holidays.replyOff')} />
      ) : (
        <div className={`grid gap-4 ${editable ? 'md:grid-cols-2' : ''}`}>
          {editable && (
            <div className="flex flex-col gap-2 min-w-0">
              <TextArea
                ref={box}
                value={shownText}
                onChange={(e) => onChange({ text: toStored(e.target.value, t) })}
                rows={kind === 'slip' ? 11 : 8}
                error={!!error}
                className="w-full"
                aria-label={t(`settings.holidays.${kind}`)}
              />
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-xs text-subtle">{t('settings.holidays.insert')}</span>
                  {tokenLabels(t).map(({ token, label }) => (
                    <Button key={token} size="xs" variant="outline" startIcon={<Plus />} onClick={() => insert(label)}>
                      {label.slice(1, -1)}
                    </Button>
                  ))}
                </div>
                <span className={`text-xs tabular-nums shrink-0 ${length > max ? 'text-danger-fg' : ''}`}>
                  {length}/{max}
                </span>
              </div>
              {error && <div className="text-xs text-danger-fg" role="alert">{error}</div>}
              {!error && manualDates && (
                <div className="text-xs text-warning-fg">{t('settings.holidays.datesNotAutomatic')}</div>
              )}
            </div>
          )}
          <div className="flex flex-col gap-1.5 min-w-0">
            <div className="text-xs text-subtle">{t('settings.holidays.customerSees')}</div>
            {preview ? (
              <div className={`self-start max-w-full rounded-2xl rounded-tl-sm bg-primary-soft px-3 py-2 text-sm whitespace-pre-wrap break-words transition-opacity ${stale ? 'opacity-50' : ''}`} data-preview={kind}>
                {preview}
              </div>
            ) : (
              <div className="text-sm text-subtle">{t('settings.holidays.previewWaiting')}</div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

const HISTORY_FIELDS = ['name', 'start_date', 'end_date', 'slip_enabled', 'slip_text', 'message_enabled', 'message_text'];

function HolidayHistory({ period }: { period: HolidayPeriod }) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);

  const show = (c: HolidayChange, value: unknown): string => {
    if (value == null || value === '') return '—';
    if (c.field.endsWith('_enabled')) return String(value) === 'true' ? t('settings.holidays.on') : t('settings.holidays.off');
    if (c.field.endsWith('_date')) return formatHolidayDay(String(value), i18n.language);
    if (c.field.endsWith('_text')) return toShown(String(value), t);
    return String(value);
  };

  return (
    <div className="border-t border-line pt-3 flex flex-col gap-2 text-xs text-subtle">
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0">
          {period.created_by_name && <>{t('settings.holidays.createdBy', { name: period.created_by_name })} · </>}
          <span className="text-fg"><DateTime value={period.created_at} /></span>
        </span>
        {period.history.length > 0 && (
          <Button size="sm" variant="ghost" className="shrink-0" endIcon={<Chevron direction="down" open={open} />} aria-expanded={open} onClick={() => setOpen(v => !v)}>
            {t('settings.holidays.history')} ({period.history.length})
          </Button>
        )}
      </div>
      {open && period.history.map((c, i) => (
        <div key={i} className="border border-line rounded-md px-3 py-2 flex flex-col gap-1">
          <div>
            <span className="text-fg font-medium">
              {t(`settings.holidays.field.${HISTORY_FIELDS.includes(c.field) ? c.field : 'other'}`)}
            </span>
            {' · '}{c.changed_by_name ?? '—'} · <span className="text-fg"><DateTime value={c.changed_at} /></span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="whitespace-pre-wrap break-words line-through">{show(c, c.old_value)}</div>
            <div className="whitespace-pre-wrap break-words text-fg">{show(c, c.new_value)}</div>
          </div>
        </div>
      ))}
    </div>
  );
}
