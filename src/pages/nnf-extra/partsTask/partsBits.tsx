// Pieces the asset page's อะไหล่ tab and the parts-change queue print the same
// way: a part's name and value, one change (old → new and the window it
// happened in), who held the device at both ends, the notes, and the note +
// acknowledge bar. Every value comes from the backend; these put it into words.

import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Badge, Button, CollapsiblePanel, IconText, TextArea, useSnackbarContext } from 'tsp-form';
import { ArrowRight, CheckCheck, CheckCircle, EqualNot, Info, Loader2, MessageSquarePlus, UserRoundX, XCircle } from 'lucide-react';
import { DateTime } from '../../../components/DateTime';
import { DetailLine } from '../../../components/DetailLine';
import { EntityCodeLink } from '../../../components/EntityCodeLink';
import { TelLink } from '../../../components/TelLink';
import { ConfirmDialog } from '../../../components/ConfirmDialog';
import { ApiError } from '../../../lib/api';
import { translateApiError } from '../../../lib/apiErrors';
import { getBucketLabel } from '../../inventory/inventoryUtils';
import {
  PARTS_ALREADY_ACKED, partsTaskLog,
  type PartsChange, type PartsHolder, type PartsLogEntry, type PartsLogResult, type PartsPrevHolder, type PartsTask,
} from './partsApi';

type BadgeColor = 'default' | 'primary' | 'secondary' | 'success' | 'danger' | 'warning' | 'info';

/** Colour per reported value. Says nothing about "abnormal" — that word only
 *  ever comes from the backend's `abnormal[]`. */
const VALUE_COLOR: Record<string, BadgeColor> = {
  ok: 'success',
  normal: 'success',
  error: 'danger',
  'non-genuine': 'danger',
  'pending-repair': 'warning',
  'service-recommended': 'warning',
  unknown: 'default',
  unsupported: 'default',
};

export function usePartsText() {
  const { t } = useTranslation();
  const component = (c: string) => t(`partsTask.component.${c}`, { defaultValue: c });
  // Parts and the battery speak different vocabularies (ok vs normal).
  const value = (c: string, v: string | null) => {
    if (v == null) return t('partsTask.valueGone');
    return c === 'Battery'
      ? t(`partsTask.batteryValue.${v}`, { defaultValue: v })
      : t(`partsTask.partValue.${v}`, { defaultValue: v });
  };
  const disposition = (d: string | null | undefined) =>
    d && d !== 'NONE' && d !== 'UNEXPECTED'
      ? t(`partsTask.disposition.${d}`, { defaultValue: d })
      : t('partsTask.disposition.UNKNOWN');
  return { component, value, disposition };
}

export function ValueBadge({ component, value }: { component: string; value: string | null }) {
  const { value: text } = usePartsText();
  return <Badge size="xs" color={value == null ? 'default' : VALUE_COLOR[value] ?? 'default'}>{text(component, value)}</Badge>;
}

/** "จอ: ปกติ → ไม่ใช่ของแท้" — the first value a device ever sent is not a change. */
export function ChangeLine({ change, isFirst = false, compact = false, large = false }: { change: Pick<PartsChange, 'component' | 'old_value' | 'new_value'>; isFirst?: boolean; compact?: boolean; large?: boolean }) {
  const { t } = useTranslation();
  const { component } = usePartsText();
  const first = isFirst || change.old_value == null;
  return (
    <span className={`inline-flex items-center gap-1.5 flex-wrap ${compact ? 'text-xs' : 'text-sm'}`}>
      <span className={large ? 'text-base font-semibold min-w-20' : 'font-medium'}>{component(change.component)}</span>
      {first ? (
        <>
          <Badge size="xs" color="secondary">{t('partsTask.firstValue')}</Badge>
          <ValueBadge component={change.component} value={change.new_value} />
        </>
      ) : (
        <>
          <ValueBadge component={change.component} value={change.old_value} />
          <ArrowRight size={12} className="text-subtle" />
          <ValueBadge component={change.component} value={change.new_value} />
        </>
      )}
    </span>
  );
}

