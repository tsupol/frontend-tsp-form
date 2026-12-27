import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { HomePin } from '../../components/homePin/HomePin';
import { Alert, Badge, Button, DataTable, IconText } from 'tsp-form';
import { AlertTriangle, ArrowLeft, Check, Inbox, MessageSquare, Phone, RefreshCw, ShieldOff, X } from 'lucide-react';
import { apiClient } from '../../lib/api';
import { useMdmEnabled } from '../../hooks/useMdmEnabled';
import { translateApiError } from '../../lib/apiErrors';
import { fmtCurrency, formatTel } from '../../lib/format';
import { DateTime } from '../../components/DateTime';
import { ForbearanceHistoryButton } from '../../components/ForbearanceHistory';
import { CollectionBranchTable } from '../../components/CollectionDailyChart';
import { useChatDock } from '../../contexts/ChatDockContext';
import { ContractMdmStoryWindow, MdmStatusButton } from '../inventory/mdm/ContractMdmStory';
import { PaySignal } from '../../components/paySignal/PaySignal';
import {
  GROUP_COLOR, REPO_LEGAL_STATUSES, collectedLabelKey, groupLabelKey, holderParam, isRepoLegalStatus, tintBadgeStyle,
  type CollectionDay, type CollectionDayList, type DayListRow, type GroupCode, type HolderFilter, type ShownGroup,
} from './collectionDailyTypes';
import { Baht } from '../../components/Baht';
import { EntityCodeLink } from '../../components/EntityCodeLink';

/* ───────────────────────────────────────────────────────────────────────────
 * เก็บค่างวด(รายวัน) → one day's contracts (§4). fn_installments_collection_day_list
 * is called only for the day that was clicked, paged in the database
 * (p_limit / p_offset until total_rows). The group buttons come from the
 * RPC's `groups[]` (they do not follow the filter); the rows keep the RPC's
 * order — never re-sorted or filtered on screen, the data is paged.
 * Day / group / page / holder live in the URL, so coming back from a contract
 * lands on the same list. The holder filter (mig 1863) is sent as p_holder —
 * never applied to the loaded rows, the data is paged.
 * Each row carries its phone's MDM status (mig 1860) as a chip; pressing it
 * reads that contract's story once and shows it in the chat header's window.
 * The header carries the day's detail that the hover no longer shows: one
 * line of money (collected split on time / late, what is still unpaid) and,
 * when several branches are in play, a per-branch table — always shown, at
 * most ~5 rows tall (more scroll inside) so the list stays in view. Pressing a
 * branch narrows this list (and its group buttons) to that branch; pressing it
 * again, or its ×, shows all. `db` in the URL, sent as p_branch_id; the month
 * chart and calendar do not change.
 * ─────────────────────────────────────────────────────────────────────────── */

const BADGE: Record<Exclude<GroupCode, 'REPO_LEGAL'>, { color: 'success' | 'warning' | 'danger' | 'default' | 'secondary'; variant: 'solid' | 'outline' }> = {
  NO_PROMISE: { color: 'danger', variant: 'outline' },
  BROKEN: { color: 'danger', variant: 'solid' },
  PROMISED: { color: 'warning', variant: 'solid' },
  SLIP_PENDING: { color: 'success', variant: 'outline' },
  NOT_DUE: { color: 'default', variant: 'outline' },
  PAID: { color: 'success', variant: 'solid' },
  CLOSED: { color: 'secondary', variant: 'outline' },
};

/** One filter button: a group, or a REPO_LEGAL status (WO 2070 §3.6). */
interface GroupChip { code: ShownGroup; installments: number; remaining: number }

export const dayListKey = (day: string, branchId: string, holder: HolderFilter, group: string, offset: number, limit: number) =>
  ['collection-day-list', day, branchId, holder, group, offset, limit];

