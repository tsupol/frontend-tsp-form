// Payment appointments in the chat (IMPLEMENT 2026-12-01 chat_appointment_button
// + chat_list_promise_1853):
//
//   <ChatPromiseLine />        — "นัดอีก 3 วัน" / "นัดวันนี้" / "เลยนัด 2 วัน" (+ "มีสลิปรอตรวจ")
//                                on the chat row and the room header. Words only: the
//                                state and day counts come from v_branch_chat_list.
//   <ChatAppointmentButton />  — one button in the room header that books, moves or
//                                cancels the appointment without leaving the chat,
//                                and opens the appointment history.

import { useEffect, useState } from 'react';
import { useMdmEnabled } from '../../hooks/useMdmEnabled';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Modal, Tooltip } from 'tsp-form';
import { BellRing, CalendarClock, Loader2, Repeat } from 'lucide-react';
import { apiClient } from '../../lib/api';
import { promiseColor } from '../../lib/situation';
import { useAuth } from '../../contexts/AuthContext';
import { ForbearanceHistoryButton, forbearanceHistoryKey } from '../../components/ForbearanceHistory';
import {
  AppointmentCancelModal, AppointmentCreateModal, AppointmentSetKindModal, AppointmentSetReminderModal, type OpenAppointment,
} from '../contracts/AppointmentModals';
import { AppointmentWhen, ReminderMark, useAppointmentReminderRow } from '../../components/appointmentReminder';
import { defaultKindCode, useAppointmentKinds, useKindLabel } from '../contracts/appointmentKinds';
import type { ChatInboxRow } from './chatTypes';

// ── Promise line ─────────────────────────────────────────────────────────────

/** The words for the row's promise, or null when there is none to show
 *  (promise_state null / missing, e.g. a search hit with no chat row). */
export function promiseText(row: ChatInboxRow, t: TFunction): string | null {
  switch (row.promise_state) {
    case 'UPCOMING': return t('chat.promise.upcoming', { count: row.promise_days_left ?? 0 });
    case 'TODAY': return t('chat.promise.today');
    case 'PAST': return t('chat.promise.past', { count: row.promise_days_past ?? 0 });
    default: return null;
  }
}

/**
 * "นัดอีก 3 วัน" + the slip badge beside it (never instead of it).
 * `withNote` puts the appointment's note in a tooltip — the room header only;
 * the row is too narrow and has no hover on a phone.
 */
export function ChatPromiseLine({ row, t, withNote = false, className = '' }: {
  row: ChatInboxRow;
  t: TFunction;
  withNote?: boolean;
  className?: string;
}) {
  const text = promiseText(row, t);
  if (!text) return null;
  // The time rides on the words of an appointment still to come (mig 1982a).
  const time = row.promise_state !== 'PAST' ? row.appointment_time : null;
  const words = (
    <span className="font-medium whitespace-nowrap" style={{ color: promiseColor(row.promise_state, row.promise_slip_waiting) }}
      data-testid="chat-promise" data-promise={row.promise_state}>
      {text}{time ? ` · ${time}` : ''}
    </span>
  );
  return (
    <span className={`inline-flex items-center gap-1.5 min-w-0 ${className}`}>
      {withNote && row.promise_note ? <Tooltip content={row.promise_note} placement="bottom">{words}</Tooltip> : words}
      {row.promise_slip_waiting && (
        <Badge size="xs" color="info">{t('chat.promise.slipWaiting')}</Badge>
      )}
      {/* Quiet on the row: only an appointment that has a reminder gets its mark. */}
      {row.promise_state !== 'PAST' && row.appointment_remind_scope && row.appointment_remind_scope !== 'NONE' && (
        <ReminderMark scope={row.appointment_remind_scope} remindTime={row.appointment_remind_time}
          reminded={row.appointment_reminded} className="shrink-0" />
      )}
    </span>
  );
}

// ── Appointment button + window ──────────────────────────────────────────────

/** "15 ธ.ค." — day and month only, for the button label. */
function shortDay(iso: string, lang: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(lang === 'th' ? 'th-TH' : 'en-GB', { day: 'numeric', month: 'short' });
}

/**
 * The room header's appointment button. Shown to everyone who sees the chat — no
 * permission check first (owner 2026-12-01): someone without the right is told so
 * when they save. Deal-partner shops don't get it (the RPCs aren't granted to them),
 * same as the history button it replaces in the header.
 *
 * The label comes from the chat row already loaded (has_appointment /
 * appointment_date). The appointment itself is read only when the button is pressed.
 */
