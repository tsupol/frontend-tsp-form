import { useState, useEffect } from 'react';
import { useMdmEnabled } from '../../hooks/useMdmEnabled';
import { useTranslation } from 'react-i18next';
import { useQuery, useMutation } from '@tanstack/react-query';
import { Button, Modal, TextArea, InputDatePicker } from 'tsp-form';
import { Keyboard } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { makeDatePickerFormat } from '../../lib/format';
import { DateTime } from '../../components/DateTime';
import { BranchPinInput } from '../../components/BranchPinInput';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { ActionDoneView } from './ActionDoneView';
import { useContractInvalidate } from './useContractInvalidate';
import { translateApiError } from '../../lib/apiErrors';
import {
  AppointmentKindPicker, defaultKindCode, useAppointmentKinds, useAppointmentRefresh, useKindLabel,
} from './appointmentKinds';
import {
  AppointmentWhen, EMPTY_REMINDER, PromiseTimeField, ReminderFields, ReminderMark,
  reminderFromRow, reminderParams, resolveReminder, useAppointmentReminderRow, useRemindOptions,
  type ReminderValue,
} from '../../components/appointmentReminder';

// Backend RPCs (spec UI 50; mig 1844 — PIN only when the evaluator says so):
//   fn_contract_appointment_create(p_contract_id, p_promise_date, p_note?, p_pin?)
//     — also "reschedule": the DB cancels the open appointment itself.
//   fn_contract_appointment_cancel(p_appointment_id, p_note?, p_pin?)
// Shared by the contract page and the chat appointment button (IMPLEMENT
// 2026-12-01 chat_appointment_button).
// Kinds (IMPLEMENT 2026-12-11 appointment_kind_no_wallpaper, mig 1941/1942):
//   fn_contract_appointment_create(..., p_kind?) — none sent = the DB's default.
//   fn_contract_appointment_set_kind(p_appointment_id, p_kind, p_pin?) — switch the
//     kind of the ACTIVE appointment (AppointmentSetKindModal).
// Time + reminder (IMPLEMENT 2026-12-12 appointment_time_and_reminder, mig 1969–1982):
//   fn_contract_appointment_create(..., p_promise_time?, p_remind_scope, p_remind_time?)
//     — the reminder fields live in components/appointmentReminder.tsx. A reschedule
//     starts on the replaced appointment's own time + reminder (v_contract_appointments)
//     and always sends what the window shows: the DB drops the old reminder otherwise.
//   fn_contract_appointment_set_reminder(p_appointment_id, p_remind_scope, p_remind_time?, p_pin?)
//     — change only the reminder of the ACTIVE appointment (AppointmentSetReminderModal).

interface ContractAppointment {
  id: number;
  contract_id: number;
  installment_id: number | null;
  promise_date: string;
  status: string;
  note: string | null;
  created_at: string;
  kind_code?: string | null;
}

/** The open appointment as the chat passes it in (v_contract_active_appointment). */
export interface OpenAppointment {
  appointment_id: number;
  appointment_date: string;
  appointment_note: string | null;
  appointment_kind?: string | null;
  /** HH:MM, null = untimed (mig 1981a). */
  appointment_time?: string | null;
}

/** The contract's open appointment, read when the caller did not pass one. */
function useLookedUpOpenAppointment(contractId: number, enabled: boolean) {
  return useQuery({
    queryKey: ['contract-appointment-open', contractId],
    queryFn: async () => {
      const rows = await apiClient.get<OpenAppointment[]>(
        `/v_contract_active_appointment?contract_id=eq.${contractId}`,
      );
      return rows[0] ?? null;
    },
    enabled,
    staleTime: 0,
  });
}

