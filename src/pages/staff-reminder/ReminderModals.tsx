// The windows of a staff reminder (WO 2026-12-13 staff_personal_reminder_1992):
// set one (เตือนฉัน), edit it (fn_staff_reminder_update — kind + time + note, all three
// every time), snooze it (fn_staff_reminder_snooze — time only; the list and the
// on-screen card both use this one) and cancel it.
//
// Every window follows the write-modal rule: always mounted, form → done step
// (ActionDoneView), one close handler that asks before dropping typed work, the
// submit error in the band between body and footer. Closed in another tab
// (OPS.STATE.STAFF_REMINDER_CLOSED) → the lists re-read and the band says so in
// amber, not red (WO §4.3).

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Modal } from 'tsp-form';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { ActionDoneView } from '../contracts/ActionDoneView';
import {
  isClosedElsewhere, reminderErrorText, useReminderActions, useReminderNames, useStaffReminderOptions,
  type ReminderTarget, type StaffReminder,
} from './staffReminderApi';
import { ReminderFields, ReminderWhenText, WhenField } from './ReminderFields';
import {
  KEEP_WHEN, NO_WHEN, draftProblem, emptyDraft, resolveWhen, type ReminderDraft, type WhenPick,
} from './reminderTime';

/** Keeps the last target while the window animates shut (modal note: data outlives `open`). */
function useLast<T>(v: T | null): T | null {
  const ref = useRef(v);
  if (v) ref.current = v;
  return v ?? ref.current;
}

function DiscardConfirm({ open, onKeep, onDiscard }: { open: boolean; onKeep: () => void; onDiscard: () => void }) {
  const { t } = useTranslation();
  return (
    <Modal open={open} onClose={onKeep} maxWidth="24rem" width="100%">
      <div className="modal-header"><h2 className="modal-title">{t('common.unsavedChanges')}</h2></div>
      <div className="modal-content"><p>{t('common.unsavedChangesMessage')}</p></div>
      <div className="modal-footer">
        <Button variant="ghost" onClick={onKeep}>{t('common.cancel')}</Button>
        <Button color="danger" onClick={onDiscard}>{t('common.discard')}</Button>
      </div>
    </Modal>
  );
}

/** The record box at the top of a window: contract · customer, kind · time, note. */
function TargetBox({ target }: { target: ReminderTarget }) {
  return (
    <div className="mb-4 px-3 py-2.5 rounded-md bg-surface border border-line text-sm flex flex-col gap-1" data-testid="reminder-target">
      <div className="font-semibold tabular-nums">
        {[target.contract_code, target.customer_full_name].filter(Boolean).join(' · ')}
      </div>
      <div className="text-xs text-subtle">
        {target.kindName} · <ReminderWhenText iso={target.remind_at} />
      </div>
      {target.note && <div className="text-xs whitespace-pre-wrap break-words">{target.note}</div>}
    </div>
  );
}

function Shell({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <Modal open={open} onClose={onClose} maxWidth="30rem" width="100%" ariaLabel={title}>
      <div className="flex flex-col overflow-hidden">
        <div className="modal-header">
          <h2 className="modal-title">{title}</h2>
          <button type="button" className="modal-close-btn" onClick={onClose} aria-label={t('common.close')}>&times;</button>
        </div>
        {children}
      </div>
    </Modal>
  );
}

// ── Set (เตือนฉัน) ───────────────────────────────────────────────────────────

