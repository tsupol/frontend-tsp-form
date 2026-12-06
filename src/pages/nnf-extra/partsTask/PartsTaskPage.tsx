// Parts-change queue (work order 2026-12-06 §3.3): devices whose parts changed,
// as work — the queue on the left, the open task on the right with the note +
// acknowledge bar under it. Built like the silent-watch console; the same
// people see both.
//
// Printed in the order the backend sends (OPEN: longest waiting first · ACKED:
// latest acknowledged first · WATCH: latest report first), never re-sorted.
// Tab and open row live in the address (`/parts-task/<task>?view=ACKED`).
// A WATCH row is a device, not a task: clicking it opens the asset's อะไหล่ tab.

import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Badge, Button, DataTable, Input, MobileHeader, PageNav, PageNavPanel, Select, Tooltip } from 'tsp-form';
import { ArrowLeft, ArrowRightFromLine, CheckCheck, MessageSquare, Replace, RefreshCw, Search, ShieldOff, X } from 'lucide-react';
import { DateTime } from '../../../components/DateTime';
import { EntityCodeLink } from '../../../components/EntityCodeLink';
import { ApiError } from '../../../lib/api';
import { translateApiError } from '../../../lib/apiErrors';
import { formatRelativeAgo } from '../../../lib/format';
import { usePartsTaskList, type PartsKind, type PartsTaskRow, type PartsView, type PartsWatchRow } from './partsApi';
import { ChangeLine, SameHolderBadge, TestDataBadge, ValueBadge, usePartsText } from './partsBits';
import { PartsTaskDetailPanel } from './PartsTaskDetailPanel';

const VIEWS: PartsView[] = ['OPEN', 'ACKED', 'WATCH'];
const KINDS: ('' | PartsKind)[] = ['', 'PARTS', 'BATTERY'];
const BASE = '/admin/nnf-extra/parts-task';