/** not_before → seen_at: the part was changed somewhere in this window. */
export function ChangeWindow({ notBefore, seenAt }: { notBefore: string | null; seenAt: string }) {
  const { t } = useTranslation();
  return (
    <span className="text-xs text-subtle inline-flex items-center gap-1 flex-wrap">
      <span>{t('partsTask.window')}</span>
      {notBefore ? <DateTime value={notBefore} showTime /> : <span>{t('partsTask.windowUnknownStart')}</span>}
      <ArrowRight size={11} />
      <DateTime value={seenAt} showTime />
    </span>
  );
}

export function TestDataBadge() {
  const { t } = useTranslation();
  return <Badge size="xs" color="secondary">{t('partsTask.testData')}</Badge>;
}

export function SameHolderBadge() {
  const { t } = useTranslation();
  return (
    <Badge size="xs" color="danger" startIcon={<UserRoundX />}>{t('partsTask.holderChanged')}</Badge>
  );
}

function ContractState({ code }: { code: string | null | undefined }) {
  const { t } = useTranslation();
  if (!code) return null;
  return <span className="text-xs text-subtle">{t(`contract.state_${code}`, { defaultValue: code })}</span>;
}

/** Who held the device at the report before and when the new value arrived — the same
 *  compare table as the duplicate-slip check (SlipDupCompareModal): both sides per row, a
 *  row whose two values differ is marked (≠ + warning tint) and the header counts them.
 *  The table holds only what both reports carry (time, contract, customer, where the device
 *  was) — the previous report has nothing else, so a "—" there would read as a change. The
 *  time always differs and is not marked. "No contract" / "no customer" are values: a
 *  contract on one side and none on the other differs. What only the new report knows
 *  (phone, contract state, day, instalments, overdue, custodian) is listed under the table.
 *  Snapshots both — never swapped for the device's contract today. */
interface HolderRow { key: string; label: string; a: ReactNode; b: ReactNode; cmpA?: unknown; cmpB?: unknown }
const HOLDER_COLS = 'grid grid-cols-[7rem_minmax(0,1fr)_minmax(0,1fr)]';

