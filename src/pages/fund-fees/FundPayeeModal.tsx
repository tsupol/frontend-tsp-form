// Add or edit one payee of the fund's register (UI_SUMMARY/172 §4.3).
//
// The name is required and unique within the fund; bank, account number and
// account name are optional, but an account number needs a bank. Every field
// is sent on every save. Turning a payee off is refused while a current or
// future setting still points at it (`payee_in_use`) — the backend says so.

import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Input, LabeledCheckbox, Modal, Select, TextArea } from 'tsp-form';
import { apiClient, ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { BankLogo } from '../../components/BankLogo';
import { useRefBanks } from '../../components/DealPartnerPayoutAccountField';
import { ActionDoneView } from '../contracts/ActionDoneView';
import { useFundFeesInvalidate } from './useFundFees';
import type { FundFeeSettings, FundPayeeRow } from './fundFeesTypes';

interface FundPayeeModalProps {
  open: boolean;
  companyId: number | null;
  /** Null = a new payee. */
  payee: FundPayeeRow | null;
  onClose: () => void;
}

export function FundPayeeModal({ open, companyId, payee: payeeProp, onClose }: FundPayeeModalProps) {
  const { t } = useTranslation();
  const invalidate = useFundFeesInvalidate();
  const { data: banks = [] } = useRefBanks();
  const bankOptions = useMemo(
    () => banks.map(b => ({ value: b.code, label: b.name_th, icon: <BankLogo code={b.code} size={20} /> })),
    [banks],
  );
  // Keep the row through the close animation; a new payee stays new.
  const lastPayee = useRef(payeeProp);
  if (open) lastPayee.current = payeeProp;
  const payee = open ? payeeProp : lastPayee.current;

  const [view, setView] = useState<'form' | 'done'>('form');
  const [name, setName] = useState('');
  const [bankCode, setBankCode] = useState('');
  const [accountNo, setAccountNo] = useState('');
  const [accountName, setAccountName] = useState('');
  const [active, setActive] = useState(true);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<{ field: string; message: string } | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const initial = useRef('');

  useEffect(() => {
    if (!open) return;
    const vals = {
      name: payeeProp?.name ?? '',
      bankCode: payeeProp?.bank_code ?? '',
      accountNo: payeeProp?.account_no ?? '',
      accountName: payeeProp?.account_name ?? '',
      active: payeeProp?.is_active ?? true,
      note: payeeProp?.note ?? '',
    };
    setView('form');
    setName(vals.name);
    setBankCode(vals.bankCode);
    setAccountNo(vals.accountNo);
    setAccountName(vals.accountName);
    setActive(vals.active);
    setNote(vals.note);
    setSaving(false);
    setError(null);
    setFieldError(null);
    setConfirmClose(false);
    initial.current = JSON.stringify(vals);
    // Reset on open only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const dirty = JSON.stringify({ name, bankCode, accountNo, accountName, active, note }) !== initial.current;
  const forceClose = () => { setConfirmClose(false); onClose(); };
  const handleClose = () => {
    if (view === 'form' && dirty) { setConfirmClose(true); return; }
    forceClose();
  };

  const canSubmit = !!name.trim();

  const handleSave = async () => {
    if (!canSubmit) return;
    setSaving(true);
    setError(null);
    setFieldError(null);
    try {
      await apiClient.rpc<FundFeeSettings>('fn_fund_payee_save', {
        p_company_id: companyId,
        p_payee_id: payee?.payee_id ?? null,
        p_name: name.trim(),
        p_bank_code: bankCode || null,
        p_account_no: accountNo.trim() || null,
        p_account_name: accountName.trim() || null,
        p_is_active: active,
        p_note: note.trim() || null,
      });
      invalidate();
      setView('done');
    } catch (err) {
      const message = translateApiError(err, t);
      const field = err instanceof ApiError ? (err.messageParams?.field as string | undefined) : undefined;
      if (field) setFieldError({ field, message });
      setError(message);
    } finally {
      setSaving(false);
    }
  };

  const bare = (f: string) => f.replace(/^p_/, '');
  const errFor = (field: string) => (fieldError && bare(fieldError.field) === bare(field)
    ? <span className="text-xs text-danger-fg mt-1">{fieldError.message}</span>
    : null);

  const title = payee ? t('fundFees.editPayee') : t('fundFees.addPayee');

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="30rem" width="100%" ariaLabel={title}>
        <div className="modal-header">
          <h2 className="modal-title">{title}</h2>
          <button type="button" className="modal-close-btn" onClick={handleClose}>&times;</button>
        </div>

        {view === 'form' ? (
          <>
            <div className="modal-content min-w-0">
              <div className="form-grid">
                <div className="flex flex-col">
                  <label className="form-label">{t('fundFees.payeeName')} *</label>
                  <Input value={name} onChange={e => setName(e.target.value)} className="w-full" error={!!errFor('name')} />
                  {errFor('name')}
                </div>
                <div className="flex flex-col">
                  <label className="form-label">{t('fundFees.bank')}</label>
                  <Select
                    options={bankOptions}
                    value={bankCode || null}
                    onChange={v => setBankCode((v as string) ?? '')}
                    clearable
                    showChevron
                    placeholder={t('fundFees.bankPlaceholder')}
                  />
                  {errFor('bank_code')}
                </div>
                <div className="flex flex-col">
                  <label className="form-label">{t('fundFees.accountNo')}</label>
                  <Input value={accountNo} onChange={e => setAccountNo(e.target.value)} className="w-full" inputMode="numeric" />
                  {errFor('account_no')}
                </div>
                <div className="flex flex-col">
                  <label className="form-label">{t('fundFees.accountName')}</label>
                  <Input value={accountName} onChange={e => setAccountName(e.target.value)} className="w-full" />
                </div>
                {payee && (
                  <div className="flex flex-col">
                    <LabeledCheckbox
                      label={t('fundFees.payeeActive')}
                      checked={active}
                      onChange={e => setActive(e.target.checked)}
                    />
                    {errFor('is_active')}
                  </div>
                )}
                <div className="flex flex-col">
                  <label className="form-label">{t('fundFees.note')}</label>
                  <TextArea value={note} onChange={e => setNote(e.target.value)} rows={2} className="w-full" />
                </div>
              </div>
            </div>

            <ModalErrorBand message={error} onDismiss={() => setError(null)} />

            <div className="modal-footer">
              <Button variant="ghost" onClick={handleClose} disabled={saving}>{t('common.cancel')}</Button>
              <Button color="primary" onClick={() => { void handleSave(); }} disabled={saving || !canSubmit}>
                {t('common.save')}
              </Button>
            </div>
          </>
        ) : (
          <ActionDoneView
            headline={t('fundFees.payeeSaved')}
            contractCode={name}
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
