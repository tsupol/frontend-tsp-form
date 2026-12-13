// The one form that records a contact (ops_log_dunning_action): pick the kind,
// pick the result, write what was said, save. Used by the contact panel (contract
// tab + chat, IMPLEMENT 2026-12-12 contact_log_tab_and_chat_button_1967), the
// dunning-queue panel and the call-center detail — so all three offer the same
// 7 kinds with the same rules.
//
// - Kinds: the 7 below, in this order, kept only if v_ref_dunning_event_type lists
//   them for staff. Promise-to-pay, Lost Mode and repo work have their own buttons
//   (PIN, device lock) and are never offered here (WO §5).
// - Results: v_ref_dunning_result for the picked kind. A kind with results needs one.
// - The note box is always shown. OTHER_CHANNEL and NOTE must have text: without it
//   nobody knows which channel or what about (WO §3.3, our pick; the DB allows none).
// - Saved entries can't be edited or deleted — a wrong one is corrected by a new NOTE.
// - `withReminder` (the contact panel only — the dunning queue and call center don't
//   pass it): a "remind me" tick that opens the reminder fields. Save logs first, then
//   sets the reminder with p_source_log_id = the new log_id (WO 2026-12-13
//   staff_personal_reminder_1992 §4.1). Log saved but reminder refused → the form
//   stays with the reminder error and its button sets the reminder only; the contact
//   is never logged twice.

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Button, LabeledCheckbox, TextArea, useSnackbarContext } from 'tsp-form';
import { CheckCircle, XCircle } from 'lucide-react';
import { ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { ccKeys, logDunningAction, useActionResults, useActorEventTypes, type LogActionResult } from './callCenterApi';
import { reminderErrorText, useReminderActions, useStaffReminderOptions } from '../staff-reminder/staffReminderApi';
import { ReminderFields } from '../staff-reminder/ReminderFields';
import { draftProblem, emptyDraft, resolveWhen, type ReminderDraft } from '../staff-reminder/reminderTime';

export const CONTACT_EVENTS = ['CALL', 'TOLD_REFERENCE', 'FIELD_VISIT', 'FACEBOOK', 'LINE', 'OTHER_CHANNEL', 'NOTE'] as const;
export type ContactEvent = typeof CONTACT_EVENTS[number];

/** Kinds whose entry means nothing without words. */
const NOTE_REQUIRED = new Set<string>(['OTHER_CHANNEL', 'NOTE']);

/** Results that mean the customer (or their reference) was reached. */
const REACHED = new Set(['REACHED_WILL_PAY', 'REACHED', 'MET', 'REPLIED']);

export function ContactLogForm({
  contractId, event: eventProp, setEvent: setEventProp, onSaved, onWillPay, onCancel, autoFocusNote, onDirtyChange, withReminder = false,
}: {
  contractId: number;
  /** Controlled kind — the queue panel sets it when a number is dialled. */
  event?: ContactEvent;
  setEvent?: (e: ContactEvent) => void;
  onSaved?: (res: LogActionResult) => void;
  /** Called after saving a "reached, will pay" call — the queue opens the promise window. */
  onWillPay?: () => void;
  /** Shows a Cancel button beside Save. */
  onCancel?: () => void;
  autoFocusNote?: boolean;
  /** Something typed or picked and not saved — for a host window that asks before closing. */
  onDirtyChange?: (dirty: boolean) => void;
  /** Offer "remind me to contact again" with the entry (contact panel only). */
  withReminder?: boolean;
}) {
  const { t } = useTranslation();
  const { addSnackbar } = useSnackbarContext();
  const queryClient = useQueryClient();
  const [ownEvent, setOwnEvent] = useState<ContactEvent>('CALL');
  const event = eventProp ?? ownEvent;
  const setEvent = setEventProp ?? setOwnEvent;
  const { data: eventTypes } = useActorEventTypes();
  const { data: results } = useActionResults(event);
  const [result, setResult] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The reminder that rides with the entry (withReminder only).
  const [remind, setRemind] = useState(false);
  const remindOptionsQ = useStaffReminderOptions(withReminder && remind);
  const [draft, setDraft] = useState<ReminderDraft>(() => emptyDraft(undefined));
  // Logged, but the reminder was refused: the entry is in — only the reminder is left.
  const [loggedRes, setLoggedRes] = useState<LogActionResult | null>(null);
  const reminderActions = useReminderActions();
  useEffect(() => {
    if (remindOptionsQ.data && draft.kind === null) setDraft(d => ({ ...d, kind: emptyDraft(remindOptionsQ.data).kind }));
  }, [remindOptionsQ.data, draft.kind]);
  const resetReminder = () => { setRemind(false); setDraft(emptyDraft(remindOptionsQ.data)); setLoggedRes(null); };

  useEffect(() => { setResult(''); setError(null); }, [event]);
  useEffect(() => {
    setResult(''); setNote(''); setError(null);
    setRemind(false); setDraft(d => ({ ...d, note: '', when: { quick: null, date: null, time: null } })); setLoggedRes(null);
  }, [contractId]);
  const reminderDirty = remind && (draft.when.quick !== null || !!draft.note.trim());
  const dirty = !!note.trim() || !!result || reminderDirty || !!loggedRes;
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  // Only kinds the backend lists as active for staff are offered.
  const allowed = new Set((eventTypes ?? []).map(e => e.code));
  const events = CONTACT_EVENTS.filter(e => !eventTypes || allowed.has(e));
  const needsResult = (results ?? []).length > 0;
  const needsNote = NOTE_REQUIRED.has(event);
  const reminderOk = !remind || (!remindOptionsQ.isError && draftProblem(draft, remindOptionsQ.data) === null);
  const canSave = !saving && reminderOk && (!!loggedRes || ((!needsResult || !!result) && (!needsNote || !!note.trim())));

  /** Set the reminder for a saved entry. True = done (or nothing to set). */
  const setReminderFor = async (res: LogActionResult): Promise<boolean> => {
    const { iso } = resolveWhen(draft.when, remindOptionsQ.data?.max_days_ahead);
    if (!remind || !iso) return true;
    try {
      await reminderActions.create({ contractId, remindAt: iso, kind: draft.kind, note: draft.note, sourceLogId: res.log_id });
      return true;
    } catch (err) {
      setLoggedRes(res);
      setResult('');
      setNote('');
      setError(t('staffReminder.logSavedReminderFailed', { reason: reminderErrorText(err, t) }));
      return false;
    }
  };

  const finish = (res: LogActionResult, willPay: boolean, reminded: boolean) => {
    addSnackbar({
      message: <div className="alert alert-success"><CheckCircle size={16} /><span>{reminded ? t('staffReminder.logAndReminderSaved') : t('callCenter.logSaved')}</span></div>,
      type: 'success', duration: 2000,
    });
    setResult('');
    setNote('');
    resetReminder();
    onSaved?.(res);
    if (willPay) onWillPay?.();
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    // The entry is already in; only the reminder is left to set.
    if (loggedRes) {
      const ok = await setReminderFor(loggedRes);
      setSaving(false);
      if (ok) finish(loggedRes, false, true);
      return;
    }
    try {
      const res = await logDunningAction({ contractId, event, resultCode: needsResult ? result : null, note: note.trim() || null });
      queryClient.invalidateQueries({ queryKey: ccKeys.timeline(contractId) });
      queryClient.invalidateQueries({ queryKey: ccKeys.bookRow(contractId) });
      queryClient.invalidateQueries({ queryKey: ['cc', 'book'] });
      const willPay = result === 'REACHED_WILL_PAY';
      if (!(await setReminderFor(res))) return;
      finish(res, willPay, remind);
    } catch (err) {
      // The two refusals this form meets get a sentence about logging a contact,
      // not the generic one of their code (WO §3.4).
      const code = err instanceof ApiError ? err.code : '';
      setError(
        code === 'OPS.AUTH.NOT_CONTRACT_OWNER' ? t('contactLog.errNotOwner')
          : code === 'SALE.STATE.CONTRACT_NOT_ACTIVE' ? t('contactLog.errNotActive')
            : translateApiError(err, t),
      );
    } finally {
      setSaving(false);
    }
  };

  const logFields = (
    <>
      <div className="form-label mb-0">{t('contactLog.kindLabel')}</div>
      <div className="flex items-center gap-1.5 flex-wrap">
        {events.map(e => (
          <Button
            key={e}
            size="sm"
            variant={event === e ? 'solid' : 'outline'}
            color={event === e ? 'primary' : 'default'}
            aria-pressed={event === e}
            onClick={() => setEvent(e)}
          >
            {t(`callCenter.event.${e}`, { defaultValue: e })}
          </Button>
        ))}
      </div>
      {needsResult && (
        <>
        {/* A second group, not a wrap of the first: one result per log (radio-like). */}
        <div className="form-label mb-0 mt-1">{t('contactLog.resultLabel')}</div>
        <div className="flex items-center gap-1.5 flex-wrap">
          {(results ?? []).map(r => {
            const good = REACHED.has(r.result_code);
            return (
              <Button
                key={r.result_code}
                size="sm"
                variant={result === r.result_code ? 'solid' : 'outline'}
                color={result === r.result_code ? (good ? 'success' : 'primary') : 'default'}
                aria-pressed={result === r.result_code}
                onClick={() => setResult(cur => (cur === r.result_code ? '' : r.result_code))}
              >
                {t(`callCenter.result_code.${r.result_code}`, { defaultValue: r.result_code })}
              </Button>
            );
          })}
        </div>
        </>
      )}
      <TextArea
        className="w-full"
        rows={2}
        value={note}
        autoFocus={autoFocusNote}
        onChange={(e) => setNote(e.target.value)}
        placeholder={needsNote ? t(`contactLog.notePlaceholder_${event}`) : t('callCenter.notePlaceholder')}
      />
    </>
  );

  return (
    <section className="flex flex-col gap-2 p-2.5 border border-line rounded-lg bg-surface" data-quicklog data-contact-log-form>
      {loggedRes ? (
        <div className="alert alert-success" data-testid="contact-log-saved-reminder-left">
          <CheckCircle size={16} /><span>{t('staffReminder.logSavedOnly')}</span>
        </div>
      ) : logFields}
      {withReminder && (
        <div className="flex flex-col gap-2 pt-1" data-testid="contact-log-remind">
          <LabeledCheckbox
            label={t('staffReminder.tick')}
            checked={remind}
            disabled={saving || !!loggedRes}
            onChange={(e) => setRemind(e.target.checked)}
          />
          {remind && (
            remindOptionsQ.isError
              ? <div className="alert alert-warning"><span>{t('staffReminder.optionsFailed')}</span></div>
              : <div className="pl-6"><ReminderFields value={draft} onChange={setDraft} options={remindOptionsQ.data} disabled={saving} /></div>
          )}
        </div>
      )}
      {/* Right above the save button, so it is never out of view. */}
      {error && <div className="alert alert-danger"><XCircle size={16} /><span>{error}</span></div>}
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-subtler">
          {loggedRes ? ''
            : result === 'REACHED_WILL_PAY' && onWillPay ? t('dunningQueue.willPayHint')
              : needsNote && !note.trim() ? t('contactLog.noteRequired') : ''}
        </span>
        <div className="flex items-center gap-2">
          {loggedRes ? (
            // The entry is in: leaving without the reminder is a choice, not a cancel.
            <Button size="sm" variant="outline" onClick={() => { setError(null); finish(loggedRes, false, false); }} disabled={saving}>
              {t('staffReminder.skipReminder')}
            </Button>
          ) : onCancel && (
            <Button size="sm" variant="outline" onClick={onCancel} disabled={saving}>{t('common.cancel')}</Button>
          )}
          <Button size="sm" color="primary" disabled={!canSave} onClick={save} data-testid="contact-log-save">
            {saving ? t('callCenter.logging') : loggedRes ? t('staffReminder.createSubmit') : t('dunningQueue.saveLog')}
          </Button>
        </div>
      </div>
    </section>
  );
}
