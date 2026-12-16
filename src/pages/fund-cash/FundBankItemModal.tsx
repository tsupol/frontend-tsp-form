// "ค่าธรรมเนียมและดอกเบี้ยธนาคาร" — record what the bank itself took or put in
// (an SMS fee, deposit interest, the tax on it …) so the system matches the bank
// (IMPLEMENT 2026-11-28 fund_bank_fee_interest §3.1–3.2 · mig 1798–1800).
//
// Finance only (PARTNER.PAYOUT_APPROVE), from the cash-position page — not the
// fund expense page: it is not a spending decision (owner 11-28).
//
// The backend decides everything the user might otherwise guess at: which accounts
// (every fund account, paying and receiving, zero balances included), which kinds,
// and each kind's direction. The user never picks in/out and always types a
// positive amount. Account and kind start empty on purpose — an item can land on
// any account, and is_default only orders the list (§3.1).
//
// The record is final the moment it is saved (PAID). A wrong one is cancelled from
// the fund documents page and recorded again — there is no edit.

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Badge, Button, FormErrorMessage, Input, InputDatePicker, MaskedInput, Modal, Select, TextArea } from 'tsp-form';
import { ArrowDownCircle, ArrowUpCircle, Keyboard, Loader2 } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { prepareErrorParams, translateApiError, translateErrorCode } from '../../lib/apiErrors';
import { fmtCurrency, makeDatePickerFormat, parseLocalDate, toLocalDateStr } from '../../lib/format';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { BankAccountSelect } from '../../components/BankAccountSelect';
import { FundDayClosedHint } from '../../components/FundDayPayGuard';
import { ActionDoneView } from '../contracts/ActionDoneView';
import { roleName, useFundAccountRoleRefs, useFundTransferInvalidate } from './fundTransfer';

type Direction = 'IN' | 'OUT';

export interface BankItemAccount {
  account_id: number;
  account_name: string;
  bank_code: string | null;
  bank_name: string | null;
  account_kind: 'BANK_ACCOUNT' | 'QR_ONLY' | string;
  /** Dashed; null = an account with no number yet (QR only). */
  account_number: string | null;
  fund_account_role: string | null;
  fund_account_role_name: string | null;
  is_default: boolean;
  system_balance: number;
}

interface BankItemKind {
  kind: string;
  name_th: string;
  money_direction: Direction;
  note_required: boolean;
}

interface BankItemOptions {
  company_id: number;
  today: string;
  can_record: boolean;
  blocking_reason: 'fund_day' | 'no_fund_account' | null;
  fund_day_block: { code: string; params: Record<string, unknown> } | null;
  accounts: BankItemAccount[];
  kinds: BankItemKind[];
}

interface BankItemResult {
  bill_id: number;
  bill_code: string;
  kind: string;
  kind_name_th: string;
  money_direction: Direction;
  amount: number;
  signed_amount: number;
  date: string;
  reference: string | null;
  account: { account_id: number; account_name: string; balance_before: number; balance_after: number };
}

function parseTypedDate(raw: string): Date | null {
  if (raw.length !== 8) return null;
  const day = parseInt(raw.slice(0, 2), 10);
  const month = parseInt(raw.slice(2, 4), 10);
  let year = parseInt(raw.slice(4, 8), 10);
  if (year > 2400) year -= 543;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(year, month - 1, day);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
  return d;
}

/** A kind's name in the screen's language: Thai from the backend, English by code (§6). */
export function bankItemKindName(t: (k: string, o?: Record<string, unknown>) => string, kind: string, nameTh: string, lang: string) {
  return lang === 'th' ? nameTh : t(`fundBankItem.kind.${kind}`, { defaultValue: nameTh });
}

const NOTE_MAX = 500;
const REF_MAX = 100;

