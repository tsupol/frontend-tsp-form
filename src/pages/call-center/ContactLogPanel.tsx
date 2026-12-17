// The "การติดต่อ" panel (IMPLEMENT 2026-12-12 contact_log_tab_and_chat_button_1967):
// every contact anyone on the team made with this customer, newest first, and a
// button to add one. Opened from the contract page's tab and from the chat room's
// header — one component, so both show the same thing.
//
// - History: v_contract_dunning_timeline, what people did (event_class ACTOR) by
//   default; the switch adds the system's events. Read when the panel opens only.
// - "เพิ่มบันทึก": OPS.CONTACT.LOG from v_my_permissions (never the role name) AND a
//   contract that is ACTIVE. The server still decides; a refusal is translated.
//   Without the right the history is still shown, just no button (WO §4).
// - Saved entries can't be changed or removed — the hint says how to correct one.
// - "เตือนฉัน" (WO 2026-12-13 staff_personal_reminder_1992 §4.1): my own reminders on
//   this contract sit between the form and the history, for everyone who can open the
//   panel — also without the right to log, and on a contract that isn't ACTIVE (the DB
//   decides on save). The form gets the "remind me too" tick. Not for deal-partner shops.
// - "สายในแอป" (WO 2026-12-15 contract_call_log_2028_2029): a two-way switch over the
//   history — contact entries (default) or the calls made through the app. Read once
//   when the panel opens, so a 403 can hide the switch instead of leading to nothing.
// - "แจ้งเตือน" (Ohm, LINE 2026-12-17 #1): a third view, the contract page's own
//   "แจ้งเตือน" tab (ContractNotifyTab), so whoever is about to call sees what the
//   system already told the customer without leaving the panel.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from 'tsp-form';
import { Plus } from 'lucide-react';
import { ContractCallLog, isCallLogRefused, useContractCalls } from '../../voice-call/ContractCallLog';
import { ContractNotifyTab } from '../contracts/ContractNotifyTab';
import { useMyPermissions } from '../../hooks/useMyPermissions';
import { DunningTimeline } from './DunningTimeline';
import { ContactLogForm } from './ContactLogForm';
import { StaffReminderBox } from '../staff-reminder/StaffReminderList';
import { useStaffRemindersAllowed } from '../staff-reminder/staffReminderApi';

/** Whether this user may add an entry to a contract in this state: OPS.CONTACT.LOG
 *  (never the role name) AND an ACTIVE contract. The chat window sizes itself by it. */
export function useCanAddContactLog(contractState: string | null | undefined) {
  const { hasPermission, isLoading } = useMyPermissions();
  return !isLoading && hasPermission('OPS.CONTACT.LOG') && contractState === 'ACTIVE';
}

/** Width the modal body needs before the form and the history sit side by side. */
const SPLIT_MIN_PX = 768;

export function ContactLogPanel({ contractId, contractState, onDirtyChange, layout = 'inline' }: {
  contractId: number;
  /** The contract's state; only an ACTIVE contract takes a new entry. */
  contractState: string | null | undefined;
  /** An entry being written and not saved — the chat window asks before closing. */
  onDirtyChange?: (dirty: boolean) => void;
  /** 'modal': the panel IS the window's body. With room (>= 768px) the form stays
   *  open on the left and the history scrolls on its own on the right; without,
   *  one long scroll, same as 'inline'. */
  layout?: 'inline' | 'modal';
}) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  useEffect(() => { setAdding(false); }, [contractId]);
  const canAdd = useCanAddContactLog(contractState);
  const remindersAllowed = useStaffRemindersAllowed();
  const [view, setView] = useState<'log' | 'calls' | 'notify'>('log');
  useEffect(() => { setView('log'); }, [contractId]);
  const calls = useContractCalls(contractId);
  const callsAllowed = !(calls.isError && isCallLogRefused(calls.error));
  const showCalls = view === 'calls' && callsAllowed;
  const views = callsAllowed ? (['log', 'calls', 'notify'] as const) : (['log', 'notify'] as const);
  const VIEW_LABEL = { log: 'contactLog.historyTitle', calls: 'contactLog.appCalls', notify: 'contract.tab_notify' } as const;

  // The space the body gets, not the screen's (the window is capped at 60rem).
  const boxRef = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const check = () => setWide(el.getBoundingClientRect().width >= SPLIT_MIN_PX);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [layout]);
  const split = layout === 'modal' && wide && canAdd;

  const heading = (
    <div className="flex items-center justify-between gap-2">
      <div className="btn-group" data-testid="contact-view-switch">
        {views.map(v => (
          <Button
            key={v}
            size="sm"
            variant={view === v ? 'solid' : 'outline'}
            color={view === v ? 'primary' : 'default'}
            aria-pressed={view === v}
            onClick={() => setView(v)}
          >
            {t(VIEW_LABEL[v])}
          </Button>
        ))}
      </div>
      {canAdd && !adding && !split && view === 'log' && (
        <Button size="sm" color="primary" startIcon={<Plus />} onClick={() => setAdding(true)} data-action="ADD_CONTACT_LOG">
          {t('contactLog.add')}
        </Button>
      )}
    </div>
  );
  const form = (split || adding) && (
    <div className="flex flex-col gap-1.5">
      <ContactLogForm
        contractId={contractId}
        autoFocusNote={false}
        // Side by side the form never closes: saving clears it for the next entry.
        onSaved={split ? undefined : () => setAdding(false)}
        onCancel={split ? undefined : () => setAdding(false)}
        onDirtyChange={onDirtyChange}
        withReminder={remindersAllowed}
      />
      <div className="text-xs text-subtler">{t('contactLog.noEditHint')}</div>
    </div>
  );
  const reminders = remindersAllowed && (
    <div className="p-2.5 border border-line rounded-lg">
      <StaffReminderBox contractId={contractId} />
    </div>
  );
  const timeline = view === 'notify'
    ? <ContractNotifyTab contractId={contractId} inset={false} />
    : showCalls
    ? <ContractCallLog contractId={contractId} />
    : <DunningTimeline contractId={contractId} contactOnly emptyText={t('contactLog.empty')} />;

  if (layout === 'modal') {
    return (
      <div ref={boxRef} className="flex-1 min-h-0 flex flex-col min-w-0" data-contact-log-panel data-split={split || undefined}>
        {split ? (
          <div className="flex-1 min-h-0 flex">
            <div className="w-[26rem] shrink-0 p-4 border-r border-line overflow-y-auto better-scroll flex flex-col gap-3" data-contact-log-form-pane>
              <h3 className="text-sm font-medium">{t('contactLog.add')}</h3>
              {form}
              {reminders}
            </div>
            <div className="flex-1 min-w-0 p-4 overflow-y-auto better-scroll flex flex-col gap-3" data-contact-log-history-pane>
              {heading}
              {timeline}
            </div>
          </div>
        ) : (
          <div className="modal-content min-w-0 flex flex-col gap-3">
            {heading}
            {form}
            {reminders}
            {timeline}
          </div>
        )}
      </div>
    );
  }

  return (
    <div ref={boxRef} className="flex flex-col gap-3 min-w-0" data-contact-log-panel>
      {heading}
      {form}
      {reminders}
      {timeline}
    </div>
  );
}
