// Early payoff from a customer's slip (UI_FEEDBACK/2026-10-16_DELIVERY_slip_early_payoff,
// mig 1452). The slip review drawer gains a third action, ปิดจบ: the slip's money
// settles every unpaid installment on a CONTRACT_PAYOFF bill instead of paying one
// installment. Every figure here comes from fn_payment_submission_payoff_preview —
// the screen never works out the payoff amount or the discount itself.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Badge, Button, FormErrorMessage, IconText, Modal, TextArea } from 'tsp-form';
import { AlertTriangle, ExternalLink } from 'lucide-react';
import { apiClient, ApiError } from '../lib/api';
import { fmtCurrency } from '../lib/format';
import { prepareErrorParams, slipGroupKey, translateApiError, translateErrorCode } from '../lib/apiErrors';
import { useAuth } from '../contexts/AuthContext';
import { useMyPermissions } from '../hooks/useMyPermissions';
import { PickList, PickRow } from './PickRow';
import { ActionDoneView, type ActionDoneDetailRow } from '../pages/contracts/ActionDoneView';
import { BranchPinInput } from './BranchPinInput';
import { BranchPaymentAccountField } from './BranchPaymentAccountField';
import { ModalErrorBand } from './ModalErrorBand';
import type { SubmissionRow } from './SubmissionReviewPanel';
import { FormulaText, discountText, pctText, type PayoffFormula } from '../pages/contracts/PayoffFormula';

export type PayoffPhase =
  | 'WAITING_DISCOUNT_APPROVAL' | 'READY_TO_FINISH' | 'DISCOUNT_REJECTED' | 'DONE' | 'BILL_GONE';

export interface PayoffPreview {
  contract: {
    id: number;
    code_display: string;
    state: string;
    commercial_model: string;
    paid_installment_count: number;
    total_installments: number;
  };
  payoff: { gross_remaining: number; count_unpaid: number; net: number; fin1_discount: number };
  /** `applied` (mig 1929) = what the top-level figures deduct; `total` = all three balances. */
  wallets: { insurance: number; credit: number; saving: number; total: number; applied?: number };
  cap: { enabled: boolean; max_pct: number; max_amount: number; base?: number; commercial_model?: string } | null;
  /** The opened slip alone — kept for old screens; the payoff counts `slips_total`. */
  slip_amount: number;
  /** mig 1736: every pending slip of the contract counted together (one entry
   *  when the slip is alone), the opened one marked `is_current`. */
  slips?: PayoffSlip[];
  slips_total?: number;
  slip_count?: number;
  /** Pending slips of the contract that are NOT counted, with why. */
  excluded?: PayoffExcludedSlip[];
  /** Set = pressing ปิดจบ pays this payoff bill, already opened at the counter
   *  (= payoff_bill.bill_id) — no new bill, no discount reason asked. */
  adopt_bill_id?: number | null;
  implied_discount: number;
  needs_approval: boolean;
  /** mig 1887: FORMULA = the fund's own payoff formula · FIN1_FORMULA · FIN2_CAP. */
  discount_mode?: string;
  /** true = the slips land on the formula's step back: a reason is required, no approval. */
  reason_required?: boolean;
  formula?: PayoffFormula | null;
  payoff_bill: {
    bill_id: number;
    code_display: string;
    status: string;
    total_amount: number;
    discount_amount: number | null;
    discount_approval_status: string | null;
    discount_decision_reason: string | null;
  } | null;
  phase: string;
  verdict: 'OK' | 'OK_NEEDS_APPROVAL' | 'BLOCKED';
  reason_code: string | null;
  reason_params: Record<string, unknown>;
  next_step_code: string;
  late_fee_balance: number;
  after_payoff: {
    contract_stays_active: boolean;
    late_fee_balance: number;
    contract_complete_blocked_by: string[];
    /** mig 1929: insurance left for the branch manager to pay back (KEEP); 0 on USE. */
    insurance_kept?: number;
  };
  /** mig 1929: true = the contract has insurance and nobody chose yet — the window
   *  asks หัก / ไม่หัก, and every figure comes from `insurance_options`. While true the
   *  top-level figures are the USE way's and `verdict` reads BLOCKED: never use them. */
  insurance_choice_required?: boolean;
  /** The way stored on the bound payoff ('USE' / 'KEEP'); null = no insurance or not chosen. */
  insurance_choice?: InsuranceChoice | null;
  /** Both ways' figures while unbound and the contract has insurance; else null. */
  insurance_options?: { use: PayoffOption; keep: PayoffOption } | null;
  /** mig 1930: approving this slip as an installment leaves the customer owing. */
  approve_gate?: ApproveGate | null;
  /** Only meaningful while approve_gate.required: may this user press ปิดจบ. */
  payoff_allowed_for_me?: boolean | null;
}

export type InsuranceChoice = 'USE' | 'KEEP';

/** One way of the insurance choice (mig 1929 §6.1): every figure the window shows. */
export interface PayoffOption {
  verdict: 'OK' | 'OK_NEEDS_APPROVAL' | 'BLOCKED';
  reason_code: string | null;
  reason_params: Record<string, unknown>;
  next_step_code: string;
  needs_approval: boolean;
  reason_required: boolean;
  implied_discount: number;
  insurance_applied: number;
  insurance_kept: number;
  wallets_applied: number;
  cash_required_after_wallets: number;
  adopt_bill_id: number | null;
  payoff_bill: PayoffPreview['payoff_bill'];
}

export interface ApproveGate {
  required: boolean;
  residue_if_all_approved: number;
  count_unpaid: number;
  slips_total: number;
  slip_count: number;
  reason_code: string | null;
}

export interface PayoffSlip {
  id: number;
  code_display: string;
  amount: number;
  status: string;
  transfer_at: string | null;
  transaction_ref: string | null;
  is_current: boolean;
}