export function CollectionDayListPanel({
  day, dayInfo, branchId, holder, showBranches, dayBranch, group, pageIndex, pageSize, isMobile, onDayBranch, onGroup, onPage, onClose,
}: {
  day: string;
  /** The day's row from the month RPC — its figures name the empty case. */
  dayInfo: CollectionDay | undefined;
  branchId: string;
  holder: HolderFilter;
  /** Several branches in play → the header offers the per-branch table. */
  showBranches: boolean;
  /** A branch picked in the per-branch table: narrows this list only ('' = none). */
  dayBranch: string;
  group: ShownGroup | '';
  pageIndex: number;
  pageSize: number;
  isMobile: boolean;
  onDayBranch: (branchId: string) => void;
  onGroup: (g: ShownGroup | '') => void;
  onPage: (pageIndex: number, pageSize: number) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { openChat } = useChatDock();
  const offset = pageIndex * pageSize;
  // A day with nothing due needs no call: the month RPC already says 0.
  const noneDue = dayInfo != null && dayInfo.expected_total === 0;
  // The page's branch picker wins; the table's pick only applies without it.
  const listBranch = branchId || dayBranch;

  const q = useQuery({
    queryKey: dayListKey(day, listBranch, holder, group, offset, pageSize),
    queryFn: () => apiClient.rpc<CollectionDayList>('fn_installments_collection_day_list', {
      p_day: day,
      p_company_id: null,
      p_branch_id: listBranch ? Number(listBranch) : null,
      p_group: group || null,
      p_limit: pageSize,
      p_offset: offset,
      p_holder: holderParam(holder),
    }),
    enabled: !noneDue,
    staleTime: 0,
    refetchOnMount: 'always',
    placeholderData: (prev) => prev,
  });
  const data = q.data && q.data.day === day ? q.data : undefined;
  // The RPC's groups[], with REPO_LEGAL (last) as one button per status, from its by_status (WO 2070 §3.6).
  const chips: GroupChip[] = (data?.groups ?? []).flatMap((g): GroupChip[] => g.code === 'REPO_LEGAL'
    ? REPO_LEGAL_STATUSES.map(st => ({ code: st, installments: g.by_status?.[st]?.installments ?? 0, remaining: g.by_status?.[st]?.remaining ?? 0 }))
    : [{ code: g.code, installments: g.installments, remaining: g.remaining }]);

  const openChatFor = (contractId: number) => {
    if (window.matchMedia('(min-width: 768px)').matches) openChat(contractId);
    else navigate(`/admin/chat?contract=${contractId}`);
  };

  const isToday = dayInfo?.is_today ?? data?.day === data?.today;
  // One MDM window for the whole list; the row's chip opens it for its contract.
  const [mdmContractId, setMdmContractId] = useState<number | null>(null);
  const branchRows = showBranches && dayInfo && dayInfo.expected_total > 0 && dayInfo.by_branch.length > 1
    ? dayInfo : null;
  const pickedBranch = !branchId && dayBranch
    ? dayInfo?.by_branch.find(b => String(b.branch_id) === dayBranch)
    : undefined;
  // Pressing the picked branch again shows every branch.
  const pickBranch = (id: number) => onDayBranch(pickedBranch && String(id) === dayBranch ? '' : String(id));

  return (
    <div className="flex flex-col h-full min-h-0 bg-surface" data-testid="collection-day-list">
      {/* Panel header — one row like every other panel: the day, then refresh / close. */}
      <div className="flex-none flex items-center min-h-panel-header-h px-4 border-b border-line gap-2">
        {isMobile && (
          <Button size="sm" variant="ghost" className="btn-icon-sm -ml-2" startIcon={<ArrowLeft />} onClick={onClose} aria-label={t('common.back')} />
        )}
        <span className="font-semibold text-sm whitespace-nowrap"><DateTime value={day} showTime={false} /></span>
        {isToday && <Badge color="primary" size="xs">{t('collectionDaily.today')}</Badge>}
        {data?.is_future && <Badge color="default" variant="outline" size="xs">{t('collectionDaily.futureDay')}</Badge>}
        <div className="ml-auto flex items-center gap-0.5 -mr-2">
          <Button size="sm" variant="ghost" className="btn-icon-sm" startIcon={<RefreshCw />} onClick={() => q.refetch()} aria-label={t('collectionDaily.refresh')} disabled={noneDue} />
          {!isMobile && (
            <Button size="sm" variant="ghost" className="btn-icon-sm" startIcon={<X />} onClick={onClose} aria-label={t('common.close')} />
          )}
        </div>
      </div>

      {/* The day's figures, and the per-branch table under them — one strip on
          the same left edge as the rows. Labels grey, figures in the text
          colour — one grey line is hard to read. */}
      {dayInfo && dayInfo.expected_total > 0 && (
        <div className="flex-none px-4 py-2 border-b border-line flex flex-col gap-0.5 text-xs text-subtle tabular-nums">
          <div>
            <Trans
              i18nKey="collectionDaily.contractsPaidOfDueRich"
              values={{ paid: dayInfo.contracts_paid, due: dayInfo.contracts_due }}
              components={{ n: <Fig /> }}
            />
            {' · '}{t('collectionDaily.expected')} <Fig><Baht value={dayInfo.expected_total} /></Fig>
            {' · '}<Fig>{dayInfo.collection_pct == null ? '-' : `${dayInfo.collection_pct}%`}</Fig>
          </div>
          <div data-testid="collection-day-money">
            {t(collectedLabelKey(dayInfo))} <Fig><Baht value={dayInfo.collected_total} /></Fig>
            {dayInfo.collected_total > 0 && (
              <>
                {' · '}{t('collectionDaily.collectedOnTime')} <Fig><Baht value={dayInfo.collected_on_time} /></Fig>
                {' · '}{t('collectionDaily.collectedLate')} <Fig><Baht value={dayInfo.collected_late} /></Fig>
              </>
            )}
            {/* A future day has no unpaid figure — its grey part is "ยังไม่ถึงกำหนด". */}
            {!dayInfo.is_future && dayInfo.outstanding_total > 0 && (
              <>{' · '}{t(dayInfo.is_today ? 'collectionDaily.unpaidToday' : 'collectionDaily.outstanding')} <Fig><Baht value={dayInfo.outstanding_total} /></Fig></>
            )}
          </div>
          {branchRows && (
            // Always shown: a few branches sit at their own height; more than
            // about five scroll inside, so the list below stays in view. The box
            // runs to the panel's right edge so its scrollbar sits there, like
            // the list's (the gutter is always kept so the figures don't shift),
            // and starts 8px left of the text so a hovered row has room around
            // it; the table's edge cells pad the text back onto the px-4 edge.
            <div className="mt-1 -ml-2 -mr-4 max-h-36 better-scroll [scrollbar-gutter:stable] text-fg" data-testid="collection-day-branch-table">
              <CollectionBranchTable day={branchRows} picked={pickedBranch ? dayBranch : ''} onPick={pickBranch} />
            </div>
          )}
        </div>
      )}

      {noneDue ? (
        <EmptyState text={isToday ? t('collectionDaily.noDueToday') : t('collectionDaily.noDueOnDay')} />
      ) : q.isError && !data ? (
        <div className="p-4">
          <Alert
            color="danger"
            icon={<AlertTriangle />}
            actions={<Button size="sm" variant="outline" onClick={() => q.refetch()}>{t('collectionDaily.retry')}</Button>}
          >
            {translateApiError(q.error, t)}
          </Alert>
        </div>
      ) : (
        <>
          {/* Group filter — counts from the RPC's groups[], which do not follow the filter. */}
          <div className="flex-none flex flex-wrap gap-1.5 px-4 py-2 border-b border-line">
            <Button
              size="sm"
              variant={group === '' ? 'solid' : 'outline'}
              color={group === '' ? 'primary' : 'default'}
              onClick={() => onGroup('')}
              className="shrink-0"
            >
              {t('collectionDaily.allGroups')}
            </Button>
            {chips.filter(g => g.installments > 0 || g.code === group).map(g => (
              <Button
                key={g.code}
                size="sm"
                variant={group === g.code ? 'solid' : 'outline'}
                color={group === g.code ? 'primary' : 'default'}
                onClick={() => onGroup(g.code)}
                className="shrink-0"
                data-group={g.code}
                // On the picked (solid primary) chip no group colour reaches 3:1 against the blue,
                // so the dot gets a white ring there; on the outline chip it needs none.
                startIcon={<span className={`w-2 h-2 rounded-full inline-block ${group === g.code ? 'ring-[1.5px] ring-primary-contrast' : ''}`} style={{ background: GROUP_COLOR[g.code] }} />}
              >
                <span className="whitespace-nowrap">
                  {t(groupLabelKey(g.code))} {g.installments}
                  {g.remaining > 0 && <span className="opacity-80 tabular-nums"> · <Baht value={g.remaining} /></span>}
                </span>
              </Button>
            ))}
          </div>

          <div className={`flex-1 min-h-0 flex flex-col ${q.isFetching ? 'opacity-60 transition-opacity' : 'transition-opacity'}`}>
            {data && data.total_rows === 0 ? (
              group ? (
                <EmptyState text={t('collectionDaily.noRowsInGroup')}>
                  <Button size="sm" variant="outline" onClick={() => onGroup('')}>{t('collectionDaily.showAll')}</Button>
                </EmptyState>
              ) : (
                <EmptyState text={isToday ? t('collectionDaily.noDueToday') : t('collectionDaily.noDueOnDay')} />
              )
            ) : (
              <DataTable<DayListRow>
                className="panel-datatable flex-1 min-h-0"
                data={data?.rows ?? []}
                enablePagination
                pageIndex={pageIndex}
                pageSize={pageSize}
                pageSizeOptions={[50, 100, 200]}
                rowCount={data?.total_rows ?? 0}
                onPageChange={({ pageIndex: pi, pageSize: ps }) => onPage(pi, ps)}
                controlSize="sm"
                renderRow={(row) => (
                  <DayRow
                    r={row.original}
                    onChat={() => openChatFor(row.original.contract_id)}
                    onMdm={() => setMdmContractId(row.original.contract_id)}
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

/** Codes with a short label of ours (§3); any other code prints itself. */
const MDM_SHORT = new Set([
  'MDM_REMOVED', 'NOT_IN_MDM', 'LOST_MODE', 'PAUSED', 'CHANGING', 'SILENT',
  'WAITING_LOGIN', 'HARD', 'MEDIUM', 'WALLPAPER', 'NORMAL',
]);

/** The row's phone status (mig 1860 §3). Colour and icon are the chat header's
 *  for the same code; the code alone decides them — never the level or the
 *  days overdue. null = no phone: no chip. "ปกติ" is most of the list, so it
 *  is drawn faint and the others stand out. Not in MDM has nothing to open. */
function MdmChip({ code, onOpen }: { code: string | null; onOpen: () => void }) {
  const { t } = useTranslation();
  const mdmEnabled = useMdmEnabled();
  if (!mdmEnabled || code == null) return null;
  const label = MDM_SHORT.has(code) ? t(`collectionDaily.mdm.${code}`) : code;
  if (code === 'NOT_IN_MDM') {
    return (
      <Badge size="xs" color="default" variant="outline" startIcon={<ShieldOff />} data-testid="collection-row-mdm" data-status={code}>
        {label}
      </Badge>
    );
  }
  return (
    <MdmStatusButton
      code={code}
      label={label}
      size="xs"
      onClick={(e) => { e.stopPropagation(); onOpen(); }}
      data-testid="collection-row-mdm"
      className={code === 'NORMAL' ? 'opacity-60' : ''}
    />
  );
}

/** A figure inside a grey summary line. */
export function Fig({ children }: { children?: React.ReactNode }) {
  return <span className="text-fg font-medium">{children}</span>;
}

export function EmptyState({ text, children }: { text: string; children?: React.ReactNode }) {
  return (
    <div className="flex-1 flex flex-col items-center justify-center gap-2 p-6 text-subtler">
      <Inbox size={28} strokeWidth={1.5} />
      <span className="text-sm text-center">{text}</span>
      {children}
    </div>
  );
}

/** The contract and customer of a row; the rest is the instalment's situation. */
type RowSubject = 'contract_id' | 'contract_code_display' | 'customer_name' | 'tel' | 'branch_name';
/** A row whose situation may be missing (โทรแจ้งค้างชำระ: the instalment the calls were about is
 *  gone, e.g. the contract was cancelled). Then every situation field is null together. */
export type DayRowData = Pick<DayListRow, RowSubject> & { [K in keyof Omit<DayListRow, RowSubject>]: DayListRow[K] | null };

/** One contract of the day. Shared with โทรแจ้งค้างชำระ (UI 189 §6), which passes `calls`: they go
 *  under the contract at the row's full width, with `more` at the end of the follow-up facts. */
export function DayRow({ r: row, onChat, onMdm, to, calls, more }: {
  r: DayRowData;
  onChat: () => void;
  onMdm: () => void;
  to?: string;
  calls?: React.ReactNode;
  more?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const r = row.group_code != null ? row as DayListRow : null;
  const facts = (r || more) && (
    <div className="text-xs text-subtle flex flex-wrap gap-x-3 gap-y-0.5">
      {r?.promise_date && (
        <span>
          {t(r.group_code === 'BROKEN' ? 'collectionDaily.brokenPromise' : 'collectionDaily.promiseDate')}{' '}
          <DateTime value={r.promise_date} showTime={false} />
          {r.promise_note && <span className="text-subtler"> · {r.promise_note}</span>}
        </span>
      )}
      {r && r.pending_slip_amount > 0 && (
        <span>{t('collectionDaily.pendingSlip')} <Baht value={r.pending_slip_amount} /></span>
      )}
      {r && r.overdue_days > 0 && <span>{t('collectionDaily.overdueDays', { count: r.overdue_days })}</span>}
      {r?.paid_at && (
        <span>{t('collectionDaily.approvedAt')} <DateTime value={r.paid_at} showTime={true} /></span>
      )}
      {r && <span>{t('collectionDaily.collector')}: {r.collector_name ?? '-'}</span>}
      {more}
    </div>
  );
  // A REPO_LEGAL row: its status (dunning_status), in the icon's colour (WO 2070 §3.7).
  const zone = r?.group_code === 'REPO_LEGAL' && isRepoLegalStatus(r.dunning_status) ? r.dunning_status : null;
  const b = !r || r.group_code === 'REPO_LEGAL' ? null : BADGE[r.group_code];
  return (
    // No row click: the code is the way to the contract (Ton 2026-12-22: a row that opened the
    // contract made every other click in it a gamble).
    <div className="w-full px-4 py-2.5 flex flex-col gap-1.5" data-contract-id={row.contract_id}>
      <div className="flex gap-3">
        <div className="flex-1 min-w-0 flex flex-col gap-0.5">
          {/* Line 1, the contract: its code, then its marks touching, as in the contract header and
              the call-center queue: pay signal (UI 180, the contract's, not this installment's) or
              the repo / legal mark in its place, then the home pin (WO 2051). The badges get line 2
              on every row: beside the code they fit on some rows and wrapped on others (measured
              in the 258px the amounts leave), so rows came out different shapes. */}
          <div className="flex items-center gap-2 min-w-0">
            <EntityCodeLink to={to ?? `/admin/contracts/search/${row.contract_id}`} code={row.contract_code_display} className="text-small" />
            {r && (
              <span className="inline-flex items-center shrink-0">
                {/* The badge on line 2 already names a repo / legal status: that mark gets no tooltip. */}
                <PaySignal row={r} contractId={r.contract_id} size={16} zoneNameShown={zone !== null} />
                <HomePin contractId={r.contract_id} known={r.home_known} canView={r.can_view_location} size={16} />
              </span>
            )}
          </div>
          {r && (
            <div className="flex items-center gap-x-2 gap-y-1 flex-wrap">
              {zone ? (
                <Badge color="default" variant="solid" size="xs" style={tintBadgeStyle(GROUP_COLOR[zone])} data-zone={zone}>{t(groupLabelKey(zone))}</Badge>
              ) : (
                <Badge color={b?.color ?? 'default'} variant={b?.variant ?? 'outline'} size="xs">
                  {t(groupLabelKey(r.group_code), { defaultValue: t('collectionDaily.groupOther') })}
                </Badge>
              )}
              {r.is_late && <Badge color="warning" variant="outline" size="xs">{t('collectionDaily.lateBadge')}</Badge>}
              <MdmChip code={r.mdm_status_code} onOpen={onMdm} />
            </div>
          )}
          <div className="text-xs text-subtle truncate min-w-0">
            {row.customer_name ?? '-'} · {row.branch_name}{r && <> · {t('collectionDaily.payNo', { no: r.pay_no, total: r.total_installments })}</>}
          </div>
          {row.tel && (
            <IconText
              className="text-xs text-subtle"
              endIcon={<Phone />}
              endIconLabel={t('collectionDaily.call')}
              onEndIconClick={() => { window.location.href = `tel:${row.tel}`; }}
            >
              {formatTel(row.tel)}
            </IconText>
          )}
          {/* Follow-up facts — only the ones that are set. */}
          {!calls && facts}
        </div>
        <div className="shrink-0 flex flex-col items-end gap-1">
          {r && (
            <div className="text-right text-xs tabular-nums leading-tight">
              <div><span className="text-subtle">{t('collectionDaily.dueAmount')}</span> {fmtCurrency(r.due_amount)}</div>
              {/* Collected in full (the backend's remaining_amount is 0): a small check in front,
                  so the figures above and below stay lined up on the right. */}
              {r.paid_amount > 0 && (
                <div className="text-success-fg" data-full={r.remaining_amount <= 0 || undefined}>
                  {r.remaining_amount <= 0
                    ? <IconText startIcon={<Check strokeWidth={3} />}><span className="text-subtle">{t('collectionDaily.paidAmount')}</span> {fmtCurrency(r.paid_amount)}<span className="sr-only"> {t('collectionDaily.paidInFull')}</span></IconText>
                    : <><span className="text-subtle">{t('collectionDaily.paidAmount')}</span> {fmtCurrency(r.paid_amount)}</>}
                </div>
              )}
              {r.remaining_amount > 0 && <div className="font-semibold"><span className="text-subtle font-normal">{t('collectionDaily.remainingAmount')}</span> {fmtCurrency(r.remaining_amount)}</div>}
            </div>
          )}
          <div className="flex items-center gap-0.5">
            <Button size="sm" variant="ghost" className="btn-icon-sm" startIcon={<MessageSquare />} onClick={onChat} aria-label={t('nav.chat')} />
            <ForbearanceHistoryButton contractId={row.contract_id} iconOnly />
          </div>
        </div>
      </div>
      {calls}
      {calls && facts}
    </div>
  );
}
