import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { useQuery, keepPreviousData, useQueryClient } from '@tanstack/react-query';
import {
  PageNav, PageNavPanel, MobileHeader, DataTableFooter,
  Button, Select, Badge, Tooltip,
} from 'tsp-form';
import { ArrowLeft, ArrowRightFromLine, ChevronDown, CheckCircle2, Circle, PictureInPicture2, X } from 'lucide-react';
import { apiClient } from '../../lib/api';
import { wsClient } from '../../lib/api/ws';
import { useAuth } from '../../contexts/AuthContext';
import { useChatListChannels } from '../../hooks/useChatListChannels';
import { MediaLightbox } from '../../components/MediaLightbox';
import { ChatThreadPanel } from './ChatThreadPanel';
import { ChatListRow } from './ChatListRow';
import { useChatDock } from '../../contexts/ChatDockContext';
import { CHAT_STATUS_VALUES, type ChatInboxRow, type ChatStatus } from './chatTypes';
import { sortChatRowsByStatusThenRecency } from './chatStatus';
import { isSearchable } from '../../lib/searchKeyword';
import { SearchInput } from '../../components/SearchInput';
import { FilterBar } from '../../components/FilterBar';
import {
  CHAT_FILTER_GROUPS, chatFilterCount, chatFilterQuery, chatFilterValues, matchesChatFilters, readChatFilters,
  type ChatFilterGroup,
} from './chatFilters';

type StatusFilter = ChatStatus | 'NONE' | null;

// Search results page in memory, so this caps how many matches are reachable.
// fn_contract_search ranks by relevance, so the tail is the least likely to be
// wanted; a collector who doesn't see their contract types more characters.
/** This device's last branch pick on the chat list (company / holding users). */
const BRANCH_FILTER_KEY = 'chat.branchFilter';
const SEARCH_FETCH_LIMIT = 100;
/** Realtime events that land within this window refresh the list once. */
const LIST_REFRESH_DEBOUNCE_MS = 2_000;
/** Backup poll for the room list while this page is open. */
const LIST_BACKUP_POLL_MS = 60_000;

/** The subset of fn_contract_search's contract shape this page needs. */
interface ContractSearchHit {
  id: number;
  code: string;
  code_display: string;
  customer_id: number | null;
  customer_name: string | null;
  branch_id: number;
  branch_name: string | null;
  state: string | null;
}

/** A search hit with no chat row yet → a placeholder row that renders in the
 *  same component as a real one. Everything chat-related is empty because
 *  nothing has been said; the row exists so the room can be opened. */
function toStubRow(hit: ContractSearchHit): ChatInboxRow {
  return {
    contract_id: hit.id,
    contract_code: hit.code,
    contract_code_display: hit.code_display,
    customer_id: hit.customer_id ?? 0,
    customer_name: hit.customer_name,
    last_message_text: null,
    last_message_type: null,
    last_message_at: null,
    unread_count: 0,
    total_messages: 0,
    branch_id: hit.branch_id,
    branch_code: null,
    branch_name: hit.branch_name,
    chat_status: null,
    chat_status_set_by_user_id: null,
    chat_status_set_by_username: null,
    chat_status_set_at: null,
    chat_status_note: null,
    pinned_note: null,
    pinned_note_by_user_id: null,
    pinned_note_by_username: null,
    pinned_note_at: null,
    contract_state: hit.state,
    contract_state_scope: null,
    contract_can_receive_payment: null,
    customers: null,
    is_stub: true,
  };
}

