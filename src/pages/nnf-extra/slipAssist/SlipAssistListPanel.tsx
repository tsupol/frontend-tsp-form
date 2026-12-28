/* The slips behind ช่วยตรวจสลิป (UI 191 §5): one day's, flagged first, or every slip still waiting for
 * staff, oldest first. One row per slip in the backend's order, paged in the database and never
 * re-sorted here. Read only: approving and rejecting stay on the slip review page, one press away. */

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Badge, Button, DataTable } from 'tsp-form';
import { AlertTriangle, ArrowLeft, RefreshCw, X } from 'lucide-react';
import { Baht } from '../../../components/Baht';
import { DateTime } from '../../../components/DateTime';
import { EntityCodeLink } from '../../../components/EntityCodeLink';
import { useMyPermissions } from '../../../hooks/useMyPermissions';
import { translateApiError } from '../../../lib/apiErrors';
import { EmptyState, Fig } from '../../accounting/CollectionDayListPanel';
import { SlipBranchTable } from './SlipAssistCharts';
import {
  PART_COLOR, RESULT_PART, isResult, useRefreshSlipAssist, useSlipAssistList,
  type SlipCheck, type SlipDay, type SlipDuplicate, type SlipFilter, type SlipResult, type SlipRowData, type SlipScope,
} from './slipAssistApi';

