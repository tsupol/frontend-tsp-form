// Collector home for the debt-collection system. Left rail = My Book / My Focus
// (v_my_book), right = 4-tab contract detail. Replaces the deprecated Call Ticket
// queue (TicketQueuePage). No central queue — the collector works their own book.

import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { PageNav, PageNavPanel, MobileHeader, DataTable, Badge, Select, Button, Tooltip, useSnackbarContext } from 'tsp-form';
import { ArrowLeft, ArrowRightFromLine, XCircle, CheckCircle, Star, StarOff, Send, Copy, ArrowRightLeft } from 'lucide-react';
import { apiClient } from '../../lib/api';
import { DateTime } from '../../components/DateTime';
import { formatRelativeAgo } from '../../lib/format';
import {
  ccKeys, useFlagLevels, focusAdd, focusRemove, overdueColor,
  type BookRow, type TradeRow, type TradeInboxRow,
} from './callCenterApi';
import { FlagPair, SkipReasonBadge, AppointmentBadge, DeviceContextBadges, DeviceLink, ReliefBadge } from './ccBadges';
import { RowTransferModal } from './DunningActions';
import { ContractDunningDetail } from './ContractDunningDetail';
import { TransferView, TransferOfferDetail } from './TransferView';
import { SearchInput } from '../../components/SearchInput';
import { PaySignal } from '../../components/paySignal/PaySignal';
import { HomePin } from '../../components/homePin/HomePin';
import { FieldFindMark } from '../../components/fieldFind/FieldFindMark';
import { DunningQueueView } from './queue/DunningQueueView';
import { Baht } from '../../components/Baht';

type View = 'focus' | 'book' | 'transfer' | 'queue';
type SortKey =
  | 'work_priority.desc'
  | 'overdue_days.desc'
  | 'overdue_amount.desc'
  | 'last_touch_at.asc.nullsfirst';