export function ChatPage() {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const { user, isFundCompany } = useAuth();
  const { openChat, showDockList } = useChatDock();
  const [searchParams, setSearchParams] = useSearchParams();
  const contractParam = searchParams.get('contract');
  const selectedContractId = contractParam ? parseInt(contractParam, 10) : null;

  // Fund staff (mig 1410): "my customers" = shops in a customer-service team
  // I'm in, plus contracts I hold as collector; "whole fund" = everything I
  // may see. Mine is the default. Everyone else has no such split — the view
  // sends is_mine null for them — so the switch is never drawn.
  // Lives in the address like a tab: switching adds a history entry.
  const scope: 'mine' | 'all' = isFundCompany && searchParams.get('scope') !== 'all' ? 'mine' : 'all';
  const switchScope = (next: 'mine' | 'all') => {
    if (next === scope) return;
    setSearchParams(prev => {
      const p = new URLSearchParams(prev);
      if (next === 'all') p.set('scope', 'all'); else p.delete('scope');
      p.delete('contract');
      return p;
    });
  };
  const mineOnly = isFundCompany && scope === 'mine';

  // Realtime: the chat-list channels from fn_chat_list_channels (branch /
  // company / holding — the same set the app-wide notifier holds, so the tab
  // sends no extra frames). They carry every new message plus status and
  // pinned-note changes for every room this user's list can show; any event
  // refreshes the list. Events that land close together refresh it once.
  // (UI_FEEDBACK/2026-11-23_IMPLEMENT_chat_list_channels.md §5)
  const chatListChannels = useChatListChannels();
  const chatListChannelsKey = chatListChannels.join(',');
  useEffect(() => {
    if (!chatListChannelsKey) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const refresh = (raw: unknown) => {
      if ((raw as { type?: string } | null)?.type === 'chat_read') return;
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        queryClient.invalidateQueries({ queryKey: ['chat-inbox'] });
        queryClient.invalidateQueries({ queryKey: ['nav', 'counters'] });
      }, LIST_REFRESH_DEBOUNCE_MS);
    };
    const unsub = wsClient.subscribeMany(chatListChannelsKey.split(','), refresh);
    return () => { unsub(); if (timer) clearTimeout(timer); };
  }, [chatListChannelsKey, queryClient]);

  // `branch:<id>` is the branch's general channel (not chat), kept as it was.
  useEffect(() => {
    const branchId = user?.branch_id;
    if (!branchId) return;
    return wsClient.subscribe(`branch:${branchId}`, () => {
      queryClient.invalidateQueries({ queryKey: ['chat-inbox'] });
      queryClient.invalidateQueries({ queryKey: ['nav', 'counters'] });
    });
  }, [user?.branch_id, queryClient]);

  // Refetch the inbox when the tab regains focus or the page becomes visible.
  // WS keeps the list fresh while the tab is active; this covers the gap where
  // the user was away and WS may have dropped events. With no poll behind it,
  // this is the sole recovery path after a dropped socket — keep it.
  // A WS reconnect (`hello`) refreshes too: events sent while the socket was
  // down are gone, and a socket can drop while the tab stays in view.
  useEffect(() => {
    const refresh = () => {
      queryClient.invalidateQueries({ queryKey: ['chat-inbox'] });
      queryClient.invalidateQueries({ queryKey: ['nav', 'counters'] });
    };
    const onVisibility = () => { if (document.visibilityState === 'visible') refresh(); };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', onVisibility);
    const unsubHello = wsClient.onHello(refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', onVisibility);
      unsubHello();
    };
  }, [queryClient]);

  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(null);
  // Branch filter — only for a user with no branch of their own (company / holding
  // level), who otherwise sees every branch's rooms in one list (IMPLEMENT 2026-11-07
  // chat_list_branch_filter). Remembered on this device; the database keeps nothing.
  const canFilterBranch = user?.branch_id == null;
  const [branchFilter, setBranchFilterState] = useState<number | null>(() => {
    try { const v = localStorage.getItem(BRANCH_FILTER_KEY); return v ? Number(v) || null : null; } catch { return null; }
  });
  const setBranchFilter = (id: number | null) => {
    setBranchFilterState(id);
    try { if (id == null) localStorage.removeItem(BRANCH_FILTER_KEY); else localStorage.setItem(BRANCH_FILTER_KEY, String(id)); } catch { /* private mode */ }
  };
  const { data: branchOptions = [], isSuccess: branchOptionsOk, isError: branchOptionsFailed } = useQuery({
    queryKey: ['chat-branch-options'],
    // Only the branches this user can see (the view's own scope); a fund's list may hold
    // branches with no chat yet — picking one gives an empty list, which is correct.
    queryFn: () => apiClient.get<{ id: number; code: string; name: string }[]>('/v_branches?select=id,code,name&order=code'),
    enabled: canFilterBranch,
    staleTime: 10 * 60_000,
  });
  // The remembered branch counts only while it is one of THIS account's branches
  // (BUG 2026-11-15 stale_branch_filter: a branch picked under another account in the
  // same browser was sent on every request, so the list came back empty with a blank
  // filter box). Until the branch list is in, a remembered pick holds the inbox back
  // rather than asking for a branch this account may not see.
  const branchOptionsSettled = branchOptionsOk || branchOptionsFailed;
  const branchFilterValid = branchFilter != null && branchOptions.some(o => o.id === branchFilter);
  const branchFilterPending = canFilterBranch && branchFilter != null && !branchOptionsSettled;
  const branchId = canFilterBranch && branchFilterValid ? branchFilter : null;
  useEffect(() => {
    if (canFilterBranch && branchOptionsSettled && branchFilter != null && !branchFilterValid) setBranchFilter(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canFilterBranch, branchOptionsSettled, branchFilter, branchFilterValid]);
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState(25);
  const [lightboxKey, setLightboxKey] = useState<string | null>(null);
  const [mobileDetailsOpen, setMobileDetailsOpen] = useState(false);

  // Payment / promise / collector (chatFilters.ts). They live in the address, so a
  // reload or a shared link keeps them; changing one starts again at page 1.
  const filters = readChatFilters(searchParams);
  const filtersKey = CHAT_FILTER_GROUPS.map(g => filters[g]).join(',');
  const myUserId = user?.user_id;
  const setFilter = (group: ChatFilterGroup, value: string) => {
    setPageIndex(0);
    setSearchParams(prev => {
      const p = new URLSearchParams(prev);
      if (value) p.set(group, value); else p.delete(group);
      return p;
    }, { replace: true });
  };
  const activeFilterCount = chatFilterCount(filters) + (statusFilter ? 1 : 0) + (branchId != null ? 1 : 0);
  // The branch is a lasting choice of view, so "clear filters" leaves it alone.
  const canClearFilters = chatFilterCount(filters) > 0 || unreadOnly || statusFilter !== null;
  const clearFilters = () => {
    setPageIndex(0);
    setUnreadOnly(false);
    setStatusFilter(null);
    setSearchParams(prev => {
      const p = new URLSearchParams(prev);
      CHAT_FILTER_GROUPS.forEach(g => p.delete(g));
      return p;
    }, { replace: true });
  };

  useEffect(() => { setPageIndex(0); }, [search, unreadOnly, statusFilter, scope, branchId, filtersKey]);
  useEffect(() => { setMobileDetailsOpen(false); }, [selectedContractId]);
  // Debounce + floor both live in SearchInput. Only fire once the keyword can
  // actually be searched — a keyword under the floor makes fn_contract_search
  // return recent contracts instead of matches, which would render here as a
  // perfectly normal-looking (and completely wrong) chat list.
  const isSearchMode = isSearchable(search);

  // ── Inbox mode (no keyword) ────────────────────────────────────────────────
  // Filtering the view directly is correct HERE and only here: no keyword means
  // no text matching, so the view's own columns + indexes do the work.
  //
  // Ordered newest-first and paged, so the rail is already "the last N threads".
  // No time window: a quiet branch would open chat to an empty inbox, which
  // reads as data loss no matter how it is worded — and the branches with the
  // least traffic are exactly the ones that can least afford to distrust it.
  // The cost this bounds is the count half of the paginated request, and that
  // is worth paying for a list that is never mysteriously empty.
  const queryUrl = useMemo(() => {
    const params: string[] = ['order=last_message_at.desc.nullslast'];
    if (mineOnly) params.push('is_mine=is.true');
    if (unreadOnly) params.push('unread_count=gt.0');
    if (branchId != null) params.push(`branch_id=eq.${branchId}`);
    if (statusFilter === 'NONE') {
      params.push('chat_status=is.null');
    } else if (statusFilter) {
      params.push(`chat_status=eq.${statusFilter}`);
    }
    params.push(...chatFilterQuery(filters, myUserId));
    return `/v_branch_chat_list?${params.join('&')}`;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- filtersKey stands for filters
  }, [unreadOnly, statusFilter, mineOnly, branchId, filtersKey, myUserId]);

  // Realtime (the chat-list channels above) keeps this fresh; the 60 s poll is
  // the backup the backend requires — poll is the base that can be trusted,
  // realtime only speeds it up (owner 2026-07-24). It stops while the tab is
  // hidden; the focus/visibility effect above refreshes on return.
  const inbox = useQuery({
    queryKey: ['chat-inbox', mineOnly, unreadOnly, statusFilter, branchId, filtersKey, pageIndex, pageSize],
    queryFn: () => apiClient.getPaginated<ChatInboxRow>(
      queryUrl,
      { page: pageIndex + 1, pageSize },
    ),
    enabled: !isSearchMode && !branchFilterPending,
    placeholderData: keepPreviousData,
    refetchInterval: LIST_BACKUP_POLL_MS,
  });

  // ── Search mode ────────────────────────────────────────────────────────────
  // Two steps, and the indirection is the point (NOTICE 2026-08-07):
  //   ① fn_contract_search — the ONLY path that searches IMEI, serial, asset
  //      code, phone and citizen ID, and the only one that tolerates typos.
  //      v_branch_chat_list simply has no columns for most of that, so filtering
  //      it with ilike silently drops the searches collectors use most. The
  //      failure looks like "no such contract", not like a bug, so nobody
  //      reports it.
  //   ② v_branch_chat_list?contract_id=in.(…) — hydrate the matches into real
  //      chat rows so every list affordance (unread, status, pinned note)
  //      carries over untouched.
  // A contract that matched but has never been chatted has no row in the view;
  // it becomes a stub so the collector can open an empty room and send the first
  // message. That case is the whole reason collectors search at all.
  const searchQuery = useQuery({
    queryKey: ['chat-search', search],
    queryFn: async (): Promise<ChatInboxRow[]> => {
      const res = await apiClient.rpc<{ contracts: ContractSearchHit[] }>('fn_contract_search', {
        p_keyword: search,
        p_page: 1,
        p_per_page: SEARCH_FETCH_LIMIT,
      });
      const hits = res.contracts ?? [];
      if (hits.length === 0) return [];

      const ids = hits.map(c => c.id);
      const existing = await apiClient.get<ChatInboxRow[]>(
        `/v_branch_chat_list?contract_id=in.(${ids.join(',')})&order=last_message_at.desc.nullslast`,
      );

      // Keep the RPC's relevance order; chatted rows first, stubs after.
      const byId = new Map(existing.map(r => [r.contract_id, r]));
      const found = hits.filter(h => byId.has(h.id)).map(h => byId.get(h.id)!);
      const stubs = hits.filter(h => !byId.has(h.id)).map(toStubRow);
      return [...found, ...stubs];
    },
    enabled: isSearchMode,
    placeholderData: keepPreviousData,
  });

  const isFetching = isSearchMode ? searchQuery.isFetching : inbox.isFetching;

  // Search results are a fixed set the RPC already ranked, so they page in
  // memory. Inbox rows are server-paged and only re-sorted within the page.
  const allSearchRows = useMemo(() => {
    const found = searchQuery.data ?? [];
    if (!unreadOnly && !statusFilter && !mineOnly && branchId == null && chatFilterCount(filters) === 0) return found;
    // The filter chips still apply on top of a search. A never-chatted stub
    // has no is_mine yet — keep it, so "mine" can still start a first chat.
    return found.filter(r => {
      if (mineOnly && r.is_mine === false) return false;
      if (branchId != null && r.branch_id !== branchId) return false;
      if (unreadOnly && r.unread_count <= 0) return false;
      if (!matchesChatFilters(r, filters, myUserId)) return false;
      if (statusFilter === 'NONE') return r.chat_status === null;
      if (statusFilter) return r.chat_status === statusFilter;
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- filtersKey stands for filters
  }, [searchQuery.data, unreadOnly, statusFilter, mineOnly, branchId, filtersKey, myUserId]);

  // "รอตอบ" per side of the switch: rooms whose status is WAITING_REPLY, from the
  // per-shop counts the view already keeps — mine = the rows flagged mine, whole
  // fund = all rows. The same status the row badge shows, so the count and the
  // badges agree (owner 11-09: the separate "ยังไม่ได้ตอบ" signal is gone).
  // Under ['chat-inbox'] so every chat event refreshes it with the list.
  const waitingCounts = useQuery({
    queryKey: ['chat-inbox', 'fund-waiting'],
    queryFn: () => apiClient.get<{ branch_id: number; waiting_reply_count: number; is_mine: boolean | null }[]>(
      '/v_branch_chat_status_summary?select=branch_id,waiting_reply_count,is_mine',
    ),
    enabled: isFundCompany,
  });
  // With a branch picked, the counts are that branch's, like the list under them.
  const waitingRows = (waitingCounts.data ?? []).filter(r => branchId == null || r.branch_id === branchId);
  const waitingMine = waitingRows.filter(r => r.is_mine).reduce((n, r) => n + r.waiting_reply_count, 0);
  const waitingAll = waitingRows.reduce((n, r) => n + r.waiting_reply_count, 0);

  const rows = useMemo(() => {
    if (isSearchMode) {
      const start = pageIndex * pageSize;
      return allSearchRows.slice(start, start + pageSize);
    }
    // Re-sort fetched rows so attention-needing flags float to the top
    // regardless of last_message_at ordering on the server.
    return sortChatRowsByStatusThenRecency(inbox.data?.data ?? []);
  }, [isSearchMode, allSearchRows, pageIndex, pageSize, inbox.data?.data]);

  const totalCount = isSearchMode ? allSearchRows.length : (inbox.data?.totalCount ?? 0);

  const statusFilterOptions = useMemo(() => [
    ...CHAT_STATUS_VALUES.map(v => ({ value: v, label: t(`chat.status.${v}`) })),
    { value: 'NONE', label: t('chat.statusFilter.none') },
  ], [t]);

  const selectThread = (contractId: number, goTo?: (id: string) => void) => {
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      next.set('contract', String(contractId));
      return next;
    }, { replace: true });
    if (goTo) goTo('thread');
  };

  const selectedRow = rows.find(r => r.contract_id === selectedContractId);
  const headerTitle = selectedRow?.customer_name ?? t('chat.title');

  // Multi-branch users (company / holding) have no branch_id — they see chats
  // across every สาขา in scope, so tag each row with its branch. A branch user
  // mostly sees their own branch (badge = noise), but a pooled collector
  // (mig 1185) also gets rooms from the other branches the pool covers — tag
  // those rows so a cross-branch room is recognisable in the mixed list.
  const ownBranchId = user?.branch_id ?? null;
  // Same control as the payment-submissions page's branch filter: cleared = every branch.
  const branchSelect = (
    <Select
      size="sm"
      options={branchOptions.map(b => ({ value: String(b.id), label: b.name }))}
      value={branchId != null ? String(branchId) : null}
      onChange={(v) => setBranchFilter(v ? Number(v) : null)}
      placeholder={t('chat.allBranches')}
      showChevron
      clearable
    />
  );

  const groupSelect = (group: ChatFilterGroup) => (
    <div data-testid={`chat-filter-${group}`}>
      <Select
        size="sm"
        options={chatFilterValues(group).map(v => ({ value: v, label: t(`chat.filter.${group}.${v}`) }))}
        value={filters[group] || null}
        onChange={(v) => setFilter(group, (v as string) ?? '')}
        placeholder={t(`chat.filter.${group}.all`)}
        showChevron
        clearable
      />
    </div>
  );
  const unreadButton = (
    <Button
      size="sm"
      className="w-full"
      variant={unreadOnly ? 'solid' : 'outline'}
      color={unreadOnly ? 'success' : undefined}
      startIcon={unreadOnly
        ? <CheckCircle2 size={14} />
        : <Circle size={14} className="text-subtle" />}
      onClick={() => setUnreadOnly(v => !v)}
      aria-pressed={unreadOnly}
    >
      {t('chat.unread')}
    </Button>
  );
  const clearButton = (
    <Button size="sm" variant="outline" startIcon={<X size={14} />} onClick={clearFilters}>
      {t('chat.filter.clear')}
    </Button>
  );

  return (
    <PageNav
      panels={['list', 'thread']}
      defaultPanel={selectedContractId !== null ? 'thread' : undefined}
      className="h-dvh"
    >
      {({ isMobile, isRoot, goTo, goBack }) => (
        <>
          {isMobile && (
            <MobileHeader className="mobile-header-bordered">
              <div className="mobile-header-start">
                {isRoot ? (
                  <button
                    className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current"
                    aria-label="Open menu"
                    onClick={() => window.dispatchEvent(new CustomEvent('sidemenu:open'))}
                  >
                    <ArrowRightFromLine size={18} />
                  </button>
                ) : (
                  <button
                    className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current"
                    aria-label={t('chat.backToInbox')}
                    onClick={goBack}
                  >
                    <ArrowLeft size={20} />
                  </button>
                )}
              </div>
              <div className="mobile-header-title mobile-header-title-truncate">
                {isRoot ? t('chat.title') : headerTitle}
              </div>
              <div className="mobile-header-end w-nav">
                {!isRoot && (
                  <button
                    className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current"
                    aria-label={t('chat.detailsToggle')}
                    aria-expanded={mobileDetailsOpen}
                    onClick={() => setMobileDetailsOpen(o => !o)}
                  >
                    <ChevronDown
                      size={18}
                      className={`transition-transform ${mobileDetailsOpen ? 'rotate-180' : ''}`}
                    />
                  </button>
                )}
              </div>
            </MobileHeader>
          )}

          {/* Desktop header */}
          {!isMobile && (
            <div className="flex-none px-4 py-2.5 border-b border-line flex items-center gap-4">
              <h1 className="heading-2 shrink-0">{t('chat.title')}</h1>
              {/* Pop the open thread out into the floating dock, so the user can
                  navigate away and keep the conversation. Falls back to opening
                  the dock on its list when no thread is selected. */}
              <div className="ml-auto shrink-0">
                <Button
                  size="sm"
                  variant="outline"
                  startIcon={<PictureInPicture2 size={14} />}
                  onClick={() => {
                    if (selectedContractId !== null) openChat(selectedContractId);
                    // Nothing selected here means "show me the conversations",
                    // not "resume whatever the dock had last".
                    else showDockList();
                  }}
                >
                  {t('chat.dock.popOut')}
                </Button>
              </div>
            </div>
          )}

          {isFundCompany && (isRoot || !isMobile) && (
            <div className="flex-none flex border-b border-line" role="tablist">
              {(['mine', 'all'] as const).map(s => {
                const n = s === 'mine' ? waitingMine : waitingAll;
                return (
                  <button
                    key={s}
                    type="button"
                    role="tab"
                    aria-selected={scope === s}
                    onClick={() => switchScope(s)}
                    className={`px-4 py-2 text-sm font-medium transition-colors cursor-pointer border-b-2 inline-flex items-center gap-1.5 ${
                      scope === s ? 'border-primary-fg text-primary-fg' : 'border-transparent text-fg'
                    }`}
                  >
                    {t(s === 'mine' ? 'chat.scopeMine' : 'chat.scopeAll')}
                    {n > 0 && (
                      <Tooltip content={t('chat.waitingReplyTip')}>
                        <Badge size="xs" color="warning">{n}</Badge>
                      </Tooltip>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {(isRoot || !isMobile) && (
            // Spans both panels on desktop. What does not fit moves into the bar's popover.
            <FilterBar
              className="flex-none p-2 border-b border-line"
              leadingMinWidth={150}
              leadingMaxWidth={320}
              leading={
                // SearchInput always renders a start icon, which matters here:
                // Input renders a bare <input> with no icons and a wrapped one
                // with any, so a field whose only icon is the conditional
                // min-chars hint swaps DOM nodes on the 1st and 3rd keystroke.
                // On iOS that drops focus and folds the keyboard away mid-word.
                // The permanent magnifier keeps one input node mounted.
                <SearchInput
                  size="sm"
                  className="w-full"
                  placeholder={t('chat.searchPlaceholder')}
                  value={searchInput}
                  onChange={setSearchInput}
                  onDebouncedChange={setSearch}
                />
              }
              items={[
                { key: 'unread', width: 104, node: unreadButton, priority: 60 },
                { key: 'pay', width: 136, node: groupSelect('pay'), priority: 50 },
                { key: 'promise', width: 136, node: groupSelect('promise'), priority: 40 },
                { key: 'collector', width: 136, node: groupSelect('collector'), priority: 30 },
                ...(canFilterBranch
                  ? [{ key: 'branch', width: 140, node: <div data-testid="chat-branch-filter">{branchSelect}</div>, priority: 20 }]
                  : []),
                {
                  key: 'status', width: 136, priority: 10,
                  node: (
                    <Select
                      size="sm"
                      options={statusFilterOptions}
                      value={statusFilter}
                      onChange={(v) => setStatusFilter((v as StatusFilter) || null)}
                      placeholder={t('chat.statusFilter.all')}
                      showChevron
                      clearable
                    />
                  ),
                },
              ]}
              activeCount={activeFilterCount}
            />
          )}

          <div className={isMobile ? 'pagenav-panels' : 'flex flex-1 min-h-0'}>
            {/* Left panel — inbox list */}
            <PageNavPanel
              id="list"
              className={isMobile ? '' : 'w-1/3 xl:w-1/4 border-r border-line flex flex-col'}
            >
              {canClearFilters && rows.length > 0 && (
                <div className="flex-none px-3 py-1.5 border-b border-line flex items-center justify-between gap-2" data-testid="chat-filter-count">
                  <span className="text-xs text-subtle">{t('chat.filter.found', { count: totalCount, n: totalCount.toLocaleString('en-US') })}</span>
                  {clearButton}
                </div>
              )}
              <div className={`flex-1 min-h-0 overflow-auto better-scroll ${isFetching ? 'opacity-60 transition-opacity' : 'transition-opacity'}`}>
                {rows.length === 0 ? (
                  <div className="p-8 flex flex-col items-center gap-3 text-center text-subtle text-sm">
                    {/* No answer yet (first load, or held back for the branch list) is not
                        "no chats" — an empty-looking list is what hid the stale filter. */}
                    {!isSearchMode && inbox.isPending ? t('common.loading')
                      : canClearFilters ? t('chat.filter.empty')
                      : isSearchMode ? t('chat.searchEmpty') : t('chat.empty')}
                    {canClearFilters && !isFetching && clearButton}
                  </div>
                ) : (
                  <div className="flex flex-col">
                    {rows.map(row => (
                      <ChatListRow
                        key={row.contract_id}
                        row={row}
                        selected={selectedContractId === row.contract_id}
                        onSelect={() => selectThread(row.contract_id, isMobile ? goTo : undefined)}
                        showBranch={ownBranchId === null || row.branch_id !== ownBranchId}
                        lang={i18n.language}
                        t={t}
                      />
                    ))}
                  </div>
                )}
              </div>

              {/* padded-datatable supplies the footer's inline/block padding +
                  top border, matching the DataTable rails (ContractListPane et
                  al). Without it the controls sit flush against the panel edge. */}
              {totalCount > pageSize && (
                <div className="flex-none padded-datatable">
                  <DataTableFooter
                    currentPage={pageIndex + 1}
                    totalPages={Math.ceil(totalCount / pageSize)}
                    onPageChange={p => setPageIndex(p - 1)}
                    pageSize={pageSize}
                    pageSizeOptions={[25, 50, 100]}
                    onPageSizeChange={ps => { setPageSize(ps); setPageIndex(0); }}
                    totalRows={totalCount}
                    controlSize="sm"
                  />
                </div>
              )}
            </PageNavPanel>

            {/* Right panel — thread */}
            <PageNavPanel id="thread" className="flex-1 min-h-0 flex flex-col">
              <ChatThreadPanel
                contractId={selectedContractId}
                onOpenImage={setLightboxKey}
                mobileDetailsOpen={mobileDetailsOpen}
              />
            </PageNavPanel>
          </div>

          <MediaLightbox
            open={lightboxKey !== null}
            onClose={() => setLightboxKey(null)}
            mediaKey={lightboxKey}
            alt={t('chat.imageMessage')}
          />
        </>
      )}
    </PageNav>
  );
}
