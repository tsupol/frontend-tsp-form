// History of one chat message: what it said before each edit, and who unsent it
// when. Read-only. fn_chat_message_history is called only while the modal is
// open (WO 2026-12-12 _1983 §5: never prefetched per message). Anyone who can
// open the room may read it — no permission check on the screen.

import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { IconText, Modal, Skeleton } from 'tsp-form';
import { Ban, Pencil, XCircle } from 'lucide-react';
import { apiClient } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { DateTime } from '../../components/DateTime';
import { useMediaUrl } from '../../hooks/useMediaUrl';
import { normalizeKey } from '../../lib/mediaPath';
import type { ChatMessage, ChatMessageHistory, ChatMessageRevision } from './chatTypes';

interface Props {
  /** The bubble pressed. Null = closed. Its own media keys show an unsent photo. */
  message: ChatMessage | null;
  onClose: () => void;
  /** The chat's full-size photo viewer (same one the bubbles open). */
  onOpenImage: (key: string) => void;
}

export function chatMessageHistoryKey(messageId: number | null) {
  return ['chat-message-history', messageId] as const;
}

export function ChatMessageHistoryModal({ message, onClose, onOpenImage }: Props) {
  const { t } = useTranslation();
  const open = message !== null;
  // Keep the last message while the close animation runs (the parent clears it).
  const last = useRef<ChatMessage | null>(message);
  if (message) last.current = message;
  const shown = message ?? last.current;
  const messageId = shown?.id ?? null;

  const { data, isLoading, error } = useQuery({
    queryKey: chatMessageHistoryKey(messageId),
    queryFn: () => apiClient.rpc<ChatMessageHistory>('fn_chat_message_history', { p_message_id: messageId }),
    enabled: open && messageId !== null,
    // A message can change again while the room is open — always ask afresh.
    staleTime: 0,
  });

  return (
    <Modal open={open} onClose={onClose} maxWidth="32rem" width="100%" ariaLabel={t('chat.msg.historyTitle')}>
      <div className="modal-header">
        <h2 className="modal-title">{t('chat.msg.historyTitle')}</h2>
        <button type="button" className="modal-close-btn" onClick={onClose} aria-label={t('common.close')}>×</button>
      </div>
      <div className="modal-content min-w-0">
        {isLoading ? (
          <div className="flex flex-col gap-2 py-2">
            <Skeleton variant="rectangular" height={48} />
            <Skeleton variant="rectangular" height={48} />
          </div>
        ) : error || !data ? (
          <div className="alert alert-danger">
            <XCircle size={16} />
            <div>
              <div>{t('chat.msg.historyLoadFailed')}</div>
              {error && <div className="alert-description text-xs">{translateApiError(error, t)}</div>}
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3 min-w-0">
            {/* The message as it stands: sender + sent time, then its text (for an
                unsent one: what it said, under who unsent it and when). */}
            <div className="flex flex-col gap-1.5 min-w-0 bg-surface border border-line rounded-lg p-3">
              <div className="text-xs text-subtle">
                {t('chat.msg.historySent', { name: data.sender_name ?? '—' })}
                {' · '}
                <DateTime value={data.created_at} showTime />
              </div>
              {data.is_unsent && (
                <IconText startIcon={<Ban />} className="text-xs text-danger-fg">
                  {t('chat.msg.unsentBy', { name: data.unsent_by_name ?? '—' })}
                  {' · '}
                  <DateTime value={data.unsent_at} showTime />
                </IconText>
              )}
              <div className="text-[11px] uppercase tracking-wide text-subtle">
                {data.is_unsent ? t('chat.msg.historyOriginal') : t('chat.msg.historyNow')}
              </div>
              {data.message_type === 'IMAGE' && shown && <HistoryImage message={shown} onOpenImage={onOpenImage} />}
              <TextBlock text={data.current_text} />
            </div>

            {data.revisions.length === 0 ? (
              <div className="text-sm text-subtle">{t('chat.msg.historyEmpty')}</div>
            ) : (
              <ol className="flex flex-col border-t border-line min-w-0">
                {data.revisions.map((rev, i) => (
                  <RevisionRow key={rev.rev_no} rev={rev} isLast={i === data.revisions.length - 1} />
                ))}
              </ol>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

function RevisionRow({ rev, isLast }: { rev: ChatMessageRevision; isLast: boolean }) {
  const { t } = useTranslation();
  const name = rev.actor_name ?? '—';
  const isEdit = rev.kind === 'EDIT';
  return (
    <li className={`flex items-start gap-2 py-2.5 min-w-0 ${!isLast ? 'border-b border-line' : ''}`}>
      <div className="shrink-0 w-7 h-7 rounded-full bg-surface-soft text-subtle flex items-center justify-center mt-0.5">
        {isEdit ? <Pencil size={14} /> : <Ban size={14} />}
      </div>
      <div className="min-w-0 flex-1 flex flex-col gap-1">
        <div className="text-sm">
          <span>{isEdit ? t('chat.msg.historyEdit', { name }) : t('chat.msg.historyUnsend', { name })}</span>
          <span className="text-[11px] text-subtle ml-2 tabular-nums"><DateTime value={rev.created_at} showTime /></span>
        </div>
        {isEdit && (
          <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-1 text-xs">
            <span className="text-subtle">{t('chat.msg.historyBefore')}</span>
            <TextBlock text={rev.old_text} />
            <span className="text-subtle">{t('chat.msg.historyAfter')}</span>
            <TextBlock text={rev.new_text} />
          </div>
        )}
      </div>
    </li>
  );
}

function TextBlock({ text }: { text: string | null }) {
  const { t } = useTranslation();
  if (!text) return <span className="text-sm text-subtle italic">{t('chat.msg.historyNoText')}</span>;
  return <span className="text-sm whitespace-pre-wrap break-words min-w-0">{text}</span>;
}

/** An unsent photo is still served by the view (WO §3.4): a thumbnail from the
 *  row, pressed = the chat's own full-size viewer (it stacks above this modal). */
function HistoryImage({ message, onOpenImage }: { message: ChatMessage; onOpenImage: (key: string) => void }) {
  const { t } = useTranslation();
  const fullKey = message.media_url ? normalizeKey(message.media_url) : null;
  const thumbKey = message.media_url_sm ? normalizeKey(message.media_url_sm) : fullKey;
  const { url } = useMediaUrl(thumbKey);
  if (!fullKey) return null;
  return (
    <button
      type="button"
      onClick={() => onOpenImage(fullKey)}
      className="block self-start bg-transparent p-0 border-none cursor-zoom-in"
      aria-label={t('common.zoomImage')}
      title={t('common.zoomImage')}
    >
      {url ? (
        <img src={url} alt={t('chat.imageMessage')} className="block max-w-[160px] max-h-[160px] w-auto h-auto rounded-lg border border-line object-contain" />
      ) : (
        <Skeleton variant="rectangular" width={120} height={120} />
      )}
    </button>
  );
}