export interface PayoffExcludedSlip {
  id: number;
  code_display: string;
  amount: number;
  dup_of_submission_id: number | null;
  reason: 'DUPLICATE' | 'CURRENT_IS_DUPLICATE';
}

interface PayoffResult {
  status: string;
  phase: string;
  next_step_code: string;
  payoff_bill: {
    bill_id: number;
    code_display: string;
    status: string;
    total_amount: number;
    gross?: number;
    discount_amount: number | null;
    installments_count?: number;
  } | null;
  payments?: { method: string; amount: number; submission_code_display?: string }[];
  slips?: { code_display: string; amount: number; status: string }[];
  slips_total?: number;
  contract?: {
    id: number; code_display: string; paid_installment_count: number; total_installments: number; late_fee_balance: number;
    /** mig 1929: every step left before the contract can close (LATE_FEE, INSURANCE_BALANCE, …). */
    contract_complete_blocked_by?: string[];
    insurance_balance?: number;
  };
  insurance_choice?: InsuranceChoice | null;
}

interface WithdrawResult {
  cancelled_bill: { bill_id: number; code_display: string; status: string } | null;
  /** mig 1736: every slip of the group, back to an ordinary pending slip. */
  released_submission_ids?: number[];
}

/** The words a person reads for a blocked payoff — the same sentence the review
 *  RPC would answer with, built from the preview's reason_code + reason_params. */
/** "สลิปนี้ปิดจบได้" in two short lines under the band's title: what ปิดจบ gives
 *  (per insurance way while one is still to be chosen) and what the customer
 *  still owes if the slips go in as installments (mig 1930). The figures in
 *  `<b>`, as FormulaText. The approve box keeps the full rows (PayoffChoiceLines). */
const LIT = { b: <strong className="font-semibold text-fg tabular-nums" /> };
export function PayoffOfferedLines({ preview }: { preview: PayoffPreview }) {
  const options = preview.insurance_choice_required ? preview.insurance_options ?? null : null;
  const ways = options
    ? (['use', 'keep'] as const).filter(k => options[k].verdict !== 'BLOCKED')
      .map(k => ({ key: k === 'use' ? 'USE' : 'KEEP', amount: options[k].implied_discount }))
    : [{ key: null, amount: preview.implied_discount }];
  const gate = preview.approve_gate?.required ? preview.approve_gate : null;
  return (
    <>
      <div data-testid="slip-payoff-offered-discount">
        {ways.map((w, i) => (
          <span key={w.key ?? 'one'}>
            {i > 0 && ' · '}
            <Trans
              i18nKey={w.key ? `paymentSubmissions.payoffOfferedWay_${w.key}` : 'paymentSubmissions.payoffOfferedDiscount'}
              values={{ amount: fmtCurrency(w.amount) }}
              components={LIT}
            />
          </span>
        ))}
      </div>
      {gate && (
        <div data-testid="slip-payoff-offered-owes">
          <Trans
            i18nKey={gate.slip_count > 1 ? 'paymentSubmissions.payoffOfferedOwesMulti' : 'paymentSubmissions.payoffOfferedOwes'}
            values={{ amount: fmtCurrency(gate.residue_if_all_approved), count: gate.slip_count, total: fmtCurrency(gate.slips_total) }}
            components={LIT}
          />
        </div>
      )}
    </>
  );
}

/** A muted reason sentence with its figures lit, as FormulaText does with `<b>`
 *  (amounts, percents, counts). The reasons come from the error catalogue,
 *  shared with plain-text places, so the figures are found in the sentence
 *  rather than tagged in the strings. Not a code like SS-2610-001017-7. */
const FIGURE_RE = /(?<![\w-])(\d[\d,]*(?:\.\d+)?%?)(?![\w-])/g;
export function FiguresLit({ text }: { text: string }) {
  const parts = text.split(FIGURE_RE);
  return (
    <>
      {parts.map((part, i) => (i % 2 === 1
        ? <strong key={i} className="font-semibold text-fg tabular-nums">{part}</strong>
        : part))}
    </>
  );
}

export function payoffBlockedText(preview: PayoffPreview | undefined, t: ReturnType<typeof useTranslation>['t']): string {
  if (!preview?.reason_code) return '';
  // The fund's formula (mig 1887): the slips fall short of every tier. Say the
  // least the customer must transfer — with a step back, and on this tier.
  const rp = preview.reason_params ?? {};
  if (preview.reason_code === 'SALE.VALIDATION.PAYOFF_SLIP_DISCOUNT_EXCEEDS_CAP'
    && (preview.discount_mode === 'FORMULA' || typeof rp.formula_code === 'string')
    && typeof rp.min_slip_current === 'number') {
    const current = rp.min_slip_current;
    const min = typeof rp.min_slip === 'number' ? rp.min_slip : null;
    return min != null && min < current
      ? t('payoffFormula.slipBelowBoth', { min: fmtCurrency(min), current: fmtCurrency(current) })
      : t('payoffFormula.slipBelowOne', { current: fmtCurrency(current) });
  }
  const params = prepareErrorParams(preview.reason_params, t);
  const text = translateErrorCode(slipGroupKey(preview.reason_code, preview.reason_params), params, t)
    || translateErrorCode(preview.reason_code, params, t)
    || translateErrorCode(preview.reason_code.toLowerCase(), params, t)
    || translateErrorCode(`${preview.reason_code}_basic`, params, t)
    || preview.reason_code;
  // An open payoff bill the slips can't pay: whether its discount stands is part
  // of why (mig 1736 §5.1 example C).
  const discountStatus = preview.reason_params?.discount_approval_status;
  return typeof discountStatus === 'string' && preview.reason_code === 'BILL.CONFLICT.EARLY_PAYOFF_EXISTS'
    ? `${text} · ${t('contract.payoffDiscount_amount')}: ${t(`paymentSubmissions.payoffDiscountStatus_${discountStatus}`, { defaultValue: discountStatus })}`
    : text;
}

