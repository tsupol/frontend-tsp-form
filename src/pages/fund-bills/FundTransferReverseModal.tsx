// "ยกเลิกการโยก" — undo a transfer document (work order 2026-11-27
// fund_receive_pay_accounts_and_transfer §3.4). The money goes back into the
// receiving account in the system, dated today; the document stays, marked
// cancelled, with a credit note beside it. A wrong transfer is cancelled and
// made again — there is no editing one.

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, FormErrorMessage, Modal, TextArea } from 'tsp-form';
import { Loader2 } from 'lucide-react';
import { apiClient } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { ActionDoneView } from '../contracts/ActionDoneView';
import { fmtCurrency } from '../../lib/format';
import { useFundTransferInvalidate, type FundTransferReverseResult } from '../fund-cash/fundTransfer';
import { useFundBillIdByCode } from './useFundBills';
import type { FundBill } from './fundBillTypes';

interface FundTransferReverseModalProps {
  open: boolean;
  bill: FundBill | null;
  onClose: () => void;
}

export function FundTransferReverseModal({ open, bill: billProp, onClose }: FundTransferReverseModalProps) {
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
  const [result, setResult] = useState<FundTransferReverseResult | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const creditNoteId = useFundBillIdByCode(result?.credit_note_code ?? null);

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

  const forceClose = () => { setConfirmClose(false); onClose(); };
  const handleClose = () => {
    if (saving) return;
    if (view === 'done') { forceClose(); return; }
    if (reason.trim()) { setConfirmClose(true); return; }
    forceClose();
  };

  const handleSubmit = async () => {
    if (!bill || !reason.trim()) { setTouched(true); return; }
    setSaving(true);
    setError(null);
    try {
      const res = await apiClient.rpc<FundTransferReverseResult>('fn_fund_account_transfer_reverse', {
        p_bill_id: bill.bill_id,
        p_reason: reason.trim(),
      });
      setResult(res);
      invalidate();
      setView('done');
    } catch (err) {
      setError(translateApiError(err, t));
      invalidate();
    } finally {
      setSaving(false);
    }
  };

  const amount = fmtCurrency(bill?.transfer_amount ?? 0);

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="30rem" width="100%" ariaLabel={t('fundTransfer.reverse')}>
        <div className="modal-header">
          <h2 className="modal-title">{t('fundTransfer.reverse')}</h2>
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
                <div className="text-xs text-subtle mt-0.5 truncate">
                  {bill?.transfer_from_account_name ?? '—'} → {bill?.transfer_to_account_name ?? '—'}
                </div>
              </div>
              <p className="text-sm mt-3">{t('fundTransfer.reverseConfirm', { amount, code: bill?.bill_code ?? '' })}</p>
              <div className="form-grid mt-3">
                <div className="flex flex-col">
                  <label className="form-label">{t('fundTransfer.reverseReason')}</label>
                  <TextArea
                    value={reason}
                    onChange={e => { setReason(e.target.value); setError(null); }}
                    onBlur={() => setTouched(true)}
                    rows={2}
                    error={missingReason}
                    disabled={saving}
                  />
                  {missingReason && <FormErrorMessage error={{ message: t('fundTransfer.reasonRequired') }} />}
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
              >
                {t('fundTransfer.reverse')}
              </Button>
            </div>
          </>
        ) : result && (
          <ActionDoneView
            headline={t('fundTransfer.reverseDone')}
            contractCode={result.credit_note_code}
            contractLink={creditNoteId != null ? { to: `/admin/fund-bills/${creditNoteId}`, onNavigate: forceClose } : undefined}
            detailRows={[
              { label: t('fundTransfer.reverseOf'), value: result.bill_code },
              { label: t('fundTransfer.amount'), value: fmtCurrency(result.amount), emphasis: true },
              { label: t('fundTransfer.releasedItems'), value: t('fundTransfer.itemCount', { count: result.released_item_count }) },
            ]}
            extras={<div className="alert alert-info"><span>{t('fundTransfer.reverseDoneHint')}</span></div>}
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