export function ChatAppointmentButton({ contractId, row, iconOnly = false }: {
  contractId: number;
  row: ChatInboxRow | null | undefined;
  /** Icon + tooltip, for the cramped chat dock header. */
  iconOnly?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const mdmEnabled = useMdmEnabled();
  const { isDealPartner } = useAuth();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [kindOpen, setKindOpen] = useState(false);
  const [remindOpen, setRemindOpen] = useState(false);
  const kindsQ = useAppointmentKinds(open);
  const kindLabel = useKindLabel();

  // Another room opened while the window is up → close everything, so nothing
  // can be saved onto the new room's contract.
  useEffect(() => {
    setOpen(false);
    setCreateOpen(false);
    setCancelOpen(false);
    setKindOpen(false);
    setRemindOpen(false);
  }, [contractId]);

  const apptKey = ['chat-active-appointment', contractId];
  const q = useQuery({
    queryKey: apptKey,
    queryFn: async () => {
      const rows = await apiClient.get<(OpenAppointment & { contract_id: number })[]>(
        `/v_contract_active_appointment?contract_id=eq.${contractId}`,
      );
      return rows[0] ?? null;
    },
    enabled: open,
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
  });
  // undefined = not read yet; null = read, no open appointment.
  const appt = q.data === undefined ? undefined : q.data;
  const remindRowQ = useAppointmentReminderRow(appt?.appointment_id, open);
  const remindRow = remindRowQ.data?.id === appt?.appointment_id ? remindRowQ.data : null;

  const refreshLists = () => {
    queryClient.invalidateQueries({ queryKey: ['chat-inbox'] });
    queryClient.invalidateQueries({ queryKey: ['chat-dock-inbox'] });
    queryClient.invalidateQueries({ queryKey: ['chat-thread-meta', contractId] });
  };
  const refreshAll = () => {
    refreshLists();
    queryClient.invalidateQueries({ queryKey: apptKey });
    queryClient.invalidateQueries({ queryKey: forbearanceHistoryKey(contractId) });
    queryClient.invalidateQueries({ queryKey: ['contract-appointments', contractId] });
    queryClient.invalidateQueries({ queryKey: ['contract-appointment-active', contractId] });
  };

  // The list's label disagrees with the appointment just read (moved or cancelled
  // elsewhere) → the read wins; refresh the label.
  const labelDate = row?.has_appointment ? (row.appointment_date ?? null) : null;
  const readDate = appt === undefined ? undefined : (appt?.appointment_date ?? null);
  useEffect(() => {
    if (readDate === undefined || q.isFetching) return;
    if (readDate !== labelDate) refreshLists();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readDate, q.isFetching]);

  if (isDealPartner) return null;

  const label = labelDate
    ? t('chat.appointment.buttonWithDate', {
      date: shortDay(labelDate, i18n.language) + (row?.appointment_time ? ` ${row.appointment_time}` : ''),
    })
    : t('chat.appointment.button');

  const trigger = iconOnly ? (
    <Tooltip content={label} placement="bottom">
      <Button
        size="sm"
        variant="ghost"
        className="btn-icon-sm"
        startIcon={<CalendarClock />}
        onClick={() => setOpen(true)}
        aria-label={label}
        data-testid="chat-appointment-button"
      />
    </Tooltip>
  ) : (
    <Button
      size="sm"
      variant="outline"
      startIcon={<CalendarClock />}
      onClick={() => setOpen(true)}
      data-testid="chat-appointment-button"
    >
      {label}
    </Button>
  );

  return (
    <>
      {trigger}

      <Modal open={open} onClose={() => setOpen(false)} maxWidth="28rem" width="100%" ariaLabel={t('chat.appointment.title')}>
        <div className="modal-header">
          <h2 className="modal-title">{t('chat.appointment.title')}</h2>
          <button type="button" className="modal-close-btn" onClick={() => setOpen(false)} aria-label={t('common.close')}>&times;</button>
        </div>
        <div className="modal-content min-w-0">
          <div className="px-3 py-2.5 rounded-md bg-surface border border-line text-sm min-w-0" data-testid="chat-appointment-box">
            {row?.contract_code_display && <div className="font-semibold tabular-nums">{row.contract_code_display}</div>}
            {q.isError ? (
              <div className="alert alert-danger mt-2" role="alert">
                <span>{t('chat.appointment.loadFailed')}</span>
              </div>
            ) : appt === undefined ? (
              <div className="flex items-center gap-2 text-subtle mt-1">
                <Loader2 size={14} className="animate-spin" />{t('common.loading')}
              </div>
            ) : appt ? (
              <div className="mt-1 min-w-0">
                <div>{t('contract.appointment_promiseDate')}: <span className="font-medium"><AppointmentWhen date={appt.appointment_date} time={appt.appointment_time} /></span></div>
                {appt.appointment_note && <div className="text-xs text-subtle mt-0.5 break-words">{appt.appointment_note}</div>}
                {mdmEnabled && <div className="flex items-center justify-between gap-2 mt-1.5">
                  <span className="text-xs text-subtle">
                    {t('contract.appointmentKind.label')}: {(() => { const c = appt.appointment_kind ?? defaultKindCode(kindsQ.data); return c ? kindLabel(c) : '—'; })()}
                  </span>
                  <Button size="sm" variant="ghost" startIcon={<Repeat size={14} />} onClick={() => setKindOpen(true)}
                    data-testid="chat-appointment-switch-kind">
                    {t('contract.appointmentKind.switchButton')}
                  </Button>
                </div>}
                <div className="flex items-center justify-between gap-2">
                  {remindRow
                    ? <ReminderMark scope={remindRow.remind_scope} remindTime={remindRow.remind_time} reminded={!!remindRow.reminded_at} long />
                    : <span className="text-xs text-subtle">{remindRowQ.isError ? '—' : t('common.loading')}</span>}
                  <Button size="sm" variant="ghost" startIcon={<BellRing size={14} />} onClick={() => setRemindOpen(true)}
                    data-testid="chat-appointment-set-reminder">
                    {t('appointmentReminder.changeButton')}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="text-subtle mt-1">{t('chat.appointment.none')}</div>
            )}
          </div>
          {/* An appointment stops the chasing only — late fees keep running (WO §5). */}
          <div className="text-xs text-subtle mt-2">{t('chat.appointment.feeNote')}</div>
        </div>
        <div className="modal-footer">
          <div className="mr-auto">
            <ForbearanceHistoryButton contractId={contractId} />
          </div>
          {q.isError ? (
            <Button size="sm" onClick={() => q.refetch()}>{t('common.retry')}</Button>
          ) : appt ? (
            <>
              <Button size="sm" variant="outline" color="danger" onClick={() => setCancelOpen(true)} data-testid="chat-appointment-cancel">
                {t('contract.action_appointment_cancel')}
              </Button>
              <Button size="sm" color="primary" onClick={() => setCreateOpen(true)} data-testid="chat-appointment-reschedule">
                {t('contract.appointment_reschedule')}
              </Button>
            </>
          ) : (
            <Button size="sm" color="primary" disabled={appt === undefined} onClick={() => setCreateOpen(true)} data-testid="chat-appointment-create">
              {t('contract.action_appointment_create')}
            </Button>
          )}
        </div>
      </Modal>

      <AppointmentCreateModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onSuccess={refreshAll}
        contractId={contractId}
        contractCode={row?.contract_code_display}
        current={appt ?? null}
      />
      <AppointmentSetKindModal
        open={kindOpen}
        onClose={() => setKindOpen(false)}
        onSuccess={refreshAll}
        contractId={contractId}
        contractCode={row?.contract_code_display}
        appointment={appt ? { id: appt.appointment_id, date: appt.appointment_date, kind: appt.appointment_kind } : null}
      />
      <AppointmentSetReminderModal
        open={remindOpen}
        onClose={() => setRemindOpen(false)}
        onSuccess={refreshAll}
        contractId={contractId}
        contractCode={row?.contract_code_display}
        appointment={appt ? { id: appt.appointment_id, date: appt.appointment_date } : null}
      />
      <AppointmentCancelModal
        open={cancelOpen}
        onClose={() => setCancelOpen(false)}
        onSuccess={refreshAll}
        onStale={refreshAll}
        contractId={contractId}
        contractCode={row?.contract_code_display}
        appointment={appt ?? null}
      />
    </>
  );
}
