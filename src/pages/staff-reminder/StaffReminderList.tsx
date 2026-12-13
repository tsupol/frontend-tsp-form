// A list of my reminders (WO 2026-12-13 staff_personal_reminder_1992 §4.1–4.2) and the
// box that sits in the contact panel. Both are mine only — the DB sends nothing else.
//
// - A DUE reminder (time came, not done yet) stands out in amber: on the contract's
//   own page its on-screen card is held back (one card per contract, none on the
//   contract being looked at), so this row is where it shows (WO §5 🔧).
// - Row actions: ทำแล้ว (at once) · เลื่อน (snooze window) · แก้ไข (edit window) ·
//   ยกเลิก (asks first). Closed lists are read-only.
// - Contract links are real <Link>s (ctrl/middle click opens a new tab).

import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Badge, Button, useSnackbarContext } from 'tsp-form';
import { AlarmClockPlus, BellRing, Check, CheckCircle, Pencil, Timer, X, XCircle } from 'lucide-react';
import { DateTime } from '../../components/DateTime';
import {
  isClosedElsewhere, reminderErrorText, useMyReminders, useReminderActions, useReminderNames, useStaffReminderOptions,
  useStaffRemindersAllowed, useTargetOf, type ReminderTarget, type StaffReminder,
} from './staffReminderApi';
import { ReminderWhenText } from './ReminderFields';
import {
  ReminderCancelModal, ReminderCreateModal, ReminderEditModal, ReminderSnoozeModal,
} from './ReminderModals';

function ReminderRow({ r, showContract, onSnooze, onEdit, onCancel, onDone, busy }: {
  r: StaffReminder;
  showContract: boolean;
  onSnooze: () => void;
  onEdit: () => void;
  onCancel: () => void;
  onDone: () => void;
  busy: boolean;
}) {
  const { t } = useTranslation();
  const names = useReminderNames();
  const { data: options } = useStaffReminderOptions();
  const due = r.status === 'DUE';
  const closed = !r.is_open;
  return (
    <div
      className={`rounded-md border px-3 py-2.5 flex flex-col gap-1.5 min-w-0 ${due ? 'border-warning bg-warning-soft' : 'border-line bg-surface'}`}
      data-testid="staff-reminder-row"
      data-status={r.status}
      data-reminder-id={r.id}
    >
      <div className="flex items-start gap-2 min-w-0">
        <div className="flex-1 min-w-0 flex flex-col gap-0.5">
          <div className="flex items-center gap-2 flex-wrap min-w-0">
            <span className="text-sm font-medium">{names.kindOf(r)}</span>
            <span className={`text-sm ${due ? 'text-warning-fg font-medium' : 'text-subtle'}`}>
              <ReminderWhenText iso={r.remind_at} />
            </span>
            {(due || closed) && (
              <Badge size="xs" color={due ? 'warning' : r.status === 'DONE' ? 'success' : 'default'}>
                {names.status(r.status, options?.statuses)}
              </Badge>
            )}
          </div>
          {showContract && (
            <div className="text-xs text-subtle min-w-0 truncate">
              <Link to={`/admin/contracts/search/${r.contract_id}`} className="text-primary-fg hover:underline font-medium tabular-nums">
                {r.contract_code ?? `#${r.contract_id}`}
              </Link>
              {r.customer_full_name && <> · {r.customer_full_name}</>}
            </div>
          )}
          {r.note && <div className="text-sm whitespace-pre-wrap break-words">{r.note}</div>}
          {closed && r.closed_at && (
            <div className="text-xs text-subtler">{t('staffReminder.closedAt')} <DateTime value={r.closed_at} /></div>
          )}
        </div>
      </div>
      {!closed && (
        <div className="flex items-center gap-1.5 flex-wrap justify-end">
          <Button size="sm" variant="ghost" startIcon={<X />} onClick={onCancel} disabled={busy} data-action="REMINDER_CANCEL">
            {t('staffReminder.cancel')}
          </Button>
          <Button size="sm" variant="outline" startIcon={<Pencil />} onClick={onEdit} disabled={busy} data-action="REMINDER_EDIT">
            {t('common.edit')}
          </Button>
          <Button size="sm" variant="outline" startIcon={<Timer />} onClick={onSnooze} disabled={busy} data-action="REMINDER_SNOOZE">
            {t('staffReminder.snooze')}
          </Button>
          <Button size="sm" color="primary" startIcon={<Check />} onClick={onDone} disabled={busy} data-action="REMINDER_DONE">
            {t('staffReminder.done')}
          </Button>
        </div>
      )}
    </div>
  );
}

