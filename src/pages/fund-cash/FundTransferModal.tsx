// "โยกเงินเข้าบัญชีจ่าย" — record that a receiving account's whole balance is
// being moved into the paying account (work order 2026-11-27
// fund_receive_pay_accounts_and_transfer §3.1–3.2).
//
// Pressing it does NOT move money: it records how much must move, and the
// person then makes that transfer at the bank. So the done view says "now go
// and transfer this", never "transferred".
//
// The person types the system's figure back to confirm — the reconciliation
// the owner asked for. The figure is the preview's `system_balance`; when a
// slip was approved meanwhile the backend refuses with the new figure and the
// window stays open to type it again.

import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, FormErrorMessage, Input, MaskedInput, Modal, TextArea } from 'tsp-form';
import { ChevronDown, ChevronRight, Loader2 } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { prepareErrorParams, translateApiError, translateErrorCode } from '../../lib/apiErrors';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { BankAccountLine } from '../../components/BankAccountLine';
import { BankAccountSelect } from '../../components/BankAccountSelect';
import { DateTime } from '../../components/DateTime';
import { ActionDoneView } from '../contracts/ActionDoneView';
import { fmtCurrency } from '../../lib/format';
import { FundTransferItemList, FundTransferKinds, useTransferCountText, useTransferKindName } from './FundTransferItems';
import {
  useFundTransferInvalidate, useFundTransferPreview,
  type FundTransferResult, type TransferPayAccount, type TransferReceiveAccount,
} from './fundTransfer';

/** Refusals that mean what is on screen is no longer what would be moved. */
const REFUSED_STALE = new Set([
  'FUND.VALIDATION.TRANSFER_AMOUNT_MISMATCH',
  'FUND.VALIDATION.TRANSFER_ITEMS_CHANGED',
  'FUND.STATE.TRANSFER_ITEMS_MISMATCH',
]);

interface FundTransferModalProps {
  open: boolean;
  companyId: number | null;
  onClose: () => void;
}

/** The typed figure against the system's — compared in satang. */
const sameAmount = (typed: string, figure: number) =>
  typed.trim() !== '' && Math.round(Number(typed) * 100) === Math.round(figure * 100);

