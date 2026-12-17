import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Modal, Button, FormErrorMessage, MaskedInput, TextArea, IconText } from 'tsp-form';
import { AlertTriangle, ArrowLeft, ArrowRight, ExternalLink, FileSignature, Loader2, ReceiptText } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { fmtCurrency } from '../../lib/format';
import { ActionDoneView, type ActionDoneDetailRow } from './ActionDoneView';
import { BillDayBlockedNotice } from '../../components/BillDayPreview';
import { ModalSubjectTitle } from '../../components/ModalSubjectTitle';
import { useBillDatePreview, useBillDayConfirm } from '../../hooks/useBillDay';
import { billDayDoneRow, type BillDay } from '../../lib/billDay';
import { ApiErrorBand } from '../../components/ApiErrorAlert';
import { useSignDocList } from './SignDocs';
import { ASSET_STATEMENT_KIND, type AssetStatementList } from './AssetStatements';
import { productName } from './contractUtils';

/* ─────────────────────────────────────────────────────────────────────────────
   Fund contract damage bill — DAMAGE_BILL_OPEN (mig 1997, split by mig 2047).

   The company negotiates ONE amount with the customer. The backend splits it:
   the fund's unrecovered capital first, anything above that owed to the company
   (a second bill line, ASSET_RECOVERY_FEE). Below the capital the fund takes a
   loss and the company gets 0 — allowed, only shown.

   Every figure on screen comes from `fn_fund_damage_bill_preview` (while typing)
   or from the bill-open answer's `split` (done step) — nothing is subtracted here.
   Next / Confirm wait for a preview of the amount currently typed.

   It only ISSUES an OPEN bill: the money is taken on the bill page by the fund
   collection team; nothing here touches the instalments, the arrears, the late
   fee, the contract's state, or the customer (no chat, no notification).
   Work orders: UI_FEEDBACK/2026-12-13_IMPLEMENT_fund_damage_and_recovery_bills_1997_1998.md
                UI_FEEDBACK/2026-12-17_IMPLEMENT_fund_damage_one_amount_split_2047.md
   ──────────────────────────────────────────────────────────────────────────── */

interface ContractForFundCharge {
  id: number;
  code: string;
  code_display?: string | null;
  branch_id?: number | null;
  product_display_name?: string | null;
}

/** fn_fund_damage_bill_preview — and `split` of the bill-open answer. */
interface DamageSplit {
  amount: number | null;
  capital_out: number;
  collected: number;
  /** The fund's capital not yet recovered = the real damage. */
  capital_left: number;
  fund_amount: number | null;
  company_amount: number | null;
  /** > 0 = the fund is still short after this money: its loss. */
  capital_left_after: number | null;
}

interface FundChargeBillResult {
  contract_id: number;
  contract_code: string | null;
  bill_id: number;
  bill_code: string;
  bill_status: string;
  total_amount: number;
  note: string;
  bill_date: string;
  bill_day?: BillDay | null;
  split?: DamageSplit | null;
}

const MIN_NOTE_LEN = 5;
const PREVIEW_DEBOUNCE_MS = 400;

function useDamagePreview(contractId: number, amount: number | null, enabled: boolean) {
  return useQuery({
    queryKey: ['fund-damage-preview', contractId, amount],
    queryFn: () => apiClient.rpc<DamageSplit>('fn_fund_damage_bill_preview', amount == null
      ? { p_contract_id: contractId }
      : { p_contract_id: contractId, p_amount: amount }),
    enabled,
    staleTime: 0,
    // A cached answer would show (and enable Next) before the fresh one lands.
    gcTime: 0,
    retry: false,
  });
}

/** company gets a margin / exactly the capital / the fund takes a loss. */
type SplitCase = 'margin' | 'even' | 'loss';
function splitCase(s: DamageSplit): SplitCase {
  if ((s.capital_left_after ?? 0) > 0) return 'loss';
  if ((s.company_amount ?? 0) > 0) return 'margin';
  return 'even';
}

