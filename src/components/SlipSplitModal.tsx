// Slip "รับแบบแบ่งยอด" (SPLIT) — UI_FEEDBACK/2026-12-14_IMPLEMENT_slip_split_and_fund_damage_close_2002_2005 §A.
// One slip pays several things in one press: installment, late fee, open bills.
// Every figure comes from fn_payment_submission_split_preview, read when the box
// opens (never per list row). The only sum worked out here is the typed parts
// against the slip amount, to know when the confirm button may open (§2).
// Starts on `default_parts`; `suggested_parts` fill only when the user presses
// the suggestion button. The 1930 "this slip can pay the contract off" reason is
// asked inside this box and sent with the split — never through the approve gate box.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Checkbox, FormErrorMessage, IconText, MaskedInput, Modal, TextArea } from 'tsp-form';
import { AlertTriangle, ArrowLeft, ArrowRight, ExternalLink, Info, Lightbulb, Loader2, Split } from 'lucide-react';
import { apiClient, ApiError } from '../lib/api';
import { fmtCurrency } from '../lib/format';
import { translateApiErrorNoRaw } from '../lib/apiErrors';
import { billDayShiftedText, type BillDay } from '../lib/billDay';
import { useBillDatePreview, useBillDayConfirm } from '../hooks/useBillDay';
import { useBillPaper, useDamageReceiptBills } from '../hooks/useBillPaper';
import { DamageReceiptButtons } from './DamageReceiptButtons';
import { ActionDoneView, type ActionDoneDetailRow } from '../pages/contracts/ActionDoneView';
import { ModalErrorBand } from './ModalErrorBand';
import { BillDayBlockedNotice } from './BillDayPreview';
import { DateTime } from './DateTime';
import { ContractLink } from './SlipActionSummary';
import type { SubmissionRow } from './SubmissionReviewPanel';

export type SplitPartKind = 'INSTALLMENT' | 'LATE_FEE' | 'BILL';
export type MoneyOwner = 'FUND' | 'COMPANY_PAYABLE' | 'HOLDING' | 'COMPANY' | string;

interface SplitPart { kind: SplitPartKind; amount: number; bill_id?: number }

interface SplitPreviewBill {
  bill_id: number;
  bill_code: string;
  status: string;
  total_amount: number;
  remaining: number;
  blocks_installment: boolean;
  payable_by_me: boolean;
  lines: { charge_type: string; amount: number; money_owner: MoneyOwner }[];
}

export interface SplitPreview {
  submission_id: number;
  submission_code: string | null;
  slip_amount: number;
  transfer_at: string | null;
  transaction_ref: string | null;
  contract_id: number;
  contract_code: string | null;
  company_type: string | null;
  allocation_mode: 'NONE' | 'OPTIONAL' | 'REQUIRED' | null;
  can_split: boolean;
  can_split_reason: 'NOTHING_TO_SPLIT' | 'NO_PERMISSION' | string | null;
  installment: { allowed: boolean; blocked_reason: string | null; due_now: number; outstanding: number; money_owner: MoneyOwner };
  late_fee: { balance: number; collect_permitted: boolean; blocked_reason: string | null; money_owner: MoneyOwner };
  bills: SplitPreviewBill[];
  default_parts: SplitPart[];
  suggested_parts: SplitPart[] | null;
  approve_gate: { required: boolean; slip_count: number; slips_total: number; count_unpaid: number; reason_code: string | null; residue_if_all_approved: number } | null;
}

interface SplitResultPart {
  kind: SplitPartKind;
  amount: number;
  bill_id: number;
  bill_code: string;
  bill_status: string;
  bill_payment_id: number | null;
  bill_date?: string | null;
  bill_day?: BillDay | null;
  lines?: { charge_type: string; amount: number; money_owner: MoneyOwner }[];
}

interface SplitResult {
  submission_id: number;
  submission_code: string | null;
  status: string;
  slip_amount: number;
  parts: SplitResultPart[];
  contract: { contract_id: number; contract_code: string | null; outstanding: number | null; late_fee_balance: number | null; allocation_mode: string | null };
  not_payoff_reason: string | null;
  approve_gate_passed: boolean;
  residue_after_split: number | null;
}

/** Whole satang — the parts are compared with the slip without float drift. */
const toSatang = (v: number | string | null | undefined) => Math.round((typeof v === 'string' ? parseFloat(v) || 0 : v ?? 0) * 100);

