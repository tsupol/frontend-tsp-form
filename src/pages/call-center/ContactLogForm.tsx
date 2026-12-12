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

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Button, TextArea, useSnackbarContext } from 'tsp-form';
import { CheckCircle, XCircle } from 'lucide-react';
import { ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { ccKeys, logDunningAction, useActionResults, useActorEventTypes, type LogActionResult } from './callCenterApi';

export const CONTACT_EVENTS = ['CALL', 'TOLD_REFERENCE', 'FIELD_VISIT', 'FACEBOOK', 'LINE', 'OTHER_CHANNEL', 'NOTE'] as const;
export type ContactEvent = typeof CONTACT_EVENTS[number];

/** Kinds whose entry means nothing without words. */
const NOTE_REQUIRED = new Set<string>(['OTHER_CHANNEL', 'NOTE']);

/** Results that mean the customer (or their reference) was reached. */
const REACHED = new Set(['REACHED_WILL_PAY', 'REACHED', 'MET', 'REPLIED']);

export function ContactLogForm({
  contractId, event: eventProp, setEvent: setEventProp, onSaved, onWillPay, onCancel, autoFocusNote, onDirtyChange,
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

  useEffect(() => { setResult(''); setError(null); }, [event]);
  useEffect(() => { setResult(''); setNote(''); setError(null); }, [contractId]);
  const dirty = !!note.trim() || !!result;
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  // Only kinds the backend lists as active for staff are offered.
  const allowed = new Set((eventTypes ?? []).map(e => e.code));
  const events = CONTACT_EVENTS.filter(e => !eventTypes || allowed.has(e));
  const needsResult = (results ?? []).length > 0;
  const needsNote = NOTE_REQUIRED.has(event);
  const canSave = !saving && (!needsResult || !!result) && (!needsNote || !!note.trim());

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await logDunningAction({ contractId, event, resultCode: needsResult ? result : null, note: note.trim() || null });
      queryClient.invalidateQueries({ queryKey: ccKeys.timeline(contractId) });
      queryClient.invalidateQueries({ queryKey: ccKeys.bookRow(contractId) });
      queryClient.invalidateQueries({ queryKey: ['cc', 'book'] });
      addSnackbar({
        message: <div className="alert alert-success"><CheckCircle size={16} /><span>{t('callCenter.logSaved')}</span></div>,
        type: 'success', duration: 2000,
      });
      const willPay = result === 'REACHED_WILL_PAY';
      setResult('');
      setNote('');
      onSaved?.(res);
      if (willPay) onWillPay?.();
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

  return (
    <section className="flex flex-col gap-2 p-2.5 border border-line rounded-lg bg-surface" data-quicklog data-contact-log-form>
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
      {/* Right above the save button, so it is never out of view. */}
      {error && <div className="alert alert-danger"><XCircle size={16} /><span>{error}</span></div>}
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-subtler">
          {result === 'REACHED_WILL_PAY' && onWillPay ? t('dunningQueue.willPayHint')
            : needsNote && !note.trim() ? t('contactLog.noteRequired') : ''}
        </span>
        <div className="flex items-center gap-2">
          {onCancel && (
            <Button size="sm" variant="outline" onClick={onCancel} disabled={saving}>{t('common.cancel')}</Button>
          )}
          <Button size="sm" color="primary" disabled={!canSave} onClick={save}>
            {saving ? t('callCenter.logging') : t('dunningQueue.saveLog')}
          </Button>
        </div>
      </div>
    </section>
  );
}
