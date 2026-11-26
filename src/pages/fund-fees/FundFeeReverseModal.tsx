// "ยกเลิกการจ่าย" — undo a fee payment pressed by mistake (UI_SUMMARY/172 §3.5).
//
// The whole transfer is undone: when the fee was paid together with others,
// every fee in that transfer goes back to waiting, and the window says how many
// before the press. A reason is required. Nothing is deleted — the backend
// writes a credit note and reverse book lines dated today.

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Modal, TextArea } from 'tsp-form';
import { apiClient } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { ActionDoneView } from '../contracts/ActionDoneView';
import { fmtCurrency } from '../../lib/format';
import { useFundFeesInvalidate } from './useFundFees';
import { formatFeeMonth, type FeePaidRow, type FeePayReverseResult } from './fundFeesTypes';

interface FundFeeReverseModalProps {
  open: boolean;
  row: FeePaidRow | null;
  onClose: () => void;
}

export function FundFeeReverseModal({ open, row: rowProp, onClose }: FundFeeReverseModalProps) {
  const { t, i18n } = useTranslation();
  const invalidate = useFundFeesInvalidate();
  const lastRow = useRef(rowProp);
  if (rowProp) lastRow.current = rowProp;
  const row = rowProp ?? lastRow.current;

  const [view, setView] = useState<'form' | 'done'>('form');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<FeePayReverseResult | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);

  useEffect(() => {
    if (!open) return;
    setView('form');
    setReason('');
    setSaving(false);
    setError(null);
    setResult(null);
    setConfirmClose(false);
  }, [open]);

  const forceClose = () => { setConfirmClose(false); onClose(); };
  const handleClose = () => {
    if (view === 'form' && reason.trim()) { setConfirmClose(true); return; }
    forceClose();
  };

  const handleReverse = async () => {
    if (!row || !reason.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const res = await apiClient.rpc<FeePayReverseResult>('fn_fund_fee_pay_reverse', {
        p_statement_id: row.statement_id,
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

  const together = row?.paid_together ?? 1;

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="30rem" width="100%" ariaLabel={t('fundFees.reverseAction')}>
        <div className="modal-header">
          <h2 className="modal-title">{t('fundFees.reverseAction')}</h2>
          <button type="button" className="modal-close-btn" onClick={handleClose}>&times;</button>
        </div>

        {view === 'form' ? (
          <>
            <div className="modal-content min-w-0">
              <div className="px-3 py-2.5 rounded-md bg-surface border border-line">
                <div className="font-medium text-sm">{row?.bill_code ?? '—'}</div>
                <div className="text-xs text-subtle mt-0.5">
                  {row && <>{row.name_th} · {formatFeeMonth(row.fee_month, i18n.language)} · {fmtCurrency(row.amount)}</>}
                </div>
              </div>

              <div className="mt-3 alert alert-warning">
                <span>
                  {together > 1
                    ? t('fundFees.reverseWholeTransfer', { count: together, total: fmtCurrency(row?.bill_total ?? 0) })
                    : t('fundFees.reverseOne')}
                </span>
              </div>

              <div className="form-grid mt-4 pb-0">
                <div className="flex flex-col">
                  <label className="form-label">{t('fundFees.reverseReason')} *</label>
                  <TextArea value={reason} onChange={e => setReason(e.target.value)} rows={3} className="w-full" />
                </div>
              </div>
            </div>

            <ModalErrorBand message={error} onDismiss={() => setError(null)} />

            <div className="modal-footer">
              <Button variant="ghost" onClick={handleClose} disabled={saving}>{t('common.cancel')}</Button>
              <Button color="danger" onClick={() => { void handleReverse(); }} disabled={saving || !reason.trim()}>
                {t('fundFees.reverseConfirm', { count: together })}
              </Button>
            </div>
          </>
        ) : result && (
          <ActionDoneView
            headline={t('fundFees.reversedHeadline')}
            contractCode={row?.bill_code ?? ''}
            tone="warning"
            stateTransition={{ from: t('fundFees.status_PAID'), to: t('fundFees.status_OPEN'), toColor: 'warning' }}
            detailRows={[
              { label: t('fundFees.backToOpen'), value: t('fundFees.itemCount', { count: result.statement_ids.length }), emphasis: true },
              ...result.reversed.map(r => ({ label: r.bill_code, value: r.credit_note_code })),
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
