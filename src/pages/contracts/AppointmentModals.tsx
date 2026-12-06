import { useState, useEffect } from 'react';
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

// Backend RPCs (spec UI 50; mig 1844 — PIN only when the evaluator says so):
//   fn_contract_appointment_create(p_contract_id, p_promise_date, p_note?, p_pin?)
//     — also "reschedule": the DB cancels the open appointment itself.
//   fn_contract_appointment_cancel(p_appointment_id, p_note?, p_pin?)
// Shared by the contract page and the chat appointment button (IMPLEMENT
// 2026-12-01 chat_appointment_button).

interface ContractAppointment {
  id: number;
  contract_id: number;
  installment_id: number | null;
  promise_date: string;
  status: string;
  note: string | null;
  created_at: string;
}

/** The open appointment as the chat passes it in (v_contract_active_appointment). */
export interface OpenAppointment {
  appointment_id: number;
  appointment_date: string;
  appointment_note: string | null;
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
function useAppointmentPin(contractId: number, actionCode: 'APPOINTMENT_CREATE' | 'APPOINTMENT_CANCEL', open: boolean) {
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
  /** Set = reschedule: same RPC, the DB replaces this open appointment. */
  current?: OpenAppointment | null;
}) {
  const { t, i18n } = useTranslation();
  const [view, setView] = useState<'form' | 'done'>('form');
  const [promiseDate, setPromiseDate] = useState<Date | null>(null);
  const [note, setNote] = useState('');
  const [pin, setPin] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [error, setError] = useState('');
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [saved, setSaved] = useState<{ date: string; note: string } | null>(null);
  const { mode: pinMode, forcePin } = useAppointmentPin(contractId, 'APPOINTMENT_CREATE', open);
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
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const dirty = view === 'form' && (!!promiseDate || note.trim() !== '');
  const handleClose = () => { if (dirty) setConfirmDiscard(true); else onClose(); };

  const mutation = useMutation({
    mutationFn: () => {
      const params: Record<string, unknown> = {
        p_contract_id: contractId,
        p_promise_date: toLocalDateStr(promiseDate),
      };
      if (pinMode !== 'none' && pin) params.p_pin = pin;
      if (note.trim()) params.p_note = note.trim();
      return apiClient.rpc('fn_contract_appointment_create', params);
    },
    onSuccess: () => {
      setSaved({ date: toLocalDateStr(promiseDate), note: note.trim() });
      setView('done');
      onSuccess();
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'CORE.AUTH.PIN_REQUIRED') forcePin();
      if (err instanceof ApiError && err.code === 'CORE.AUTH.INVALID_PIN') setPin('');
      setError(appointmentErrorText(err, t));
    },
  });

  const canSubmit = !!promiseDate && promiseDate >= today && pinOk(pinMode, pin) && !mutation.isPending;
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
              {(contractCode || current) && (
                <div className="mb-4 px-3 py-2.5 rounded-md bg-surface border border-line text-sm">
                  {contractCode && <div className="font-semibold tabular-nums">{contractCode}</div>}
                  {current && (
                    <div className={contractCode ? 'text-xs text-subtle mt-1' : ''}>
                      {t('contract.appointment_current')}: <DateTime value={current.appointment_date} showTime={false} />
                      {current.appointment_note && <> · {current.appointment_note}</>}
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
              { label: t('contract.appointment_promiseDate'), value: <DateTime value={saved.date} showTime={false} /> },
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