export function SlipAssistListPanel({
  day, dayInfo, scope, dayBranch, filter, pageIndex, pageSize, isMobile, onDayBranch, onFilter, onPage, onClose,
}: {
  /** null = every slip still waiting, whatever its day. */
  day: string | null;
  /** The day in the month's answer; absent for the waiting list and while that month is loading. */
  dayInfo: SlipDay | undefined;
  scope: SlipScope;
  /** A shop picked in the day's table: narrows this list only ('' = none). */
  dayBranch: string;
  filter: SlipFilter;
  pageIndex: number;
  pageSize: number;
  isMobile: boolean;
  onDayBranch: (branchId: string) => void;
  onFilter: (f: SlipFilter) => void;
  onPage: (pageIndex: number, pageSize: number) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const refresh = useRefreshSlipAssist();
  // The month already says no slip came in. Not trusted for today: they keep coming.
  const noSlips = dayInfo != null && !dayInfo.is_today && dayInfo.slip_count === 0;
  const listScope = { ...scope, branchId: scope.branchId || (day ? dayBranch : '') };
  const q = useSlipAssistList({ day, filter, pageIndex, pageSize, scope: listScope }, !noSlips);
  const data = q.data && q.data.day === day ? q.data : undefined;
  // Filtered to the waiting ones, the answer counts only those; the buttons keep the whole day's.
  const wholeDayQ = useSlipAssistList({ day, filter: '', pageIndex: 0, pageSize, scope: listScope }, !!day && filter === 'WAITING');
  const counts = day && filter === 'WAITING' ? (wholeDayQ.data?.day === day ? wholeDayQ.data : undefined) : data;
  const isToday = dayInfo ? dayInfo.is_today : !!data && data.day === data.today;

  const chips: { key: Exclude<SlipFilter, ''>; label: string; count: number; color?: string }[] = !counts ? [] : [
    { key: 'FLAGGED' as const, label: t('slipAssist.allFlagged'), count: counts.flagged_count, color: PART_COLOR.FLAGGED },
    ...counts.results.flatMap(r => (isResult(r.code)
      ? [{ key: r.code, label: t(`slipAssist.result.${r.code}`), count: r.slips, color: PART_COLOR[RESULT_PART[r.code]] }] : [])),
    ...(day ? [{ key: 'WAITING' as const, label: t('slipAssist.waiting'), count: counts.waiting_count }] : []),
  ].filter(c => c.count > 0 || c.key === filter);

  return (
    <div className="flex flex-col h-full min-h-0 bg-surface" data-testid="slip-assist-list" data-day={day ?? 'waiting'}>
      <div className="flex-none flex items-center min-h-panel-header-h px-4 border-b border-line gap-2">
        {isMobile && (
          <Button size="sm" variant="ghost" className="btn-icon-sm -ml-2" startIcon={<ArrowLeft />} onClick={onClose} aria-label={t('common.back')} />
        )}
        <span className="font-semibold text-sm whitespace-nowrap">
          {day ? <DateTime value={day} showTime={false} /> : t('slipAssist.waitingTitle')}
        </span>
        {isToday && <Badge color="primary" size="xs">{t('collectionDaily.today')}</Badge>}
        <div className="ml-auto flex items-center gap-0.5 -mr-2">
          <Button size="sm" variant="ghost" className="btn-icon-sm" startIcon={<RefreshCw />} onClick={refresh} aria-label={t('collectionDaily.refresh')} />
          {!isMobile && <Button size="sm" variant="ghost" className="btn-icon-sm" startIcon={<X />} onClick={onClose} aria-label={t('common.close')} />}
        </div>
      </div>

      {day && dayInfo && dayInfo.slip_count > 0 && (
        <div className="flex-none px-4 py-2 border-b border-line flex flex-col gap-1 text-xs text-subtle tabular-nums">
          <div>
            {t('slipAssist.colSlips')} <Fig>{t('slipAssist.slips', { count: dayInfo.slip_count })}</Fig>
            {' · '}{t('slipAssist.part.FLAGGED')} <Fig>{dayInfo.flagged_count}</Fig>
            {dayInfo.auto_rejected_count > 0 && <>{' · '}{t('slipAssist.part.AUTO_REJECTED')} <Fig>{dayInfo.auto_rejected_count}</Fig></>}
          </div>
          {!scope.branchId && dayInfo.by_branch.length > 1 && (
            <div className="-ml-2 -mr-4 max-h-36 better-scroll [scrollbar-gutter:stable] text-fg">
              <SlipBranchTable rows={dayInfo.by_branch} picked={dayBranch} onPick={onDayBranch} />
            </div>
          )}
        </div>
      )}
      {!day && <div className="flex-none px-4 py-2 border-b border-line text-xs text-subtle">{t('slipAssist.waitingOrder')}</div>}

      {noSlips ? (
        <EmptyState text={t('slipAssist.noSlipsOnDay')} />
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
            <div className="flex-none flex flex-wrap gap-1.5 px-4 py-2 border-b border-line" data-testid="slip-assist-filters">
              <Button size="sm" variant={filter === '' ? 'solid' : 'outline'} color={filter === '' ? 'primary' : 'default'}
                aria-pressed={filter === ''} onClick={() => onFilter('')}>
                {t('collectionDaily.allGroups')}
              </Button>
              {chips.map(c => {
                const on = filter === c.key;
                return (
                  <Button key={c.key} size="sm" variant={on ? 'solid' : 'outline'} color={on ? 'primary' : 'default'} data-filter={c.key}
                    aria-pressed={on} onClick={() => onFilter(c.key)}
                    startIcon={c.color ? <span className={`w-2 h-2 rounded-full inline-block ${on ? 'ring-[1.5px] ring-primary-contrast' : ''}`} style={{ background: c.color }} /> : undefined}>
                    {c.label} {c.count}
                  </Button>
                );
              })}
            </div>
          )}
          <div className={`flex-1 min-h-0 flex flex-col transition-opacity ${q.isFetching && q.isPlaceholderData ? 'opacity-60' : ''}`}>
            {!data.total_rows ? (
              <EmptyState text={filter ? t('slipAssist.noneInFilter') : t(day ? 'slipAssist.noSlipsOnDay' : 'slipAssist.noneWaiting')}>
                {filter && <Button size="sm" variant="outline" onClick={() => onFilter('')}>{t('collectionDaily.showAll')}</Button>}
              </EmptyState>
            ) : (
              <DataTable<SlipRowData>
                className="panel-datatable flex-1 min-h-0"
                data={data.rows}
                enablePagination
                pageIndex={pageIndex}
                pageSize={pageSize}
                pageSizeOptions={[50, 100, 200]}
                rowCount={data.total_rows}
                onPageChange={({ pageIndex: pi, pageSize: ps }) => onPage(pi, ps)}
                controlSize="sm"
                renderRow={({ original: r }) => <SlipRow r={r} />}
              />
            )}
          </div>
        </>
      )}
    </div>
  );
}

