import { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Modal, Button, Select, TextArea, Input, Badge } from 'tsp-form';
import { XCircle, Plus, Trash2, ArrowRight, ChevronsRight, Lock } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { CurrencyInput } from '../../components/CurrencyInput';
import { BranchPinInput } from '../../components/BranchPinInput';
import { BranchPaymentAccountField } from '../../components/BranchPaymentAccountField';
import { ActionDoneView } from '../contracts/ActionDoneView';
import { BillDayBlockedNotice } from '../../components/BillDayPreview';
import { useBillDatePreview, useBillDayConfirm } from '../../hooks/useBillDay';
import { billDayDoneRow, type BillDay } from '../../lib/billDay';
import { fmtCurrency } from '../../lib/format';
import { getBucketLabel, getBucketColor } from './inventoryUtils';
import { translateApiError } from '../../lib/apiErrors';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { BankAccountSelect } from '../../components/BankAccountSelect';
import { DateTime } from '../../components/DateTime';
import { useFundSourceAccounts } from '../fund-bills/useFundBills';

// ============================================================================
// Sell-out request actions (branch):
//   • Edit    — update a DRAFT's price / note / supplier (fn_..._update).
//   • Cancel  — withdraw DRAFT / PENDING_APPROVAL / APPROVED. Asset → origin.
//   • Commit  — Screen D: confirm the sale + collect payment (CASH/TRANSFER),
//     total must equal the APPROVED price (frozen — no price field), PIN.
//
// Which buttons show is driven by fn_asset_sell_request_available_actions
// (see useSellRequestActions), NOT by status checks — per BE reply
// 2026-07-12. Spec: UI_SUMMARY/124_ASSET_SELL_OUT_FLOW.md §3.
// ============================================================================

// ── Backend-driven action gating ────────────────────────────────────────────
// The evaluator returns one row per action with its own is_available +
// blocking_reason + require_permission, so gating is self-contained: render a
// button when its action_code is available; never infer from status alone.

export type SellRequestActionCode =
  | 'EDIT' | 'SUBMIT' | 'UPLOAD_PHOTO'
  | 'APPROVE' | 'REJECT' | 'COMMIT' | 'CANCEL'
  // mig 1837: fund requests only — change the price while waiting, approve again.
  | 'REPRICE'
  // mig 1850: fund requests only — attach / remove the buyer's transfer slip.
  | 'UPLOAD_SLIP';

export interface SellRequestAction {
  action_code: SellRequestActionCode;
  rpc_name: string;
  category: string;
  sort_order: number;
  require_pin: boolean;
  require_permission: string | null;
  /** mig 1837: "CREDIT" = the fund's credit team does this step. Display only. */
  require_team?: string | null;
  is_available: boolean;
  blocking_reason: string | null;
}

interface SellRequestActionsData {
  status: string;
  request_id: number;
  /** mig 1837: goes up by one at each reprice (fund requests). */
  approval_round?: number | null;
  /** mig 1850: whether this user may see the buyer's slips. Missing = false.
   *  The only gate for the slip section — never the role or the company type,
   *  and never UPLOAD_SLIP's blocking_reason (status is checked before rights). */
  can_view_slips?: boolean;
  actions: SellRequestAction[];
}

export const sellRequestActionsKey = (requestId: number | null) =>
  ['sell-request-actions', requestId] as const;

/**
 * Query the sell-request action evaluator. `can(code)` returns true only when
 * that action is currently available for this user + request. Drive every
 * draft/lifecycle button off this — never off status.
 */
export function useSellRequestActions(requestId: number | null) {
  const query = useQuery({
    queryKey: sellRequestActionsKey(requestId),
    queryFn: () => apiClient.rpc<SellRequestActionsData>('fn_asset_sell_request_available_actions', {
      p_request_id: requestId,
    }),
    enabled: requestId != null,
    staleTime: 15 * 1000,
  });
  const actions = query.data?.actions ?? [];
  const can = (code: SellRequestActionCode) =>
    actions.some((a) => a.action_code === code && a.is_available);
  const actionOf = (code: SellRequestActionCode) => actions.find((a) => a.action_code === code) ?? null;
  return { ...query, actions, can, actionOf };
}