/** A slip payoff or its withdrawal changed every slip of the group, not only
 *  the opened one — refresh them all (lists and each slip's payoff preview). */
function useRefreshSlipGroup() {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: ['payment-submissions'] });
    queryClient.invalidateQueries({ queryKey: ['slip-payoff-preview'] });
  };
}

const PHASE_COLOR: Record<PayoffPhase, 'info' | 'success' | 'danger'> = {
  WAITING_DISCOUNT_APPROVAL: 'info',
  READY_TO_FINISH: 'success',
  DISCOUNT_REJECTED: 'danger',
  DONE: 'success',
  BILL_GONE: 'danger',
};

/** Marks a slip that is tied to a payoff bill, so it never reads as an ordinary
 *  slip waiting for review (whose อนุมัติ would then fail as locked). Beside it, the
 *  insurance way chosen (mig 1929 §4.5: payoff_use_insurance, never insurance_choice —
 *  that one turns null once the manager paid the insurance back). */
export function SlipPayoffBadge({ row }: { row: Pick<SubmissionRow, 'payoff_phase' | 'payoff_use_insurance'> }) {
  const { t } = useTranslation();
  const phase = row.payoff_phase;
  const used = row.payoff_use_insurance;
  if (!phase && used == null) return null;
  return (
    <>
      {phase && (
        <Badge size="xs" color={PHASE_COLOR[phase] ?? 'default'}>
          {t(`paymentSubmissions.payoffPhase_${phase}`)}
        </Badge>
      )}
      {used != null && (
        <Badge size="xs" color="default" data-testid="slip-payoff-insurance-badge">
          {t(used ? 'paymentSubmissions.payoffInsuranceBadge_USE' : 'paymentSubmissions.payoffInsuranceBadge_KEEP')}
        </Badge>
      )}
    </>
  );
}

/** "เลือกแล้ว: …" — the insurance way a bound payoff keeps (mig 1929 §4.3). Can't be
 *  changed here: changing it means withdrawing the payoff. */
function InsuranceChosenLine({ choice }: { choice: InsuranceChoice | null | undefined }) {
  const { t } = useTranslation();
  if (choice !== 'USE' && choice !== 'KEEP') return null;
  return (
    <div className="flex items-start justify-between gap-4" data-testid="slip-payoff-insurance-chosen">
      <span className="text-subtle shrink-0">{t('paymentSubmissions.payoffInsuranceChosenLabel')}</span>
      <span className="text-right">{t(`paymentSubmissions.payoffInsuranceChosen_${choice}`)}</span>
    </div>
  );
}

/** Drawer body block: where the payoff stands, the bill it is on, and the discount. */
export function SlipPayoffStatusBox({ row, preview, onNavigate, actions }: {
  row: SubmissionRow;
  preview: PayoffPreview | undefined;
  onNavigate: () => void;
  /** The payoff's own buttons (ปิดจบ, ถอนปิดจบ), at the box's foot. */
  actions?: ReactNode;
}) {
  const { t } = useTranslation();
  const phase = row.payoff_phase;
  if (!phase) return null;
  // Written out in full: a class name pieced together at runtime is never generated.
  const box =
    PHASE_COLOR[phase] === 'success' ? 'bg-success-soft border-success-border' :
    PHASE_COLOR[phase] === 'danger' ? 'bg-danger-soft border-danger-border' :
    'bg-info-soft border-info-border';
  const title =
    PHASE_COLOR[phase] === 'success' ? 'text-success-fg' :
    PHASE_COLOR[phase] === 'danger' ? 'text-danger-fg' :
    'text-info-fg';
  const decisionReason = preview?.payoff_bill?.discount_decision_reason;
  return (
    <div className={`px-3 py-2.5 rounded-md border ${box}`}>
      <div className={`text-sm font-medium ${title}`}>{t(`paymentSubmissions.payoffPhase_${phase}`)}</div>
      <div className="text-xs text-subtle mt-1">{t(`paymentSubmissions.payoffPhaseHint_${phase}`)}</div>
      {phase === 'DISCOUNT_REJECTED' && decisionReason && (
        <div className="text-xs text-subtle mt-1">
          {t('contract.payoffDiscount_decisionReason')}: {decisionReason}
        </div>
      )}
      <div className="mt-2 space-y-1 text-sm">
        <InsuranceChosenLine choice={preview?.insurance_choice} />
        {/* ไม่หัก: the insurance stays for the branch manager to pay back (mig 1929 §4.3). */}
        {preview?.insurance_choice === 'KEEP' && (preview.after_payoff?.insurance_kept ?? 0) > 0 && (
          <div className="flex items-start justify-between gap-4">
            <span className="text-subtle">{t('paymentSubmissions.payoffInsuranceKeptLine')}</span>
            <span className="tabular-nums">{fmtCurrency(preview.after_payoff.insurance_kept ?? 0)}</span>
          </div>
        )}
        {row.payoff_bill_id != null && (
          <div className="flex items-start justify-between gap-4">
            <span className="text-subtle shrink-0">{t('paymentSubmissions.payoffBill')}</span>
            <span className="text-right inline-flex items-center gap-1.5 flex-wrap justify-end">
              <Link
                to={`/admin/accounting/bills/${row.payoff_bill_id}`}
                className="text-primary-fg no-underline hover:underline tabular-nums"
                onClick={onNavigate}
              >
                <IconText endIcon={<ExternalLink />}>{row.payoff_bill_code_display}</IconText>
              </Link>
              {row.payoff_bill_status && (
                <Badge size="xs" color={row.payoff_bill_status === 'VOIDED' ? 'danger' : 'default'}>
                  {t(`paymentSubmissions.billStatus_${row.payoff_bill_status}`, { defaultValue: row.payoff_bill_status })}
                </Badge>
              )}
            </span>
          </div>
        )}
        {row.payoff_bill_total != null && (
          <div className="flex items-start justify-between gap-4">
            <span className="text-subtle shrink-0">{t('paymentSubmissions.payoffBillTotal')}</span>
            <span className="tabular-nums">{fmtCurrency(row.payoff_bill_total)}</span>
          </div>
        )}
        {row.payoff_discount_amount != null && row.payoff_discount_amount > 0 && (
          <div className="flex items-start justify-between gap-4">
            <span className="text-subtle shrink-0">{t('contract.payoffDiscount_amount')}</span>
            <span className="tabular-nums">
              {discountText(row.payoff_discount_amount)}
              {row.payoff_discount_status && (
                <span className="text-xs text-subtle"> · {t(`paymentSubmissions.payoffDiscountStatus_${row.payoff_discount_status}`, { defaultValue: row.payoff_discount_status })}</span>
              )}
            </span>
          </div>
        )}
      </div>
      {actions && <div className="flex justify-end gap-2 mt-2.5">{actions}</div>}
    </div>
  );
}

