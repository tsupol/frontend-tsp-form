// A fund's bank accounts: the type of a company-level one (บัญชีรับ / บัญชีจ่าย),
// the fund account a branch-level one pays into, and filling in the number of a
// company-level account created without one (work order 2026-11-27
// fund_receive_pay_accounts_and_transfer §3.7–3.8).
//
// ⛔ The choices for "which fund account" are the backend's `options[]` as
// sent — the screen never filters them by kind or number itself.

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, FormErrorMessage, Input, Modal, Select } from 'tsp-form';
import { Loader2, Plus } from 'lucide-react';
import { apiClient } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { BankLogo } from '../../components/BankLogo';
import { BankAccountLine } from '../../components/BankAccountLine';
import { ActionDoneView } from '../contracts/ActionDoneView';
import { useRefBanks } from '../../components/DealPartnerPayoutAccountField';
import type { FundAccountRole } from '../fund-cash/fundTransfer';

export interface FundAccountOption {
  account_id: number;
  account_name: string | null;
  bank_code: string | null;
  bank_name: string | null;
  account_kind: string | null;
  account_number: string | null;
  fund_account_role: FundAccountRole;
  is_current: boolean;
}

export interface FundAccountOptions {
  branch_id: number;
  company_id: number;
  is_fund_company: boolean;
  /** false = not a fund's branch: no field, no `p_fund_account_id`. */
  link_required: boolean;
  account_has_number?: boolean;
  rule?: 'RECEIVE_ACCOUNT' | 'SAME_BANK_AND_NUMBER';
  options: FundAccountOption[];
  current_fund_account_id: number | null;
  empty_reason: 'no_receive_account' | 'no_matching_account' | 'bank_not_supported' | null;
  can_create_fund_account: boolean;
  suggested_role: FundAccountRole | null;
}

export type FundAccountOptionsAsk =
  | { mode: 'create'; branchId: number; kind: string; bankCode: string | null; number: string | null }
  | { mode: 'edit'; accountId: number; kind?: string | null };

/** Asked again whenever the branch, kind, bank or number change (§3.8). */
export function useFundAccountOptions(ask: FundAccountOptionsAsk | null) {
  const body = !ask ? null : ask.mode === 'create'
    ? { p_branch_id: ask.branchId, p_account_kind: ask.kind, p_bank_code: ask.bankCode, p_account_number: ask.number }
    : { p_account_id: ask.accountId, ...(ask.kind ? { p_account_kind: ask.kind } : {}) };
  const query = useQuery({
    // Under 'bank-accounts' so creating the fund account refreshes the choices.
    queryKey: ['bank-accounts', 'fund-options', body],
    queryFn: () => apiClient.rpc<FundAccountOptions>('fn_bank_account_fund_account_options', body ?? {}),
    enabled: !!body,
    placeholderData: prev => prev,
    staleTime: 0,
  });
  return { answer: body ? query.data ?? null : null, isFetching: query.isFetching, error: query.error };
}