function translateErr(err: unknown, t: ReturnType<typeof useTranslation>['t']): string {
  if (err instanceof ApiError) {
    return (
      translateApiError(err, t) ||
      err.message
    );
  }
  return err instanceof Error ? err.message : String(err);
}

// ── Cancel (withdraw) request ───────────────────────────────────────────────

export function SellOutCancelModal({
  open, onClose, requestId, code, branchId, onCancelled,
}: {
  open: boolean;
  onClose: () => void;
  requestId: number;
  code: string;
  branchId: number;
  onCancelled: () => void;
}) {
  const { t } = useTranslation();
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) { setNote(''); setError(''); }
  }, [open]);

  const mutation = useMutation({
    mutationFn: () => apiClient.rpc('fn_asset_sell_request_cancel', {
      p_request_id: requestId,
      p_note: note.trim() || null,
      p_branch_id: branchId,
    }),
    onSuccess: () => onCancelled(),
    onError: (err) => setError(translateErr(err, t)),
  });

  return (
    <Modal open={open} onClose={onClose} maxWidth="26rem" width="100%">
      <div className="modal-header">
        <h2 className="modal-title">{t('assetSales.cancelRequest', { defaultValue: 'Withdraw request' })}</h2>
        <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Close">&times;</button>
      </div>
      <div className="modal-content">
        {error && (
          <div className="alert alert-danger mb-4 animate-pop-in"><XCircle size={16} /><span>{error}</span></div>
        )}
        <div className="px-3 py-2.5 rounded-md bg-surface border border-line mb-4">
          <div className="font-medium text-sm">{code}</div>
          <div className="text-xs text-subtle">{t('assetSales.cancelHint', { defaultValue: 'The device returns to its original bucket.' })}</div>
        </div>
        <div className="flex flex-col">
          <label className="form-label">{t('assetSales.cancelReason', { defaultValue: 'Reason (optional)' })}</label>
          <TextArea value={note} onChange={(e) => setNote(e.target.value)} rows={2} className="w-full" />
        </div>
      </div>
      <div className="modal-footer">
        <Button variant="ghost" onClick={onClose} disabled={mutation.isPending}>{t('common.cancel')}</Button>
        <Button color="danger" onClick={() => { setError(''); mutation.mutate(); }} disabled={mutation.isPending}>
          {mutation.isPending ? t('common.loading') : t('assetSales.confirmWithdraw', { defaultValue: 'Withdraw' })}
        </Button>
      </div>
    </Modal>
  );
}

// ── Edit DRAFT — update price / note / supplier ─────────────────────────────
// fn_asset_sell_request_update is a partial update: null = keep, "" = clear
// (note/supplier only), value = set. Price must be > 0. DRAFT only. BE
// recomputes price_snapshot. We send the full current form each time (simplest
// and unambiguous): trimmed strings, "" → clear; price always set.

interface EditDraftInitial {
  proposed_price: number;
  note: string | null;
  supplier_name: string | null;
  supplier_ref: string | null;
}

