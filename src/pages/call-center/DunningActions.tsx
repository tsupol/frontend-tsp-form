// Collector detail actions for round-2 (2026-07-26): change manual flag,
// log a promise-to-pay, reveal an iCloud password. Each is a small modal /
// inline control on the contract detail. Backend contract:
// UI_FEEDBACK/2026-07-26_DELIVERY_callcenter_flag_appt_chat_asset.md

import { useState, useEffect, useCallback } from 'react';
import { useMdmEnabled } from '../../hooks/useMdmEnabled';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Modal, Button, TextArea, Badge, Select, InputDatePicker, useSnackbarContext } from 'tsp-form';
import { Flag, XCircle, CheckCircle, Eye, EyeOff, ShieldAlert, Calendar, Keyboard, Send } from 'lucide-react';
import { ApiError } from '../../lib/api';
import { makeDatePickerFormat } from '../../lib/format';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import {
  AppointmentWhen, EMPTY_REMINDER, PromiseTimeField, ReminderFields, ReminderMark,
  reminderFromRow, reminderParams, resolveReminder, useAppointmentReminderRow, useRemindOptions,
  type ReminderValue,
} from '../../components/appointmentReminder';
import { translateApiError } from '../../lib/apiErrors';
import { ActionDoneView } from '../contracts/ActionDoneView';
import {
  AppointmentKindPicker, defaultKindCode, useAppointmentKinds, useAppointmentRefresh, useKindLabel,
} from '../contracts/appointmentKinds';
import {
  ccKeys, useFlagLevels, setManualFlag, logPromiseToPay, revealIcloudPassword, useActiveAppointment,
  tradeTargets, tradeOffer, flagTone,
  type FlagLevelRef, type IcloudRevealResult,
} from './callCenterApi';