export function FundChargeBillModal({ open, contract, onClose, onSuccess }: {
  open: boolean;
  contract: ContractForFundCharge;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();

  const [view, setView] = useState<'form' | 'confirm' | 'done'>('form');
  const [amount, setAmount] = useState('');
  const [previewAmount, setPreviewAmount] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<FundChargeBillResult | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);

  useEffect(() => {
    if (!open) return;
    setView('form');
    setAmount('');
    setPreviewAmount(null);
    setNote('');
    setError(null);
    setSubmitting(false);
    setResult(null);
    setConfirmClose(false);
  }, [open]);

  const amountNum = parseFloat(amount) || 0;

  // Ask for the split once typing pauses.
  useEffect(() => {
    if (amountNum <= 0) { setPreviewAmount(null); return; }
    const timer = setTimeout(() => setPreviewAmount(amountNum), PREVIEW_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [amountNum]);

  // The damage itself (capital not recovered), from the moment the window opens.
  const base = useDamagePreview(contract.id, null, open && view !== 'done');
  const capitalUnknown = base.error instanceof ApiError && base.error.code === 'SALE.STATE.FUND_CAPITAL_UNKNOWN';

  // The split of the amount typed. Only a preview of the amount on screen counts:
  // while a newer one is on its way nothing is shown, never the last amount's figures.
  const typed = useDamagePreview(
    contract.id, previewAmount,
    open && view !== 'done' && previewAmount != null && !capitalUnknown,
  );
  const current = previewAmount === amountNum;
  const split = current && typed.data && Number(typed.data.amount) === amountNum ? typed.data : null;
  const splitError = current && typed.error ? typed.error : null;
  const splitPending = amountNum > 0 && !split && !splitError;

  // Does the contract carry a signed "cannot present the device" statement (182)?
  // Information only: the bill can be issued either way.
  const statements = useSignDocList<AssetStatementList>(ASSET_STATEMENT_KIND, contract.id, { enabled: open });
  const sealed = statements.data?.items.find(s => s.status === 'SEALED') ?? null;

  // Fund day close: which day the bill lands on — the same check as the late fee bill.
  const billDayPreview = useBillDatePreview(contract.branch_id ?? null, 'CONTRACT_FEE', open && view !== 'done');
  const billDayConfirm = useBillDayConfirm(billDayPreview);
  const billDayBlocked = billDayPreview.data?.state === 'BLOCKED';

  const noteLen = note.trim().length;
  const formValid = amountNum > 0 && noteLen >= MIN_NOTE_LEN && !!split && !capitalUnknown;
  const isDirty = amount !== '' || note !== '';

  const contractCode = contract.code_display ?? contract.code;
  const contractPath = `/admin/contracts/search/${contract.id}`;
  const product = productName(contract.product_display_name);
  const title = t('fundChargeBill.title_DAMAGE_COMPENSATION');

  const handleConfirm = async () => {
    if (!formValid || submitting || billDayBlocked) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiClient.rpc<FundChargeBillResult>('fn_fund_contract_bill_open', {
        p_contract_id: contract.id,
        p_charge_type: 'DAMAGE_COMPENSATION',
        p_amount: amountNum,
        p_note: note.trim(),
      });
      setResult(res);
      setView('done');
      onSuccess();
    } catch (err) {
      setError(err);
      // No longer ACTIVE / WAIT_LEGAL_PROCESS: the buttons behind this window are stale.
      if (err instanceof ApiError && err.code === 'SALE.STATE.CONTRACT_NOT_ACTIVE') onSuccess();
    } finally {
      setSubmitting(false);
    }
  };

  const forceClose = () => { setConfirmClose(false); onClose(); };
  const handleClose = () => {
    if (view === 'done') { forceClose(); return; }
    if (isDirty) { setConfirmClose(true); return; }
    forceClose();
  };

  // The split's headline (company's margin / even / the fund's loss) and what the
  // fund gets back. Figures are the answer's fields as they came.
  const describeSplit = (s: DamageSplit) => {
    const kind = splitCase(s);
    const head = kind === 'margin'
      ? { label: t('fundChargeBill.split_margin'), value: `+${fmtCurrency(s.company_amount)}`, color: 'text-success-fg' }
      : kind === 'loss'
        ? { label: t('fundChargeBill.split_loss'), value: `−${fmtCurrency(s.capital_left_after)}`, color: 'text-danger-fg' }
        : { label: t('fundChargeBill.split_even'), value: null, color: 'text-fg' };
    const sub = kind === 'loss'
      ? t('fundChargeBill.splitSub_loss', { fund: fmtCurrency(s.fund_amount) })
      : t('fundChargeBill.splitSub_full', { fund: fmtCurrency(s.fund_amount) });
    return { kind, head, sub };
  };

  const billPath = result ? `/admin/accounting/bills/${result.bill_id}` : '';
  const doneSplit = result?.split ?? null;
  const doneRows: ActionDoneDetailRow[] = result ? [
    {
      label: t('fundChargeBill.billCode'),
      value: (
        <Link to={billPath} target="_blank" className="text-primary-fg hover:underline inline-flex">
          <IconText endIcon={<ExternalLink />}>{result.bill_code}</IconText>
        </Link>
      ),
    },
    { label: t('fundChargeBill.amount'), value: fmtCurrency(result.total_amount), emphasis: true },
    ...(doneSplit ? [
      { label: t('fundChargeBill.toFund'), value: fmtCurrency(doneSplit.fund_amount) },
      { label: t('fundChargeBill.toCompany'), value: fmtCurrency(doneSplit.company_amount) },
      ...((doneSplit.capital_left_after ?? 0) > 0
        ? [{
            label: t('fundChargeBill.split_loss'),
            value: <span className="text-danger-fg">−{fmtCurrency(doneSplit.capital_left_after)}</span>,
          }]
        : []),
    ] : []),
    {
      label: t('fundChargeBill.status'),
      value: t('fundChargeBill.statusNotPaid', {
        status: t(`contract.billStatus_${result.bill_status}`, { defaultValue: result.bill_status }),
      }),
    },
    ...[billDayDoneRow(result.bill_day, t, i18n.language)].filter(r => r != null),
  ] : [];

  const header = (
    <div className="modal-header items-start">
      <ModalSubjectTitle
        title={view === 'confirm' ? t('fundChargeBill.confirmTitle') : title}
        code={contractCode}
        to={contractPath}
      >
        {product && <span className="min-w-0">{product}</span>}
      </ModalSubjectTitle>
      <button type="button" className="modal-close-btn shrink-0" onClick={handleClose} aria-label="Close">×</button>
    </div>
  );

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="34rem" width="100%" ariaLabel={title}>
        <div className="flex flex-col overflow-hidden" style={{ maxHeight: '90dvh' }}>
          {view === 'done' && result ? (
            <>
              <div className="modal-header">
                <h2 className="modal-title">{title}</h2>
                <button type="button" className="modal-close-btn" onClick={handleClose} aria-label="Close">×</button>
              </div>
              <ActionDoneView
                headline={t('fundChargeBill.done')}
                contractCode={contractCode}
                contractLink={{ to: contractPath, onNavigate: forceClose }}
                billId={result.bill_id}
                detailRows={doneRows}
                extras={<div className="text-sm text-subtle">{t('fundChargeBill.collectorNote')}</div>}
                secondaryAction={{
                  label: t('fundChargeBill.goBill'),
                  to: billPath,
                  endIcon: <ArrowRight />,
                  isNextStep: true,
                  onClick: () => { forceClose(); navigate(billPath); },
                }}
                onClose={forceClose}
              />
            </>
          ) : view === 'confirm' && split ? (
            <>
              {header}
              <div className="modal-content min-w-0 flex flex-col gap-4">
                <p className="text-sm m-0" data-testid="fund-charge-summary">
                  {t('fundChargeBill.confirmLead')}{' '}
                  <span className="font-semibold">{t('fundChargeBill.confirmAmount', { amount: fmtCurrency(amountNum) })}</span>
                  {' — '}{t('fundChargeBill.confirmToFund', { fund: fmtCurrency(split.fund_amount) })}
                  {' · '}{t('fundChargeBill.confirmToCompany', { company: fmtCurrency(split.company_amount) })}
                  {splitCase(split) === 'loss' && (
                    <>
                      {' · '}
                      <span className="font-semibold text-danger-fg">
                        {t('fundChargeBill.confirmLoss', { loss: fmtCurrency(split.capital_left_after) })}
                      </span>
                    </>
                  )}
                  {' · '}{t('fundChargeBill.notPaidYet')}
                </p>
                <div className="flex flex-col gap-2 text-sm min-w-0">
                  <div>
                    <div className="text-xs text-subtle">{t('fundChargeBill.noEffectLabel')}</div>
                    <div>{t('fundChargeBill.noEffect')}</div>
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs text-subtle">{t('fundChargeBill.noteLabel')}</div>
                    <div className="whitespace-pre-wrap break-words">{note.trim()}</div>
                  </div>
                </div>
              </div>

              <ApiErrorBand error={error} onDismiss={() => setError(null)} onNavigate={forceClose} />
              <div className="modal-footer flex-col items-stretch gap-2">
                <BillDayBlockedNotice preview={billDayPreview.data} />
                <div className="flex justify-end gap-2">
                  <Button variant="outline" startIcon={<ArrowLeft />} disabled={submitting}
                    onClick={() => { setError(null); setView('form'); }}>
                    {t('fundChargeBill.back')}
                  </Button>
                  <Button
                    color="primary"
                    disabled={!formValid || submitting || billDayBlocked}
                    startIcon={submitting ? <Loader2 className="animate-spin" /> : <ReceiptText />}
                    onClick={() => billDayConfirm.guard(() => { void handleConfirm(); })}
                    data-action="DAMAGE_COMPENSATION"
                  >
                    {submitting ? t('common.loading') : t('fundChargeBill.confirm')}
                  </Button>
                </div>
              </div>
            </>
          ) : (
            <>
              {header}
              <div className="modal-content min-w-0 flex flex-col gap-4">
                {/* The real damage: the fund's capital not yet recovered. */}
                <div className="px-3 py-2.5 rounded-md bg-surface border border-line" data-testid="fund-damage-capital">
                  {capitalUnknown ? (
                    <IconText className="text-sm text-danger-fg" startIcon={<AlertTriangle />}>
                      {t('fundChargeBill.capitalUnknown')}
                    </IconText>
                  ) : base.error ? (
                    <div className="text-sm text-danger-fg">{translateApiError(base.error, t)}</div>
                  ) : (
                    <>
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="text-sm font-medium">{t('fundChargeBill.damageLabel')}</span>
                        {base.data
                          ? <span className="text-lg font-semibold tabular-nums">{fmtCurrency(base.data.capital_left)}</span>
                          : <span className="inline-block h-6 w-24 rounded bg-surface-soft animate-pulse" />}
                      </div>
                      <div className="text-xs text-subtle mt-0.5">
                        {base.data && base.data.capital_left === 0
                          ? t('fundChargeBill.damageZero')
                          : t('fundChargeBill.damageHint')}
                      </div>
                    </>
                  )}
                  {statements.data && (
                    <div className="mt-1.5" data-testid="fund-charge-statement">
                      {sealed ? (
                        <IconText className="text-xs text-subtle" startIcon={<FileSignature />}>
                          {t('fundChargeBill.statementSealed', { code: sealed.code_display })}
                        </IconText>
                      ) : (
                        <IconText className="text-xs text-warning-fg" startIcon={<AlertTriangle />}>
                          {t('fundChargeBill.statementNone')}
                        </IconText>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex flex-col">
                  <label className="form-label">{t('fundChargeBill.amountLabel')}</label>
                  <MaskedInput
                    mask="number"
                    decimalScale={2}
                    value={amount}
                    onChange={setAmount}
                    className="w-full"
                    disabled={capitalUnknown}
                  />
                  {/* The split as you type — or why there is none. */}
                  {amountNum > 0 && (
                    <div className="mt-2 text-sm min-h-[2.75rem]" data-testid="fund-damage-split">
                      {split ? (() => {
                        const { kind, head, sub } = describeSplit(split);
                        return (
                          <div data-split={kind}>
                            <div className="flex items-baseline justify-between gap-3">
                              <span className={`font-medium ${head.color}`}>{head.label}</span>
                              {head.value && <span className={`font-semibold tabular-nums ${head.color}`}>{head.value}</span>}
                            </div>
                            <div className="text-xs text-subtle mt-0.5">{sub}</div>
                          </div>
                        );
                      })() : splitError ? (
                        <div className="text-danger-fg">{translateApiError(splitError, t)}</div>
                      ) : splitPending ? (
                        <IconText className="text-subtle" startIcon={<Loader2 className="animate-spin" />}>
                          {t('fundChargeBill.splitLoading')}
                        </IconText>
                      ) : null}
                    </div>
                  )}
                </div>

                <div className="flex flex-col">
                  <label className="form-label">{t('fundChargeBill.noteLabel')}</label>
                  <TextArea
                    rows={2}
                    className="w-full"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    error={noteLen > 0 && noteLen < MIN_NOTE_LEN}
                    placeholder={t('fundChargeBill.notePlaceholder')}
                  />
                  {noteLen > 0 && noteLen < MIN_NOTE_LEN
                    ? <FormErrorMessage error={{ message: t('fundChargeBill.noteTooShort', { min: MIN_NOTE_LEN }) }} />
                    : <div className="text-[11px] text-subtle mt-1">{t('fundChargeBill.noteHint', { min: MIN_NOTE_LEN })}</div>}
                </div>

                {/* What it is and what it leaves alone — under the figures (§3.3). */}
                <div className="flex flex-col gap-2 text-sm">
                  <div>
                    <div className="text-xs text-subtle">{t('fundChargeBill.whenLabel')}</div>
                    <div>{t('fundChargeBill.when_DAMAGE_COMPENSATION')}</div>
                  </div>
                  <div>
                    <div className="text-xs text-subtle">{t('fundChargeBill.ownerLabel')}</div>
                    <div>{t('fundChargeBill.owner_DAMAGE_COMPENSATION')}</div>
                  </div>
                  <div>
                    <div className="text-xs text-subtle">{t('fundChargeBill.noEffectLabel')}</div>
                    <div>{t('fundChargeBill.noEffect')}</div>
                  </div>
                  <div>
                    <div className="text-xs text-subtle">{t('fundChargeBill.afterLabel')}</div>
                    <div>{t('fundChargeBill.after_DAMAGE_COMPENSATION')}</div>
                  </div>
                </div>

                <div className="alert alert-warning">
                  <AlertTriangle size={16} />
                  <div className="alert-description">{t('fundChargeBill.onePerContract')}</div>
                </div>
              </div>

              <ApiErrorBand error={error} onDismiss={() => setError(null)} onNavigate={forceClose} />
              <div className="modal-footer">
                <Button variant="outline" onClick={handleClose}>{t('common.cancel')}</Button>
                <Button
                  color="primary"
                  disabled={!formValid}
                  endIcon={<ArrowRight />}
                  onClick={() => { setError(null); setView('confirm'); }}
                >
                  {t('fundChargeBill.next')}
                </Button>
              </div>
            </>
          )}
        </div>
      </Modal>

      {billDayConfirm.dialog}

      <Modal open={confirmClose} onClose={() => setConfirmClose(false)} maxWidth="24rem" width="100%">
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