export function SellOutEditDraftModal({
  open, onClose, requestId, code, branchId, initial, suggestedPrice, onSaved,
}: {
  open: boolean;
  onClose: () => void;
  requestId: number;
  code: string;
  branchId: number;
  initial: EditDraftInitial | null;
  /** Cost/catalog suggested price for the ChevronsRight autofill; null hides it. */
  suggestedPrice: number | null;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const [price, setPrice] = useState('');
  const [note, setNote] = useState('');
  const [supplierName, setSupplierName] = useState('');
  const [supplierRef, setSupplierRef] = useState('');
  const [error, setError] = useState('');
  const [confirmClose, setConfirmClose] = useState(false);

  useEffect(() => {
    if (open && initial) {
      setPrice(String(initial.proposed_price ?? ''));
      setNote(initial.note ?? '');
      setSupplierName(initial.supplier_name ?? '');
      setSupplierRef(initial.supplier_ref ?? '');
      setError('');
      setConfirmClose(false);
    }
  }, [open, initial]);

  const save = useMutation({
    mutationFn: () => apiClient.rpc('fn_asset_sell_request_update', {
      p_request_id: requestId,
      p_proposed_price: Number(price),
      // "" clears; the RPC treats "" as NULL-out for these text fields.
      p_note: note.trim(),
      p_supplier_name: supplierName.trim(),
      p_supplier_ref: supplierRef.trim(),
      p_branch_id: branchId,
    }),
    onSuccess: () => onSaved(),
    onError: (err) => setError(translateErr(err, t)),
  });

  const priceNum = Number(price);
  const canSave = price.trim() !== '' && priceNum > 0 && !save.isPending;

  // Dirty guard — confirm before discarding edits (backdrop / X / Cancel).
  const isDirty = !!initial && (
    price !== String(initial.proposed_price ?? '') ||
    note !== (initial.note ?? '') ||
    supplierName !== (initial.supplier_name ?? '') ||
    supplierRef !== (initial.supplier_ref ?? '')
  );
  const handleClose = () => {
    if (save.isPending) return;
    if (isDirty) { setConfirmClose(true); return; }
    onClose();
  };

  return (
    <>
    <Modal open={open} onClose={handleClose} maxWidth="32rem" width="100%">
      <div className="modal-header">
        <h2 className="modal-title">{t('assetSales.editDraft', { defaultValue: 'Edit draft' })}</h2>
        <button type="button" className="modal-close-btn" onClick={handleClose} aria-label="Close">&times;</button>
      </div>
      <div className="modal-content">
        {error && (
          <div className="alert alert-danger mb-4 animate-pop-in"><XCircle size={16} /><span>{error}</span></div>
        )}
        <div className="px-3 py-2.5 rounded-md bg-surface border border-line mb-4">
          <div className="font-medium text-sm">{code}</div>
        </div>
        <div className="form-grid gap-4">
          <div className="flex flex-col">
            <label className="form-label">{t('sellOut.proposedPrice', { defaultValue: 'Proposed sell price' })} *</label>
            <CurrencyInput
              value={price}
              onChange={setPrice}
              endIcon={suggestedPrice != null && Number(price) !== suggestedPrice ? <ChevronsRight size={14} /> : undefined}
              onEndIconClick={suggestedPrice != null ? () => setPrice(String(suggestedPrice)) : undefined}
              className="w-full"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col">
              <label className="form-label">{t('sellOut.supplierName', { defaultValue: 'Dealer / buyer name' })}</label>
              <Input value={supplierName} onChange={(e) => setSupplierName(e.target.value)} className="w-full" />
            </div>
            <div className="flex flex-col">
              <label className="form-label">{t('sellOut.supplierRef', { defaultValue: 'Reference no.' })}</label>
              <Input value={supplierRef} onChange={(e) => setSupplierRef(e.target.value)} className="w-full" />
            </div>
          </div>
          <div className="flex flex-col">
            <label className="form-label">{t('sellOut.note', { defaultValue: 'Note (reason)' })}</label>
            <TextArea value={note} onChange={(e) => setNote(e.target.value)} rows={2} className="w-full" />
          </div>
        </div>
      </div>
      <div className="modal-footer">
        <Button variant="ghost" onClick={handleClose} disabled={save.isPending}>{t('common.cancel')}</Button>
        <Button color="primary" onClick={() => { setError(''); save.mutate(); }} disabled={!canSave}>
          {save.isPending ? t('common.loading') : t('common.save', { defaultValue: 'Save' })}
        </Button>
      </div>
    </Modal>

    {/* Unsaved-changes guard — sibling, not nested, to keep the shared modal
        context in sync. */}
    <Modal open={confirmClose} onClose={() => setConfirmClose(false)} maxWidth="24rem" width="100%">
      <div className="modal-header"><h2 className="modal-title">{t('common.unsavedChanges')}</h2></div>
      <div className="modal-content"><p>{t('common.unsavedChangesMessage')}</p></div>
      <div className="modal-footer">
        <Button variant="ghost" onClick={() => setConfirmClose(false)}>{t('common.cancel')}</Button>
        <Button color="danger" onClick={() => { setConfirmClose(false); onClose(); }}>{t('common.discard')}</Button>
      </div>
    </Modal>
    </>
  );
}

// ── Commit (Screen D) — confirm sale + collect payment ──────────────────────

type PayMethod = 'CASH' | 'TRANSFER';
interface PaymentRow {
  method: PayMethod;
  amount: string;             // raw
  bank_account_id: number | null;
}

interface CommitResponse {
  bill_id: number;
  bill_code: string;
  bill_type: string;
  total_amount: number;
  asset_id: number;
  sold_bucket: string;
  /** mig 1407: the day the sale bill landed on, and why (fund day close §D2). */
  bill_date?: string;
  bill_day?: BillDay | null;
}

type ViewState = 'form' | 'done';

export function SellOutCommitModal({
  open, onClose, requestId, code, branchId, approvedPrice, onCommitted,
  requirePin = true, fundCompanyId = null,
}: {
  open: boolean;
  onClose: () => void;
  requestId: number;
  code: string;
  branchId: number;
  approvedPrice: number;
  onCommitted: () => void;
  /** COMMIT's `require_pin` (mig 1837): false at a fund — no PIN field, p_pin null. */
  requirePin?: boolean;
  /** The fund's company when the request sits at a fund branch: transfer only,
   *  into one of the fund's company-level PAY accounts. Null = ordinary branch. */
  fundCompanyId?: number | null;
}) {
  const { t, i18n } = useTranslation();
  const [view, setView] = useState<ViewState>('form');
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<CommitResponse | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const isFund = fundCompanyId != null;
  // A fund branch takes no cash (SALE.VALIDATION.FUND_BRANCH_NO_CASH): every
  // row is a transfer into one of the fund's PAY accounts, the usual one first.
  const { accounts: fundAccounts, isLoading: fundAccountsLoading } = useFundSourceAccounts(open && isFund ? fundCompanyId : null);
  const firstMethod: PayMethod = isFund ? 'TRANSFER' : 'CASH';
  const defaultFundAccount = fundAccounts[0]?.id ?? null;

  useEffect(() => {
    if (open) {
      setView('form');
      // Seed one row for the full approved price.
      setPayments([{ method: firstMethod, amount: String(approvedPrice), bank_account_id: null }]);
      setPin('');
      setError('');
      setResult(null);
      setConfirmClose(false);
    }
  }, [open, approvedPrice, firstMethod]);

  // The usual PAY account is picked for every transfer row once the list arrives.
  useEffect(() => {
    if (!isFund || defaultFundAccount == null) return;
    setPayments((prev) => prev.some((p) => p.method === 'TRANSFER' && p.bank_account_id == null)
      ? prev.map((p) => (p.method === 'TRANSFER' && p.bank_account_id == null ? { ...p, bank_account_id: defaultFundAccount } : p))
      : prev);
  }, [isFund, defaultFundAccount, payments]);

  const paidTotal = useMemo(
    () => payments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0),
    [payments],
  );
  const remaining = approvedPrice - paidTotal;
  const balanced = Math.abs(remaining) < 0.005;

  const updatePayment = (idx: number, patch: Partial<PaymentRow>) => {
    setPayments((prev) => prev.map((p, i) => (i === idx ? { ...p, ...patch } : p)));
  };
  const addRow = () => {
    setPayments((prev) => [...prev, { method: firstMethod, amount: remaining > 0 ? String(remaining) : '0', bank_account_id: null }]);
  };
  const removeRow = (idx: number) => {
    setPayments((prev) => prev.filter((_, i) => i !== idx));
  };

  // Every TRANSFER row needs a resolved bank account.
  const transferMissingBank = payments.some((p) => p.method === 'TRANSFER' && p.bank_account_id == null);

  const commitMutation = useMutation({
    mutationFn: () => apiClient.rpc<CommitResponse>('fn_asset_sell_request_commit', {
      p_request_id: requestId,
      // The key must always be sent (no default → 404); null where no PIN is asked.
      p_pin: requirePin ? pin : null,
      p_payments: payments.map((p) => ({
        method: p.method,
        amount: Number(p.amount),
        ...(p.method === 'TRANSFER' ? { bank_account_id: p.bank_account_id } : {}),
      })),
      p_branch_id: branchId,
    }),
    onSuccess: (data) => {
      setResult(data);
      setView('done');
      onCommitted();
    },
    onError: (err) => setError(translateErr(err, t)),
  });

  // Fund day close §D1: once the fund (or branch) has closed today, a sale can
  // wait for tomorrow — the backend says BLOCKED and the button stays off.
  const billDayPreview = useBillDatePreview(branchId, 'ASSET_SOLD_OUT', open && view === 'form');
  const billDayConfirm = useBillDayConfirm(billDayPreview);
  const billDayBlocked = billDayPreview.data?.state === 'BLOCKED';

  const canSubmit = balanced && !transferMissingBank && (!requirePin || pin.length === 6)
    && !commitMutation.isPending && !billDayBlocked;

  // Dirty guard — the seeded CASH row is untouched state, so only a changed
  // split / entered PIN counts as dirty. Once committed (`done`) nothing is at
  // risk, so close freely.
  const isDirty = view === 'form' && (
    pin !== '' ||
    payments.length > 1 ||
    payments[0]?.method !== firstMethod ||
    payments[0]?.amount !== String(approvedPrice)
  );
  const handleClose = () => {
    if (commitMutation.isPending) return;
    if (isDirty) { setConfirmClose(true); return; }
    onClose();
  };

  const methodOptions = [
    ...(isFund ? [] : [{ value: 'CASH', label: t('assetSales.methodCASH', { defaultValue: 'Cash' }) }]),
    { value: 'TRANSFER', label: t('assetSales.methodTRANSFER', { defaultValue: 'Transfer' }) },
  ];
  const usual = t('fundAccount.usual');

  return (
    <>
    <Modal open={open} onClose={handleClose} maxWidth="34rem" width="100%">
      <div className="modal-header">
        <h2 className="modal-title">
          {view === 'done'
            ? t('assetSales.commitDoneTitle', { defaultValue: 'Sold' })
            : t('assetSales.commitTitle', { defaultValue: 'Confirm sale & collect' })}
        </h2>
        <button type="button" className="modal-close-btn" onClick={handleClose} aria-label="Close">&times;</button>
      </div>

      {view === 'form' && (
        <>
          <div className="modal-content">
            {/* Target + frozen price */}
            <div className="px-3 py-2.5 rounded-md bg-surface border border-line mb-4 flex items-center justify-between">
              <div>
                <div className="font-medium text-sm">{code}</div>
                <div className="text-xs text-subtle">{t('assetSales.approvedPriceLocked', { defaultValue: 'Approved price (locked)' })}</div>
              </div>
              <div className="text-lg font-semibold tabular-nums">{fmtCurrency(approvedPrice)}</div>
            </div>

            {/* Payment split */}
            <div className="flex items-center justify-between mb-2">
              <label className="form-label mb-0">{t('assetSales.payment', { defaultValue: 'Payment' })} *</label>
              <Button variant="outline" size="xs" startIcon={<Plus size={14} />} onClick={addRow}>
                {t('assetSales.addPayment', { defaultValue: 'Split' })}
              </Button>
            </div>

            <div className="flex flex-col gap-2">
              {payments.map((p, idx) => (
                <div key={idx} className="flex flex-col gap-2 rounded-md border border-line p-2.5">
                  <div className="flex items-center gap-2">
                    <div style={{ width: '9rem' }} className="shrink-0">
                      <Select
                        options={methodOptions}
                        value={p.method}
                        onChange={(v) => updatePayment(idx, { method: v as PayMethod, bank_account_id: null })}
                        size="md"
                        searchable={false}
                        disabled={methodOptions.length === 1}
                      />
                    </div>
                    <CurrencyInput
                      value={p.amount}
                      onChange={(raw) => updatePayment(idx, { amount: raw })}
                      className="w-full"
                    />
                    {payments.length > 1 && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="shrink-0"
                        startIcon={<Trash2 />}
                        onClick={() => removeRow(idx)}
                        aria-label={t('common.remove', { defaultValue: 'Remove' })}
                      />
                    )}
                  </div>
                  {p.method === 'TRANSFER' && (isFund ? (
                    <BankAccountSelect
                      accounts={fundAccounts}
                      valueOf={(a) => String(a.id)}
                      value={p.bank_account_id != null ? String(p.bank_account_id) : null}
                      onChange={(v) => updatePayment(idx, { bank_account_id: v ? Number(v) : null })}
                      badges={(a) => a.is_default && <Badge color="primary" size="sm">{usual}</Badge>}
                      labelSuffix={(a) => (a.is_default ? ` · ${usual}` : '')}
                      showWhere={false}
                      placeholder={fundAccountsLoading ? t('common.loading') : t('fundAccount.placeholder')}
                    />
                  ) : (
                    <BranchPaymentAccountField
                      active={p.method === 'TRANSFER'}
                      onResolve={(id) => updatePayment(idx, { bank_account_id: id })}
                    />
                  ))}
                </div>
              ))}
            </div>

            {/* Balance line */}
            <div className="flex items-center justify-between mt-3 px-1">
              <span className="text-sm text-subtle">{t('assetSales.remaining', { defaultValue: 'Remaining' })}</span>
              <span className={`text-sm font-semibold tabular-nums ${balanced ? 'text-success' : 'text-danger'}`}>
                {fmtCurrency(remaining)}
              </span>
            </div>

            {requirePin && (
              <div className="mt-4">
                <BranchPinInput value={pin} onChange={setPin} required />
              </div>
            )}
          </div>
          <ModalErrorBand message={error} onDismiss={() => setError('')} />
          {billDayBlocked && (
            <div className="px-4 py-3 border-t border-line shrink-0">
              <BillDayBlockedNotice preview={billDayPreview.data} />
            </div>
          )}
          <div className="modal-footer">
            <Button variant="ghost" onClick={handleClose} disabled={commitMutation.isPending}>{t('common.cancel')}</Button>
            <Button color="primary" onClick={() => { setError(''); void billDayConfirm.guard(() => commitMutation.mutate()); }} disabled={!canSubmit}>
              {commitMutation.isPending ? t('common.loading') : t('assetSales.confirmSale', { defaultValue: 'Confirm sale' })}
            </Button>
          </div>
        </>
      )}

      {view === 'done' && result && (
        <ActionDoneView
          headline={t('assetSales.commitDoneTitle', { defaultValue: 'Sold' })}
          contractCode={result.bill_code}
          billId={result.bill_id}
          detailRows={[
            { label: t('assetSales.total', { defaultValue: 'Total' }), value: fmtCurrency(result.total_amount), emphasis: true },
            ...[billDayDoneRow(result.bill_day, t, i18n.language)].filter(r => r != null),
          ]}
          extras={
            <div className="flex items-center gap-2 text-xs">
              <span className="text-subtle">{t('assetSales.device', { defaultValue: 'Device' })}</span>
              <ArrowRight size={12} className="text-subtle" />
              <Badge size="xs" color={getBucketColor(result.sold_bucket)}>{getBucketLabel(result.sold_bucket, t)}</Badge>
            </div>
          }
          onClose={onClose}
        />
      )}
    </Modal>

    {billDayConfirm.dialog}

    {/* Unsaved-changes guard — sibling, not nested, to keep the shared modal
        context in sync. */}
    <Modal open={confirmClose} onClose={() => setConfirmClose(false)} maxWidth="24rem" width="100%">
      <div className="modal-header"><h2 className="modal-title">{t('common.unsavedChanges')}</h2></div>
      <div className="modal-content"><p>{t('common.unsavedChangesMessage')}</p></div>
      <div className="modal-footer">
        <Button variant="ghost" onClick={() => setConfirmClose(false)}>{t('common.cancel')}</Button>
        <Button color="danger" onClick={() => { setConfirmClose(false); onClose(); }}>{t('common.discard')}</Button>
      </div>
    </Modal>
    </>
  );
}