export function FundBankItemModal({ open, companyId, onClose }: {
  open: boolean;
  companyId: number | null;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const invalidate = useFundTransferInvalidate();
  const roleRefs = useFundAccountRoleRefs();

  // Read when the window opens, never with the page (§3.1).
  const q = useQuery({
    queryKey: ['fund-bank-item-options', companyId],
    queryFn: () => apiClient.rpc<BankItemOptions>('fn_fund_bank_item_options', { p_company_id: companyId }),
    enabled: open && companyId != null,
    staleTime: 0,
    gcTime: 0,
  });
  const opts = q.data ?? null;

  const [view, setView] = useState<'form' | 'done'>('form');
  const [accountId, setAccountId] = useState('');
  const [kind, setKind] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState('');
  const [typing, setTyping] = useState(false);
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<{ field: 'amount' | 'note' | 'date'; message: string } | null>(null);
  const [result, setResult] = useState<BankItemResult | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);

  useEffect(() => {
    if (!open) return;
    setView('form');
    setAccountId('');
    setKind('');
    setAmount('');
    setDate('');
    setTyping(false);
    setReference('');
    setNote('');
    setSaving(false);
    setError(null);
    setFieldError(null);
    setResult(null);
    setConfirmClose(false);
  }, [open]);

  // The date starts at the backend's today; a single account is picked for the user.
  useEffect(() => {
    if (!opts) return;
    if (!date) setDate(opts.today);
    if (!accountId && opts.accounts.length === 1) setAccountId(String(opts.accounts[0].account_id));
  }, [opts]); // eslint-disable-line react-hooks/exhaustive-deps

  const account = opts?.accounts.find(a => String(a.account_id) === accountId) ?? null;
  const kindRow = opts?.kinds.find(k => k.kind === kind) ?? null;
  const amountNum = amount === '' ? null : Number(amount);
  const amountOk = amountNum != null && amountNum > 0;
  const futureDate = !!opts && !!date && date > opts.today;
  const noteMissing = !!kindRow?.note_required && note.trim() === '';

  const dayBlock = opts?.fund_day_block
    ? translateErrorCode(opts.fund_day_block.code.toLowerCase(), prepareErrorParams(opts.fund_day_block.params, t), t)
      || t('fundBankItem.blocked_fund_day')
    : null;
  const blockText = opts && !opts.can_record
    ? (opts.blocking_reason === 'fund_day' ? dayBlock : t(`fundBankItem.blocked_${opts.blocking_reason ?? 'no_fund_account'}`))
    : null;

  const canSubmit = !!opts?.can_record && !!account && !!kindRow && amountOk && !futureDate && !noteMissing && !saving;
  const dirty = !!accountId || !!kind || !!amount || !!reference.trim() || !!note.trim();

  // What saving will do to this account's figure in the system (§3.1, suggested).
  const after = account && kindRow && amountOk
    ? account.system_balance + (kindRow.money_direction === 'IN' ? amountNum! : -amountNum!)
    : null;

  const forceClose = () => { setConfirmClose(false); onClose(); };
  const handleClose = () => {
    if (saving) return;
    if (view === 'done') { forceClose(); return; }
    if (dirty) { setConfirmClose(true); return; }
    forceClose();
  };

  const handleSubmit = async () => {
    if (companyId == null || !canSubmit || !account || !kindRow) return;
    setSaving(true); // no double record: the backend does not refuse a repeat (§3.2)
    setError(null);
    setFieldError(null);
    try {
      const res = await apiClient.rpc<BankItemResult>('fn_fund_bank_item_record', {
        p_company_id: companyId,
        p_account_id: account.account_id,
        p_kind: kindRow.kind,
        p_amount: amountNum,
        p_date: date || null,
        p_reference: reference.trim() || null,
        p_note: note.trim() || null,
      });
      setResult(res);
      invalidate();
      setView('done');
    } catch (err) {
      const code = err instanceof ApiError ? err.code.toUpperCase() : '';
      const p = (err instanceof ApiError ? err.messageParams ?? {} : {}) as { field?: string };
      if (code === 'FUND.VALIDATION.BANK_ITEM_KIND_INVALID') {
        // The list moved: read it again and clear only the kind (§3.2).
        setKind('');
        setError(t('fundBankItem.err.listChanged'));
        void q.refetch();
      } else if (code === 'FUND.VALIDATION.BANK_ITEM_ACCOUNT_INVALID') {
        setAccountId('');
        setError(t('fundBankItem.err.listChanged'));
        void q.refetch();
      } else if (code === 'PARTNER.VALIDATION.AMOUNT_INVALID') {
        setFieldError({ field: 'amount', message: t('fundBankItem.err.amount') });
      } else if (code === 'PARTNER.VALIDATION.REASON_REQUIRED' && p.field === 'note') {
        setFieldError({ field: 'note', message: t('fundBankItem.err.noteRequired') });
      } else if (code === 'PARTNER.VALIDATION.PAID_DATE_INVALID') {
        setFieldError({ field: 'date', message: t('fundBankItem.err.dateFuture') });
      } else if (code === 'FUND.STATE.DAY_ALREADY_CLOSED') {
        // The user can pick another day — point at the date (§3.2).
        setFieldError({ field: 'date', message: translateApiError(err, t) });
      } else {
        setError(translateApiError(err, t));
      }
    } finally {
      setSaving(false);
    }
  };

  const kindLabel = (k: BankItemKind) => bankItemKindName(t, k.kind, k.name_th, i18n.language);
  const roleText = (a: BankItemAccount) =>
    roleName(roleRefs, a.fund_account_role, i18n.language) ?? a.fund_account_role_name ?? '';

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="34rem" width="100%" ariaLabel={t('fundBankItem.title')}>
        <div className="flex flex-col overflow-hidden" style={{ maxHeight: '90dvh' }}>
          <div className="modal-header">
            <h2 className="modal-title">{t('fundBankItem.title')}</h2>
            <button type="button" className="modal-close-btn" onClick={handleClose} aria-label="Close">&times;</button>
          </div>

          {view === 'form' ? (
            <>
              <div className="modal-content min-w-0">
                {q.isLoading && (
                  <div className="py-6 flex items-center justify-center text-subtler">
                    <Loader2 size={16} className="animate-spin mr-2" />{t('common.loading')}
                  </div>
                )}
                {q.error && !opts && (
                  <div className="alert alert-danger"><span>{translateApiError(q.error, t)}</span></div>
                )}

                {opts && (
                  <div className="form-grid min-w-0">
                    <p className="text-sm text-subtle">{t('fundBankItem.intro')}</p>
                    {blockText && <div className="alert alert-warning" data-testid="bank-item-blocked"><span>{blockText}</span></div>}

                    <div className="flex flex-col min-w-0">
                      <label className="form-label">{t('fundBankItem.account')}</label>
                      <BankAccountSelect<BankItemAccount>
                        accounts={opts.accounts}
                        valueOf={a => String(a.account_id)}
                        value={accountId || null}
                        onChange={v => { setAccountId(v ?? ''); setError(null); }}
                        showWhere={false}
                        badges={a => <Badge size="xs" color={a.fund_account_role === 'RECEIVE' ? 'info' : 'default'}>{roleText(a)}</Badge>}
                        labelSuffix={a => ` · ${roleText(a)}`}
                        placeholder={t('fundBankItem.pickAccount')}
                        disabled={saving}
                      />
                      {account && (
                        <div className="text-xs text-subtle mt-1 tabular-nums">
                          {t('fundBankItem.systemBalance', { amount: fmtCurrency(account.system_balance) })}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-col min-w-0">
                      <label className="form-label">{t('fundBankItem.kindLabel')}</label>
                      <Select
                        options={opts.kinds.map(k => ({ value: k.kind, label: kindLabel(k) }))}
                        value={kind || null}
                        onChange={v => { setKind((v as string) ?? ''); setError(null); setFieldError(null); }}
                        placeholder={t('fundBankItem.pickKind')}
                        searchable={false}
                        showChevron
                        disabled={saving}
                      />
                      {/* The direction comes with the kind — shown, never chosen (§5). */}
                      {kindRow && (
                        <div className="text-xs mt-1 flex items-center gap-1 text-subtle"
                          data-testid="bank-item-direction" data-direction={kindRow.money_direction}>
                          {kindRow.money_direction === 'IN'
                            ? <ArrowDownCircle size={13} className="text-success-fg" />
                            : <ArrowUpCircle size={13} className="text-danger-fg" />}
                          {t(`fundBankItem.direction_${kindRow.money_direction}`)}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-col">
                      <label className="form-label">{t('fundBankItem.amount')}</label>
                      <MaskedInput
                        mask="number"
                        decimalScale={2}
                        value={amount}
                        onChange={raw => { setAmount(raw); if (fieldError?.field === 'amount') setFieldError(null); }}
                        className="w-full"
                        error={fieldError?.field === 'amount'}
                        disabled={saving}
                      />
                      {fieldError?.field === 'amount' && <FormErrorMessage error={{ message: fieldError.message }} />}
                    </div>

                    {after != null && account && (
                      <div className="rounded-md bg-surface border border-line px-3 py-2 text-sm tabular-nums" data-testid="bank-item-effect">
                        {t('fundBankItem.effect', { before: fmtCurrency(account.system_balance), after: fmtCurrency(Math.round(after * 100) / 100) })}
                      </div>
                    )}

                    <div className="flex flex-col">
                      <label className="form-label">{t('fundBankItem.date')}</label>
                      <InputDatePicker
                        value={parseLocalDate(date)}
                        onChange={v => { setDate(toLocalDateStr(v)); if (fieldError?.field === 'date') setFieldError(null); }}
                        dateFormat={makeDatePickerFormat(i18n.language)}
                        locale={i18n.language}
                        calendar="gregorian"
                        typingMode={typing}
                        onTypingModeChange={setTyping}
                        typingMask="##/##/####"
                        typingPlaceholder="DD/MM/YYYY"
                        parseTypedDate={parseTypedDate}
                        endIcon={<Keyboard size={16} />}
                        onEndIconClick={() => setTyping(v => !v)}
                        error={futureDate || fieldError?.field === 'date'}
                        disabled={saving}
                      />
                      {futureDate
                        ? <FormErrorMessage error={{ message: t('fundBankItem.err.dateFuture') }} />
                        : fieldError?.field === 'date' && <FormErrorMessage error={{ message: fieldError.message }} />}
                      <FundDayClosedHint companyId={companyId} date={date} enabled={open && !!date && !futureDate} />
                    </div>

                    <div className="flex flex-col">
                      <label className="form-label">{t('fundBankItem.reference')}</label>
                      <Input value={reference} onChange={e => setReference(e.target.value)} maxLength={REF_MAX} className="w-full" disabled={saving} />
                    </div>

                    <div className="flex flex-col">
                      <label className="form-label">
                        {t('fundBankItem.note')}
                        {kindRow?.note_required && <span className="text-danger-fg"> *</span>}
                      </label>
                      <TextArea value={note} onChange={e => { setNote(e.target.value); if (fieldError?.field === 'note') setFieldError(null); }}
                        rows={2} maxLength={NOTE_MAX} className="w-full" error={fieldError?.field === 'note'} disabled={saving} />
                      {fieldError?.field === 'note' && <FormErrorMessage error={{ message: fieldError.message }} />}
                    </div>
                  </div>
                )}
              </div>

              <ModalErrorBand message={error} onDismiss={() => setError(null)} />

              <div className="modal-footer">
                <Button variant="ghost" onClick={handleClose} disabled={saving}>{t('common.cancel')}</Button>
                <Button color="primary" onClick={() => { void handleSubmit(); }} disabled={!canSubmit}
                  startIcon={saving ? <Loader2 className="animate-spin" /> : undefined} data-testid="bank-item-save">
                  {t('common.save')}
                </Button>
              </div>
            </>
          ) : result && (
            <ActionDoneView
              headline={t('fundBankItem.doneHeadline', { kind: bankItemKindName(t, result.kind, result.kind_name_th, i18n.language) })}
              contractCode={result.bill_code}
              contractLink={{ to: `/admin/fund-bills/${result.bill_id}`, onNavigate: forceClose }}
              detailRows={[
                { label: t('fundBankItem.amount'), value: `${result.signed_amount > 0 ? '+' : '−'}${fmtCurrency(result.amount)}`, emphasis: true },
                { label: t('fundBankItem.account'), value: result.account.account_name },
                { label: t('fundBankItem.balanceAfter'), value: `${fmtCurrency(result.account.balance_before)} → ${fmtCurrency(result.account.balance_after)}` },
              ]}
              extras={<span className="text-xs text-subtle">{t('fundBankItem.doneEvidenceHint')}</span>}
              onClose={forceClose}
            />
          )}
        </div>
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