function toLocalDateStr(d: Date | null): string {
  if (!d) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function flagLabel(t: (k: string, o?: Record<string, unknown>) => string, code: string): string {
  return t(`callCenter.flagLevel.${code}`, { defaultValue: '' }) || code;
}

// ── Change manual flag ─────────────────────────────────────────────────────────

/** Modal to set the manual flag. Raising = one tap. Lowering opens a required
 *  free-text reason field (≥10 chars, never a dropdown — anti-whitewash). */
export function FlagChangeModal({
  open, contractId, currentManual, onClose, onChanged,
}: {
  open: boolean;
  contractId: number;
  currentManual: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const { addSnackbar } = useSnackbarContext();
  const { data: levels } = useFlagLevels();
  const [target, setTarget] = useState<string>(currentManual);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) { setTarget(currentManual); setReason(''); setError(''); }
  }, [open, currentManual]);

  const rankOf = useCallback(
    (code: string) => levels?.find(l => l.code === code)?.severity_rank ?? 0,
    [levels],
  );
  const isLowering = rankOf(target) < rankOf(currentManual);
  const reasonTooShort = reason.trim().length < 10;
  const canSave = target !== currentManual && (!isLowering || !reasonTooShort) && !saving;

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await setManualFlag(contractId, target, isLowering ? reason.trim() : null);
      addSnackbar({
        message: <div className="alert alert-success"><CheckCircle size={18} /><span>{t('callCenter.flagChanged')}</span></div>,
        type: 'success', duration: 2500,
      });
      onChanged();
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        // BE forces a reason on a lower — surface the field.
        const key = err.messageKey || err.code || '';
        const translated = key ? t(key, { ns: 'apiErrors', defaultValue: '' }) : '';
        setError(translated || err.message || t('common.error'));
      } else {
        setError(t('common.error'));
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} maxWidth="26rem" width="100%">
      <div className="modal-header">
        <h2 className="modal-title inline-flex items-center gap-2"><Flag size={16} />{t('callCenter.changeFlag')}</h2>
        <button type="button" className="modal-close-btn" onClick={onClose}>×</button>
      </div>
      <div className="modal-content">
        <div className="form-grid gap-4">
          {/* Level picker — swatch + label so it's never colour-only */}
          <div className="flex flex-col gap-1.5">
            <label className="form-label">{t('callCenter.flagManual')}</label>
            <div className="flex flex-wrap gap-1.5">
              {(levels ?? []).map((lvl: FlagLevelRef) => {
                const selected = lvl.code === target;
                return (
                  <button
                    key={lvl.code}
                    type="button"
                    onClick={() => setTarget(lvl.code)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-sm cursor-pointer transition-colors ${
                      selected ? 'border-primary-fg bg-primary-soft' : 'border-line hover:bg-surface-hover'
                    }`}
                  >
                    <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: flagTone(lvl.code).fill }} />
                    {flagLabel(t, lvl.code)}
                  </button>
                );
              })}
            </div>
          </div>

          {isLowering && (
            <div className="flex flex-col gap-1.5">
              <label className="form-label">
                {t('callCenter.flagLowerReason')} <span className="text-danger-fg">*</span>
              </label>
              <TextArea
                className="w-full"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={t('callCenter.flagLowerReasonPlaceholder')}
                rows={3}
                autoFocus
              />
              <div className="text-xs text-subtle">
                {t('callCenter.flagLowerReasonHint', { count: reason.trim().length })}
              </div>
            </div>
          )}

          {error && <div className="alert alert-danger"><XCircle size={16} /><span>{error}</span></div>}
        </div>
      </div>
      <div className="modal-footer">
        <Button variant="ghost" onClick={onClose} disabled={saving}>{t('common.cancel')}</Button>
        <Button color="primary" onClick={save} disabled={!canSave}>{t('common.save')}</Button>
      </div>
    </Modal>
  );
}

// ── Promise to pay ─────────────────────────────────────────────────────────────

/** Modal to log a promise-to-pay: pick a date (no past dates), the appointment
 *  kind (mig 1941), optional note. Ends on its own done step. A reschedule (an
 *  appointment is already open) starts on that appointment's kind; a new one on the
 *  default kind. */
export function PromiseModal({
  open, contractId, contractCode, onClose, onSaved,
}: {
  open: boolean;
  contractId: number;
  contractCode?: string | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t, i18n } = useTranslation();
  const mdmEnabled = useMdmEnabled();
  const kindLabel = useKindLabel();
  const refreshAppointment = useAppointmentRefresh(contractId);
  const kindsQ = useAppointmentKinds(open);
  const activeQ = useActiveAppointment(contractId, open);
  const [view, setView] = useState<'form' | 'done'>('form');
  const [dateStr, setDateStr] = useState('');
  const [typingMode, setTypingMode] = useState(false);
  const [note, setNote] = useState('');
  const [kind, setKind] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [saved, setSaved] = useState<{
    date: string; time: string | null; kind: string | null; note: string; remindScope: string | null; remindTime: string | null;
  } | null>(null);
  const remindQ = useRemindOptions(contractId, open);
  const [reminder, setReminder] = useState<ReminderValue>(EMPTY_REMINDER);
  const [reminderStart, setReminderStart] = useState<ReminderValue | null>(null);

  useEffect(() => {
    if (open) {
      setView('form'); setDateStr(''); setNote(''); setError(''); setTypingMode(false);
      setKind(null); setSaved(null); setConfirmDiscard(false);
      setReminder(EMPTY_REMINDER); setReminderStart(null);
    }
  }, [open]);

  // Re-read on open; the starting kind waits for that fresh row.
  const { refetch: refetchActive } = activeQ;
  useEffect(() => { if (open) refetchActive(); }, [open, refetchActive]);
  const current = activeQ.data ?? null;
  const currentKnown = activeQ.isFetched && !activeQ.isFetching;
  useEffect(() => {
    if (!open || kind !== null || !currentKnown || !kindsQ.data) return;
    setKind(current?.appointment_kind ?? defaultKindCode(kindsQ.data));
  }, [open, kind, currentKnown, kindsQ.data, current?.appointment_kind]);
  const kindToSend = kind ?? current?.appointment_kind ?? null;
  const kindReady = kind !== null || kindsQ.isError || activeQ.isError;

  // A new promise replaces the open appointment: start on its own time + reminder
  // (NOTICE 1981 §3) and always send what is shown, or the DB drops the old reminder.
  const priorQ = useAppointmentReminderRow(current?.appointment_id, open && view === 'form');
  const priorKnown = (currentKnown && !current) || (priorQ.isFetched && !priorQ.isFetching) || priorQ.isError || activeQ.isError;
  useEffect(() => {
    // Waits for the fresh active-appointment read too: a cached row could start
    // the window on the previous appointment's reminder (or none).
    if (!open || reminderStart !== null || (!currentKnown && !activeQ.isError) || !priorKnown
      || (!remindQ.data && !remindQ.isError)) return;
    const start = current && priorQ.data?.status === 'ACTIVE' ? reminderFromRow(priorQ.data, remindQ.data) : EMPTY_REMINDER;
    setReminder(start);
    setReminderStart(start);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, reminderStart, priorKnown, remindQ.data, remindQ.isError, priorQ.data]);
  const resolved = resolveReminder(reminder, remindQ.data, dateStr);
  const reminderReady = reminderStart !== null;

  const todayStr = toLocalDateStr(new Date());
  const canSave = !!dateStr && dateStr >= todayStr && kindReady && reminderReady
    && resolved.promiseTimeOk && (resolved.valid || !remindQ.data) && !saving;
  const dirty = view === 'form' && (!!dateStr || note.trim() !== ''
    || (reminderStart !== null && JSON.stringify(reminder) !== JSON.stringify(reminderStart)));
  const handleClose = () => { if (dirty && !saving) setConfirmDiscard(true); else onClose(); };

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const res = await logPromiseToPay({
        contractId, promiseDate: dateStr, note: note.trim() || null, kind: kindToSend,
        reminder: remindQ.data ? reminderParams(resolved)
          : resolved.promiseTime ? { p_promise_time: resolved.promiseTime } : undefined,
      });
      const a = res?.appointment;
      setSaved({
        date: dateStr, time: a?.promise_time ?? null, kind: a?.kind_code ?? kindToSend, note: note.trim(),
        remindScope: a?.remind_scope ?? null, remindTime: a?.remind_time ?? null,
      });
      setView('done');
      refreshAppointment();
      onSaved();
    } catch (err) {
      if (err instanceof ApiError) {
        setError(translateApiError(err, t) || err.message || t('common.error'));
      } else {
        setError(t('common.error'));
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={handleClose} maxWidth="28rem" width="100%">
      <div className="modal-header">
        <h2 className="modal-title inline-flex items-center gap-2"><Calendar size={16} />{t('callCenter.logPromise')}</h2>
        <button type="button" className="modal-close-btn" onClick={handleClose}>×</button>
      </div>
      {view === 'form' ? (
        <>
          <div className="modal-content">
            {current && (
              <div className="mb-4 px-3 py-2.5 rounded-md bg-surface border border-line text-xs text-subtle">
                {t('contract.appointment_current')}: <AppointmentWhen date={current.appointment_date} time={current.appointment_time} />
                {mdmEnabled && current.appointment_kind && <> · {kindLabel(current.appointment_kind)}</>}
              </div>
            )}
            <div className="form-grid gap-4">
              <div className="flex flex-col gap-1.5">
                <label className="form-label">{t('callCenter.promiseDate')}</label>
                <InputDatePicker
                  value={dateStr ? new Date(dateStr + 'T00:00:00') : null}
                  onChange={(v) => setDateStr(toLocalDateStr(v))}
                  datePickerProps={{ minDate: new Date(todayStr + 'T00:00:00') }}
                  endIcon={<Keyboard size={16} />}
                  onEndIconClick={() => setTypingMode(m => !m)}
                  typingMode={typingMode}
                  onTypingModeChange={setTypingMode}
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
                    return d;
                  }}
                  dateFormat={makeDatePickerFormat(i18n.language)}
                  locale={i18n.language}
                  calendar="gregorian"
                />
              </div>
              <PromiseTimeField
                value={reminderReady ? resolved.promiseTime : null}
                onChange={(v) => setReminder(r => ({ ...r, promiseTime: v }))}
                times={resolved.promiseTimes}
                step={resolved.step}
                disabled={!reminderReady}
              />
              {mdmEnabled && kindsQ.data && kindsQ.data.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <label className="form-label">{t('contract.appointmentKind.label')}</label>
                  <AppointmentKindPicker kinds={kindsQ.data} value={kind} onChange={setKind} />
                </div>
              )}
              <ReminderFields
                value={reminder}
                onChange={setReminder}
                options={reminderReady ? remindQ.data : undefined}
                optionsError={remindQ.isError}
                resolved={resolved}
                promiseTime={resolved.promiseTime}
              />
              <div className="flex flex-col gap-1.5">
                <label className="form-label">{t('callCenter.promiseNote')}</label>
                <TextArea
                  className="w-full"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder={t('callCenter.promiseNotePlaceholder')}
                  rows={2}
                />
              </div>
              <div className="text-xs text-subtle">{t('callCenter.promiseSuppressesHint')}</div>
            </div>
          </div>
          <ModalErrorBand message={error} onDismiss={() => setError('')} />
          <div className="modal-footer">
            <Button variant="ghost" onClick={handleClose} disabled={saving}>{t('common.cancel')}</Button>
            <Button color="primary" onClick={save} disabled={!canSave}>{t('callCenter.logPromise')}</Button>
          </div>
        </>
      ) : saved && (
        <ActionDoneView
          headline={t('callCenter.promiseSaved')}
          contractCode={contractCode ?? ''}
          detailRows={[
            { label: t('callCenter.promiseDate'), value: <AppointmentWhen date={saved.date} time={saved.time} /> },
            ...(saved.remindScope ? [{ label: t('appointmentReminder.label'), value: <ReminderMark scope={saved.remindScope} remindTime={saved.remindTime} long /> }] : []),
            ...(mdmEnabled && saved.kind ? [{ label: t('contract.appointmentKind.label'), value: kindLabel(saved.kind) }] : []),
            ...(saved.note ? [{ label: t('callCenter.promiseNote'), value: saved.note }] : []),
          ]}
          onClose={onClose}
        />
      )}

      <Modal open={confirmDiscard} onClose={() => setConfirmDiscard(false)} maxWidth="24rem" width="100%">
        <div className="modal-header"><h2 className="modal-title">{t('common.unsavedChanges')}</h2></div>
        <div className="modal-content"><p>{t('common.unsavedChangesMessage')}</p></div>
        <div className="modal-footer">
          <Button variant="ghost" onClick={() => setConfirmDiscard(false)}>{t('common.cancel')}</Button>
          <Button color="danger" onClick={() => { setConfirmDiscard(false); onClose(); }}>{t('common.discard')}</Button>
        </div>
      </Modal>
    </Modal>
  );
}

// ── iCloud reveal ──────────────────────────────────────────────────────────────

const REVEAL_SECONDS = 15;

/** Inline reveal control for an iCloud pool-account password. Shows the password
 *  for 15s (visible countdown) then auto-hides; a Hide button hides it early.
 *  Never cached, never copied, never in a table. Every reveal is audited. */
export function IcloudRevealButton({ accountId }: { accountId: number }) {
  const { t } = useTranslation();
  const [result, setResult] = useState<IcloudRevealResult | null>(null);
  const [remaining, setRemaining] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Countdown; clears the password when it hits 0.
  useEffect(() => {
    if (!result || remaining <= 0) return;
    const id = setTimeout(() => setRemaining(r => r - 1), 1000);
    return () => clearTimeout(id);
  }, [result, remaining]);

  useEffect(() => {
    if (result && remaining <= 0) setResult(null);
  }, [result, remaining]);

  const reveal = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await revealIcloudPassword(accountId);
      setResult(res);
      setRemaining(REVEAL_SECONDS);
    } catch (err) {
      if (err instanceof ApiError) {
        const key = err.messageKey || err.code || '';
        const translated = key ? t(key, { ns: 'apiErrors', defaultValue: '' }) : '';
        setError(translated || err.message || t('common.error'));
      } else {
        setError(t('common.error'));
      }
    } finally {
      setLoading(false);
    }
  };

  const hide = () => { setResult(null); setRemaining(0); };

  return (
    <div className="flex flex-col gap-1.5">
      {result ? (
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-mono text-sm px-2 py-1 rounded bg-surface border border-line select-all">
            {result.password}
          </span>
          <Badge size="sm" color="default">{t('callCenter.icloudHidesIn', { n: remaining })}</Badge>
          <Button variant="ghost" size="sm" startIcon={<EyeOff size={14} />} onClick={hide}>
            {t('callCenter.icloudHide')}
          </Button>
        </div>
      ) : (
        <Button variant="outline" size="sm" startIcon={<Eye size={14} />} onClick={reveal} disabled={loading}>
          {loading ? t('common.loading') : t('callCenter.icloudReveal')}
        </Button>
      )}
      <div className="text-xs text-subtle inline-flex items-center gap-1">
        <ShieldAlert size={12} className="shrink-0" />{t('callCenter.icloudAuditNote')}
      </div>
      {error && <div className="alert alert-danger"><XCircle size={16} /><span>{error}</span></div>}
    </div>
  );
}

// ── Transfer a contract to a peer (from the row) ────────────────────────────────

/** Offer this contract to another collector (trade), scoped to one contract so
 *  it can be launched straight from the book row — no contract picker. The
 *  contract stays with us until the recipient accepts. */
export function RowTransferModal({
  open, contractId, contractCode, onClose, onOffered,
}: {
  open: boolean;
  contractId: number;
  contractCode: string;
  onClose: () => void;
  onOffered: () => void;
}) {
  const { t } = useTranslation();
  const [toUserId, setToUserId] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const targets = useQuery({
    queryKey: ccKeys.tradeTargets,
    queryFn: tradeTargets,
    enabled: open,
    staleTime: 5 * 60 * 1000,
  });

  useEffect(() => {
    if (open) { setToUserId(''); setNote(''); setError(''); setSubmitting(false); }
  }, [open]);

  const targetOptions = (targets.data ?? [])
    .filter(tt => tt.is_active)
    .map(tt => {
      const name = tt.full_name?.trim();
      return { value: String(tt.user_id), label: name ? `${name} · ${tt.username}` : tt.username };
    });

  const submit = async () => {
    if (!toUserId) { setError(t('callCenter.transfer.offerMissing')); return; }
    setSubmitting(true);
    setError('');
    try {
      await tradeOffer(contractId, parseInt(toUserId, 10), note.trim() || null);
      onOffered();
      onClose();
    } catch (err) {
      if (err instanceof ApiError) {
        const key = err.messageKey || err.code || '';
        const translated = key ? t(key, { ns: 'apiErrors', defaultValue: '' }) : '';
        setError(translated || err.message || t('common.error'));
      } else {
        setError(t('common.error'));
      }
      setSubmitting(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} maxWidth="28rem" width="100%">
      <div className="modal-header">
        <h2 className="modal-title inline-flex items-center gap-2"><Send size={16} />{t('callCenter.transfer.offerTitle')}</h2>
        <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Close">×</button>
      </div>
      <div className="modal-content">
        <div className="px-3 py-2.5 rounded-md bg-surface border border-line mb-4">
          <div className="font-medium text-sm">{contractCode}</div>
        </div>
        {targets.data && targetOptions.length === 0 && (
          <div className="alert alert-warning mb-3"><XCircle size={16} /><span>{t('callCenter.transfer.noTargets')}</span></div>
        )}
        <div className="form-grid gap-4">
          <div className="flex flex-col gap-1.5">
            <label className="form-label">{t('callCenter.transfer.recipientLabel')} *</label>
            <Select
              options={targetOptions}
              value={toUserId || null}
              onChange={v => setToUserId((v as string) || '')}
              placeholder={t('callCenter.transfer.recipientPlaceholder')}
              searchable
              showChevron
              disabled={targets.isLoading || targetOptions.length === 0}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="form-label">{t('callCenter.transfer.noteLabel')}</label>
            <TextArea
              className="w-full"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t('callCenter.transfer.notePlaceholder')}
              rows={2}
            />
          </div>
          {error && <div className="alert alert-danger"><XCircle size={16} /><span>{error}</span></div>}
        </div>
      </div>
      <div className="modal-footer">
        <Button variant="ghost" onClick={onClose} disabled={submitting}>{t('common.cancel')}</Button>
        <Button color="primary" onClick={submit} disabled={submitting || !toUserId}>
          {t('callCenter.transfer.offerConfirm')}
        </Button>
      </div>
    </Modal>
  );
}
