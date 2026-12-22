import type { TFunction } from 'i18next';
import { Badge, Tooltip } from 'tsp-form';
import { Image as ImageIcon, Pin } from 'lucide-react';
import { formatSmart } from '../../lib/format';
import { ChatCollectorName, ChatOverdueLine, ChatSituationFlag } from './ChatSituationFlag';
import { ChatPromiseLine, promiseText } from './ChatAppointment';
import { chatStatusBadgeColor, contractStateBadgeColor, contractStateLabel } from './chatStatus';
import type { ChatInboxRow } from './chatTypes';
import { DunningZoneMark } from '../../components/dunningZone/DunningZoneMark';
import { HomePin } from '../../components/homePin/HomePin';

// An emoji, with its skin tone, variation selector and ZWJ joins.
const EMOJI_RUN = /(\p{Extended_Pictographic}(?:️|[\u{1F3FB}-\u{1F3FF}]|‍\p{Extended_Pictographic})*)/u;

/** The message preview with each emoji a size down: at the line's own size an
 *  emoji glyph is taller than the Thai words and reached the line above
 *  (Ton 2026-12-14, iPad). */
function withSmallEmoji(text: string) {
  const parts = text.split(EMOJI_RUN);
  if (parts.length === 1) return text;
  return parts.map((p, i) => (i % 2 === 1 ? <span key={i} className="emoji-inline">{p}</span> : p));
}

interface Props {
  row: ChatInboxRow;
  selected: boolean;
  onSelect: () => void;
  /** Branch label — only meaningful for multi-branch users (company/holding). */
  showBranch: boolean;
  lang: string;
  t: TFunction;
  /** Drops the code/badge cluster and the pinned note. The dock's rail is far
   *  narrower than the page's, and the full cluster wraps to three lines there. */
  compact?: boolean;
}

/**
 * One row of the chat inbox. Shared by the full chat page and the floating
 * dock so the two lists can't drift apart — a row means the same thing and
 * carries the same signals wherever it appears.
 */
export function ChatListRow({ row, selected, onSelect, showBranch, lang, t, compact }: Props) {
  const isImage = row.last_message_type === 'IMAGE';

  // A div acting as the button: the situation flag inside is a real button of its
  // own (it opens the detail box), and a <button> can't contain another.
  return (
    <div
      role="button"
      tabIndex={0}
      className={`text-left px-3 pt-1.5 pb-2.5 border-b border-line cursor-pointer transition-colors ${
        selected ? 'bg-primary-soft' : 'hover:bg-surface-hover'
      }`}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(); }
      }}
    >
      <div className="flex items-baseline justify-between gap-2 min-w-0">
        <div className="flex items-center gap-1 min-w-0">
          {/* Customer situation flag — every row, green included (owner 11-11).
              A never-chatted search hit has no view row, so no situation to show. */}
          {!row.is_stub && <ChatSituationFlag row={row} t={t} />}
          <HomePin contractId={row.contract_id} known={row.home_known} canView={row.can_view_location} className="text-sm font-medium min-w-0">
            {row.customer_name ?? '—'}
          </HomePin>
        </div>
        {/* Timestamp and unread count sit on ONE line — stacking them cost the
            row an extra line, so unread threads were taller than read ones and
            the list jumped as counts cleared. The count goes before the time, so every
            row's time stays on the right edge (Ton 2026-12-16). */}
        <div className="flex items-baseline gap-1.5 shrink-0">
          {row.unread_count > 0 && (
            <Badge size="xs" color="warning">{row.unread_count}</Badge>
          )}
          <span className="text-[11px] text-subtle tabular-nums">
            {formatSmart(row.last_message_at, lang)}
          </span>
        </div>
      </div>
      {/* No "ยังไม่ได้ตอบ" badge here: it repeated the room's own status "รอตอบ" and
          could contradict it (owner 11-09, NOTICE remove_chat_awaiting_reply_badge).
          The room's status badge is the one answer to "is someone waiting".
          One flex-wrap cluster: code + all badges flow to a second line when the
          rail is too narrow to fit them on one row, instead of overlapping. */}
      <div className="flex items-baseline flex-wrap gap-x-2 gap-y-1 mt-0.5">
        <div className="flex items-center gap-1 min-w-0 max-w-full">
          <div className="entity-code text-xs text-subtle truncate min-w-0">
            {row.contract_code_display}
          </div>
          {/* With the repo / legal team (WO 1988): the mark tells whoever answers that the
              collectors no longer follow this contract. The room stays open. */}
          <DunningZoneMark row={row} size={16} />
        </div>
        {/* Branch as coloured text, not a badge: it's a name, not a status, and the
            colour keeps it apart from the grey contract code beside it (Ton 2026-12-16). */}
        {!compact && showBranch && row.branch_name && (
          <span className="text-xs text-info-fg truncate min-w-0">{row.branch_name}</span>
        )}
        {/* Contract-state badge — only when not ACTIVE, so normal rooms stay
            uncluttered (BE §3). */}
        {row.contract_state && row.contract_state !== 'ACTIVE' && (
          <Badge size="xs" color={contractStateBadgeColor(row.contract_state)}>
            {contractStateLabel(row.contract_state, t)}
          </Badge>
        )}
        {row.chat_status && (
          <Badge size="xs" color={chatStatusBadgeColor(row.chat_status)}>
            {t(`chat.status.${row.chat_status}`)}
          </Badge>
        )}
        {/* Who holds the contract as collector — every held row, so staff know who
            to hand money questions to. Flag colour when not green; muted on a green
            row, where the job is just still with them after payment (owner 11-11). */}
        <ChatCollectorName row={row} className="text-[11px]" />
        {/* Search hit that has never been chatted. Says so plainly so the row
            doesn't read as an empty conversation. */}
        {row.is_stub && (
          <Badge size="xs" color="default">{t('chat.noChatYet')}</Badge>
        )}
      </div>

      {/* What is owed, on the row itself so staff can scan the list without
          opening each flag (owner 11-15, UI 66 §5b) — and, on the same line, the
          payment promise ("นัดอีก 3 วัน" / "เลยนัด 2 วัน", mig 1853). Money facts
          read together; a narrow rail wraps the promise under the amount. */}
      {(row.is_overdue === true || promiseText(row, t)) && (
        <div className="text-[11px] mt-0.5 flex items-center flex-wrap gap-x-2 gap-y-0.5 min-w-0">
          {row.is_overdue === true && <span className="truncate min-w-0"><ChatOverdueLine row={row} t={t} /></span>}
          <ChatPromiseLine row={row} t={t} />
        </div>
      )}

      {/* 4px taken from the row's top padding and given to the gap above the
          message preview (Ton 2026-12-16): the top looked empty, the preview cramped. */}
      <div className="text-xs text-subtle truncate mt-1.5">
        {row.is_stub ? (
          <span className="text-subtler">{t('chat.startConversation')}</span>
        ) : isImage ? (
          <span className="inline-flex items-center gap-1">
            <ImageIcon size={12} /> {t('chat.imageMessage')}
          </span>
        ) : (
          withSmallEmoji(row.last_message_text ?? '')
        )}
      </div>

      {!compact && row.pinned_note && (
        <Tooltip content={row.pinned_note} placement="bottom">
          <div className="flex items-center gap-1 text-[11px] text-subtle mt-1 min-w-0">
            <Pin size={11} className="shrink-0 text-warning" />
            <span className="truncate">{row.pinned_note}</span>
          </div>
        </Tooltip>
      )}
    </div>
  );
}
