// "การเตือนของฉัน" — /admin/my-reminders (WO 2026-12-13 staff_personal_reminder_1992 §4.2),
// opened from the account menu. Every reminder of mine on every contract, soonest
// first; the closed ones (done / cancelled, latest first) behind the switch, read only.
//
// - Open list grouped: ถึงเวลาแล้ว (status DUE) → วันนี้ → พรุ่งนี้ → later days, by the
//   Bangkok day. A PENDING one whose time just passed stays under today until the
//   DB marks it DUE (≤ 1 minute).
// - Read when the page opens and when a reminder card comes in (ApprovalNotices) —
//   no polling of its own (WO §6).
// - No paging: the DB sends at most 200. More open than that → a line says so.
// - Not for deal-partner shops (their sessions can't call these RPCs).

import { useMemo, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Badge, Button, MobileHeader } from 'tsp-form';
import { ArrowRightFromLine, BellRing, Loader2, XCircle } from 'lucide-react';
import { DateTime } from '../../components/DateTime';
import { bangkokNow } from '../../components/appointmentReminder';
import {
  reminderErrorText, useMyReminders, useReminderCounts, useReminderNames, useStaffReminderOptions, useStaffRemindersAllowed, type ReminderScope,
} from './staffReminderApi';
import { dayWordOf } from './reminderTime';
import { ReminderList, type ReminderGroup } from './StaffReminderList';

function bangkokDay(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
}


export default function MyRemindersPage() {
  const { t } = useTranslation();
  const allowed = useStaffRemindersAllowed();
  const [scope, setScope] = useState<ReminderScope>('OPEN');
  const listQ = useMyReminders(null, scope, allowed);
  const { data: counts } = useReminderCounts();
  const optionsQ = useStaffReminderOptions();
  const names = useReminderNames();
  const items = useMemo(() => listQ.data?.items ?? [], [listQ.data]);

  const groups = useMemo<ReminderGroup[]>(() => {
    if (scope === 'CLOSED') return items.length ? [{ key: 'closed', title: null, items }] : [];
    const out: ReminderGroup[] = [];
    const due = items.filter(i => i.status === 'DUE');
    // Same word as the row's status badge (one thing, one word).
    if (due.length) out.push({ key: 'due', title: names.status('DUE', optionsQ.data?.statuses), due: true, items: due });
    const today = bangkokNow().date;
    for (const r of items.filter(i => i.status !== 'DUE')) {
      // A time already gone (not yet marked DUE) still belongs to today.
      const day = bangkokDay(r.remind_at) < today ? today : bangkokDay(r.remind_at);
      let g = out.find(x => x.key === day);
      if (!g) {
        const word = dayWordOf(`${day}T12:00:00+07:00`);
        g = {
          key: day,
          title: word ? <>{t(`staffReminder.day.${word}`)} · <DateTime value={`${day}T12:00:00+07:00`} showTime={false} /></>
            : <DateTime value={`${day}T12:00:00+07:00`} showTime={false} />,
          items: [],
        };
        out.push(g);
      }
      g.items.push(r);
    }
    return out;
  }, [items, scope, t, names, optionsQ.data]);

  if (!allowed) return <Navigate to="/admin" replace />;
  const more = scope === 'OPEN' && counts && counts.open > items.length && listQ.isSuccess;

  return (
    <>
      <MobileHeader className="mobile-header-scrolled-shadow md:hidden">
        <div className="mobile-header-start">
          <button
            className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current"
            aria-label={t('nav.openMenu', { defaultValue: 'Open menu' })}
            onClick={() => window.dispatchEvent(new CustomEvent('sidemenu:open'))}
          >
            <ArrowRightFromLine size={18} />
          </button>
        </div>
        <div className="mobile-header-title mobile-header-title-truncate">{t('staffReminder.pageTitle')}</div>
        <div className="mobile-header-end w-nav" />
      </MobileHeader>

      <div className="page-content flex flex-col gap-4 max-w-3xl" data-testid="my-reminders-page">
        <div className="flex items-center gap-2 max-md:hidden">
          <BellRing size={20} />
          <h1 className="heading-2">{t('staffReminder.pageTitle')}</h1>
        </div>

        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-1.5" role="radiogroup" aria-label={t('staffReminder.scopeLabel')}>
            {(['OPEN', 'CLOSED'] as const).map(s => (
              <Button
                key={s}
                size="sm"
                variant={scope === s ? 'solid' : 'outline'}
                color={scope === s ? 'primary' : 'default'}
                role="radio"
                aria-checked={scope === s}
                data-scope={s}
                onClick={() => setScope(s)}
              >
                {t(`staffReminder.scope.${s}`)}
              </Button>
            ))}
          </div>
          {counts && (
            <div className="flex items-center gap-1.5 text-xs text-subtle" data-testid="my-reminders-counts">
              {counts.due > 0 && <Badge size="xs" color="warning">{t('staffReminder.dueCount', { count: counts.due })}</Badge>}
              <span>{t('staffReminder.countsLine', { today: counts.today, open: counts.open })}</span>
            </div>
          )}
        </div>
        <p className="text-xs text-subtler -mt-2">{t('staffReminder.privateHint')}</p>

        {listQ.isLoading && (
          <div className="p-8 flex items-center justify-center text-subtler text-sm">
            <Loader2 size={16} className="animate-spin mr-2" />{t('common.loading')}
          </div>
        )}
        {listQ.isError && (
          <div className="alert alert-danger"><XCircle size={16} /><span>{reminderErrorText(listQ.error, t)}</span></div>
        )}
        {listQ.isSuccess && items.length === 0 && (
          <div className="p-8 text-center text-sm text-subtle" data-testid="my-reminders-empty">
            {scope === 'OPEN' ? t('staffReminder.pageEmpty') : t('staffReminder.pageEmptyClosed')}
          </div>
        )}

        <ReminderList groups={groups} showContract />

        {more && <div className="text-xs text-subtle">{t('staffReminder.moreThanShown', { shown: items.length, open: counts!.open })}</div>}
        {scope === 'CLOSED' && listQ.isSuccess && items.length >= (listQ.data?.limit ?? 200) && (
          <div className="text-xs text-subtle">{t('staffReminder.closedLatestOnly', { count: listQ.data?.limit ?? 200 })}</div>
        )}
      </div>
    </>
  );
}