// ── Reprice (fund requests, mig 1837) ───────────────────────────────────────
// Change the price while the request waits for approval or for its closing.
// The request goes back to waiting for approval, the old approval is cleared
// (kept in the price history), the device stays locked, no bill exists yet.
// ⛔ Never cancel-and-recreate instead: the device would lose its lock and the
// price history would break.

export function SellOutRepriceModal({
  open, onClose, requestId, code, branchId, currentPrice, onRepriced,
}: {
  open: boolean;
  onClose: () => void;
  requestId: number;
  code: string;
  branchId: number;
  currentPrice: number;
  onRepriced: () => void;
}) {
  const { t } = useTranslation();
  const [view, setView] = useState<'form' | 'done'>('form');
  const [price, setPrice] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [confirmClose, setConfirmClose] = useState(false);
  const [result, setResult] = useState<{ old_price: number; proposed_price: number; approval_round: number } | null>(null);

  useEffect(() => {
    if (open) { setView('form'); setPrice(''); setReason(''); setError(''); setResult(null); setConfirmClose(false); }
  }, [open]);

  const save = useMutation({
    mutationFn: () => apiClient.rpc<{ old_price: number; proposed_price: number; approval_round: number }>(
      'fn_asset_sell_request_reprice', {
        p_request_id: requestId,
        p_new_price: Number(price),
        p_reason: reason.trim(),
        p_branch_id: branchId,
      }),
    onSuccess: (data) => { setResult(data); setView('done'); onRepriced(); },
    onError: (err) => setError(translateErr(err, t)),
  });

  const priceNum = Number(price);
  const canSave = priceNum > 0 && reason.trim() !== '' && !save.isPending;
  const isDirty = view === 'form' && (price !== '' || reason.trim() !== '');
  const handleClose = () => {
    if (save.isPending) return;
    if (isDirty) { setConfirmClose(true); return; }
    onClose();
  };

  return (
    <>
    <Modal open={open} onClose={handleClose} maxWidth="28rem" width="100%">
      <div className="modal-header">
        <h2 className="modal-title">{t('sellOut.reprice.title')}</h2>
        <button type="button" className="modal-close-btn" onClick={handleClose} aria-label="Close">&times;</button>
      </div>
      {view === 'done' && result ? (
        <ActionDoneView
          headline={t('sellOut.reprice.done')}
          contractCode={code}
          detailRows={[
            { label: t('sellOut.reprice.oldPrice'), value: fmtCurrency(result.old_price) },
            { label: t('sellOut.reprice.newPrice'), value: fmtCurrency(result.proposed_price), emphasis: true },
            { label: t('sellOut.reprice.round'), value: String(result.approval_round) },
          ]}
          extras={<div className="alert alert-info"><Lock size={16} /><span>{t('sellOut.reprice.lockedHint')}</span></div>}
          onClose={onClose}
        />
      ) : (
        <>
          <div className="modal-content">
            <div className="px-3 py-2.5 rounded-md bg-surface border border-line mb-4 flex items-center justify-between">
              <div>
                <div className="font-medium text-sm">{code}</div>
                <div className="text-xs text-subtle">{t('sellOut.reprice.current')}</div>
              </div>
              <div className="text-lg font-semibold tabular-nums">{fmtCurrency(currentPrice)}</div>
            </div>
            <div className="form-grid gap-4">
              <div className="flex flex-col">
                <label className="form-label">{t('sellOut.reprice.newPrice')} *</label>
                <CurrencyInput value={price} onChange={setPrice} className="w-full" />
              </div>
              <div className="flex flex-col">
                <label className="form-label">{t('sellOut.reprice.reason')} *</label>
                <TextArea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} className="w-full" />
              </div>
            </div>
            <div className="alert alert-warning mt-2"><Lock size={16} /><span>{t('sellOut.reprice.lockedHint')}</span></div>
          </div>
          <ModalErrorBand message={error} onDismiss={() => setError('')} />
          <div className="modal-footer">
            <Button variant="ghost" onClick={handleClose} disabled={save.isPending}>{t('common.cancel')}</Button>
            <Button color="primary" onClick={() => { setError(''); save.mutate(); }} disabled={!canSave} data-action="REPRICE">
              {save.isPending ? t('common.loading') : t('sellOut.reprice.submit')}
            </Button>
          </div>
        </>
      )}
    </Modal>
    <Modal open={confirmClose} onClose={() => setConfirmClose(false)} maxWidth="24rem" width="100%">
      <div className="modal-header"><h2 className="modal-title">{t('common.unsavedChanges')}</h2></div>
      <div className="modal-content"><p>{t('common.unsavedChangesMessage')}</p></div>
      <div className="modal-footer">
        <Button variant="ghost" onClick={() => setConfirmClose(false)}>{t('common.cancel')}</Button>
        <Button color="danger" onClick={() => { setConfirmClose(false); onClose(); }}>{t('common.discard')}</Button>
      </div>
    </Modal>
    </>
  );
}