export function PartsTaskPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { taskId: taskParam } = useParams();
  const selectedId = taskParam ? Number(taskParam) : null;
  const [searchParams] = useSearchParams();
  const viewParam = searchParams.get('view') as PartsView | null;
  const view: PartsView = viewParam && VIEWS.includes(viewParam) ? viewParam : 'OPEN';

  const [branchId, setBranchId] = useState<string>('');
  const [kind, setKind] = useState<'' | PartsKind>('');
  const [keywordInput, setKeywordInput] = useState('');
  const [keyword, setKeyword] = useState('');
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState(25);

  const { data, error, isFetching, refetch } = usePartsTaskList({
    view, branchId: branchId ? Number(branchId) : null, kind: kind || null, keyword, pageIndex, pageSize,
  });
  const counts = data?.counts;
  // The list answers for the tab asked; while a new tab loads keepPreviousData
  // still holds the old one — don't draw its rows in the new shape.
  const rows = data && data.view === view ? data.items : [];
  const switching = !data || data.view !== view;
  const notGranted = error instanceof ApiError && (error.code ?? '').toUpperCase() === 'MDM.AUTH.PARTS_TASK_NOT_GRANTED';

  const qs = (v: PartsView) => (v === 'OPEN' ? '' : `?view=${v}`);
  const switchView = (v: PartsView) => {
    setPageIndex(0);
    // branches[] is per tab: a branch picked on one tab may not exist on the next.
    setBranchId('');
    navigate(`${BASE}${qs(v)}`);
  };
  const selectRow = (id: number, goTo?: (p: string) => void) => {
    navigate(`${BASE}/${id}${qs(view)}`, { replace: true });
    goTo?.('detail');
  };
  const openAsset = (r: PartsWatchRow) => navigate(`/admin/inventory/assets/${r.device.asset_id}?tab=parts`);
  const runSearch = () => { setKeyword(keywordInput.trim()); setPageIndex(0); };
  const clearSearch = () => { setKeywordInput(''); setKeyword(''); setPageIndex(0); };

  const branchOptions = (data && data.view === view ? data.branches : [])
    .filter((b) => b.branch_id != null)
    .map((b) => ({
      value: String(b.branch_id),
      label: `${b.name ?? '—'} · ${b.company_name ?? '—'} (${b.count})`,
    }));
  const viewCount = (v: PartsView) =>
    v === 'OPEN' ? counts?.open
      : v === 'WATCH' && data?.view === 'WATCH' && !branchId && !kind && !keyword ? data.total
        : undefined;

  const refreshAll = () => {
    void refetch();
    void qc.invalidateQueries({ queryKey: ['nav', 'counters'] });
  };

  if (notGranted) {
    return (
      <div className="h-dvh flex flex-col items-center justify-center gap-2 text-subtle p-6 text-center">
        <ShieldOff size={32} className="text-subtler" />
        <div className="font-medium">{t('partsTask.noAccess')}</div>
        <div className="text-sm text-subtler">{t('partsTask.noAccessHint')}</div>
      </div>
    );
  }

  return (
    <PageNav panels={['list', 'detail']} defaultPanel={selectedId ? 'detail' : undefined} className="h-dvh overflow-hidden">
      {({ isMobile, isRoot, goTo, goBack }) => (
        <>
          {isMobile && (
            <MobileHeader className="mobile-header-bordered">
              <div className="mobile-header-start">
                {isRoot ? (
                  <button className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current" aria-label={t('common.openMenu', { defaultValue: 'Open menu' })} onClick={() => window.dispatchEvent(new CustomEvent('sidemenu:open'))}>
                    <ArrowRightFromLine size={18} />
                  </button>
                ) : (
                  <button className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current" aria-label={t('common.back')} onClick={goBack}>
                    <ArrowLeft size={20} />
                  </button>
                )}
              </div>
              <div className="mobile-header-title mobile-header-title-truncate">{t('partsTask.title')}</div>
              <div className="mobile-header-end w-nav" />
            </MobileHeader>
          )}

          {!isMobile && (
            <div className="flex-none px-4 py-2.5 border-b border-line flex items-center gap-3">
              <h1 className="heading-2 shrink-0">{t('partsTask.title')}</h1>
              <span className="text-sm text-subtle truncate">{t('partsTask.subtitle')}</span>
              <div className="ml-auto flex items-center gap-2">
                <Tooltip content={t('partsTask.reload')} placement="bottom">
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={t('partsTask.reload')}
                    startIcon={<RefreshCw size={14} className={isFetching ? 'animate-spin' : ''} />}
                    disabled={isFetching}
                    onClick={refreshAll}
                  />
                </Tooltip>
              </div>
            </div>
          )}

          <div className={isMobile ? 'pagenav-panels' : 'flex flex-1 min-h-0'}>
            <PageNavPanel id="list" className={isMobile ? '' : 'w-1/2 xl:w-5/12 border-r border-line flex flex-col'}>
              <div className="flex-none flex items-center border-b border-line">
                {VIEWS.map((v) => {
                  const n = viewCount(v);
                  return (
                    <button
                      key={v}
                      type="button"
                      data-view={v}
                      className={`flex-1 py-2 text-sm font-medium transition-colors cursor-pointer border-b-2 bg-transparent ${
                        view === v ? 'border-primary-fg text-primary-fg' : 'border-transparent text-fg'
                      }`}
                      onClick={() => switchView(v)}
                    >
                      {t(`partsTask.view.${v}`)}{n != null && <span className="ml-1 tabular-nums">({n})</span>}
                    </button>
                  );
                })}
              </div>

              <div className="flex-none p-2 flex items-center gap-2 flex-wrap">
                <div className="flex-1 min-w-48">
                  <Input
                    value={keywordInput}
                    onChange={(e) => setKeywordInput(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') runSearch(); }}
                    placeholder={t('partsTask.searchPlaceholder')}
                    size="sm"
                    className="w-full"
                    startIcon={<Search size={14} />}
                    endIcon={keywordInput ? <X size={14} /> : undefined}
                    onEndIconClick={keywordInput ? clearSearch : undefined}
                    reserveIconSlots
                  />
                </div>
                <div style={{ width: '13rem' }} className="shrink-0">
                  <Select
                    options={branchOptions}
                    value={branchId || null}
                    onChange={(v) => { setBranchId((v as string) ?? ''); setPageIndex(0); }}
                    placeholder={t('partsTask.allBranches')}
                    size="sm"
                    showChevron
                    clearable
                  />
                </div>
              </div>
              {/* Kind buttons: the numbers are the OPEN counts over the whole scope,
                  so they show on the OPEN tab only. */}
              <div className="flex-none px-2 pb-2 border-b border-line">
                <div className="flex flex-wrap gap-1.5" data-testid="parts-kind-filter">
                  {KINDS.map((k) => {
                    const n = view !== 'OPEN' ? undefined
                      : k === 'PARTS' ? counts?.open_parts : k === 'BATTERY' ? counts?.open_battery : counts?.open;
                    return (
                      <Button
                        key={k || 'all'}
                        size="sm"
                        variant={kind === k ? 'solid' : 'outline'}
                        color={kind === k ? 'primary' : 'default'}
                        onClick={() => { setKind(k); setPageIndex(0); }}
                        aria-pressed={kind === k}
                        data-kind={k || 'all'}
                        className="whitespace-nowrap"
                      >
                        {k ? t(`partsTask.kind.${k}`) : t('partsTask.kindAll')}
                        {n != null && <span className="ml-1 tabular-nums">{n}</span>}
                      </Button>
                    );
                  })}
                </div>
              </div>
              {keyword && keyword.length < 2 && (
                <div className="flex-none px-3 py-1 text-xs text-subtle border-b border-line">{t('partsTask.searchTooShort')}</div>
              )}

              {error && !notGranted && (
                <div className="flex-none p-2">
                  <div className="alert alert-danger"><span className="alert-description">{error instanceof ApiError ? translateApiError(error, t) : t('common.error')}</span></div>
                </div>
              )}

              {view === 'WATCH' ? (
                <DataTable<PartsWatchRow>
                  data={rows as PartsWatchRow[]}
                  enableKeyboardNav={!isMobile}
                  keyboardActivateMode="manual"
                  onRowActivate={(row) => openAsset(row.original)}
                  renderRow={(row) => <WatchRow r={row.original} onOpen={() => openAsset(row.original)} />}
                  enablePagination
                  pageIndex={pageIndex}
                  pageSize={pageSize}
                  pageSizeOptions={[25, 50, 100]}
                  rowCount={data?.view === view ? data.total : 0}
                  onPageChange={({ pageIndex: pi, pageSize: ps }) => { setPageIndex(pi); setPageSize(ps); }}
                  className={`flex-1 min-h-0 panel-datatable ${isFetching ? 'opacity-60' : ''} transition-opacity`}
                  noResults={switching ? <div className="p-8" /> : <EmptyList text={keyword ? t('partsTask.emptySearch') : t('partsTask.empty.WATCH')} />}
                />
              ) : (
                <DataTable<PartsTaskRow>
                  data={rows as PartsTaskRow[]}
                  getRowProps={(row) => ({ 'data-state': row.original.task_id === selectedId ? 'selected' : undefined })}
                  enableKeyboardNav={!isMobile}
                  keyboardActivateMode="manual"
                  onRowActivate={(row) => selectRow(row.original.task_id)}
                  renderRow={(row) => (
                    <TaskRow r={row.original} onOpen={() => selectRow(row.original.task_id, isMobile ? goTo : undefined)} />
                  )}
                  enablePagination
                  pageIndex={pageIndex}
                  pageSize={pageSize}
                  pageSizeOptions={[25, 50, 100]}
                  rowCount={data?.view === view ? data.total : 0}
                  onPageChange={({ pageIndex: pi, pageSize: ps }) => { setPageIndex(pi); setPageSize(ps); }}
                  className={`flex-1 min-h-0 panel-datatable ${isFetching ? 'opacity-60' : ''} transition-opacity`}
                  noResults={switching ? <div className="p-8" /> : <EmptyList text={keyword ? t('partsTask.emptySearch') : t(`partsTask.empty.${view}`)} />}
                />
              )}
            </PageNavPanel>

            <PageNavPanel id="detail" className={isMobile ? '' : 'flex-1 min-w-0 min-h-0 flex flex-col'}>
              {selectedId ? (
                <PartsTaskDetailPanel taskId={selectedId} />
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center text-subtler gap-2 p-6 text-center">
                  <Replace size={32} className="opacity-40" />
                  <div className="text-sm">{view === 'WATCH' ? t('partsTask.watchHint') : t('partsTask.selectHint')}</div>
                </div>
              )}
            </PageNavPanel>
          </div>
        </>
      )}
    </PageNav>
  );
}

function EmptyList({ text }: { text: string }) {
  return (
    <div className="p-8 text-center text-subtler flex flex-col items-center gap-2">
      <Replace size={28} className="opacity-50" />
      {text}
    </div>
  );
}

function TaskRow({ r, onOpen }: { r: PartsTaskRow; onOpen: () => void }) {
  const { t, i18n } = useTranslation();
  const { disposition } = usePartsText();
  const c = r.holder.contract;
  return (
    <div className="w-full text-left px-4 py-2.5 flex flex-col gap-1 transition-colors cursor-pointer" onClick={onOpen} data-task={r.task_id}>
      <div className="flex items-center gap-x-3 gap-y-1 min-w-0 flex-wrap">
        {r.changes.map((ch) => <ChangeLine key={ch.change_id} change={ch} />)}
        {r.prev_holder?.same_holder === false && <SameHolderBadge />}
        {r.is_test_data && <TestDataBadge />}
      </div>
      <div className="flex items-center gap-2 min-w-0 text-sm">
        {c ? (
          <>
            <EntityCodeLink to={`/admin/contracts/search/${c.id}`} code={c.code} stopPropagation className="font-mono shrink-0" />
            <span className="truncate">{r.holder.customer?.name ?? '—'}</span>
            {c.is_loaner && <Badge size="xs" color="info">{t('partsTask.loaner')}</Badge>}
          </>
        ) : (
          <span className="text-subtle">{t('partsTask.inStock')} · {disposition(r.holder.disposition)}</span>
        )}
      </div>
      <div className="flex items-center gap-1.5 text-xs text-subtle min-w-0">
        <span className="truncate">{r.device.product_name ?? '—'}</span>
        {r.device.serial_number && <span className="shrink-0 font-mono">· {r.device.serial_number}</span>}
        {r.branch && <span className="shrink-0">· {r.branch.name}</span>}
      </div>
      <div className="flex items-center gap-2 text-xs text-subtle flex-wrap">
        {r.status === 'OPEN' ? (
          <span className="text-warning-fg font-medium">
            {t('partsTask.waiting', { ago: formatRelativeAgo(r.opened_at, i18n.language, { thSuffix: true }).rel })}
          </span>
        ) : r.ack ? (
          <span className="inline-flex items-center gap-1">
            <CheckCheck size={12} className="text-success-fg" />
            {t('partsTask.ackedAt')} <DateTime value={r.ack.at} showTime />
            {r.ack.by_username && <span>· {r.ack.by_username}</span>}
          </span>
        ) : null}
        {r.note.count > 0 && (
          <span className="inline-flex items-center gap-1"><MessageSquare size={12} />{t('partsTask.noteCount', { n: r.note.count })}</span>
        )}
      </div>
    </div>
  );
}

function WatchRow({ r, onOpen }: { r: PartsWatchRow; onOpen: () => void }) {
  const { t } = useTranslation();
  const { component, disposition } = usePartsText();
  const h = r.holder;
  return (
    <div className="w-full text-left px-4 py-2.5 flex flex-col gap-1 transition-colors cursor-pointer" onClick={onOpen} data-enrollment={r.enrollment_id}>
      <div className="flex items-center gap-x-3 gap-y-1 min-w-0 flex-wrap">
        {r.abnormal.map((a) => (
          <span key={a.component} className="inline-flex items-center gap-1.5 text-sm">
            <span className="font-medium">{component(a.component)}</span>
            <ValueBadge component={a.component} value={a.value} />
          </span>
        ))}
        {r.open_task_id != null && <Badge size="xs" color="warning">{t('partsTask.hasOpenTask')}</Badge>}
        {!r.device.in_mdm && <Badge size="xs" color="default">{t('partsTask.leftMdm')}</Badge>}
        {r.is_test_data && <TestDataBadge />}
      </div>
      <div className="flex items-center gap-2 min-w-0 text-sm">
        {h?.contract ? (
          <>
            <EntityCodeLink to={`/admin/contracts/search/${h.contract.id}`} code={h.contract.code} stopPropagation className="font-mono shrink-0" />
            <span className="truncate">{h.customer?.name ?? '—'}</span>
          </>
        ) : (
          <span className="text-subtle">{t('partsTask.inStock')} · {disposition(h?.disposition)}</span>
        )}
      </div>
      <div className="flex items-center gap-1.5 text-xs text-subtle min-w-0">
        <Link to={`/admin/inventory/assets/${r.device.asset_id}?tab=parts`} onClick={(e) => e.stopPropagation()} className="text-primary-fg hover:underline font-mono shrink-0">
          {r.device.asset_code}
        </Link>
        <span className="truncate">· {r.device.product_name ?? '—'}</span>
        {r.branch && <span className="shrink-0">· {r.branch.name}</span>}
      </div>
      <div className="flex items-center gap-2 text-xs text-subtle flex-wrap">
        {r.abnormal[0]?.since && <span>{t('partsTask.since')} <DateTime value={r.abnormal[0].since} showTime={false} /></span>}
        {r.last_report_at && <span>· {t('partsTask.lastReportShort')} <DateTime value={r.last_report_at} showTime /></span>}
      </div>
    </div>
  );
}