export function ReminderCreateModal({ open, onClose, contractId, contractCode }: {
  open: boolean;
  onClose: () => void;
  contractId: number;
  contractCode?: string | null;
}) {
  const { t } = useTranslation();
  const optionsQ = useStaffReminderOptions(open);
  const options = optionsQ.data;
  const actions = useReminderActions();
  const names = useReminderNames();
  const [view, setView] = useState<'form' | 'done'>('form');
  const [draft, setDraft] = useState<ReminderDraft>(() => emptyDraft(options));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [saved, setSaved] = useState<StaffReminder | null>(null);

  useEffect(() => {
    if (open) { setView('form'); setDraft(emptyDraft(options)); setError(null); setConfirmDiscard(false); setSaved(null); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  // Options arrive after opening → the default kind.
  useEffect(() => { if (options && draft.kind === null) setDraft(d => ({ ...d, kind: emptyDraft(options).kind })); }, [options, draft.kind]);

  const dirty = view === 'form' && (draft.when.quick !== null || !!draft.note.trim());
  const handleClose = () => { if (dirty) setConfirmDiscard(true); else onClose(); };
  const problem = draftProblem(draft, options);

  const submit = async () => {
    const { iso } = resolveWhen(draft.when, options?.max_days_ahead);
    if (!iso) return;
    setSaving(true); setError(null);
    try {
      const res = await actions.create({ contractId, remindAt: iso, kind: draft.kind, note: draft.note });
      setSaved(res.reminder);
      setView('done');
    } catch (err) {
      setError(reminderErrorText(err, t));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Shell open={open} onClose={handleClose} title={view === 'done' ? t('staffReminder.createdHeadline') : t('staffReminder.createTitle')}>
      {view === 'form' && (
        <>
          <div className="modal-content">
            {contractCode && (
              <div className="mb-4 px-3 py-2.5 rounded-md bg-surface border border-line text-sm font-semibold tabular-nums">{contractCode}</div>
            )}
            {optionsQ.isError
              ? <div className="alert alert-warning"><span>{t('staffReminder.optionsFailed')}</span></div>
              : <ReminderFields value={draft} onChange={setDraft} options={options} disabled={saving} />}
            <div className="text-xs text-subtler mt-3">{t('staffReminder.privateHint')}</div>
          </div>
          <ModalErrorBand message={error} onDismiss={() => setError(null)} />
          <div className="modal-footer">
            <Button onClick={handleClose}>{t('common.cancel')}</Button>
            <Button color="primary" disabled={!!problem || saving} onClick={submit} data-testid="reminder-create-submit">
              {saving ? t('common.loading') : t('staffReminder.createSubmit')}
            </Button>
          </div>
        </>
      )}
      {view === 'done' && saved && (
        <ActionDoneView
          headline={t('staffReminder.createdHeadline')}
          contractCode={saved.contract_code ?? contractCode ?? ''}
          detailRows={[
            { label: t('staffReminder.when.label'), value: <ReminderWhenText iso={saved.remind_at} />, emphasis: true },
            { label: t('staffReminder.kindLabel'), value: names.kindOf(saved) },
            ...(saved.note ? [{ label: t('staffReminder.noteLabel'), value: saved.note }] : []),
          ]}
          onClose={onClose}
        />
      )}
      <DiscardConfirm open={confirmDiscard} onKeep={() => setConfirmDiscard(false)} onDiscard={() => { setConfirmDiscard(false); onClose(); }} />
    </Shell>
  );
}

// ── Edit ────────────────────────────────────────────────────────────────────

export function ReminderEditModal({ reminder, onClose }: { reminder: StaffReminder | null; onClose: () => void }) {
  const { t } = useTranslation();
  const open = !!reminder;
  const r = useLast(reminder);
  const optionsQ = useStaffReminderOptions(open);
  const options = optionsQ.data;
  const actions = useReminderActions();
  const names = useReminderNames();
  const [view, setView] = useState<'form' | 'done'>('form');
  const [draft, setDraft] = useState<ReminderDraft>({ kind: null, note: '', when: KEEP_WHEN });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ text: string; warn: boolean } | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [saved, setSaved] = useState<{ reminder: StaffReminder; rescheduled: boolean } | null>(null);

  useEffect(() => {
    if (reminder) {
      setView('form'); setDraft({ kind: reminder.kind_code, note: reminder.note ?? '', when: KEEP_WHEN });
      setError(null); setConfirmDiscard(false); setSaved(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reminder?.id, open]);

  if (!r) return <Shell open={false} onClose={onClose} title="">{null}</Shell>;
  const dirty = view === 'form' && (draft.when.quick !== 'KEEP' || draft.kind !== r.kind_code || draft.note !== (r.note ?? ''));
  const handleClose = () => { if (dirty) setConfirmDiscard(true); else onClose(); };
  const problem = draftProblem(draft, options, r.remind_at);

  const submit = async () => {
    const { iso } = resolveWhen(draft.when, options?.max_days_ahead, r.remind_at);
    if (!iso || !draft.kind) return;
    setSaving(true); setError(null);
    try {
      const res = await actions.update(r.id, iso, draft.kind, draft.note);
      setSaved({ reminder: res.reminder, rescheduled: !!res.rescheduled });
      setView('done');
    } catch (err) {
      if (isClosedElsewhere(err)) { actions.refetchQuietly(); setError({ text: t('staffReminder.closedElsewhere'), warn: true }); }
      else setError({ text: reminderErrorText(err, t), warn: false });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Shell open={open} onClose={handleClose} title={view === 'done' ? t('staffReminder.editedHeadline') : t('staffReminder.editTitle')}>
      {view === 'form' && (
        <>
          <div className="modal-content">
            <TargetBox target={{ ...r, kindName: names.kindOf(r) }} />
            <ReminderFields
              value={draft}
              onChange={setDraft}
              options={options}
              original={r.remind_at}
              originalKind={{ code: r.kind_code, name: names.kindOf(r) }}
              disabled={saving}
            />
          </div>
          <ModalErrorBand message={error?.text} variant={error?.warn ? 'warning' : 'danger'} onDismiss={() => setError(null)} />
          <div className="modal-footer">
            <Button onClick={handleClose}>{t('common.cancel')}</Button>
            <Button color="primary" disabled={!!problem || saving || !dirty || !!error?.warn} onClick={submit} data-testid="reminder-edit-submit">
              {saving ? t('common.loading') : t('common.save')}
            </Button>
          </div>
        </>
      )}
      {view === 'done' && saved && (
        <ActionDoneView
          headline={t('staffReminder.editedHeadline')}
          contractCode={saved.reminder.contract_code ?? ''}
          detailRows={[
            { label: t('staffReminder.when.label'), value: <ReminderWhenText iso={saved.reminder.remind_at} />, emphasis: saved.rescheduled },
            { label: t('staffReminder.kindLabel'), value: names.kindOf(saved.reminder) },
            ...(saved.reminder.note ? [{ label: t('staffReminder.noteLabel'), value: saved.reminder.note }] : []),
          ]}
          extras={saved.rescheduled ? <div className="text-xs text-subtle">{t('staffReminder.rescheduledHint')}</div> : undefined}
          onClose={onClose}
        />
      )}
      <DiscardConfirm open={confirmDiscard} onKeep={() => setConfirmDiscard(false)} onDiscard={() => { setConfirmDiscard(false); onClose(); }} />
    </Shell>
  );
}

// ── Snooze (เลื่อน) ──────────────────────────────────────────────────────────

export function ReminderSnoozeModal({ target, onClose, onSnoozed }: {
  target: ReminderTarget | null;
  onClose: () => void;
  /** After the server took the new time (the card hides itself here). */
  onSnoozed?: () => void;
}) {
  const { t } = useTranslation();
  const open = !!target;
  const r = useLast(target);
  const optionsQ = useStaffReminderOptions(open);
  const options = optionsQ.data;
  const actions = useReminderActions();
  const [view, setView] = useState<'form' | 'done'>('form');
  const [when, setWhen] = useState<WhenPick>(NO_WHEN);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ text: string; warn: boolean } | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [saved, setSaved] = useState<StaffReminder | null>(null);

  useEffect(() => {
    if (target) { setView('form'); setWhen(NO_WHEN); setError(null); setConfirmDiscard(false); setSaved(null); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.id, open]);

  if (!r) return <Shell open={false} onClose={onClose} title="">{null}</Shell>;
  const dirty = view === 'form' && when.quick !== null;
  const handleClose = () => { if (dirty) setConfirmDiscard(true); else onClose(); };
  const resolved = resolveWhen(when, options?.max_days_ahead);

  const submit = async () => {
    if (!resolved.iso || resolved.problem) return;
    setSaving(true); setError(null);
    try {
      const res = await actions.snooze(r.id, resolved.iso);
      setSaved(res.reminder);
      setView('done');
      onSnoozed?.();
    } catch (err) {
      if (isClosedElsewhere(err)) {
        actions.refetchQuietly();
        onSnoozed?.();
        setError({ text: t('staffReminder.closedElsewhere'), warn: true });
      } else setError({ text: reminderErrorText(err, t), warn: false });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Shell open={open} onClose={handleClose} title={view === 'done' ? t('staffReminder.snoozedHeadline') : t('staffReminder.snoozeTitle')}>
      {view === 'form' && (
        <>
          <div className="modal-content">
            <TargetBox target={r} />
            <div className="form-label mb-1.5">{t('staffReminder.snoozeTo')} *</div>
            {optionsQ.isError
              ? <div className="alert alert-warning"><span>{t('staffReminder.optionsFailed')}</span></div>
              : <WhenField value={when} onChange={setWhen} maxDays={options?.max_days_ahead} disabled={saving || !options} />}
          </div>
          <ModalErrorBand message={error?.text} variant={error?.warn ? 'warning' : 'danger'} onDismiss={() => setError(null)} />
          <div className="modal-footer">
            <Button onClick={handleClose}>{t('common.cancel')}</Button>
            <Button color="primary" disabled={!options || !!resolved.problem || saving || !!error?.warn} onClick={submit} data-testid="reminder-snooze-submit">
              {saving ? t('common.loading') : t('staffReminder.snooze')}
            </Button>
          </div>
        </>
      )}
      {view === 'done' && saved && (
        <ActionDoneView
          headline={t('staffReminder.snoozedHeadline')}
          contractCode={saved.contract_code ?? r.contract_code ?? ''}
          detailRows={[
            { label: t('staffReminder.when.label'), value: <ReminderWhenText iso={saved.remind_at} />, emphasis: true },
            ...(saved.note ? [{ label: t('staffReminder.noteLabel'), value: saved.note }] : []),
          ]}
          onClose={onClose}
        />
      )}
      <DiscardConfirm open={confirmDiscard} onKeep={() => setConfirmDiscard(false)} onDiscard={() => { setConfirmDiscard(false); onClose(); }} />
    </Shell>
  );
}

// ── Cancel ──────────────────────────────────────────────────────────────────

export function ReminderCancelModal({ target, onClose }: { target: ReminderTarget | null; onClose: () => void }) {
  const { t } = useTranslation();
  const open = !!target;
  const r = useLast(target);
  const actions = useReminderActions();
  const [view, setView] = useState<'form' | 'done'>('form');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ text: string; warn: boolean } | null>(null);

  useEffect(() => {
    if (target) { setView('form'); setError(null); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.id, open]);

  if (!r) return <Shell open={false} onClose={onClose} title="">{null}</Shell>;
  // Nothing typed here — closing never asks.
  const handleClose = () => onClose();

  const submit = async () => {
    setSaving(true); setError(null);
    try {
      await actions.cancel(r.id);
      setView('done');
    } catch (err) {
      if (isClosedElsewhere(err)) { actions.refetchQuietly(); setError({ text: t('staffReminder.closedElsewhere'), warn: true }); }
      else setError({ text: reminderErrorText(err, t), warn: false });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Shell open={open} onClose={handleClose} title={view === 'done' ? t('staffReminder.cancelledHeadline') : t('staffReminder.cancelTitle')}>
      {view === 'form' && (
        <>
          <div className="modal-content">
            <TargetBox target={r} />
            <p className="text-sm">{t('staffReminder.cancelConfirm')}</p>
          </div>
          <ModalErrorBand message={error?.text} variant={error?.warn ? 'warning' : 'danger'} onDismiss={() => setError(null)} />
          <div className="modal-footer">
            <Button onClick={handleClose}>{t('common.back')}</Button>
            <Button color="danger" disabled={saving || !!error?.warn} onClick={submit} data-testid="reminder-cancel-submit">
              {saving ? t('common.loading') : t('staffReminder.cancelSubmit')}
            </Button>
          </div>
        </>
      )}
      {view === 'done' && (
        <ActionDoneView
          headline={t('staffReminder.cancelledHeadline')}
          tone="neutral"
          contractCode={r.contract_code ?? ''}
          detailRows={[{ label: t('staffReminder.kindLabel'), value: r.kindName }]}
          onClose={onClose}
        />
      )}
    </Shell>
  );
}