/** "เงินเข้าบัญชีกองทุนใบไหน" — the field on a fund's branch-account form. */
export function FundAccountLinkField({ answer, loading, value, onChange, readOnly, readOnlyName, error, onCreateFundAccount }: {
  answer: FundAccountOptions | null;
  loading: boolean;
  /** The picked account id, '' while none. */
  value: string;
  onChange: (id: string) => void;
  /** Changing the link of an existing account needs BANK_ACCOUNT.COMPANY_MANAGE. */
  readOnly: boolean;
  readOnlyName?: string | null;
  error?: string | null;
  /** Opens the fund-account form with the suggested type, bank and number. */
  onCreateFundAccount?: (suggestion: { companyId: number; role: FundAccountRole | null }) => void;
}) {
  const { t } = useTranslation();
  const options = answer?.options ?? [];

  if (!answer?.link_required) return null;

  const label = <label className="form-label">{t('fundAccountLink.label')}</label>;
  const ruleHint = answer.rule ? <p className="text-xs text-subtle mt-1.5">{t(`fundAccountLink.rule_${answer.rule}`)}</p> : null;

  if (readOnly) {
    return (
      <div className="flex flex-col">
        {label}
        <div className="text-sm">{readOnlyName ?? '—'}</div>
        <p className="text-xs text-subtle mt-1.5">{t('fundAccountLink.readOnlyHint')}</p>
      </div>
    );
  }

  if (options.length === 0) {
    return (
      <div className="flex flex-col">
        {label}
        <Alert
          color="warning"
          actions={answer.can_create_fund_account && onCreateFundAccount ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              startIcon={<Plus />}
              onClick={() => onCreateFundAccount({ companyId: answer.company_id, role: answer.suggested_role })}
            >
              {t('fundAccountLink.createFundAccount')}
            </Button>
          ) : undefined}
        >
          <div className="flex flex-col gap-2">
            <span>{t(`fundAccountLink.empty_${answer.empty_reason ?? 'no_matching_account'}`)}</span>
            {!(answer.can_create_fund_account && onCreateFundAccount) && answer.empty_reason !== 'bank_not_supported' && (
              <span className="text-sm">{t('fundAccountLink.askFundAdmin')}</span>
            )}
          </div>
        </Alert>
      </div>
    );
  }

  return (
    <div className="flex flex-col">
      {label}
      <Select
        value={value || null}
        onChange={v => onChange((v as string) ?? '')}
        placeholder={t('fundAccountLink.placeholder')}
        options={options.map(o => ({
          value: String(o.account_id),
          label: [o.account_name, o.account_number ?? t('bankAccountForm.qrOnlyShort')].filter(Boolean).join(' · '),
          icon: <BankLogo code={o.bank_code} size={20} />,
        }))}
        renderOption={opt => {
          const o = options.find(x => String(x.account_id) === String(opt.value));
          return o ? <BankAccountLine key={opt.value} account={o} size={22} showWhere={false} /> : opt.label;
        }}
        showChevron
        searchable={false}
        error={!!error}
        disabled={loading && options.length === 0}
      />
      {error ? <FormErrorMessage error={{ message: error }} /> : ruleHint}
    </div>
  );
}

/** Pick the only choice, keep the current one, drop a choice that is no longer offered. */
export function useAutoPickFundAccount(answer: FundAccountOptions | null, value: string, setValue: (v: string) => void) {
  useEffect(() => {
    if (!answer?.link_required) return;
    const ids = answer.options.map(o => String(o.account_id));
    if (value && ids.includes(value)) return;
    const current = answer.options.find(o => o.is_current);
    if (current) { setValue(String(current.account_id)); return; }
    if (ids.length === 1) { setValue(ids[0]); return; }
    if (value) setValue('');
  }, [answer, value, setValue]);
}

/** "เติมเลขบัญชี" — once, for a fund's company account created without a
 *  number (a receiving account set up from the shop's QR). It cannot be
 *  changed afterwards, so it asks to check the number against the passbook. */
