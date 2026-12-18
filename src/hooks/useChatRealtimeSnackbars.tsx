import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useSnackbarContext } from 'tsp-form';
import { apiClient } from '../lib/api';
import { wsClient } from '../lib/api/ws';
import { useChatDock } from '../contexts/ChatDockContext';
import { ChatSnackbar } from '../components/ChatSnackbar';
import { useChatListChannels } from './useChatListChannels';
import type { ChatInboxRow } from '../pages/chat/chatTypes';

/** `chat_message` on a chat-list channel carries ids only — no name, no text. */
interface ChatWsPayload {
  type?: string;
  message_id?: number;
  contract_id?: number;
  branch_id?: number;
  sender_type?: 'CUSTOMER' | 'STAFF';
  sender_id?: number;
  message_type?: 'TEXT' | 'IMAGE';
  created_at?: string;
  /** chat_message_changed only: EDIT · UNSEND · PHOTO_ADDED. */
  change?: string;
}

const RECENT_MS = 5_000;
/** Messages that land close together refresh the nav badge once. */
const COUNTERS_DEBOUNCE_MS = 2_500;

type SnackbarRow = Pick<ChatInboxRow, 'contract_id' | 'customer_name' | 'last_message_text' | 'last_message_type'>;

/**
 * App-wide chat notifier. Listens on the chat-list channels from
 * `fn_chat_list_channels` (branch / company / holding — usually one), which carry
 * every chat message the user may see, not only the 200 most recent rooms.
 * (UI_FEEDBACK/2026-11-23_IMPLEMENT_chat_list_channels.md)
 *
 * A CUSTOMER message that is under 5 s old and not in the room the user is
 * looking at (/admin/chat?contract=<id>) pops a snackbar. The payload has no
 * name or text by design, so the snackbar reads that room's row from
 * `v_branch_chat_list`, which goes through the view's permissions; no row →
 * no snackbar.
 */
export function useChatRealtimeSnackbars() {
  const { addSnackbar } = useSnackbarContext();
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const { openChat } = useChatDock();
  const channels = useChatListChannels();

  // Latest values without re-binding the WS handler.
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const openChatRef = useRef(openChat);
  openChatRef.current = openChat;
  const locationRef = useRef(location);
  locationRef.current = location;
  const tRef = useRef(t);
  tRef.current = t;
  const addSnackbarRef = useRef(addSnackbar);
  addSnackbarRef.current = addSnackbar;

  // Stable across refetches that return the same set, so frames go out only
  // when the set itself changes.
  const channelsKey = channels.join(',');

  useEffect(() => {
    if (!channelsKey) return;
    let countersTimer: ReturnType<typeof setTimeout> | null = null;

    const showSnackbar = async (contractId: number) => {
      let row: SnackbarRow | undefined;
      try {
        const rows = await apiClient.get<SnackbarRow[]>(
          `/v_branch_chat_list?contract_id=eq.${contractId}`
          + '&select=contract_id,customer_name,last_message_text,last_message_type&limit=1',
        );
        row = rows[0];
      } catch (e) {
        console.warn('[chat] snackbar row read failed', e);
        return;
      }
      if (!row) return;

      const t = tRef.current;
      const isImage = row.last_message_type === 'IMAGE';
      const sender = row.customer_name?.trim() || t('chat.customer');
      const body = isImage
        ? t('chat.newImage')
        : (row.last_message_text?.trim() || t('chat.newMessage'));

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
    };

    const unsub = wsClient.subscribeMany(channelsKey.split(','), (raw) => {
      const payload = raw as ChatWsPayload;
      // Status / note changes refresh the chat page's list (ChatPage holds the
      // same channels); only new messages concern the notifier.
      // A photo joining a customer's card turns a read room unread again (PHOTO_ADDED), so it
      // moves the counter too, with no pop-up: the card's first photo already had one.
      const photoAdded = payload?.type === 'chat_message_changed' && payload.change === 'PHOTO_ADDED';
      if (payload?.type !== 'chat_message' && !photoAdded) return;

      if (!countersTimer) {
        countersTimer = setTimeout(() => {
          countersTimer = null;
          void queryClient.invalidateQueries({ queryKey: ['nav', 'counters'] });
        }, COUNTERS_DEBOUNCE_MS);
      }

      if (photoAdded || payload.sender_type !== 'CUSTOMER' || payload.contract_id == null) return;
      const contractId = payload.contract_id;

      // The user is reading this exact room.
      const loc = locationRef.current;
      if (loc.pathname === '/admin/chat'
        && new URLSearchParams(loc.search).get('contract') === String(contractId)) return;

      // Stale replay (e.g. on reconnect).
      if (payload.created_at && Date.now() - new Date(payload.created_at).getTime() > RECENT_MS) return;

      void showSnackbar(contractId);
    });

    return () => {
      unsub();
      if (countersTimer) clearTimeout(countersTimer);
    };
  }, [channelsKey, queryClient]);
}