const RESULT_BADGE: Record<SlipResult, { color: 'success' | 'warning' | 'danger' | 'default'; variant?: 'outline' }> = {
  MATCH: { color: 'success' },
  AMOUNT_DIFF: { color: 'warning' },
  DUPLICATE: { color: 'warning' },
  DATE_DIFF: { color: 'warning' },
  AUTO_REJECTED: { color: 'danger' },
  UNREADABLE: { color: 'default', variant: 'outline' },
  READING: { color: 'default', variant: 'outline' },
};

function ResultBadge({ code }: { code: string }) {
  const { t } = useTranslation();
  if (!isResult(code)) return <Badge size="xs" variant="outline">{t('slipAssist.result.OTHER')}</Badge>;
  return <Badge size="xs" {...RESULT_BADGE[code]}>{t(`slipAssist.result.${code}`)}</Badge>;
}

/** The review page's own tab for a slip, searched by its code so its list holds it whatever its
 *  age; a role without that menu gets the code as plain text. */
function useSlipLink() {
  const canReview = useMyPermissions().hasPermission('PAYMENT.SUBMISSION_REVIEW');
  return (s: { submission_id: number; status: string; code_display: string }) => {
    if (!canReview) return null;
    const qs = new URLSearchParams({ ...(s.status === 'PENDING_REVIEW' ? {} : { status: s.status }), q: s.code_display });
    return `/admin/payment-submissions/${s.submission_id}?${qs}`;
  };
}

function SlipRow({ r }: { r: SlipRowData }) {
  const { t } = useTranslation();
  const slipLink = useSlipLink();
  return (
    <div className="w-full px-4 py-2.5 flex flex-col gap-1.5" data-submission-id={r.submission_id} data-result={r.result}>
      <div className="flex gap-3">
        <div className="flex-1 min-w-0 flex flex-col items-start gap-0.5">
          <EntityCodeLink to={slipLink(r)} code={r.code_display} className="text-small" />
          <div className="text-xs text-subtle flex flex-wrap items-baseline gap-x-1.5">
            <EntityCodeLink to={`/admin/contracts/search/${r.contract_id}`} code={r.contract_code_display} />
            <span>{r.customer_name ?? '-'}</span>
          </div>
          <div className="text-xs text-subtle">
            {r.branch_name} · {t('slipAssist.sentAt')} <DateTime value={r.submitted_at} />
            {r.submitted_by_name && <> · {t('slipAssist.sentBy', { name: r.submitted_by_name })}</>}
          </div>
        </div>
        <div className="shrink-0 text-right text-xs leading-tight tabular-nums">
          <div className="text-subtle">{t('slipAssist.typedAmount')}</div>
          <div className="text-sm font-semibold"><Baht value={r.typed_amount} /></div>
        </div>
      </div>
      <div className="rounded-md bg-bg border border-line px-2.5 py-1.5 flex flex-col gap-1 text-xs" data-testid="slip-assist-box">
        <Findings r={r} />
        <StaffLine r={r} />
      </div>
    </div>
  );
}

/** What the system found: the slip's result, then every other thing it flagged on the same slip. */
function Findings({ r }: { r: SlipRowData }) {
  const { t } = useTranslation();
  const read = r.checks.find(c => c.source === 'NNF');
  const codes = [r.result, ...r.flags.filter(f => f !== r.result)];
  return (
    <>
      {codes.map(code => (
        <div key={code} className="flex flex-wrap items-center gap-x-2 gap-y-0.5" data-finding={code}>
          <ResultBadge code={code} />
          {/* Only what the backend flagged gets a detail: a `duplicate` can come without its flag. */}
          {r.flags.includes(code) && <FindingDetail code={code} r={r} read={read} />}
        </div>
      ))}
      {/* One source today, named once in the page's heading. With a second one, each says its own. */}
      {r.checks.length > 1 && r.checks.map(c => (
        <div key={c.source} className="text-subtle">
          {t(`slipAssist.source.${c.source === 'NNF' || c.source === 'BANK' ? c.source : 'OTHER'}`)} · {t(`slipAssist.result.${isResult(c.result) ? c.result : 'OTHER'}`)}
        </div>
      ))}
    </>
  );
}

