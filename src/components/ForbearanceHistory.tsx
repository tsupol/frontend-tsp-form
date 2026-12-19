// "ประวัติการนัดชำระ" — the contract's forbearance history: every payment
// appointment with its OUTCOME (kept / partial / missed / rescheduled …), the
// staff lock pauses, the 24-hour reliefs and the late installments.
// UI_SUMMARY/173_CONTRACT_FORBEARANCE_HISTORY.md · mig 1816–1818.
//
// One RPC, fn_contract_forbearance_history, called ONLY when the button is
// pressed (never on page / chat open, never per row of a list — §5). Every
// figure and duration comes ready-made from the RPC; this screen subtracts
// nothing and judges nothing (no score, no good/bad label).
//
// The button sits in two places: beside the appointment button on the
// contract page (AppointmentsSection) and in the open chat's header.

import { useState } from 'react';
import { useMdmEnabled } from '../hooks/useMdmEnabled';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Badge, Button, Modal, Tooltip } from 'tsp-form';
import { History, Loader2, ChevronDown, ChevronUp } from 'lucide-react';
import { apiClient } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { translateApiError } from '../lib/apiErrors';
import { fmtCurrency } from '../lib/format';
import { DateTime } from './DateTime';
import { AppointmentWhen, ReminderMark } from './appointmentReminder';

type Outcome = 'KEPT' | 'PARTIAL' | 'MISSED' | 'WAITING' | 'RESCHEDULED' | 'CANCELLED' | 'NOTHING_OWED';
type BadgeColor = 'default' | 'primary' | 'secondary' | 'success' | 'danger' | 'warning' | 'info';

interface UserRef { user_id: number; username: string }

interface Appointment {
  appointment_id: number;
  made_at: string;
  promise_date: string;
  deadline_date: string;
  days_given: number;
  days_overdue_when_made: number | null;
  status: string;
  outcome: Outcome;
  note: string | null;
  created_by: UserRef | null;
  owed_amount: number;
  paid_by_deadline: number;
  settled_at: string | null;
  days_late: number | null;
  outstanding_amount: number;
  still_outstanding: boolean;
  replaced_by_appointment_id: number | null;
  cancelled_at: string | null;
  cancelled_by: UserRef | null;
  /** mig 1982a: time + reminder of the appointment. */
  promise_time?: string | null;
  remind_scope?: string | null;
  remind_time?: string | null;
  reminded_at?: string | null;
  remind_result?: string | null;
}

interface Pause {
  pause_id: number;
  scope: 'DEVICE' | 'CONTRACT';
  reason: string | null;
  paused_at: string;
  expires_at: string | null;
  hours_given: number | null;
  hours_used: number;
  ended_at: string | null;
  end_kind: 'ACTIVE' | 'CLEARED' | 'EXPIRED';
  paused_by: UserRef | null;
  cleared_by: UserRef | null;
}

interface Relief {
  relief_id: number;
  starts_at: string;
  ends_at: string;
  hours_given: number;
  is_active: boolean;
  reason: string | null;
  granted_by: UserRef | null;
  granted_role: string | null;
}

interface Installment {
  installment_id: number;
  pay_no: number;
  status: 'PENDING' | 'OVERDUE' | 'PAID' | 'TERMINATED';
  due_date: string;
  due_amount: number;
  paid_amount: number;
  outstanding_amount: number;
  settled_at: string | null;
  approved_at: string | null;
  days_late: number | null;
  days_overdue: number | null;
}

interface ForbearanceHistory {
  contract: { contract_id: number; code_display: string; state: string };
  rule: { tolerance_days: number; pay_time_basis: string };
  summary: {
    appointment_count: number;
    kept_count: number;
    partial_count: number;
    missed_count: number;
    waiting_count: number;
    rescheduled_count: number;
    cancelled_count: number;
    nothing_owed_count: number;
    total_days_given: number;
    pause_count: number;
    total_pause_hours_used: number;
    relief_count: number;
    installments_paid_late_count: number;
    max_days_late: number | null;
    installments_overdue_count: number;
    current_days_overdue: number | null;
  };
  appointments: Appointment[];
  pauses: Pause[];
  reliefs: Relief[];
  installments: Installment[];
}

const OUTCOME_COLOR: Record<Outcome, BadgeColor> = {
  KEPT: 'success',
  PARTIAL: 'warning',
  MISSED: 'danger',
  WAITING: 'info',
  RESCHEDULED: 'secondary',
  CANCELLED: 'default',
  NOTHING_OWED: 'default',
};

