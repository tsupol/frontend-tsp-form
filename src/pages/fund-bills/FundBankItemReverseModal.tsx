// "ยกเลิกรายการ" — undo a bank fee/interest document (IMPLEMENT 2026-11-28
// fund_bank_fee_interest §3.4). The money goes back on the same account, dated
// today; the document stays, marked cancelled, with a credit note beside it. A wrong
// item is cancelled and recorded again — there is no editing one.
//
// The window is built from the document's own v_fund_bills row: its note already
// names the kind and the account, its figure is |bank_net|.

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, FormErrorMessage, Modal, TextArea } from 'tsp-form';
import { Loader2 } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { ActionDoneView } from '../contracts/ActionDoneView';
import { fmtCurrency } from '../../lib/format';
import { useFundTransferInvalidate } from '../fund-cash/fundTransfer';
import { useFundBillIdByCode } from './useFundBills';
import type { FundBill } from './fundBillTypes';

interface BankItemReverseResult {
  bill_id: number;
  bill_code: string;
  credit_note_id: number;
  credit_note_code: string;
  amount: number;
  original_money_direction: 'IN' | 'OUT';
  date: string;
  account: { account_id: number; system_balance: number };
}

const REASON_MAX = 500;

export function FundBankItemReverseModal({ open, bill: billProp, onClose }: {
  open: boolean;
  bill: Pick<FundBill, 'bill_id' | 'bill_code' | 'bank_net' | 'note'> | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const invalidate = useFundTransferInvalidate();
  const lastBill = useRef(billProp);
  if (billProp) lastBill.current = billProp;
  const bill = billProp ?? lastBill.current;

  const [view, setView] = useState<'form' | 'done'>('form');
  const [reason, setReason] = useState('');
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BankItemReverseResult | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);

  useEffect(() => {
    if (!open) return;
    setView('form');
    setReason('');
    setTouched(false);
    setSaving(false);
    setError(null);
    setResult(null);
    setConfirmClose(false);
  }, [open]);

  const missingReason = touched && !reason.trim();
  const amount = fmtCurrency(Math.abs(bill?.bank_net ?? 0));

  const forceClose = () => { setConfirmClose(false); onClose(); };
  const handleClose = () => {
    if (saving) return;
    if (view === 'done') { forceClose(); return; }
    if (reason.trim()) { setConfirmClose(true); return; }
    forceClose();
  };

  /** This window's own sentence per refusal (§6); the rest through the catalogue. */
  const errorText = (err: unknown) => {
    if (!(err instanceof ApiError)) return translateApiError(err, t);
    const code = err.code.toUpperCase();
    const p = (err.messageParams ?? {}) as { reason?: string; credit_note_codes?: string[]; field?: string };
    if (code === 'FUND.STATE.BILL_ALREADY_CREDITED') {
      return t('fundBankItem.err.alreadyCancelled', { codes: (p.credit_note_codes ?? []).join(', ') });
    }
    if (code === 'FUND.STATE.BILL_NOT_REVERSIBLE') {
      return t(`fundBankItem.err.notReversible_${p.reason ?? 'not_paid'}`, { defaultValue: translateApiError(err, t) });
    }
    if (code === 'PARTNER.VALIDATION.REASON_REQUIRED') return t('fundBankItem.err.reasonRequired');
    return translateApiError(err, t);
  };

  const handleSubmit = async () => {
    if (!bill || !reason.trim()) { setTouched(true); return; }
    setSaving(true);
    setError(null);
    try {
      const res = await apiClient.rpc<BankItemReverseResult>('fn_fund_bank_item_reverse', {
        p_bill_id: bill.bill_id,
        p_reason: reason.trim(),
      });
      setResult(res);
      invalidate();
      setView('done');
    } catch (err) {
      setError(errorText(err));
      invalidate();
    } finally {
      setSaving(false);
    }
  };

  const creditNoteId = useFundBillIdByCode(result?.credit_note_code ?? null) ?? result?.credit_note_id ?? null;

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="30rem" width="100%" ariaLabel={t('fundBankItem.reverse')}>
        <div className="modal-header">
          <h2 className="modal-title">{t('fundBankItem.reverse')}</h2>
          <button type="button" className="modal-close-btn" onClick={handleClose}>&times;</button>
        </div>

        {view === 'form' ? (
          <>
            <div className="modal-content min-w-0">
              <div className="rounded-md bg-surface border border-line px-3 py-2.5 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{bill?.bill_code}</span>
                  <span className="flex-1" />
                  <span className="font-semibold tabular-nums">{amount}</span>
                </div>
                <div className="text-xs text-subtle mt-0.5 break-words">{bill?.note ?? '—'}</div>
              </div>
              <p className="text-sm mt-3">{t('fundBankItem.reverseConfirm')}</p>
              <div className="form-grid mt-3">
                <div className="flex flex-col">
                  <label className="form-label">{t('fundBankItem.reverseReason')}</label>
                  <TextArea
                    value={reason}
                    onChange={e => { setReason(e.target.value); setError(null); }}
                    onBlur={() => setTouched(true)}
                    rows={2}
                    maxLength={REASON_MAX}
                    className="w-full"
                    error={missingReason}
                    disabled={saving}
                    data-testid="bank-item-reverse-reason"
                  />
                  {missingReason && <FormErrorMessage error={{ message: t('fundBankItem.err.reasonRequired') }} />}
                </div>
              </div>
            </div>

            <ModalErrorBand message={error} />

            <div className="modal-footer">
              <Button variant="ghost" onClick={handleClose} disabled={saving}>{t('common.cancel')}</Button>
              <Button
                color="danger"
                onClick={() => { void handleSubmit(); }}
                disabled={saving || !reason.trim()}
                startIcon={saving ? <Loader2 className="animate-spin" /> : undefined}
                data-testid="bank-item-reverse-confirm"
              >
                {t('fundBankItem.reverseGo')}
              </Button>
            </div>
          </>
        ) : result && (
          <ActionDoneView
            headline={t('fundBankItem.reverseDone')}
            contractCode={result.credit_note_code}
            contractLink={creditNoteId != null ? { to: `/admin/fund-bills/${creditNoteId}`, onNavigate: forceClose } : undefined}
            tone="warning"
            detailRows={[
              { label: t('fundBankItem.reverseOf'), value: result.bill_code },
              { label: t('fundBankItem.amount'), value: fmtCurrency(result.amount), emphasis: true },
              { label: t('fundBankItem.balanceNow'), value: fmtCurrency(result.account.system_balance) },
            ]}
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
