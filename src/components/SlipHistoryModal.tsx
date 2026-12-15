// Everything that happened to one slip, oldest first (UI 178 §5,
// fn_payment_submission_log). Asked only when the window opens — never per row
// of a list. The order is the database's: rows with the same time are already
// in the right order, so nothing here sorts them.
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Modal, Button, Badge } from 'tsp-form';
import { ArrowRight } from 'lucide-react';
import { apiClient } from '../lib/api';
import { translateApiError } from '../lib/apiErrors';
import { fmtCurrency } from '../lib/format';
import { DateTime } from './DateTime';
import type { SubmissionRow } from './SubmissionReviewPanel';
import { splitPartLabel } from './SlipSplitModal';

interface LogEntry {
  id: number | null;
  action: string;
  is_derived: boolean;
  old_status: string | null;
  new_status: string | null;
  note: string | null;
  performed_by: number | null;
  performed_by_username: string | null;
  is_system: boolean;
  performed_at: string;
  old_amount: number | null;
  new_amount: number | null;
  ocr_amount: number | null;
  amount: number | null;
  payment_id: number | null;
  bill_code_display: string | null;
}

interface SlipLog {
  submission_id: number;
  code_display: string | null;
  status: string;
  customer_amount: number;
  amount: number;
  amount_adjusted: boolean;
  adjust_count: number;
  entries: LogEntry[];
}

const KNOWN_ACTIONS = new Set([
  'SUBMIT', 'AMOUNT_ADJUST', 'APPROVE', 'REJECT', 'AUTO_REJECT_DUP_SHA256', 'TXREF_TYPED_REPLACED',
  'CANCEL', 'REOPEN', 'RECON_CHECK', 'RECON_UNCHECK', 'PAYOFF_START', 'PAYOFF_DONE', 'PAYOFF_WITHDRAW',
  'PAYMENT_RELINK', 'BILL_CANCELLED_CLOSED_DAY', 'DATA_CORRECTION', 'APPROVE_NOT_PAYOFF',
  // mig 2002: รับแบบแบ่งยอด (PENDING_REVIEW → APPROVED).
  'SPLIT',
]);

const actionColor = (a: string): 'success' | 'danger' | 'warning' | 'info' | 'default' => {
  if (a === 'APPROVE' || a === 'PAYOFF_DONE' || a === 'SPLIT') return 'success';
  if (a === 'REJECT' || a === 'AUTO_REJECT_DUP_SHA256' || a === 'CANCEL') return 'danger';
  if (a === 'AMOUNT_ADJUST' || a === 'APPROVE_NOT_PAYOFF') return 'warning';
  if (a === 'SUBMIT') return 'info';
  return 'default';
};