export function HolderBlock({ holder, prev, foundAt }: { holder: PartsHolder; prev: PartsPrevHolder | null; foundAt?: string | null }) {
  const { t } = useTranslation();
  const { disposition } = usePartsText();
  const c = holder.contract;
  const bucket = holder.bucket && getBucketLabel(holder.bucket, t) !== disposition(holder.disposition) ? getBucketLabel(holder.bucket, t) : null;
  const rows: HolderRow[] = [
    { key: 'at', label: t('partsTask.h.at'),
      a: prev?.at ? <DateTime value={prev.at} showTime /> : null,
      b: foundAt ? <DateTime value={foundAt} showTime /> : null },
    { key: 'contract', label: t('partsTask.h.contract'),
      a: prev ? (prev.contract ? <EntityCodeLink to={`/admin/contracts/search/${prev.contract.id}`} code={prev.contract.code} className="font-mono whitespace-nowrap" stopPropagation /> : t('partsTask.noContract')) : null,
      b: c ? (
        <span className="inline-flex items-center gap-1.5 flex-wrap">
          <EntityCodeLink to={`/admin/contracts/search/${c.id}`} code={c.code} className="font-mono whitespace-nowrap" stopPropagation />
          {c.is_loaner && <Badge size="xs" color="info">{t('partsTask.loaner')}</Badge>}
        </span>
      ) : t('partsTask.noContract'),
      // "no contract" is a value too: a contract on one side and none on the other differs.
      cmpA: prev ? prev.contract?.id ?? 0 : undefined, cmpB: c?.id ?? 0 },
    { key: 'customer', label: t('partsTask.h.customer'),
      a: prev?.customer?.name ?? null, b: holder.customer?.name ?? null,
      cmpA: prev ? prev.customer?.id ?? 0 : undefined, cmpB: holder.customer?.id ?? 0 },
    { key: 'where', label: t('partsTask.h.where'),
      a: prev ? disposition(prev.disposition) : null,
      b: <>{disposition(holder.disposition)}{bucket && <span className="text-xs text-subtle"> ({bucket})</span>}</>,
      cmpA: prev ? prev.disposition ?? '' : undefined, cmpB: holder.disposition ?? '' },
  ];
  // Only the new report knows these.
  const extra: HolderRow[] = [
    { key: 'tel', label: t('partsTask.h.tel'), a: null, b: holder.customer?.tel ? <TelLink tel={holder.customer.tel} /> : null },
    { key: 'state', label: t('partsTask.h.state'), a: null, b: c?.state_then ? (
      <span className="inline-flex items-center gap-x-2 flex-wrap">
        <ContractState code={c.state_then} />
        {c.state_now && c.state_now !== c.state_then && <span className="text-xs text-subtle">{t('partsTask.stateNow')} <ContractState code={c.state_now} /></span>}
      </span>
    ) : null },
    { key: 'day', label: t('partsTask.h.day'), a: null, b: c?.contract_day != null ? t('partsTask.contractDay', { n: c.contract_day }) : null },
    { key: 'paid', label: t('partsTask.h.paid'), a: null, b: c?.paid_count != null && c.total_installments != null ? t('partsTask.paidOf', { paid: c.paid_count, total: c.total_installments }) : null },
    { key: 'overdue', label: t('partsTask.h.overdue'), a: null, b: (c?.overdue_days ?? 0) > 0
      ? <span className="text-danger-fg">{t('partsTask.overdueDays', { n: c?.overdue_days })}</span>
      : c?.overdue_days === 0 ? t('partsTask.notOverdue') : null },
    { key: 'custodian', label: t('partsTask.h.custodian'), a: null, b: holder.custodian_username ?? null },
  ];
  const shown = rows.filter(r => r.a != null || r.b != null || r.cmpB != null);
  const extraShown = extra.filter(r => r.b != null);
  const differs = (r: HolderRow) => r.cmpA != null && r.cmpB != null && r.cmpA !== r.cmpB;
  const diffCount = shown.filter(differs).length;

  return (
    <div className="flex flex-col gap-2">
    <div className="rounded-md border border-line overflow-hidden text-sm" data-testid="parts-holders">
      <div className={`${HOLDER_COLS} bg-surface-hover text-xs text-subtle`}>
        <div className="px-3 py-1" data-testid="parts-holders-diff-count">
          {prev && (diffCount > 0
            ? <span className="inline-flex items-center gap-1 font-medium text-warning-fg"><EqualNot size={12} />{t('slipCompare.diffCount', { count: diffCount })}</span>
            : t('slipCompare.noDiff'))}
        </div>
        <div className="px-3 py-1">{t('partsTask.col.prev')}</div>
        <div className="px-3 py-1">{t('partsTask.col.find')}</div>
      </div>
      {!prev && (
        <div className={`${HOLDER_COLS} border-t border-line`}>
          <div />
          <div className="px-3 py-1 text-subtler">{t('partsTask.prevHolderUnknown')}</div>
          <div />
        </div>
      )}
      {shown.map(r => {
        const diff = differs(r);
        return (
          <div key={r.key} className={`${HOLDER_COLS} items-baseline border-t border-line-subtle ${diff ? 'bg-warning-soft/50' : ''}`}
            data-testid={`parts-holder-${r.key}`} data-differs={diff || undefined}>
            <div className={`px-3 py-1 text-xs flex items-center gap-1 ${diff ? 'text-warning-fg font-medium' : 'text-subtle'}`}>
              {diff && <EqualNot size={12} className="shrink-0" aria-label={t('slipCompare.differs')} />}
              {r.label}
            </div>
            <div className="px-3 py-1 min-w-0 break-words">{r.a ?? <span className="text-subtler">—</span>}</div>
            <div className={`px-3 py-1 min-w-0 break-words ${diff ? 'text-warning-fg font-medium' : ''}`}>{r.b ?? <span className="text-subtler">—</span>}</div>
          </div>
        );
      })}
    </div>
    {extraShown.length > 0 && (
      <div className="flex flex-col gap-1" data-testid="parts-holder-extra">
        <div className="text-xs text-subtle">{t('partsTask.col.find')}</div>
        {extraShown.map(r => <DetailLine key={r.key} label={r.label}>{r.b}</DetailLine>)}
      </div>
    )}
    </div>
  );
}

