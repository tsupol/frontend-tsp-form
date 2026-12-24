import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import {
  useQuery, useInfiniteQuery, useMutation, useQueryClient, type InfiniteData,
} from '@tanstack/react-query';
import {
  Badge, Button, IconText, MenuItem, PopOver, Skeleton, Tooltip, useSnackbarContext, resizeToVariants,
} from 'tsp-form';
import {
  ChevronRight, ChevronDown, CheckCircle, ExternalLink, FileText, Image as ImageIcon, Send, Smile,
  XCircle, AlertTriangle, Check, CheckCheck, Loader2, Lock, X,
  Ban, History, MessagesSquare, MoreHorizontal, Pencil, Reply, Users,
} from 'lucide-react';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { ChatMessageHistoryModal, chatMessageHistoryKey } from './ChatMessageHistoryModal';
import { apiClient, ApiError } from '../../lib/api';
import { wsClient } from '../../lib/api/ws';
import { useAuth } from '../../contexts/AuthContext';
import { useMdmEnabled } from '../../hooks/useMdmEnabled';
import { useChatDock } from '../../contexts/ChatDockContext';
import { fmtCurrency, formatDateTime, formatSmart } from '../../lib/format';
import { DateTime } from '../../components/DateTime';
import { useMediaUrl } from '../../hooks/useMediaUrl';
import { normalizeKey, toStoragePath } from '../../lib/mediaPath';
import { mimeFromKey } from '../../lib/upload';
import { beMediaUpload } from '../../lib/beMedia';
import { SubmissionReviewModal } from '../../components/SubmissionReviewModal';
import { submissionStatusColor, slipShortLabel, type SubmissionRow } from '../../components/SubmissionReviewPanel';
import { SlipPayoffBadge } from '../../components/SlipPayoff';
import { buildChatTimeline, type ChatTimelineItem } from './chatTimeline';
import type { ChatCustomerApp, ChatInboxRow, ChatMessage, ChatReplyTo, ChatRoomAccess } from './chatTypes';
import { ChatShortcutButton } from './ChatShortcutButton';
import { ChatPhotoBatchCard } from './ChatPhotoBatchCard';
import { isKnownShortcut, shortcutIcon, shortcutReasonText } from './chatShortcuts';
import { DunningZoneMark } from '../../components/dunningZone/DunningZoneMark';
import { HomePin } from '../../components/homePin/HomePin';
import { AppDeviceLabel, AppDeviceMark, hasAppDeviceMark } from '../../components/appDevice/AppDeviceMark';
import {
  ChatStatusBadge, ChatStatusSetterLine, ChatThreadActionsMenu, ChatPinnedNoteRow,
} from './ChatStatusHeader';
import { ChatMdmStatusButton } from '../inventory/mdm/ContractMdmStory';
import { ChatAppointmentButton, ChatPromiseLine, promiseText } from './ChatAppointment';
import { ChatContactLogButton } from './ChatContactLog';
import { CallCustomerButton } from '../../voice-call/CustomerCall';
import { ChatCollectorName, ChatOverdueLine, ChatSituationFlag } from './ChatSituationFlag';
import { contractStateBadgeColor, contractStateLabel, lesseeRoleLabel } from './chatStatus';
import { EmojiPicker } from './EmojiPicker';
import { pushRecentEmoji } from './emojiData';
import { translateApiError, translateErrorCode } from '../../lib/apiErrors';

const MAX_TEXTAREA_LINES = 6;
const TEXTAREA_LINE_HEIGHT_PX = 20;
/** Messages per keyset page (doc 66 §④ specifies 50). */
const MESSAGE_PAGE_SIZE = 50;
/** Distance from the top that triggers loading the previous page. */
const LOAD_OLDER_THRESHOLD_PX = 120;
/**
 * How far up the user can be before incoming messages stop following. Expressed
 * as a fraction of the visible height rather than a fixed pixel count: scrolling
 * up by half a screen is a deliberate "I'm reading back" gesture at any panel
 * size, whereas a fixed threshold is trigger-happy in the tall chat page and
 * lenient in the short dock.
 */
const FOLLOW_BOTTOM_FRACTION = 0.5;
/** Distance from the bottom past which the scroll-to-bottom button appears. */
const SHOW_JUMP_BUTTON_PX = 200;

/** staff_chat_edit errors after which this edit can never succeed (WO _1983 §3.6). */
const EDIT_DEAD_CODES = new Set([
  'CHAT.WINDOW_PASSED', 'CHAT.ALREADY_UNSENT', 'CHAT.NOT_MESSAGE_OWNER',
  'CHAT.EDIT_NOT_ALLOWED', 'CHAT.FEATURE_DISABLED', 'CHAT.MESSAGE_NOT_FOUND',
]);

/** An image staged in the composer while its upload runs. */
interface PendingImage {
  /** Local object URL for the chip thumbnail — revoked when the chip goes away. */
  preview: string;
  /** Null until the upload + attach resolves; send waits for it. */
  mediaId: number | null;
  /** Identifies the in-flight upload so a stale one can't fill a newer chip. */
  token: number;
}

interface Props {
  contractId: number | null;
  /** If null, image clicks are no-ops. Lift to parent to open MediaLightbox. */
  onOpenImage: (key: string) => void;
  /** Hide the desktop header (e.g. when the parent layout shows its own title). */
  hideDesktopHeader?: boolean;
  /** Whether the mobile-only details strip (contract code + link) is open. */
  mobileDetailsOpen?: boolean;
  /** Set when this panel IS the floating dock. Suppresses the "carry this
   *  thread into the dock" behaviour on the contract link — the thread is
   *  already there, and re-opening would be a no-op that hides the list. */
  inDock?: boolean;
}