export interface ReminderGroup { key: string; title?: ReactNode; due?: boolean; items: StaffReminder[] }

/** Rows (in groups) + the windows their buttons open. The windows sit outside the
 *  groups and stay mounted when a row leaves its group or the list empties — a
 *  cancel or snooze moves the row, and its done step must stay on screen. */
export function ReminderList({ groups, showContract }: { groups: ReminderGroup[]; showContract: boolean }) {
  const { t } = useTranslation();
  const { addSnackbar } = useSnackbarContext();
  const actions = useReminderActions();
  const targetOf = useTargetOf();
  const [editing, setEditing] = useState<StaffReminder | null>(null);
  const [snoozing, setSnoozing] = useState<ReminderTarget | null>(null);
  const [cancelling, setCancelling] = useState<ReminderTarget | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const markDone = async (r: StaffReminder) => {
    setBusyId(r.id);
    try {
      await actions.done(r.id);
      addSnackbar({
        message: <div className="alert alert-success"><CheckCircle size={16} /><span>{t('staffReminder.doneSaved')}</span></div>,
        type: 'success', duration: 2000,
      });
    } catch (err) {
      if (isClosedElsewhere(err)) actions.refetchQuietly();
      else addSnackbar({
        message: <div className="alert alert-danger"><XCircle size={16} /><span>{reminderErrorText(err, t)}</span></div>,
        type: 'error', duration: 5000,
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <>
      {groups.map(g => (
        <section key={g.key} className="flex flex-col gap-1.5" data-group={g.key}>
          {g.title && (
            <h2 className={`text-sm font-medium ${g.due ? 'text-warning-fg' : 'text-subtle'}`}>
              {g.title} <span className="text-subtler font-normal">({g.items.length})</span>
            </h2>
          )}
          <div className="flex flex-col gap-1.5" data-testid="staff-reminder-list">
            {g.items.map(r => (
              <ReminderRow
                key={r.id}
                r={r}
                showContract={showContract}
                busy={busyId === r.id}
                onDone={() => void markDone(r)}
                onSnooze={() => setSnoozing(targetOf(r))}
                onEdit={() => setEditing(r)}
                onCancel={() => setCancelling(targetOf(r))}
              />
            ))}
          </div>
        </section>
      ))}
      <ReminderEditModal reminder={editing} onClose={() => setEditing(null)} />
      <ReminderSnoozeModal target={snoozing} onClose={() => setSnoozing(null)} />
      <ReminderCancelModal target={cancelling} onClose={() => setCancelling(null)} />
    </>
  );
}

/** The box in the contact panel: "เตือนฉัน" + my open reminders on this contract.
 *  Shown to everyone who can open the panel — not tied to OPS.CONTACT.LOG or to the
 *  contract's state (WO §2); the DB decides on save. Not for deal-partner shops. */
export function StaffReminderBox({ contractId, contractCode }: { contractId: number; contractCode?: string | null }) {
  const { t } = useTranslation();
  const allowed = useStaffRemindersAllowed();
  const listQ = useMyReminders(contractId, 'OPEN', allowed);
  const [creating, setCreating] = useState(false);
  if (!allowed) return null;
  const items = listQ.data?.items ?? [];
  const due = items.filter(i => i.status === 'DUE').length;
  return (
    <section className="flex flex-col gap-2" data-testid="staff-reminder-box">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <BellRing size={14} className="shrink-0 text-subtle" />
          <h3 className="text-sm font-medium truncate">
            {items.length > 0 ? t('staffReminder.boxTitleCount', { count: items.length }) : t('staffReminder.boxTitle')}
          </h3>
          {due > 0 && <Badge size="xs" color="warning">{t('staffReminder.dueCount', { count: due })}</Badge>}
        </div>
        <Button size="sm" variant="outline" startIcon={<AlarmClockPlus />} onClick={() => setCreating(true)} data-action="REMINDER_CREATE">
          {t('staffReminder.remindMe')}
        </Button>
      </div>
      {items.length === 0 && listQ.isSuccess && (
        <div className="text-xs text-subtler">{t('staffReminder.boxEmpty')}</div>
      )}
      {listQ.isError && (
        <div className="alert alert-danger"><XCircle size={16} /><span>{reminderErrorText(listQ.error, t)}</span></div>
      )}
      <ReminderList groups={items.length ? [{ key: 'contract', items }] : []} showContract={false} />
      <ReminderCreateModal open={creating} onClose={() => setCreating(false)} contractId={contractId} contractCode={contractCode} />
    </section>
  );
}