const REASON_MAX = 300;
// SPLIT_PARTS_INVALID reasons that mean "the contract moved while the box was open".
const STALE_REASONS = new Set([
  'INSTALLMENT_BLOCKED', 'INSTALLMENT_EXCEEDS_OUTSTANDING', 'LATE_FEE_EXCEEDS_BALANCE',
  'BILL_NOT_PAYABLE', 'BILL_AMOUNT_MISMATCH', 'SUM_MISMATCH',
]);
const STALE_CODES = new Set([
  'SALE.AUTH.PERMISSION_DENIED', 'FUND.AUTH.LATE_FEE_DENIED', 'SALE.STATE.BILL_NOT_OPEN',
  'SALE.STATE.BILL_ALREADY_PAID', 'SALE.VALIDATION.FUND_BRANCH_NO_CASH', 'SALE.VALIDATION.NO_LATE_FEE_BALANCE',
]);

type BadField = 'INSTALLMENT' | 'LATE_FEE' | 'ACCOUNT' | 'REASON' | `BILL_${number}` | null;

/** "Who gets this money" — one label per money_owner (§9). */
export function moneyOwnerText(owner: string | null | undefined, t: (k: string, o?: Record<string, unknown>) => string): string {
  if (!owner) return '';
  return t(`slipSplit.owner_${owner}`, { defaultValue: owner });
}

/** A part of a slip already split. A bill part is no longer "unpaid" once the split went
 *  through, so it reads "บิล", not the box's "บิลรอชำระ". */
export function splitPartLabel(kind: string, t: (k: string, o?: Record<string, unknown>) => string): string {
  return kind === 'BILL' ? t('slipSplit.kindPaid_BILL') : t(`slipSplit.kind_${kind}`);
}

/** "ค่างวด ฿3,528 · ค่าปรับ ฿2,250" — the parts of a slip already split. */
export function splitPartsShort(parts: NonNullable<SubmissionRow['split_parts']>, t: (k: string, o?: Record<string, unknown>) => string): string {
  return parts.map(p => `${splitPartLabel(p.kind, t)} ${fmtCurrency(p.amount)}`).join(' · ');
}