function Line({ label, value, emphasis, sub, muted }: {
  label: React.ReactNode; value: string; emphasis?: boolean; sub?: React.ReactNode; muted?: boolean;
}) {
  return (
    <div className={`flex items-start justify-between gap-4 px-3 py-2 ${muted ? 'text-subtler' : ''}`}>
      <span className={muted ? '' : 'text-subtle'}>
        {label}
        {sub && <span className="block text-xs text-subtler">{sub}</span>}
      </span>
      <span className={`tabular-nums text-right ${emphasis ? 'font-semibold' : ''}`}>{value}</span>
    </div>
  );
}

/** Keeps the last non-null value through a modal's close transition. */
function useLast<T>(value: T | null | undefined): T | null {
  const ref = useRef<T | null>(value ?? null);
  if (value != null) ref.current = value;
  return value ?? ref.current;
}

export function SlipPayoffConfirmModal({
  open, row: rowProp, preview: previewProp, onClose, onFinished, onMustSplit,
}: {
  open: boolean;
  row: SubmissionRow | null;
  preview: PayoffPreview | undefined;
  onClose: () => void;
  /** The done view was dismissed after a successful press — the slip changed. */
  onFinished: () => void;
  /** SALE.STATE.SLIP_MUST_SPLIT (mig 2002): a damage bill is open, the slip can only
   *  be split — the host reads the slip again and opens the split box. */
  onMustSplit?: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { hasPermission } = useMyPermissions();
  const refreshGroup = useRefreshSlipGroup();
  const row = useLast(rowProp);
  const preview = useLast(previewProp);
  const [view, setView] = useState<'form' | 'done'>('form');
  // mig 1929: หัก / ไม่หัก เงินประกัน. Never preselected, never remembered (owner).
  const [choice, setChoice] = useState<InsuranceChoice | null>(null);
  const [reason, setReason] = useState('');
  const [reasonMissing, setReasonMissing] = useState(false);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PayoffResult | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  // The slip's money lands on the payoff bill as a TRANSFER payment, and a bill
  // payment only takes one of the branch's two channel accounts — not any account
  // of the branch (the drawer's approve list). Same picker the contract payoff uses.
  const [accountId, setAccountId] = useState<number | null>(null);

  const [stale, setStale] = useState(false);
  useEffect(() => {
    if (open) { setStale(false); setView('form'); setChoice(null); setReason(''); setReasonMissing(false); setError(null); setResult(null); setBusy(false); }
  }, [open, rowProp?.id]);

  // mig 1929: a contract with insurance and no way chosen yet. The top-level
  // figures are then the หัก way's, so every figure below comes from the chosen
  // way (`opt`) — and before a choice nothing is decided: no discount, no reason.
  const choosing = preview?.insurance_choice_required === true && !!preview.insurance_options;
  const opt: PayoffOption | null = choosing && choice
    ? preview!.insurance_options![choice === 'USE' ? 'use' : 'keep']
    : null;
  const undecided = choosing && !opt;
  const fig = choosing ? opt : preview;

  // The first press of a FIN2 slip below the payoff figure asks for a discount and
  // needs a reason; the second press (discount already agreed) needs nothing more.
  const asksDiscount = !!fig && fig.needs_approval && !fig.payoff_bill;
  // The fund's formula (mig 1887): slips at the step-back figure need a reason,
  // but no approval — the payoff finishes on this press.
  const asksFormulaReason = !!fig && !!fig.reason_required && !fig.payoff_bill && !asksDiscount;
  const asksReason = asksDiscount || asksFormulaReason;
  const slipFormula = preview?.discount_mode === 'FORMULA' ? preview.formula ?? null : null;
  const slipStep = slipFormula
    ? (asksFormulaReason ? slipFormula.step_back : slipFormula.current)
    : null;
  const finishing = preview?.phase === 'READY_TO_FINISH';
  const dirty = view === 'form' && reason.trim() !== '';

  const forceClose = () => {
    setConfirmClose(false);
    const finished = view === 'done' || stale;
    onClose();
    if (finished) { refreshGroup(); onFinished(); }
  };
  const handleClose = () => {
    if (busy) return;
    if (dirty) { setConfirmClose(true); return; }
    forceClose();
  };

  const submit = async () => {
    if (!row || !preview || accountId == null || undecided) return;
    // The button stays pressable: a greyed button never said a reason was missing.
    // Pressing without one shows it at the field and takes the user there.
    if (asksReason && !reason.trim()) {
      setReasonMissing(true);
      reasonRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      reasonRef.current?.focus({ preventScroll: true });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await apiClient.rpc<PayoffResult>('fn_payment_submission_review', {
        p_submission_id: row.id,
        p_action: 'PAYOFF',
        p_bank_account_id: accountId,
        p_discount_reason: asksReason ? reason.trim() : null,
        // Only on the first press, once a way is chosen (mig 1929 §6.2) — never on
        // the second press or on a contract without insurance.
        ...(choosing ? { p_use_insurance: choice === 'USE' } : {}),
      });
      setResult(res);
      setView('done');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'SALE.STATE.SLIP_MUST_SPLIT' && onMustSplit) { onMustSplit(); return; }
      setError(translateApiError(err, t));
      // Someone else got there first: refresh the list when this window closes.
      if (err instanceof ApiError && err.code === 'CORE.CONFLICT.ALREADY_REVIEWED') setStale(true);
      // The way was chosen elsewhere, or the window is out of date: read the slip again.
      if (err instanceof ApiError && (err.code === 'SALE.STATE.PAYOFF_INSURANCE_CHOICE_LOCKED'
        || err.code === 'SALE.VALIDATION.PAYOFF_INSURANCE_CHOICE_REQUIRED')) {
        setChoice(null);
        void queryClient.invalidateQueries({ queryKey: ['slip-payoff-preview'] });
      }
    } finally {
      setBusy(false);
    }
  };

  // Credit and saving are deducted on both ways; insurance follows the way (mig 1929 §4.2/§4.3).
  const walletLines = preview
    ? (['credit', 'saving'] as const).filter(k => (preview.wallets?.[k] ?? 0) > 0)
    : [];
  const insuranceWay: InsuranceChoice | null = choosing ? choice : (preview?.insurance_choice ?? null);
  const insuranceDeducted = choosing
    ? opt?.insurance_applied ?? 0
    : insuranceWay === 'KEEP' ? 0 : preview?.wallets?.insurance ?? 0;
  const insuranceKept = choosing
    ? opt?.insurance_kept ?? 0
    : insuranceWay === 'KEEP' ? preview?.after_payoff?.insurance_kept ?? 0 : 0;
  const lateFeeAfter = preview?.after_payoff?.late_fee_balance ?? preview?.late_fee_balance ?? 0;
  const capBase = preview?.cap?.base ?? preview?.payoff.gross_remaining ?? 0;
  // mig 1736: the payoff counts every pending slip of the contract together.
  const slips = preview?.slips ?? [];
  const slipCount = preview?.slip_count ?? 1;
  const multi = slipCount > 1;
  const slipsTotal = preview?.slips_total ?? preview?.slip_amount ?? 0;
  const excluded = preview?.excluded ?? [];
  // Paying a payoff bill already opened at the counter (not yet tied to slips).
  const adoptBill = fig?.adopt_bill_id != null ? fig.payoff_bill : null;

  const doneRows: ActionDoneDetailRow[] = [];
  if (result?.insurance_choice === 'USE' || result?.insurance_choice === 'KEEP') {
    doneRows.push({ label: t('paymentSubmissions.payoffInsuranceChosenLabel'), value: t(`paymentSubmissions.payoffInsuranceChosen_${result.insurance_choice}`) });
  }
  if (result?.payoff_bill) {
    doneRows.push({ label: t('paymentSubmissions.payoffBill'), value: result.payoff_bill.code_display });
    if (result.payoff_bill.discount_amount) {
      doneRows.push({ label: t('contract.payoffDiscount_amount'), value: fmtCurrency(result.payoff_bill.discount_amount) });
    }
    doneRows.push({ label: t('paymentSubmissions.payoffBillTotal'), value: fmtCurrency(result.payoff_bill.total_amount), emphasis: true });
  }
  // Waiting for the discount: name the slips now tied to the bill. Once done,
  // the payment lines below name them (one transfer per slip).
  if (result && result.phase !== 'DONE' && (result.slips?.length ?? 0) > 1) {
    for (const sl of result.slips ?? []) doneRows.push({ label: sl.code_display, value: fmtCurrency(sl.amount) });
  }
  for (const p of result?.payments ?? []) {
    const method = t(`paymentMethod.${p.method}`, { defaultValue: p.method });
    doneRows.push({
      label: p.submission_code_display ? `${method} · ${p.submission_code_display}` : method,
      value: fmtCurrency(p.amount),
    });
  }
  if (result?.contract) {
    doneRows.push({
      label: t('paymentSubmissions.payoffInstallmentsPaid'),
      value: `${result.contract.paid_installment_count}/${result.contract.total_installments}`,
    });
    if (result.contract.late_fee_balance > 0) {
      doneRows.push({ label: t('paymentSubmissions.payoffLateFeeLeft'), value: fmtCurrency(result.contract.late_fee_balance) });
    }
  }
  const isDone = result?.phase === 'DONE';
  const contractId = result?.contract?.id ?? preview?.contract.id ?? row?.contract_id;
  // Every step left before the contract closes, in the database's order (mig 1929
  // §4.4) — late fees and paying the insurance back can both be due.
  const blockedBy = isDone ? result?.contract?.contract_complete_blocked_by ?? [] : [];
  const stepText = (code: string): string => {
    if (code === 'LATE_FEE') return t('paymentSubmissions.payoffStep_LATE_FEE', { amount: fmtCurrency(result?.contract?.late_fee_balance ?? 0) });
    if (code === 'INSURANCE_BALANCE') {
      const amount = fmtCurrency(result?.contract?.insurance_balance ?? 0);
      return hasPermission('CONTRACT.INSURANCE_CASHOUT')
        ? t('paymentSubmissions.payoffStep_INSURANCE_BALANCE', { amount })
        : t('paymentSubmissions.payoffStep_INSURANCE_BALANCE_manager', { amount });
    }
    return t(`readyToClose.step_${code}`, { defaultValue: '' }) || t('paymentSubmissions.payoffStep_other');
  };

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="32rem" width="100%" ariaLabel={t('paymentSubmissions.payoffTitle')}>
        <div className="flex flex-col overflow-hidden" style={{ maxHeight: '90dvh' }}>
          <div className="modal-header">
            <h2 className="modal-title">{t('paymentSubmissions.payoffTitle')}</h2>
            <button type="button" className="modal-close-btn" onClick={handleClose} aria-label="Close">×</button>
          </div>

          {view === 'done' && result ? (
            <ActionDoneView
              headline={isDone ? t('paymentSubmissions.payoffDoneHeadline') : t('paymentSubmissions.payoffWaitingHeadline')}
              contractCode={result.contract?.code_display ?? preview?.contract.code_display ?? row?.contract_code_display ?? ''}
              contractLink={contractId != null ? { to: `/admin/contracts/search/${contractId}`, onNavigate: forceClose } : undefined}
              tone={isDone ? 'success' : 'neutral'}
              detailRows={doneRows}
              billId={isDone ? result.payoff_bill?.bill_id ?? null : null}
              extras={
                <div className="space-y-2">
                  <div className="alert alert-info">
                    {blockedBy.length > 0 ? (
                      <div className="alert-description text-xs" data-testid="slip-payoff-steps-left">
                        <div className="font-medium mb-1">{t('paymentSubmissions.payoffStepsLeft')}</div>
                        <ol className="list-decimal pl-4 space-y-0.5">
                          {blockedBy.map(code => <li key={code}>{stepText(code)}</li>)}
                          <li>{t('paymentSubmissions.payoffStep_CONTRACT_COMPLETE')}</li>
                        </ol>
                      </div>
                    ) : (
                      <div className="alert-description text-xs">
                        {t(`paymentSubmissions.payoffNext_${result.next_step_code}`, { defaultValue: '' })
                          || t('paymentSubmissions.payoffContractStaysOpen')}
                      </div>
                    )}
                  </div>
                </div>
              }
              onClose={forceClose}
            />
          ) : (
            <>
              <div className="modal-content min-w-0">
                {row && (
                  <div className="mb-4 px-3 py-2.5 rounded-md bg-surface border border-line">
                    <div className="font-medium text-sm">{preview?.contract.code_display ?? row.contract_code_display}</div>
                    <div className="text-xs text-subtle">
                      {multi
                        ? t('paymentSubmissions.payoffSlipsLine', { count: slipCount })
                        : t('paymentSubmissions.payoffSlipLine', { code: row.code_display ?? row.id })}
                    </div>
                  </div>
                )}

                {preview && (
                  <>
                    {/* mig 1929: the contract has insurance — the person picks the way,
                        nothing is picked for them. A way that can't go stays visible,
                        greyed, with its reason. หัก first, then ไม่หัก. */}
                    {choosing && preview.insurance_options && (
                      <div className="mb-4 flex flex-col gap-2" data-testid="slip-payoff-insurance-choice">
                        <div className="text-sm font-medium">
                          {t('paymentSubmissions.payoffInsuranceAsk', { amount: fmtCurrency(preview.wallets.insurance) })}
                        </div>
                        <PickList>
                        {(['USE', 'KEEP'] as const).map(way => {
                          const o = preview.insurance_options![way === 'USE' ? 'use' : 'keep'];
                          const blocked = o.verdict === 'BLOCKED';
                          return (
                            <PickRow
                              key={way}
                              selected={choice === way}
                              disabled={blocked}
                              onPick={() => { if (busy) return; setChoice(way); setReasonMissing(false); }}
                              testId={`slip-payoff-way-${way}`}
                            >
                              <div className="text-sm font-medium">{t(`paymentSubmissions.payoffWay_${way}`)}</div>
                              {way === 'KEEP' && (
                                <div className="text-xs text-subtle tabular-nums">
                                  {t('paymentSubmissions.payoffWayKeepHint', { amount: fmtCurrency(o.insurance_kept) })}
                                </div>
                              )}
                              {blocked ? (
                                <div className="text-xs text-subtle">
                                  {payoffBlockedText({ ...preview, reason_code: o.reason_code, reason_params: o.reason_params }, t)}
                                </div>
                              ) : (
                                <div className="text-xs text-subtle tabular-nums">
                                  {t('paymentSubmissions.payoffWayDiscount', { amount: fmtCurrency(o.implied_discount) })}
                                  {' · '}
                                  {o.needs_approval ? t('paymentSubmissions.payoffWayNeedsApproval') : t('paymentSubmissions.payoffWayFinishesNow')}
                                </div>
                              )}
                            </PickRow>
                          );
                        })}
                        </PickList>
                      </div>
                    )}

                    {/* Bound already: the way is kept, changing it = withdraw the payoff. */}
                    {!choosing && (preview.insurance_choice === 'USE' || preview.insurance_choice === 'KEEP') && (
                      <div className="mb-4 px-3 py-2 rounded-md border border-line text-sm">
                        <InsuranceChosenLine choice={preview.insurance_choice} />
                      </div>
                    )}

                    {adoptBill && (
                      <div className="mb-4 px-3 py-2.5 rounded-md bg-info-soft border border-info-border">
                        <div className="text-sm font-medium text-info-fg inline-flex items-center gap-1.5 flex-wrap">
                          <span>{t('paymentSubmissions.payoffAdoptTitle')}</span>
                          <Link
                            to={`/admin/accounting/bills/${adoptBill.bill_id}`}
                            className="text-primary-fg no-underline hover:underline tabular-nums"
                            onClick={(e) => { if (e.button === 0 && !e.ctrlKey && !e.metaKey) forceClose(); }}
                          >
                            <IconText endIcon={<ExternalLink />}>{adoptBill.code_display}</IconText>
                          </Link>
                        </div>
                        <div className="text-xs text-subtle mt-1">
                          {t('paymentSubmissions.payoffAdoptHint', { total: fmtCurrency(adoptBill.total_amount) })}
                          {(adoptBill.discount_amount ?? 0) > 0 && adoptBill.discount_approval_status && (
                            <> · {t('contract.payoffDiscount_amount')} {fmtCurrency(adoptBill.discount_amount ?? 0)} ({t(`paymentSubmissions.payoffDiscountStatus_${adoptBill.discount_approval_status}`, { defaultValue: adoptBill.discount_approval_status })})</>
                          )}
                        </div>
                      </div>
                    )}

                    <div className="mb-4 rounded-md border border-line divide-y divide-line text-sm">
                      {multi && slips.map(sl => (
                        <Line
                          key={sl.id}
                          label={
                            <span className="inline-flex items-center gap-1.5 flex-wrap">
                              <span className="tabular-nums">{sl.code_display}</span>
                              {sl.is_current && <Badge size="xs" color="default">{t('paymentSubmissions.payoffSlipThisOne')}</Badge>}
                            </span>
                          }
                          value={fmtCurrency(sl.amount)}
                        />
                      ))}
                      <Line
                        label={multi ? t('paymentSubmissions.payoffSlipsTotal', { count: slipCount }) : t('paymentSubmissions.payoffSlipAmount')}
                        value={fmtCurrency(slipsTotal)}
                      />
                      {insuranceDeducted > 0 && (
                        <Line label={t('paymentSubmissions.payoffWallet_insurance')} value={fmtCurrency(insuranceDeducted)} />
                      )}
                      {insuranceKept > 0 && (
                        <Line
                          muted
                          label={t('paymentSubmissions.payoffInsuranceKeptLine')}
                          value={fmtCurrency(insuranceKept)}
                        />
                      )}
                      {walletLines.map(k => (
                        <Line
                          key={k}
                          label={t(`paymentSubmissions.payoffWallet_${k}`)}
                          value={fmtCurrency(preview.wallets[k])}
                        />
                      ))}
                      <Line
                        label={t('paymentSubmissions.payoffRemaining', { count: preview.payoff.count_unpaid })}
                        value={fmtCurrency(preview.payoff.gross_remaining)}
                      />
                      {fig && fig.implied_discount > 0 && (
                        <Line
                          label={t('contract.payoffDiscount_amount')}
                          value={fmtCurrency(fig.implied_discount)}
                          emphasis
                          sub={fig.needs_approval && preview.cap
                            ? t('contract.payoffDiscount_cap', {
                              max: fmtCurrency(preview.cap.max_amount),
                              pct: preview.cap.max_pct,
                              base: fmtCurrency(capBase),
                            })
                            : slipStep
                              ? <FormulaText k={asksFormulaReason ? 'stepBack' : 'current'} values={{
                                n: slipStep.installment, pct: pctText(slipStep.pct),
                              }} />
                              : undefined}
                        />
                      )}
                    </div>

                    {/* Pending slips of this contract the payoff does NOT count —
                        apart from the sums above, so they never read as part of them. */}
                    {excluded.length > 0 && (
                      <div className="mb-4 rounded-md border border-line divide-y divide-line text-sm">
                        {excluded.map(ex => (
                          <Line
                            key={ex.id}
                            muted
                            label={
                              <span className="inline-flex items-center gap-1.5 flex-wrap">
                                <span className="tabular-nums line-through">{ex.code_display}</span>
                                <span className="text-xs">{t(`paymentSubmissions.payoffExcluded_${ex.reason}`, { defaultValue: ex.reason })}</span>
                              </span>
                            }
                            value={fmtCurrency(ex.amount)}
                          />
                        ))}
                      </div>
                    )}

                    {multi && (
                      <div className="mb-4 -mt-2 text-xs text-subtle">{t('paymentSubmissions.payoffRejectOthersHint')}</div>
                    )}

                    {asksReason && (
                      <div className="mb-4 flex flex-col gap-2">
                        {asksDiscount && (
                          <div className="px-3 py-2.5 rounded-md bg-info-soft border border-info-border">
                            <div className="text-sm font-medium text-info-fg">{t('paymentSubmissions.payoffNeedsApprovalTitle')}</div>
                            <div className="text-xs text-subtle mt-1">{t('paymentSubmissions.payoffNeedsApprovalHint')}</div>
                          </div>
                        )}
                        {/* pb-5: room for the error line, which takes no space of its own */}
                        <div className="flex flex-col pb-5">
                          <label className="form-label">{t(asksDiscount ? 'contract.payoffDiscount_reason' : 'payoffFormula.reasonLabel')} <span className="text-danger-fg">*</span></label>
                          <TextArea
                            ref={reasonRef}
                            value={reason}
                            onChange={(e) => { setReason(e.target.value); if (e.target.value.trim()) setReasonMissing(false); }}
                            placeholder={t(asksDiscount ? 'paymentSubmissions.payoffReasonPlaceholder' : 'payoffFormula.reasonPlaceholder')}
                            rows={2}
                            disabled={busy}
                            error={reasonMissing}
                          />
                          {reasonMissing && <FormErrorMessage error={{ message: t('paymentSubmissions.payoffReasonRequired') }} />}
                        </div>
                      </div>
                    )}

                    {finishing && (
                      <div className="mb-4 px-3 py-2.5 rounded-md bg-success-soft border border-success-border">
                        <div className="text-sm font-medium text-success-fg">{t('paymentSubmissions.payoffPhase_READY_TO_FINISH')}</div>
                        <div className="text-xs text-subtle mt-1">{t('paymentSubmissions.payoffPhaseHint_READY_TO_FINISH')}</div>
                      </div>
                    )}

                    <div className="mb-4 alert alert-warning">
                      <AlertTriangle size={16} />
                      <div className="alert-description text-xs space-y-1">
                        {lateFeeAfter > 0 && (
                          <div>{t('paymentSubmissions.payoffLateFeeStays', { amount: fmtCurrency(lateFeeAfter) })}</div>
                        )}
                        <div>{t('paymentSubmissions.payoffContractStaysOpen')}</div>
                      </div>
                    </div>

                    <BranchPaymentAccountField
                      active={open}
                      recommendChannel="INSTALLMENT"
                      onResolve={setAccountId}
                    />
                    {multi && (
                      <div className="mt-1 text-xs text-subtle">{t('paymentSubmissions.payoffAccountAllSlips', { count: slipCount })}</div>
                    )}
                  </>
                )}
              </div>
              <ModalErrorBand message={error} onDismiss={() => setError(null)} />
              <div className="modal-footer">
                <Button variant="ghost" size="sm" onClick={handleClose} disabled={busy}>{t('common.cancel')}</Button>
                <Button
                  color="primary"
                  size="sm"
                  onClick={() => void submit()}
                  disabled={busy || !preview || accountId == null || undecided}
                >
                  {busy
                    ? t('common.loading')
                    : asksDiscount ? t('paymentSubmissions.payoffSubmitDiscount') : t('paymentSubmissions.payoffSubmit')}
                </Button>
              </div>
            </>
          )}
        </div>
      </Modal>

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

export function SlipPayoffWithdrawModal({ open, row: rowProp, preview: previewProp, onClose, onFinished }: {
  open: boolean;
  row: SubmissionRow | null;
  /** The slip's payoff preview — says how many slips the withdrawal releases. */
  preview?: PayoffPreview;
  onClose: () => void;
  onFinished: () => void;
}) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const refreshGroup = useRefreshSlipGroup();
  const row = useLast(rowProp);
  const preview = useLast(previewProp);
  const groupCount = preview?.slip_count ?? 1;
  // Company admin withdraws without a branch PIN (DELIVERY §4) — UI visibility only.
  const needsPin = user?.role_code !== 'COMPANY_ADMIN';
  const [view, setView] = useState<'form' | 'done'>('form');
  const [note, setNote] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<WithdrawResult | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);

  const [stale, setStale] = useState(false);
  useEffect(() => {
    if (open) { setStale(false); setView('form'); setNote(''); setPin(''); setError(null); setResult(null); setBusy(false); }
  }, [open, rowProp?.id]);

  const dirty = view === 'form' && (note.trim() !== '' || pin !== '');
  const forceClose = () => {
    setConfirmClose(false);
    const finished = view === 'done' || stale;
    onClose();
    if (finished) { refreshGroup(); onFinished(); }
  };
  const handleClose = () => {
    if (busy) return;
    if (dirty) { setConfirmClose(true); return; }
    forceClose();
  };

  const submit = async () => {
    if (!row) return;
    if (needsPin && pin.length !== 6) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiClient.rpc<WithdrawResult>('fn_payment_submission_review', {
        p_submission_id: row.id,
        p_action: 'PAYOFF_WITHDRAW',
        p_branch_id: row.branch_id,
        p_pin: needsPin ? pin : null,
        p_reject_reason: note.trim() || null,
      });
      setResult(res);
      setView('done');
    } catch (err) {
      setError(translateApiError(err, t));
      // Someone else got there first: refresh the list when this window closes.
      if (err instanceof ApiError && err.code === 'CORE.CONFLICT.ALREADY_REVIEWED') setStale(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="28rem" width="100%" ariaLabel={t('paymentSubmissions.payoffWithdrawTitle')}>
        <div className="flex flex-col overflow-hidden" style={{ maxHeight: '90dvh' }}>
          <div className="modal-header">
            <h2 className="modal-title">{t('paymentSubmissions.payoffWithdrawTitle')}</h2>
            <button type="button" className="modal-close-btn" onClick={handleClose} aria-label="Close">×</button>
          </div>
          {view === 'done' && result ? (
            <ActionDoneView
              headline={t('paymentSubmissions.payoffWithdrawDone')}
              contractCode={row?.contract_code_display ?? ''}
              contractLink={row ? { to: `/admin/contracts/search/${row.contract_id}`, onNavigate: forceClose } : undefined}
              tone="neutral"
              detailRows={[
                ...(result.cancelled_bill
                  ? [{ label: t('paymentSubmissions.payoffBillCancelled'), value: result.cancelled_bill.code_display }]
                  : []),
                ...((result.released_submission_ids?.length ?? 0) > 1
                  ? [{ label: t('paymentSubmissions.payoffReleasedSlips'), value: t('paymentSubmissions.payoffSlipCountValue', { count: result.released_submission_ids?.length ?? 0 }) }]
                  : []),
              ]}
              extras={<div className="text-xs text-subtle">{t('paymentSubmissions.payoffWithdrawDoneHint')}</div>}
              onClose={forceClose}
            />
          ) : (
            <>
              <div className="modal-content min-w-0">
                {row && (
                  <div className="mb-4 px-3 py-2.5 rounded-md bg-surface border border-line">
                    <div className="font-medium text-sm">{row.contract_code_display}</div>
                    <div className="text-xs text-subtle">
                      {groupCount > 1
                        ? t('paymentSubmissions.payoffSlipsLine', { count: groupCount })
                        : t('paymentSubmissions.payoffSlipLine', { code: row.code_display ?? row.id })}
                    </div>
                  </div>
                )}
                <div className="form-grid gap-3">
                  <div className="text-sm">
                    {groupCount > 1
                      ? t('paymentSubmissions.payoffWithdrawExplainSlips', { bill: row?.payoff_bill_code_display ?? '—', count: groupCount })
                      : t('paymentSubmissions.payoffWithdrawExplain', { bill: row?.payoff_bill_code_display ?? '—' })}
                  </div>
                  <div className="flex flex-col">
                    <label className="form-label">{t('paymentSubmissions.payoffWithdrawNote')}</label>
                    <TextArea value={note} onChange={(e) => setNote(e.target.value)} rows={2} disabled={busy} />
                  </div>
                  {needsPin && <BranchPinInput value={pin} onChange={setPin} required disabled={busy} />}
                </div>
              </div>
              <ModalErrorBand message={error} onDismiss={() => setError(null)} />
              <div className="modal-footer">
                <Button variant="ghost" size="sm" onClick={handleClose} disabled={busy}>{t('common.cancel')}</Button>
                <Button
                  color="danger"
                  size="sm"
                  onClick={() => void submit()}
                  disabled={busy || (needsPin && pin.length !== 6)}
                >
                  {busy ? t('common.loading') : t('paymentSubmissions.payoffWithdraw')}
                </Button>
              </div>
            </>
          )}
        </div>
      </Modal>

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