function toLocalDateStr(d: Date | null): string {
  if (!d) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The sentence for a failed create / cancel. A staff member who may see the chat
 *  but not book on the contract gets "no permission for this contract", never the
 *  catalogue's branch wording or a raw code. */
function appointmentErrorText(err: unknown, t: ReturnType<typeof useTranslation>['t']): string {
  if (err instanceof ApiError) {
    if (err.code === 'SALE.AUTH.PERMISSION_DENIED') return t('contract.appointment_noPermission');
    return translateApiError(err, t) || err.message;
  }
  return err instanceof Error ? err.message : String(err);
}

type PinMode = 'loading' | 'none' | 'required' | 'optional';

/**
 * Whether this person must type the shop PIN — `pin_required` of the button in
 * fn_contract_available_actions (mig 1844: fund staff book without one). Read only
 * while the window is open; same query key as the contract page's action footer,
 * so there it is already loaded. Can't tell (failed / no such action) → the box is
 * shown but not required and the RPC decides; PIN_REQUIRED from the RPC turns it
 * required. Never decided from role or company type here.
 */
function useAppointmentPin(contractId: number, actionCode: 'APPOINTMENT_CREATE' | 'APPOINTMENT_CANCEL' | 'APPOINTMENT_SET_KIND' | 'APPOINTMENT_SET_REMINDER', open: boolean) {
  const q = useQuery({
    queryKey: ['contract-actions', contractId],
    queryFn: () => apiClient.rpc<{ actions?: { action_code: string; pin_required: boolean }[] }>(
      'fn_contract_available_actions', { p_contract_id: contractId },
    ),
    enabled: open,
    staleTime: 30 * 1000,
  });
  const [forced, setForced] = useState(false);
  useEffect(() => { if (open) setForced(false); }, [open]);

  let mode: PinMode;
  if (forced) mode = 'required';
  else if (q.isError) mode = 'optional';
  else if (!q.data) mode = 'loading';
  else {
    const row = q.data.actions?.find(a => a.action_code === actionCode);
    mode = !row ? 'optional' : row.pin_required ? 'required' : 'none';
  }
  return { mode, forcePin: () => setForced(true) };
}

function pinOk(mode: PinMode, pin: string) {
  if (mode === 'loading') return false;
  if (mode === 'none') return true;
  if (mode === 'required') return pin.length === 6;
  return pin.length === 0 || pin.length === 6;
}

export function AppointmentCreateModal({
  open, onClose, onSuccess, contractId, contractCode, current,
}: {
  open: boolean;
  onClose: () => void;
  /** Refresh whatever shows the appointment. The window stays open on its done step. */
  onSuccess: () => void;
  contractId: number;
  /** Shown in the record box and under the done headline. */
  contractCode?: string | null;
  /** Set = reschedule: same RPC, the DB replaces this open appointment.
   *  null = the caller knows there is none; left out = this window looks it up
   *  (the contract page's action footer). */
  current?: OpenAppointment | null;
}) {
  const { t, i18n } = useTranslation();
  const mdmEnabled = useMdmEnabled();
  const kindLabel = useKindLabel();
  const refreshAll = useAppointmentRefresh(contractId);
  const kindsQ = useAppointmentKinds(open);
  const lookup = useLookedUpOpenAppointment(contractId, open && current === undefined);
  const openAppt = current !== undefined ? current : (lookup.data ?? null);
  // Known only once a fresh read is in: a cached row may carry the kind from
  // before a switch made elsewhere.
  const openKnown = current !== undefined || (lookup.isFetched && !lookup.isFetching);
  const [kind, setKind] = useState<string | null>(null);
  const [view, setView] = useState<'form' | 'done'>('form');
  const [promiseDate, setPromiseDate] = useState<Date | null>(null);
  const [note, setNote] = useState('');
  const [pin, setPin] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [error, setError] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [saved, setSaved] = useState<{
    date: string; time: string | null; note: string; kind: string | null; remindScope: string | null; remindTime: string | null;
  } | null>(null);
  const { mode: pinMode, forcePin } = useAppointmentPin(contractId, 'APPOINTMENT_CREATE', open);
  const remindQ = useRemindOptions(contractId, open);
  const priorQ = useAppointmentReminderRow(openAppt?.appointment_id, open && view === 'form');
  const [reminder, setReminder] = useState<ReminderValue>(EMPTY_REMINDER);
  const [reminderStart, setReminderStart] = useState<ReminderValue | null>(null);
  // Fixed when the window opens: after a save the caller re-reads the appointment,
  // and a fresh booking must not turn into "rescheduled" on its done step.
  const [reschedule, setReschedule] = useState(!!current);

  // The calendar starts today (mig 1916: a same-day promise is allowed; earlier days
  // are rejected). The 14-day ceiling is left to the DB, whose answer names the last
  // allowed day. Not recomputed while open: past midnight the DB's error says so.
  const today = (() => {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  })();

  useEffect(() => {
    if (open) {
      setView('form');
      setPromiseDate(null);
      setNote('');
      setPin('');
      setIsTyping(false);
      setError('');
      setConfirmDiscard(false);
      setSaved(null);
      setReschedule(!!current);
      setKind(null);
      setReminder(EMPTY_REMINDER);
      setReminderStart(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Starting time + reminder: a reschedule carries the replaced appointment's own
  // (NOTICE 1981 §3); a new one starts empty (defaults from the options). Waits for
  // a fresh row, so a save can't go out on defaults and drop the old reminder.
  const priorKnown = !openAppt || (priorQ.isFetched && !priorQ.isFetching) || priorQ.isError;
  useEffect(() => {
    if (!open || reminderStart !== null || !openKnown || !priorKnown || (!remindQ.data && !remindQ.isError)) return;
    const start = openAppt && priorQ.data?.status === 'ACTIVE' ? reminderFromRow(priorQ.data, remindQ.data) : EMPTY_REMINDER;
    setReminder(start);
    setReminderStart(start);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, reminderStart, openKnown, priorKnown, remindQ.data, remindQ.isError, priorQ.data]);
  const dateStr = toLocalDateStr(promiseDate);
  const resolved = resolveReminder(reminder, remindQ.data, dateStr);
  const reminderReady = reminderStart !== null;

  // The open appointment looked up here decides reschedule too — while the form
  // is up only, so a fresh booking stays "booked" on its done step.
  useEffect(() => {
    if (open && view === 'form' && current === undefined && openKnown) setReschedule(!!openAppt);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, openKnown, openAppt?.appointment_id]);

  // Starting kind: a reschedule keeps the kind of the appointment it replaces (else
  // the wallpaper would come back on a customer told it wouldn't); a new one starts
  // on the default row, never on what was picked last time (owner).
  useEffect(() => {
    if (!open || kind !== null || !openKnown || !kindsQ.data) return;
    setKind(openAppt?.appointment_kind ?? defaultKindCode(kindsQ.data));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, kind, openKnown, kindsQ.data, openAppt?.appointment_kind]);
  // The kind actually sent: the pick, or — if the list could not load — the
  // replaced appointment's own kind; a new one then goes without (DB default).
  const kindToSend = kind ?? openAppt?.appointment_kind ?? null;

  const dirty = view === 'form' && (!!promiseDate || note.trim() !== ''
    || (reminderStart !== null && JSON.stringify(reminder) !== JSON.stringify(reminderStart)));
  const handleClose = () => { if (dirty) setConfirmDiscard(true); else onClose(); };

  const mutation = useMutation({
    mutationFn: () => {
      const params: Record<string, unknown> = {
        p_contract_id: contractId,
        p_promise_date: toLocalDateStr(promiseDate),
      };
      if (pinMode !== 'none' && pin) params.p_pin = pin;
      if (note.trim()) params.p_note = note.trim();
      if (kindToSend) params.p_kind = kindToSend;
      // Options failed to load → only the time goes; the DB picks the reminder.
      Object.assign(params, remindQ.data ? reminderParams(resolved) : resolved.promiseTime ? { p_promise_time: resolved.promiseTime } : {});
      return apiClient.rpc<{
        kind_code?: string | null; promise_time?: string | null; remind_scope?: string | null; remind_time?: string | null;
      }>('fn_contract_appointment_create', params);
    },
    onSuccess: (res) => {
      setSaved({
        date: toLocalDateStr(promiseDate), time: res?.promise_time ?? null, note: note.trim(), kind: res?.kind_code ?? kindToSend,
        remindScope: res?.remind_scope ?? null, remindTime: res?.remind_time ?? null,
      });
      setView('done');
      refreshAll();
      onSuccess();
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'CORE.AUTH.PIN_REQUIRED') forcePin();
      if (err instanceof ApiError && err.code === 'CORE.AUTH.INVALID_PIN') setPin('');
      setError(appointmentErrorText(err, t));
    },
  });

  const kindReady = kind !== null || kindsQ.isError || (current === undefined && lookup.isError);
  const canSubmit = !!promiseDate && promiseDate >= today && pinOk(pinMode, pin) && kindReady
    && reminderReady && resolved.promiseTimeOk && (resolved.valid || !remindQ.data) && !mutation.isPending;
  const title = reschedule ? t('contract.appointment_reschedule') : t('contract.action_appointment_create');

  return (
    <Modal open={open} onClose={handleClose} maxWidth="28rem" width="100%">
      <div className="flex flex-col overflow-hidden">
        <div className="modal-header">
          <h2 className="modal-title">
            {view === 'done'
              ? (reschedule ? t('contract.appointment_rescheduledHeadline') : t('contract.action_appointment_create_success'))
              : title}
          </h2>
          <button type="button" className="modal-close-btn" onClick={handleClose} aria-label="Close">&times;</button>
        </div>

        {view === 'form' && (
          <>
            <div className="modal-content">
              {(contractCode || openAppt) && (
                <div className="mb-4 px-3 py-2.5 rounded-md bg-surface border border-line text-sm">
                  {contractCode && <div className="font-semibold tabular-nums">{contractCode}</div>}
                  {openAppt && (
                    <div className={contractCode ? 'text-xs text-subtle mt-1' : ''}>
                      {t('contract.appointment_current')}: <AppointmentWhen date={openAppt.appointment_date} time={openAppt.appointment_time ?? priorQ.data?.promise_time} />
                      {mdmEnabled && openAppt.appointment_kind && <> · {kindLabel(openAppt.appointment_kind)}</>}
                      {openAppt.appointment_note && <> · {openAppt.appointment_note}</>}
                    </div>
                  )}
                </div>
              )}
              <div className="form-grid">
                <div className="flex flex-col">
                  <label className="form-label">
                    {reschedule ? t('contract.appointment_newDate') : t('contract.appointment_promiseDate')} *
                  </label>
                  <InputDatePicker
                    value={promiseDate}
                    onChange={setPromiseDate}
                    placeholder="DD/MM/YYYY"
                    endIcon={<Keyboard size={16} />}
                    onEndIconClick={() => setIsTyping(v => !v)}
                    locale={i18n.language}
                    calendar="gregorian"
                    dateFormat={makeDatePickerFormat(i18n.language)}
                    datePickerProps={{ minDate: today }}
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
                      // Mirror minDate — typed past dates are rejected too.
                      if (d < today) return null;
                      return d;
                    }}
                  />
                </div>

                <PromiseTimeField
                  value={reminderReady ? resolved.promiseTime : null}
                  onChange={(v) => setReminder(r => ({ ...r, promiseTime: v }))}
                  times={resolved.promiseTimes}
                  step={resolved.step}
                  disabled={!reminderReady}
                />

                {/* Without MDM the kind means nothing to see; the starting kind is still sent. */}
                {mdmEnabled && kindsQ.data && kindsQ.data.length > 0 && (
                  <div className="flex flex-col">
                    <label className="form-label">{t('contract.appointmentKind.label')} *</label>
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

                <div className="flex flex-col">
                  <label className="form-label">{t('contract.note')}</label>
                  <TextArea
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder={t('contract.notePlaceholder')}
                    rows={3}
                  />
                </div>

                {(pinMode === 'required' || pinMode === 'optional') && (
                  <BranchPinInput value={pin} onChange={setPin} required={pinMode === 'required'} />
                )}
              </div>

              <div className="text-xs text-subtle">
                {t('contract.appointment_createHint')}
              </div>
            </div>
            <ModalErrorBand message={error} onDismiss={() => setError('')} />
            <div className="modal-footer">
              <Button onClick={handleClose}>{t('common.cancel')}</Button>
              <Button color="primary" onClick={() => mutation.mutate()} disabled={!canSubmit}>
                {mutation.isPending ? t('common.loading') : title}
              </Button>
            </div>
          </>
        )}

        {view === 'done' && saved && (
          <ActionDoneView
            headline={reschedule ? t('contract.appointment_rescheduledHeadline') : t('contract.action_appointment_create_success')}
            contractCode={contractCode ?? ''}
            detailRows={[
              { label: t('contract.appointment_promiseDate'), value: <AppointmentWhen date={saved.date} time={saved.time} /> },
              ...(saved.remindScope ? [{ label: t('appointmentReminder.label'), value: <ReminderMark scope={saved.remindScope} remindTime={saved.remindTime} long /> }] : []),
              ...(mdmEnabled && saved.kind ? [{ label: t('contract.appointmentKind.label'), value: kindLabel(saved.kind) }] : []),
              ...(saved.note ? [{ label: t('contract.note'), value: saved.note }] : []),
            ]}
            onClose={onClose}
          />
        )}
      </div>

      <Modal open={confirmDiscard} onClose={() => setConfirmDiscard(false)} maxWidth="24rem" width="100%">
        <div className="modal-header">
          <h2 className="modal-title">{t('common.unsavedChanges')}</h2>
        </div>
        <div className="modal-content">
          <p>{t('common.unsavedChangesMessage')}</p>
        </div>
        <div className="modal-footer">
          <Button variant="ghost" onClick={() => setConfirmDiscard(false)}>{t('common.cancel')}</Button>
          <Button color="danger" onClick={() => { setConfirmDiscard(false); onClose(); }}>{t('common.discard')}</Button>
        </div>
      </Modal>
    </Modal>
  );
}

interface AppointmentCancelResult {
  id: number;
  status: 'CANCELLED';
}

export function AppointmentCancelModal({
  open, onClose, onSuccess, contractId, contractCode, appointment, onStale,
}: {
  open: boolean;
  onClose: () => void;
  /** Extra refresh for the caller (the contract queries are refreshed here). */
  onSuccess?: () => void;
  contractId: number;
  /** Shown under the done headline. */
  contractCode?: string | null;
  /** The chat already holds the open appointment; the contract page lets this
   *  window look it up. */
  appointment?: OpenAppointment | null;
  /** The appointment changed under us (cancelled / moved elsewhere) — re-read it. */
  onStale?: () => void;
}) {
  const { t } = useTranslation();
  const invalidate = useContractInvalidate(contractId);
  const [view, setView] = useState<'form' | 'done'>('form');
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<AppointmentCancelResult | null>(null);
  // Snapshot the appointment that was cancelled (RPC only returns id + status)
  const [cancelledSnapshot, setCancelledSnapshot] = useState<{ date: string; note: string | null } | null>(null);
  const { mode: pinMode, forcePin } = useAppointmentPin(contractId, 'APPOINTMENT_CANCEL', open);

  // Contract page: find the open appointment (the RPC takes its id, not the contract's).
  const { data: lookedUp, isLoading } = useQuery({
    queryKey: ['contract-appointment-active', contractId],
    queryFn: async () => {
      const rows = await apiClient.get<ContractAppointment[]>(
        `/v_contract_appointments?contract_id=eq.${contractId}&status=eq.ACTIVE&order=created_at.desc&limit=1`,
      );
      return rows[0] ?? null;
    },
    enabled: open && appointment === undefined,
    staleTime: 30 * 1000,
  });
  const active = appointment !== undefined
    ? (appointment ? { id: appointment.appointment_id, date: appointment.appointment_date, note: appointment.appointment_note } : null)
    : (lookedUp ? { id: lookedUp.id, date: lookedUp.promise_date, note: lookedUp.note } : null);

  useEffect(() => {
    if (open) {
      setView('form');
      setPin('');
      setError('');
      setResult(null);
      setCancelledSnapshot(null);
    }
  }, [open]);

  // No reason box: the DB accepts p_note on cancel but does not keep it.
  const mutation = useMutation({
    mutationFn: () => {
      if (!active) return Promise.reject(new Error('No active appointment'));
      const params: Record<string, unknown> = { p_appointment_id: active.id };
      if (pinMode !== 'none' && pin) params.p_pin = pin;
      return apiClient.rpc<AppointmentCancelResult>('fn_contract_appointment_cancel', params);
    },
    onSuccess: (res) => {
      setCancelledSnapshot(active ? { date: active.date, note: active.note } : null);
      setResult(res);
      setView('done');
      invalidate();
      onSuccess?.();
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'CORE.AUTH.PIN_REQUIRED') forcePin();
      if (err instanceof ApiError && err.code === 'CORE.AUTH.INVALID_PIN') setPin('');
      if (err instanceof ApiError
        && (err.code === 'SALE.STATE.APPOINTMENT_NOT_ACTIVE' || err.code === 'SALE.VALIDATION.APPOINTMENT_NOT_FOUND')) {
        onStale?.();
      }
      setError(appointmentErrorText(err, t));
    },
  });

  const canSubmit = !!active && pinOk(pinMode, pin) && !mutation.isPending;

  return (
    <Modal open={open} onClose={onClose} maxWidth="28rem" width="100%">
      <div className="flex flex-col overflow-hidden">
        <div className="modal-header">
          <h2 className="modal-title">
            {view === 'done'
              ? t('contract.action_appointment_cancel_done_title')
              : t('contract.action_appointment_cancel')}
          </h2>
          <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Close">&times;</button>
        </div>

        {view === 'form' && (
          <>
            <div className="modal-content">
              {isLoading && appointment === undefined ? (
                <div className="text-sm text-subtle">{t('common.loading')}</div>
              ) : active ? (
                <div className="mb-4 px-3 py-2.5 rounded-md bg-surface border border-line">
                  <div className="text-sm">
                    {t('contract.appointment_promiseDate')}: <DateTime value={active.date} showTime={false} />
                  </div>
                  {active.note && <div className="text-xs text-subtle mt-1">{active.note}</div>}
                </div>
              ) : (
                <div className="alert alert-warning mb-4">
                  <span>{t('contract.appointment_noneActive')}</span>
                </div>
              )}

              {active && (pinMode === 'required' || pinMode === 'optional') && (
                <div className="form-grid">
                  <BranchPinInput value={pin} onChange={setPin} required={pinMode === 'required'} />
                </div>
              )}
            </div>
            <ModalErrorBand message={error} onDismiss={() => setError('')} />
            <div className="modal-footer">
              <Button onClick={onClose}>{t('common.cancel')}</Button>
              <Button color="danger" onClick={() => mutation.mutate()} disabled={!canSubmit}>
                {mutation.isPending ? t('common.loading') : t('contract.action_appointment_cancel')}
              </Button>
            </div>
          </>
        )}

        {view === 'done' && result && (
          <ActionDoneView
            headline={t('contract.action_appointment_cancel_done_title')}
            contractCode={contractCode ?? ''}
            tone="neutral"
            detailRows={cancelledSnapshot ? [
              {
                label: t('contract.appointment_promiseDate'),
                value: <DateTime value={cancelledSnapshot.date} showTime={false} />,
              },
              ...(cancelledSnapshot.note ? [{
                label: t('contract.note'),
                value: cancelledSnapshot.note,
              }] : []),
            ] : undefined}
            onClose={onClose}
          />
        )}
      </div>
    </Modal>
  );
}

interface SetKindResult {
  id: number;
  kind_code: string;
  no_wallpaper: boolean;
  previous_kind_code: string;
  changed: boolean;
}

/**
 * Switch the kind of the ACTIVE appointment (fn_contract_appointment_set_kind).
 * Same people as booking, nothing hidden by role (owner: "ทุกคนที่ลงนัดได้"); PIN from
 * the APPOINTMENT_SET_KIND row of fn_contract_available_actions. It changes the
 * customer's phone, so it is a window with its own Save, not a one-click toggle.
 * The done step says the command was sent — whether the wallpaper went is read
 * from the MDM status box, never claimed here.
 */
export function AppointmentSetKindModal({
  open, onClose, contractId, contractCode, appointment, onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  contractId: number;
  contractCode?: string | null;
  /** Left out = this window reads the open appointment (the action footer). */
  appointment?: { id: number; date: string; kind: string | null | undefined } | null;
  onSuccess?: () => void;
}) {
  const { t } = useTranslation();
  const kindLabel = useKindLabel();
  const refreshAll = useAppointmentRefresh(contractId);
  const kindsQ = useAppointmentKinds(open);
  const { mode: pinMode, forcePin } = useAppointmentPin(contractId, 'APPOINTMENT_SET_KIND', open);
  const [view, setView] = useState<'form' | 'done'>('form');
  const [kind, setKind] = useState<string | null>(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<SetKindResult | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const lookup = useLookedUpOpenAppointment(contractId, open && appointment === undefined);
  const appt = appointment !== undefined ? appointment
    : lookup.data ? { id: lookup.data.appointment_id, date: lookup.data.appointment_date, kind: lookup.data.appointment_kind } : null;

  const apptKnown = appointment !== undefined || (lookup.isFetched && !lookup.isFetching);
  const currentKind = apptKnown ? (appt?.kind ?? defaultKindCode(kindsQ.data)) : null;
  useEffect(() => {
    if (open) { setView('form'); setKind(null); setPin(''); setError(''); setResult(null); setConfirmDiscard(false); }
  }, [open]);
  useEffect(() => {
    if (open && kind === null && currentKind) setKind(currentKind);
  }, [open, kind, currentKind]);

  const mutation = useMutation({
    mutationFn: () => {
      const params: Record<string, unknown> = { p_appointment_id: appt!.id, p_kind: kind };
      if (pinMode !== 'none' && pin) params.p_pin = pin;
      return apiClient.rpc<SetKindResult>('fn_contract_appointment_set_kind', params);
    },
    onSuccess: (res) => {
      setResult(res);
      setView('done');
      refreshAll();
      onSuccess?.();
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'CORE.AUTH.PIN_REQUIRED') forcePin();
      if (err instanceof ApiError && err.code === 'CORE.AUTH.INVALID_PIN') setPin('');
      if (err instanceof ApiError
        && (err.code === 'SALE.STATE.APPOINTMENT_NOT_ACTIVE' || err.code === 'SALE.VALIDATION.APPOINTMENT_NOT_FOUND')) {
        refreshAll();
        setError(t('contract.appointmentKind.stale'));
        return;
      }
      setError(appointmentErrorText(err, t));
    },
  });

  const dirty = view === 'form' && ((kind !== null && kind !== currentKind) || pin !== '');
  const handleClose = () => { if (dirty && !mutation.isPending) setConfirmDiscard(true); else onClose(); };
  const canSubmit = !!appt && !!kind && kind !== currentKind && pinOk(pinMode, pin) && !mutation.isPending;

  return (
    <Modal open={open} onClose={handleClose} maxWidth="28rem" width="100%">
      <div className="flex flex-col overflow-hidden">
        <div className="modal-header">
          <h2 className="modal-title">
            {view === 'done' ? t('contract.appointmentKind.doneTitle') : t('contract.appointmentKind.switchTitle')}
          </h2>
          <button type="button" className="modal-close-btn" onClick={handleClose} aria-label={t('common.close')}>&times;</button>
        </div>

        {view === 'form' && (
          <>
            <div className="modal-content">
              {appt && (
                <div className="mb-4 px-3 py-2.5 rounded-md bg-surface border border-line text-sm">
                  {contractCode && <div className="font-semibold tabular-nums">{contractCode}</div>}
                  <div className={contractCode ? 'text-xs text-subtle mt-1' : ''}>
                    {t('contract.appointment_current')}: <DateTime value={appt.date} showTime={false} />
                    {currentKind && <> · {kindLabel(currentKind)}</>}
                  </div>
                </div>
              )}
              <div className="form-grid">
                {kindsQ.data ? (
                  <AppointmentKindPicker kinds={kindsQ.data} value={kind} onChange={setKind} />
                ) : kindsQ.isError ? (
                  <div className="alert alert-danger"><span>{t('contract.appointmentKind.loadFailed')}</span></div>
                ) : (
                  <div className="text-sm text-subtle">{t('common.loading')}</div>
                )}
                {(pinMode === 'required' || pinMode === 'optional') && (
                  <BranchPinInput value={pin} onChange={setPin} required={pinMode === 'required'} />
                )}
              </div>
              <div className="text-xs text-subtle">{t('contract.appointmentKind.switchHint')}</div>
            </div>
            <ModalErrorBand message={error} onDismiss={() => setError('')} />
            <div className="modal-footer">
              <Button onClick={handleClose}>{t('common.cancel')}</Button>
              <Button color="primary" onClick={() => mutation.mutate()} disabled={!canSubmit}>
                {mutation.isPending ? t('common.loading') : t('contract.appointmentKind.switchButton')}
              </Button>
            </div>
          </>
        )}

        {view === 'done' && result && (
          <ActionDoneView
            headline={t('contract.appointmentKind.doneTitle')}
            contractCode={contractCode ?? ''}
            stateTransition={result.changed ? { from: kindLabel(result.previous_kind_code), to: kindLabel(result.kind_code) } : undefined}
            detailRows={result.changed ? undefined : [{ label: t('contract.appointmentKind.label'), value: kindLabel(result.kind_code) }]}
            extras={<div className="text-sm text-subtle">{result.changed ? t('contract.appointmentKind.sentToPhone') : t('contract.appointmentKind.unchanged')}</div>}
            onClose={onClose}
          />
        )}
      </div>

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

interface SetReminderResult {
  id: number;
  promise_date: string;
  promise_time: string | null;
  remind_scope: string;
  remind_time: string | null;
  previous_remind_scope: string | null;
  previous_remind_time: string | null;
  already_reminded: boolean;
  rearmed: boolean;
  changed: boolean;
}

/**
 * Change only the reminder of the ACTIVE appointment (fn_contract_appointment_set_reminder,
 * WO 1969 §3.5): date, time, kind and note stay, nothing is re-booked. Starts on the
 * appointment's own reminder (v_contract_appointments). "Only me" = the person saving
 * here, not whoever booked it — said under the choice. PIN from the
 * APPOINTMENT_SET_REMINDER row of fn_contract_available_actions.
 */
export function AppointmentSetReminderModal({
  open, onClose, contractId, contractCode, appointment, onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  contractId: number;
  contractCode?: string | null;
  /** Left out = this window reads the open appointment (the action footer). */
  appointment?: { id: number; date: string } | null;
  onSuccess?: () => void;
}) {
  const { t } = useTranslation();
  const refreshAll = useAppointmentRefresh(contractId);
  const { mode: pinMode, forcePin } = useAppointmentPin(contractId, 'APPOINTMENT_SET_REMINDER', open);
  const remindQ = useRemindOptions(contractId, open);
  const lookup = useLookedUpOpenAppointment(contractId, open && appointment === undefined);
  const apptId = appointment !== undefined ? appointment?.id : lookup.data?.appointment_id;
  const rowQ = useAppointmentReminderRow(apptId, open);
  const [view, setView] = useState<'form' | 'done'>('form');
  const [reminder, setReminder] = useState<ReminderValue>(EMPTY_REMINDER);
  const [start, setStart] = useState<ReminderValue | null>(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<SetReminderResult | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  useEffect(() => {
    if (open) { setView('form'); setReminder(EMPTY_REMINDER); setStart(null); setPin(''); setError(''); setResult(null); setConfirmDiscard(false); }
  }, [open]);
  const row = rowQ.data;
  useEffect(() => {
    if (!open || start !== null || !row || rowQ.isFetching || !remindQ.data) return;
    const s = reminderFromRow(row, remindQ.data);
    setReminder(s);
    setStart(s);
  }, [open, start, row, rowQ.isFetching, remindQ.data]);

  const resolved = resolveReminder(reminder, remindQ.data, row?.promise_date ?? '', false);

  const mutation = useMutation({
    mutationFn: () => {
      const params: Record<string, unknown> = { p_appointment_id: row!.id, ...reminderParams(resolved, false) };
      if (pinMode !== 'none' && pin) params.p_pin = pin;
      return apiClient.rpc<SetReminderResult>('fn_contract_appointment_set_reminder', params);
    },
    onSuccess: (res) => {
      setResult(res);
      setView('done');
      refreshAll();
      onSuccess?.();
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'CORE.AUTH.PIN_REQUIRED') forcePin();
      if (err instanceof ApiError && err.code === 'CORE.AUTH.INVALID_PIN') setPin('');
      if (err instanceof ApiError
        && (err.code === 'SALE.STATE.APPOINTMENT_NOT_ACTIVE' || err.code === 'SALE.VALIDATION.APPOINTMENT_NOT_FOUND')) {
        refreshAll();
        setError(t('appointmentReminder.stale'));
        return;
      }
      setError(appointmentErrorText(err, t));
    },
  });

  const dirty = view === 'form' && start !== null && (JSON.stringify(reminder) !== JSON.stringify(start) || pin !== '');
  const handleClose = () => { if (dirty && !mutation.isPending) setConfirmDiscard(true); else onClose(); };
  const noAppt = (appointment === null || (appointment === undefined && lookup.isFetched && !lookup.data))
    || (rowQ.isFetched && (!row || row.status !== 'ACTIVE'));
  const canSubmit = !!row && start !== null && resolved.valid && pinOk(pinMode, pin) && !mutation.isPending;
  const loadFailed = rowQ.isError || remindQ.isError || lookup.isError;

  return (
    <Modal open={open} onClose={handleClose} maxWidth="28rem" width="100%">
      <div className="flex flex-col overflow-hidden">
        <div className="modal-header">
          <h2 className="modal-title">
            {view === 'done' ? t('appointmentReminder.doneTitle') : t('appointmentReminder.windowTitle')}
          </h2>
          <button type="button" className="modal-close-btn" onClick={handleClose} aria-label={t('common.close')}>&times;</button>
        </div>

        {view === 'form' && (
          <>
            <div className="modal-content">
              {row && (
                <div className="mb-4 px-3 py-2.5 rounded-md bg-surface border border-line text-sm">
                  {contractCode && <div className="font-semibold tabular-nums">{contractCode}</div>}
                  <div className={contractCode ? 'text-xs text-subtle mt-1' : ''}>
                    {t('appointmentReminder.appointmentLabel')}: <AppointmentWhen date={row.promise_date} time={row.promise_time} />
                  </div>
                  <div className="mt-1">
                    <ReminderMark scope={row.remind_scope} remindTime={row.remind_time} reminded={!!row.reminded_at} long />
                  </div>
                </div>
              )}
              {noAppt ? (
                <div className="alert alert-warning"><span>{t('contract.appointment_noneActive')}</span></div>
              ) : loadFailed ? (
                <div className="alert alert-danger"><span>{t('appointmentReminder.optionsFailed')}</span></div>
              ) : start === null ? (
                <div className="text-sm text-subtle">{t('common.loading')}</div>
              ) : (
                <div className="form-grid">
                  <ReminderFields
                    value={reminder}
                    onChange={setReminder}
                    options={remindQ.data}
                    optionsError={false}
                    resolved={resolved}
                    promiseTime={row?.promise_time ?? null}
                  />
                  {(pinMode === 'required' || pinMode === 'optional') && (
                    <BranchPinInput value={pin} onChange={setPin} required={pinMode === 'required'} />
                  )}
                </div>
              )}
              <div className="text-xs text-subtle">{t('appointmentReminder.selfIsYouHint')}</div>
            </div>
            <ModalErrorBand message={error} onDismiss={() => setError('')} />
            <div className="modal-footer">
              <Button onClick={handleClose}>{t('common.cancel')}</Button>
              <Button color="primary" onClick={() => mutation.mutate()} disabled={!canSubmit} data-action="APPOINTMENT_SET_REMINDER">
                {mutation.isPending ? t('common.loading') : t('common.save')}
              </Button>
            </div>
          </>
        )}

        {view === 'done' && result && (
          <ActionDoneView
            headline={t('appointmentReminder.doneTitle')}
            contractCode={contractCode ?? ''}
            detailRows={[
              { label: t('contract.appointment_promiseDate'), value: <AppointmentWhen date={result.promise_date} time={result.promise_time} /> },
              { label: t('appointmentReminder.label'), value: <ReminderMark scope={result.remind_scope} remindTime={result.remind_time} long /> },
            ]}
            extras={(result.already_reminded || result.rearmed || !result.changed) ? (
              <div className="text-sm text-subtle">
                {result.already_reminded ? t('appointmentReminder.alreadyReminded')
                  : result.rearmed ? t('appointmentReminder.rearmed', { time: result.remind_time ?? '' })
                    : t('appointmentReminder.unchanged')}
              </div>
            ) : undefined}
            onClose={onClose}
          />
        )}
      </div>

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