export function SlipSplitModal({
  open, row: rowProp, accountField, accountLabel, receiverWarning, bankAccountId, onAccountsStale,
  canGoPayoff, onGoPayoff, onClose, onStale, onFinished,
}: {
  open: boolean;
  row: SubmissionRow | null;
  /** The panel's own account label + picker (the approve one): one choice for both. */
  accountField: React.ReactNode;
  /** The picked account, as the confirm step names it. */
  accountLabel: string;
  /** The panel's receiver mismatch / no-match warnings, shown here too. */
  receiverWarning: React.ReactNode;
  bankAccountId: string;
  /** The account was refused as not this branch's: read the list again. */
  onAccountsStale: () => void;
  /** ไปปิดจบ is offered — the panel knows whether this person may pay off. */
  canGoPayoff: boolean;
  onGoPayoff: () => void;
  onClose: () => void;
  /** Someone else changed the slip meanwhile: the host says so and refreshes. */
  onStale: (message: string) => void;
  /** The done step was closed — the slip changed. */
  onFinished: () => void;
}) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const lastRow = useRef<SubmissionRow | null>(rowProp);
  if (rowProp) lastRow.current = rowProp;
  const row = rowProp ?? lastRow.current;

  const [view, setView] = useState<'form' | 'confirm' | 'done'>('form');
  const [inst, setInst] = useState('');
  const [fee, setFee] = useState('');
  const [bills, setBills] = useState<Set<number>>(new Set());
  const [reason, setReason] = useState('');
  const [reasonMissing, setReasonMissing] = useState(false);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const [badField, setBadField] = useState<BadField>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SplitResult | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [touched, setTouched] = useState(false);
  // default_parts are written once per opening, not again when the preview refetches.
  const filledFor = useRef<number | null>(null);

  useEffect(() => {
    if (open) {
      setView('form'); setInst(''); setFee(''); setBills(new Set()); setReason(''); setReasonMissing(false);
      setBadField(null); setBusy(false); setError(null); setResult(null); setTouched(false);
      filledFor.current = null;
    }
  }, [open]);

  const previewQuery = useQuery({
    queryKey: ['slip-split-preview', row?.id],
    queryFn: () => apiClient.rpc<SplitPreview>('fn_payment_submission_split_preview', { p_submission_id: row!.id }),
    enabled: open && !!row && view !== 'done',
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const preview = previewQuery.data;
  // After the split: a damage bill it paid gets its receipt button in that part's row. Quiet when
  // the list is slow or fails — the money is in, the box must keep saying so.
  const paper = useBillPaper();
  const damageBills = useDamageReceiptBills({
    contractId: result?.contract.contract_id,
    isFund: preview?.company_type === 'FINANCIER',
    enabled: view === 'done' && !!result?.parts.some(p => p.kind === 'BILL'),
  });

  const applyParts = (parts: SplitPart[] | null | undefined) => {
    const list = parts ?? [];
    const i = list.find(p => p.kind === 'INSTALLMENT');
    const f = list.find(p => p.kind === 'LATE_FEE');
    setInst(i ? String(i.amount) : '');
    setFee(f ? String(f.amount) : '');
    setBills(new Set(list.filter(p => p.kind === 'BILL' && p.bill_id != null).map(p => p.bill_id!)));
  };

  useEffect(() => {
    if (!open || !preview || filledFor.current === preview.submission_id) return;
    filledFor.current = preview.submission_id;
    applyParts(preview.default_parts);
  }, [open, preview]);

  // ── The one sum this box works out: the parts against the slip (§2). ──
  const instC = toSatang(inst);
  const feeC = toSatang(fee);
  const pickedBills = (preview?.bills ?? []).filter(b => bills.has(b.bill_id));
  const billsC = pickedBills.reduce((s, b) => s + toSatang(b.remaining), 0);
  const totalC = instC + feeC + billsC;
  const slipC = toSatang(preview?.slip_amount ?? row?.amount ?? 0);
  const diffC = slipC - totalC;

  const instBlocked = !!preview && (!preview.installment.allowed || preview.installment.blocked_reason != null);
  const feeShown = !!preview && preview.late_fee.balance > 0;
  const feeBlocked = !!preview && (!preview.late_fee.collect_permitted || preview.late_fee.blocked_reason != null);
  const instOver = !!preview && instC > toSatang(preview.installment.outstanding);
  const feeOver = !!preview && feeC > toSatang(preview.late_fee.balance);
  const partCount = (instC > 0 ? 1 : 0) + (feeC > 0 ? 1 : 0) + pickedBills.length;
  const needsReason = !!preview?.approve_gate?.required && instC > 0;
  const hasInst = instC > 0;
  const hasFee = feeC > 0 || pickedBills.length > 0;

  // The bill-day questions of the approve button, by which kinds of bill this
  // press makes: installment → CONTRACT_PAYMENT, late fee / bills → CONTRACT_FEE.
  const branchId = row?.branch_id ?? null;
  const payDay = useBillDatePreview(branchId, 'CONTRACT_PAYMENT', open && view !== 'done');
  const feeDay = useBillDatePreview(branchId, 'CONTRACT_FEE', open && view !== 'done');
  const payDayConfirm = useBillDayConfirm(payDay);
  const feeDayConfirm = useBillDayConfirm(feeDay);
  const payDayBlocked = hasInst && payDay.data?.state === 'BLOCKED';
  const feeDayBlocked = hasFee && feeDay.data?.state === 'BLOCKED';

  const ready = !!preview && preview.can_split && totalC === slipC && !instOver && !feeOver
    && partCount > 0 && !!bankAccountId && !(instBlocked && instC > 0) && !(feeBlocked && feeC > 0);

  const dirty = view !== 'done' && (touched || reason.trim() !== '');
  const forceClose = () => {
    setConfirmClose(false);
    const finished = view === 'done';
    onClose();
    if (finished) onFinished();
  };
  const handleClose = () => {
    if (busy) return;
    if (dirty) { setConfirmClose(true); return; }
    forceClose();
  };

  const parts: SplitPart[] = useMemo(() => [
    ...(instC > 0 ? [{ kind: 'INSTALLMENT' as const, amount: instC / 100 }] : []),
    ...(feeC > 0 ? [{ kind: 'LATE_FEE' as const, amount: feeC / 100 }] : []),
    ...pickedBills.map(b => ({ kind: 'BILL' as const, bill_id: b.bill_id, amount: toSatang(b.remaining) / 100 })),
  ], [instC, feeC, pickedBills]);

  const goConfirm = () => {
    if (!ready) return;
    if (needsReason && !reason.trim()) {
      setReasonMissing(true);
      reasonRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      reasonRef.current?.focus({ preventScroll: true });
      return;
    }
    setError(null);
    setView('confirm');
  };

  const refreshRows = () => {
    void queryClient.invalidateQueries({ queryKey: ['payment-submissions'] });
    if (row) void queryClient.invalidateQueries({ queryKey: ['chat-thread-submissions', row.contract_id] });
  };

  const submit = async () => {
    if (!row || !ready) return;
    setBusy(true);
    setError(null);
    setBadField(null);
    try {
      const res = await apiClient.rpc<SplitResult>('fn_payment_submission_split', {
        p_submission_id: row.id,
        p_parts: parts,
        p_bank_account_id: Number(bankAccountId),
        p_not_payoff_reason: needsReason ? reason.trim() : null,
      });
      setResult(res);
      setView('done');
      refreshRows();
      void queryClient.invalidateQueries({ queryKey: ['contract-actions', row.contract_id] });
      void queryClient.invalidateQueries({ queryKey: ['slip-payoff-preview'] });
    } catch (err) {
      const text = translateApiErrorNoRaw(err, t);
      if (err instanceof ApiError) {
        const p = (err.messageParams ?? {}) as Record<string, unknown>;
        if (err.code === 'SALE.STATE.SLIP_NOT_SPLITTABLE' || err.code === 'CORE.CONFLICT.ALREADY_REVIEWED') {
          onClose();
          onStale(text);
          return;
        }
        setView('form');
        if (err.code === 'SALE.VALIDATION.SPLIT_PARTS_INVALID') {
          const r = typeof p.reason === 'string' ? p.reason : '';
          const part = p.part as { kind?: string; bill_id?: number } | number | undefined;
          const hit = typeof part === 'number' ? parts[part] : part;
          if (hit?.kind === 'INSTALLMENT') setBadField('INSTALLMENT');
          else if (hit?.kind === 'LATE_FEE') setBadField('LATE_FEE');
          else if (hit?.kind === 'BILL' && hit.bill_id != null) setBadField(`BILL_${hit.bill_id}`);
          if (STALE_REASONS.has(r)) void previewQuery.refetch();
          if (r === 'SUM_MISMATCH') refreshRows();
        } else if (err.code === 'SALE.STATE.SLIP_COVERS_PAYOFF') {
          setReasonMissing(true);
          setBadField('REASON');
          void previewQuery.refetch();
        } else if (err.code === 'SALE.VALIDATION.TRANSFER_ACCOUNT_REQUIRED') {
          setBadField('ACCOUNT');
        } else if (err.code === 'SALE.VALIDATION.TRANSFER_ACCOUNT_NOT_A_CHANNEL_DEFAULT') {
          setBadField('ACCOUNT');
          onAccountsStale();
        } else if (STALE_CODES.has(err.code ?? '')) {
          void previewQuery.refetch();
        }
      } else {
        setView('form');
      }
      setError(text);
    } finally {
      setBusy(false);
    }
  };

  const confirmPress = () => {
    const run = () => { void submit(); };
    if (hasInst) payDayConfirm.guard(() => (hasFee ? feeDayConfirm.guard(run) : run()));
    else feeDayConfirm.guard(run);
  };

  const kindLabel = (k: SplitPartKind) => t(`slipSplit.kind_${k}`);
  const billLink = (id: number, code: string) => (
    <Link to={`/admin/accounting/bills/${id}`} target="_blank" className="text-primary-fg no-underline hover:underline tabular-nums">
      <IconText endIcon={<ExternalLink />}>{code}</IconText>
    </Link>
  );
  const billOwners = (b: SplitPreviewBill) => [...new Set(b.lines.map(l => l.money_owner))].map(o => moneyOwnerText(o, t)).join(' · ');
  const billKinds = (b: SplitPreviewBill) => [...new Set(b.lines.map(l => t(`serviceFee.svcType.${l.charge_type}`, { defaultValue: l.charge_type })))].join(' · ');

  const suggestionText = preview?.suggested_parts?.length
    ? preview.suggested_parts.map(p => {
      if (p.kind === 'BILL') {
        const b = preview.bills.find(x => x.bill_id === p.bill_id);
        return `${b?.bill_code ?? kindLabel('BILL')} ${fmtCurrency(p.amount)}`;
      }
      return `${kindLabel(p.kind)} ${fmtCurrency(p.amount)}`;
    }).join(' + ')
    : null;

  // ── Done ──
  const doneRows: ActionDoneDetailRow[] = result ? [
    ...(row ? [{ label: t('paymentSubmissions.contract'), value: <ContractLink row={row} onNavigate={forceClose} /> }] : []),
    ...result.parts.map(p => ({
      // A paid bill is named by what it charged (ค่าชดใช้ความเสียหาย …), from the answer's lines.
      label: p.kind === 'BILL'
        ? (p.lines?.length ? [...new Set(p.lines.map(l => t(`serviceFee.svcType.${l.charge_type}`, { defaultValue: l.charge_type })))].join(' · ') : splitPartLabel('BILL', t))
        : kindLabel(p.kind),
      value: (
        <span className="inline-flex items-center gap-1.5 flex-wrap justify-end">
          <span className="tabular-nums font-medium">{fmtCurrency(p.amount)}</span>
          {billLink(p.bill_id, p.bill_code)}
          <Badge size="xs" color={p.bill_status === 'PAID' ? 'success' : 'default'}>
            {t(`paymentSubmissions.billStatus_${p.bill_status}`, { defaultValue: p.bill_status })}
          </Badge>
          {p.kind === 'BILL' && damageBills.has(p.bill_id) && <DamageReceiptButtons billId={p.bill_id} paper={paper} />}
        </span>
      ),
    })),
    ...(result.contract.outstanding != null ? [{ label: t('slipSplit.doneOutstanding'), value: fmtCurrency(result.contract.outstanding), emphasis: true }] : []),
    ...(result.contract.late_fee_balance != null ? [{ label: t('slipSplit.doneLateFee'), value: fmtCurrency(result.contract.late_fee_balance) }] : []),
    ...(result.residue_after_split != null ? [{ label: t('slipSplit.doneResidue'), value: fmtCurrency(result.residue_after_split) }] : []),
    ...(result.not_payoff_reason ? [{ label: t('paymentSubmissions.gateReasonLabel'), value: result.not_payoff_reason }] : []),
  ] : [];
  const shiftedNotes = result
    ? result.parts
      .map(p => {
        const note = billDayShiftedText(p.bill_day, t, i18n.language);
        return note ? `${splitPartLabel(p.kind, t)} (${p.bill_code}): ${note}` : null;
      })
      .filter((s): s is string => !!s)
    : [];

  const errorLine = (field: BadField) => (badField === field && error ? <FormErrorMessage error={{ message: error }} /> : null);

  return (
    <>
      {paper.portal}
      <Modal open={open} onClose={handleClose} maxWidth="36rem" width="100%" ariaLabel={t('slipSplit.title')}>
        <div className="flex flex-col overflow-hidden" style={{ maxHeight: '90dvh' }} data-testid="slip-split">
          <div className="modal-header">
            <h2 className="modal-title">{view === 'confirm' ? t('slipSplit.confirmTitle') : t('slipSplit.title')}</h2>
            <button type="button" className="modal-close-btn" onClick={handleClose} aria-label="Close">×</button>
          </div>

          {view === 'done' && result ? (
            <ActionDoneView
              headline={t('slipSplit.doneHeadline', { amount: fmtCurrency(result.slip_amount) })}
              contractCode={result.submission_code ?? row?.code_display ?? ''}
              stateTransition={{
                from: t('paymentSubmissions.status_PENDING_REVIEW'),
                to: t('paymentSubmissions.status_APPROVED'),
                fromColor: 'warning',
                toColor: 'success',
              }}
              detailRows={doneRows}
              extras={shiftedNotes.length > 0 ? (
                <div className="flex flex-col gap-1 text-xs text-subtle" data-testid="slip-split-shifted">
                  {shiftedNotes.map((n, i) => <div key={i}>{n}</div>)}
                </div>
              ) : undefined}
              onClose={forceClose}
            />
          ) : (
            <>
              <div className="modal-content min-w-0">
                {!preview ? (
                  previewQuery.isError ? (
                    <div className="alert alert-danger">
                      <div className="alert-description text-xs">{translateApiErrorNoRaw(previewQuery.error, t)}</div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 text-sm text-subtle py-6 justify-center">
                      <Loader2 size={16} className="animate-spin" />{t('common.loading')}
                    </div>
                  )
                ) : view === 'confirm' ? (
                  <div className="flex flex-col gap-3 text-sm" data-testid="slip-split-confirm">
                    <p className="m-0">
                      {t('slipSplit.confirmLead', {
                        code: preview.submission_code ?? row?.code_display ?? '',
                        amount: fmtCurrency(preview.slip_amount),
                        account: accountLabel,
                      })}
                    </p>
                    <ul className="m-0 pl-5 list-disc flex flex-col gap-1.5">
                      {instC > 0 && (
                        <li>
                          <span className="font-medium">{kindLabel('INSTALLMENT')} {fmtCurrency(instC / 100)}</span>
                          {' → '}{t('slipSplit.confirmInstallment')}
                          <span className="text-subtle"> · {moneyOwnerText(preview.installment.money_owner, t)}</span>
                        </li>
                      )}
                      {feeC > 0 && (
                        <li>
                          <span className="font-medium">{kindLabel('LATE_FEE')} {fmtCurrency(feeC / 100)}</span>
                          {' → '}{t('slipSplit.confirmLateFee')}
                          <span className="text-subtle"> · {moneyOwnerText(preview.late_fee.money_owner, t)}</span>
                        </li>
                      )}
                      {pickedBills.map(b => (
                        <li key={b.bill_id}>
                          <span className="font-medium">{b.bill_code} ({billKinds(b)}) {fmtCurrency(b.remaining)}</span>
                          {' → '}{t('slipSplit.confirmBill')}
                          <span className="text-subtle"> · {billOwners(b)}</span>
                        </li>
                      ))}
                    </ul>
                    {needsReason && (
                      <div className="text-xs">
                        <span className="text-subtle">{t('paymentSubmissions.gateReasonLabel')}: </span>{reason.trim()}
                      </div>
                    )}
                    <div className="alert alert-warning">
                      <AlertTriangle size={16} />
                      <div className="alert-description text-xs">{t('slipSplit.confirmAfter')}</div>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col gap-3 min-w-0">
                    {/* What is being paid with (§A5 header): the slip and the account. */}
                    <div className="px-3 py-2.5 rounded-md bg-surface border border-line text-sm">
                      <div className="flex items-baseline gap-2 min-w-0">
                        <span className="font-medium truncate">{preview.submission_code ?? row?.code_display}</span>
                        <span className="flex-1" />
                        <span className="font-semibold tabular-nums shrink-0" data-testid="slip-split-slip-amount">{fmtCurrency(preview.slip_amount)}</span>
                      </div>
                      <div className="text-xs text-subtle mt-0.5 flex flex-wrap gap-x-2">
                        <span>{preview.contract_code}</span>
                        {preview.transfer_at && <span>· {t('paymentSubmissions.transferAt')} <DateTime value={preview.transfer_at} showTime /></span>}
                        {preview.transaction_ref && <span>· {t('paymentSubmissions.transactionRef')} {preview.transaction_ref}</span>}
                      </div>
                    </div>
                    <div className={badField === 'ACCOUNT' ? 'rounded-md ring-2 ring-danger p-1' : undefined}>
                      {accountField}
                      {errorLine('ACCOUNT')}
                    </div>
                    {receiverWarning}

                    {!preview.can_split ? (
                      <div className="alert alert-warning" data-testid="slip-split-cannot">
                        <Info size={16} />
                        <div className="alert-description text-sm">
                          {t(`slipSplit.cannot_${preview.can_split_reason ?? 'UNKNOWN'}`, { defaultValue: t('slipSplit.cannot_UNKNOWN') })}
                        </div>
                      </div>
                    ) : (
                      <p className="text-sm m-0">{t('slipSplit.lead', { amount: fmtCurrency(preview.slip_amount) })}</p>
                    )}

                    {/* §A9: a damage bill must be paid whole — no set of parts reaches the slip. */}
                    {preview.can_split && preview.allocation_mode === 'REQUIRED' && preview.suggested_parts == null && (
                      <div className="alert alert-warning" data-testid="slip-split-no-fit">
                        <AlertTriangle size={16} />
                        <div className="alert-description text-xs">{t('slipSplit.requiredNoFit')}</div>
                      </div>
                    )}

                    {suggestionText && preview.can_split && (
                      <Button
                        variant="outline" size="sm" startIcon={<Lightbulb size={14} />}
                        className="self-start" data-action="SPLIT_USE_SUGGESTION"
                        onClick={() => { applyParts(preview.suggested_parts); setTouched(true); setBadField(null); }}
                      >
                        {t('slipSplit.useSuggestion', { parts: suggestionText })}
                      </Button>
                    )}

                    <div className="rounded-md border border-line divide-y divide-line" data-testid="slip-split-rows">
                      {/* Installment — always shown; grey with its reason when blocked. */}
                      <div className={`px-3 py-2.5 flex items-start justify-between gap-3 ${instBlocked ? 'bg-surface-soft' : ''}`} data-split-row="INSTALLMENT">
                        <div className="min-w-0">
                          <div className={`text-sm font-medium ${instBlocked ? 'text-subtle' : ''}`}>{kindLabel('INSTALLMENT')}</div>
                          {instBlocked ? (
                            <div className="text-xs text-warning-fg">
                              {t(`slipSplit.blocked_${preview.installment.blocked_reason ?? 'NO_PERMISSION'}`, { defaultValue: preview.installment.blocked_reason ?? '' })}
                            </div>
                          ) : (
                            <div className="text-xs text-subtle">
                              {t('slipSplit.installmentFigures', { due: fmtCurrency(preview.installment.due_now), outstanding: fmtCurrency(preview.installment.outstanding) })}
                            </div>
                          )}
                          <div className="text-xs text-subtle">{moneyOwnerText(preview.installment.money_owner, t)}</div>
                          {instOver && <FormErrorMessage error={{ message: t('slipSplit.installmentOver', { max: fmtCurrency(preview.installment.outstanding) }) }} />}
                          {errorLine('INSTALLMENT')}
                        </div>
                        <div className="w-36 shrink-0 [&_input]:text-right">
                          <MaskedInput
                            mask="number" decimalScale={2} size="sm"
                            value={inst} placeholder="0"
                            onChange={(raw) => { setInst(raw); setTouched(true); }}
                            disabled={instBlocked || !preview.can_split}
                            error={instOver || badField === 'INSTALLMENT'}
                          />
                        </div>
                      </div>

                      {feeShown && (
                        <div className={`px-3 py-2.5 flex items-start justify-between gap-3 ${feeBlocked ? 'bg-surface-soft' : ''}`} data-split-row="LATE_FEE">
                          <div className="min-w-0">
                            <div className={`text-sm font-medium ${feeBlocked ? 'text-subtle' : ''}`}>{kindLabel('LATE_FEE')}</div>
                            {feeBlocked ? (
                              <div className="text-xs text-warning-fg">
                                {t(`slipSplit.blockedFee_${preview.late_fee.blocked_reason ?? 'NO_PERMISSION'}`, { defaultValue: preview.late_fee.blocked_reason ?? '' })}
                              </div>
                            ) : (
                              <div className="text-xs text-subtle">
                                {t('slipSplit.lateFeeFigures', { balance: fmtCurrency(preview.late_fee.balance) })}
                              </div>
                            )}
                            <div className="text-xs text-subtle">{moneyOwnerText(preview.late_fee.money_owner, t)}</div>
                            {feeOver && <FormErrorMessage error={{ message: t('slipSplit.lateFeeOver', { max: fmtCurrency(preview.late_fee.balance) }) }} />}
                            {errorLine('LATE_FEE')}
                          </div>
                          <div className="w-36 shrink-0 [&_input]:text-right">
                            <MaskedInput
                              mask="number" decimalScale={2} size="sm"
                              value={fee} placeholder="0"
                              onChange={(raw) => { setFee(raw); setTouched(true); }}
                              disabled={feeBlocked || !preview.can_split}
                              error={feeOver || badField === 'LATE_FEE'}
                            />
                          </div>
                        </div>
                      )}

                      {preview.bills.map(b => {
                        const blocked = !b.payable_by_me;
                        const checked = bills.has(b.bill_id);
                        return (
                          <div key={b.bill_id} className={`px-3 py-2.5 flex items-start justify-between gap-3 ${blocked ? 'bg-surface-soft' : ''}`} data-split-row={`BILL_${b.bill_id}`}>
                            <div className="flex items-start gap-2 min-w-0">
                              <span className="pt-0.5">
                                <Checkbox
                                  checked={checked}
                                  disabled={blocked || !preview.can_split}
                                  onChange={() => {
                                    setTouched(true);
                                    setBills(prev => {
                                      const next = new Set(prev);
                                      if (next.has(b.bill_id)) next.delete(b.bill_id); else next.add(b.bill_id);
                                      return next;
                                    });
                                  }}
                                  aria-label={b.bill_code}
                                />
                              </span>
                              <div className="min-w-0">
                                <div className="text-sm font-medium flex items-center gap-1.5 flex-wrap">
                                  <span className={blocked ? 'text-subtle' : ''}>{kindLabel('BILL')}</span>
                                  {billLink(b.bill_id, b.bill_code)}
                                  {b.blocks_installment && <Badge size="xs" color="warning">{t('slipSplit.blocksInstallment')}</Badge>}
                                </div>
                                <div className="text-xs text-subtle">{billKinds(b)}</div>
                                <div className="text-xs text-subtle">{billOwners(b)}</div>
                                {blocked && <div className="text-xs text-warning-fg">{t('slipSplit.billNotPayable')}</div>}
                                {errorLine(`BILL_${b.bill_id}`)}
                              </div>
                            </div>
                            <span className={`tabular-nums text-sm shrink-0 ${checked ? 'font-medium' : 'text-subtle'}`}>{fmtCurrency(b.remaining)}</span>
                          </div>
                        );
                      })}

                      {/* The sum, against the slip. */}
                      <div className="px-3 py-2.5 flex items-center justify-between gap-3 bg-surface" data-testid="slip-split-total">
                        <span className="text-sm font-medium">
                          {t('slipSplit.total', { total: fmtCurrency(totalC / 100), slip: fmtCurrency(slipC / 100) })}
                        </span>
                        <span className={`text-sm tabular-nums ${diffC === 0 ? 'text-success-fg' : 'text-warning-fg'}`}>
                          {diffC === 0
                            ? t('slipSplit.totalMatches')
                            : diffC > 0
                              ? t('slipSplit.totalShort', { amount: fmtCurrency(diffC / 100) })
                              : t('slipSplit.totalOver', { amount: fmtCurrency(-diffC / 100) })}
                        </span>
                      </div>
                    </div>

                    {/* mig 1930 inside the split box: an installment part on a slip
                        group that could pay the contract off needs the reason. */}
                    {needsReason && preview.can_split && (
                      <div className="flex flex-col gap-1.5 rounded-md border border-line p-3" data-testid="slip-split-gate">
                        <div className="text-sm font-medium">{t('paymentSubmissions.gateHeading')}</div>
                        {preview.approve_gate && (
                          <div className="text-xs text-subtle">
                            {t('slipSplit.gateOwes', { amount: fmtCurrency(preview.approve_gate.residue_if_all_approved) })}
                          </div>
                        )}
                        <label className="form-label mb-0">{t('paymentSubmissions.gateReasonLabel')} <span className="text-danger-fg">*</span></label>
                        <TextArea
                          ref={reasonRef}
                          value={reason}
                          maxLength={REASON_MAX}
                          rows={2}
                          disabled={busy}
                          placeholder={t('paymentSubmissions.gateReasonPlaceholder')}
                          error={reasonMissing}
                          onChange={(e) => { setReason(e.target.value); if (e.target.value.trim()) setReasonMissing(false); }}
                        />
                        <div className="flex items-start gap-2">
                          <div className="flex-1 min-w-0">
                            {reasonMissing && <FormErrorMessage error={{ message: t('paymentSubmissions.gateReasonRequired') }} />}
                          </div>
                          <span className="text-xs text-subtler tabular-nums shrink-0 mt-0.5">{reason.length}/{REASON_MAX}</span>
                        </div>
                        {canGoPayoff && (
                          <Button variant="outline" size="sm" className="self-start" onClick={onGoPayoff} data-action="SPLIT_GO_PAYOFF">
                            {t('paymentSubmissions.gateGoPayoff')}
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
              <ModalErrorBand message={badField ? null : error} onDismiss={() => setError(null)} />
              <div className="modal-footer flex-col items-stretch gap-2">
                {view === 'confirm' && (
                  <>
                    {payDayBlocked && <BillDayBlockedNotice preview={payDay.data} />}
                    {feeDayBlocked && <BillDayBlockedNotice preview={feeDay.data} />}
                  </>
                )}
                <div className="flex justify-end gap-2">
                  {view === 'confirm' ? (
                    <>
                      <Button variant="outline" size="sm" startIcon={<ArrowLeft size={14} />} disabled={busy} onClick={() => { setError(null); setView('form'); }}>
                        {t('common.back')}
                      </Button>
                      <Button
                        color="success" size="sm"
                        disabled={busy || !ready || payDayBlocked || feeDayBlocked}
                        startIcon={busy ? <Loader2 size={14} className="animate-spin" /> : <Split size={14} />}
                        onClick={confirmPress}
                        data-action="SPLIT_CONFIRM"
                      >
                        {busy ? t('common.loading') : t('slipSplit.confirmButton')}
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button variant="ghost" size="sm" onClick={handleClose} disabled={busy}>{t('common.cancel')}</Button>
                      {preview?.can_split && (
                        <Button
                          color="primary" size="sm" endIcon={<ArrowRight size={14} />}
                          disabled={!ready}
                          onClick={goConfirm}
                          data-action="SPLIT_NEXT"
                          data-blocked-reason={
                            !ready
                              ? (!bankAccountId ? 'account_required' : partCount === 0 ? 'no_parts' : instOver || feeOver ? 'over_ceiling' : totalC !== slipC ? 'sum_mismatch' : 'unavailable')
                              : undefined
                          }
                        >
                          {t('slipSplit.next')}
                        </Button>
                      )}
                    </>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </Modal>

      {payDayConfirm.dialog}
      {feeDayConfirm.dialog}

      <Modal open={confirmClose} onClose={() => setConfirmClose(false)} maxWidth="24rem" width="100%">
        <div className="modal-header"><h2 className="modal-title">{t('common.unsavedChanges')}</h2></div>
        <div className="modal-content"><p>{t('common.unsavedChangesMessage')}</p></div>
        <div className="modal-footer">
          <Button variant="ghost" size="sm" onClick={() => setConfirmClose(false)}>{t('common.cancel')}</Button>
          <Button color="danger" size="sm" onClick={forceClose}>{t('common.discard')}</Button>
        </div>
      </Modal>
    </>
  );
}
