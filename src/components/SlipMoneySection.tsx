// "The money of this slip" on the slip page (work order 2110): the short mark in the list
// (SlipMoneyBadge) and the card in the review panel (SlipMoneySection) with both sides'
// values, the notice in full, and the buttons to search, link and unlink.
//
// Evidence for the reviewer only. It never approves a slip, never blocks a button, and "no
// notice yet" is a quiet line: the phone may have missed one, so it does not mean no money.
import type { MouseEvent, ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Badge, Button, IconText } from 'tsp-form';
import {
  Link2, Loader2, MessageSquareText, MessagesSquare, Search, ShieldCheck, Smartphone, Unlink,
} from 'lucide-react';
import { DateTime } from './DateTime';
import { EntityCodeLink } from './EntityCodeLink';
import { NoticeText, SlipMoneyChecks, SlipMoneyReadValues } from './SlipMoneyChecks';
import {
  SLIP_PAYMENT_TABLE, slipPagePath, useSlipStatus,
  type SlipMoneyLinkedNotice, type SlipMoneyNotice, type SlipMoneyRow,
} from '../lib/slipMoney';

type MarkColor = 'success' | 'info' | 'warning' | 'danger' | 'default';

const FOUND_COLOR: Record<string, MarkColor> = {
  NAME_DIFF: 'danger',
  NAME_OTHER_LANGUAGE: 'warning',
  NAME_UNREAD: 'warning',
  TAKEN_APART: 'default',
  NOT_LINKED_YET: 'default',
};

/** The short words of a result, the same in the list and as the card's title. null = the
 *  list says nothing (no notice yet, unreadable, a duplicate has its own tag). */
function moneyMark(row: SlipMoneyRow, t: TFunction): { label: string; color: MarkColor; icon: ReactNode } | null {
  switch (row.result) {
    case 'VERIFIED': return { label: t('slipMoney.verifiedBy', { name: row.confirm_name }), color: 'success', icon: <ShieldCheck /> };
    case 'LINKED': return { label: t('slipMoney.linked'), color: 'info', icon: <Link2 /> };
    case 'FOUND': return {
      label: t(`slipMoney.found_${row.why}`, { defaultValue: t('slipMoney.found_NOT_LINKED_YET') }),
      color: FOUND_COLOR[row.why ?? ''] ?? 'default',
      icon: <MessageSquareText />,
    };
    case 'MANY': return { label: t('slipMoney.many'), color: 'warning', icon: <MessagesSquare /> };
    case 'USED': return { label: t('slipMoney.used'), color: 'warning', icon: <Link2 /> };
    case 'PHONE_SILENT': return { label: t('slipMoney.phoneSilent'), color: 'default', icon: <Smartphone /> };
    case 'READING': return { label: t('slipMoney.reading'), color: 'default', icon: <Loader2 className="animate-spin" /> };
    default: return null;
  }
}

export function SlipMoneyBadge({ money }: { money: SlipMoneyRow | null | undefined }) {
  const { t } = useTranslation();
  const mark = money ? moneyMark(money, t) : null;
  if (!mark) return null;
  return (
    <Badge size="xs" color={mark.color} startIcon={mark.icon} data-testid="slip-money-badge" data-result={money!.result}>
      {mark.label}
    </Badge>
  );
}

const TITLE_COLOR: Record<MarkColor, string> = {
  success: 'text-success-fg',
  info: 'text-info-fg',
  warning: 'text-warning-fg',
  danger: 'text-danger-fg',
  default: '',
};

/** What a button of the card asks the window (SlipMoneyModal) to do. */
export type SlipMoneyAction =
  | { kind: 'search' }
  | { kind: 'link'; notice: SlipMoneyNotice }
  | { kind: 'unlink'; notice: SlipMoneyLinkedNotice };