export function FundAccountNumberModal({ open, account, onClose }: {
  open: boolean;
  account: { id: number; account_name: string; bank_code: string | null; bank_name: string } | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { data: banks = [] } = useRefBanks();
  const [step, setStep] = useState<'form' | 'confirm' | 'done'>('form');
  const [number, setNumber] = useState('');
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [display, setDisplay] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setStep('form');
    setNumber('');
    setName(account?.account_name ?? '');
    setSaving(false);
    setError(null);
    setDisplay(null);
    // Reset on open only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const bank = banks.find(b => b.code === account?.bank_code) ?? null;
  const digits = number.replace(/\D/g, '');
  // The backend does not check the length; the screen does, from the bank list (§3.7 ⑵).
  const lengthOk = !bank?.digits_min || (digits.length >= bank.digits_min && digits.length <= (bank.digits_max ?? Infinity));
  const lengthHint = bank?.digits_min != null
    ? bank.digits_min === bank.digits_max
      ? t('bankAccountForm.digitsExact', { n: bank.digits_min })
      : t('bankAccountForm.digitsRange', { min: bank.digits_min, max: bank.digits_max })
    : null;
  const canNext = digits.length > 0 && lengthOk;

  const handleClose = () => { if (!saving) onClose(); };

  const handleSave = async () => {
    if (!account) return;
    setSaving(true);
    setError(null);
    try {
      await apiClient.rpc('fn_bank_account_update', {
        p_account_id: account.id,
        p_account_number: digits,
        ...(name.trim() && name.trim() !== account.account_name ? { p_account_name: name.trim() } : {}),
      });
      const rows = await apiClient.get<{ account_number_display: string | null }[]>(
        `/v_bank_accounts?id=eq.${account.id}&select=account_number_display`,
      );
      setDisplay(rows[0]?.account_number_display ?? digits);
      queryClient.invalidateQueries({ queryKey: ['bank-accounts'] });
      queryClient.invalidateQueries({ queryKey: ['fund-bills', 'source-accounts'] });
      queryClient.invalidateQueries({ queryKey: ['fund-cash'] });
      setStep('done');
    } catch (err) {
      setError(translateApiError(err, t));
      setStep('form');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={handleClose} maxWidth="28rem" width="100%" ariaLabel={t('fundAccountNumber.title')}>
      <div className="modal-header">
        <h2 className="modal-title">{t('fundAccountNumber.title')}</h2>
        <button type="button" className="modal-close-btn" onClick={handleClose}>&times;</button>
      </div>
      {step === 'done' ? (
        <ActionDoneView
          headline={t('fundAccountNumber.done')}
          contractCode={account?.account_name ?? ''}
          detailRows={[{ label: t('settings.bankAccounts.accountNumber'), value: display ?? digits, emphasis: true }]}
          onClose={onClose}
        />
      ) : (
        <>
          <div className="modal-content min-w-0">
            <div className="rounded-md bg-surface border border-line px-3 py-2.5 mb-4 min-w-0">
              {account && <BankAccountLine account={{ ...account, account_number: null }} showWhere={false} />}
            </div>
            {step === 'form' ? (
              <div className="form-grid">
                <div className="flex flex-col">
                  <label className="form-label">{t('settings.bankAccounts.accountNumber')}</label>
                  <Input
                    value={number}
                    onChange={e => { setNumber(e.target.value); setError(null); }}
                    inputMode="numeric"
                    autoComplete="off"
                    className="w-full"
                    error={digits.length > 0 && !lengthOk}
                  />
                  <p className={`text-xs mt-1.5 ${digits.length > 0 && !lengthOk ? 'text-danger-fg' : 'text-subtle'}`}>
                    {lengthHint ? t('bankAccountForm.digitsCounted', { hint: lengthHint, count: digits.length }) : t('bankAccountForm.digitsOnly')}
                  </p>
                </div>
                <div className="flex flex-col">
                  <label className="form-label">{t('fundAccountNumber.ownerName')}</label>
                  <Input value={name} onChange={e => setName(e.target.value)} className="w-full" />
                </div>
              </div>
            ) : (
              <div className="alert alert-warning">
                <span>{t('fundAccountNumber.confirm', { number: digits })}</span>
              </div>
            )}
          </div>
          <ModalErrorBand message={error} />
          <div className="modal-footer">
            {step === 'form' ? (
              <>
                <Button variant="ghost" onClick={handleClose}>{t('common.cancel')}</Button>
                <Button color="primary" disabled={!canNext} onClick={() => setStep('confirm')}>{t('common.next')}</Button>
              </>
            ) : (
              <>
                <Button variant="ghost" onClick={() => setStep('form')} disabled={saving}>{t('common.back')}</Button>
                <Button
                  color="primary"
                  onClick={() => { void handleSave(); }}
                  disabled={saving}
                  startIcon={saving ? <Loader2 className="animate-spin" /> : undefined}
                >
                  {t('fundAccountNumber.save')}
                </Button>
              </>
            )}
          </div>
        </>
      )}
    </Modal>
  );
}