export function TaskLog({ log }: { log: PartsLogEntry[] }) {
  const { t } = useTranslation();
  if (log.length === 0) return <div className="text-sm text-subtler">{t('partsTask.noNotes')}</div>;
  return (
    <ol className="flex flex-col gap-2 border-l-2 border-line pl-3 ml-1">
      {log.map((l) => (
        <li key={l.log_id} className="flex flex-col gap-0.5">
          <div className="flex items-center gap-2 flex-wrap text-xs text-subtle">
            <Badge size="xs" color={l.action === 'ACK' ? 'success' : 'default'}>{t(`partsTask.action.${l.action}`)}</Badge>
            <DateTime value={l.at} showTime />
            {l.by_username && <span>· {l.by_username}</span>}
          </div>
          {l.note && <div className="text-sm whitespace-pre-wrap">{l.note}</div>}
        </li>
      ))}
    </ol>
  );
}

export function StatusBadge({ task }: { task: Pick<PartsTask, 'status'> }) {
  const { t } = useTranslation();
  return <Badge size="xs" color={task.status === 'OPEN' ? 'warning' : 'success'}>{t(`partsTask.status.${task.status}`)}</Badge>;
}

/** One task: what changed and when, the two holders, the notes. */
export function TaskBody({ task, meta }: { task: PartsTask; meta?: ReactNode }) {
  const { t } = useTranslation();
  const foundAt = task.changes.reduce<string | null>((m, ch) => (m == null || ch.seen_at > m ? ch.seen_at : m), null);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2.5" data-testid="parts-changes">
        {task.changes.map((ch) => (
          <div key={ch.change_id} className="flex flex-col gap-0.5">
            <ChangeLine change={ch} large />
            <ChangeWindow notBefore={ch.not_before} seenAt={ch.seen_at} />
          </div>
        ))}
      </div>
      {meta}
      <HolderBlock holder={task.holder} prev={task.prev_holder} foundAt={foundAt} />
      {task.ack && (
        <IconText className="text-xs text-subtle" startIcon={<CheckCheck className="text-success-fg" />}>
          {t('partsTask.ackedAt')} <DateTime value={task.ack.at} showTime />{task.ack.by_username ? ` · ${task.ack.by_username}` : ''}
        </IconText>
      )}
      <div className="flex flex-col gap-1.5">
        <div className="text-xs font-medium text-subtle">{t('partsTask.notes', { n: task.log?.length ?? task.note.count })}</div>
        <TaskLog log={task.log ?? []} />
      </div>
    </div>
  );
}

const NOTE_MAX = 2000;

/** Note box (always open, so staff can type straight away) + "รับทราบ".
 *  Buttons follow the task's own can_note / can_ack — never a permission check.
 *  Acknowledging cannot be undone, so it asks once; a note typed in the box
 *  goes along with it. Someone else acknowledging first is not an error: the
 *  task is reloaded and the bar says so. */