export function ChatThreadPanel({
  contractId, onOpenImage, hideDesktopHeader, mobileDetailsOpen, inDock,
}: Props) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const mdmEnabled = useMdmEnabled();
  const { addSnackbar } = useSnackbarContext();
  const { openChat, forgetChat } = useChatDock();

  // Leaving the chat page for the contract shouldn't drop the conversation:
  // carry it into the floating dock so it's still open when you land there.
  // No-op when this panel already IS the dock.
  const handleContractLinkClick = () => {
    if (!inDock && contractId !== null) openChat(contractId);
  };

  const [composer, setComposer] = useState('');
  const [sendError, setSendError] = useState('');
  const [uploading, setUploading] = useState(false);
  /**
   * Image staged in the composer, waiting to be sent with an optional caption.
   * Upload starts on paste/pick so send is instant: `preview` is a local
   * object URL shown straight away, `mediaId` arrives when the upload lands.
   * Send waits for `mediaId`; removing the chip before then abandons the
   * upload (the orphan is collected by the media sweep).
   */
  const [pendingImage, setPendingImage] = useState<PendingImage | null>(null);
  const [selectedSlip, setSelectedSlip] = useState<SubmissionRow | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  /** Bumped on send so the scroll effect re-runs immediately, not on the next poll. */
  const [sendTick, setSendTick] = useState(0);
  /**
   * Newest message that arrived while the user was reading back, shown in the
   * jump-to-bottom bar. Null when the view is following the bottom normally.
   */
  const [pendingBelow, setPendingBelow] = useState<ChatMessage | null>(null);
  /**
   * True while the view is scrolled away from the bottom, driving the
   * scroll-to-bottom affordance. Mirrors what `stickToBottom` tracks in a ref —
   * the ref is read inside effects where a re-render would be wrong, this is
   * for rendering.
   */
  const [awayFromBottom, setAwayFromBottom] = useState(false);

  // Edit / unsend / reply-with-quote (WO 2026-12-12 _1983). Reply and edit are
  // one composer mode at a time — opening one closes the other.
  /** The message being quoted; its bar sits above the composer until sent. */
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  /** The own message being edited; its text is in the composer, send = staff_chat_edit. */
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  /** What the composer held before Edit was pressed — given back when edit mode ends. */
  const draftBeforeEdit = useRef('');
  /** Asks once before staff_chat_unsend (it can't be undone). */
  const [unsendTarget, setUnsendTarget] = useState<ChatMessage | null>(null);
  const lastUnsendTarget = useRef<ChatMessage | null>(null);
  if (unsendTarget) lastUnsendTarget.current = unsendTarget;
  /** The message whose history modal is open. */
  const [historyTarget, setHistoryTarget] = useState<ChatMessage | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  /** Increments per upload so a superseded one can't fill the current chip. */
  const uploadToken = useRef(0);

  const enabled = contractId !== null && !Number.isNaN(contractId);

  const { data: inboxRow } = useQuery({
    queryKey: ['chat-thread-meta', contractId],
    queryFn: async () => {
      const rows = await apiClient.get<ChatInboxRow[]>(
        `/v_branch_chat_list?contract_id=eq.${contractId}&limit=1`,
      );
      return rows[0] ?? null;
    },
    enabled,
  });

  // May this user open the room, and send in it (BE mig 1921, DELIVERY
  // 2026-12-08)? v_branch_chat_messages answers [] both for an empty room and
  // for a room out of scope (another branch outside the user's pool, another
  // company), so the screen asks before drawing the composer and never guesses
  // from an empty v_branch_chat_list. Same rule as staff_chat_send /
  // chat_mark_read / chat_mark_unread. If the RPC itself fails the room stays
  // open — only an explicit can_read: false closes it; the backend still
  // guards every write.
  const { data: access, isError: accessFailed } = useQuery({
    queryKey: ['chat-room-access', contractId],
    queryFn: () => apiClient.rpc<ChatRoomAccess>('fn_chat_room_access', { p_contract_id: contractId }),
    enabled,
  });
  /** staff_chat_send answered CHAT.ACCESS_DENIED: its reason, for this thread. */
  const [sendDenied, setSendDenied] = useState<string | null>(null);
  const outOfScope = sendDenied !== null || access?.can_read === false;
  const outOfScopeReason = sendDenied ?? access?.reason ?? null;
  /** Mark-read waits for the answer: chat_mark_read is guarded by the same rule. */
  const canRead = accessFailed || access?.can_read === true;
  /** The composer is drawn only once sending is known to be allowed. */
  const canSend = accessFailed || access?.can_send === true;
  useEffect(() => {
    if (outOfScope && contractId !== null) forgetChat(contractId);
  }, [outOfScope, contractId, forgetChat]);

  // Messages are keyset-paged, newest page first (doc 66 §4 / IMPLEMENT §④).
  // Offset paging is wrong for chat: the set grows at the head, so OFFSET n
  // shifts under us and page 2 repeats or skips a row. The cursor is the
  // oldest created_at we already hold, which no insert can disturb.
  //
  // We fetch DESC (there is no way to ask for "the newest 50" ascending) and
  // reverse per page at the flatten step so the timeline stays oldest-first.
  const {
    data: messagePages,
    isLoading,
    fetchNextPage: fetchOlderMessages,
    hasNextPage: hasOlderMessages,
    isFetchingNextPage: isFetchingOlderMessages,
  } = useInfiniteQuery({
    queryKey: ['chat-messages', contractId],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => apiClient.get<ChatMessage[]>(
      `/v_branch_chat_messages?contract_id=eq.${contractId}`
      + `&order=created_at.desc,id.desc&limit=${MESSAGE_PAGE_SIZE}`
      + (pageParam ? `&created_at=lt.${encodeURIComponent(pageParam)}` : ''),
    ),
    // A short page means we reached the start of the thread.
    getNextPageParam: (lastPage) => (
      lastPage.length < MESSAGE_PAGE_SIZE
        ? undefined
        : lastPage[lastPage.length - 1]?.created_at ?? undefined
    ),
    enabled,
    // No refetchInterval: the WS subscription below appends live. Polling the
    // whole thread every 15s was the thing this page-size change is meant to
    // stop paying for.
  });

  // Pages arrive newest-first, each page internally DESC. Reverse both levels
  // to get one flat oldest-first list for the timeline builder.
  const messages = useMemo(
    () => (messagePages?.pages ?? []).slice().reverse().flatMap(page => page.slice().reverse()),
    [messagePages],
  );
  /** Latest messages, for effects that must not re-run when they change. */
  const messagesRef = useRef<ChatMessage[]>([]);
  messagesRef.current = messages;

  // Slips for the same contract — merged into the timeline alongside messages.
  // See UI_FEEDBACK/2026-06-02_RECOMMEND_chat_slip_interleaved_timeline_pattern.md
  const { data: submissions = [] } = useQuery({
    queryKey: ['chat-thread-submissions', contractId],
    queryFn: () => apiClient.get<SubmissionRow[]>(
      `/v_payment_submissions?contract_id=eq.${contractId}&order=submitted_at.asc&limit=100`,
    ),
    enabled,
    refetchInterval: 30_000,
  });

  // Refresh ONLY the newest page and merge it over the cache. Used by both the
  // WS event and our own send — neither may invalidate ['chat-messages'],
  // because invalidating an infinite query refetches EVERY loaded page (ten
  // pages back = whole thread re-downloaded per message, the exact cost keyset
  // paging exists to avoid).
  //
  // Refetching page 0 rather than only fetching rows newer than the newest
  // cached one costs the same single request but also catches mutations to
  // rows already on screen — is_read flipping when the customer reads our
  // message. A newer-than cursor structurally cannot see those.
  const refreshNewestMessages = useCallback(async (): Promise<ChatMessage[] | undefined> => {
    if (contractId === null) return undefined;
    const key = ['chat-messages', contractId];

    // Nothing cached yet — let the normal query populate page 0.
    if (!queryClient.getQueryData<InfiniteData<ChatMessage[]>>(key)) {
      queryClient.invalidateQueries({ queryKey: key });
      return undefined;
    }

    const newestPage = await apiClient.get<ChatMessage[]>(
      `/v_branch_chat_messages?contract_id=eq.${contractId}`
      + `&order=created_at.desc,id.desc&limit=${MESSAGE_PAGE_SIZE}`,
    );

    queryClient.setQueryData<InfiniteData<ChatMessage[]>>(key, (prev) => {
      if (!prev) return prev;
      const [, ...older] = prev.pages;
      // Older pages may already hold rows that the refreshed page 0 now also
      // covers (page 0 always starts at the head, so a quiet thread re-reads
      // the same rows). Drop those from page 0 — keeping the older page's copy
      // preserves the cursor chain, which is derived from page boundaries.
      const inOlderPages = new Set(older.flat().map(m => m.id));
      const head = newestPage.filter(m => !inOlderPages.has(m.id));
      return { ...prev, pages: [head, ...older] };
    });
    return newestPage;
  }, [contractId, queryClient]);

  // A `chat_read` event means the customer opened the room and our messages up
  // to `last_read_message_id` are now read. Nothing else on this screen changes
  // — inbox, badge, slips and the status log are all about what the CUSTOMER
  // sent, not what they read — so this flips the ticks in the cache and issues
  // ZERO requests. See UI_FEEDBACK/2026-09-15_NOTICE_chat_read_event_live.md.
  //
  // Compare by `id` only, never `created_at`: some chat rows carry a display
  // time rather than their insert time, so a staff message sent AFTER the
  // customer read (higher id, possibly lower created_at) must stay unticked.
  //
  // Every loaded page is walked, not just page 0 — an unread message the user
  // has scrolled back past lives in an older page.
  const applyCustomerRead = useCallback((lastReadId: number, readAt: string | null) => {
    if (contractId === null) return;
    queryClient.setQueryData<InfiniteData<ChatMessage[]>>(
      ['chat-messages', contractId],
      (prev) => {
        if (!prev) return prev;
        let changed = false;
        const pages = prev.pages.map(page => page.map((m) => {
          if (m.sender_type !== 'STAFF' || m.is_read || m.id > lastReadId) return m;
          changed = true;
          return { ...m, is_read: true, read_at: readAt ?? m.read_at };
        }));
        return changed ? { ...prev, pages } : prev;
      },
    );
  }, [contractId, queryClient]);

  // A message was edited or unsent (our own action, or `chat_message_changed`
  // from the socket). refreshNewestMessages only replaces page 0 and keeps an
  // older page's copy of any row both hold, so a change to a row in an older
  // loaded page would stay stale on screen — an admin can unsend with no time
  // limit, so that row can be anywhere. Then (only then) reload every loaded
  // page; otherwise one request for the newest page (WO _1983 §3.7 + §Φ2).
  const refreshChangedMessage = useCallback((messageId: number | null) => {
    if (contractId === null) return;
    const key = ['chat-messages', contractId];
    const data = queryClient.getQueryData<InfiniteData<ChatMessage[]>>(key);
    const inOlderPage = messageId !== null
      && !!data?.pages.slice(1).some(page => page.some(m => m.id === messageId));
    if (inOlderPage) {
      queryClient.invalidateQueries({ queryKey: key });
    } else {
      refreshNewestMessages().catch(err => console.warn('[chat] refresh failed', err));
    }
    if (messageId !== null) {
      queryClient.invalidateQueries({ queryKey: chatMessageHistoryKey(messageId) });
    }
  }, [contractId, queryClient, refreshNewestMessages]);

  // Reset composer state when switching threads
  useEffect(() => {
    setComposer('');
    setSendError('');
    setSendDenied(null);
    setEmojiOpen(false);
    // Changing rooms leaves edit / reply mode (the composer is cleared above).
    setReplyTo(null);
    setEditing(null);
    draftBeforeEdit.current = '';
    setUnsendTarget(null);
    setHistoryTarget(null);
    // A freshly opened thread starts pinned to its newest message.
    stickToBottom.current = true;
    wasAtBottom.current = 0;
    setPendingBelow(null);
    // Re-baseline: the next thread's newest message is not "new".
    lastAnnounced.current = null;
  }, [contractId]);

  // Marks the WHOLE room read (chat_mark_read is idempotent). Fired on open and
  // again whenever a customer message lands while the room is on screen — an
  // open-only mark leaves mid-conversation arrivals unread in the DB, so the
  // inbox and nav badge count messages the user is literally looking at.
  //
  // A hidden tab defers the mark until the tab is visible again: the customer's
  // app renders is_read as a read receipt, and auto-marking a room nobody is
  // looking at would fake it.
  const pendingMarkRead = useRef(false);
  const markRead = useCallback(() => {
    if (contractId === null) return;
    if (document.visibilityState !== 'visible') { pendingMarkRead.current = true; return; }
    pendingMarkRead.current = false;
    apiClient.rpc('chat_mark_read', { p_contract_id: contractId })
      .then(() => {
        queryClient.invalidateQueries({ queryKey: ['chat-inbox'] });
        queryClient.invalidateQueries({ queryKey: ['nav', 'counters'] });
      })
      .catch(err => console.warn('[chat] mark_read failed', err));
  }, [contractId, queryClient]);

  const markedRef = useRef<number | null>(null);
  useEffect(() => {
    if (!enabled || contractId === null || !canRead) return;
    if (markedRef.current === contractId) return;
    markedRef.current = contractId;
    markRead();
  }, [contractId, enabled, canRead, markRead]);

  useEffect(() => {
    if (!enabled) return;
    const onVis = () => {
      if (document.visibilityState === 'visible' && pendingMarkRead.current) markRead();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [enabled, markRead]);

  // Realtime: subscribe to chat:contract:<id> + slip:contract:<id> while the
  // thread is open. Either event reloads both queries — the timeline merge
  // re-runs and re-renders. Polling stays as fallback.
  //
  // The chat-list channels (fn_chat_list_channels) are held by ChatPage; status / pinned-note
  // events flow through there and invalidate ['chat-inbox'], which the meta
  // query rides on. We still refetch the meta + audit log here so a status
  // flip from another tab updates the open thread's header instantly.
  useEffect(() => {
    if (!enabled || contractId === null) return;

    // Sidecar queries are cheap single rows — plain invalidate is fine.
    const reloadSidecars = () => {
      queryClient.invalidateQueries({ queryKey: ['chat-thread-submissions', contractId] });
      queryClient.invalidateQueries({ queryKey: ['chat-inbox'] });
      queryClient.invalidateQueries({ queryKey: ['chat-thread-meta', contractId] });
      queryClient.invalidateQueries({ queryKey: ['chat-thread-status-log', contractId] });
      queryClient.invalidateQueries({ queryKey: ['nav', 'chat-unread'] });
    };

    // Messages refresh page 0 rather than invalidate — see refreshNewestMessages.
    const onChatEvent = (raw: unknown) => {
      const p = raw as {
        type?: string;
        sender_type?: string;
        reader_side?: string;
        read_at?: string | null;
        last_read_message_id?: number;
        message_id?: number;
        change?: string;
      };

      // An edit / unsend (mig 1983) carries no text — read the row again. Not a
      // new message: nothing to mark read, no slip or status change behind it;
      // the room list's own listener refreshes its preview.
      if (p?.type === 'chat_message_changed') {
        const changedId = typeof p.message_id === 'number' ? p.message_id : null;
        // The reply bar, the edit bar and the new-message bar hold copies of a
        // message: one that was just unsent must not keep showing its text there.
        if (p.change === 'UNSEND' && changedId !== null) {
          setReplyTo(prev => (prev?.id === changedId ? null : prev));
          setPendingBelow(prev => (prev?.id === changedId ? null : prev));
          setEditing((prev) => {
            if (prev?.id !== changedId) return prev;
            // Keep what was typed (it can go as a new message), like ALREADY_UNSENT.
            draftBeforeEdit.current = '';
            return null;
          });
        }
        refreshChangedMessage(changedId);
        queryClient.invalidateQueries({ queryKey: ['chat-inbox'] });
        // A photo joined a customer's photo card (WO 2026-12-16 §4.3): the card went back
        // to unread, and it is being looked at now, like a new customer message.
        if (p.change === 'PHOTO_ADDED') markRead();
        return;
      }

      // Read receipts update the cache in place and fetch nothing — this must
      // stay ABOVE the refresh/reload calls below.
      if (p?.type === 'chat_read' && p.reader_side === 'CUSTOMER') {
        if (typeof p.last_read_message_id === 'number') {
          applyCustomerRead(p.last_read_message_id, p.read_at ?? null);
        }
        return;
      }

      refreshNewestMessages().catch(err => console.warn('[chat] refresh failed', err));
      reloadSidecars();
      // A customer message landing in the open room is being read right now —
      // mark it before the user has to leave and re-enter the thread.
      if (p?.type === 'chat_message' && p.sender_type === 'CUSTOMER') markRead();
    };

    // Catch-up. WS events only reach a room while it is subscribed AND the
    // socket is up; nothing replays the rest. So the room fetches its newest
    // page itself whenever it may have missed some:
    //  - on open, when the room is already cached — the cache is younger than
    //    the 5-min staleTime, so the query would show it as-is, without the
    //    messages that came in while another room was open;
    //  - on every WS reconnect (`hello`) — events sent while it was down are gone;
    //  - when the tab comes back into view.
    // Reproduced on DEV 2026-12-08: in the first two cases a new message showed
    // in the room list but not in the room until reload. A fetch younger than 3 s is
    // skipped (the first `hello` lands right after the load-time fetch).
    const catchUp = () => {
      const state = queryClient.getQueryState(['chat-messages', contractId]);
      if (!state?.data || state.fetchStatus === 'fetching') return;
      if (Date.now() - state.dataUpdatedAt < 3_000) return;
      refreshNewestMessages()
        .then((page) => {
          if (page?.some(m => m.sender_type === 'CUSTOMER' && !m.is_read)) markRead();
        })
        .catch(err => console.warn('[chat] catch-up failed', err));
      reloadSidecars();
    };
    catchUp();
    const onVisible = () => { if (document.visibilityState === 'visible') catchUp(); };
    document.addEventListener('visibilitychange', onVisible);
    const unsubHello = wsClient.onHello(catchUp);

    const unsubChat = wsClient.subscribe(`chat:contract:${contractId}`, onChatEvent);
    const unsubSlip = wsClient.subscribe(`slip:contract:${contractId}`, reloadSidecars);
    return () => {
      unsubChat(); unsubSlip(); unsubHello();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [contractId, enabled, queryClient, refreshNewestMessages, refreshChangedMessage, markRead, applyCustomerRead]);

  // Snapshot the first unread CUSTOMER message ID on initial load — this
  // pins the "unread below" divider so it stays put as the user reads, just
  // like Slack / iMessage. Resets when the user switches contracts.
  const [unreadAnchorId, setUnreadAnchorId] = useState<number | null>(null);
  const anchorSnapshotForContract = useRef<number | null>(null);
  useEffect(() => {
    anchorSnapshotForContract.current = null;
    setUnreadAnchorId(null);
  }, [contractId]);
  useEffect(() => {
    if (anchorSnapshotForContract.current === contractId) return;
    if (!messages.length) return;
    const firstUnread = messages.find(m => m.sender_type === 'CUSTOMER' && !m.is_read);
    setUnreadAnchorId(firstUnread ? firstUnread.id : null);
    anchorSnapshotForContract.current = contractId;
  }, [messages, contractId]);

  // Auto-scroll: jump to bottom whenever the contract changes (so a freshly
  // opened thread lands at the latest item) or when new messages/slips arrive.
  const lastSeenCount = useRef(0);
  const lastSeenContract = useRef<number | null>(null);
  const itemCount = messages.length + submissions.length;

  // Prepending older messages grows the content ABOVE the viewport. The browser
  // holds scrollTop fixed, so the view appears to jump backwards. Capture the
  // height before the page lands and restore the delta after, which pins the
  // row the user was reading. (CSS overflow-anchor does this natively but
  // Safari doesn't implement it, so the manual restore stays.)
  const pendingPrependHeight = useRef<number | null>(null);
  // Set when the user sends: their own message must always land at the bottom,
  // even if they had scrolled up to read history. Incoming messages don't get
  // this — yanking someone away from what they're reading is worse than a
  // missed scroll, and the count comparison already handles the common case
  // where they're sitting at the bottom.
  const forceScrollBottom = useRef(false);
  // How far from the bottom the user was BEFORE this render. Measured on the
  // scroll event, because by the time a layout effect runs the new message has
  // already grown the content and the distance no longer reflects intent.
  const wasAtBottom = useRef(0);
  // While true, any content growth re-pins the view to the bottom. Set when we
  // scroll there; cleared as soon as the user scrolls up.
  const stickToBottom = useRef(true);
  /** Last message id surfaced in the jump-to-bottom bar, so it isn't re-announced. */
  const lastAnnounced = useRef<number | null>(null);
  const loadOlderMessages = () => {
    if (!hasOlderMessages || isFetchingOlderMessages || !scrollRef.current) return;
    // Reading history — the prepend must not be yanked back to the bottom.
    stickToBottom.current = false;
    pendingPrependHeight.current = scrollRef.current.scrollHeight;
    fetchOlderMessages();
  };

  // Announce a message that landed while the user was reading back.
  //
  // Keyed on the newest message ID, NOT on itemCount: the two scroll effects
  // below both write lastSeenCount, and whichever runs first leaves the other
  // seeing "no new items". Tracking the ID sidesteps that bookkeeping entirely
  // and is also correct when a prepend and an arrival land in the same pass.
  const newestMessageId = messages.length ? messages[messages.length - 1].id : null;
  useEffect(() => {
    if (newestMessageId === null) return;
    // First render of a thread establishes the baseline; nothing is "new" yet.
    if (lastAnnounced.current === null) {
      lastAnnounced.current = newestMessageId;
      return;
    }
    if (newestMessageId === lastAnnounced.current) return;
    lastAnnounced.current = newestMessageId;
    // Following the bottom — the message is about to be visible anyway.
    if (stickToBottom.current) return;
    setPendingBelow(messagesRef.current[messagesRef.current.length - 1] ?? null);
  }, [newestMessageId]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || pendingPrependHeight.current === null) return;
    const delta = el.scrollHeight - pendingPrependHeight.current;
    pendingPrependHeight.current = null;
    if (delta > 0) el.scrollTop += delta;
    // Keep the bottom-scroll effect from reading this growth as new messages.
    lastSeenCount.current = itemCount;
  }, [itemCount]);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const contractChanged = lastSeenContract.current !== contractId;
    const newItems = itemCount > lastSeenCount.current;
    const forced = forceScrollBottom.current;
    if (!contractChanged && !newItems && !forced) return;
    // Only clear the force flag once the sent message has actually landed.
    // setQueryData resolves a tick or two after onSuccess, so clearing it on
    // the first render after send would consume it before the new row exists —
    // the scroll then waited for the next poll (~5s late).
    if (forced && newItems) forceScrollBottom.current = false;

    // An incoming message only pulls the view down if the user was already at
    // the bottom. Someone who scrolled up to read history keeps their place —
    // being yanked away mid-sentence is worse than having to scroll down. Our
    // OWN sends bypass this (forced), as does opening a thread.
    //
    // wasAtBottom is captured on the scroll event, i.e. BEFORE this render grew
    // the content. Measuring here instead would include the new message's own
    // height and read as "scrolled up" every time.
    if (newItems && !contractChanged && !forced
        && wasAtBottom.current > el.clientHeight * FOLLOW_BOTTOM_FRACTION) {
      // The bar itself is driven by the newest-message-ID effect above.
      lastSeenCount.current = itemCount;
      return;
    }

    // On contract change, prefer the unread divider as the landing position
    // (Slack / Line behavior) so the user sees context above + new below.
    // Falls through to bottom-scroll when no divider is present or new items
    // arrived without a contract switch.
    let scrolled = false;
    if (contractChanged && !forced) {
      const divider = el.querySelector<HTMLElement>('[data-chat-unread-divider]');
      if (divider) {
        divider.scrollIntoView({ block: 'center' });
        scrolled = true;
        // Landed mid-thread on purpose — don't let the pin drag it down.
        stickToBottom.current = false;
      }
    }
    if (!scrolled) {
      const pin = () => {
        el.scrollTop = el.scrollHeight;
        // Keep the follow-check honest: a programmatic scroll may not fire a
        // scroll event before the next message arrives, and a stale distance
        // would read as "user scrolled up" and stop following.
        wasAtBottom.current = 0;
      };
      pin();

      // The content keeps growing AFTER this effect runs: the optimistic
      // bubble is replaced by the server row, images resolve their intrinsic
      // size, text rewraps. Measured on a real send — the effect pinned
      // correctly at t=198ms, then the list grew 33px at t=243ms and the view
      // was left short. Watch for those late changes and re-pin.
      stickToBottom.current = true;
    }
    lastSeenCount.current = itemCount;
    lastSeenContract.current = contractId;
  }, [contractId, itemCount, unreadAnchorId, sendTick]);

  // Hold the view at the bottom while `stickToBottom` is set, re-pinning on
  // every size change until the user scrolls away.
  //
  // Chasing the settle with a timer did not work: content grows in several
  // late bursts (optimistic bubble -> server row -> image/text reflow) and a
  // fixed window sometimes closed first, leaving the newest message 40-80px
  // below the fold on roughly half of sends. A standing observer has no such
  // race — it simply re-pins whenever the content moves.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const target = el.firstElementChild ?? el;
    const observer = new ResizeObserver(() => {
      if (!stickToBottom.current) return;
      el.scrollTop = el.scrollHeight;
      wasAtBottom.current = 0;
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, [contractId, itemCount]);

  // Auto-resize the textarea between 1 and MAX_TEXTAREA_LINES.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const max = MAX_TEXTAREA_LINES * TEXTAREA_LINE_HEIGHT_PX;
    const desired = Math.min(el.scrollHeight, max);
    el.style.height = `${desired}px`;
    el.style.overflowY = el.scrollHeight > max ? 'auto' : 'hidden';
  }, [composer]);

  /**
   * CHAT.ACCESS_DENIED turns the room into the out-of-scope notice — except
   * READ_ONLY_ROLE: a viewer may still read the room (WO _1983 §3.6), so that
   * one is only a message. Returns true when the room was closed.
   */
  const closeRoomIfDenied = (err: unknown): boolean => {
    if (!(err instanceof ApiError) || err.code !== 'CHAT.ACCESS_DENIED') return false;
    const reason = err.messageParams?.reason;
    if (reason === 'READ_ONLY_ROLE') return false;
    setSendDenied(typeof reason === 'string' ? reason : 'UNKNOWN');
    return true;
  };

  /** CHAT.WINDOW_PASSED has one sentence per action (EDIT / UNSEND) and names the
   *  backend's own minutes — never a number written into the screen. */
  const chatErrorText = (err: unknown): string => {
    if (err instanceof ApiError && err.code === 'CHAT.WINDOW_PASSED') {
      const action = err.messageParams?.action;
      const text = typeof action === 'string'
        ? translateErrorCode(`CHAT.WINDOW_PASSED_${action}`, err.messageParams ?? {}, t)
        : '';
      if (text) return text;
    }
    return translateApiError(err, t);
  };

  /** Something of ours went into the room: show its end and pull the new row in. */
  const afterSend = () => {
    setSendError('');
    // Our own message always lands at the bottom, wherever the user was.
    // The bump re-runs the scroll effect, whose deps would otherwise not
    // change until the new row arrives from setQueryData.
    forceScrollBottom.current = true;
    stickToBottom.current = true;
    // Sending jumps us to the bottom, so nothing is left unseen below.
    setPendingBelow(null);
    setSendTick(n => n + 1);
    // Pull our own message in too — the WS echo may not come back to the
    // sender, and invalidating would refetch every loaded page.
    refreshNewestMessages().catch(err => console.warn('[chat] refresh failed', err));
    queryClient.invalidateQueries({ queryKey: ['chat-inbox'] });
  };

  const sendMutation = useMutation({
    mutationFn: async (payload: { text: string; mediaId: number | null; replyToId: number | null }) => {
      return apiClient.rpc('staff_chat_send', {
        p_contract_id: contractId,
        p_message_text: payload.text || null,
        p_media_id: payload.mediaId,
        // Optional (mig 1983): left out entirely for a plain message.
        ...(payload.replyToId !== null ? { p_reply_to_id: payload.replyToId } : {}),
      });
    },
    onSuccess: () => {
      setComposer('');
      setReplyTo(null);
      setPendingImage(prev => {
        if (prev) URL.revokeObjectURL(prev.preview);
        return null;
      });
      afterSend();
    },
    onError: (err, vars) => {
      if (closeRoomIfDenied(err)) return;
      // The quoted message was unsent meanwhile: drop the quote bar, keep the
      // text so it can be sent again without it, and redraw the source bubble
      // (it may sit in an older page).
      if (err instanceof ApiError && err.code === 'CHAT.REPLY_TARGET_INVALID') {
        setReplyTo(null);
        refreshChangedMessage(vars.replyToId);
      }
      setSendError(chatErrorText(err));
    },
    // The textarea is disabled while the send is in flight, which drops focus to
    // <body>. Re-focus once it is interactive again so the caret never leaves
    // the composer — typing the next message must not need a click.
    onSettled: () => {
      requestAnimationFrame(() => textareaRef.current?.focus());
    },
  });

  // A shortcut button for the customer to press (WO 2026-12-16 §3). It is a message of its own:
  // whatever is being typed, quoted or edited in the composer stays there.
  const shortcutMutation = useMutation({
    mutationFn: (payload: { kind: string; note: string }) =>
      apiClient.rpc<{ message_id: number }>('staff_chat_send_shortcut', {
        p_contract_id: contractId,
        p_kind: payload.kind,
        p_note: payload.note || null,
      }),
    onSuccess: afterSend,
    onError: (err) => {
      if (closeRoomIfDenied(err)) return;
      const code = err instanceof ApiError ? err.code : undefined;
      // The customer's app or the offer changed since the room was opened: say why, and
      // read the access again so the button greys out.
      if (code === 'CHAT.SHORTCUT_APP_NOT_SUPPORTED' || code === 'CHAT.SHORTCUT_NOT_AVAILABLE') {
        queryClient.invalidateQueries({ queryKey: ['chat-room-access', contractId] });
      }
      if (err instanceof ApiError && code === 'CHAT.SHORTCUT_APP_NOT_SUPPORTED') {
        const params = err.messageParams as {
          reason?: string; customer_app?: ChatCustomerApp | null; min_app_version?: string;
        } | undefined;
        setSendError(shortcutReasonText(t, params?.reason, params?.customer_app, params?.min_app_version));
        return;
      }
      setSendError(chatErrorText(err));
    },
  });

  /** Leave edit mode; `restoreDraft` gives back what the composer held before. */
  const exitEdit = (restoreDraft: boolean) => {
    setEditing(null);
    if (restoreDraft) setComposer(draftBeforeEdit.current);
    draftBeforeEdit.current = '';
  };

  const focusComposerEnd = () => {
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      const end = el.value.length;
      el.setSelectionRange(end, end);
    });
  };

  const startEdit = (m: ChatMessage) => {
    // No image while editing (an image can't be edited, and a staged one would
    // be sent with nothing to go on) — drop it, like switching rooms does.
    if (pendingImage) clearPendingImage();
    setReplyTo(null);
    if (!editing) draftBeforeEdit.current = composer;
    setEditing(m);
    setComposer(m.message_text ?? '');
    setSendError('');
    focusComposerEnd();
  };

  const startReply = (m: ChatMessage) => {
    if (editing) exitEdit(true);
    setReplyTo(m);
    setSendError('');
    focusComposerEnd();
  };

  const cancelComposerMode = () => {
    if (editing) exitEdit(true);
    setReplyTo(null);
    focusComposerEnd();
  };

  const editMutation = useMutation({
    mutationFn: (payload: { messageId: number; text: string }) =>
      apiClient.rpc<{ message_id: number; changed: boolean }>('staff_chat_edit', {
        p_message_id: payload.messageId,
        p_text: payload.text,
      }),
    // changed: false (same text) leaves quietly — no label, nothing to reload.
    onSuccess: (data, vars) => {
      exitEdit(true);
      setSendError('');
      if (data?.changed !== false) {
        refreshChangedMessage(vars.messageId);
        queryClient.invalidateQueries({ queryKey: ['chat-inbox'] });
      }
    },
    onError: (err, vars) => {
      if (closeRoomIfDenied(err)) return;
      const code = err instanceof ApiError ? err.code : undefined;
      // The edit can no longer go through: leave edit mode but KEEP the typed
      // text in the composer, so it can be sent as a new message (WO §3.2).
      // Any other failure (network, empty, …) stays in edit mode, so the next
      // Enter retries the edit rather than sending the text as a new message.
      if (code && EDIT_DEAD_CODES.has(code)) {
        setEditing(null);
        draftBeforeEdit.current = '';
        refreshChangedMessage(vars.messageId);
      }
      setSendError(chatErrorText(err));
    },
    onSettled: () => {
      requestAnimationFrame(() => textareaRef.current?.focus());
    },
  });

  const unsendMutation = useMutation({
    mutationFn: (messageId: number) =>
      apiClient.rpc('staff_chat_unsend', { p_message_id: messageId }),
    onSuccess: (_data, messageId) => {
      setUnsendTarget(null);
      setSendError('');
      if (editing?.id === messageId) exitEdit(true);
      if (replyTo?.id === messageId) setReplyTo(null);
      refreshChangedMessage(messageId);
      queryClient.invalidateQueries({ queryKey: ['chat-inbox'] });
    },
    onError: (err, messageId) => {
      setUnsendTarget(null);
      if (closeRoomIfDenied(err)) return;
      // Already unsent by someone else, gone, or past the window: show the
      // reason and read the row again so the screen matches.
      refreshChangedMessage(messageId);
      setSendError(chatErrorText(err));
    },
  });

  const composerBusy = sendMutation.isPending || editMutation.isPending;

  const handleSend = () => {
    const text = composer.trim();
    if (composerBusy) return;
    if (editing) {
      // Empty = nothing to send (the backend also refuses: CHAT.EMPTY_MESSAGE).
      if (!text) return;
      editMutation.mutate({ messageId: editing.id, text });
      return;
    }
    const replyToId = replyTo?.id ?? null;
    // With an image staged, the text rides along as its caption; the backend
    // stores both on one row. Wait for the upload so media_id is real.
    if (pendingImage) {
      if (pendingImage.mediaId === null) return;
      sendMutation.mutate({ text, mediaId: pendingImage.mediaId, replyToId });
      return;
    }
    if (!text) return;
    sendMutation.mutate({ text, mediaId: null, replyToId });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Esc leaves edit / reply mode.
    if (e.key === 'Escape' && (editing || replyTo)) {
      e.preventDefault();
      cancelComposerMode();
      return;
    }
    // Backspace on an empty composer removes the staged image. Requiring the
    // whole field to be empty (not just "caret at 0") keeps Home+Backspace
    // while writing a caption from silently throwing the image away.
    if (
      e.key === 'Backspace'
      && pendingImage
      && e.currentTarget.value === ''
    ) {
      e.preventDefault();
      clearPendingImage();
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  // Insert an emoji at the textarea caret (or append when unfocused), keep the
  // picker open for multi-emoji bursts, and bump it to the front of recents.
  const handleEmojiPick = (char: string) => {
    pushRecentEmoji(char);
    const el = textareaRef.current;
    setComposer(prev => {
      if (!el) return prev + char;
      const start = el.selectionStart ?? prev.length;
      const end = el.selectionEnd ?? prev.length;
      const next = prev.slice(0, start) + char + prev.slice(end);
      // Restore caret after the inserted glyph once React re-renders.
      requestAnimationFrame(() => {
        const pos = start + char.length;
        el.focus();
        el.setSelectionRange(pos, pos);
      });
      return next;
    });
  };

  const uploadImage = async (file: File) => {
    if (!enabled || contractId === null) return;
    if (!file.type.startsWith('image/')) {
      setSendError(t('chat.imageInvalid'));
      return;
    }
    if (!user?.holding_id) {
      setSendError(t('chat.sendFailed'));
      return;
    }
    setSendError('');
    // Stage the chip immediately with a local preview, then upload behind it —
    // the caption can be typed while the bytes are still going up.
    const token = ++uploadToken.current;
    setPendingImage(prev => {
      if (prev) URL.revokeObjectURL(prev.preview);
      return { preview: URL.createObjectURL(file), mediaId: null, token };
    });
    setUploading(true);
    try {
      // idx makes the R2 key unique per image (the leaf is chat-{idx}-{size}.{ext}).
      // Must be unique per upload, NOT a count of existing images — sending two
      // images before the message list refetches gives the same count and the
      // deterministic key collides (both overwrite one object). Timestamp is
      // unique per send and shared between this message's sm + lg variants.
      const idx = Date.now();
      // Resize to both variants in one pass: lg = full-screen source, sm =
      // bubble thumbnail. webp output, JPEG fallback on Safari < 17.4 (mime
      // reported honestly by resizeToVariants).
      const variants = await resizeToVariants(file, {
        sm: { maxWidth: 320, maxHeight: 320, quality: 0.82, format: 'webp', mode: 'contain' },
        lg: { maxWidth: 1280, maxHeight: 1280, quality: 0.82, format: 'webp', mode: 'contain' },
      });
      const smFile = variants.sm.file;
      const lgFile = variants.lg.file;
      const [smResult, lgResult] = await Promise.all([
        beMediaUpload({ type: 'chat_image', file: smFile, size: 'sm', params: { contract_id: contractId, idx } }),
        beMediaUpload({ type: 'chat_image', file: lgFile, size: 'lg', params: { contract_id: contractId, idx } }),
      ]);
      const attached = await apiClient.rpc<{ media_id: number }>('fn_media_attach', {
        p_holding_id: user.holding_id,
        p_storage_path: toStoragePath(lgResult.key),
        p_variants_json: { sm: toStoragePath(smResult.key), lg: toStoragePath(lgResult.key) },
        p_media_type: 'IMAGE',
        p_access_level: 'CONFIDENTIAL',
        p_mime_type: mimeFromKey(lgResult.key),
        p_file_size_bytes: lgFile.size,
        // Clipboard images arrive with no name at all — fall back so the
        // record never carries an empty filename.
        p_original_filename: file.name || lgFile.name,
        p_entity_type: 'CHAT_MESSAGE',
        p_entity_id: contractId,
        p_usage_type: 'CHAT_IMAGE',
        p_sort_order: 0,
        p_caption: null,
      });
      // Drop the result if the chip was removed or replaced mid-flight —
      // otherwise a slow first upload would arm a chip the user has since
      // swapped for a different image.
      setPendingImage(prev =>
        prev && prev.token === token ? { ...prev, mediaId: attached.media_id } : prev);
    } catch (err) {
      if (uploadToken.current === token) {
        setSendError(translateApiError(err, t));
        setPendingImage(prev => {
          if (prev?.token !== token) return prev;
          URL.revokeObjectURL(prev.preview);
          return null;
        });
      }
    } finally {
      if (uploadToken.current === token) setUploading(false);
      requestAnimationFrame(() => textareaRef.current?.focus());
    }
  };

  // Switching threads (or closing the panel) drops the staged image — it
  // belongs to the contract it was pasted into, and its object URL would
  // otherwise leak.
  useEffect(() => {
    return () => {
      uploadToken.current++;
      setPendingImage(prev => {
        if (prev) URL.revokeObjectURL(prev.preview);
        return null;
      });
      setUploading(false);
    };
  }, [contractId]);

  /** Discard the staged image; an in-flight upload for it is abandoned. */
  const clearPendingImage = () => {
    uploadToken.current++;
    setUploading(false);
    setPendingImage(prev => {
      if (prev) URL.revokeObjectURL(prev.preview);
      return null;
    });
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) void uploadImage(file);
  };

  /**
   * Paste an image to stage it in the composer: screenshots land on the
   * clipboard as an image item with no name. Text pastes carry no file item,
   * so they fall through to the default textarea behaviour untouched.
   */
  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    // No image while editing — a text paste still goes through as normal.
    if (composerBusy || editing) return;
    const item = Array.from(e.clipboardData.items).find(
      i => i.kind === 'file' && i.type.startsWith('image/'),
    );
    if (!item) return;
    const file = item.getAsFile();
    if (!file) return;
    // Only now claim the event — an image is going up, so the browser must not
    // also drop its filename into the composer.
    e.preventDefault();
    void uploadImage(file);
  };

  /** Catch up to the newest message and resume following it. */
  const jumpToNewest = () => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    stickToBottom.current = true;
    wasAtBottom.current = 0;
    setPendingBelow(null);
    setAwayFromBottom(false);
  };

  /** Pressing a quote: bring its source message into view when it is loaded
   *  (nothing is fetched back for one that isn't — WO _1983 §4) and flash it. */
  const jumpToMessage = (messageId: number) => {
    const row = scrollRef.current?.querySelector<HTMLElement>(`[data-chat-message-id="${messageId}"]`);
    if (!row) return;
    // Reading back on purpose — the bottom pin must not drag the view away.
    stickToBottom.current = false;
    row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    // Flash the bubble itself, not the row (the row also holds the time and the
    // ⋯ slot). The offset keeps the ring visible around a primary staff bubble.
    const target = row.querySelector<HTMLElement>('[data-chat-bubble]') ?? row;
    const flash = ['ring-2', 'ring-primary', 'ring-offset-2', 'ring-offset-bg'];
    target.classList.add(...flash);
    window.setTimeout(() => target.classList.remove(...flash), 1600);
  };

  const messageActions: MessageActions = {
    // Reply rides on the same flag as the composer (fn_chat_room_access.can_send):
    // a view-only account has neither.
    canReply: canSend,
    onReply: startReply,
    onEdit: startEdit,
    onUnsend: setUnsendTarget,
    onHistory: setHistoryTarget,
    onJumpTo: jumpToMessage,
  };

  const timeline = useMemo(
    () => buildChatTimeline(messages, submissions, unreadAnchorId),
    [messages, submissions, unreadAnchorId],
  );
  // Every customer message carries its device shield; the words come only when the phone differs
  // from that same customer's previous message (else every bubble repeats them). Compared per
  // sender_id, result and asset together, so a switch to another of our phones shows too. A result
  // that draws nothing still counts as "previous": verified → not proven → verified says it again.
  const deviceChangeIds = useMemo(() => {
    const ids = new Set<string>();
    const last = new Map<number | null, string>();
    for (const item of timeline) {
      if (item.kind !== 'message' || item.data.sender_type === 'STAFF') continue;
      const m = item.data;
      const key = `${m.app_device_result ?? ''}|${m.app_device_asset ?? ''}`;
      if (hasAppDeviceMark(m.app_device_result) && last.get(m.sender_id) !== key) ids.add(item.id);
      last.set(m.sender_id, key);
    }
    return ids;
  }, [timeline]);

  if (contractId === null) {
    return (
      <div className="h-full flex items-center justify-center text-subtler p-8">
        {t('chat.selectToView')}
      </div>
    );
  }

  if (outOfScope) {
    return (
      <div className="h-full p-4" data-testid="chat-out-of-scope">
        <div className="alert alert-warning">
          <Lock size={16} />
          <div>
            <div>{t('chat.outOfScope')}</div>
            {outOfScopeReason && (
              <div className="alert-description text-xs">
                {t(`chat.outOfScopeReason.${outOfScopeReason}`, { defaultValue: '' })}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  const title = inboxRow?.customer_name ?? t('chat.title');

  // Multi-branch users (company / holding, no branch_id) see chats from every
  // สาขา — surface which branch this thread belongs to. For branch users the
  // label is redundant on their own branch, but a pooled collector (mig 1185)
  // also opens threads from the pool's other branches — label those.
  const showBranch = !user?.branch_id || (inboxRow != null && inboxRow.branch_id !== user.branch_id);

  // Header (Ton 12-01):
  //   1 · flag, name, status badges, collector ........ MDM · appointment · ⋯
  //   2 · contract code · messages | who set the status · when · branch
  //   3 · what is owed · the promise — its own line, it is long
  // The buttons sit on line 1 only: a right-hand column spanning every line
  // squeezed the lines under it. The status setter gets an icon and a divider so
  // it doesn't run together with the grey message count.
  // Same v_branch_chat_list row the panel already reads (owner 11-15, mig 1853).
  const headerFlag = inboxRow && !inboxRow.is_stub ? <ChatSituationFlag row={inboxRow} t={t} /> : null;
  const hasSetter = !!inboxRow?.chat_status && !!inboxRow?.chat_status_set_at;
  // Line 2 (Ton 12-16): the contract (code · zone · branch) | the room (messages
  // · who set the status). The branch sits with the code it belongs to, and one
  // divider splits the two groups. Every icon beside words is an IconText.
  const codeLine = inboxRow ? (
    // items-baseline + a flex Link: the mono code, the branch and the counts share one
    // text baseline. As a block, the Link put the mono code 1.8px low (Ton 2026-12-16).
    <div className="text-xs flex items-baseline flex-wrap gap-x-2 gap-y-1 min-w-0" data-header-line="code">
      <Link
        to={`/admin/contracts/search/${contractId}`}
        onClick={handleContractLinkClick}
        className="entity-code text-primary-fg hover:underline flex"
      >
        <IconText endIcon={<ExternalLink />}>{inboxRow.contract_code_display}</IconText>
      </Link>
      <DunningZoneMark row={inboxRow} size={16} />
      {showBranch && inboxRow.branch_name && (
        // Cyan text, not a badge: same look as the list row's branch (Ton 2026-12-16).
        <span className="text-info-fg truncate min-w-0">{inboxRow.branch_name}</span>
      )}
      <HeaderDivider />
      <IconText startIcon={<MessagesSquare />} className="text-subtle tabular-nums">
        {t('chat.messageCount', { count: inboxRow.total_messages })}
      </IconText>
      {hasSetter && <HeaderDivider />}
      <ChatStatusSetterLine row={inboxRow} lang={i18n.language} />
    </div>
  ) : null;
  const moneyLine = inboxRow && (inboxRow.is_overdue === true || promiseText(inboxRow, t)) ? (
    <div className="text-xs flex items-center flex-wrap gap-x-2 gap-y-1 min-w-0" data-testid="chat-header-situation" data-header-line="money">
      <ChatOverdueLine row={inboxRow} t={t} />
      {/* Same divider as line 2's: what is owed | the promise. */}
      {inboxRow.is_overdue === true && promiseText(inboxRow, t) && <HeaderDivider />}
      <ChatPromiseLine row={inboxRow} t={t} withNote />
    </div>
  ) : null;

  return (
    <div className="flex-1 min-h-0 flex flex-col h-full relative">
      {!hideDesktopHeader && (
        // A grid (Ton 12-16): the flag is a column of its own, so every line starts
        // where the name starts — before, lines 2-4 started under the flag. Line 1:
        // flag · name · buttons · ⋯. Below 40rem (an iPad held upright: 514px) the
        // buttons took 305px of line 1, so the name was cut and the flag wrapped onto
        // a line of its own (Ton 2026-12-14): there they become the last line, and
        // the ⋯ stays at line 1's end instead of wrapping onto a line by itself.
        <div
          className="@container flex-none hidden md:grid grid-cols-[auto_minmax(0,1fr)_auto_auto] gap-y-1 px-4 py-3 border-b border-line"
          data-testid="chat-header"
        >
          {headerFlag && <div className="row-start-1 col-start-1 self-center flex mr-1.5">{headerFlag}</div>}
          <div
            className="row-start-1 col-start-2 @max-[40rem]:col-span-2 self-center flex items-center gap-2 min-w-0 flex-wrap"
            data-header-line="name"
          >
            <HomePin contractId={contractId} known={inboxRow?.home_known} canView={inboxRow?.can_view_location} className="text-sm font-medium">{title}</HomePin>
            {inboxRow && <ChatStatusBadge row={inboxRow} />}
            {inboxRow && <ContractStateBadge row={inboxRow} />}
            {inboxRow && <ChatCollectorName row={inboxRow} className="text-xs" />}
          </div>
          <div className="row-start-1 col-start-3 self-center flex items-center gap-2 ml-3 @max-[40rem]:row-start-auto @max-[40rem]:col-start-2 @max-[40rem]:col-span-3 @max-[40rem]:order-last @max-[40rem]:flex-wrap @max-[40rem]:ml-0 @max-[40rem]:mt-1">
            {/* The customer's phone, at a glance: its MDM status as the button's
                label; pressing it opens the full story (nnf-mdm 523). One request,
                for this open chat only — never for the chat list. */}
            {mdmEnabled && inboxRow && <ChatMdmStatusButton contractId={contractId} />}
            {/* Book / move / cancel the payment appointment from the chat; the
                history (UI 173) moved inside its window. Nothing is fetched until
                pressed — the label comes from this row. A room with no chat row
                yet still gets it, labelled "นัดชำระ" until pressed. */}
            <ChatAppointmentButton contractId={contractId} row={inboxRow} />
            {/* Contact history + log a contact (WO 1967) — read when pressed. */}
            <ChatContactLogButton contractId={contractId} row={inboxRow} />
            {contractId !== null && <CallCustomerButton contractId={contractId} />}
          </div>
          {inboxRow && (
            <div className="row-start-1 col-start-4 self-center flex ml-2">
              <ChatThreadActionsMenu contractId={contractId} inboxRow={inboxRow} />
            </div>
          )}
          {codeLine && <div className="col-start-2 col-span-3 min-w-0">{codeLine}</div>}
          {moneyLine && <div className="col-start-2 col-span-3 min-w-0">{moneyLine}</div>}
          {inboxRow && <div className="col-start-2 col-span-3 min-w-0 empty:hidden"><ChatCustomerRoster row={inboxRow} /></div>}
        </div>
      )}

      {/* Mobile-only collapsible details — overlays the top of the message
          list so toggling doesn't push content down. Chevron in MobileHeader
          drives the open state via prop. */}
      {inboxRow && mobileDetailsOpen && (
        <div className="md:hidden absolute top-0 left-0 right-0 z-10 bg-bg border-b border-line shadow-sm animate-fade-in">
          <div className="px-4 py-3 flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1 flex flex-col gap-1">
              <div className="flex items-center gap-2 min-w-0 flex-wrap">
                {headerFlag}
                <HomePin contractId={contractId} known={inboxRow.home_known} canView={inboxRow.can_view_location} className="text-sm font-medium">
                  {inboxRow.customer_name ?? t('chat.title')}
                </HomePin>
                <ChatStatusBadge row={inboxRow} />
                <ContractStateBadge row={inboxRow} />
                <ChatCollectorName row={inboxRow} className="text-xs" />
              </div>
              {codeLine}
              {moneyLine}
              {/* Same query key as the desktop header's button: still one request. */}
              <div className="flex items-center gap-2 flex-wrap">
                {mdmEnabled && <ChatMdmStatusButton contractId={contractId} />}
                <ChatAppointmentButton contractId={contractId} row={inboxRow} />
                <ChatContactLogButton contractId={contractId} row={inboxRow} />
                {contractId !== null && <CallCustomerButton contractId={contractId} />}
              </div>
              <ChatCustomerRoster row={inboxRow} />
            </div>
            <ChatThreadActionsMenu contractId={contractId} inboxRow={inboxRow} />
          </div>
        </div>
      )}

      {/* Pinned-note row — only renders when a note exists. Has its own
          ... menu for edit / clear. */}
      {inboxRow && (
        <ChatPinnedNoteRow contractId={contractId} inboxRow={inboxRow} lang={i18n.language} />
      )}

      {/* Payment-blocked warning — driven by contract_can_receive_payment,
          never derived from state code (BE §3). Staff must not tell the
          customer to transfer money on a contract that can't receive it. */}
      {inboxRow?.contract_can_receive_payment === false && (
        <div className="flex-none px-3 py-2 border-b border-line">
          <div className="alert alert-danger">
            <AlertTriangle size={16} />
            <span>{t('chat.cannotReceivePayment')}</span>
          </div>
        </div>
      )}

      {/* Scrollable timeline (chat + slips merged). The relative wrapper anchors
          the jump-to-bottom bar over the timeline's lower edge without letting
          it scroll away with the content. */}
      <div className="flex-1 min-h-0 relative flex flex-col">
      <div
        ref={scrollRef}
        onScroll={e => {
          const el = e.currentTarget;
          const fromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
          wasAtBottom.current = fromBottom;
          // Scrolling away releases the pin; scrolling back re-arms it.
          const nearBottom = fromBottom <= el.clientHeight * FOLLOW_BOTTOM_FRACTION;
          stickToBottom.current = nearBottom;
          // Back in the live zone — the bar has nothing left to announce.
          if (nearBottom && pendingBelow) setPendingBelow(null);
          // The button appears on any real scroll-away, well before the
          // half-screen point where following stops — otherwise there is a dead
          // zone where the view is off the bottom with no way back.
          setAwayFromBottom(fromBottom > SHOW_JUMP_BUTTON_PX);
          if (el.scrollTop <= LOAD_OLDER_THRESHOLD_PX) loadOlderMessages();
        }}
        // Gutter on both edges: the scrollbar would otherwise eat the right side only and
        // push the centred column a few px left of the centred composer below it.
        className="flex-1 min-h-0 overflow-auto better-scroll px-3 py-3 md:px-8 [scrollbar-gutter:stable_both-edges]"
      >
        {isLoading ? (
          <div className="text-center text-subtle p-8">{t('common.loading')}</div>
        ) : timeline.length === 0 ? (
          <div className="text-center text-subtle p-8">{t('chat.emptyThread')}</div>
        ) : (
          /* One centred column, at most 720px: on a wide panel the customer's bubbles
             (left) and staff's (right) stay a reading distance apart instead of sitting
             at the panel's far edges (Telegram Desktop's wide layout, Element's 720px). */
          <div className="flex flex-col gap-3 w-full max-w-[720px] mx-auto">
            {isFetchingOlderMessages && (
              <div className="text-center text-xs text-subtle py-2">{t('chat.loadingOlder')}</div>
            )}
            {timeline.map((item, i) => {
              const showDevice = deviceChangeIds.has(item.id);
              // Suppress the sender label when this message continues a run
              // from the same sender within 5 minutes — LINE/iMessage style.
              // Same sender = same type AND same person: another staffer (or the
              // co-lessee after the lessee) starts a group with their own name.
              let showSender = true;
              if (item.kind === 'message') {
                const prev = timeline[i - 1];
                if (
                  prev?.kind === 'message'
                  // A photo card names its own sender inside: the next bubble starts over.
                  && !isPhotoCard(prev.data)
                  && prev.data.sender_type === item.data.sender_type
                  && prev.data.sender_id === item.data.sender_id
                  && (item.timestamp.getTime() - prev.timestamp.getTime()) < 5 * 60_000
                ) {
                  showSender = false;
                }
              }
              // WO 2053: the device words never stand without the sender's name and role.
              if (showDevice) showSender = true;
              return (
                <TimelineRow
                  key={item.id}
                  item={item}
                  showSender={showSender}
                  showDevice={showDevice}
                  currentUserId={user?.user_id ?? null}
                  lang={i18n.language}
                  onOpenImage={onOpenImage}
                  onOpenSlip={setSelectedSlip}
                  messageActions={messageActions}
                />
              );
            })}
          </div>
        )}
      </div>

      {/* Scroll-to-bottom button — any time the view is off the bottom, with or
          without a new message. Sits above the preview bar when both show, so
          the two never overlap. */}
      {awayFromBottom && !pendingBelow && (
        <button
          type="button"
          onClick={jumpToNewest}
          aria-label={t('chat.scrollToBottom')}
          title={t('chat.scrollToBottom')}
          className="absolute right-3 bottom-1.5 md:right-8 z-10 flex items-center justify-center w-9 h-9 rounded-full border border-line bg-surface-elevated/95 backdrop-blur shadow-lg cursor-pointer hover:bg-surface-hover transition-colors animate-pop-in"
        >
          <ChevronDown size={18} className="text-subtle" />
        </button>
      )}

      {/* Jump-to-bottom bar — appears only when a message arrived while the
          user was reading back. One line, truncated, click to catch up. */}
      {pendingBelow && (
        <button
          type="button"
          onClick={jumpToNewest}
          className="absolute left-3 right-3 bottom-1.5 md:left-8 md:right-8 mx-auto max-w-[720px] z-10 flex items-center gap-2 min-w-0 px-3 py-2 rounded-full border border-line bg-surface-elevated/95 backdrop-blur shadow-lg text-left cursor-pointer hover:bg-surface-hover transition-colors animate-pop-in"
        >
          {/* Who it's from, capped so a long name can't crowd out the preview.
              min-w-0 + max-w (not shrink-0) so `truncate` has a bounded box. */}
          <span className="min-w-0 max-w-[8rem] truncate text-xs font-medium text-primary-fg">
            {pendingBelow.sender_name?.trim()
              || (pendingBelow.sender_type === 'CUSTOMER' ? t('chat.customer') : t('chat.staff'))}
          </span>
          <span className="min-w-0 flex-1 truncate text-xs text-subtle">
            {pendingBelow.is_unsent
              ? t('chat.msg.unsent')
              : pendingBelow.message_type === 'IMAGE'
                ? (pendingBelow.message_text?.trim() || t('chat.imageMessage'))
                : (pendingBelow.message_text ?? '')}
          </span>
          <ChevronDown size={14} className="shrink-0 text-subtle" />
        </button>
      )}
      </div>

      {/* Composer pinned at panel bottom — centred under the message column and a
          little wider than it (784px vs 720px), so it still reads as the base of the
          thread rather than one more bubble. Disabled until fn_chat_room_access
          says sending is allowed; gone when it says it is not (a room that may be
          read but not written — today can_read and can_send are always equal,
          and can_read false shows the out-of-scope notice instead). */}
      {access?.can_send !== false && (
      <div className="flex-none bg-bg px-1 pb-1 md:px-3 md:pb-3 w-full max-w-[784px] mx-auto">
        {sendError && (
          <div className="alert alert-danger mb-2 animate-pop-in">
            <XCircle size={16} />
            <div><div className="alert-description text-xs">{sendError}</div></div>
          </div>
        )}
        <div className="rounded-lg md:rounded-2xl border border-line bg-bg shadow-sm flex flex-col">
          {/* Edit / reply mode bar — what is being edited or quoted, and a way out. */}
          {(editing || replyTo) && (
            <div className="flex items-center gap-2 px-3 pt-2.5 animate-pop-in" data-testid="chat-composer-mode">
              <div className="shrink-0 text-primary-fg">
                {editing ? <Pencil size={14} /> : <Reply size={14} />}
              </div>
              <div className="min-w-0 flex-1">
                {editing ? (
                  <div className="border-l-[3px] border-primary rounded-lg bg-surface px-2 py-1 min-w-0">
                    <div className="text-[11px] font-medium text-primary-fg truncate">{t('chat.msg.editing')}</div>
                    <div className="text-xs text-subtle truncate">{editing.message_text ?? ''}</div>
                  </div>
                ) : replyTo && (
                  <ReplyQuote
                    quote={quoteOf(replyTo)}
                    currentUserId={user?.user_id ?? null}
                    title={(name) => t('chat.msg.replyingTo', { name })}
                    onBg
                  />
                )}
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="btn-icon-sm shrink-0"
                startIcon={<X size={14} />}
                onMouseDown={e => e.preventDefault()}
                onClick={cancelComposerMode}
                aria-label={t('chat.msg.cancelMode')}
                title={t('chat.msg.cancelMode')}
              />
            </div>
          )}
          {pendingImage && (
            <div className="flex items-start gap-2 px-3 pt-3 animate-pop-in">
              <div className="relative">
                <img
                  src={pendingImage.preview}
                  alt={t('chat.imageMessage')}
                  className="h-16 w-16 rounded-lg border border-line object-cover"
                />
                {pendingImage.mediaId === null && (
                  <div className="absolute inset-0 flex items-center justify-center rounded-lg bg-black/50">
                    <Loader2 size={18} className="animate-spin text-white" />
                  </div>
                )}
                <button
                  type="button"
                  onClick={clearPendingImage}
                  aria-label={t('chat.removeImage')}
                  title={t('chat.removeImage')}
                  className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full border border-line bg-surface-elevated text-subtle shadow-sm cursor-pointer hover:text-primary-fg"
                >
                  <X size={12} />
                </button>
              </div>
            </div>
          )}
          <textarea
            ref={textareaRef}
            rows={1}
            value={composer}
            onChange={e => setComposer(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder={
              editing ? t('chat.msg.editPlaceholder')
                : pendingImage ? t('chat.captionPlaceholder') : t('chat.composerPlaceholder')
            }
            disabled={composerBusy || !canSend}
            className="w-full resize-none bg-transparent border-0 outline-0 px-3 pt-3 pb-1 text-xs md:text-sm leading-5 placeholder:text-subtle"
            style={{ minHeight: TEXTAREA_LINE_HEIGHT_PX }}
          />
          <div className="flex items-center justify-between px-2 pb-2 pt-1">
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="sm"
                className="btn-icon-sm"
                startIcon={<ImageIcon size={18} />}
                onMouseDown={e => e.preventDefault()}
                onClick={() => fileInputRef.current?.click()}
                // No image while editing a message (WO _1983 §3.2).
                disabled={composerBusy || !canSend || editing !== null}
                aria-label={t('chat.attachImage')}
                title={t('chat.attachImage')}
              />
              <PopOver
                isOpen={emojiOpen}
                onClose={() => setEmojiOpen(false)}
                placement="top"
                align="start"
                offset={8}
                trigger={
                  <Button
                    variant="ghost"
                    size="sm"
                    className="btn-icon-sm"
                    startIcon={<Smile size={18} />}
                    onClick={() => setEmojiOpen(o => !o)}
                    disabled={composerBusy || !canSend}
                    aria-label={t('chat.emoji.button')}
                    title={t('chat.emoji.button')}
                  />
                }
              >
                <EmojiPicker onPick={handleEmojiPick} />
              </PopOver>
              {/* Keyed by room: a note typed for one customer never follows into another's. */}
              <ChatShortcutButton
                key={contractId}
                access={access}
                disabled={composerBusy || !canSend}
                pending={shortcutMutation.isPending}
                onOpen={() => queryClient.invalidateQueries({ queryKey: ['chat-room-access', contractId] })}
                onSend={(kind, note) => shortcutMutation.mutateAsync({ kind, note })}
              />
            </div>
            <div className="flex items-center gap-2">
              {uploading && (
                <span className="text-xs text-subtle">{t('chat.uploading')}</span>
              )}
              <Button
                color="primary"
                size="sm"
                className="btn-icon-sm"
                startIcon={<Send size={16} />}
                // A staged image is sendable on its own; the caption is optional.
                // Still blocked until its upload resolves into a media_id.
                disabled={
                  composerBusy
                  || !canSend
                  || (pendingImage && !editing ? pendingImage.mediaId === null : !composer.trim())
                }
                // Keep the caret in the composer: without this the button takes
                // focus, then goes disabled as the text clears, stranding focus
                // on <body>.
                onMouseDown={e => e.preventDefault()}
                onClick={handleSend}
                aria-label={t('chat.send')}
              />
            </div>
          </div>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={handleFileChange}
        />
      </div>
      )}

      {/* Unsend asks once — it can't be undone (WO _1983 §2). Errors land in the
          composer's alert after the dialog closes. */}
      <ConfirmDialog
        open={unsendTarget !== null}
        onClose={() => { if (!unsendMutation.isPending) setUnsendTarget(null); }}
        onConfirm={() => { if (unsendTarget) unsendMutation.mutate(unsendTarget.id); }}
        title={t('chat.msg.unsendTitle')}
        titleIcon={<Ban size={16} />}
        message={(
          <>
            {lastUnsendTarget.current && (
              <span className="block mb-2 bg-surface border border-line rounded-lg px-3 py-2 whitespace-pre-wrap break-words line-clamp-4">
                {isKnownShortcut(lastUnsendTarget.current.action_kind)
                  ? [
                    lastUnsendTarget.current.action_note?.trim(),
                    t('chat.shortcut.sent', { label: t(`chat.shortcut.label.${lastUnsendTarget.current.action_kind}`) }),
                  ].filter(Boolean).join('\n')
                  : lastUnsendTarget.current.message_type === 'IMAGE'
                  ? (lastUnsendTarget.current.message_text?.trim() || t('chat.msg.image'))
                  : (lastUnsendTarget.current.message_text ?? '')}
              </span>
            )}
            <span className="block">{t('chat.msg.unsendBody')}</span>
          </>
        )}
        confirmLabel={t('chat.msg.unsendConfirm')}
        confirmIcon={<Ban size={14} />}
        color="danger"
        pending={unsendMutation.isPending}
      />

      <ChatMessageHistoryModal
        message={historyTarget}
        onClose={() => setHistoryTarget(null)}
        onOpenImage={onOpenImage}
      />

      <SubmissionReviewModal
        row={selectedSlip}
        open={!!selectedSlip}
        onClose={() => setSelectedSlip(null)}
        onChanged={() => {
          setSelectedSlip(null);
          queryClient.invalidateQueries({ queryKey: ['chat-thread-submissions', contractId] });
          queryClient.invalidateQueries({ queryKey: ['payment-submissions'] });
          queryClient.invalidateQueries({ queryKey: ['payment-submissions-pending-count'] });
          queryClient.invalidateQueries({ queryKey: ['nav', 'pending-submissions-summary'] });
        }}
        onStale={(message) => {
          setSelectedSlip(null);
          queryClient.invalidateQueries({ queryKey: ['chat-thread-submissions', contractId] });
          queryClient.invalidateQueries({ queryKey: ['payment-submissions'] });
          queryClient.invalidateQueries({ queryKey: ['payment-submissions-pending-count'] });
          queryClient.invalidateQueries({ queryKey: ['nav', 'pending-submissions-summary'] });
          addSnackbar({ type: 'warning', message: <div className="alert alert-warning"><span>{message}</span></div> });
        }}
        onSuccess={(action, extra) => {
          setSelectedSlip(null);
          queryClient.invalidateQueries({ queryKey: ['chat-thread-submissions', contractId] });
          queryClient.invalidateQueries({ queryKey: ['payment-submissions'] });
          queryClient.invalidateQueries({ queryKey: ['payment-submissions-pending-count'] });
          queryClient.invalidateQueries({ queryKey: ['nav', 'pending-submissions-summary'] });
          const key =
            action === 'approve' ? 'paymentSubmissions.approveSuccess'
              : action === 'reject' ? 'paymentSubmissions.rejectSuccess'
                : 'paymentSubmissions.reopenSuccess';
          addSnackbar({
            type: 'success',
            message: (
              <div className="alert alert-success">
                <CheckCircle size={16} />
                <span className="flex flex-col">
                  <span>{t(key)}</span>
                  {/* Fund day close §D2: the bill went on a later day. */}
                  {extra?.billDayNote && <span className="text-xs">{extra.billDayNote}</span>}
                </span>
              </div>
            ),
          });
        }}
      />
    </div>
  );
}

/** What a message bubble can do (WO _1983). Each item's gate is the backend's:
 *  reply = can_send of the room, edit = can_edit, unsend = can_unsend of the row. */
interface MessageActions {
  canReply: boolean;
  onReply: (m: ChatMessage) => void;
  onEdit: (m: ChatMessage) => void;
  onUnsend: (m: ChatMessage) => void;
  onHistory: (m: ChatMessage) => void;
  onJumpTo: (messageId: number) => void;
}

/** Drawn as the customer's photo card rather than a bubble. */
const isPhotoCard = (m: ChatMessage) =>
  m.sender_type === 'CUSTOMER' && m.action_kind === 'PHOTO_BATCH' && !!m.photo_batch && !m.is_unsent;

/** The quote shape for a message we hold in full (the reply bar above the composer). */
function quoteOf(m: ChatMessage): ChatReplyTo {
  return {
    id: m.id,
    sender_type: m.sender_type,
    sender_id: m.sender_id,
    sender_name: m.sender_name,
    message_type: m.message_type,
    preview: m.message_text ? m.message_text.slice(0, 120) : null,
    media_url: m.media_url,
    media_url_sm: m.media_url_sm ?? null,
    is_unsent: m.is_unsent === true,
  };
}

/** Per-message menu: Reply · Edit · Unsend · View history, each shown only when
 *  allowed. Hidden until hover on a mouse; always shown on touch (iPad). */
function MessageMenu({ message, isStaff, actions }: {
  message: ChatMessage;
  isStaff: boolean;
  actions: MessageActions;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const showReply = actions.canReply && !message.is_unsent;
  const showEdit = message.can_edit === true;
  const showUnsend = message.can_unsend === true;
  const showHistory = message.is_edited === true || message.is_unsent === true;
  if (!showReply && !showEdit && !showUnsend && !showHistory) return null;
  const pick = (fn: (m: ChatMessage) => void) => () => { setOpen(false); fn(message); };
  return (
    <PopOver
      isOpen={open}
      onClose={() => setOpen(false)}
      placement="bottom"
      align={isStaff ? 'end' : 'start'}
      offset={4}
      openDelay={0}
      triggerClassName="shrink-0 self-center"
      trigger={
        <Button
          variant="ghost"
          size="xs"
          className={`text-subtle transition-opacity ${open ? '' : '[@media(hover:hover)]:opacity-0 group-hover:opacity-100 focus-visible:opacity-100'}`}
          startIcon={<MoreHorizontal size={14} />}
          onClick={() => setOpen(o => !o)}
          aria-label={t('chat.msg.menu')}
          title={t('chat.msg.menu')}
          data-testid="chat-message-menu"
        />
      }
    >
      <div className="py-1 min-w-[180px]">
        {showReply && <MenuItem icon={<Reply size={14} />} label={t('chat.msg.reply')} onClick={pick(actions.onReply)} />}
        {showEdit && <MenuItem icon={<Pencil size={14} />} label={t('chat.msg.edit')} onClick={pick(actions.onEdit)} />}
        {showHistory && <MenuItem icon={<History size={14} />} label={t('chat.msg.history')} onClick={pick(actions.onHistory)} />}
        {showUnsend && <MenuItem icon={<Ban size={14} />} label={t('chat.msg.unsend')} danger onClick={pick(actions.onUnsend)} />}
      </div>
    </PopOver>
  );
}

/** The quoted message, LINE-style: who said it, then a short line of it.
 *  Unsent source → "Message unsent", no text and no photo (WO _1983 §3.1). */
function ReplyQuote({ quote, currentUserId, title, onClick, onBg, onPrimary }: {
  quote: ChatReplyTo;
  currentUserId: number | null;
  /** Heading override (the composer bar says "Replying to {name}"). */
  title?: (name: string) => string;
  onClick?: () => void;
  /** Sits on the page background (the composer), not in a bubble: tint the box. */
  onBg?: boolean;
  /** Sits in a staff bubble (bg-primary): a primary bar would vanish into it
   *  (measured: bar and bubble both rgb(35,51,214), dark and light) — white
   *  bar and text on a darker blue box. */
  onPrimary?: boolean;
}) {
  const { t } = useTranslation();
  const isMine = quote.sender_type === 'STAFF' && quote.sender_id !== null && quote.sender_id === currentUserId;
  const name = isMine
    ? t('chat.msg.quoteYou')
    : (quote.sender_name ?? (quote.sender_type === 'CUSTOMER' ? t('chat.customer') : t('chat.staff')));
  const unsent = quote.is_unsent;
  const thumbKey = !unsent && quote.message_type === 'IMAGE' && quote.media_url_sm
    ? normalizeKey(quote.media_url_sm) : null;
  const { url: thumbUrl } = useMediaUrl(thumbKey);
  // The backend cuts at 120 characters with no flag — a full 120 means cut.
  const preview = quote.preview
    ? (quote.preview.length >= 120 ? `${quote.preview}…` : quote.preview)
    : null;
  const body = unsent
    ? t('chat.msg.unsent')
    : quote.message_type === 'IMAGE'
      ? (preview ? `${t('chat.msg.image')} · ${preview}` : t('chat.msg.image'))
      : (preview ?? '');

  const inner = (
    <>
      {thumbKey && (
        thumbUrl
          ? <img src={thumbUrl} alt="" className="shrink-0 h-9 w-9 rounded object-cover" />
          : <Skeleton variant="rectangular" width={36} height={36} />
      )}
      <span className="min-w-0 flex-1 flex flex-col">
        <span className={`text-[11px] font-semibold truncate ${onPrimary ? 'text-primary-contrast' : 'text-primary-fg'}`}>{title ? title(name) : name}</span>
        <span className={`text-xs line-clamp-2 break-words ${onPrimary ? 'chat-quote-fg-on-primary' : 'text-subtle'} ${unsent ? 'italic' : ''}`}>{body}</span>
      </span>
    </>
  );
  // A shade of the bubble it sits in, never the page colour (black in dark,
  // white in light — owner 12-15): a darker blue in a staff bubble with a white
  // bar, a blue tint in a customer bubble. The composer keeps the surface box.
  const tone = onPrimary
    ? 'bg-primary-active border-primary-contrast'
    : onBg
      ? 'bg-surface border-primary'
      : 'bg-primary-soft border-primary';
  const boxClass = `flex items-center gap-2 min-w-0 w-full rounded-lg border-l-[3px] ${tone} text-fg px-2 py-1 text-left`;
  return onClick ? (
    <button type="button" onClick={onClick} className={`${boxClass} cursor-pointer`}>{inner}</button>
  ) : (
    <div className={boxClass}>{inner}</div>
  );
}

function TimelineRow({ item, showSender, showDevice = false, currentUserId, lang, onOpenImage, onOpenSlip, messageActions }: {
  item: ChatTimelineItem;
  showSender: boolean;
  /** WO 2053: this customer message is from another phone than their previous one. */
  showDevice?: boolean;
  currentUserId: number | null;
  lang: string;
  onOpenImage: (key: string) => void;
  onOpenSlip: (row: SubmissionRow) => void;
  messageActions: MessageActions;
}) {
  const { t } = useTranslation();

  if (item.kind === 'daySeparator') {
    return <DaySeparator dayKey={item.key} />;
  }

  if (item.kind === 'unreadDivider') {
    return <UnreadDivider />;
  }

  if (item.kind === 'slip') {
    return (
      <SlipEventCard submission={item.data} lang={lang} onOpen={() => onOpenSlip(item.data)} />
    );
  }

  const m = item.data;

  // Centred like a slip. The card names its sender and shows the phone itself, so there is no
  // label above it and no device badge under it.
  if (isPhotoCard(m)) {
    return (
      <div data-chat-message-id={m.id} className="@container">
        {/* The left padding matches the menu's width on a wide thread, so the card stays centred
            under the slip cards; a narrow one gives the card that space instead. */}
        <div className={`group flex justify-center gap-1.5 ${messageActions.canReply ? '@[34rem]:pl-[28px]' : ''}`}>
          <ChatPhotoBatchCard message={m} batch={m.photo_batch!} lang={lang} />
          <MessageMenu message={m} isStaff={false} actions={messageActions} />
        </div>
      </div>
    );
  }

  const isStaff = m.sender_type === 'STAFF';
  const isOwn = isStaff && currentUserId === m.sender_id;
  const align = isStaff ? 'items-end' : 'items-start';
  // Name both sides. A thread can hold more than one customer — LESSEE + any
  // CO_LESSEE join the same chat from the app — so naming the customer sender
  // tells staff which obligor said what. v_branch_chat_messages.sender_name
  // resolves the ACTUAL sender (with prefix) for CUSTOMER rows (mig 016/07).
  // Own staff messages keep the "(You)" suffix so you can self-spot.
  const baseName = isStaff
    ? (m.sender_name ?? t('chat.unknownStaff', { defaultValue: 'Staff' }))
    : (m.sender_name ?? t('chat.unknownCustomer', { defaultValue: 'Customer' }));
  const senderLabel = isStaff && isOwn
    ? `${baseName} ${t('chat.youSuffix', { defaultValue: '(You)' })}`
    : baseName;

  // LINE-style layout: sender name on top of a new run, bubble on its own
  // row with the wall-clock time on the *outside* edge (left of staff
  // bubbles, right of customer bubbles), bottom-aligned.
  const clock = new Date(m.created_at).toLocaleTimeString(
    lang === 'th' ? 'th-TH-u-ca-gregory' : 'en-GB',
    { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok', hour12: false },
  );
  // Read receipt — STAFF bubbles only. `is_read` always means "the OTHER side
  // read it", so on a CUSTOMER bubble it would say "staff read it", which is
  // noise to the staffer reading the screen. LINE-style: ✓ grey = no record
  // yet, ✓✓ blue + time = the customer's app opened the room.
  // chat_mark_read marks the WHOLE room at once, so read_at is when they opened
  // the room, not when they read this line — hence "เปิดอ่าน", never "read this
  // message at". And never write "customer hasn't read it": the app can
  // auto-mark a room left open, and a lock-screen banner leaves no record at
  // all, so both directions produce false readings.
  // LINE layout: status on top, the time on the bottom line, the stack's bottom
  // on the bubble's bottom. Two lines at most (14px each), so it never rises
  // above a one-line bubble (36px). An unsent bubble carries
  // the time alone — whether the customer opened a message nobody can see any
  // more tells staff nothing.
  const showEdited = m.is_edited === true && !m.is_unsent;
  const showReceipt = isStaff && !m.is_unsent;
  const timeNode = (
    <span className={`flex flex-col ${isStaff ? 'items-end' : 'items-start'} gap-0.5 shrink-0 self-end text-[10px] leading-[14px]`}>
      {(showEdited || showReceipt) && (
        <span className={`flex items-center gap-1.5 ${isStaff ? '' : 'flex-row-reverse'}`}>
          {/* "Edited" — pressing it shows the old text. An unsent message shows
              only "unsent" (its history is in the same modal). */}
          {showEdited && (
            <button
              type="button"
              onClick={() => messageActions.onHistory(m)}
              className="text-subtle hover:underline bg-transparent border-none p-0 cursor-pointer"
              title={t('chat.msg.history')}
              data-testid="chat-message-edited"
            >
              <IconText startIcon={<Pencil />}>{t('chat.msg.edited')}</IconText>
            </button>
          )}
          {showReceipt && <ReadReceipt isRead={m.is_read} readAt={m.read_at} lang={lang} />}
        </span>
      )}
      <span className="flex items-center gap-1">
        <span className="chat-meta-fg tabular-nums">{clock}</span>
        {!isStaff && <AppDeviceMark result={m.app_device_result} asset={m.app_device_asset} assetId={m.app_device_asset_id} />}
      </span>
    </span>
  );
  // Co-lessee tag beside the sender name (mig 843). Only for CO_LESSEE
  // customers — STAFF sender_role is null, PRIMARY is the default and skipped
  // to avoid clutter. Unknown roles fall back to the raw code.
  // With the device words the role always shows, PRIMARY too (WO 2053: a co-lessee on
  // their own phone is normal, so the reader needs to see who sent it).
  const showCoLesseeTag = !isStaff && (m.sender_role === 'CO_LESSEE' || (showDevice && !!m.sender_role));
  return (
    // Spacing (the list's gap is 12px): 6px between bubbles of one group, 20px
    // above a group's name, 4px from the name to its first bubble (owner 12-15:
    // 4px between bubbles read as crowded). An unsent row is spaced like any
    // other message.
    <div className={`flex flex-col gap-0.5 ${align} ${showSender && senderLabel ? 'mt-2' : '-mt-1.5'}`}>
      {showSender && senderLabel && (
        <div className="text-[11px] text-subtle px-1 mb-0.5 flex items-center gap-1">
          <span>{senderLabel}</span>
          {showCoLesseeTag && (
            <Badge size="xs" color="info">{lesseeRoleLabel(m.sender_role, t)}</Badge>
          )}
        </div>
      )}
      {/* The menu sits on the outer side of the time: left of a staff bubble,
          right of a customer's. data-chat-message-id lets a quote jump here. */}
      <div
        data-chat-message-id={m.id}
        className={`group flex items-end gap-1.5 max-w-[80%] ${isStaff ? 'flex-row' : 'flex-row-reverse'}`}
      >
        <MessageMenu message={m} isStaff={isStaff} actions={messageActions} />
        {timeNode}
        <Bubble
          message={m}
          isStaff={isStaff}
          currentUserId={currentUserId}
          onOpenImage={onOpenImage}
          onOpenHistory={() => messageActions.onHistory(m)}
          onJumpTo={messageActions.onJumpTo}
        />
      </div>
      {/* What the shield beside the time says, only when the phone differs from this customer's last message. */}
      {showDevice && !isStaff && (
        <div className="px-1"><AppDeviceLabel result={m.app_device_result} asset={m.app_device_asset} assetId={m.app_device_asset_id} /></div>
      )}
    </div>
  );
}

// ✓ / ✓✓ beside a STAFF bubble. Never rendered on a customer bubble — see the
// note at the call site.
function ReadReceipt({ isRead, readAt, lang }: {
  isRead: boolean;
  readAt: string | null;
  lang: string;
}) {
  const { t } = useTranslation();

  if (!isRead) {
    // "no record of it being opened" — NOT "the customer hasn't read it".
    return (
      <Tooltip content={t('chat.readReceipt.noRecord')}>
        <IconText className="chat-meta-fg [--icon-text-icon-size:12px]" startIcon={<Check />} />
      </Tooltip>
    );
  }

  const clock = readAt
    ? new Date(readAt).toLocaleTimeString(
      lang === 'th' ? 'th-TH-u-ca-gregory' : 'en-GB',
      { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok', hour12: false },
    )
    : null;

  return (
    <Tooltip content={t('chat.readReceipt.openedHint')}>
      <IconText className="text-info-fg tabular-nums [--icon-text-icon-size:12px]" startIcon={<CheckCheck />}>{clock}</IconText>
    </Tooltip>
  );
}

function DaySeparator({ dayKey }: { dayKey: string }) {
  const { t } = useTranslation();

  // Compare against today/yesterday in Bangkok time. The simplest portable way
  // is to shift now() by the same offset chatTimeline uses and compare keys.
  const now = new Date();
  const bkk = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  const today = bkk.toISOString().slice(0, 10);
  const yest = new Date(bkk.getTime() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  return (
    <div className="flex items-center gap-2 my-2">
      <div className="flex-1 border-t border-line" />
      <span className="text-[11px] text-subtle px-2">
        {dayKey === today
          ? t('chat.today')
          : dayKey === yest
            ? t('chat.yesterday')
            : <DateTime value={`${dayKey}T00:00:00+07:00`} showTime={false} />}
      </span>
      <div className="flex-1 border-t border-line" />
    </div>
  );
}

function UnreadDivider() {
  const { t } = useTranslation();
  return (
    <div
      data-chat-unread-divider
      className="flex items-center gap-2 my-1"
      aria-label={t('chat.unreadBelow', { defaultValue: 'Unread messages below' })}
    >
      <div className="flex-1 border-t border-danger/40" />
      <span className="text-[11px] text-danger font-medium px-2 uppercase tracking-wide">
        {t('chat.unreadBelow', { defaultValue: 'Unread messages below' })}
      </span>
      <div className="flex-1 border-t border-danger/40" />
    </div>
  );
}

function SlipEventCard({ submission, lang, onOpen }: {
  submission: SubmissionRow;
  lang: string;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  // mig 2002: a split slip names its parts; a REQUIRED one says it must be split.
  const target = slipShortLabel(t, submission);
  return (
    <div className="flex justify-center">
      <button
        type="button"
        onClick={onOpen}
        className="@container w-full max-w-md text-left bg-bg border border-line rounded-xl px-3 py-2.5 hover:bg-surface-hover transition-colors cursor-pointer flex items-center gap-3"
      >
        {/* The slip icon only where the card has room for it (≥ 400px): on a phone it
            pushed the facts under it onto three lines. */}
        <div className="hidden @[25rem]:flex shrink-0 w-9 h-9 rounded-full bg-primary-soft text-primary-fg items-center justify-center">
          <FileText size={18} />
        </div>
        <div className="min-w-0 flex-1">
          {/* Line 1: amount and status. Then who, the code and which installment,
              spaced instead of "·" so a wrap never leaves a dot hanging at a line end:
              the code (mono) and the installment (its own colour) set themselves apart. */}
          <div className="flex items-center gap-x-2 gap-y-1 flex-wrap">
            <span className="text-sm font-medium tabular-nums">
              {fmtCurrency(submission.amount)}
            </span>
            {submission.amount_adjusted && submission.customer_amount != null && (
              <span className="text-[11px] text-warning-fg tabular-nums">{t('slipAdjust.customerTypedShort', { amount: fmtCurrency(submission.customer_amount) })}</span>
            )}
            <Badge size="xs" color={submissionStatusColor(submission.status)}>
              {t(`paymentSubmissions.status_${submission.status}`)}
            </Badge>
            <SlipPayoffBadge row={submission} />
            {submission.submitter_role === 'CO_LESSEE' && (
              <Badge size="xs" color="info">{t('paymentSubmissions.submitterRole_CO_LESSEE')}</Badge>
            )}
            {submission.is_staff_submitted && (
              <Badge size="xs" color="info">{t('chat.slipStaffSubmitted')}</Badge>
            )}
            {/* Wide card: when sits at the end of line 1, like a chat timestamp. */}
            <span className="hidden @[25rem]:inline ml-auto text-[11px] text-subtle whitespace-nowrap">
              {formatSmart(submission.submitted_at, lang)}
            </span>
          </div>
          {/* Narrow card: line 1 keeps only amount + badges; when gets its own line. */}
          <div className="@[25rem]:hidden text-[11px] text-subtle mt-0.5">
            {formatSmart(submission.submitted_at, lang)}
          </div>
          <div className="text-[11px] text-subtle mt-0.5 flex items-baseline gap-x-3 flex-wrap">
            <span>{submission.customer_name ?? t('chat.slipSubmitted')}</span>
            {submission.code_display && <span className="entity-code">{submission.code_display}</span>}
            {/* Which installment(s), from the row this chat already loads (work
                order 2026-12-12 §8.2). No label → nothing; never "Contract at x/y" here. */}
            {target && (
              <span className={target.tone === 'bad' ? 'text-danger-fg' : undefined} data-testid="chat-slip-target">
                {target.text}
              </span>
            )}
          </div>
          {submission.status === 'REJECTED' && submission.reject_reason && (
            <div className="text-xs text-danger mt-1 break-words">
              {t('chat.slipRejectReason')}: {submission.reject_reason}
            </div>
          )}
        </div>
        <ChevronRight size={16} className="text-subtle shrink-0" />
      </button>
    </div>
  );
}

function Bubble({ message, isStaff, currentUserId, onOpenImage, onOpenHistory, onJumpTo }: {
  message: ChatMessage;
  isStaff: boolean;
  currentUserId: number | null;
  onOpenImage: (key: string) => void;
  onOpenHistory: () => void;
  onJumpTo: (messageId: number) => void;
}) {
  const { t, i18n } = useTranslation();
  const bubbleClass = isStaff
    ? 'bg-primary text-primary-contrast'
    : 'bg-surface';

  // The view still sends an unsent message's text and photo (so staff can look
  // on purpose): nothing of it is drawn — not even the thumbnail is fetched.
  const unsent = message.is_unsent === true;
  const storageKey = !unsent && message.media_url ? normalizeKey(message.media_url) : null;
  // Bubble preview uses the sm thumbnail; lightbox opens the full lg image.
  const thumbKey = !unsent && message.media_url_sm ? normalizeKey(message.media_url_sm) : null;
  const { url: displayUrl } = useMediaUrl(thumbKey);

  if (unsent) {
    // "Message unsent" first; pressing it opens the history with what it said,
    // who unsent it and when (owner 12-12). No quote, no "edited" on it.
    return (
      <button
        type="button"
        onClick={onOpenHistory}
        // A message a size down (owner 12-15): 13px beside the 14px ones, and
        // who unsent it on a second line inside the same bubble, so the two read
        // as one piece. Filled, not an outline, with a fill that stays quiet:
        // surface-hover is one step off the page in both themes.
        className="flex flex-col items-start rounded-2xl px-3 py-1.5 text-left text-subtle bg-surface-hover border-0 cursor-pointer hover:text-fg transition-colors"
        title={t('chat.msg.history')}
        data-testid="chat-message-unsent"
        data-chat-bubble
      >
        <IconText className="text-[13px] leading-5 italic" startIcon={<Ban />}>{t('chat.msg.unsent')}</IconText>
        {/* Same words whether the sender or an admin unsent it. Starts under
            the words, not the icon: icon 1em + gap .3em of 13px. */}
        <span className="text-[11px] leading-4 chat-meta-fg pl-[17px]">
          {t('chat.msg.unsentBy', { name: message.unsent_by_name ?? '—' })}
        </span>
      </button>
    );
  }

  const quote = message.reply_to ? (
    <ReplyQuote
      quote={message.reply_to}
      currentUserId={currentUserId}
      onClick={() => onJumpTo(message.reply_to!.id)}
      onPrimary={isStaff}
    />
  ) : null;

  // A shortcut button we sent (WO 2026-12-16 §4.1): the staff member's words, then which button
  // went out. message_text holds the fallback for old apps, so it is not shown.
  if (isStaff && isKnownShortcut(message.action_kind)) {
    const Icon = shortcutIcon(message.action_kind)!;
    const note = message.action_note?.trim();
    return (
      <div
        className={`min-w-0 rounded-2xl px-2 py-2 text-sm ${bubbleClass}`}
        title={formatDateTime(message.created_at, i18n.language, true)}
        data-chat-bubble
        data-testid="chat-shortcut-sent"
      >
        {note && <div className="px-1 mb-1.5 whitespace-pre-wrap break-words">{note}</div>}
        <div className="rounded-lg bg-primary-active px-2 py-1.5 text-xs">
          <IconText startIcon={<Icon />}>
            {t('chat.shortcut.sent', { label: t(`chat.shortcut.label.${message.action_kind}`) })}
          </IconText>
        </div>
      </div>
    );
  }

  if (message.message_type === 'IMAGE' && storageKey) {
    // An image may carry a caption — same row, message_text alongside media_id.
    const caption = message.message_text?.trim();
    return (
      <div
        className={`rounded-2xl overflow-hidden ${isStaff ? 'self-end' : 'self-start'} border border-line ${caption || quote ? bubbleClass : ''}`}
        data-chat-bubble
      >
        {quote && <div className="px-2 pt-2 pb-1">{quote}</div>}
        <button
          type="button"
          onClick={() => onOpenImage(storageKey)}
          className="block bg-transparent p-0 cursor-zoom-in"
          aria-label={t('chat.imageMessage')}
        >
          {thumbKey && displayUrl ? (
            <ImageWithSkeleton src={displayUrl} alt={caption || t('chat.imageMessage')} />
          ) : thumbKey ? (
            <Skeleton variant="rectangular" width={120} height={120} />
          ) : (
            <div className="flex items-center justify-center w-[120px] h-[120px] bg-surface text-subtle">
              <ImageIcon size={32} />
            </div>
          )}
        </button>
        {caption && (
          <div className="px-3 py-2 text-sm whitespace-pre-wrap break-words">{caption}</div>
        )}
      </div>
    );
  }

  return (
    <div
      // min-w-0: a long unbroken word (a URL, a quoted file name) must wrap inside
      // the row's 80% instead of pushing the bubble past the panel edge (dock).
      className={`min-w-0 rounded-2xl px-3 py-2 text-sm whitespace-pre-wrap break-words ${bubbleClass}`}
      title={formatDateTime(message.created_at, i18n.language, true)}
      data-chat-bubble
    >
      {quote && <div className="mb-1.5 whitespace-normal">{quote}</div>}
      {message.message_text ?? (
        <span className="text-subtle italic">
          <DateTime value={message.created_at} />
        </span>
      )}
    </div>
  );
}

function ImageWithSkeleton({ src, alt }: { src: string; alt: string }) {
  const [loaded, setLoaded] = useState(false);
  return (
    <div className="relative">
      {!loaded && (
        <Skeleton variant="rectangular" width={192} height={144} className="block" />
      )}
      <img
        src={src}
        alt={alt}
        onLoad={() => setLoaded(true)}
        className={`block max-w-[200px] max-h-[200px] w-auto h-auto object-contain ${loaded ? '' : 'absolute inset-0 opacity-0'}`}
      />
    </div>
  );
}


// Contract-state badge — shown only when the state is not ACTIVE (an active
// contract is the norm and needs no badge). Tolerates unknown codes.
function ContractStateBadge({ row }: { row: ChatInboxRow }) {
  const { t } = useTranslation();
  const state = row.contract_state;
  if (!state || state === 'ACTIVE') return null;
  return (
    <Badge size="xs" color={contractStateBadgeColor(state)}>
      {contractStateLabel(state, t)}
    </Badge>
  );
}

// Roster of every lessee on the contract (PRIMARY first, from the view).
// Lets staff see who can speak in the room before reading a message.
function ChatCustomerRoster({ row }: { row: ChatInboxRow }) {
  const { t } = useTranslation();
  const people = row.customers ?? [];
  // With 0–1 customers there's nothing the header doesn't already say.
  if (people.length <= 1) return null;
  // Same 12px as the lines above it (was 11px), led by a people icon so it reads
  // as "who is in this room"; a divider between people, as between groups above.
  return (
    <div className="flex items-center gap-x-2 gap-y-1 flex-wrap text-xs text-subtle min-w-0" data-header-line="roster">
      {people.map((c, i) => (
        <Fragment key={c.customer_id}>
          {i > 0 && <HeaderDivider />}
          <span className="inline-flex items-center gap-1.5 min-w-0">
            <IconText truncate className="max-w-[12rem]" startIcon={i === 0 ? <Users /> : undefined}>
              {c.name ?? '—'}
            </IconText>
            <Badge size="xs" color={c.role === 'PRIMARY' ? 'default' : 'info'}>
              {lesseeRoleLabel(c.role, t)}
            </Badge>
          </span>
        </Fragment>
      ))}
    </div>
  );
}

/** The one divider between groups in the chat header's lines. */
function HeaderDivider() {
  return <span aria-hidden className="shrink-0 self-center h-3 border-l border-line" />;
}

