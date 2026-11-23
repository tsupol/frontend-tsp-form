import { useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../lib/api';
import { wsClient } from '../lib/api/ws';
import { useAuth } from '../contexts/AuthContext';

const EMPTY: string[] = [];

/**
 * The chat-list channels this user listens on (`chat:branch:<id>` /
 * `chat:company:<id>` / `chat:holding:<id>`), exactly as `fn_chat_list_channels`
 * returns them. Never build these names from the JWT: a collector whose pool
 * covers other shops would lose those shops
 * (UI_FEEDBACK/2026-11-23_IMPLEMENT_chat_list_channels.md §6).
 *
 * Asked once per app load and again on every socket reconnect. Deal-partner
 * shops have no chat and may not call it.
 */
export function useChatListChannels(): string[] {
  const { isAuthenticated, user } = useAuth();
  const queryClient = useQueryClient();
  const enabled = isAuthenticated && user?.branch_type !== 'DEAL_PARTNER';
  const queryKey = ['chat-list-channels', user?.user_id ?? null];
  const queryKeyRef = useRef(queryKey);
  queryKeyRef.current = queryKey;

  const { data } = useQuery({
    queryKey,
    queryFn: async () =>
      (await apiClient.rpc<{ channels: string[] | null }>('fn_chat_list_channels', {})).channels ?? EMPTY,
    enabled,
    staleTime: Infinity,
  });

  // A reconnect is the cue to ask again. The first `hello` after load lands
  // right after the load-time call, so a fetch younger than 5 s is skipped.
  useEffect(() => {
    if (!enabled) return;
    return wsClient.onHello(() => {
      const key = queryKeyRef.current;
      const state = queryClient.getQueryState(key);
      if (state?.fetchStatus === 'fetching') return;
      if (state && Date.now() - state.dataUpdatedAt < 5_000) return;
      void queryClient.invalidateQueries({ queryKey: key });
    });
  }, [enabled, queryClient]);

  return enabled ? (data ?? EMPTY) : EMPTY;
}