export function SlipMoneySection({ money, onAction, onOpenSlip }: {
  money: SlipMoneyRow;
  onAction: (action: SlipMoneyAction) => void;
  /** A plain click on another slip's code; ctrl / middle click opens a new tab by itself. */
  onOpenSlip: (to: string) => void;
}) {
  const { t } = useTranslation();
  const name = money.confirm_name;
  const mark = moneyMark(money, t);
  const { message, candidates = [], used_by: usedBy } = money;
  const usedSlip = usedBy ? <UsedByCode usedBy={usedBy} onOpenSlip={onOpenSlip} /> : null;

  const title: ReactNode = (() => {
    switch (money.result) {
      case 'DUPLICATE': return <Trans i18nKey="slipMoney.duplicateOf" components={{ doc: usedSlip ?? <span /> }} />;
      case 'NOT_FOUND': return t('slipMoney.notFound', { name });
      case 'UNREAD': return t(`slipMoney.unread_${money.why}`, { defaultValue: t('slipMoney.unread_BOTH_UNREAD') });
      default: return mark
        ? <IconText className={TITLE_COLOR[mark.color]} startIcon={mark.icon}>{mark.label}</IconText>
        : null;
    }
  })();

  const lastMessage = money.phone_last_message_at
    ? <DateTime className="text-fg" value={money.phone_last_message_at} showTime />
    : null;
  const line: ReactNode = (() => {
    switch (money.result) {
      case 'VERIFIED':
      case 'LINKED':
        return message?.linked_by_name
          ? <>{t('slipMoney.linkedBy', { name: message.linked_by_name })} · <DateTime className="text-fg" value={message.linked_at} showTime /></>
          : null;
      case 'FOUND': return money.why === 'TAKEN_APART' ? t('slipMoney.takenApart') : null;
      case 'MANY': return t('slipMoney.manyHint');
      case 'USED': return <Trans i18nKey="slipMoney.usedBy" components={{ doc: usedSlip ?? <span /> }} />;
      case 'NOT_FOUND': return lastMessage && <Trans i18nKey="slipMoney.lastMessage" components={{ at: lastMessage }} />;
      case 'PHONE_SILENT': return lastMessage
        ? <Trans i18nKey="slipMoney.silentSince" components={{ at: lastMessage }} />
        : t('slipMoney.silentNever');
      default: return null;
    }
  })();

  const linkButton = (notice: SlipMoneyNotice) => (
    <Button
      size="sm" color="primary" startIcon={<Link2 />}
      onClick={() => onAction({ kind: 'link', notice })}
      data-testid="slip-money-link"
    >
      {t('slipMoney.linkThis')}
    </Button>
  );

  return (
    <div className="rounded-lg border border-line bg-surface p-3 flex flex-col gap-2.5" data-testid="slip-money-section" data-result={money.result}>
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <div className="flex-1 min-w-[12rem]">
          <div className="text-sm font-medium">{title}</div>
          {line && <div className="text-xs text-subtle mt-0.5">{line}</div>}
        </div>
        {money.can_link && (
          <div className="flex flex-wrap items-center gap-2 ml-auto">
            {message ? (
              <Button
                size="sm" variant="outline" color="danger" startIcon={<Unlink />}
                onClick={() => onAction({ kind: 'unlink', notice: message })}
                data-testid="slip-money-unlink"
              >
                {t('slipMoney.unlink')}
              </Button>
            ) : (
              <>
                <Button size="sm" variant="outline" startIcon={<Search />} onClick={() => onAction({ kind: 'search' })} data-testid="slip-money-search">
                  {t('slipMoney.search')}
                </Button>
                {money.result === 'FOUND' && candidates[0] && linkButton(candidates[0])}
              </>
            )}
          </div>
        )}
      </div>

      {message ? (
        <>
          <SlipMoneyChecks checks={message.checks} confirmName={name} />
          <NoticeText text={message.sms_text} />
        </>
      ) : candidates.length > 0 ? (
        candidates.map((c, i) => (
          <div
            key={c.sms_message_id}
            className={`flex flex-col gap-2.5 ${i > 0 ? 'border-t border-line pt-2.5' : ''}`}
            data-testid="slip-money-candidate"
          >
            <SlipMoneyChecks checks={c.checks} confirmName={name} />
            <NoticeText text={c.sms_text} />
            {money.result === 'MANY' && money.can_link && <div className="flex justify-end">{linkButton(c)}</div>}
          </div>
        ))
      ) : money.result !== 'READING' ? (
        <SlipMoneyReadValues slip={money.slip} />
      ) : null}
    </div>
  );
}

/** The document that holds the notice (or the slip this one repeats): a link when it is a slip. */
function UsedByCode({ usedBy, onOpenSlip }: {
  usedBy: NonNullable<SlipMoneyRow['used_by']>;
  onOpenSlip: (to: string) => void;
}) {
  const isSlip = usedBy.payment_table === SLIP_PAYMENT_TABLE;
  // Which tab of the slip page holds it: only its own row knows.
  const status = useSlipStatus(isSlip ? usedBy.payment_id : null);
  if (!isSlip) return <span className="entity-code text-fg">{usedBy.doc_code}</span>;
  const to = slipPagePath(usedBy.payment_id, usedBy.doc_code, status);
  // On the slip page a plain click goes through the host, which asks about an unsaved
  // note first. In the chat window the link opens a new tab, so it is left alone.
  const onPlainClick = (e: MouseEvent) => {
    const link = (e.target as Element).closest('a');
    if (!link || link.target === '_blank' || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    onOpenSlip(to);
  };
  return <span onClickCapture={onPlainClick}><EntityCodeLink to={to} code={usedBy.doc_code} /></span>;
}