export function CallCenterPage() {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const { addSnackbar } = useSnackbarContext();
  const [searchParams, setSearchParams] = useSearchParams();

  // ?view=queue opens the queue view (แถวทวง) directly; other views stay in state.
  const [view, setViewState] = useState<View>(() => (searchParams.get('view') === 'queue' ? 'queue' : 'focus'));
  const setView = (v: View) => {
    setViewState(v);
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      if (v === 'queue') next.set('view', 'queue'); else next.delete('view');
      return next;
    }, { replace: true });
  };
  // Transfer sub-state lifted here so its box-tab strip can render in the
  // full-width toolbar (spanning both list + detail panels), like the view tabs.
  const [transferBox, setTransferBox] = useState<'inbox' | 'outbox'>('inbox');
  const [transferOfferOpen, setTransferOfferOpen] = useState(false);
  const [transferCounts, setTransferCounts] = useState<{ inbox: number; outbox: number }>({ inbox: 0, outbox: 0 });
  const [selectedOffer, setSelectedOffer] = useState<TradeRow | TradeInboxRow | null>(null);
  // Switching box or leaving transfer clears the selected offer.
  useEffect(() => { setSelectedOffer(null); }, [transferBox, view]);
  const [showAllInBook, setShowAllInBook] = useState(false);
  const [sortBy, setSortBy] = useState<SortKey>('work_priority.desc');
  const [redOnly, setRedOnly] = useState(false);
  // Contact filter chips. Read last_touch_at / untouched (mig 1636), not
  // last_action_at — that one counts dunning-log buttons only, so a collector
  // who works by chat looked like they had done nothing. '' = off.
  const [neglect, setNeglect] = useState<'' | 'untouched' | 'stale7' | 'notToday'>('');
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState(25);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');

  const selectedId = searchParams.get('contract') ? Number(searchParams.get('contract')) : null;
  const detailTab = (searchParams.get('tab') as 'overview' | 'installments' | 'contacts' | 'history' | null) ?? undefined;

  const { data: flagLevels } = useFlagLevels();

  const handleSearch = (value: string) => { setSearch(value); setPageIndex(0); };

  const selectContract = (id: number | null) => {
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      if (id == null) { next.delete('contract'); next.delete('tab'); }
      else next.set('contract', String(id));
      return next;
    });
  };

  const setDetailTab = useCallback((tab: string) => {
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      next.set('tab', tab);
      return next;
    });
  }, [setSearchParams]);

  // Build the v_my_book query for the active view. `forCount` swaps in the
  // untouched chip and drops the order, so the same tab/search can count them.
  const buildEndpoint = useCallback((forCount?: 'untouched') => {
    const params: string[] = [];
    const chip = forCount ?? neglect;
    if (view === 'focus') {
      params.push('on_focus=eq.true');
    } else if (!showAllInBook) {
      params.push('on_focus=eq.false');
    }
    if (redOnly) params.push('auto_flag_level=eq.RED');

    // Both the neglect "stale7" chip and search compile to a top-level `or`;
    // PostgREST allows only one, so collect them and nest under a single `and`
    // when more than one is present.
    const orClauses: string[] = [];
    if (chip === 'untouched') {
      params.push('untouched=is.true');
    } else if (chip === 'stale7') {
      const cutoff = new Date(Date.now() - 7 * 86_400_000).toISOString();
      orClauses.push(`or(last_touch_at.is.null,last_touch_at.lt.${cutoff})`);
    } else if (chip === 'notToday') {
      // "Not touched today" = never touched OR last touched before today 00:00.
      const start = new Date(); start.setHours(0, 0, 0, 0);
      orClauses.push(`or(last_touch_at.is.null,last_touch_at.lt.${start.toISOString()})`);
    }
    if (search.trim()) {
      const q = encodeURIComponent(search.trim());
      orClauses.push(`or(contract_code_display.ilike.*${q}*,customer_name.ilike.*${q}*)`);
    }
    if (orClauses.length === 1) {
      // strip the leading `or` → `or=(...)`
      params.push(`or=${orClauses[0].slice(2)}`);
    } else if (orClauses.length > 1) {
      params.push(`and=(${orClauses.join(',')})`);
    }

    if (forCount) params.push('select=contract_id');
    else params.push(`order=${sortBy}`);
    return `/v_my_book?${params.join('&')}`;
  }, [view, showAllInBook, redOnly, neglect, search, sortBy]);

  const { data, isError, error, isFetching } = useQuery({
    queryKey: ['cc', 'book', view, showAllInBook, redOnly, neglect, search, sortBy, pageIndex, pageSize],
    queryFn: () => apiClient.getPaginated<BookRow>(buildEndpoint(), { page: pageIndex + 1, pageSize }),
    placeholderData: keepPreviousData,
  });

  const rows = data?.data ?? [];
  const totalCount = data?.totalCount ?? 0;

  // Untouched rows in what the collector is looking at (same tab, search and
  // red filter) — the number on the "not contacted" chip, red while above 0 so
  // new uncontacted work can't sit unnoticed (owner 11-07). Under ['cc','book']
  // so logging an action refreshes it with the list.
  const untouchedEndpoint = buildEndpoint('untouched');
  const { data: untouchedData } = useQuery({
    queryKey: ['cc', 'book', 'untouched-count', untouchedEndpoint],
    queryFn: () => apiClient.getPaginated<{ contract_id: number }>(untouchedEndpoint, { page: 1, pageSize: 1 }),
    refetchInterval: 60_000,
    placeholderData: keepPreviousData,
  });
  const untouchedCount = untouchedData?.totalCount ?? 0;

  // Count of focused rows hidden from the default book view (for the "N hidden" hint).
  const { data: focusCountData } = useQuery({
    queryKey: ['cc', 'focus-count'],
    queryFn: () => apiClient.getPaginated<{ contract_id: number }>(
      '/v_my_book?on_focus=eq.true&select=contract_id', { page: 1, pageSize: 1 }),
    refetchInterval: 60_000,
  });
  const focusCount = focusCountData?.totalCount ?? 0;

  // Pending transfer offers addressed to me — drives the Transfer tab badge.
  // Distinct key from the Transfer view's full inbox fetch: they select
  // different columns, so sharing a key would let this trade_id-only result
  // clobber the full rows (undefined fields → raw i18n keys, blank links).
  const { data: tradeInboxData } = useQuery({
    queryKey: [...ccKeys.tradeInbox, 'count'],
    queryFn: () => apiClient.get<{ trade_id: number }[]>('/v_trade_inbox?select=trade_id'),
    refetchInterval: 60_000,
  });
  const tradeInboxCount = tradeInboxData?.length ?? 0;

  // My open outgoing offers — drives the per-row "pending transfer → {name}"
  // badge and hides the transfer action while an offer stands. Keyed on
  // contract_id. Distinct from the Transfer view's fetch (different columns).
  const { data: outboxData } = useQuery({
    queryKey: [...ccKeys.tradeOutbox, 'row-badge'],
    queryFn: () => apiClient.get<{ contract_id: number; counterparty_username: string | null }[]>(
      '/v_trade_outbox?select=contract_id,counterparty_username'),
    refetchInterval: 60_000,
  });
  const pendingTradeByContract = new Map(
    (outboxData ?? []).map(o => [o.contract_id, o.counterparty_username]));

  // Row action modal state — transfer from the row (contract already known).
  const [transferRow, setTransferRow] = useState<BookRow | null>(null);

  const copyCode = async (code: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(code);
      addSnackbar({
        message: <div className="alert alert-success"><CheckCircle size={18} /><span>{t('callCenter.codeCopied')}</span></div>,
        type: 'success', duration: 1800,
      });
    } catch {
      addSnackbar({
        message: <div className="alert alert-danger"><XCircle size={18} /><span>{t('common.error')}</span></div>,
        type: 'error', duration: 2000,
      });
    }
  };

  const toggleFocus = async (row: BookRow, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      if (row.on_focus) await focusRemove(row.contract_id);
      else await focusAdd(row.contract_id);
      queryClient.invalidateQueries({ queryKey: ['cc', 'book'] });
      queryClient.invalidateQueries({ queryKey: ['cc', 'focus-count'] });
      queryClient.invalidateQueries({ queryKey: ccKeys.bookRow(row.contract_id) });
    } catch {
      addSnackbar({
        message: <div className="alert alert-danger"><XCircle size={18} /><span>{t('common.error')}</span></div>,
        type: 'error', duration: 2500,
      });
    }
  };

  const sortOptions = [
    { value: 'work_priority.desc', label: t('callCenter.sortPriority') },
    { value: 'overdue_days.desc', label: t('callCenter.sortLongestOverdue') },
    { value: 'overdue_amount.desc', label: t('callCenter.sortHighestDebt') },
    { value: 'last_touch_at.asc.nullsfirst', label: t('callCenter.sortMostNeglected') },
  ];

  const selectedRow = selectedId ? rows.find(r => r.contract_id === selectedId) : null;

  return (
    <PageNav panels={['list', 'detail']} defaultPanel={(selectedId || selectedOffer) ? 'detail' : undefined} className="h-dvh overflow-hidden">
      {({ isMobile, isRoot, goTo, goBack }) => (
        <>
          {isMobile ? (
            <MobileHeader className="mobile-header-bordered">
              <div className="mobile-header-start">
                {isRoot ? (
                  <button className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current" onClick={() => window.dispatchEvent(new CustomEvent('sidemenu:open'))}>
                    <ArrowRightFromLine size={18} />
                  </button>
                ) : (
                  <button className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current" onClick={goBack}>
                    <ArrowLeft size={20} />
                  </button>
                )}
              </div>
              {isRoot ? (
                <>
                  <div className="mobile-header-title mobile-header-title-truncate">{t('callCenter.title')}</div>
                  <div className="mobile-header-end w-nav" />
                </>
              ) : (
                <div className="mobile-header-title mobile-header-title-truncate">
                  {/* The detail's own header row is not drawn on a phone, so the pin sits here. */}
                  {selectedRow
                    ? (
                      <div className="flex items-center justify-center min-w-0">
                        <HomePin contractId={selectedRow.contract_id} known={selectedRow.home_known} canView={selectedRow.can_view_location}>{selectedRow.contract_code_display}</HomePin>
                        <FieldFindMark row={selectedRow} />
                      </div>
                    )
                    : t('callCenter.title')}
                </div>
              )}
            </MobileHeader>
          ) : view === 'queue' ? null /* the queue needs the height; the tab row says where we are */ : (
            <div className="flex-none px-4 py-2.5 border-b border-line flex items-center gap-4">
              <h1 className="heading-2 shrink-0">{t('callCenter.title')}</h1>
            </div>
          )}

          {(isRoot || !isMobile) && (
            <div className="flex-none flex flex-col">
              {/* View toggle — underline tab strip. Owns the bottom divider;
                  the search row (focus/book only) sits below with its own
                  padding. Transfer swaps in its own sub-tab strip instead. */}
              <div className="flex px-4 border-b border-line">
                <button
                  className={`py-2 px-3 text-sm font-medium transition-colors cursor-pointer border-b-2 whitespace-nowrap bg-transparent ${
                    view === 'focus' ? 'border-primary-fg text-primary-fg' : 'border-transparent text-fg'
                  }`}
                  onClick={() => { setView('focus'); setPageIndex(0); }}
                >
                  <span className="inline-flex items-center gap-1.5">
                    {t('callCenter.myFocus')}
                    {focusCount > 0 && <Badge size="xs" color="primary">{focusCount}</Badge>}
                  </span>
                </button>
                <button
                  className={`py-2 px-3 text-sm font-medium transition-colors cursor-pointer border-b-2 whitespace-nowrap bg-transparent ${
                    view === 'book' ? 'border-primary-fg text-primary-fg' : 'border-transparent text-fg'
                  }`}
                  onClick={() => { setView('book'); setPageIndex(0); }}
                >
                  {t('callCenter.myBook')}
                </button>
                <button
                  className={`py-2 px-3 text-sm font-medium transition-colors cursor-pointer border-b-2 whitespace-nowrap bg-transparent ${
                    view === 'transfer' ? 'border-primary-fg text-primary-fg' : 'border-transparent text-fg'
                  }`}
                  onClick={() => { setView('transfer'); setPageIndex(0); }}
                >
                  <span className="inline-flex items-center gap-1.5">
                    {t('callCenter.transfer.tab')}
                    {tradeInboxCount > 0 && <Badge size="xs" color="warning">{tradeInboxCount}</Badge>}
                  </span>
                </button>
                {/* แถวทวง — computer + iPad only (owner 11-11: no phone layout). */}
                {!isMobile && (
                  <button
                    className={`py-2 px-3 text-sm font-medium transition-colors cursor-pointer border-b-2 whitespace-nowrap bg-transparent ${
                      view === 'queue' ? 'border-primary-fg text-primary-fg' : 'border-transparent text-fg'
                    }`}
                    onClick={() => { setView('queue'); setPageIndex(0); }}
                  >
                    {t('dunningQueue.tab')}
                  </button>
                )}
              </div>
              {/* Transfer box sub-tabs (กล่องเข้า/ที่ส่งไป) + offer button —
                  full width so it spans both the list and detail panels. */}
              {view === 'transfer' && (
                <div className="flex items-center gap-2 px-4 border-b border-line">
                  <div className="flex">
                    <button
                      className={`py-2 px-3 text-sm font-medium transition-colors cursor-pointer border-b-2 whitespace-nowrap bg-transparent ${
                        transferBox === 'inbox' ? 'border-primary-fg text-primary-fg' : 'border-transparent text-fg'
                      }`}
                      onClick={() => setTransferBox('inbox')}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        {t('callCenter.transfer.inbox')}
                        {transferCounts.inbox > 0 && <Badge size="xs" color="warning">{transferCounts.inbox}</Badge>}
                      </span>
                    </button>
                    <button
                      className={`py-2 px-3 text-sm font-medium transition-colors cursor-pointer border-b-2 whitespace-nowrap bg-transparent ${
                        transferBox === 'outbox' ? 'border-primary-fg text-primary-fg' : 'border-transparent text-fg'
                      }`}
                      onClick={() => setTransferBox('outbox')}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        {t('callCenter.transfer.outbox')}
                        {transferCounts.outbox > 0 && <Badge size="xs" color="default">{transferCounts.outbox}</Badge>}
                      </span>
                    </button>
                  </div>
                  <div className="ml-auto">
                    <Button size="sm" variant="ghost" startIcon={<Send size={14} />} onClick={() => setTransferOfferOpen(true)}>
                      {t('callCenter.transfer.offerButton')}
                    </Button>
                  </div>
                </div>
              )}
              {/* Search + sort + red filter — book/focus only; Transfer has its
                  own sub-tab strip and no sort. */}
              {view !== 'transfer' && view !== 'queue' && (
              <div className="px-4 py-2 flex flex-col gap-2 border-b border-line">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex-[2] min-w-0 basis-40">
                    <SearchInput className="w-full" placeholder={t('callCenter.search')} value={searchInput} onChange={setSearchInput} onDebouncedChange={handleSearch} size="sm" />
                  </div>
                  <div className="min-w-0 basis-40 flex-1">
                    <Select
                      options={sortOptions}
                      value={sortBy}
                      onChange={(v) => { setSortBy((v as SortKey) ?? 'work_priority.desc'); setPageIndex(0); }}
                      size="sm"
                      showChevron
                    />
                  </div>
                  <Button
                    variant={redOnly ? 'solid' : 'outline'}
                    color="danger"
                    size="sm"
                    onClick={() => { setRedOnly(v => !v); setPageIndex(0); }}
                  >
                    {t('callCenter.filterRedFlag')}
                  </Button>
                </div>
                {/* Neglect chips (§8.2) — last_action_at based, mutually exclusive */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {/* "Not contacted" leads, red while there is any — the one chip
                      that is a to-do rather than a lens (owner 11-07). */}
                  <button
                    type="button"
                    data-testid="cc-chip-untouched"
                    onClick={() => { setNeglect(neglect === 'untouched' ? '' : 'untouched'); setPageIndex(0); }}
                    className={`px-2.5 py-1 rounded-full text-xs border transition-colors cursor-pointer ${
                      neglect === 'untouched'
                        ? 'border-danger bg-danger text-danger-contrast font-medium'
                        : untouchedCount > 0
                          ? 'border-danger-border bg-danger-soft text-danger-fg font-medium hover:bg-surface-hover'
                          : 'border-line text-subtle hover:bg-surface-hover'
                    }`}
                  >
                    {t('callCenter.neglectUntouched', { count: untouchedCount })}
                  </button>
                  {([
                    ['stale7', 'callCenter.neglectStale7'],
                    ['notToday', 'callCenter.neglectNotToday'],
                  ] as const).map(([key, labelKey]) => {
                    const active = neglect === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => { setNeglect(active ? '' : key); setPageIndex(0); }}
                        className={`px-2.5 py-1 rounded-full text-xs border transition-colors cursor-pointer ${
                          active
                            ? 'border-primary-fg bg-primary-soft text-primary-fg'
                            : 'border-line text-subtle hover:bg-surface-hover'
                        }`}
                      >
                        {t(labelKey)}
                      </button>
                    );
                  })}
                  {/* Book-view "show all" hint — on the chip row, at its end,
                      rather than a row of its own. */}
                  {view === 'book' && focusCount > 0 && (
                    <span className="ml-auto flex items-center gap-2 text-xs text-subtle">
                      {!showAllInBook && <span>{t('callCenter.hiddenInFocus', { count: focusCount })}</span>}
                      <button className="text-primary-fg hover:underline bg-transparent border-none p-0 cursor-pointer" onClick={() => { setShowAllInBook(v => !v); setPageIndex(0); }}>
                        {showAllInBook ? t('callCenter.myBook') : t('callCenter.showAll')}
                      </button>
                    </span>
                  )}
                </div>
              </div>
              )}
            </div>
          )}

          {view === 'queue' ? (
            <DunningQueueView isMobile={isMobile} />
          ) : (
          <div className={isMobile ? 'pagenav-panels' : 'flex flex-1 min-h-0'}>
            <PageNavPanel id="list" className={isMobile ? 'flex flex-col overflow-hidden' : 'w-1/2 xl:w-5/12 border-r border-line flex flex-col'}>
              {view === 'transfer' ? (
                <TransferView
                  box={transferBox}
                  offerOpen={transferOfferOpen}
                  onOfferClose={() => setTransferOfferOpen(false)}
                  onCounts={setTransferCounts}
                  selectedTradeId={selectedOffer?.trade_id ?? null}
                  onSelectOffer={(offer) => { setSelectedOffer(offer); if (isMobile) goTo('detail'); }}
                />
              ) : isError ? (
                <div className="flex-none p-4">
                  <div className="alert alert-danger"><XCircle size={18} /><span>{error instanceof Error ? error.message : t('common.error')}</span></div>
                </div>
              ) : (
                <DataTable<BookRow>
                  data={rows}
                  getRowProps={(row) => ({ 'data-state': selectedId === row.original.contract_id ? 'selected' : undefined })}
                  // Click the rail, then Arrow keys walk the book and the detail
                  // panel follows. Desktop only — on mobile the row handler calls
                  // goTo('detail'), so arrowing would navigate every keypress.
                  enableKeyboardNav={!isMobile}
                  onRowActivate={(row) => selectContract(row.original.contract_id)}
                  renderRow={(row) => {
                    const c = row.original;
                    return (
                      <div
                        className="px-4 py-3 transition-colors cursor-pointer flex flex-col gap-1.5"
                        // Untouched: a red edge down the row's left side, readable
                        // while scanning the list without reading any badge.
                        style={c.untouched ? { boxShadow: 'inset 4px 0 0 var(--color-danger)' } : undefined}
                        data-untouched={c.untouched || undefined}
                        onClick={() => { selectContract(c.contract_id); if (isMobile) goTo('detail'); }}
                      >
                        {/* Row 1 — contract code, copy, pay signal + home pin + radar (the contract page's order);
                            transfer + focus star on the right.
                            No badge here: "171 days overdue" wrapped under the code on a narrow rail.
                            The ghost buttons touch: their own padding is the gap between the glyphs.
                            Tooltip wrappers as flex: as inline-blocks they lifted their icon 1px; the
                            code down 1px: this font sets Latin high (both measured). */}
                        <div className="flex items-center [&_.tooltip-trigger]:flex">
                          <span className="font-medium text-sm truncate min-w-0 relative top-px">{c.contract_code_display}</span>
                          <div className="flex items-center shrink-0">
                            <Tooltip content={t('callCenter.copyCode')}>
                              <Button
                                variant="ghost"
                                size="xs"
                                className="px-0 text-subtler"
                                aria-label={t('callCenter.copyCode')}
                                onClick={(e) => copyCode(c.contract_code_display, e)}
                              >
                                <Copy size={13} />
                              </Button>
                            </Tooltip>
                            <PaySignal row={c} contractId={c.contract_id} size={16} />
                            <HomePin contractId={c.contract_id} known={c.home_known} canView={c.can_view_location} size={16} />
                            <FieldFindMark row={c} />
                          </div>
                          <div className="ml-auto -mr-1 shrink-0 flex items-center">
                            {/* Transfer to a peer — hidden while an offer is already open */}
                            {!pendingTradeByContract.has(c.contract_id) && (
                              <Tooltip content={t('callCenter.transfer.offerButton')}>
                                <Button
                                  variant="ghost"
                                  size="xs"
                                  className="px-0 text-subtle"
                                  aria-label={t('callCenter.transfer.offerButton')}
                                  onClick={(e) => { e.stopPropagation(); setTransferRow(c); }}
                                >
                                  <ArrowRightLeft size={14} />
                                </Button>
                              </Tooltip>
                            )}
                            <Button
                              variant="ghost"
                              size="xs"
                              className="group px-0 text-subtle"
                              title={c.on_focus ? t('callCenter.removeFromFocus') : t('callCenter.addToFocus')}
                              onClick={(e) => toggleFocus(c, e)}
                            >
                              {c.on_focus ? (
                                <>
                                  {/* Focused: filled star normally, StarOff on hover to signal removal */}
                                  <Star size={15} className="text-primary-fg fill-current group-hover:hidden" />
                                  <StarOff size={15} className="hidden group-hover:block" />
                                </>
                              ) : (
                                <Star size={15} />
                              )}
                            </Button>
                          </div>
                        </div>

                        {/* Row 2 — customer name and how long ago staff last contacted them, overdue
                            amount on the right. Not on the badge row: a row with no badge kept an
                            empty line for it. Never contacted and overdue: the badge says it. */}
                        <div className="flex items-baseline gap-1 min-w-0 text-xs">
                          <span className="text-subtle truncate min-w-0">{c.customer_name}</span>
                          {(c.last_touch_at || !c.untouched) && (
                            <span
                              className={`shrink-0 ${c.untouched ? 'text-danger-fg font-medium' : 'text-subtler'}`}
                              data-testid="cc-last-touch"
                            >
                              {c.last_touch_at ? (
                                <Tooltip content={t('callCenter.lastTouched', { rel: formatRelativeAgo(c.last_touch_at, i18n.language, { thSuffix: true }).rel })}>
                                  <span>· {formatRelativeAgo(c.last_touch_at, i18n.language, { thSuffix: true }).rel}</span>
                                </Tooltip>
                              ) : <>· {t('callCenter.neverTouched')}</>}
                            </span>
                          )}
                          {c.overdue_amount > 0 && (
                            <span className="ml-auto pl-1 shrink-0 text-sm font-medium tabular-nums"><Baht value={c.overdue_amount} /></span>
                          )}
                        </div>

                        {/* Row 3 — every badge, and only badges, so a longer word or one more badge
                            wraps here and moves nothing else. No badge, no line. */}
                        <div className="flex items-center gap-1.5 flex-wrap min-w-0 empty:hidden">
                          {c.is_overdue ? (
                            <Badge size="xs" color={overdueColor(c.overdue_days)}>{t('callCenter.overdueDays', { n: c.overdue_days })}</Badge>
                          ) : c.next_due_date && (
                            <Badge size="xs" color="default"><DateTime value={c.next_due_date} showTime={false} /></Badge>
                          )}
                          {/* Never contacted at all: the badge says that, instead of a second text saying it. */}
                          {c.untouched && (
                            <Badge size="xs" color="danger" data-testid="cc-untouched-badge">
                              {t(c.last_touch_at ? 'callCenter.untouchedBadge' : 'callCenter.neverTouched')}
                            </Badge>
                          )}
                          {pendingTradeByContract.has(c.contract_id) && (
                            <Badge size="xs" color="info">
                              {t('callCenter.pendingTransferTo', { name: pendingTradeByContract.get(c.contract_id) || '—' })}
                            </Badge>
                          )}
                          <SkipReasonBadge reason={c.dunning_skip_reason} />
                          <AppointmentBadge date={c.open_promise_date} />
                          <ReliefBadge until={c.relief_until} />
                          <DeviceContextBadges inRepair={c.device_in_repair} deposited={c.device_deposited} hasLoaner={c.has_loaner} />
                        </div>

                        {/* Row 4 — device model (code links to asset) */}
                        {(c.product_display_name || c.device_code_display) && (
                          <div onClick={(e) => e.stopPropagation()} className="flex min-w-0">
                            <DeviceLink
                              deviceId={c.device_id}
                              code={c.device_code_display}
                              product={c.product_display_name}
                              className="text-xs text-subtle"
                            />
                          </div>
                        )}

                        {/* Row 5 — flags (auto / manual) */}
                        <FlagPair auto={c.auto_flag_level} manual={c.manual_flag_level} divergent={c.flag_divergent} levels={flagLevels} compact />
                      </div>
                    );
                  }}
                  enablePagination
                  pageIndex={pageIndex}
                  pageSize={pageSize}
                  pageSizeOptions={[15, 25, 50]}
                  rowCount={totalCount}
                  onPageChange={({ pageIndex: pi, pageSize: ps }) => { setPageIndex(pi); setPageSize(ps); }}
                  className={`flex-1 min-h-0 panel-datatable ${isFetching ? 'opacity-60' : ''} transition-opacity`}
                  noResults={
                    <div className="p-8 text-center text-subtler">
                      {view === 'focus' ? t('callCenter.noFocus') : t('callCenter.noBook')}
                    </div>
                  }
                />
              )}
            </PageNavPanel>

            <PageNavPanel id="detail" className={isMobile ? '' : 'flex-1 min-w-0 flex flex-col'}>
              {view === 'transfer' ? (
                selectedOffer ? (
                  <TransferOfferDetail
                    key={selectedOffer.trade_id}
                    offer={selectedOffer}
                    box={transferBox}
                    onChanged={() => {
                      // Offer acted on (accepted/rejected/cancelled) — clear the
                      // panel and refresh the boxes + book.
                      setSelectedOffer(null);
                      queryClient.invalidateQueries({ queryKey: ccKeys.tradeInbox });
                      queryClient.invalidateQueries({ queryKey: ccKeys.tradeOutbox });
                      queryClient.invalidateQueries({ queryKey: ['cc', 'book'] });
                    }}
                  />
                ) : (
                  <div className="flex-1 h-full flex items-center justify-center text-subtler">
                    {t('callCenter.transfer.selectOffer')}
                  </div>
                )
              ) : selectedId ? (
                <ContractDunningDetail
                  key={selectedId}
                  contractId={selectedId}
                  isMobile={isMobile}
                  initialTab={detailTab}
                  onTabChange={setDetailTab}
                />
              ) : (
                <div className="flex-1 h-full flex items-center justify-center text-subtler">
                  {t('callCenter.noSelection')}
                </div>
              )}
            </PageNavPanel>
          </div>
          )}

          <RowTransferModal
            open={!!transferRow}
            contractId={transferRow?.contract_id ?? 0}
            contractCode={transferRow?.contract_code_display ?? ''}
            onClose={() => setTransferRow(null)}
            onOffered={() => {
              queryClient.invalidateQueries({ queryKey: ccKeys.tradeOutbox });
              queryClient.invalidateQueries({ queryKey: ['cc', 'book'] });
              addSnackbar({
                message: <div className="alert alert-success"><CheckCircle size={18} /><span>{t('callCenter.transfer.offerSuccess')}</span></div>,
                type: 'success', duration: 2500,
              });
            }}
          />
        </>
      )}
    </PageNav>
  );
}
