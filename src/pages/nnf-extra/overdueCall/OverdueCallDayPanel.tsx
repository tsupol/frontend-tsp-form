/* One day of โทรแจ้งค้างชำระ: the contracts the system called (UI 189 §5). One row per contract,
 * in the backend's order (not answered first), paged in the database and never re-sorted here.
 * The row is the one of เก็บค่างวด(รายวัน); what this page adds is the box with every call of the
 * day, since what became of each call is what the owner wants to read without opening anything. */

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { Alert, Badge, Button, DataTable } from 'tsp-form';
import { AlertTriangle, ArrowLeft, RefreshCw, X } from 'lucide-react';
import { Baht } from '../../../components/Baht';
import { DateTime } from '../../../components/DateTime';
import { useChatDock } from '../../../contexts/ChatDockContext';
import { translateApiError } from '../../../lib/apiErrors';
import { bangkokTime } from '../../../lib/format';
import { endText } from '../../../voice-call/voiceCall';
import { DayRow, EmptyState, Fig } from '../../accounting/CollectionDayListPanel';
import { tintBadgeStyle } from '../../accounting/collectionDailyTypes';
import { ContractMdmStoryWindow } from '../../inventory/mdm/ContractMdmStory';
import { CallBranchTable } from './OverdueCallCharts';
import {
  OUTCOME_COLOR, isOutcome, useOverdueCallDayList, useRefreshOverdueCalls,
  type CallDay, type CallListRow, type CallRow, type CallScope, type Outcome,
} from './overdueCallApi';

const OUTCOME_BADGE: Record<Exclude<Outcome, 'FAULT'>, 'success' | 'warning' | 'danger'> = {
  HEARD: 'success', EARLY: 'warning', MISSED: 'danger',
};
const OUTCOME_TEXT: Record<Outcome, string> = {
  HEARD: '', EARLY: 'text-warning-fg', MISSED: 'text-subtle', FAULT: 'text-subtle',
};