export function SlipHistoryModal({ open, row: rowProp, onClose }: {
  open: boolean;
  row: SubmissionRow | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const lastRow = useRef<SubmissionRow | null>(rowProp);
  if (rowProp) lastRow.current = rowProp;
  const row = rowProp ?? lastRow.current;

  const { data, isLoading, error } = useQuery({
    queryKey: ['payment-submission-log', row?.id],
    queryFn: () => apiClient.rpc<SlipLog>('fn_payment_submission_log', { p_submission_id: row!.id }),
    enabled: open && !!row,
    staleTime: 0,
  });

  // SUBMIT with nobody = the customer sent it from the app; any other action with
  // nobody = the system did it (178 §5).
  const who = (e: LogEntry) => {
    if (e.performed_by_username) return e.performed_by_username;
    if (e.is_system) return e.action === 'SUBMIT' ? t('slipHistory.byCustomer') : t('slipHistory.bySystem');
    return '—';
  };

  const detail = (e: LogEntry) => {
    switch (e.action) {
      case 'AMOUNT_ADJUST':
        return (
          <div className="flex flex-col gap-0.5">
            <span className="inline-flex items-center gap-1.5 tabular-nums">
              {e.old_amount != null ? fmtCurrency(e.old_amount) : '—'}
              <ArrowRight size={12} className="text-subtle" />
              <span className="font-medium">{e.new_amount != null ? fmtCurrency(e.new_amount) : '—'}</span>
            </span>
            <span className="text-xs text-subtle">
              {e.ocr_amount != null ? `${t('slipHistory.ocrRead')} ${fmtCurrency(e.ocr_amount)}` : t('slipHistory.ocrUnreadable')}
            </span>
          </div>
        );
      // The SPLIT row's note is the database's own summary (codes mixed in) — never
      // shown; the parts come from the slip's split_parts instead (§A8).
      case 'SPLIT': {
        const parts = row?.split_parts ?? [];
        return (
          <div className="flex flex-col gap-0.5" data-testid="slip-history-split">
            {e.amount != null && <span className="tabular-nums">{fmtCurrency(e.amount)}</span>}
            {parts.map(p => (
              <span key={p.bill_id} className="text-xs tabular-nums">
                {splitPartLabel(p.kind, t)} {fmtCurrency(p.amount)}
                <span className="text-subtle"> · {p.bill_code}</span>
                {p.bill_status !== 'PAID' && (
                  <span className="text-subtle"> · {t(`paymentSubmissions.billStatus_${p.bill_status}`, { defaultValue: p.bill_status })}</span>
                )}
                {p.is_cancelled && (
                  <span className="text-danger-fg"> · {p.cancelled_by_code ? t('slipSplit.cancelledBy', { code: p.cancelled_by_code }) : t('slipSplit.cancelled')}</span>
                )}
              </span>
            ))}
          </div>
        );
      }
      case 'APPROVE':
        return (
          <span className="tabular-nums">
            {e.amount != null ? fmtCurrency(e.amount) : '—'}
            {e.bill_code_display && <span className="text-subtle"> · {e.bill_code_display}</span>}
          </span>
        );
      default:
        return null;
    }
  };

  const shownAmount = data?.amount ?? row?.amount ?? 0;
  const adjusted = data?.amount_adjusted ?? row?.amount_adjusted ?? false;
  const typed = data?.customer_amount ?? row?.customer_amount ?? null;

  return (
    <Modal open={open} onClose={onClose} maxWidth="34rem" width="100%" ariaLabel={t('slipHistory.title')}>
      <div className="flex flex-col overflow-hidden" style={{ maxHeight: '90dvh' }}>
        <div className="modal-header">
          <h2 className="modal-title">{t('slipHistory.title')}</h2>
          <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="modal-content min-w-0">
          {row && (
            <div className="px-3 py-2.5 rounded-md bg-surface border border-line text-sm mb-3">
              <div className="flex items-baseline gap-2 min-w-0">
                <span className="font-semibold truncate">{row.code_display ?? `#${row.id}`}</span>
                <span className="flex-1" />
                <span className="font-medium tabular-nums shrink-0">{fmtCurrency(shownAmount)}</span>
              </div>
              {adjusted && typed != null && (
                <div className="text-xs text-subtle mt-0.5 text-right tabular-nums">
                  {t('slipAdjust.customerTyped', { amount: fmtCurrency(typed) })}
                </div>
              )}
            </div>
          )}
          {isLoading ? (
            <div className="space-y-2">
              {[0, 1, 2].map(i => <div key={i} className="h-12 rounded-md bg-surface-soft animate-pulse" />)}
            </div>
          ) : error ? (
            <div className="alert alert-danger"><div className="alert-description text-xs">{translateApiError(error, t)}</div></div>
          ) : (data?.entries ?? []).length === 0 ? (
            <div className="text-sm text-subtle">{t('slipHistory.empty')}</div>
          ) : (
            <ol className="flex flex-col" data-testid="slip-history-list">
              {/* id is null on derived rows — the position is the key (178 §5). */}
              {data!.entries.map((e, i) => (
                <li key={i} className="py-2.5 border-b border-line last:border-b-0 text-sm">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex flex-col gap-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge size="sm" color={actionColor(e.action)}>
                          {KNOWN_ACTIONS.has(e.action) ? t(`slipHistory.action_${e.action}`) : e.action}
                        </Badge>
                        <span className="text-xs text-subtle">{who(e)}</span>
                      </div>
                      {detail(e)}
                      {/* APPROVE_NOT_PAYOFF (mig 1930): the note already reads "รับเป็นค่างวด (ไม่ปิดจบ) · …
                          เหตุผล: …" — shown as sent, with no label in front. */}
                      {e.note && e.action === 'APPROVE_NOT_PAYOFF' && (
                        <div className="text-xs break-words">{e.note}</div>
                      )}
                      {e.note && e.action !== 'APPROVE_NOT_PAYOFF' && e.action !== 'SPLIT' && (
                        <div className="text-xs">
                          <span className="text-subtle">{e.action === 'REJECT' ? t('paymentSubmissions.rejectReason') : t('slipHistory.reason')}: </span>
                          <span className="break-words">{e.note}</span>
                        </div>
                      )}
                    </div>
                    <span className="text-xs text-subtle shrink-0 tabular-nums"><DateTime value={e.performed_at} showTime /></span>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
        <div className="modal-footer">
          <Button variant="ghost" size="sm" onClick={onClose}>{t('common.close')}</Button>
        </div>
      </div>
    </Modal>
  );
}
