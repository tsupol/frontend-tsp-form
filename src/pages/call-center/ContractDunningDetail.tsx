// 4-tab contract detail for the collector: Overview / Installments / Contacts / History.
// Overview hosts inline click-to-edit summary + inline log-activity (no modals —
// high-frequency workflow). Reads v_my_book row for header data.

import { useState, useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, TextArea, Tooltip, useSnackbarContext } from 'tsp-form';
import {
  Phone, Pencil, CheckCircle, XCircle,
  Users, Save, Clock, Flag, CalendarClock,
  MessageSquare, Cloud, Truck, Undo2, Info, Receipt, Briefcase,
  Repeat,
  BellRing, Scale, Star,
} from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { useChatDock } from '../../contexts/ChatDockContext';
import { DateTime } from '../../components/DateTime';
import { formatTel, fmtCurrency } from '../../lib/format';
import {
  ccKeys, useFlagLevels,
  useActiveAppointment, useContractIcloud,
  focusAdd, focusRemove, setDunningSummary, overdueColor,
  type BookRow, type InstallmentRow, type ContactBook,
} from './callCenterApi';
import {
  FlagPair, SkipReasonBadge, DunningStatusBadge,
  DeviceContextBadges, AppointmentBadge, DeviceLink,
} from './ccBadges';
import { FlagChangeModal, PromiseModal, IcloudRevealButton } from './DunningActions';
import { AppointmentSetKindModal, AppointmentSetReminderModal } from '../contracts/AppointmentModals';
import { ReminderMark, useAppointmentReminderRow } from '../../components/appointmentReminder';
import { AppointmentKindBadge, useAppointmentKinds } from '../contracts/appointmentKinds';
import { OverflowTabs } from '../../components/OverflowTabs';
import { SendToRepoModal, type SendToRepoDirection } from './SendToRepoModal';
import { RepoLegalDialog, useRepoActions } from '../repo/RepoLegalPanel';
import { DeviceSignalsPanel, deviceSignalsKey, useDeviceSignals } from '../../components/DeviceSignalsPanel';
import { DetailLine } from '../../components/DetailLine';
import { ContactValue } from '../../components/ContactValue';
import { contactHref } from '../../lib/contactLink';
import { MdmReliefPanel } from '../inventory/mdm/MdmReliefPanel';
import { useMdmEnabled } from '../../hooks/useMdmEnabled';
import { useBoxSize } from '../../hooks/useBoxSize';
import { InstallmentPaymentsModal } from '../../components/installmentPayments/InstallmentPaymentsModal';
import { PaySignal } from '../../components/paySignal/PaySignal';
import { HomePin } from '../../components/homePin/HomePin';
import { FieldFindMark } from '../../components/fieldFind/FieldFindMark';
import { PanelHeaderCode } from '../../components/PanelHeaderCode';
import { DunningTimeline, useSummaryTail } from './DunningTimeline';
import { ContactLogForm } from './ContactLogForm';
import { ContractOccupationRows } from '../../components/occupation/OccupationRows';
import { Baht } from '../../components/Baht';

type DetailTab = 'overview' | 'installments' | 'contacts' | 'history';
const TABS: DetailTab[] = ['overview', 'installments', 'contacts', 'history'];

// ── Overview tab ─────────────────────────────────────────────────────────────