/** Summary counts in this order; a zero count is left out. */
const OUTCOME_COUNTS: [Outcome, keyof ForbearanceHistory['summary']][] = [
  ['KEPT', 'kept_count'],
  ['PARTIAL', 'partial_count'],
  ['MISSED', 'missed_count'],
  ['RESCHEDULED', 'rescheduled_count'],
  ['CANCELLED', 'cancelled_count'],
  ['WAITING', 'waiting_count'],
  ['NOTHING_OWED', 'nothing_owed_count'],
];

export const forbearanceHistoryKey = (contractId: number | null) => ['contract-forbearance-history', contractId];

export function ForbearanceHistoryButton({ contractId, iconOnly = false }: {
  contractId: number | null;
  /** Icon + tooltip, for a cramped header (the chat dock). */
  iconOnly?: boolean;
}) {
  const { t } = useTranslation();
  const { isDealPartner } = useAuth();
  const [open, setOpen] = useState(false);

  // Fetched only while the window is open; every opening reads again.
  const q = useQuery({
    queryKey: forbearanceHistoryKey(contractId),
    queryFn: () => apiClient.rpc<ForbearanceHistory>('fn_contract_forbearance_history', { p_contract_id: contractId }),
    enabled: open && contractId != null,
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
  });
  // A late answer for another contract is never shown on this one.
  const data = q.data && q.data.contract.contract_id === contractId ? q.data : null;

  // UI 173 §2: partner shops don't get this history — the RPC is granted to the
  // staff role only (a deal-partner session gets 403). Asked BE 2026-11-29: their
  // test plan uses demo_shop01, a deal-partner shop; if partners are meant to
  // see it, BE grants the RPC and this line goes.
  if (contractId == null || isDealPartner) return null;

  return (
    <>
      {iconOnly ? (
        <Tooltip content={t('forbearance.button')} placement="bottom">
          <Button
            size="sm"
            variant="ghost"
            className="btn-icon-sm"
            startIcon={<History />}
            onClick={() => setOpen(true)}
            aria-label={t('forbearance.button')}
            data-testid="forbearance-history-button"
          />
        </Tooltip>
      ) : (
        <Button
          size="sm"
          variant="outline"
          startIcon={<History />}
          onClick={() => setOpen(true)}
          data-testid="forbearance-history-button"
        >
          {t('forbearance.button')}
        </Button>
      )}

      <Modal open={open} onClose={() => setOpen(false)} maxWidth="40rem" width="100%" ariaLabel={t('forbearance.title')}>
        <div className="modal-header">
          <h2 className="modal-title">{t('forbearance.title')}</h2>
          <button type="button" className="modal-close-btn" onClick={() => setOpen(false)} aria-label={t('common.close')}>&times;</button>
        </div>
        <div className="modal-content min-w-0">
          {q.isError && !data ? (
            <div className="alert alert-danger" role="alert">
              <span>{translateApiError(q.error, t)}</span>
            </div>
          ) : !data ? (
            <div className="flex items-center gap-2 text-sm text-subtle py-6 justify-center">
              <Loader2 size={16} className="animate-spin" />
              {t('common.loading')}
            </div>
          ) : (
            <HistoryBody data={data} />
          )}
        </div>
        <div className="modal-footer">
          <Button onClick={() => setOpen(false)}>{t('common.close')}</Button>
        </div>
      </Modal>
    </>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h3 className="text-xs font-semibold text-subtle uppercase tracking-wider">{children}</h3>;
}

function HistoryBody({ data }: { data: ForbearanceHistory }) {
  const { t } = useTranslation();
  // Pauses and reliefs are both about the device lock.
  const mdmEnabled = useMdmEnabled();
  const s = data.summary;
  const [allInstallments, setAllInstallments] = useState(false);

  // Late or overdue installments are what this window is about; the rest on request.
  const lateInstallments = data.installments.filter(i => (i.days_late ?? 0) > 0 || i.days_overdue != null);
  const shownInstallments = allInstallments ? data.installments : lateInstallments;

  return (
    <div className="flex flex-col gap-4 min-w-0" data-testid="forbearance-history">
      {/* The record + the summary line */}
      <div className="px-3 py-2.5 rounded-md bg-surface border border-line min-w-0">
        <div className="font-semibold text-sm tabular-nums">{data.contract.code_display}</div>
        <div className="text-sm mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>{t('forbearance.summary.appointments', { count: s.appointment_count })}</span>
          {OUTCOME_COUNTS.filter(([, key]) => (s[key] as number) > 0).map(([code, key]) => (
            <Badge key={code} size="sm" color={OUTCOME_COLOR[code]}>
              {t(`forbearance.outcome.${code}`)} {s[key] as number}
            </Badge>
          ))}
        </div>
        <div className="text-xs text-subtle mt-1.5 empty:hidden flex flex-wrap gap-x-3 gap-y-0.5">
          {s.appointment_count > 0 && <span>{t('forbearance.summary.daysGiven', { count: s.total_days_given })}</span>}
          {s.current_days_overdue != null && s.current_days_overdue > 0 && (
            <span className="text-danger-fg">{t('forbearance.summary.overdueNow', { count: s.current_days_overdue })}</span>
          )}
          {s.installments_paid_late_count > 0 && (
            <span>{t('forbearance.summary.paidLate', { count: s.installments_paid_late_count, max: s.max_days_late ?? 0 })}</span>
          )}
          {mdmEnabled && <span>{t('forbearance.summary.pauses', { count: s.pause_count })}</span>}
          {mdmEnabled && s.relief_count > 0 && <span>{t('forbearance.summary.reliefs', { count: s.relief_count })}</span>}
        </div>
      </div>

      {/* Appointments, newest first */}
      <section className="flex flex-col gap-1.5 min-w-0">
        <SectionTitle>{t('forbearance.section.appointments')}</SectionTitle>
        {data.appointments.length === 0 ? (
          <div className="text-sm text-subtle">{t('forbearance.noAppointments')}</div>
        ) : (
          <ul className="flex flex-col border border-line rounded-md">
            {data.appointments.map(a => <AppointmentRow key={a.appointment_id} a={a} />)}
          </ul>
        )}
      </section>

      {mdmEnabled && data.pauses.length > 0 && (
        <section className="flex flex-col gap-1.5 min-w-0">
          <SectionTitle>{t('forbearance.section.pauses')}</SectionTitle>
          <ul className="flex flex-col border border-line rounded-md">
            {data.pauses.map(p => (
              <li key={p.pause_id} className="px-3 py-2 text-sm border-b border-line last:border-b-0 min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <Badge size="xs" color={p.end_kind === 'ACTIVE' ? 'info' : 'default'}>{t(`forbearance.pauseEnd.${p.end_kind}`)}</Badge>
                  <DateTime value={p.paused_at} />
                  <span className="text-subtle">
                    {p.hours_given != null && <>{t('forbearance.hoursGiven', { count: p.hours_given })} · </>}
                    {t('forbearance.hoursUsed', { count: p.hours_used })}
                    {' · '}{t(`forbearance.pauseScope.${p.scope}`)}
                  </span>
                </div>
                <div className="text-xs text-subtle mt-0.5 break-words">
                  {p.paused_by && t('forbearance.by', { name: p.paused_by.username })}
                  {p.reason && <> · “{p.reason}”</>}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {mdmEnabled && data.reliefs.length > 0 && (
        <section className="flex flex-col gap-1.5 min-w-0">
          <SectionTitle>{t('forbearance.section.reliefs')}</SectionTitle>
          <ul className="flex flex-col border border-line rounded-md">
            {data.reliefs.map(r => (
              <li key={r.relief_id} className="px-3 py-2 text-sm border-b border-line last:border-b-0 min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  {r.is_active && <Badge size="xs" color="info">{t('forbearance.reliefActive')}</Badge>}
                  <DateTime value={r.starts_at} />
                  <span className="text-subtle">{t('forbearance.hoursGiven', { count: r.hours_given })}</span>
                </div>
                <div className="text-xs text-subtle mt-0.5 break-words">
                  {r.granted_by && t('forbearance.by', { name: r.granted_by.username })}
                  {r.reason && <> · “{r.reason}”</>}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {data.installments.length > 0 && (
        <section className="flex flex-col gap-1.5 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <SectionTitle>
              {allInstallments ? t('forbearance.section.installmentsAll') : t('forbearance.section.installmentsLate')}
            </SectionTitle>
            {lateInstallments.length !== data.installments.length && (
              <Button
                size="xs"
                variant="ghost"
                endIcon={allInstallments ? <ChevronUp /> : <ChevronDown />}
                onClick={() => setAllInstallments(v => !v)}
              >
                {allInstallments ? t('forbearance.showLateOnly') : t('forbearance.showAll', { count: data.installments.length })}
              </Button>
            )}
          </div>
          {shownInstallments.length === 0 ? (
            <div className="text-sm text-subtle">{t('forbearance.noLateInstallments')}</div>
          ) : (
            <ul className="flex flex-col border border-line rounded-md">
              {shownInstallments.map(i => (
                <li key={i.installment_id} className="px-3 py-1.5 text-sm border-b border-line last:border-b-0 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="font-medium tabular-nums">{t('forbearance.payNo', { no: i.pay_no })}</span>
                  <span className="text-subtle">{t('forbearance.due')} <DateTime value={i.due_date} showTime={false} /></span>
                  <span className="tabular-nums">{fmtCurrency(i.due_amount)}</span>
                  {i.settled_at && (
                    <span className="text-subtle">· {t('forbearance.paidOn')} <DateTime value={i.settled_at} showTime={false} /></span>
                  )}
                  {i.days_late != null && i.days_late > 0 && (
                    <Badge size="xs" color="warning">{t('forbearance.daysLate', { count: i.days_late })}</Badge>
                  )}
                  {i.days_late === 0 && <Badge size="xs" color="success">{t('forbearance.onTime')}</Badge>}
                  {i.days_overdue != null && (
                    <Badge size="xs" color="danger">{t('forbearance.daysOverdue', { count: i.days_overdue })}</Badge>
                  )}
                  {i.status === 'TERMINATED' && <Badge size="xs" color="default">{t('forbearance.installmentTerminated')}</Badge>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

function AppointmentRow({ a }: { a: Appointment }) {
  const { t } = useTranslation();
  const decided = a.outcome === 'KEPT' || a.outcome === 'PARTIAL' || a.outcome === 'MISSED';
  return (
    <li className="px-3 py-2 text-sm border-b border-line last:border-b-0 min-w-0" data-outcome={a.outcome}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Badge size="xs" color={OUTCOME_COLOR[a.outcome]}>{t(`forbearance.outcome.${a.outcome}`)}</Badge>
        <span className="font-medium">
          {t('forbearance.promise')} <AppointmentWhen date={a.promise_date} time={a.promise_time} />
        </span>
        {/* Quiet: only an appointment that had a reminder; a skipped one says why (NOTICE 1981 §2). */}
        {a.remind_scope && a.remind_scope !== 'NONE' && (
          a.remind_result && a.remind_result !== 'SENT'
            ? <span className="text-xs text-subtle">{t(`appointmentReminder.result.${a.remind_result}`, { defaultValue: a.remind_result })}</span>
            : <ReminderMark scope={a.remind_scope} remindTime={a.remind_time} reminded={!!a.reminded_at} />
        )}
        <span className="text-subtle">
          {t('forbearance.daysGiven', { count: a.days_given })}
          {a.days_overdue_when_made != null && a.days_overdue_when_made > 0 && (
            <> · {t('forbearance.overdueWhenMade', { count: a.days_overdue_when_made })}</>
          )}
        </span>
      </div>
      {a.outcome !== 'NOTHING_OWED' && (
      <div className="text-xs mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5 tabular-nums">
        <span>{t('forbearance.owed')} {fmtCurrency(a.owed_amount)}</span>
        {(decided || a.paid_by_deadline > 0) && (
          <span>· {t('forbearance.paidByDeadline')} {fmtCurrency(a.paid_by_deadline)}</span>
        )}
        {a.days_late != null && a.days_late > 0 && (
          <span className="text-warning-fg">· {t('forbearance.settledLate', { count: a.days_late })}</span>
        )}
        {a.settled_at && (a.days_late == null || a.days_late === 0) && (
          <span>· {t('forbearance.settledOn')} <DateTime value={a.settled_at} showTime={false} /></span>
        )}
        {a.still_outstanding && decided && (
          <span className="text-danger-fg">· {t('forbearance.stillOutstanding')} {fmtCurrency(a.outstanding_amount)}</span>
        )}
      </div>
      )}
      <div className="text-xs text-subtle mt-0.5 break-words">
        {t('forbearance.madeOn')} <DateTime value={a.made_at} />
        {a.created_by && <> {t('forbearance.by', { name: a.created_by.username })}</>}
        {a.cancelled_by && (a.outcome === 'RESCHEDULED' || a.outcome === 'CANCELLED') && (
          <> · {t('forbearance.cancelledBy', { name: a.cancelled_by.username })}</>
        )}
        {a.note && <> · “{a.note}”</>}
      </div>
    </li>
  );
}