export function FundTransferModal({ open, companyId, onClose }: FundTransferModalProps) {
  const { t } = useTranslation();
  const countText = useTransferCountText();
  const kindName = useTransferKindName();
  const invalidate = useFundTransferInvalidate();
  const { preview, isLoading, error: previewError, refetch } = useFundTransferPreview(companyId, open);

  const [view, setView] = useState<'form' | 'done'>('form');
  const [fromId, setFromId] = useState('');
  const [toId, setToId] = useState('');
  const [amount, setAmount] = useState('');
  const [amountTouched, setAmountTouched] = useState(false);
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<FundTransferResult | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [itemsOpen, setItemsOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    setView('form');
    setFromId('');
    setToId('');
    setAmount('');
    setAmountTouched(false);
    setReference('');
    setNote('');
    setSaving(false);
    setError(null);
    setResult(null);
    setConfirmClose(false);
    setItemsOpen(false);
  }, [open]);

  const usable = useMemo(() => (preview?.receive_accounts ?? []).filter(a => a.can_transfer), [preview]);
  const blocked = useMemo(() => (preview?.receive_accounts ?? []).filter(a => !a.can_transfer), [preview]);
  const payAccounts = useMemo(() => preview?.pay_accounts ?? [], [preview]);

  // The first account that can move, and the usual paying account, picked in advance.
  useEffect(() => {
    if (!preview) return;
    if (!usable.some(a => String(a.account_id) === fromId)) {
      setFromId(usable[0] ? String(usable[0].account_id) : '');
    }
    if (!payAccounts.some(a => String(a.account_id) === toId)) {
      const preset = payAccounts.find(a => a.account_id === preview.default_to_account_id) ?? payAccounts[0];
      setToId(preset ? String(preset.account_id) : '');
    }
  }, [preview, usable, payAccounts, fromId, toId]);

  const from = usable.find(a => String(a.account_id) === fromId) ?? null;
  const to = payAccounts.find(a => String(a.account_id) === toId) ?? null;
  const matches = !!from && sameAmount(amount, from.system_balance);
  const showMismatch = amountTouched && !!amount && !matches;

  const dayBlock = preview?.fund_day_block
    ? translateErrorCode(preview.fund_day_block.code.toLowerCase(), prepareErrorParams(preview.fund_day_block.params, t), t)
      || t('fundTransfer.blocked_fund_day')
    : null;

  const canSubmit = !!from && !!to && matches && !saving;
  const dirty = !!amount || !!reference.trim() || !!note.trim();

  const forceClose = () => { setConfirmClose(false); onClose(); };
  const handleClose = () => {
    if (saving) return;
    if (view === 'done') { forceClose(); return; }
    if (dirty) { setConfirmClose(true); return; }
    forceClose();
  };

  const handleSubmit = async () => {
    if (companyId == null || !from || !to || !canSubmit) return;
    setSaving(true);
    setError(null);
    try {
      const res = await apiClient.rpc<FundTransferResult>('fn_fund_account_transfer', {
        p_company_id: companyId,
        p_from_account_id: from.account_id,
        p_to_account_id: to.account_id,
        p_amount: Number(amount),
        p_pending_token: from.pending_token,
        p_paid_date: null,
        p_reference: reference.trim() || null,
        p_note: note.trim() || null,
      });
      setResult(res);
      invalidate();
      setView('done');
    } catch (err) {
      const text = translateApiError(err, t);
      if (err instanceof ApiError) {
        // The figure or the items moved (a slip was approved meanwhile): the new
        // ones show above and the person confirms again. Any other refusal means
        // the list is stale, so it is read again either way.
        if (REFUSED_STALE.has(err.code ?? '')) { setAmount(''); setAmountTouched(false); }
        // The system disagrees with itself: nothing to retype, the system team needs the trace.
        setError(err.code === 'FUND.STATE.TRANSFER_ITEMS_MISMATCH' && err.traceId ? `${text} (trace ${err.traceId})` : text);
        void refetch();
      } else {
        setError(text);
      }
    } finally {
      setSaving(false);
    }
  };

  const reasonText = (a: TransferReceiveAccount) =>
    a.blocking_reason === 'fund_day' && dayBlock
      ? dayBlock
      : t(`fundTransfer.blocked_${a.blocking_reason ?? 'nothing_to_move'}`);

  const receiveLine = (a: TransferReceiveAccount) => (
    <BankAccountLine
      account={a}
      showWhere={false}
      detail={a.branch_account_count > 0 ? t('fundTransfer.fromBranches', { count: a.branch_account_count }) : undefined}
    />
  );
  const toText = (r: FundTransferResult) =>
    [r.to.account_name, r.to.account_number].filter(Boolean).join(' · ') || '—';

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="34rem" width="100%" ariaLabel={t('fundTransfer.title')}>
        <div className="modal-header">
          <h2 className="modal-title">{t('fundTransfer.title')}</h2>
          <button type="button" className="modal-close-btn" onClick={handleClose}>&times;</button>
        </div>

        {view === 'form' ? (
          <>
            <div className="modal-content min-w-0">
              {isLoading && !preview && (
                <div className="py-6 flex items-center justify-center text-subtler">
                  <Loader2 size={16} className="animate-spin mr-2" />{t('common.loading')}
                </div>
              )}
              {previewError && !preview && (
                <div className="alert alert-danger"><span>{translateApiError(previewError, t)}</span></div>
              )}

              {preview && (
                <div className="form-grid min-w-0">
                  {dayBlock && <div className="alert alert-warning"><span>{dayBlock}</span></div>}

                  {/* From: a receiving account that can move now. */}
                  <div className="flex flex-col min-w-0">
                    <label className="form-label">{t('fundTransfer.from')}</label>
                    {usable.length > 1 ? (
                      <BankAccountSelect<TransferReceiveAccount>
                        accounts={usable}
                        valueOf={a => String(a.account_id)}
                        value={fromId || null}
                        onChange={v => { setFromId(v ?? ''); setAmount(''); setAmountTouched(false); setError(null); }}
                        showWhere={false}
                        disabled={saving}
                      />
                    ) : from ? (
                      <div className="px-3 py-2 rounded-md border border-line min-w-0">{receiveLine(from)}</div>
                    ) : (
                      <div className="text-sm text-subtle">{t('fundTransfer.noneCanMove')}</div>
                    )}
                    {blocked.length > 0 && (
                      <div className="flex flex-col gap-1.5 mt-2">
                        <span className="text-xs text-subtle">{t('fundTransfer.cannotMoveNow')}</span>
                        {blocked.map(a => (
                          <div key={a.account_id} className="px-3 py-2 rounded-md border border-line-subtle flex flex-col gap-2 min-w-0">
                            <div className="flex items-center gap-2 min-w-0">
                              <div className="flex-1 min-w-0 opacity-70">{receiveLine(a)}</div>
                              {a.blocking_reason !== 'items_mismatch' && <Badge size="sm" color="default">{reasonText(a)}</Badge>}
                            </div>
                            {/* The system disagrees with itself: retyping the amount cannot help. */}
                            {a.blocking_reason === 'items_mismatch' && (
                              <div className="alert alert-danger" data-testid="transfer-blocked-mismatch"><span>{reasonText(a)}</span></div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* To: the paying account. */}
                  <div className="flex flex-col min-w-0">
                    <label className="form-label">{t('fundTransfer.to')}</label>
                    {payAccounts.length > 1 ? (
                      <BankAccountSelect<TransferPayAccount>
                        accounts={payAccounts}
                        valueOf={a => String(a.account_id)}
                        value={toId || null}
                        onChange={v => setToId(v ?? '')}
                        showWhere={false}
                        badges={a => (a.is_default ? <Badge size="xs" color="primary">{t('fundAccount.usual')}</Badge> : null)}
                        disabled={saving}
                      />
                    ) : to ? (
                      <div className="px-3 py-2 rounded-md border border-line min-w-0"><BankAccountLine account={to} showWhere={false} /></div>
                    ) : (
                      <div className="text-sm text-subtle">{t('fundTransfer.blocked_no_pay_account')}</div>
                    )}
                  </div>

                  {from && to && (
                    <>
                      <div className="flex flex-col">
                        <div className="rounded-md bg-surface border border-line overflow-hidden">
                          <div className="px-3 py-2.5">
                            <div className="text-xs text-subtle">{t('fundTransfer.systemBalance')}</div>
                            <div className="text-2xl font-semibold tabular-nums">{fmtCurrency(from.system_balance)}</div>
                            <div className="text-sm font-medium mt-1" data-testid="transfer-pending-count">
                              {countText(from.pending_count, from.pending_by_kind)}
                            </div>
                            <div className="mt-2"><FundTransferKinds byKind={from.pending_by_kind} /></div>
                            <div className="text-xs text-subtle mt-2">{t('fundTransfer.confirmHint')}</div>
                          </div>
                          {from.pending_items.length > 0 && (
                            <div className="px-3 pb-2.5">
                              <Button
                                size="sm"
                                variant="outline"
                                startIcon={itemsOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                onClick={() => setItemsOpen(v => !v)}
                                aria-expanded={itemsOpen}
                              >
                                {t('fundTransfer.pendingItems')}
                              </Button>
                            </div>
                          )}
                          {itemsOpen && (
                            // A short first page instead of a scroll box of its own: the window already scrolls.
                            <FundTransferItemList key={from.pending_token} items={from.pending_items} links={false} firstRows={10} />
                          )}
                        </div>
                      </div>

                      <div className="flex flex-col">
                        <label className="form-label">{t('fundTransfer.typeAmount')}</label>
                        <MaskedInput
                          mask="number"
                          decimalScale={2}
                          value={amount}
                          onChange={raw => { setAmount(raw); setError(null); }}
                          onBlur={() => setAmountTouched(true)}
                          className="w-full"
                          error={showMismatch}
                          disabled={saving}
                        />
                        {showMismatch && <FormErrorMessage error={{ message: t('fundTransfer.notMatching') }} />}
                      </div>

                      <div className="flex flex-col">
                        <label className="form-label">{t('fundTransfer.reference')}</label>
                        <Input value={reference} onChange={e => setReference(e.target.value)} className="w-full" disabled={saving} />
                      </div>

                      <div className="flex flex-col">
                        <label className="form-label">{t('fundTransfer.note')}</label>
                        <TextArea value={note} onChange={e => setNote(e.target.value)} rows={2} disabled={saving} />
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            <ModalErrorBand message={error} />

            <div className="modal-footer">
              <Button variant="ghost" onClick={handleClose} disabled={saving}>{t('common.cancel')}</Button>
              <Button
                color="primary"
                onClick={() => { void handleSubmit(); }}
                disabled={!canSubmit}
                startIcon={saving ? <Loader2 className="animate-spin" /> : undefined}
              >
                {t('fundTransfer.submit')}
              </Button>
            </div>
          </>
        ) : result && (
          <ActionDoneView
            headline={t('fundTransfer.doneHeadline')}
            contractCode={result.bill_code}
            contractLink={{ to: `/admin/fund-bills/${result.bill_id}`, onNavigate: forceClose }}
            detailRows={[
              { label: t('fundTransfer.amount'), value: fmtCurrency(result.amount), emphasis: true },
              { label: t('fundTransfer.itemsLabel'), value: countText(result.item_count, result.items_by_kind) },
              ...result.items_by_kind.filter(k => k.item_kind !== 'SLIP').map(k => ({
                label: kindName(k.item_kind),
                value: t('fundTransfer.itemCount', { count: k.count }),
              })),
              { label: t('fundTransfer.from'), value: result.from.account_name ?? '—' },
              { label: t('fundTransfer.to'), value: toText(result) },
              { label: t('fundTransfer.recordedOn'), value: <DateTime value={result.paid_date} showTime={false} /> },
            ]}
            extras={(
              <div className="alert alert-warning">
                <span>{t('fundTransfer.doneGoTransfer', { amount: fmtCurrency(result.amount), account: toText(result) })}</span>
              </div>
            )}
            onClose={forceClose}
          />
        )}
      </Modal>

      <Modal open={confirmClose} onClose={() => setConfirmClose(false)} maxWidth="24rem" width="100%" ariaLabel={t('common.unsavedChanges')}>
        <div className="modal-header"><h2 className="modal-title">{t('common.unsavedChanges')}</h2></div>
        <div className="modal-content"><p>{t('common.unsavedChangesMessage')}</p></div>
        <div className="modal-footer">
          <Button variant="ghost" onClick={() => setConfirmClose(false)}>{t('common.cancel')}</Button>
          <Button color="danger" onClick={forceClose}>{t('common.discard')}</Button>
        </div>
      </Modal>
    </>
  );
}