function SummaryBlock({ row }: { row: BookRow }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { addSnackbar } = useSnackbarContext();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(row.summary ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const { tailProps, toggle } = useSummaryTail(editing ? null : row.summary);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = editorRef.current;
    if (!editing || !el) return;
    const end = el.value.length;
    el.focus();
    el.setSelectionRange(end, end);
    el.scrollTop = el.scrollHeight;
  }, [editing]);

  useEffect(() => { setDraft(row.summary ?? ''); setEditing(false); }, [row.contract_id, row.summary]);

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await setDunningSummary(row.contract_id, draft.trim());
      queryClient.invalidateQueries({ queryKey: ccKeys.bookRow(row.contract_id) });
      queryClient.invalidateQueries({ queryKey: ccKeys.timeline(row.contract_id) });
      queryClient.invalidateQueries({ queryKey: ['cc', 'book'] });
      setEditing(false);
      addSnackbar({
        message: <div className="alert alert-success"><CheckCircle size={18} /><span>{t('callCenter.summarySaved')}</span></div>,
        type: 'success', duration: 2500,
      });
    } catch (err) {
      setError(err instanceof ApiError ? (err.message || t('common.error')) : t('common.error'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-warning-soft border border-warning-border rounded-md px-3 py-2.5">
      <div className="flex items-center justify-between gap-2 mb-1">
        <span className="text-xs font-medium text-subtle">{t('callCenter.summary')}</span>
        {!editing && toggle && <span className="ml-auto">{toggle}</span>}
        {!editing && (
          <button
            className="text-xs text-primary-fg hover:underline inline-flex items-center gap-1 bg-transparent border-none p-0 cursor-pointer"
            onClick={() => setEditing(true)}
          >
            <Pencil size={12} />{t('callCenter.editSummary')}
          </button>
        )}
      </div>
      {editing ? (
        <div className="flex flex-col gap-2">
          {/* Tall enough for the note (4–12 lines, then it scrolls), and opened with the
              caret after the last line — collectors add each day's line at the bottom. */}
          <TextArea
            ref={editorRef}
            className="w-full"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={t('callCenter.summaryPlaceholder')}
            rows={Math.min(12, Math.max(4, draft.split(/\r?\n/).length + 1))}
          />
          {error && <div className="alert alert-danger"><XCircle size={16} /><span>{error}</span></div>}
          <div className="flex gap-2">
            <Button color="primary" size="sm" disabled={saving || !draft.trim()} onClick={save} startIcon={<Save size={14} />}>
              {t('common.save')}
            </Button>
            <Button variant="ghost" size="sm" disabled={saving} onClick={() => { setDraft(row.summary ?? ''); setEditing(false); setError(''); }}>
              {t('common.cancel')}
            </Button>
          </div>
        </div>
      ) : (
        <div {...tailProps}>
          <button
            className="text-sm text-left w-full bg-transparent border-none p-0 cursor-text whitespace-pre-wrap"
            onClick={() => setEditing(true)}
          >
            {row.summary
              ? row.summary
              : <span className="text-subtler italic">{t('callCenter.summaryEmpty')}</span>}
          </button>
        </div>
      )}
      {row.summary_at && !editing && (
        <div className="text-xs text-subtle mt-1.5 flex items-center gap-1">
          <Clock size={11} className="shrink-0" />
          <span>{t('callCenter.summaryUpdated')}</span>
          <DateTime value={row.summary_at} />
        </div>
      )}
    </div>
  );
}

// The same form as the contact panel and the queue (ContactLogForm): 7 kinds,
// note required for "other channel" and "note" (WO 1967 §3.3).
function LogActivity({ row }: { row: BookRow }) {
  const { t } = useTranslation();
  return (
    <section className="border-t border-line pt-4 flex flex-col gap-3">
      <h3 className="text-sm font-medium">{t('callCenter.logAction')}</h3>
      <ContactLogForm contractId={row.contract_id} />
    </section>
  );
}

function OverviewTab({ row, hideLog }: { row: BookRow; hideLog?: boolean }) {
  const { t } = useTranslation();
  const { data: flagLevels } = useFlagLevels();
  const queryClient = useQueryClient();
  const [flagOpen, setFlagOpen] = useState(false);
  const [promiseOpen, setPromiseOpen] = useState(false);
  const [kindOpen, setKindOpen] = useState(false);
  const [remindOpen, setRemindOpen] = useState(false);
  const { data: kinds } = useAppointmentKinds();
  const [repoDirection, setRepoDirection] = useState<SendToRepoDirection | null>(null);
  const lastRepoDirection = useRef<SendToRepoDirection>('send');
  if (repoDirection) lastRepoDirection.current = repoDirection;
  // In the repo + legal pool = the evaluator permits POOL_TO_REPO (never the role, WO 1987 §5).
  const { data: repoActions } = useRepoActions(row.contract_id);
  const isPoolMember = !!repoActions?.some((a) => a.action_code === 'POOL_TO_REPO' && a.is_permitted);
  const [repoLegalOpen, setRepoLegalOpen] = useState(false);

  const { data: appointment } = useActiveAppointment(row.contract_id);
  const { data: remindRow } = useAppointmentReminderRow(appointment?.appointment_id, !!appointment);
  const { data: icloud } = useContractIcloud(row.contract_id);
  // MDM + NNF app facts for the device the customer holds (DELIVERY 2026-10-01
  // §1) — shown inside the device box, under whichever device they describe.
  const { data: signals } = useDeviceSignals(row.contract_id);
  const mdmEnabled = useMdmEnabled();
  const signalLines = signals
    ? <DeviceSignalsPanel contractId={row.contract_id} signals={signals} bare showLocate />
    : null;

  const refreshRow = () => {
    queryClient.invalidateQueries({ queryKey: ccKeys.bookRow(row.contract_id) });
    queryClient.invalidateQueries({ queryKey: ccKeys.timeline(row.contract_id) });
    queryClient.invalidateQueries({ queryKey: ccKeys.appointment(row.contract_id) });
    queryClient.invalidateQueries({ queryKey: ['cc', 'book'] });
    queryClient.invalidateQueries({ queryKey: deviceSignalsKey(row.contract_id) });
    queryClient.invalidateQueries({ queryKey: ['repo'] });
  };

  // open_promise_date is the sortable column; the appointment view carries the
  // note. Prefer whichever date is present.
  const promiseDate = appointment?.appointment_date ?? row.open_promise_date;

  return (
    <div className="flex flex-col gap-4 p-4">
      <SummaryBlock row={row} />

      {/* Flags + status. The flag pair carries a "change" button. */}
      <div className="flex items-center gap-3 flex-wrap">
        <FlagPair
          auto={row.auto_flag_level}
          manual={row.manual_flag_level}
          divergent={row.flag_divergent}
          levels={flagLevels}
          showLabels
        />
        <Button variant="ghost" size="sm" startIcon={<Flag size={14} />} onClick={() => setFlagOpen(true)}>
          {t('callCenter.changeFlag')}
        </Button>
        <DunningStatusBadge status={row.dunning_status} />
        <SkipReasonBadge reason={row.dunning_skip_reason} />
        {/* Send to the repo team now (§2) — or take it back. The backend
            decides who may; a refusal comes back as a translated error.
            A member of the repo + legal pool gets the pool's buttons instead, in the ยึด/คดี
            window — never both, they call the same RPC (WO 1987 header §4). */}
        {isPoolMember && (
          <Button variant="outline" size="sm" startIcon={<Scale size={14} />} onClick={() => setRepoLegalOpen(true)} data-action="OPEN_REPO_LEGAL">
            {t('repoLegal.tab')}
          </Button>
        )}
        {!isPoolMember && row.dunning_status === 'ACTIVE' && (
          <Button variant="outline" size="sm" startIcon={<Truck size={14} className="text-danger-fg" />} onClick={() => setRepoDirection('send')}>
            {t('callCenter.sendToRepo.button')}
          </Button>
        )}
        {!isPoolMember && row.dunning_status === 'WAIT_FOR_REPO' && (
          <Button variant="outline" size="sm" startIcon={<Undo2 size={14} />} onClick={() => setRepoDirection('takeBack')}>
            {t('callCenter.sendToRepo.takeBackButton')}
          </Button>
        )}
      </div>

      {/* Appointment (promise) — badge if one stands, else the "log promise" CTA */}
      <div className="flex items-center gap-2 flex-wrap">
        {promiseDate ? (
          <>
            <AppointmentBadge date={promiseDate} time={appointment?.appointment_time} />
            <AppointmentKindBadge code={appointment?.appointment_kind} kinds={kinds} />
            {remindRow && remindRow.id === appointment?.appointment_id && (
              <ReminderMark scope={remindRow.remind_scope} remindTime={remindRow.remind_time} reminded={!!remindRow.reminded_at} />
            )}
            {appointment?.appointment_note && (
              <span className="text-xs text-subtle truncate">{appointment.appointment_note}</span>
            )}
            <Button variant="ghost" size="sm" startIcon={<CalendarClock size={14} />} onClick={() => setPromiseOpen(true)}>
              {t('callCenter.reschedulePromise')}
            </Button>
            {mdmEnabled && appointment && (
              <Button variant="ghost" size="sm" startIcon={<Repeat size={14} />} onClick={() => setKindOpen(true)}>
                {t('contract.appointmentKind.switchButton')}
              </Button>
            )}
            {appointment && (
              <Button variant="ghost" size="sm" startIcon={<BellRing size={14} />} onClick={() => setRemindOpen(true)}>
                {t('appointmentReminder.changeButton')}
              </Button>
            )}
          </>
        ) : (
          <Button variant="outline" size="sm" startIcon={<CalendarClock size={14} />} onClick={() => setPromiseOpen(true)}>
            {t('callCenter.logPromise')}
          </Button>
        )}
      </div>

      {/* 24-hour relief: near the promise, because it happens when the customer
          calls to say they'll transfer. The queue panel draws its own (hideLog). */}
      {mdmEnabled && !hideLog && <MdmReliefPanel serial={row.mdm_serial} onGranted={refreshRow} bare />}

      {/* Money */}
      <div className="grid grid-cols-2 gap-3 text-sm">
        <div>
          <div className="text-xs text-subtle">{t('callCenter.outstanding')}</div>
          <div className="font-medium"><Baht value={row.outstanding} /></div>
        </div>
        <div>
          <div className="text-xs text-subtle">{t('callCenter.overdueAmount')}</div>
          <div className="font-medium">
            <Baht value={row.overdue_amount} />
            {row.overdue_count > 0 && (
              <span className="text-subtle text-xs ml-1">
                ({t('callCenter.installmentsOverdue', { count: row.overdue_count })})
              </span>
            )}
          </div>
        </div>
        {row.is_overdue && (
          <div>
            <div className="text-xs text-subtle">{t('callCenter.overdueDaysShort', { n: row.overdue_days })}</div>
            <div>
              <Badge size="sm" color={overdueColor(row.overdue_days)}>
                {t('callCenter.overdueDays', { n: row.overdue_days })}
              </Badge>
            </div>
          </div>
        )}
        {row.next_due_date && (
          <div>
            <div className="text-xs text-subtle">{t('callCenter.nextDue')}</div>
            <div className="flex items-center gap-1.5">
              <DateTime value={row.next_due_date} showTime={false} />
              {row.next_due_amount != null && <span className="text-subtle text-xs"><Baht value={row.next_due_amount} /></span>}
            </div>
          </div>
        )}
      </div>

      {/* Late fee — separate line, capped balance, never summed into overdue */}
      {row.late_fee_balance > 0 && (
        <div className="text-sm text-subtle">
          {t('callCenter.lateFeeAccrued', {
            fee: fmtCurrency(row.late_fee_balance),
            perDay: fmtCurrency(row.late_fee_per_day),
          })}
        </div>
      )}

      {/* Device — model + code link, context badges, loaner identity */}
      {(row.device_code_display || row.product_display_name || row.device_in_repair || row.device_deposited || row.has_loaner) && (
        <div className="flex flex-col gap-2 border border-line rounded-md p-3">
          {/* Same label / value columns as the status lines below. */}
          <DetailLine label={t('callCenter.boundDevice')}>
            {(row.device_code_display || row.product_display_name) ? (
              <DeviceLink
                deviceId={row.device_id}
                code={row.device_code_display}
                product={row.product_display_name}
                stacked
                className="text-sm"
              />
            ) : (
              <span className="text-subtler text-xs">{t('callCenter.noDevice')}</span>
            )}
          </DetailLine>
          {signals && !signals.device_is_loaner && signalLines}
          {(row.device_in_repair || row.device_deposited || row.has_loaner) && (
            <div className="flex items-center gap-1.5 flex-wrap">
              <DeviceContextBadges
                inRepair={row.device_in_repair}
                deposited={row.device_deposited}
                hasLoaner={row.has_loaner}
              />
            </div>
          )}
          {row.has_loaner && (row.loaner_code_display || row.loaner_product_display_name) && (
            <DetailLine label={t('callCenter.loanerDevice')}>
              <DeviceLink
                deviceId={row.loaner_device_id}
                code={row.loaner_code_display}
                product={row.loaner_product_display_name}
                stacked
                className="text-sm"
              />
            </DetailLine>
          )}
          {signals?.device_is_loaner && signalLines}
        </div>
      )}

      {/* iCloud pool account — Apple ID + audited reveal */}
      {icloud?.device_icloud_account_id && (
        <div className="flex flex-col gap-2 border border-line rounded-md p-3">
          <div className="flex items-center gap-2 text-sm">
            <Cloud size={15} className="text-subtle shrink-0" />
            <span className="text-xs text-subtle shrink-0">{t('callCenter.icloudAppleId')}</span>
            <span className="font-medium truncate">
              {icloud.device_icloud_apple_id || icloud.device_icloud_email || '—'}
            </span>
          </div>
          <IcloudRevealButton accountId={icloud.device_icloud_account_id} />
        </div>
      )}

      {!hideLog && <LogActivity row={row} />}

      <FlagChangeModal
        open={flagOpen}
        contractId={row.contract_id}
        currentManual={row.manual_flag_level}
        onClose={() => setFlagOpen(false)}
        onChanged={refreshRow}
      />
      <RepoLegalDialog
        open={repoLegalOpen}
        contractId={row.contract_id}
        contractCode={row.contract_code_display}
        onClose={() => setRepoLegalOpen(false)}
      />
      <SendToRepoModal
        open={!!repoDirection}
        direction={repoDirection ?? lastRepoDirection.current}
        contractId={row.contract_id}
        contractCode={row.contract_code_display}
        onClose={() => setRepoDirection(null)}
        onChanged={refreshRow}
      />
      <PromiseModal
        open={promiseOpen}
        contractId={row.contract_id}
        contractCode={row.contract_code_display}
        onClose={() => setPromiseOpen(false)}
        onSaved={refreshRow}
      />
      <AppointmentSetKindModal
        open={kindOpen}
        onClose={() => setKindOpen(false)}
        onSuccess={refreshRow}
        contractId={row.contract_id}
        contractCode={row.contract_code_display}
        appointment={appointment ? { id: appointment.appointment_id, date: appointment.appointment_date, kind: appointment.appointment_kind } : null}
      />
      <AppointmentSetReminderModal
        open={remindOpen}
        onClose={() => setRemindOpen(false)}
        onSuccess={refreshRow}
        contractId={row.contract_id}
        contractCode={row.contract_code_display}
        appointment={appointment ? { id: appointment.appointment_id, date: appointment.appointment_date } : null}
      />
    </div>
  );
}

// ── Installments tab (payment_state, NEVER status) ──────────────────────────

function paymentStateColor(state: string): 'success' | 'danger' | 'warning' | 'info' | 'default' {
  switch (state) {
    case 'PAID': return 'success';
    case 'OVERDUE': return 'danger';
    case 'PARTIAL': return 'warning';
    case 'DUE_TODAY': return 'warning';
    case 'UPCOMING': return 'info';
    default: return 'default';
  }
}

function InstallmentsTab({ contractId }: { contractId: number }) {
  const { t } = useTranslation();
  const { data, isLoading } = useQuery({
    queryKey: ccKeys.installments(contractId),
    queryFn: () => apiClient.get<InstallmentRow[]>(`/v_installments?contract_id=eq.${contractId}&order=pay_no.asc`),
  });
  const [paymentsOf, setPaymentsOf] = useState<number | null>(null);

  if (isLoading) return <div className="p-4 text-subtle">{t('common.loading')}</div>;
  if (!data || data.length === 0) return <div className="p-4 text-subtler">{t('callCenter.noInstallments')}</div>;

  return (
    <div className="p-4">
      <div className="divide-y divide-line border border-line rounded-md overflow-hidden">
        {data.map(inst => (
          <div key={inst.id} className="flex items-center gap-3 px-3 py-2 text-sm">
            <span className="text-subtle w-8 shrink-0">#{inst.pay_no}</span>
            <div className="flex-1 min-w-0">
              <DateTime value={inst.due_date} showTime={false} className="text-sm" />
              {inst.payment_state === 'OVERDUE' && inst.days_past_due > 0 && (
                <span className="text-xs text-danger-fg ml-2">{t('callCenter.daysPastDue', { n: inst.days_past_due })}</span>
              )}
            </div>
            <div className="text-right shrink-0">
              <div className="font-medium"><Baht value={inst.due_amount} /></div>
              {inst.outstanding_amount > 0 && inst.outstanding_amount !== inst.due_amount && (
                <div className="text-xs text-subtle">{t('callCenter.outstandingAmount')} <Baht value={inst.outstanding_amount} /></div>
              )}
            </div>
            <Badge size="sm" color={paymentStateColor(inst.payment_state)}>
              {t(`callCenter.paymentState.${inst.payment_state}`, { defaultValue: inst.payment_state })}
            </Badge>
            {/* No money in this installment yet → nothing to show (mig 1668 §3.1). */}
            <Button
              variant="ghost"
              size="xs"
              startIcon={<Receipt size={14} />}
              disabled={!(inst.paid_amount > 0)}
              onClick={() => setPaymentsOf(inst.id)}
              data-testid="installment-payments-open"
              className="shrink-0"
            >
              {t('installmentPayments.open')}
            </Button>
          </div>
        ))}
      </div>
      <InstallmentPaymentsModal installmentId={paymentsOf} onClose={() => setPaymentsOf(null)} />
    </div>
  );
}

// ── Contacts tab ─────────────────────────────────────────────────────────────

function ContactsTab({ contractId }: { contractId: number }) {
  const { t } = useTranslation();
  const { data, isLoading } = useQuery({
    queryKey: ccKeys.contacts(contractId),
    queryFn: async () => {
      const rows = await apiClient.get<ContactBook[]>(`/v_contract_contact_book?contract_id=eq.${contractId}`);
      return rows[0] ?? null;
    },
  });

  if (isLoading) return <div className="p-4 text-subtle">{t('common.loading')}</div>;
  if (!data) return <div className="p-4 text-subtler">{t('callCenter.noContacts')}</div>;

  const telLink = (tel: string) => (
    <a href={`tel:${tel.replace(/\D/g, '')}`} className="text-primary-fg hover:underline inline-flex items-center gap-1">
      <Phone size={13} />{formatTel(tel)}
    </a>
  );

  return (
    <div className="p-4 flex flex-col gap-4">
      {/* Customer channels */}
      <div className="flex flex-col gap-2">
        {data.customer_tel && (
          <div className="flex items-center gap-2 text-sm">
            <span className="text-xs text-subtle w-20 shrink-0">{t('callCenter.customerTel')}</span>
            {telLink(data.customer_tel)}
          </div>
        )}
        {data.customer_tel2 && (
          <div className="flex items-center gap-2 text-sm">
            <span className="text-xs text-subtle w-20 shrink-0">{t('callCenter.customerTel2')}</span>
            {telLink(data.customer_tel2)}
          </div>
        )}
        {data.other_contacts?.map((c, i) => (
          <div key={i} className="flex items-center gap-2 text-sm">
            <span className="text-xs text-subtle w-20 shrink-0">
              {t(`callCenter.contactType.${c.contact_type}`, { defaultValue: c.contact_type })}
            </span>
            {contactHref(c.value) ? (
              <ContactValue value={c.value} text={c.label || c.value} />
            ) : (
              <span className="truncate">{c.label ? `${c.label}: ${c.value}` : c.value}</span>
            )}
          </div>
        ))}
      </div>

      {/* Occupation + workplace contacts: the caller often learns these on the call (UI 179 §2 D). */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <Briefcase size={14} className="text-subtle" />
          <span className="text-sm font-medium">{t('occupation.title')}</span>
        </div>
        <ContractOccupationRows contractId={contractId} />
      </div>

      {/* References */}
      {data.references?.length > 0 && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <Users size={14} className="text-subtle" />
            <span className="text-sm font-medium">{t('callCenter.references')}</span>
          </div>
          <div className="text-xs text-subtler">{t('callCenter.referencesHint')}</div>
          <div className="divide-y divide-line border border-line rounded-md">
            {data.references.map(ref => (
              <div key={ref.reference_id} className="px-3 py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-medium truncate">{ref.name || '—'}</div>
                  {ref.relation && <div className="text-xs text-subtle">{ref.relation}</div>}
                </div>
                {ref.tel && telLink(ref.tel)}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ── History tab (immutable timeline) ────────────────────────────────────────

function HistoryTab({ row }: { row: BookRow }) {
  return (
    <div className="p-4">
      <DunningTimeline contractId={row.contract_id} summary={{ text: row.summary, at: row.summary_at }} />
    </div>
  );
}

// ── Container ────────────────────────────────────────────────────────────────

export function ContractDunningDetail({
  contractId, isMobile, initialTab, onTabChange, embedded,
}: {
  contractId: number;
  isMobile: boolean;
  initialTab?: DetailTab;
  onTabChange?: (t: DetailTab) => void;
  /** Inside the dunning queue's work panel: that panel already has the header
   *  (chat, focus) and the result form, so they are left out here and the body
   *  grows with its content instead of scrolling on its own. */
  embedded?: boolean;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { addSnackbar } = useSnackbarContext();
  const { openChat } = useChatDock();
  const [activeTab, setActiveTab] = useState<DetailTab>(initialTab ?? 'overview');
  const [focusPending, setFocusPending] = useState(false);
  // Inner width of the header: under 380px the labelled buttons leave no room for the code.
  const [headRef, headBox] = useBoxSize({ w: 600, h: 0 });
  const headNarrow = headBox.w < 380;

  // Desktop opens the floating dock so the collector keeps the dunning detail
  // on screen while replying. Mobile has no dock — chat is a full page there.
  const handleChatCustomer = () => {
    if (isMobile) navigate(`/admin/chat?contract=${contractId}`);
    else openChat(contractId);
  };

  useEffect(() => { if (initialTab) setActiveTab(initialTab); }, [initialTab]);

  const { data: row, isLoading, isError } = useQuery({
    queryKey: ccKeys.bookRow(contractId),
    queryFn: async () => {
      const rows = await apiClient.get<BookRow[]>(`/v_my_book?contract_id=eq.${contractId}`);
      return rows[0] ?? null;
    },
  });

  const toggleFocus = async () => {
    if (!row) return;
    setFocusPending(true);
    try {
      const res = row.on_focus ? await focusRemove(contractId) : await focusAdd(contractId);
      queryClient.setQueryData(ccKeys.bookRow(contractId), { ...row, on_focus: res.on_focus });
      queryClient.invalidateQueries({ queryKey: ['cc', 'book'] });
    } catch {
      addSnackbar({
        message: <div className="alert alert-danger"><XCircle size={18} /><span>{t('common.error')}</span></div>,
        type: 'error', duration: 2500,
      });
    } finally {
      setFocusPending(false);
    }
  };

  const switchTab = (tab: DetailTab) => { setActiveTab(tab); onTabChange?.(tab); };

  if (isLoading) return <div className="p-4 text-subtle">{t('common.loading')}</div>;
  // v_my_book holds only the viewer's own book, so a supervisor opening another
  // collector's customer from the queue gets no row: the queue panel above still
  // works for them (its RPCs check permission themselves).
  if (embedded && !isError && !row) {
    return <div className="px-4 py-3 text-xs text-subtler">{t('dunningQueue.detailOwnerOnly')}</div>;
  }
  // Opened by URL (?contract=) for a contract someone else holds: say so, not "error".
  if (!isError && !row) {
    return (
      <div className="p-4" data-not-in-book>
        <div className="alert alert-info"><Info size={18} /><span>{t('callCenter.notInMyBook')}</span></div>
      </div>
    );
  }
  if (isError || !row) {
    return (
      <div className="p-4">
        <div className="alert alert-danger"><XCircle size={18} /><span>{t('common.error')}</span></div>
      </div>
    );
  }

  const focusLabel = row.on_focus ? t('callCenter.removeFromFocus') : t('callCenter.addToFocus');

  return (
    <div className={embedded ? 'flex flex-col' : 'flex flex-col h-full'}>
      {!isMobile && !embedded && (
        // Narrow pane (iPad portrait): the name goes under the code instead of either being cut,
        // and the two buttons drop to their icons so they stay on the right of both lines.
        <div ref={headRef} className="flex-none flex items-center gap-2 min-h-panel-header-h px-4 py-1 border-b border-line">
          <div className="flex flex-wrap items-center gap-x-2 min-w-0 flex-1" data-testid="cc-detail-head">
            {/* Same order and sizes as the contract page's header: code + copy, then the pay
                signal, the home pin and the radar touching, all 16. -ml-1 leaves 4 after the
                code: the widest that still fits beside the two icon buttons at iPad portrait
                (197 of 198px). With the radar too it doesn't fit there: the marks drop to the
                second line, and the name gives way beside them instead of taking a third. */}
            <PanelHeaderCode code={row.contract_code_display} />
            <div className="flex items-center shrink-0 -ml-1">
              <PaySignal row={row} contractId={row.contract_id} size={16} />
              <HomePin contractId={row.contract_id} known={row.home_known} canView={row.can_view_location} size={16} />
              <FieldFindMark row={row} />
            </div>
            {/* Down 1.5px: this font sets its letters high, off the code's baseline (measured). */}
            <span className={`text-sm text-subtle truncate min-w-0 max-w-full relative top-[1.5px] ${row.field_find_open === true ? 'flex-[1_1_5rem]' : ''}`}>{row.customer_name}</span>
          </div>
          <div className="shrink-0 flex items-center gap-2">
            <Tooltip content={t('callCenter.chatCustomer')} disabled={!headNarrow}>
              <Button
                variant="outline"
                size="sm"
                startIcon={<MessageSquare />}
                aria-label={t('callCenter.chatCustomer')}
                onClick={handleChatCustomer}
              >
                {headNarrow ? undefined : t('callCenter.chatCustomer')}
              </Button>
            </Tooltip>
            <Tooltip content={focusLabel} disabled={!headNarrow}>
              <Button
                variant={row.on_focus ? 'outline' : 'solid'}
                color="primary"
                size="sm"
                disabled={focusPending}
                startIcon={headNarrow ? <Star className={row.on_focus ? 'fill-current' : ''} /> : undefined}
                aria-label={focusLabel}
                onClick={toggleFocus}
              >
                {headNarrow ? undefined : focusLabel}
              </Button>
            </Tooltip>
          </div>
        </div>
      )}

      <OverflowTabs
        tabs={TABS}
        activeTab={activeTab}
        onTabChange={switchTab}
        renderLabel={(tab) => {
          if (tab === 'overview') return t('callCenter.tabOverview');
          if (tab === 'installments') return t('callCenter.tabInstallments');
          if (tab === 'history') return t('callCenter.tabHistory');
          return t('callCenter.tabContacts');
        }}
      />

      <div className={embedded ? '' : 'flex-1 min-h-0 overflow-y-auto better-scroll'}>
        {isMobile && !embedded && (
          <div className="px-4 pt-3 flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              startIcon={<MessageSquare size={14} />}
              onClick={handleChatCustomer}
            >
              {t('callCenter.chatCustomer')}
            </Button>
            <Button
              variant={row.on_focus ? 'outline' : 'solid'}
              color="primary"
              size="sm"
              disabled={focusPending}
              onClick={toggleFocus}
            >
              {row.on_focus ? t('callCenter.removeFromFocus') : t('callCenter.addToFocus')}
            </Button>
          </div>
        )}
        {activeTab === 'overview' && <OverviewTab row={row} hideLog={embedded} />}
        {activeTab === 'installments' && <InstallmentsTab contractId={contractId} />}
        {activeTab === 'contacts' && <ContactsTab contractId={contractId} />}
        {activeTab === 'history' && <HistoryTab row={row} />}
      </div>
    </div>
  );
}