export function NoteAckBar({
  taskId, canNote, canAck, onSaved, onAlreadyAcked, boxed = false,
}: {
  taskId: number;
  canNote: boolean;
  canAck: boolean;
  onSaved: (res: PartsLogResult, action: 'NOTE' | 'ACK') => void;
  onAlreadyAcked: () => void;
  boxed?: boolean;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { addSnackbar } = useSnackbarContext();
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState<'NOTE' | 'ACK' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [confirmAck, setConfirmAck] = useState(false);

  useEffect(() => { setNote(''); setError(null); setInfo(null); setConfirmAck(false); }, [taskId]);

  if (!canNote && !canAck) return null;

  const trimmed = note.trim();
  const tooLong = trimmed.length > NOTE_MAX;

  const send = async (action: 'NOTE' | 'ACK') => {
    setSaving(action);
    setError(null);
    setInfo(null);
    try {
      const res = await partsTaskLog(taskId, action, canNote && trimmed ? trimmed : null);
      setNote('');
      onSaved(res, action);
      void qc.invalidateQueries({ queryKey: ['nav', 'counters'] });
      addSnackbar({
        message: (
          <div className="alert alert-success">
            <CheckCircle size={16} />
            <span className="alert-description">{t(action === 'ACK' ? 'partsTask.ackSaved' : 'partsTask.noteSaved')}</span>
          </div>
        ),
        type: 'success',
      });
    } catch (err) {
      if (err instanceof ApiError && (err.code ?? '').toUpperCase() === PARTS_ALREADY_ACKED) {
        setInfo(t('partsTask.alreadyAcked'));
        onAlreadyAcked();
      } else {
        setError(err instanceof ApiError ? translateApiError(err, t) : t('common.error'));
      }
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className={`${boxed ? 'rounded-md border border-line px-3 py-3' : 'flex-none border-t border-line px-4 py-3'} flex flex-col gap-2 bg-surface`} data-testid="parts-note-bar">
      {canNote && (
        <TextArea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={t('partsTask.notePlaceholder')}
          rows={2}
          size="sm"
          error={tooLong}
          disabled={saving != null}
        />
      )}
      {tooLong && <div className="text-xs text-danger-fg">{t('partsTask.noteTooLong', { max: NOTE_MAX })}</div>}
      {info && (
        <div className="alert alert-info"><Info size={16} /><span className="alert-description">{info}</span></div>
      )}
      {error && (
        <div className="alert alert-danger"><XCircle size={16} /><span className="alert-description">{error}</span></div>
      )}
      <div className="flex items-center gap-2 justify-end flex-wrap">
        {canNote && (
          <Button
            size="sm"
            variant="outline"
            startIcon={saving === 'NOTE' ? <Loader2 size={14} className="animate-spin" /> : <MessageSquarePlus size={14} />}
            disabled={!trimmed || tooLong || saving != null}
            onClick={() => void send('NOTE')}
            data-testid="parts-save-note"
          >
            {t('partsTask.saveNote')}
          </Button>
        )}
        {canAck && (
          <Button
            size="sm"
            color="primary"
            startIcon={saving === 'ACK' ? <Loader2 size={14} className="animate-spin" /> : <CheckCheck size={14} />}
            disabled={tooLong || saving != null}
            onClick={() => setConfirmAck(true)}
            data-testid="parts-ack"
          >
            {t('partsTask.ack')}
          </Button>
        )}
      </div>
      <ConfirmDialog
        open={confirmAck}
        onClose={() => setConfirmAck(false)}
        onConfirm={() => { setConfirmAck(false); void send('ACK'); }}
        title={t('partsTask.ackConfirmTitle')}
        message={canNote && trimmed ? t('partsTask.ackConfirmBodyWithNote') : t('partsTask.ackConfirmBody')}
        confirmLabel={t('partsTask.ack')}
        color="primary"
        titleIcon={<CheckCheck size={18} />}
        confirmIcon={<CheckCheck size={14} />}
      />
    </div>
  );
}

/** §6 — what the device's own report can and cannot tell. Closed until opened. */
export function AppleLimits() {
  const { t } = useTranslation();
  const items = [1, 2, 3, 4, 5, 6, 7];
  return (
    <CollapsiblePanel
      title={t('partsTask.limits.title')}
      defaultOpen={false}
      className="shrink-0 [--text-title:0.875rem] [--spacing-title-y:0.375rem] [--spacing-title-h:2rem]"
      chevronProps={{ size: 16 }}
    >
      <ol className="list-decimal pl-8 pr-3 py-2 flex flex-col gap-1 text-sm">
        {items.map((n) => <li key={n}>{t(`partsTask.limits.l${n}`)}</li>)}
      </ol>
    </CollapsiblePanel>
  );
}
