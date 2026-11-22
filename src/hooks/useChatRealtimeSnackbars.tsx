import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSnackbarContext } from 'tsp-form';
import { apiClient } from '../lib/api';
import { wsClient } from '../lib/api/ws';
import { useAuth } from '../contexts/AuthContext';
import { useChatDock } from '../contexts/ChatDockContext';
import { ChatSnackbar } from '../components/ChatSnackbar';
import type { ChatInboxRow } from '../pages/chat/chatTypes';

interface ChatWsPayload {
  type?: string;
  message_id?: number;
  contract_id?: number;
  sender_type?: 'CUSTOMER' | 'STAFF';
  sender_id?: number;
  message_type?: 'TEXT' | 'IMAGE';
  created_at?: string;
}

const RECENT_MS = 5_000;

// How many threads to hold WS subscriptions for. Was 200 full rows; the cap is
// about how many channels are worth listening on, not how much data to show.
const ROSTER_LIMIT = 200;

/**
 * App-wide chat notifier. Subscribes to `chat:contract:<id>` for every contract
 * with a thread in `v_branch_chat_list`. When a new CUSTOMER message arrives
 * and the user isn't already viewing that exact thread, pop a snackbar.
 *
 * - Skips messages the current staff sent themselves.
 * - Skips when the URL is /admin/chat?contract=<that-id>.
 * - First message on a brand-new contract: the roster below has no channel for
 *   it yet, so the snackbar fires on the next message, once an invalidation has
 *   refreshed the roster. `chat:branch:<id>` carries status/note changes only,
 *   not new messages, so it cannot close this gap on its own.
 */
export function useChatRealtimeSnackbars() {
  const { isAuthenticated, user } = useAuth();
  const { addSnackbar } = useSnackbarContext();
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const { openChat } = useChatDock();
  const openChatRef = useRef(openChat);
  openChatRef.current = openChat;

  // Latest values without re-binding WS handlers.
  const locationRef = useRef(location);
  locationRef.current = location;
  const userIdRef = useRef(user?.user_id);
  userIdRef.current = user?.user_id;

  // Fetch the inbox so we know which contract channels to subscribe to.
  //
  // This is a *subscription roster*, not a view of the data — nothing here is
  // rendered, so it takes the three columns the snackbar needs and the most
  // recent ROSTER_LIMIT threads rather than 200 full rows.
  //
  // No time window here, unlike the rail: a customer can reply to a thread that
  // has been quiet for a week, and a window would drop that contract off the
  // roster so no snackbar ever fires for it. Recency is a fine way to cap the
  // list; staleness is not a reason to stop listening.
  //
  // It does not poll: `chat:branch:<id>` (ChatPage) and the WS handler below
  // both invalidate `['chat-inbox']`, which refetches this too. It previously
  // polled at 60s alongside ChatPage's inbox and the nav badge — three timers on
  // one view, three query keys, so React Query deduped none of them.
  // Deal-partner shops have no chat feature at all (menu cut, v_branch_chat_list
  // not in the nnf_partner whitelist → permanent 403) — don't poll a dead view.
  const isPartnerShop = user?.branch_type === 'DEAL_PARTNER';

  const { data } = useQuery({
    queryKey: ['chat-inbox', 'global'],
    queryFn: () =>
      apiClient.get<ChatInboxRow[]>(
        '/v_branch_chat_list?order=last_message_at.desc.nullslast'
        + `&select=contract_id,customer_name,last_message_text&limit=${ROSTER_LIMIT}`,
      ),
    enabled: isAuthenticated && !isPartnerShop,
    staleTime: 30_000,
  });

  // The roster changes on every new message (order, preview text), so the
  // channel set is diffed: subscribe only rooms that joined, unsubscribe only
  // rooms that left. Tearing down and re-adding the whole set on each change
  // cost the server one permission check per channel per message — 60% of all
  // DB calls on 2026-11-22 (UI_FEEDBACK/2026-11-22_ASK_chat_list_ws_subscribe_pattern.md).
  // Handlers read the row and the helpers through refs, so they never need
  // re-binding.
  const rowsRef = useRef(new Map<number, ChatInboxRow>());
  rowsRef.current = new Map((data ?? []).map(r => [r.contract_id, r]));
  const tRef = useRef(t);
  tRef.current = t;
  const addSnackbarRef = useRef(addSnackbar);
  addSnackbarRef.current = addSnackbar;
  const subsRef = useRef(new Map<number, () => void>());

  useEffect(() => {
    const subs = subsRef.current;
    const wanted = new Set(isAuthenticated ? (data ?? []).map(r => r.contract_id) : []);
    for (const [id, unsub] of subs) {
      if (!wanted.has(id)) { unsub(); subs.delete(id); }
    }
    for (const contractId of wanted) {
      if (subs.has(contractId)) continue;
      const unsub = wsClient.subscribe(`chat:contract:${contractId}`, (raw) => {
        const payload = raw as ChatWsPayload;
        if (payload?.type !== 'chat_message') return;

        // Drop our own messages
        if (
          payload.sender_type === 'STAFF'
          && payload.sender_id != null
          && payload.sender_id === userIdRef.current
        ) return;

        // Drop if user is viewing this exact thread
        const loc = locationRef.current;
        if (loc.pathname === '/admin/chat') {
          const sp = new URLSearchParams(loc.search);
          if (sp.get('contract') === String(contractId)) return;
        }

        // Drop stale replays (e.g. on reconnect)
        if (payload.created_at) {
          const age = Date.now() - new Date(payload.created_at).getTime();
          if (age > RECENT_MS) return;
        }

        const t = tRef.current;
        const row = rowsRef.current.get(contractId);
        const isImage = payload.message_type === 'IMAGE';
        const sender = row?.customer_name?.trim() || t('chat.customer');
        const body = isImage
          ? t('chat.newImage')
          : (row?.last_message_text?.trim() || t('chat.newMessage'));

        // Refresh inbox so badge counts + preview update
        queryClient.invalidateQueries({ queryKey: ['chat-inbox'] });
        queryClient.invalidateQueries({ queryKey: ['nav', 'counters'] });

        addSnackbarRef.current({
          duration: 6000,
          message: (
            <ChatSnackbar
              sender={sender}
              body={body}
              isImage={isImage}
              onOpen={() => {
                // Desktop pops the floating dock so the user keeps whatever
                // page they were on; mobile has no dock, so it navigates.
                if (window.matchMedia('(min-width: 768px)').matches) {
                  openChatRef.current(contractId);
                } else {
                  navigateRef.current(`/admin/chat?contract=${contractId}`);
                }
              }}
            />
          ),
        });
      });
      subs.set(contractId, unsub);
    }
  }, [isAuthenticated, data, queryClient]);

  // Leaving the app shell drops every channel this hook holds.
  useEffect(() => () => {
    subsRef.current.forEach(unsub => unsub());
    subsRef.current.clear();
  }, []);
}