export function OverdueCallDayPanel({
  day, dayInfo, scope, dayBranch, outcome, pageIndex, pageSize, isMobile, onDayBranch, onOutcome, onPage, onClose,
}: {
  day: string;
  /** The day in the month's answer; absent while that month is loading. */
  dayInfo: CallDay | undefined;
  scope: CallScope;
  /** A shop picked in the day's table: narrows this list only ('' = none). */
  dayBranch: string;
  outcome: Outcome | '';
  pageIndex: number;
  pageSize: number;
  isMobile: boolean;
  onDayBranch: (branchId: string) => void;
  onOutcome: (o: Outcome | '') => void;
  onPage: (pageIndex: number, pageSize: number) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { openChat } = useChatDock();
  const refresh = useRefreshOverdueCalls();
  const [mdmContractId, setMdmContractId] = useState<number | null>(null);
  // The month already says nobody was called. Not trusted for today: calls keep ending.
  const noCalls = dayInfo != null && !dayInfo.is_today && dayInfo.rung_count === 0;
  const q = useOverdueCallDayList(
    { day, outcome, pageIndex, pageSize, scope: { ...scope, branchId: scope.branchId || dayBranch } }, !noCalls,
  );
  const data = q.data?.day === day ? q.data : undefined;
  const chips = (data?.outcomes ?? []).filter(o => isOutcome(o.code) && (o.contracts > 0 || o.code === outcome));

  const openChatFor = (contractId: number) => {
    if (window.matchMedia('(min-width: 768px)').matches) openChat(contractId);
    else navigate(`/admin/chat?contract=${contractId}`);
  };

  return (
    <div className="flex flex-col h-full min-h-0 bg-surface" data-testid="overdue-call-day">
      <div className="flex-none flex items-center min-h-panel-header-h px-4 border-b border-line gap-2">
        {isMobile && (
          <Button size="sm" variant="ghost" className="btn-icon-sm -ml-2" startIcon={<ArrowLeft />} onClick={onClose} aria-label={t('common.back')} />
        )}
        <span className="font-semibold text-sm whitespace-nowrap"><DateTime value={day} showTime={false} /></span>
        {(dayInfo?.is_today ?? data?.day === data?.today) && <Badge color="primary" size="xs">{t('collectionDaily.today')}</Badge>}
        <div className="ml-auto flex items-center gap-0.5 -mr-2">
          <Button size="sm" variant="ghost" className="btn-icon-sm" startIcon={<RefreshCw />} onClick={refresh} aria-label={t('collectionDaily.refresh')} />
          {!isMobile && <Button size="sm" variant="ghost" className="btn-icon-sm" startIcon={<X />} onClick={onClose} aria-label={t('common.close')} />}
        </div>
      </div>

      {dayInfo && dayInfo.rung_count > 0 && (
        <div className="flex-none px-4 py-2 border-b border-line flex flex-col gap-1 text-xs text-subtle tabular-nums">
          <div>
            {t('overdueCall.colCalled')} <Fig>{t('overdueCall.people', { count: dayInfo.rung_count })}</Fig> ({t('overdueCall.calls', { count: dayInfo.call_count })})
            {' · '}{t('overdueCall.answered')} <Fig>{dayInfo.answered_count}</Fig>
            {dayInfo.paid_after_count > 0 && (
              <>{' · '}{t('overdueCall.paidAfter')} <Fig>{dayInfo.paid_after_count}</Fig> (<Baht value={dayInfo.paid_after_amount} />)</>
            )}
          </div>
          {!scope.branchId && dayInfo.by_branch.length > 1 && (
            <div className="-ml-2 -mr-4 max-h-36 better-scroll [scrollbar-gutter:stable] text-fg">
              <CallBranchTable rows={dayInfo.by_branch} picked={dayBranch} onPick={onDayBranch} />
            </div>
          )}
        </div>
      )}

      {noCalls ? (
        <EmptyState text={t('overdueCall.noCallsOnDay')} />
      ) : q.isError && !data ? (
        <div className="p-4">
          <Alert color="danger" icon={<AlertTriangle />}
            actions={<Button size="sm" variant="outline" onClick={() => { void q.refetch(); }}>{t('collectionDaily.retry')}</Button>}>
            {translateApiError(q.error, t)}
          </Alert>
        </div>
      ) : !data ? (
        <div className="p-8 text-center text-subtle text-sm">{t('common.loading')}</div>
      ) : (
        <>
          {chips.length > 0 && (
            <div className="flex-none flex flex-wrap gap-1.5 px-4 py-2 border-b border-line" data-testid="overdue-call-filters">
              <Button size="sm" variant={outcome === '' ? 'solid' : 'outline'} color={outcome === '' ? 'primary' : 'default'}
                aria-pressed={outcome === ''} onClick={() => onOutcome('')}>
                {t('collectionDaily.allGroups')}
              </Button>
              {chips.map(({ code, contracts }) => {
                const o = code as Outcome;
                const on = outcome === o;
                return (
                  <Button key={o} size="sm" variant={on ? 'solid' : 'outline'} color={on ? 'primary' : 'default'} data-outcome={o}
                    aria-pressed={on} onClick={() => onOutcome(o)}
                    startIcon={<span className={`w-2 h-2 rounded-full inline-block ${on ? 'ring-[1.5px] ring-primary-contrast' : ''}`} style={{ background: OUTCOME_COLOR[o] }} />}>
                    {t(`overdueCall.outcome.${o}`)} {contracts}
                  </Button>
                );
              })}
            </div>
          )}
          <div className={`flex-1 min-h-0 flex flex-col transition-opacity ${q.isFetching && q.isPlaceholderData ? 'opacity-60' : ''}`}>
            {!data.total_rows ? (
              <EmptyState text={outcome ? t('collectionDaily.noRowsInGroup') : t('overdueCall.noCallsOnDay')}>
                {outcome && <Button size="sm" variant="outline" onClick={() => onOutcome('')}>{t('collectionDaily.showAll')}</Button>}
              </EmptyState>
            ) : (
              <DataTable<CallListRow>
                className="panel-datatable flex-1 min-h-0"
                data={data.rows ?? []}
                enablePagination
                pageIndex={pageIndex}
                pageSize={pageSize}
                pageSizeOptions={[50, 100, 200]}
                rowCount={data.total_rows}
                onPageChange={({ pageIndex: pi, pageSize: ps }) => onPage(pi, ps)}
                controlSize="sm"
                renderRow={({ original: r }) => (
                  <DayRow
                    r={r}
                    // The contact tab holds "สายในแอป", with each call's full sentence.
                    to={`/admin/contracts/search/${r.contract_id}?tab=contact`}
                    onChat={() => openChatFor(r.contract_id)}
                    onMdm={() => setMdmContractId(r.contract_id)}
                    calls={<CallBox r={r} />}
                    more={<CycleFacts r={r} />}
                  />
                )}
              />
            )}
          </div>
        </>
      )}
      <ContractMdmStoryWindow contractId={mdmContractId} onClose={() => setMdmContractId(null)} />
    </div>
  );
}

function OutcomeBadge({ code }: { code: string }) {
  const { t } = useTranslation();
  if (!isOutcome(code)) return <Badge size="xs" variant="outline">{t('overdueCall.outcome.OTHER')}</Badge>;
  return code === 'FAULT'
    ? <Badge size="xs" color="default" style={tintBadgeStyle(OUTCOME_COLOR.FAULT)}>{t('overdueCall.outcome.FAULT')}</Badge>
    : <Badge size="xs" color={OUTCOME_BADGE[code]}>{t(`overdueCall.outcome.${code}`)}</Badge>;
}

/** The day's result, every call that led to it, and how often this overdue round was called. */
function CallBox({ r }: { r: CallListRow }) {
  const { t } = useTranslation();
  return (
    <div className="rounded-md bg-bg border border-line px-2.5 py-1.5 flex flex-col gap-1 text-xs" data-testid="overdue-call-box" data-outcome={r.day_outcome}>
      <div><OutcomeBadge code={r.day_outcome} /></div>
      {r.calls.map(c => <CallLine key={c.call_id} c={c} />)}
      <div className="text-subtle">
        {t('overdueCall.cycle', { calls: r.cycle_call_count, days: r.cycle_call_days })}
        {!r.cycle_is_answered && <> · {t('overdueCall.cycleNeverAnswered')}</>}
      </div>
    </div>
  );
}

const seconds = (ms: number) => Math.round(ms / 1000);

function CallLine({ c }: { c: CallRow }) {
  const { t } = useTranslation();
  const outcome = isOutcome(c.outcome) ? c.outcome : null;
  const parts = c.is_answered
    ? [
      c.heard_ms != null && c.total_ms != null
        ? t('overdueCall.answeredHeard', { heard: seconds(c.heard_ms), total: seconds(c.total_ms) })
        : t('overdueCall.answered'),
      t(`overdueCall.callOutcome.${outcome ?? 'OTHER'}`),
    ]
    // Not picked up: the reason says it all, unless the fault was the system's.
    : [endText(t, 'caller', c.end_reason, null), ...(outcome === 'FAULT' ? [t('overdueCall.callOutcome.FAULT')] : [])];
  return (
    <div className="flex gap-2" data-testid="overdue-call-line">
      <span className="tabular-nums font-medium shrink-0">{bangkokTime(c.called_at)}</span>
      <span className={`min-w-0 ${outcome ? OUTCOME_TEXT[outcome] : 'text-subtle'}`}>{parts.join(' · ')}</span>
    </div>
  );
}

const CLOSE_REASONS = new Set(['PAID', 'WINDOW_END', 'CONTRACT_NOT_ACTIVE', 'NOT_IN_WINDOW', 'AMOUNT_NOT_SAYABLE', 'NO_PRIMARY']);

/** What happened after the calls, and what the system does next. */
function CycleFacts({ r }: { r: CallListRow }) {
  const { t } = useTranslation();
  const next = r.next_call_at ? <>{t('overdueCall.state.nextCall')} <DateTime value={r.next_call_at} /></>
    : r.cycle_state === 'WAITING' ? t('overdueCall.state.WAITING')
    : r.cycle_state === 'CALLING' ? t('overdueCall.state.CALLING')
    : r.cycle_state === 'ACKNOWLEDGED' ? t('overdueCall.state.ACKNOWLEDGED')
    : r.cycle_state === 'CLOSED' ? (
      <>{t('overdueCall.state.CLOSED')}{r.cycle_close_reason && CLOSE_REASONS.has(r.cycle_close_reason) && ` (${t(`overdueCall.closeReason.${r.cycle_close_reason}`)})`}</>
    ) : null;
  return (
    <>
      {r.customer_paid_at && (
        <span className="text-success-fg">
          {t(r.is_paid_after_call ? 'overdueCall.paidAfter' : 'overdueCall.paid')} <DateTime value={r.customer_paid_at} />
        </span>
      )}
      {next && <span data-testid="overdue-call-next">{next}</span>}
    </>
  );
}
