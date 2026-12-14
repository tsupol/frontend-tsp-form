import { useTranslation } from 'react-i18next';
import { Badge, Button, IconText, Select, TextArea } from 'tsp-form';
import { Link } from 'react-router-dom';
import { Ban, Check, ExternalLink, ShieldAlert } from 'lucide-react';
import { fmtCurrency } from '../../lib/format';
import { DateTime } from '../../components/DateTime';
import { useReasonOptions } from '../customers/BlacklistModals';

/* ─────────────────────────────────────────────────────────────────────────────
   "นำลูกค้าคนนี้เข้า blacklist ไหม" — asked on the terminate step, before the
   terminate button, when the chosen reason's `asks_blacklist` is true (today:
   REPOSSESSED_CLOSED). mig 1832, UI_FEEDBACK/2026-11-30_IMPLEMENT_terminate_repossessed_blacklist_1832.md.
   - Two buttons side by side, nothing picked in advance (the system suggests,
     a person decides).
   - "เข้า" → blacklist reason (the reason's default picked, changeable) + a
     note of at least `blacklist_note_min_length` characters after trimming.
   - The answer travels with fn_contract_terminate in ONE call. ⛔ never
     fn_blacklist_add on its own.
   ──────────────────────────────────────────────────────────────────────────── */

export interface TerminateOptions {
  contract_id: number;
  contract_code: string;
  state: string;
  customer: {
    customer_id: number;
    customer_name: string;
    id_number_masked: string | null;
    overdue_count: number;
    overdue_amount: number;
  } | null;
  is_blacklisted: boolean;
  blacklist_entries: {
    blacklist_type: 'AUTO' | 'MANUAL' | string;
    reason_code: string | null;
    reason: string | null;
    created_at: string;
  }[];
  blacklist_decisions: string[];
  blacklist_note_min_length: number;
  /** Top-level copies of the one reason's answer — sent by the damage-settled
   *  close preview's `blacklist_options` (mig 2005); the reason row is the source. */
  asks_blacklist?: boolean;
  default_blacklist_reason?: string | null;
  reasons: {
    code: string;
    requires_note: boolean;
    asks_blacklist: boolean;
    default_blacklist_reason: string | null;
  }[];
}

export type BlacklistDecision = 'ADD' | 'SKIP';

export function TerminateBlacklistQuestion({
  options, mode, decision, onDecision, reasonCode, onReasonCode, note, onNote, disabled,
}: {
  options: TerminateOptions;
  /** 'ask' = the question · 'already' = the customer is on the blacklist already. */
  mode: 'ask' | 'already';
  decision: BlacklistDecision | null;
  onDecision: (d: BlacklistDecision) => void;
  reasonCode: string | null;
  onReasonCode: (c: string | null) => void;
  note: string;
  onNote: (v: string) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const reasonOptions = useReasonOptions('ADD');
  const c = options.customer;
  const min = options.blacklist_note_min_length;
  const noteLen = note.trim().length;

  const customerBox = c && (
    <div className="flex flex-col gap-0.5 text-sm">
      <div className="font-medium">{c.customer_name}</div>
      {c.id_number_masked && <div className="text-xs text-subtle font-mono">{c.id_number_masked}</div>}
      <div className="text-xs text-subtle">
        {c.overdue_count > 0
          ? t('contract.terminateBlacklist.overdue', { n: c.overdue_count, amount: fmtCurrency(c.overdue_amount) })
          : t('contract.terminateBlacklist.noOverdue')}
      </div>
    </div>
  );

  if (mode === 'already') {
    return (
      <div className="px-3 py-2.5 rounded-md bg-surface border border-line flex flex-col gap-2" data-testid="terminate-blacklist-already">
        <div className="flex items-center justify-between gap-2">
          {customerBox}
          <Badge size="sm" color="danger" startIcon={<Ban />}>{t('contract.terminateBlacklist.alreadyBadge')}</Badge>
        </div>
        <div className="text-xs text-subtle">{t('contract.terminateBlacklist.already')}</div>
        {options.blacklist_entries.map((e, i) => (
          <div key={i} className="text-xs text-subtle">
            {t(`contract.terminateBlacklist.type_${e.blacklist_type}`, { defaultValue: e.blacklist_type })}
            {e.reason ? ` · ${e.reason}` : ''} · <DateTime value={e.created_at} />
          </div>
        ))}
        {/* New tab: the terminate box (reason, PIN) stays as filled in. The
            customer page lists the entries and lifts them, by the viewer's rights. */}
        {c && (
          <Link
            to={`/admin/customers/${c.customer_id}`}
            target="_blank"
            rel="noopener"
            className="self-start text-sm text-primary-fg hover:underline"
            data-testid="terminate-blacklist-manage"
          >
            <IconText endIcon={<ExternalLink />}>{t('contract.terminateBlacklist.manage')}</IconText>
          </Link>
        )}
      </div>
    );
  }

  return (
    <div className="px-3 py-2.5 rounded-md bg-warning-soft border border-warning-border flex flex-col gap-3" data-testid="terminate-blacklist-question">
      <div className="flex items-center gap-2 font-medium text-sm">
        <ShieldAlert size={16} className="text-warning-fg shrink-0" />
        <span>{t('contract.terminateBlacklist.question')} *</span>
      </div>
      {customerBox}
      <div className="grid grid-cols-2 gap-2">
        <Button
          size="sm"
          color={decision === 'ADD' ? 'danger' : 'default'}
          variant={decision === 'ADD' ? 'solid' : 'outline'}
          startIcon={decision === 'ADD' ? <Check /> : <Ban />}
          onClick={() => onDecision('ADD')}
          disabled={disabled}
          data-action="blacklist-ADD"
          aria-pressed={decision === 'ADD'}
        >
          {t('contract.terminateBlacklist.add')}
        </Button>
        <Button
          size="sm"
          color={decision === 'SKIP' ? 'primary' : 'default'}
          variant={decision === 'SKIP' ? 'solid' : 'outline'}
          startIcon={decision === 'SKIP' ? <Check /> : undefined}
          onClick={() => onDecision('SKIP')}
          disabled={disabled}
          data-action="blacklist-SKIP"
          aria-pressed={decision === 'SKIP'}
        >
          {t('contract.terminateBlacklist.skip')}
        </Button>
      </div>
      {decision === 'ADD' && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col">
            <label className="form-label">{t('contract.terminateBlacklist.reason')} *</label>
            <Select
              options={reasonOptions}
              value={reasonCode}
              onChange={(v) => onReasonCode((v as string) || null)}
              placeholder={t('asset.selectReason')}
              searchable={false}
              disabled={disabled}
              showChevron
            />
          </div>
          <div className="flex flex-col">
            <label className="form-label">{t('contract.terminateBlacklist.note')} *</label>
            <TextArea value={note} onChange={(e) => onNote(e.target.value)} rows={2} className="w-full" disabled={disabled} />
            <div className={`text-xs mt-1 ${noteLen > 0 && noteLen < min ? 'text-danger-fg' : 'text-subtle'}`}>
              {t('contract.terminateBlacklist.noteMin', { n: noteLen, min })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