/** Two values side by side; never a difference worked out here. */
function Pair({ typed, onSlip }: { typed: ReactNode; onSlip: ReactNode }) {
  const { t } = useTranslation();
  return (
    <span className="text-subtle tabular-nums">
      {t('slipAssist.typed')} <Fig>{typed}</Fig> · {t('paymentSubmissions.ocrOnSlip')} <Fig>{onSlip}</Fig>
    </span>
  );
}

function FindingDetail({ code, r, read }: { code: string; r: SlipRowData; read: SlipCheck | undefined }) {
  const { t } = useTranslation();
  const unread = t('slipAssist.result.UNREADABLE');
  if (code === 'AMOUNT_DIFF') {
    return <Pair typed={<Baht value={r.typed_amount} />} onSlip={read?.read_amount != null ? <Baht value={read.read_amount} /> : unread} />;
  }
  if (code === 'DATE_DIFF') {
    return (
      <Pair typed={r.transfer_at ? <DateTime value={r.transfer_at} /> : '-'}
        onSlip={read?.read_transfer_at ? <DateTime value={read.read_transfer_at} /> : unread} />
    );
  }
  if (code === 'DUPLICATE' && r.duplicate) return <DuplicateOf d={r.duplicate} />;
  return null;
}

function DuplicateOf({ d }: { d: SlipDuplicate }) {
  const { t } = useTranslation();
  const slipLink = useSlipLink();
  const notes = [
    d.is_in_scope ? null : t('slipAssist.dup.otherShop'),
    d.is_other_customer ? t('slipAssist.dup.otherCustomer') : null,
    d.count > 1 ? t('slipAssist.dup.count', { count: d.count }) : null,
  ].filter(Boolean);
  return (
    <span className="text-subtle inline-flex flex-wrap items-baseline gap-x-1.5" data-testid="slip-assist-duplicate">
      <span>{t('slipAssist.dup.with')}</span>
      <EntityCodeLink to={d.is_in_scope ? slipLink(d) : null} code={d.code_display} />
      {d.contract_id != null && d.contract_code_display && (
        <>
          <span>{t('slipAssist.dup.ofContract')}</span>
          <EntityCodeLink to={`/admin/contracts/search/${d.contract_id}`} code={d.contract_code_display} />
        </>
      )}
      {notes.length > 0 && <span>{notes.join(' · ')}</span>}
    </span>
  );
}

const STAFF_ACTIONS = new Set(['WAITING', 'APPROVED', 'ADJUSTED_APPROVED', 'REJECTED', 'AUTO_REJECTED', 'CANCELLED']);
const DAY_MINUTES = 1440;

/** What staff did about it. Waiting is the one that needs someone, more so after a day. */
function StaffLine({ r }: { r: SlipRowData }) {
  const { t } = useTranslation();
  const action = STAFF_ACTIONS.has(r.staff_action) ? r.staff_action : 'OTHER';
  const tone = action !== 'WAITING' ? 'text-fg' : (r.waiting_minutes ?? 0) >= DAY_MINUTES ? 'text-danger-fg' : 'text-warning-fg';
  return (
    <div className="text-subtle" data-testid="slip-assist-staff" data-action={r.staff_action}>
      <span className={`font-medium ${tone}`}>
        {t(`slipAssist.staff.${action}`)}
        {action === 'WAITING' && r.waiting_minutes != null && <> <WaitedFor minutes={r.waiting_minutes} /></>}
      </span>
      {action === 'ADJUSTED_APPROVED' && <> · {t('slipAssist.adjustedTo')} <Fig><Baht value={r.amount} /></Fig></>}
      {r.reviewed_by_name && <> · {r.reviewed_by_name}</>}
      {r.reviewed_at && <> · <DateTime value={r.reviewed_at} /></>}
      {r.reject_reason && <> · {t('slipAssist.reason')}: {r.reject_reason}</>}
      {r.is_reviewed_before_read && <> · {t('slipAssist.beforeRead')}</>}
    </div>
  );
}

function WaitedFor({ minutes }: { minutes: number }) {
  const { t } = useTranslation();
  if (minutes < 60) return <>{t('slipAssist.minutes', { count: minutes })}</>;
  if (minutes < DAY_MINUTES) return <>{t('slipAssist.hours', { count: Math.floor(minutes / 60) })}</>;
  return <>{t('slipAssist.days', { count: Math.floor(minutes / DAY_MINUTES) })}</>;
}