// ── Price history (mig 1837) ────────────────────────────────────────────────
// fn_asset_sell_request_price_log — asked when a request or its approval
// opens, never per list row. Old → new oldest first; nothing when rows = [].

interface PriceLogRow {
  id: number;
  kind: 'DRAFT_EDIT' | 'REPRICE' | string;
  old_price: number;
  new_price: number;
  reason: string | null;
  prev_status: string | null;
  prev_approved_by_name: string | null;
  prev_approved_at: string | null;
  changed_by_name: string | null;
  changed_at: string;
}

export const sellRequestPriceLogKey = (requestId: number) => ['sell-request-price-log', requestId] as const;

export function SellOutPriceLog({ requestId }: { requestId: number }) {
  const { t } = useTranslation();
  const { data } = useQuery({
    queryKey: sellRequestPriceLogKey(requestId),
    queryFn: () => apiClient.rpc<{ rows: PriceLogRow[]; approval_round: number | null }>(
      'fn_asset_sell_request_price_log', { p_request_id: requestId },
    ),
    staleTime: 0,
  });
  const rows = data?.rows ?? [];
  if (rows.length === 0) return null;
  return (
    <div className="rounded-md border border-line overflow-hidden" data-testid="sell-price-log">
      <div className="px-3 py-2 text-xs font-semibold text-subtle uppercase tracking-wider border-b border-line bg-surface">
        {t('sellOut.priceLog.title')}
      </div>
      <div className="flex flex-col divide-y divide-line">
        {rows.map((r) => (
          <div key={r.id} className="px-3 py-2 flex flex-col gap-0.5 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="tabular-nums">
                {fmtCurrency(r.old_price)} <ArrowRight size={12} className="inline text-subtle" /> <span className="font-semibold">{fmtCurrency(r.new_price)}</span>
              </span>
              <Badge size="xs" color={r.kind === 'REPRICE' ? 'warning' : 'default'}>
                {t(`sellOut.priceLog.kind_${r.kind}`, { defaultValue: r.kind })}
              </Badge>
            </div>
            {r.reason && <div className="text-xs">{r.reason}</div>}
            <div className="text-xs text-subtle">
              {r.changed_by_name ?? '—'} · <DateTime value={r.changed_at} showTime />
            </div>
            {r.prev_approved_by_name && (
              <div className="text-xs text-subtle">
                {t('sellOut.priceLog.prevApproved', { name: r.prev_approved_by_name })}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
