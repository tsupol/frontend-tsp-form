import { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { Modal, Button, FormErrorMessage, MaskedInput, TextArea, IconText } from 'tsp-form';
import { AlertTriangle, ArrowLeft, ArrowRight, ExternalLink, FileSignature, Loader2, ReceiptText } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { fmtCurrency } from '../../lib/format';
import { ActionDoneView, type ActionDoneDetailRow } from './ActionDoneView';
import { BillDayBlockedNotice } from '../../components/BillDayPreview';
import { useBillDatePreview, useBillDayConfirm } from '../../hooks/useBillDay';
import { billDayDoneRow, type BillDay } from '../../lib/billDay';
import { ApiErrorBand } from '../../components/ApiErrorAlert';
import { useSignDocList } from './SignDocs';
import { ASSET_STATEMENT_KIND, type AssetStatementList } from './AssetStatements';

/* ─────────────────────────────────────────────────────────────────────────────
   Fund contract charge bill (mig 1997/1998) — DAMAGE_BILL_OPEN /
   RECOVERY_FEE_BILL_OPEN. One window for both buttons; the button fixes the
   charge type (never picked here). It only ISSUES an OPEN bill: the money is
   taken on the bill page by the fund collection team, and nothing here touches
   the instalments, the arrears, the late fee or the contract's state.

     DAMAGE_COMPENSATION → the fund's money, all of it.
     ASSET_RECOVERY_FEE  → company income: paid into the fund's account, then
                           owed to the company on the monthly fee statement.

   The amount is what the company negotiated — typed by the user, never filled
   or computed here. Who sees the buttons is the evaluator's is_permitted only.
   Work order: UI_FEEDBACK/2026-12-13_IMPLEMENT_fund_damage_and_recovery_bills_1997_1998.md
   ──────────────────────────────────────────────────────────────────────────── */

export type FundChargeType = 'DAMAGE_COMPENSATION' | 'ASSET_RECOVERY_FEE';

interface ContractForFundCharge {
  id: number;
  code: string;
  code_display?: string | null;
  branch_id?: number | null;
}

interface FundChargeBillResult {
  contract_id: number;
  contract_code: string | null;
  bill_id: number;
  bill_code: string;
  bill_status: string;
  charge_type: FundChargeType;
  total_amount: number;
  note: string;
  bill_date: string;
  bill_day?: BillDay | null;
}

const MIN_NOTE_LEN = 5;

export function FundChargeBillModal({ open, chargeType, contract, onClose, onSuccess }: {
  open: boolean;
  chargeType: FundChargeType | null;
  contract: ContractForFundCharge;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();

  // The parent clears the action on close; keep the last kind through the
  // closing animation so the window doesn't change its words as it leaves.
  const lastType = useRef<FundChargeType | null>(chargeType);
  if (chargeType) lastType.current = chargeType;
  const kind = chargeType ?? lastType.current ?? 'DAMAGE_COMPENSATION';

  const [view, setView] = useState<'form' | 'confirm' | 'done'>('form');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<FundChargeBillResult | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);

  useEffect(() => {
    if (!open) return;
    setView('form');
    setAmount('');
    setNote('');
    setError(null);
    setSubmitting(false);
    setResult(null);
    setConfirmClose(false);
  }, [open]);

  // Does the contract carry a signed "cannot present the device" statement (182)?
  // Information only: the bill can be issued either way (§3.1).
  const statements = useSignDocList<AssetStatementList>(ASSET_STATEMENT_KIND, contract.id, { enabled: open });
  const sealed = statements.data?.items.find(s => s.status === 'SEALED') ?? null;

  // Fund day close: which day the bill lands on — the same check as the late fee bill.
  const billDayPreview = useBillDatePreview(contract.branch_id ?? null, 'CONTRACT_FEE', open && view !== 'done');
  const billDayConfirm = useBillDayConfirm(billDayPreview);
  const billDayBlocked = billDayPreview.data?.state === 'BLOCKED';

  const amountNum = parseFloat(amount) || 0;
  const noteLen = note.trim().length;
  const formValid = amountNum > 0 && noteLen >= MIN_NOTE_LEN;
  const isDirty = amount !== '' || note !== '';

  const contractCode = contract.code_display ?? contract.code;
  const kindLabel = t(`serviceFee.svcType.${kind}`);

  const handleConfirm = async () => {
    if (!formValid || submitting || billDayBlocked) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiClient.rpc<FundChargeBillResult>('fn_fund_contract_bill_open', {
        p_contract_id: contract.id,
        p_charge_type: kind,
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

  const billPath = result ? `/admin/accounting/bills/${result.bill_id}` : '';
  const doneRows: ActionDoneDetailRow[] = result ? [
    {
      label: t('fundChargeBill.billCode'),
      value: (
        <Link to={billPath} target="_blank" className="text-primary-fg hover:underline inline-flex">
          <IconText endIcon={<ExternalLink />}>{result.bill_code}</IconText>
        </Link>
      ),
    },
    { label: t('fundChargeBill.kind'), value: t(`serviceFee.svcType.${result.charge_type}`) },
    { label: t('fundChargeBill.amount'), value: fmtCurrency(result.total_amount), emphasis: true },
    {
      label: t('fundChargeBill.status'),
      value: t('fundChargeBill.statusNotPaid', {
        status: t(`contract.billStatus_${result.bill_status}`, { defaultValue: result.bill_status }),
      }),
    },
    ...[billDayDoneRow(result.bill_day, t, i18n.language)].filter(r => r != null),
  ] : [];

  // Whose money it is and what it leaves alone — the same lines in the form and
  // in the confirm step (§4.1: the meaning must be exact).
  const meaningLines = (
    <>
      <div>
        <div className="text-xs text-subtle">{t('fundChargeBill.ownerLabel')}</div>
        <div className="font-medium">{t(`fundChargeBill.owner_${kind}`)}</div>
      </div>
      <div>
        <div className="text-xs text-subtle">{t('fundChargeBill.noEffectLabel')}</div>
        <div>{t('fundChargeBill.noEffect')}</div>
      </div>
    </>
  );

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="34rem" width="100%" ariaLabel={t(`fundChargeBill.title_${kind}`)}>
        <div className="flex flex-col overflow-hidden" style={{ maxHeight: '90dvh' }}>
          <div className="modal-header">
            <h2 className="modal-title">
              {view === 'confirm' ? t('fundChargeBill.confirmTitle') : t(`fundChargeBill.title_${kind}`)}
            </h2>
            <button type="button" className="modal-close-btn" onClick={handleClose} aria-label="Close">×</button>
          </div>

          {view === 'done' && result ? (
            <ActionDoneView
              headline={t('fundChargeBill.done')}
              contractCode={contractCode}
              contractLink={{ to: `/admin/contracts/search/${contract.id}`, onNavigate: forceClose }}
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
          ) : view === 'confirm' ? (
            <>
              <div className="modal-content min-w-0 flex flex-col gap-4">
                <div className="px-3 py-2.5 rounded-md bg-surface border border-line">
                  <div className="font-medium text-sm">{contractCode}</div>
                </div>
                <p className="text-sm m-0" data-testid="fund-charge-summary">
                  {t('fundChargeBill.confirmLead')}{' '}
                  <span className="font-semibold">{kindLabel} {fmtCurrency(amountNum)}</span>
                  {' · '}{t(`fundChargeBill.ownerShort_${kind}`)}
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
                    data-action={kind}
                  >
                    {submitting ? t('common.loading') : t('fundChargeBill.confirm')}
                  </Button>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="modal-content min-w-0 flex flex-col gap-4">
                {/* The record: contract code, and whether a signed statement backs it. */}
                <div className="px-3 py-2.5 rounded-md bg-surface border border-line">
                  <div className="font-medium text-sm">{contractCode}</div>
                  {statements.data && (
                    sealed ? (
                      <div className="text-xs text-subtle mt-0.5 flex items-center gap-1.5" data-testid="fund-charge-statement">
                        <FileSignature size={12} className="shrink-0" />
                        {t('fundChargeBill.statementSealed', { code: sealed.code_display })}
                      </div>
                    ) : (
                      <div className="text-xs text-warning-fg mt-0.5 flex items-center gap-1.5" data-testid="fund-charge-statement">
                        <AlertTriangle size={12} className="shrink-0" />
                        {t('fundChargeBill.statementNone')}
                      </div>
                    )
                  )}
                </div>

                <div className="flex flex-col gap-2 text-sm">
                  <div>
                    <div className="text-xs text-subtle">{t('fundChargeBill.whenLabel')}</div>
                    <div>{t(`fundChargeBill.when_${kind}`)}</div>
                  </div>
                  {meaningLines}
                  <div>
                    <div className="text-xs text-subtle">{t('fundChargeBill.afterLabel')}</div>
                    <div>{t(`fundChargeBill.after_${kind}`)}</div>
                  </div>
                </div>

                <div className="flex flex-col">
                  <label className="form-label">{t('fundChargeBill.amountLabel')}</label>
                  <MaskedInput
                    mask="number"
                    decimalScale={2}
                    value={amount}
                    onChange={setAmount}
                    className="w-full"
                  />
                  <div className="text-[11px] text-subtle mt-1">{t('fundChargeBill.amountHint')}</div>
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
