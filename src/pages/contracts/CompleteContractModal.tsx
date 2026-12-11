import { useState, useEffect, useMemo, createContext, useContext } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Modal, MaskedInput, Select, TextArea, useSnackbarContext } from 'tsp-form';
import { RefreshCw, AlertTriangle, CheckCircle, XCircle, PiggyBank, CreditCard, ShieldCheck, ArrowRight, ChevronsRight, ExternalLink, Loader2, Plus, Trash2, Receipt } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { useBillSettle } from '../../hooks/useBillSettle';
import { BranchPinInput } from '../../components/BranchPinInput';
import { useBillActions, billCancelPinRequired } from '../../hooks/useBillActions';
import { BranchPaymentAccountField } from '../../components/BranchPaymentAccountField';
import { fmtCurrency } from '../../lib/format';
import { CheckedAt } from '../../components/CheckedAt';
import { useVisibleRefresh } from '../../hooks/useVisibleRefresh';
import { DateTime } from '../../components/DateTime';
import { EntityCodeLink } from '../../components/EntityCodeLink';
import { useWalletAvailable, useWalletActions } from './wallet/useWallet';
import { WalletActionForm } from './wallet/WalletActionModal';
import type { WalletType, WalletAction } from './wallet/types';
import { ActionDoneView, type ActionDoneDetailRow } from './ActionDoneView';
import { BillDayBlockedNotice } from '../../components/BillDayPreview';
import { useBillDatePreview, useBillDayConfirm } from '../../hooks/useBillDay';
import { billDayDoneRow, type BillDay } from '../../lib/billDay';
import { ContractFeeModal } from './ContractFeeModal';
import { LateFeeCollectModal } from './LateFeeCollectModal';
import { useContractInvalidate } from './useContractInvalidate';
import { blockingReasonText, translateApiError } from '../../lib/apiErrors';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { formulaOf, discountText, PayoffTierChoice, type PayoffDiscountInfo, type PayoffFormula } from './PayoffFormula';
import { TerminateBlacklistQuestion, type TerminateOptions, type BlacklistDecision } from './TerminateBlacklistQuestion';
import { useBlacklistInvalidation } from '../customers/BlacklistModals';
import { useAllowedPaymentMethods, useBranchIsPartner } from '../../hooks/useAllowedPaymentMethods';

// ── Types ────────────────────────────────────────────────────────────────────

interface ContractForClosure {
  id: number;
  code: string;
  code_display: string | null;
  state: string;
  commercial_model: string | null;
  branch_id: number;
  holding_id: number;
  saving_balance: number | null;
  credit_balance: number | null;
  credit_balance_company: number | null;
  insurance_balance: number | null;
  /** Late fee accrued and not billed yet — the shortcut button's figure when the
   *  blocker itself does not carry one. */
  late_fee_balance?: number | null;
}

export type ClosureAction =
  | { kind: 'complete'; closeReason: 'NORMAL' | 'EARLY_PAYOFF' }
  | { kind: 'terminate' };
// Deal-partner contracts terminate through this same 'terminate' action — the
// separate partner-only terminate RPC was retired (mig 1231).

type View = 'payoff' | 'conflict' | 'awaiting-discount' | 'wallets' | 'clear-wallet' | 'confirm' | 'done';

interface ClearTarget {
  walletType: WalletType;
  action: WalletAction;
}

// ── Early-payoff types (used when action.closeReason === 'EARLY_PAYOFF') ─────

interface EarlyPayoffPayment {
  method: string;
  amount: number;
  bank_account_id: number | null;
}

interface PayoffPreview {
  contract_id: number;
  contract_code: string;
  state: string;
  installments: {
    count_unpaid: number;
    gross_remaining: number;
    items: { installment_id: number; pay_no: number; due_date: string; due_amount: number; remaining: number; status: string }[];
  };
  wallets: {
    credit: { balance: number; applies_to: string };
    insurance: { balance: number; applies_to: string };
    saving: { balance: number; applies_to: string };
  };
  late_fee_balance: number;
  summary: {
    gross: number;
    /** Discount already on the open bill, if any. Zero on a fresh payoff. */
    discount?: number;
    /** What the customer actually pays: gross minus the discount. */
    net?: number;
    wallet_offset_max: number;
    cash_required_after_wallets: number;
  };
  allowed_methods: string[];
  /**
   * Whether this contract may be paid off at a discount, and by how much.
   * Absent or disabled on a FIN1 contract, and disabled company-wide when the
   * ceiling is set to zero — in both cases the screen offers no discount field.
   */
  payoff_discount?: PayoffDiscountInfo | null;
  /**
   * A payoff bill left open from an earlier attempt. When present the screen
   * must continue on that bill — asking for a new one is refused.
   */
  open_bill?: OpenPayoffBill | null;
}

/** A payoff bill already open on this contract, with its discount request. */
interface OpenPayoffBill {
  bill_id: number;
  bill_code: string;
  status: string;
  total_amount: number;
  paid_amount: number;
  discount_line_id: number | null;
  discount_amount: number | null;
  /** NEEDS_APPROVAL = the branch took the request back; it can be sent again. */
  discount_approval_status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'NEEDS_APPROVAL' | 'NOT_REQUIRED' | null;
  discount_submit_reason: string | null;
  discount_decision_reason: string | null;
}

interface ConflictBill {
  bill_id: number;
  bill_code: string;
  bill_status: string;
  bill_total: number;
  created_at: string;
  created_by: number;
}


// Payoff bill summary captured after the collect+pay+confirm chain
interface PayoffBillInfo {
  bill_id: number;
  bill_code: string;
  bill_total: number;
  installments_count: number;
  /** mig 1407: the day the payoff bill landed on, and why (fund day close §D2). */
  bill_day?: BillDay | null;
}

// Asset movement entry returned by fn_contract_complete (Phase 18)
interface AssetMovement {
  txn_id: number;
  asset_id: number;
  asset_code?: string | null;
  movement_type?: string | null;
  from_bucket?: string | null;
  to_bucket?: string | null;
  to_owner_type?: string | null;
  to_owner_id?: number | null;
}

// fn_contract_complete success payload
interface CompleteResult {
  id: number;
  state: 'COMPLETED';
  close_reason: 'NORMAL' | 'EARLY_PAYOFF';
  device_ownership_transferred: boolean;
  insurance_applied: { applied_amount?: number } | null;
  early_payoff_amount: number | null;
  /** Discount allowed on the payoff. Null when the contract closed some other way. */
  early_payoff_discount?: number | null;
  /** What the customer actually handed over: the amount less that discount. */
  early_payoff_paid?: number | null;
  /** The device whose ownership passed to the customer. */
  device?: { asset_id: number; asset_code: string; code_display: string } | null;
  asset_movements: AssetMovement[] | null;
}

// fn_contract_terminate success payload (mig 432: no longer bundles device
// return — no return_condition / asset_movements; device is unbound as a
// separate step before terminate).
interface TerminateResult {
  id: number;
  state: 'TERMINATED';
  close_reason: string;
  installments_terminated?: number;
  /** mig 1832: ADDED · SKIPPED · ALREADY · null (the reason did not ask). */
  blacklist_result?: 'ADDED' | 'SKIPPED' | 'ALREADY' | null;
  blacklist_id?: number | null;
}

// Snapshot of contract state at modal-open for before/after diffing
interface CompleteBeforeSnapshot {
  state: string;
  outstanding: number;
  paidCount: number;
  totalInstallments: number;
  hasDevice: boolean;
}

interface Props {
  open: boolean;
  contract: ContractForClosure;
  action: ClosureAction;
  onClose: () => void;
  onSuccess: (msgKey: string) => void;
  /** For error hints that lead out of the flow (e.g. open bills → Money tab → Bills). */
  onNavigateTab?: (
    tab: 'overview' | 'device' | 'notes' | 'customers' | 'money' | 'signing',
    moneySection?: 'installments' | 'txns' | 'wallets' | 'bills',
  ) => void;
  /** mig 1623: the button stays pressable while something must be done first;
   *  the evaluator still names it. Shown on the first step, before the PIN. */
  blocker?: { reason: string; params?: Record<string, unknown> | null } | null;
  /** The closing action's `pin_required` from fn_contract_available_actions
   *  (per caller: a fund's collection team closes without the shop's PIN, mig 1885). */
  pinRequired?: boolean;
  /** Early payoff only: the discount the window starts on, when the pay
   *  window's payoff gate sent the staff here (mig 1950). Editable as usual. */
  initialDiscount?: number | null;
}

const WALLET_ORDER: WalletType[] = ['SAVING', 'CREDIT', 'INSURANCE'];

// An evaluator blocking_reason → the error the RPC would answer, so the notice
// before the PIN offers the same way out as the refusal after it.
const BLOCKER_TO_CODE: Record<string, string> = {
  late_fee_not_cleared: 'SALE.STATE.LATE_FEE_NOT_CLEARED',
  open_bills_pending: 'SALE.STATE.BILLS_PENDING_RESOLVE_FIRST',
};

const WALLET_ICON: Record<WalletType, React.ComponentType<{ size?: number; className?: string }>> = {
  SAVING: PiggyBank,
  CREDIT: CreditCard,
  INSURANCE: ShieldCheck,
};

const WALLET_LABEL_KEY: Record<WalletType, string> = {
  SAVING: 'wallet.saving',
  CREDIT: 'wallet.credit',
  INSURANCE: 'wallet.insurance',
};

// Terminate reasons come from fn_contract_terminate_options (mig 1832) — the
// list, which one needs a note and which one asks about the blacklist.
type TerminateReason = string;

// ── Modal ────────────────────────────────────────────────────────────────────

// Each view keeps its own buttons, but they show in the dialog's footer: below
// the divider, outside the scroller, Cancel beside the main button.
const FooterSlot = createContext<HTMLElement | null>(null);
function ModalFooterButtons({ children, className = 'justify-end' }: { children: React.ReactNode; className?: string }) {
  const el = useContext(FooterSlot);
  return el ? createPortal(<div className={`flex gap-2 w-full ${className}`}>{children}</div>, el) : null;
}

export function CompleteContractModal({ open, contract, action, onClose, onSuccess: _onSuccess, onNavigateTab, blocker, pinRequired: pinRequiredProp = true, initialDiscount }: Props) {
  const { t } = useTranslation();
  const { addSnackbar } = useSnackbarContext();
  const queryClient = useQueryClient();
  const invalidate = useContractInvalidate(contract.id);

  const isEarlyPayoff = action.kind === 'complete' && action.closeReason === 'EARLY_PAYOFF';
  const initialView: View = isEarlyPayoff ? 'payoff' : 'wallets';

  const [view, setView] = useState<View>(initialView);
  const [clearTarget, setClearTarget] = useState<ClearTarget | null>(null);
  // Stacked fee/service-bill modal opened from the wallet gate — settle an
  // outstanding late fee / service charge without leaving the close flow.
  const [feeModalOpen, setFeeModalOpen] = useState(false);
  // The late-fee window, opened from the "ค่าปรับ (n)" shortcut when the close is
  // blocked by an unbilled late fee (REQUEST 2026-11-09 late_fee_button_from_terminate_block).
  const [lateFeeOpen, setLateFeeOpen] = useState(false);
  const [lateFeeBalance, setLateFeeBalance] = useState(0);
  const [note, setNote] = useState('');
  const [pin, setPin] = useState('');
  // The button said no PIN but the close itself asked for one: show the field
  // rather than leave the user facing a refusal they cannot answer.
  const [pinForced, setPinForced] = useState(false);
  const pinRequired = pinRequiredProp || pinForced;
  const [terminateReason, setTerminateReason] = useState<TerminateReason>('CUSTOMER_REQUEST');
  // mig 1832: the blacklist answer given with a repossession close. No default.
  const [blDecision, setBlDecision] = useState<BlacklistDecision | null>(null);
  const [blReason, setBlReason] = useState<string | null>(null);
  const [blNote, setBlNote] = useState('');
  const invalidateBlacklist = useBlacklistInvalidation();
  const [error, setError] = useState('');
  /** BE error code + params — drive the "go fix it" hint links under the alert
   *  (mig 1158 ships params.hint_code on the close blockers). */
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [errorParams, setErrorParams] = useState<Record<string, unknown> | null>(null);
  const [errorKey, setErrorKey] = useState(0);

  // Early-payoff state — only meaningful when isEarlyPayoff
  const [payments, setPayments] = useState<EarlyPayoffPayment[]>([{ method: '', amount: 0, bank_account_id: null }]);
  const [conflictBill, setConflictBill] = useState<ConflictBill | null>(null);
  const [conflictPin, setConflictPin] = useState('');
  // Whether THIS user needs the branch PIN to cancel the old bill: from the bill's
  // own actions (a fund's collection team cancels without it, mig 1885).
  const conflictActions = useBillActions(view === 'conflict' ? conflictBill?.bill_id ?? null : null);
  const [conflictPinForced, setConflictPinForced] = useState(false);
  const conflictPinRequired: boolean | null = conflictPinForced ? true
    : conflictActions.data ? billCancelPinRequired(conflictActions.data.actions) : null;
  const [step, setStep] = useState('');
  const [footerEl, setFooterEl] = useState<HTMLDivElement | null>(null);
  // Discount the branch asks for when paying a fund contract off early, and
  // why. Zero means an ordinary payoff at the full remaining amount.
  const [payoffDiscount, setPayoffDiscount] = useState(0);
  const [payoffDiscountReason, setPayoffDiscountReason] = useState('');
  // A fund's own formula (mig 1887): this tier, or one step back with a reason.
  // null = not picked yet: the staff pick a tier before any payment is shown.
  const [formulaStepBack, setFormulaStepBack] = useState<boolean | null>(null);
  const [formulaReason, setFormulaReason] = useState('');
  const [formulaReasonMissing, setFormulaReasonMissing] = useState(false);
  /** Set once a discounted bill exists and the decision has not come back yet. */
  const [pendingDiscount, setPendingDiscount] = useState(false);

  // Captured for the done view (success detail)
  const [payoffBill, setPayoffBill] = useState<PayoffBillInfo | null>(null);
  // Adds only the payments the bill doesn't have yet, then confirms — so a
  // press after a part-way failure finishes the payment instead of repeating it.
  const { settle, reset: resetSettle } = useBillSettle();
  const payTenders = () => payments.map(p => ({ method: p.method, amount: p.amount, bank_account_id: p.bank_account_id }));
  const [completeResult, setCompleteResult] = useState<CompleteResult | TerminateResult | null>(null);
  const [beforeSnapshot, setBeforeSnapshot] = useState<CompleteBeforeSnapshot | null>(null);

  useEffect(() => {
    if (open) {
      setView(initialView);
      setClearTarget(null);
      setFeeModalOpen(false);
      setNote('');
      setPin('');
      setPinForced(false);
      setTerminateReason('CUSTOMER_REQUEST');
      setBlDecision(null);
      setBlReason(null);
      setBlNote('');
      setError('');
      setErrorCode(null);
      setPayments([{ method: '', amount: 0, bank_account_id: null }]);
      setConflictBill(null);
      setConflictPin('');
      setConflictPinForced(false);
      setStep('');
      setPayoffDiscount(isEarlyPayoff && initialDiscount ? initialDiscount : 0);
      setPayoffDiscountReason('');
      setFormulaStepBack(null);
      setFormulaReason('');
      setFormulaReasonMissing(false);
      setPendingDiscount(false);
      setPayoffBill(null);
      resetSettle();
      setCompleteResult(null);
      setBeforeSnapshot(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const setApiError = (err: unknown) => {
    if (err instanceof ApiError) {
      const translated =
        translateApiError(err, t);
      setError(translated || err.message);
      setErrorCode(err.code ?? null);
      setErrorParams(err.messageParams ?? null);
    } else {
      setError(err instanceof Error ? err.message : String(err));
      setErrorCode(null);
    }
    setErrorKey(k => k + 1);
  };

  // ── Terminate: reasons + blacklist question (mig 1832). Asked once, when the
  // box opens — never ahead of time on the contract page. ──
  const terminateOptionsQuery = useQuery({
    queryKey: ['contract-terminate-options', contract.id],
    queryFn: () => apiClient.rpc<TerminateOptions>('fn_contract_terminate_options', {
      p_contract_id: contract.id,
    }),
    enabled: open && action.kind === 'terminate',
    staleTime: 0,
    gcTime: 0,
  });
  const terminateOptions = terminateOptionsQuery.data ?? null;
  const selectedTerminateReason = terminateOptions?.reasons.find(r => r.code === terminateReason) ?? null;
  const asksBlacklist = !!selectedTerminateReason?.asks_blacklist;
  // Keep the chosen reason one the backend offers (CUSTOMER_REQUEST if it is there).
  useEffect(() => {
    if (!terminateOptions || terminateOptions.reasons.length === 0) return;
    if (terminateOptions.reasons.some(r => r.code === terminateReason)) return;
    setTerminateReason(terminateOptions.reasons[0].code);
  }, [terminateOptions, terminateReason]);
  const chooseTerminateReason = (code: TerminateReason) => {
    setTerminateReason(code);
    // A new reason asks afresh: an answer given for another reason is not carried over.
    setBlDecision(null);
    setBlReason(null);
    setBlNote('');
  };
  const chooseBlDecision = (d: BlacklistDecision) => {
    setBlDecision(d);
    if (d === 'ADD' && !blReason) setBlReason(selectedTerminateReason?.default_blacklist_reason ?? null);
  };
  const blacklistAnswered = !asksBlacklist || blDecision === 'SKIP'
    || (blDecision === 'ADD' && !!blReason
      && blNote.trim().length >= (terminateOptions?.blacklist_note_min_length ?? 0));

  // ── Early-payoff: preview + bank accounts (only when entering payoff view) ──
  const { data: preview, isFetching: previewLoading, error: previewError, refetch: refetchPreview, dataUpdatedAt: previewCheckedAt } = useQuery({
    queryKey: ['payoff-preview', contract.id],
    queryFn: () => apiClient.rpc<PayoffPreview>('fn_bill_early_payoff_preview', {
      p_contract_id: contract.id,
    }),
    enabled: open && isEarlyPayoff,
    staleTime: 30 * 1000,
  });
  // "รีเฟรช" on the waiting view: always seen, even when the answer is instant.
  const { refreshing: checkingDiscount, refresh: refreshDiscount } = useVisibleRefresh(refetchPreview);

  // A payoff bill left open from an earlier attempt is picked up rather than
  // started again — asking for a second one is refused. When its discount is
  // still undecided the screen goes straight to the waiting view (a formula
  // tier needs no approval: NOT_REQUIRED goes on to payment).
  useEffect(() => {
    if (!open || !isEarlyPayoff) return;
    const bill = preview?.open_bill;
    if (!bill) return;
    if (bill.discount_approval_status && bill.discount_approval_status !== 'NOT_REQUIRED' && view === 'payoff') {
      setPendingDiscount(true);
      setView('awaiting-discount');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, isEarlyPayoff, preview?.open_bill?.bill_id, preview?.open_bill?.discount_approval_status]);

  // Surface preview errors (e.g. 403 permission denied) in the top alert.
  // Without this, `previewLoading` flips to false but `preview` stays undefined
  // so PayoffView would spin forever.
  useEffect(() => {
    if (previewError) {
      setApiError(previewError);
    }
  }, [previewError]);

  const formula = formulaOf(preview?.payoff_discount);
  // A step back only while no payoff bill exists — after that the bill's own total stands.
  const stepBackStep = formula && formulaStepBack && !preview?.open_bill ? formula.step_back : null;
  // A tier to choose: the choice on the left, the payment on the right (PayoffView).
  const payoffTwoColumns = view === 'payoff' && !!formula?.step_back && !preview?.open_bill;
  const contractTag = (
    <div className="mb-3 px-3 py-1.5 rounded-md bg-surface border border-line flex items-baseline gap-2 flex-wrap">
      <span className="font-medium text-sm">{contract.code_display ?? contract.code}</span>
      <span className="text-xs text-subtle">
        {contract.state} · {contract.commercial_model ?? ''}
      </span>
    </div>
  );
  const chooseStepBack = (v: boolean) => {
    setFormulaStepBack(v);
    setFormulaReasonMissing(false);
    // The figure the rows must add up to just changed: start them again.
    setPayments([{ method: '', amount: 0, bank_account_id: null }]);
  };

  // Multi-step pay flow: collect → add×N → confirm. After success → wallets gate.
  //
  // A payoff at a discount stops after the bill is made: the money cannot be
  // taken until a company admin agrees to the discount, and trying anyway is
  // refused. The screen parks on the waiting view and picks the same bill up
  // again once the decision is in.
  const collectAddConfirm = async () => {
    setStep('collect');
    const wantsDiscount = payoffDiscount > 0;

    // A payoff bill may already be open — most often because a discount was
    // asked for on it and then refused or taken back. That bill is the one to
    // pay; asking for a second one is refused outright.
    // The same goes for the bill this dialog made on an earlier press whose
    // payment then stopped part-way: pressing again finishes that bill.
    const existing = preview?.open_bill;
    const collectResult: PayoffBillInfo & { needs_approval?: boolean } = existing
      ? {
          bill_id: existing.bill_id,
          bill_code: existing.bill_code,
          bill_total: existing.total_amount,
          installments_count: preview?.installments.count_unpaid ?? 0,
        }
      : payoffBill ?? await apiClient.rpc<PayoffBillInfo & { needs_approval?: boolean }>(
        'fn_bill_early_payoff_collect',
        {
          p_contract_id: contract.id,
          p_note: note.trim() || undefined,
          ...(wantsDiscount
            ? { p_discount_amount: payoffDiscount, p_discount_reason: payoffDiscountReason.trim() }
            : {}),
          // The fund's formula: this tier sends nothing; a step back sends the
          // backend's own step-back amount and the reason — never a typed figure.
          ...(stepBackStep
            ? { p_discount_amount: stepBackStep.amount, p_discount_reason: formulaReason.trim() }
            : {}),
        },
      );
    const billId = collectResult.bill_id;
    setPayoffBill(collectResult);

    if (wantsDiscount || collectResult.needs_approval) {
      setStep('');
      setPendingDiscount(true);
      // The preview is what the waiting view reads the decision from.
      await queryClient.invalidateQueries({ queryKey: ['payoff-preview', contract.id] });
      return;
    }

    // Snapshot before payment confirmation so the done view can show what was paid off
    if (preview) {
      setBeforeSnapshot({
        state: contract.state,
        outstanding: preview.installments.gross_remaining,
        paidCount: 0,
        totalInstallments: preview.installments.count_unpaid,
        hasDevice: false, // filled by completeResult.device_ownership_transferred
      });
    }

    setStep('payment');
    await settle({ billId, tenders: payTenders() });
    setStep('');
  };

  // ── While a discount decision is outstanding ────────────────────────────────
  //
  // Three ways out, all acting on the bill that already exists: take the request
  // back, drop the discount and charge the full amount, or — once it is agreed —
  // take the money on that same bill.

  const openBill = preview?.open_bill ?? null;

  const withdrawMutation = useMutation({
    mutationFn: async () => {
      if (!openBill?.discount_line_id) return;
      await apiClient.rpc('fn_bill_line_item_cancel_approval', {
        p_line_item_id: openBill.discount_line_id,
        p_reason: t('contract.payoffDiscount_withdrawReason'),
      });
      await queryClient.invalidateQueries({ queryKey: ['payoff-preview', contract.id] });
    },
    onError: setApiError,
  });

  const resubmitMutation = useMutation({
    mutationFn: async () => {
      if (!openBill?.discount_line_id) return;
      await apiClient.rpc('fn_bill_line_item_submit_approval', {
        p_line_item_id: openBill.discount_line_id,
        p_reason: payoffDiscountReason.trim() || t('contract.payoffDiscount_resubmitReason'),
      });
      await queryClient.invalidateQueries({ queryKey: ['payoff-preview', contract.id] });
    },
    onError: setApiError,
  });

  const removeDiscountMutation = useMutation({
    mutationFn: async () => {
      if (!openBill?.discount_line_id) return;
      await apiClient.rpc('fn_bill_line_item_remove', { p_line_item_id: openBill.discount_line_id });
      await queryClient.invalidateQueries({ queryKey: ['payoff-preview', contract.id] });
    },
    onSuccess: () => {
      // No discount any more, so the ordinary payoff screen takes over on the
      // same bill, now back at its full amount.
      setPayoffDiscount(0);
      setPayoffDiscountReason('');
      setPendingDiscount(false);
      setView('payoff');
    },
    onError: setApiError,
  });

  /** Take the money on the already-approved bill, then carry on as usual. */
  const payApprovedMutation = useMutation({
    mutationFn: async () => {
      const bill = preview?.open_bill;
      if (!bill) throw new Error('no open bill');
      setStep('payment');
      await settle({ billId: bill.bill_id, tenders: payTenders() });
      setStep('');
    },
    onSuccess: () => {
      setError('');
      setPendingDiscount(false);
      setView('wallets');
    },
    onError: (err: unknown) => { setStep(''); setApiError(err); },
  });

  // Fund day close §D1: a new payoff bill — which day will it land on? Not asked
  // when a bill already exists (an open payoff bill, or one made on an earlier
  // press): its day is already fixed.
  const makesNewPayoffBill = !preview?.open_bill && !payoffBill;
  const billDayPreview = useBillDatePreview(contract.branch_id ?? null, 'CONTRACT_PAYOFF', open && view === 'payoff' && makesNewPayoffBill);
  const billDayConfirm = useBillDayConfirm(billDayPreview);
  const billDayBlocked = makesNewPayoffBill && billDayPreview.data?.state === 'BLOCKED';

  const payMutation = useMutation({
    mutationFn: collectAddConfirm,
    onSuccess: () => {
      setError('');
      // A discount request has taken no money yet, so it waits for the decision
      // instead of moving on to the wallet gate.
      if (pendingDiscount) { setView('awaiting-discount'); return; }
      // Banner shown on the wallets view replaces the snackbar — user sees what bill was just confirmed
      setView('wallets');
    },
    onError: (err: unknown) => {
      // Detect duplicate bill conflict and route to conflict view
      if (err instanceof ApiError && err.code === 'BILL.CONFLICT.EARLY_PAYOFF_EXISTS') {
        const params = (err as ApiError & { params?: Record<string, unknown> }).params ?? {};
        setConflictBill({
          bill_id: Number(params.existing_bill_id),
          bill_code: String(params.existing_bill_code ?? ''),
          bill_status: String(params.existing_bill_status ?? ''),
          bill_total: Number(params.existing_bill_total ?? 0),
          created_at: String(params.existing_bill_created_at ?? ''),
          created_by: Number(params.existing_bill_created_by ?? 0),
        });
        setError('');
        setStep('');
        setView('conflict');
        return;
      }
      setApiError(err);
    },
  });

  const voidAndRetryMutation = useMutation({
    mutationFn: async () => {
      if (!conflictBill || (conflictPinRequired !== false && !conflictPin)) throw new Error('Missing data');
      setStep('void');
      await apiClient.rpc('fn_bill_cancel', {
        p_bill_id: conflictBill.bill_id,
        p_reason: 'Restart early payoff',
        p_pin: conflictPinRequired === false ? null : conflictPin,
      });
      await collectAddConfirm();
    },
    onSuccess: () => {
      setError('');
      setConflictBill(null);
      setConflictPin('');
      setConflictPinForced(false);
      setView('wallets');
    },
    onError: (err) => {
      setApiError(err);
      if (err instanceof ApiError && err.code === 'CORE.AUTH.PIN_REQUIRED') setConflictPinForced(true);
    },
  });

  const submitMutation = useMutation({
    mutationFn: async (): Promise<CompleteResult | TerminateResult> => {
      if (action.kind === 'complete') {
        return apiClient.rpc<CompleteResult>('fn_contract_complete', {
          p_contract_id: contract.id,
          p_close_reason: action.closeReason,
          p_note: note.trim() || undefined,
          p_pin: pinRequired ? pin : null,
        });
      } else {
        return apiClient.rpc<TerminateResult>('fn_contract_terminate', {
          p_contract_id: contract.id,
          p_close_reason: terminateReason,
          p_note: note.trim() || undefined,
          p_pin: pinRequired ? pin : null,
          // Only when this reason asks: sending ADD/SKIP with another reason is an error.
          ...(asksBlacklist ? {
            p_blacklist_decision: blDecision,
            p_blacklist_reason_code: blDecision === 'ADD' ? blReason : null,
            p_blacklist_note: blDecision === 'ADD' ? blNote.trim() : null,
          } : {}),
        });
      }
    },
    onSuccess: (result) => {
      setCompleteResult(result);
      setView('done');
      invalidate();
      if ((result as TerminateResult).blacklist_result === 'ADDED') invalidateBlacklist();
      // Note: parent onSuccess (which would add a snackbar) is intentionally not called.
      // The done view replaces that feedback — parent state is refreshed via invalidation.
    },
    onError: (err) => {
      setApiError(err);
      if (err instanceof ApiError && err.code === 'CORE.AUTH.PIN_REQUIRED') setPinForced(true);
      // The blacklist entry may have been lifted while the box sat open: the
      // question is back, so ask the backend again.
      if (err instanceof ApiError && err.code === 'CONTRACT.VALIDATION.BLACKLIST_DECISION_INVALID') {
        terminateOptionsQuery.refetch();
      }
    },
  });

  // The way out of a close blocker, shared by the refusal band and the notice
  // shown before the PIN — a button that goes to the step, never a sentence alone
  // (REQUEST 2026-11-09 late_fee_button_from_terminate_block).
  // Late fee not billed yet (hint_code USE_LATE_FEE_COLLECT): "ค่าปรับ (1,250)" opens
  // the late-fee window on top of this one; once it is billed or waived, the
  // contract's actions refetch and the blocker goes. Open bills: the bill list.
  const wayOut = (code: string | undefined, params?: Record<string, unknown> | null): React.ReactNode => {
    if (code === 'SALE.STATE.LATE_FEE_NOT_CLEARED') {
      const balance = Number(params?.balance ?? contract.late_fee_balance ?? 0) || 0;
      return (
        <Button size="sm" variant="outline" className="self-start" startIcon={<Receipt size={14} />}
          data-action="LATE_FEE_COLLECT"
          onClick={() => { setLateFeeBalance(balance); setLateFeeOpen(true); }}>
          {balance > 0 ? t('contract.lateFeeShortcut', { amount: fmtCurrency(balance) }) : t('contract.lateFeeShortcutNoAmount')}
        </Button>
      );
    }
    if (code === 'SALE.STATE.BILLS_PENDING_RESOLVE_FIRST' && onNavigateTab) {
      return (
        <Button size="sm" variant="outline" className="self-start" endIcon={<ExternalLink size={12} />}
          onClick={() => { onClose(); onNavigateTab('money', 'bills'); }}>
          {t('contract.goToOpenBills', { defaultValue: 'Go to the open bills' })}
        </Button>
      );
    }
    return null;
  };

  const titleKey = view === 'clear-wallet' && clearTarget
    ? `wallet.action_${clearTarget.action.toLowerCase()}`
    : titleKeyForAction(action);

  const handleWalletSuccess = (msgKey: string) => {
    addSnackbar({
      message: (
        <div className="alert alert-success">
          <CheckCircle size={16} />
          <span>{t(msgKey)}</span>
        </div>
      ),
    });
    // Form already invalidated wallet-available query → balance row will refetch.
    setClearTarget(null);
    setView('wallets');
  };

  return (
    <>
    <Modal open={open} onClose={onClose} maxWidth={payoffTwoColumns ? '60rem' : '32rem'} width="100%">
      <FooterSlot.Provider value={footerEl}>
      <div className="flex flex-col overflow-hidden">
        <div className="modal-header">
          <h2 className="modal-title">{t(titleKey, { defaultValue: 'Close contract' })}</h2>
          <button
            type="button"
            className="modal-close-btn"
            onClick={onClose}
            aria-label="Close"
          >
            &times;
          </button>
        </div>

        <div className="modal-content">
          {view !== 'clear-wallet' && !payoffTwoColumns && contractTag}

          {/* What still has to be done, said before the PIN (mig 1623). The wallet
              rows below already cover wallet balances, so those are not repeated. */}
          {view === 'wallets' && blocker && !blocker.reason.endsWith('_balance_not_cleared') && (
            <div className="alert alert-warning mb-4" data-blocked-reason={blocker.reason}>
              <AlertTriangle size={16} />
              <div className="flex flex-col gap-1">
                <span>{blockingReasonText({ blocking_reason: blocker.reason, blocking_params: blocker.params }, t)}</span>
                {wayOut(BLOCKER_TO_CODE[blocker.reason], blocker.params)}
              </div>
            </div>
          )}

          {view === 'payoff' && billDayBlocked && (
            <div className="mb-4"><BillDayBlockedNotice preview={billDayPreview.data} /></div>
          )}

          {view === 'payoff' && (
            <PayoffView
              preview={preview}
              previewLoading={previewLoading}
              branchId={contract.branch_id ?? null}
              payments={payments}
              onPaymentsChange={setPayments}
              note={note}
              onNoteChange={setNote}
              discount={payoffDiscount}
              onDiscountChange={setPayoffDiscount}
              discountReason={payoffDiscountReason}
              onDiscountReasonChange={setPayoffDiscountReason}
              formula={formula}
              contractTag={contractTag}
              stepBack={formulaStepBack}
              onStepBackChange={chooseStepBack}
              formulaReason={formulaReason}
              onFormulaReasonChange={(v) => { setFormulaReason(v); if (v.trim()) setFormulaReasonMissing(false); }}
              formulaReasonMissing={formulaReasonMissing}
              isPending={payMutation.isPending}
              blocked={billDayBlocked}
              step={step}
              onCancel={onClose}
              onConfirm={() => {
                const go = () => (makesNewPayoffBill
                  ? billDayConfirm.guard(() => payMutation.mutate())
                  : payMutation.mutate());
                // A discount request creates the bill and stops — there is no
                // payment to balance yet, so the payment check does not apply.
                if (payoffDiscount > 0) {
                  setError('');
                  void go();
                  return;
                }
                // Stepping back needs a reason: say so at the field, not in a band.
                if (stepBackStep && !formulaReason.trim()) {
                  setFormulaReasonMissing(true);
                  return;
                }
                const validationError = validatePayoffPayment(preview, payments, t, stepBackStep?.net);
                if (validationError) {
                  setError(validationError);
                  setErrorKey(k => k + 1);
                  return;
                }
                setError('');
                void go();
              }}
            />
          )}

          {view === 'conflict' && conflictBill && (
            <ConflictView
              conflictBill={conflictBill}
              conflictPin={conflictPin}
              onConflictPinChange={setConflictPin}
              pinRequired={conflictPinRequired}
              isPending={voidAndRetryMutation.isPending}
              step={step}
              onBack={() => {
                setView('payoff');
                setConflictBill(null);
                setConflictPin('');
                setConflictPinForced(false);
                setError('');
              }}
              onConfirm={() => {
                setError('');
                voidAndRetryMutation.mutate();
              }}
            />
          )}

          {view === 'awaiting-discount' && (
            <AwaitingDiscountView
              openBill={preview?.open_bill ?? null}
              payoffBill={payoffBill}
              branchId={contract.branch_id ?? null}
              preview={preview}
              payments={payments}
              onPaymentsChange={setPayments}
              isRefreshing={checkingDiscount}
              checkedAt={previewCheckedAt}
              isPending={payMutation.isPending || withdrawMutation.isPending || removeDiscountMutation.isPending || resubmitMutation.isPending}
              step={step}
              onRefresh={refreshDiscount}
              onWithdraw={() => { setError(''); withdrawMutation.mutate(); }}
              onResubmit={() => { setError(''); resubmitMutation.mutate(); }}
              onDropDiscount={() => { setError(''); removeDiscountMutation.mutate(); }}
              onProceed={() => { setError(''); payApprovedMutation.mutate(); }}
              onClose={onClose}
            />
          )}

          {view === 'wallets' && (
            <>
              {payoffBill && (
                <div className="mb-3 px-3 py-2 rounded-md bg-success-soft border border-success-border flex items-center gap-2">
                  <CheckCircle size={16} className="text-success shrink-0" />
                  <div className="text-xs flex-1">
                    {t('contract.earlyPayoff_billConfirmed', { defaultValue: 'Payment confirmed' })}
                    {' · '}
                    <span className="font-medium">{payoffBill.bill_code}</span>
                    {' · '}
                    <span className="tabular-nums">{fmtCurrency(payoffBill.bill_total)}</span>
                  </div>
                </div>
              )}
              <WalletsView
                contract={contract}
                action={action}
                onClear={target => {
                  setClearTarget(target);
                  setView('clear-wallet');
                }}
                onOpenFeeModal={() => setFeeModalOpen(true)}
                onContinue={() => setView('confirm')}
              />
            </>
          )}

          {view === 'clear-wallet' && clearTarget && (
            <WalletActionForm
              contractId={contract.id}
              contractCode={contract.code_display ?? contract.code}
              holdingId={contract.holding_id}
              walletType={clearTarget.walletType}
              action={clearTarget.action}
              onSuccess={handleWalletSuccess}
              onCancel={() => {
                setClearTarget(null);
                setView('wallets');
              }}
              cancelLabel={t('common.back')}
              active
            />
          )}

          {view === 'confirm' && (
            <ConfirmView
              action={action}
              note={note}
              onNoteChange={setNote}
              pin={pin}
              onPinChange={setPin}
              pinRequired={pinRequired}
              terminateReason={terminateReason}
              onTerminateReasonChange={chooseTerminateReason}
              terminateOptions={terminateOptions}
              terminateOptionsLoading={terminateOptionsQuery.isLoading}
              terminateOptionsFailed={terminateOptionsQuery.isError}
              onRetryTerminateOptions={() => terminateOptionsQuery.refetch()}
              blacklistAnswered={blacklistAnswered}
              blacklistSlot={terminateOptions && action.kind === 'terminate' && (
                asksBlacklist ? (
                  <TerminateBlacklistQuestion
                    options={terminateOptions}
                    mode="ask"
                    decision={blDecision}
                    onDecision={chooseBlDecision}
                    reasonCode={blReason}
                    onReasonCode={setBlReason}
                    note={blNote}
                    onNote={setBlNote}
                    disabled={submitMutation.isPending}
                  />
                ) : terminateOptions.is_blacklisted && selectedTerminateReason?.default_blacklist_reason ? (
                  <TerminateBlacklistQuestion
                    options={terminateOptions}
                    mode="already"
                    decision={null}
                    onDecision={() => {}}
                    reasonCode={null}
                    onReasonCode={() => {}}
                    note=""
                    onNote={() => {}}
                  />
                ) : null
              )}
              onBack={() => setView('wallets')}
              onConfirm={() => {
                setError('');
                submitMutation.mutate();
              }}
              isPending={submitMutation.isPending}
            />
          )}

          {view === 'done' && completeResult && (
            <DoneView
              action={action}
              completeResult={completeResult}
              payoffBill={payoffBill}
              before={beforeSnapshot}
              contractCodeDisplay={contract.code_display ?? contract.code}
              onClose={onClose}
            />
          )}
        </div>
        {/* Outside the scroller, so a refusal after pressing confirm is seen. */}
        <ModalErrorBand
          key={errorKey}
          message={view !== 'clear-wallet' ? error : null}
          onDismiss={() => { setError(''); setErrorCode(null); setErrorParams(null); }}
          action={errorCode ? wayOut(errorCode, errorParams) : undefined}
        />
        <div ref={setFooterEl} className="modal-footer empty:hidden" />
      </div>
      </FooterSlot.Provider>
    </Modal>

    {billDayConfirm.dialog}

    {/* The late fee that blocks the close, billed or waived on top of this window. */}
    <LateFeeCollectModal
      open={lateFeeOpen}
      contract={lateFeeOpen ? {
        id: contract.id,
        code: contract.code,
        code_display: contract.code_display,
        late_fee_balance: lateFeeBalance,
        branch_id: contract.branch_id,
      } : null}
      onClose={() => setLateFeeOpen(false)}
      onSuccess={() => {
        invalidate();
        // The refusal named a fee that is now billed — clear it so the next press
        // asks the server again instead of showing the old message.
        if (errorCode === 'SALE.STATE.LATE_FEE_NOT_CLEARED') { setError(''); setErrorCode(null); setErrorParams(null); }
      }}
    />

    {/* Stacked on top of the close flow — a service charge, then the wallet gate
        refetches balances on close. */}
    <ContractFeeModal
      open={feeModalOpen}
      contract={feeModalOpen ? {
        id: contract.id,
        code: contract.code,
        code_display: contract.code_display,
        state: contract.state,
        branch_id: contract.branch_id,
        holding_id: contract.holding_id,
        saving_balance: contract.saving_balance,
        credit_balance: contract.credit_balance,
        insurance_balance: contract.insurance_balance,
      } : null}
      onClose={() => setFeeModalOpen(false)}
      onSuccess={() => {
        setFeeModalOpen(false);
        invalidate();
        // The gate reads balances from useWalletAvailable — not covered by
        // useContractInvalidate. Refetch so a wallet-funded fee updates the rows.
        queryClient.invalidateQueries({ queryKey: ['wallet-available', contract.id] });
      }}
    />
    </>
  );
}

// ── Done view ───────────────────────────────────────────────────────────────

function DoneView({
  action,
  completeResult,
  payoffBill,
  before,
  contractCodeDisplay,
  onClose,
}: {
  action: ClosureAction;
  completeResult: CompleteResult | TerminateResult;
  payoffBill: PayoffBillInfo | null;
  before: CompleteBeforeSnapshot | null;
  contractCodeDisplay: string;
  /** Unused — ActionDoneView's billId triggers the nested receipt modal. Kept for back-compat. */
  onViewBill?: () => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const isComplete = action.kind === 'complete';
  const isEarlyPayoff = isComplete && action.closeReason === 'EARLY_PAYOFF';
  const newState = completeResult.state;
  const oldState = before?.state ?? 'ACTIVE';
  const movements = (completeResult as CompleteResult).asset_movements ?? null;
  const insuranceApplied = isComplete ? (completeResult as CompleteResult).insurance_applied : null;
  const insuranceAmount = insuranceApplied?.applied_amount ?? 0;

  // Build detail rows
  // The server decides how the contract actually closed, so the summary follows
  // its answer rather than the button that was pressed — settling early can be
  // reached from the ordinary "paid up" button too.
  const closedEarly = isComplete && (completeResult as CompleteResult).close_reason === 'EARLY_PAYOFF';
  const payoffDiscount = isComplete ? ((completeResult as CompleteResult).early_payoff_discount ?? 0) : 0;
  const payoffPaid = isComplete ? (completeResult as CompleteResult).early_payoff_paid : null;
  const payoffGross = isComplete ? (completeResult as CompleteResult).early_payoff_amount : null;

  const rows: ActionDoneDetailRow[] = [];
  if (isEarlyPayoff && payoffBill) {
    rows.push(
      { label: t('contract.complete_done_bill', { defaultValue: 'Payoff bill' }), value: payoffBill.bill_code },
    );
  }
  if (closedEarly && payoffPaid != null) {
    // What the customer handed over is the headline; the pre-discount figure is
    // only worth a line when a discount was actually given.
    rows.push({ label: t('contract.payoffDiscount_customerPaid'), value: fmtCurrency(payoffPaid), emphasis: true });
    if (payoffDiscount > 0) {
      rows.push({ label: t('contract.payoffDiscount'), value: fmtCurrency(payoffDiscount) });
      if (payoffGross != null) {
        rows.push({ label: t('contract.payoffDiscount_beforeDiscount'), value: fmtCurrency(payoffGross) });
      }
    }
  } else if (isEarlyPayoff && payoffBill) {
    rows.push({ label: t('contract.complete_done_payoffTotal', { defaultValue: 'Total paid' }), value: fmtCurrency(payoffBill.bill_total), emphasis: true });
  } else if (isComplete && payoffGross != null) {
    rows.push({
      label: t('contract.complete_done_earlyPayoffAmount', { defaultValue: 'Early payoff amount' }),
      value: fmtCurrency(payoffGross),
      emphasis: true,
    });
  }
  if (isEarlyPayoff && payoffBill) {
    rows.push({ label: t('contract.complete_done_installmentsCleared', { defaultValue: 'Installments cleared' }), value: String(payoffBill.installments_count) });
    const dayRow = billDayDoneRow(payoffBill.bill_day, t, i18n.language);
    if (dayRow) rows.push(dayRow);
  }
  // The device's own code, not the searchable form carried on the movements.
  const device = isComplete ? (completeResult as CompleteResult).device : null;
  if (device?.code_display) {
    rows.push({ label: t('contract.payoffDiscount_device'), value: device.code_display });
  }
  if (insuranceAmount > 0) {
    rows.push({
      label: t('contract.complete_done_insuranceApplied', { defaultValue: 'Insurance auto-applied' }),
      value: fmtCurrency(insuranceAmount),
    });
  }
  const blacklistResult = !isComplete ? (completeResult as TerminateResult).blacklist_result : null;
  if (blacklistResult) {
    rows.push({
      label: t('contract.terminateBlacklist.doneLabel'),
      value: t(`contract.terminateBlacklist.result_${blacklistResult}`),
      emphasis: blacklistResult === 'ADDED',
    });
  }
  if (!isComplete && (completeResult as TerminateResult).installments_terminated != null) {
    rows.push({
      label: t('contract.terminate_done_installmentsTerminated', { defaultValue: 'Installments terminated' }),
      value: String((completeResult as TerminateResult).installments_terminated),
    });
  }
  rows.push({
    label: t('contract.complete_done_closeReason', { defaultValue: 'Close reason' }),
    value: t(
      isComplete
        ? `contract.complete_reason_${(completeResult as CompleteResult).close_reason === 'EARLY_PAYOFF' ? 'earlyPayoff' : 'normal'}`
        : `contract.terminate_reason_${completeResult.close_reason}`,
      { defaultValue: completeResult.close_reason }
    ),
  });

  return (
    <ActionDoneView
      headline={t(doneTitleKey(action), { defaultValue: 'Done' })}
      contractCode={contractCodeDisplay}
      tone={newState === 'COMPLETED' ? 'success' : 'warning'}
      stateTransition={{
        from: oldState,
        to: newState,
        toColor: newState === 'COMPLETED' ? 'success' : 'warning',
      }}
      detailRows={rows}
      billId={isEarlyPayoff && payoffBill ? payoffBill.bill_id : null}
      extras={
        <DeviceMovementsBlock
          movements={movements}
          deviceOwnershipTransferred={
            isComplete && (completeResult as CompleteResult).device_ownership_transferred
          }
        />
      }
      onClose={onClose}
    />
  );
}

function DeviceMovementsBlock({
  movements,
  deviceOwnershipTransferred,
}: {
  movements: AssetMovement[] | null;
  deviceOwnershipTransferred: boolean;
}) {
  const { t } = useTranslation();
  if (movements && movements.length > 0) {
    return (
      <div className="px-3 py-2.5 rounded-md bg-info-soft border border-info-border">
        <div className="text-xs text-subtle mb-1.5">
          {t('contract.complete_done_deviceMovement', { defaultValue: 'Device' })}
        </div>
        {movements.map((m, i) => (
          <div key={m.txn_id ?? i} className="flex items-center gap-2 text-sm">
            <span className="font-medium">{m.asset_code ?? `asset #${m.asset_id}`}</span>
            {m.from_bucket && m.to_bucket && (
              <>
                <span className="text-xs text-subtle">{m.from_bucket}</span>
                <ArrowRight size={12} className="text-subtle" />
                <span className="text-xs">{m.to_bucket}</span>
              </>
            )}
            {m.to_owner_type && (
              <Badge color="info" size="sm">{m.to_owner_type}</Badge>
            )}
          </div>
        ))}
      </div>
    );
  }
  if (deviceOwnershipTransferred) {
    return (
      <div className="px-3 py-2 rounded-md bg-info-soft border border-info-border text-sm">
        {t('contract.complete_done_deviceOwnershipTransferred', { defaultValue: 'Device ownership transferred to customer.' })}
      </div>
    );
  }
  return null;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function titleKeyForAction(action: ClosureAction): string {
  if (action.kind === 'terminate') return 'contract.terminate_title';
  return action.closeReason === 'EARLY_PAYOFF'
    ? 'contract.complete_title_earlyPayoff'
    : 'contract.complete_title_normal';
}

function doneTitleKey(action: ClosureAction): string {
  if (action.kind === 'terminate') return 'contract.terminate_done_title';
  return 'contract.complete_done_title';
}


function gateHintKey(action: ClosureAction): string {
  return action.kind === 'terminate'
    ? 'contract.terminate_wallets_hint'
    : 'contract.complete_wallets_hint';
}

// ── Wallet gate view ─────────────────────────────────────────────────────────

function WalletsView({
  contract,
  action,
  onClear,
  onOpenFeeModal,
  onContinue,
}: {
  contract: ContractForClosure;
  action: ClosureAction;
  onClear: (target: ClearTarget) => void;
  onOpenFeeModal: () => void;
  onContinue: () => void;
}) {
  const { t } = useTranslation();

  // Use live balances driven by the same query the wallet tab uses
  const saving = useWalletAvailable(contract.id, 'SAVING', true);
  const credit = useWalletAvailable(contract.id, 'CREDIT', true);
  const insurance = useWalletAvailable(contract.id, 'INSURANCE', true);

  // Which clear-actions the backend actually supports per wallet (v_wallet_actions).
  // DEDUCT is not offered for any wallet today — offering it anyway makes the row
  // fire fn_bill_wallet(INSURANCE, DEDUCT) → WALLET_ACTION_NOT_SUPPORTED.
  const { data: walletActions } = useWalletActions();
  const allowedByWallet = useMemo(() => {
    const map: Record<WalletType, Set<WalletAction>> = {
      SAVING: new Set(), CREDIT: new Set(), INSURANCE: new Set(),
    };
    for (const row of walletActions ?? []) {
      if (row.allowed) map[row.wallet_type]?.add(row.action);
    }
    return map;
  }, [walletActions]);

  const data: Record<WalletType, ReturnType<typeof useWalletAvailable>['data']> = {
    SAVING: saving.data,
    CREDIT: credit.data,
    INSURANCE: insurance.data,
  };
  const liveBalance: Record<WalletType, number> = {
    SAVING: data.SAVING?.total ?? contract.saving_balance ?? 0,
    CREDIT: data.CREDIT?.total ?? contract.credit_balance ?? 0,
    INSURANCE: data.INSURANCE?.total ?? contract.insurance_balance ?? 0,
  };
  const cashable: Record<WalletType, number> = {
    SAVING: data.SAVING?.cashable ?? 0,
    CREDIT: data.CREDIT?.cashable ?? contract.credit_balance_company ?? 0,
    INSURANCE: data.INSURANCE?.cashable ?? 0,
  };
  const allClear = WALLET_ORDER.every(w => liveBalance[w] === 0);

  return (
    <>
      <div className="mb-3 text-sm text-subtle">
        {t(gateHintKey(action), {
          defaultValue: 'All three wallets must be empty before closing the contract.',
        })}
      </div>

      <div className="flex flex-col gap-2 mb-4">
        {WALLET_ORDER.map(walletType => (
          <WalletGateRow
            key={walletType}
            walletType={walletType}
            balance={liveBalance[walletType]}
            cashable={cashable[walletType]}
            available={data[walletType]}
            allowedActions={allowedByWallet[walletType]}
            onClear={a => onClear({ walletType, action: a })}
          />
        ))}
      </div>

      <ModalFooterButtons className="justify-between items-center">
        <Button
          variant="outline"
          startIcon={<Receipt size={16} />}
          onClick={onOpenFeeModal}
        >
          {t('contractFee.title')}
        </Button>
        <Button color="primary" disabled={!allClear} onClick={onContinue}>
          {t('common.continue')}
        </Button>
      </ModalFooterButtons>
    </>
  );
}

function WalletGateRow({
  walletType,
  balance,
  cashable,
  available,
  allowedActions,
  onClear,
}: {
  walletType: WalletType;
  balance: number;
  cashable: number;
  available: ReturnType<typeof useWalletAvailable>['data'];
  /** Clear-actions the backend supports for this wallet (from v_wallet_actions). */
  allowedActions: Set<WalletAction>;
  onClear: (action: WalletAction) => void;
}) {
  const { t } = useTranslation();
  const Icon = WALLET_ICON[walletType];
  const cleared = balance === 0;

  // Only offer actions the backend actually supports for this wallet. DEDUCT is
  // not allowed for any wallet today, so it's simply not rendered.
  const canCashout = allowedActions.has('CASHOUT');
  const canDeduct = allowedActions.has('DEDUCT');

  // Cashout gating: balance must be cashable AND no BE guard blocks it
  const blockingGuard = available?.guards.find(g => g.blocks_cashout);
  const cashoutDisabled = cashable === 0 || !!blockingGuard;
  const cashoutDisabledReason = cashable === 0
    ? t('contract.gate_no_cashable', { defaultValue: 'No cashable balance' })
    : blockingGuard
      ? t(blockingGuard.error_code, { ns: 'apiErrors', defaultValue: blockingGuard.rule })
      : '';

  // Deduct gating: only blocked when balance = 0 (i.e. row is "cleared" — already handled below)
  const deductDisabled = balance === 0;

  // Show the cashout-disabled reason inline in the card — a Tooltip renders
  // behind the modal (portal z-order), so an inline line is the reliable place.
  const showCashoutReason = !cleared && canCashout && cashoutDisabled && !!cashoutDisabledReason;
  // Uncleared, but no clear-action is available at all → dead-end; tell the user why.
  const noClearPath = !cleared && (!canCashout || cashoutDisabled) && !canDeduct;

  return (
    <div
      className={`flex flex-col gap-1.5 px-3 py-2.5 rounded-md border ${
        cleared ? 'border-line bg-surface' : 'border-warning-border bg-warning-soft'
      }`}
    >
      <div className="flex items-center gap-3">
        <Icon size={18} className={cleared ? 'text-fg/40' : 'text-warning-fg'} />
        <span className="text-sm flex-1">{t(WALLET_LABEL_KEY[walletType])}</span>
        {cleared ? (
          <span className="flex items-center gap-1.5 text-xs text-success">
            <CheckCircle size={14} />
            {t('contract.complete_wallet_clear', { defaultValue: 'Cleared' })}
          </span>
        ) : (
          <>
            <span className="text-sm font-semibold tabular-nums">{fmtCurrency(balance)}</span>
            {canCashout && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => onClear('CASHOUT')}
                disabled={cashoutDisabled}
                endIcon={<ArrowRight size={14} />}
              >
                {t('wallet.action_cashout')}
              </Button>
            )}
            {canDeduct && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => onClear('DEDUCT')}
                disabled={deductDisabled}
                endIcon={<ArrowRight size={14} />}
              >
                {t('wallet.action_deduct')}
              </Button>
            )}
          </>
        )}
      </div>
      {showCashoutReason && (
        <div className="text-xs text-warning-fg pl-[30px]">
          {cashoutDisabledReason}
        </div>
      )}
      {noClearPath && !showCashoutReason && (
        <div className="text-xs text-warning-fg pl-[30px]">
          {t('contract.gate_no_clear_path', {
            defaultValue: 'This balance cannot be cleared here — resolve it from the Wallets tab.',
          })}
        </div>
      )}
    </div>
  );
}

// ── Confirm view (action-aware) ──────────────────────────────────────────────

function ConfirmView({
  action,
  note,
  onNoteChange,
  pin,
  onPinChange,
  pinRequired,
  terminateReason,
  onTerminateReasonChange,
  terminateOptions,
  terminateOptionsLoading,
  terminateOptionsFailed,
  onRetryTerminateOptions,
  blacklistAnswered,
  blacklistSlot,
  onBack,
  onConfirm,
  isPending,
}: {
  action: ClosureAction;
  note: string;
  onNoteChange: (v: string) => void;
  pin: string;
  onPinChange: (v: string) => void;
  pinRequired: boolean;
  terminateReason: TerminateReason;
  onTerminateReasonChange: (v: TerminateReason) => void;
  terminateOptions: TerminateOptions | null;
  terminateOptionsLoading: boolean;
  terminateOptionsFailed: boolean;
  onRetryTerminateOptions: () => void;
  /** The blacklist question (when the reason asks) is answered completely. */
  blacklistAnswered: boolean;
  /** Blacklist question / status, under the reason (owner: same page, before the button). */
  blacklistSlot?: React.ReactNode;
  onBack: () => void;
  onConfirm: () => void;
  isPending: boolean;
}) {
  const { t } = useTranslation();

  // The backend says which reason needs an explanatory note (today: OTHER).
  const isTerminate = action.kind === 'terminate';
  const noteRequired = isTerminate
    && !!terminateOptions?.reasons.find(r => r.code === terminateReason)?.requires_note;
  const submittable = (!pinRequired || pin.length === 6) && !isPending && (!noteRequired || note.trim())
    && (!isTerminate || (!!terminateOptions && blacklistAnswered));

  return (
    <div className="form-grid">
      {/* Action context badge */}
      <div className="px-3 py-2.5 rounded-md bg-info-soft border border-info-border text-sm">
        {action.kind === 'complete' ? (
          <>
            <span className="text-subtle">{t('contract.selectCloseReason')}: </span>
            <span className="font-medium">
              {action.closeReason === 'EARLY_PAYOFF'
                ? t('contract.complete_reason_earlyPayoff', { defaultValue: 'Early payoff' })
                : t('contract.complete_reason_normal', { defaultValue: 'Normal completion' })}
            </span>
          </>
        ) : (
          <span className="font-medium text-warning-fg">
            {t('contract.terminate_warning', {
              defaultValue: 'Terminating closes the contract early. The device must already be unbound.',
            })}
          </span>
        )}
      </div>

      {/* Terminate-specific fields */}
      {action.kind === 'terminate' && (
        <div className="flex flex-col">
          <label className="form-label">{t('contract.terminate_reason', { defaultValue: 'Reason' })} *</label>
          <Select
            options={(terminateOptions?.reasons ?? []).map(r => ({
              value: r.code,
              label: t(`contract.terminate_reason_${r.code}`, { defaultValue: r.code }),
            }))}
            value={terminateOptions ? terminateReason : null}
            onChange={v => { if (v) onTerminateReasonChange(v as TerminateReason); }}
            placeholder={terminateOptionsLoading ? t('common.loading') : t('asset.selectReason')}
            disabled={!terminateOptions}
            searchable={false}
          />
          {terminateOptionsFailed && (
            <div className="flex items-center gap-2 mt-2 text-sm text-danger-fg">
              <span>{t('asset.reasonsLoadFailed')}</span>
              <Button size="sm" variant="outline" onClick={onRetryTerminateOptions}>{t('common.retry')}</Button>
            </div>
          )}
        </div>
      )}
      {isTerminate && blacklistSlot}

      <div className="flex flex-col">
        <label className="form-label">
          {t('contract.note')}
          {noteRequired && <span className="text-danger"> *</span>}
        </label>
        <TextArea
          value={note}
          onChange={e => onNoteChange(e.target.value)}
          placeholder={t('contract.notePlaceholder')}
          rows={2}
          className="w-full"
        />
      </div>

      {pinRequired && <BranchPinInput value={pin} onChange={onPinChange} required />}

      <ModalFooterButtons>
        <Button variant="outline" onClick={onBack} disabled={isPending}>
          {t('common.back')}
        </Button>
        <Button
          color={action.kind === 'terminate' ? 'danger' : 'primary'}
          onClick={onConfirm}
          disabled={!submittable}
        >
          {isPending
            ? t(action.kind === 'terminate' ? 'contract.terminate_submitting' : 'contract.complete_submitting', {
                defaultValue: 'Working...',
              })
            : t(action.kind === 'terminate' ? 'contract.terminate_confirm' : 'contract.complete_confirm', {
                defaultValue: action.kind === 'terminate' ? 'Terminate contract' : 'Complete contract',
              })}
        </Button>
      </ModalFooterButtons>
    </div>
  );
}

// ── Early-payoff: Pay view ───────────────────────────────────────────────────

const ALL_PAYOFF_METHODS = ['CASH', 'TRANSFER', 'CREDIT_WALLET', 'INSURANCE_WALLET', 'SAVING_WALLET'] as const;

function PayoffView({
  preview,
  previewLoading,
  branchId,
  payments,
  onPaymentsChange,
  note,
  onNoteChange,
  discount,
  onDiscountChange,
  discountReason,
  onDiscountReasonChange,
  formula,
  contractTag,
  stepBack,
  onStepBackChange,
  formulaReason,
  onFormulaReasonChange,
  formulaReasonMissing,
  isPending,
  blocked = false,
  step,
  onCancel,
  onConfirm,
}: {
  preview: PayoffPreview | undefined;
  previewLoading: boolean;
  /** The contract's branch — decides whether the partner-branch method rule applies. */
  branchId: number | null;
  payments: EarlyPayoffPayment[];
  onPaymentsChange: (payments: EarlyPayoffPayment[]) => void;
  note: string;
  onNoteChange: (v: string) => void;
  /** Discount the branch is asking for. Zero means no request. */
  discount: number;
  onDiscountChange: (v: number) => void;
  discountReason: string;
  onDiscountReasonChange: (v: string) => void;
  /** The fund's own formula (mig 1887), or null on every other contract. */
  formula: PayoffFormula | null;
  /** The contract's code line: heads the left column when the dialog is two columns. */
  contractTag: React.ReactNode;
  /** null = no tier picked yet. */
  stepBack: boolean | null;
  onStepBackChange: (v: boolean) => void;
  formulaReason: string;
  onFormulaReasonChange: (v: string) => void;
  formulaReasonMissing: boolean;
  isPending: boolean;
  /** The bill's day is closed for this kind of bill (fund day close §D1 BLOCKED). */
  blocked?: boolean;
  step: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();

  // A discount is only offered when the backend says this contract and company
  // allow one. Asking for it turns the payoff into a request: no money is taken
  // until a company admin agrees, so the payment rows are put away until then.
  const discountCap = preview?.payoff_discount;
  const canDiscount = !!discountCap?.enabled;
  const requestedDiscount = canDiscount ? discount : 0;
  const overCap = canDiscount && requestedDiscount > (discountCap?.max_amount ?? 0);
  const awaitingApproval = requestedDiscount > 0;

  // What the customer owes before this request: the backend's own figure, which
  // on a fund contract already has that contract's own settlement discount taken
  // off. Subtracting from the instalment total instead would quietly bill more
  // than the bill will actually come to.
  // Once a bill is open, its own total is what must be paid — it is the figure
  // the backend raised, discounts and all. Only before that does the screen work
  // anything out, and only from what the staff are still typing.
  const openBillTotal = preview?.open_bill?.total_amount ?? null;
  // A formula step back: the backend's own net for that tier.
  const stepBackNet = formula?.step_back && stepBack && openBillTotal == null ? formula.step_back.net : null;
  const grossRemaining = openBillTotal
    ?? stepBackNet
    ?? preview?.summary?.net
    ?? preview?.installments.gross_remaining
    ?? 0;
  const billTotal = openBillTotal ?? Math.max(grossRemaining - requestedDiscount, 0);
  // A formula with two tiers to choose from: nothing about the money is shown
  // until one is picked — the chosen tier's card already carries the payoff.
  const tierChoice = !!formula?.step_back && openBillTotal == null;
  const tierPicked = !tierChoice || stepBack !== null;
  const totalPayment = payments.reduce((sum, p) => sum + (p.amount || 0), 0);
  const isBalanced = billTotal > 0 && Math.abs(totalPayment - billTotal) < 0.01;

  // The wallet badges below read the balances straight off the preview; the
  // payment rows and the channel rules live in PayoffPaymentRows.

  // Wallet badges (informational — only show wallets with balance > 0)
  const walletEntries = preview ? [
    { code: 'CREDIT_WALLET', balance: preview.wallets.credit.balance, label: t('paymentMethod.CREDIT_WALLET', { defaultValue: 'Credit' }) },
    { code: 'INSURANCE_WALLET', balance: preview.wallets.insurance.balance, label: t('paymentMethod.INSURANCE_WALLET', { defaultValue: 'Insurance' }) },
    { code: 'SAVING_WALLET', balance: preview.wallets.saving.balance, label: t('paymentMethod.SAVING_WALLET', { defaultValue: 'Saving' }) },
  ].filter(w => w.balance > 0) : [];

  const stepLabel = step === 'collect' ? t('contract.earlyPayoff_stepCollect', { defaultValue: 'Creating bill...' })
    : step === 'payment' ? t('contract.earlyPayoff_stepPayment')
    : step === 'confirm' ? t('contract.earlyPayoff_stepConfirm', { defaultValue: 'Confirming...' })
    : '';

  if (previewLoading) {
    return (
      <div className="flex items-center gap-2 py-8 justify-center text-subtle">
        <Loader2 size={18} className="animate-spin" />
        <span>{t('common.loading')}</span>
      </div>
    );
  }
  // Preview failed (error already shown in top alert by parent) — render a
  // bare Cancel so the user can dismiss the modal instead of being stuck
  // staring at a spinner.
  if (!preview) {
    return (
      <ModalFooterButtons>
        <Button variant="outline" onClick={onCancel} disabled={isPending}>
          {t('common.cancel')}
        </Button>
      </ModalFooterButtons>
    );
  }

  return (
    <>
      {/* What is actually owed, which on a fund contract is less than the
       *  instalments add up to — that is the figure the payment must match.
       *  With a tier to choose, each tier's card says it instead. */}
      {!tierChoice && (
        <div className="mb-3 px-3 py-2 rounded-md bg-warning-soft border border-warning-border flex items-baseline justify-between gap-3">
          <div className="text-xs text-subtle">
            {t('contract.earlyPayoff_payoffAmount', { defaultValue: 'Payoff Amount' })}
            {' · '}
            {t('contract.earlyPayoff_installmentsRemaining', {
              count: preview.installments.count_unpaid,
              defaultValue: '{{count}} installments remaining',
            })}
          </div>
          <div className="text-lg font-semibold tabular-nums">{fmtCurrency(grossRemaining)}</div>
        </div>
      )}

      {/* With a tier to choose the dialog is wide: what is chosen on the left,
       *  the money on the right. Otherwise one column, as before. */}
      <div className={tierChoice ? 'grid md:grid-cols-2' : ''}>
      <div className={tierChoice ? 'min-w-0 md:pr-6' : 'min-w-0'}>
      {tierChoice && contractTag}
      {/* The fund's formula: no approval, so the money is taken right away
       *  whichever tier is chosen. Gone once the bill exists. */}
      {formula && openBillTotal == null && (
        <PayoffTierChoice
          formula={formula}
          stepBack={stepBack}
          onStepBackChange={onStepBackChange}
          reason={formulaReason}
          onReasonChange={onFormulaReasonChange}
          reasonMissing={formulaReasonMissing}
          disabled={isPending}
        />
      )}

      {/* Only shown where a discount is actually possible: a fund contract at a
       *  company that has not switched the discount off. */}
      {canDiscount && (
        <div className="mb-4 flex flex-col gap-2">
          <div className="flex flex-col">
            <label className="form-label">{t('contract.payoffDiscount_amount')}</label>
            <MaskedInput
              mask="number"
              decimalScale={2}
              value={discount ? String(discount) : ''}
              onChange={(raw) => onDiscountChange(parseFloat(raw) || 0)}
              placeholder="0.00"
              size="sm"
              className="w-full"
              error={overCap}
              disabled={isPending}
            />
            <div className={`text-xs mt-1 ${overCap ? 'text-danger-fg' : 'text-subtle'}`}>
              {t('contract.payoffDiscount_cap', {
                max: fmtCurrency(discountCap?.max_amount ?? 0),
                pct: discountCap?.max_pct ?? 0,
                base: fmtCurrency(discountCap?.base ?? 0),
              })}
            </div>
          </div>
          {requestedDiscount > 0 && (
            <div className="flex flex-col">
              <label className="form-label">{t('contract.payoffDiscount_reason')}</label>
              <TextArea
                value={discountReason}
                onChange={(e) => onDiscountReasonChange(e.target.value)}
                placeholder={t('contract.payoffDiscount_reasonPlaceholder')}
                rows={2}
                disabled={isPending}
              />
            </div>
          )}
        </div>
      )}

      {/* Asking for a discount holds the money up: the bill and the request are
       *  created now, the customer pays once a company admin agrees. Saying so
       *  here stops the staff wondering why no payment rows appear. */}
      {awaitingApproval && (
        <div className="mb-4 px-3 py-2.5 rounded-md bg-info-soft border border-info-border">
          <div className="text-sm font-medium text-info-fg">{t('contract.payoffDiscount_needsApprovalTitle')}</div>
          <div className="text-xs text-subtle mt-1">{t('contract.payoffDiscount_needsApprovalHint')}</div>
          <div className="text-xs text-subtle mt-1 tabular-nums">
            {t('contract.payoffDiscount_netLine', {
              gross: fmtCurrency(grossRemaining),
              discount: fmtCurrency(requestedDiscount),
              net: fmtCurrency(billTotal),
            })}
          </div>
        </div>
      )}

      </div>
      {/* The divider runs the full height of the two columns. */}
      <div className={tierChoice ? 'min-w-0 md:border-l md:border-line md:pl-6' : 'min-w-0'}>
      {!tierPicked && (
        <div className="mb-4 rounded-md border border-dashed border-line px-4 py-8 text-sm text-subtle text-center" data-testid="payoff-pick-tier-first">
          {t('payoffFormula.pickTierFirst')}
        </div>
      )}
      {tierPicked && !awaitingApproval && walletEntries.length > 0 && (
        <div className="mb-4">
          <div className="text-xs text-subtle mb-1">{t('contract.earlyPayoff_availableWallets', { defaultValue: 'Available Wallets' })}</div>
          <div className="flex flex-wrap gap-2">
            {walletEntries.map(w => (
              <Badge key={w.code} color="info" size="sm">
                {w.label}: {fmtCurrency(w.balance)}
              </Badge>
            ))}
          </div>
        </div>
      )}

      {tierPicked && !awaitingApproval && (
        <PayoffPaymentRows
          preview={preview}
          branchId={branchId}
          payments={payments}
          onPaymentsChange={onPaymentsChange}
          billTotal={billTotal}
          disabled={isPending}
        />
      )}

      <div className={`flex justify-between items-center p-3 rounded-lg border mb-4 ${
        awaitingApproval || !tierPicked ? 'hidden' : ''
      } ${
        isBalanced ? 'border-success-border bg-success-soft' : 'border-warning-border bg-warning-soft'
      }`}>
        <span className="text-sm">{t('wizard.totalPayment', { defaultValue: 'Total Payment' })}</span>
        <span className={`font-semibold tabular-nums ${isBalanced ? 'text-success' : 'text-warning-fg'}`}>
          {fmtCurrency(totalPayment)} / {fmtCurrency(billTotal)}
        </span>
      </div>

      <div className={`form-grid mb-4 ${tierPicked ? '' : 'hidden'}`}>
        <div className="flex flex-col">
          <label className="form-label">{t('contract.note')}</label>
          <TextArea
            value={note}
            onChange={(e) => onNoteChange(e.target.value)}
            placeholder={t('contract.notePlaceholder')}
            rows={2}
          />
        </div>
      </div>
      </div>
      </div>

      <ModalFooterButtons>
        <Button variant="outline" onClick={onCancel} disabled={isPending}>
          {t('common.cancel')}
        </Button>
        <Button
          color="primary"
          onClick={onConfirm}
          disabled={isPending || blocked || overCap || !tierPicked || (awaitingApproval && !discountReason.trim())}
        >
          {isPending
            ? stepLabel || t('common.loading')
            : awaitingApproval
              ? t('contract.payoffDiscount_submit')
              : t('contract.earlyPayoff_confirmPayment', { defaultValue: 'Confirm Payment' })}
        </Button>
      </ModalFooterButtons>
    </>
  );
}


// ── Early-payoff: the payment rows ───────────────────────────────────────────
//
// Shared by the ordinary payoff screen and the one that resumes an approved
// discount: the same rows against a different amount. Kept in one place so the
// two cannot drift apart on which channels a branch may take.

function PayoffPaymentRows({
  preview,
  branchId,
  payments,
  onPaymentsChange,
  billTotal,
  disabled,
}: {
  preview: PayoffPreview | undefined;
  branchId: number | null;
  payments: EarlyPayoffPayment[];
  onPaymentsChange: (payments: EarlyPayoffPayment[]) => void;
  /** What the rows have to add up to. */
  billTotal: number;
  disabled?: boolean;
}) {
  const { t } = useTranslation();

  const updatePayment = (idx: number, updates: Partial<EarlyPayoffPayment>) => {
    onPaymentsChange(payments.map((p, i) => i === idx ? { ...p, ...updates } : p));
  };
  const addPaymentLine = () => onPaymentsChange([...payments, { method: '', amount: 0, bank_account_id: null }]);
  const removePaymentLine = (idx: number) => onPaymentsChange(payments.filter((_, i) => i !== idx));

  const walletBalanceFor = (method: string): number | null => {
    if (!preview) return null;
    if (method === 'CREDIT_WALLET') return preview.wallets.credit.balance;
    if (method === 'INSURANCE_WALLET') return preview.wallets.insurance.balance;
    if (method === 'SAVING_WALLET') return preview.wallets.saving.balance;
    return null;
  };

  const fillRemaining = (idx: number) => {
    const othersTotal = payments.reduce((sum, p, i) => i === idx ? sum : sum + (p.amount || 0), 0);
    const remaining = billTotal - othersTotal;
    if (remaining <= 0) return;
    const walletCap = walletBalanceFor(payments[idx].method);
    const fillAmount = walletCap !== null ? Math.min(remaining, walletCap) : remaining;
    if (fillAmount > 0) updatePayment(idx, { amount: fillAmount });
  };

  // Two sources, intersected — see the note on the payoff screen: the contract's
  // own list still offers cash at a shop, where only the fund may be paid.
  const { isPartnerBranch, isFundBranch } = useBranchIsPartner(branchId);
  const { codes: purposeMethods, isLoading: purposeLoading } = useAllowedPaymentMethods(
    'CONTRACT_PAYOFF',
    isPartnerBranch,
    { isFundBranch },
  );
  const allowed = new Set(
    (preview?.allowed_methods ?? []).filter(
      m => purposeLoading || purposeMethods.length === 0 || purposeMethods.includes(m),
    ),
  );
  const baseLabel = (m: string) => t(`paymentMethod.${m}`, { defaultValue: m });
  const methodOptions = ALL_PAYOFF_METHODS.map(m => {
    const isWallet = m.endsWith('_WALLET');
    if (!isWallet) return { value: m, label: baseLabel(m), disabled: !allowed.has(m) };
    const balance = walletBalanceFor(m) ?? 0;
    return {
      value: m,
      label: `${baseLabel(m)} (${fmtCurrency(balance)})`,
      disabled: !allowed.has(m) || balance === 0,
    };
  });

  return (
    <div className="flex flex-col gap-3 mb-4">
      <label className="form-label">{t('wizard.paymentMethods', { defaultValue: 'Payment Methods' })}</label>
      {payments.map((payment, idx) => (
        <div key={idx} className="flex flex-col gap-2">
          <div className="flex gap-2 items-center">
            <div className="input-group flex-1 min-w-0">
              <div className="w-28 shrink-0">
                <Select
                  options={methodOptions}
                  value={payment.method || null}
                  onChange={(val) => updatePayment(idx, { method: val as string, bank_account_id: null })}
                  placeholder={t('wizard.method', { defaultValue: 'Method' })}
                  size="sm"
                  searchable={false}
                  disabled={disabled}
                />
              </div>
              <div className="input-group-divider" />
              <MaskedInput
                mask="number"
                decimalScale={2}
                value={payment.amount ? String(payment.amount) : ''}
                onChange={(raw) => updatePayment(idx, { amount: parseFloat(raw) || 0 })}
                placeholder="0.00"
                size="sm"
                className="w-full"
                disabled={disabled}
                endIcon={<ChevronsRight size={14} />}
                onEndIconClick={() => fillRemaining(idx)}
              />
            </div>
            {payments.length > 1 && (
              <Button
                size="sm"
                className="shrink-0"
                startIcon={<Trash2 size={14} />}
                disabled={disabled}
                onClick={() => removePaymentLine(idx)}
              />
            )}
          </div>
          {payment.method === 'TRANSFER' && (
            <BranchPaymentAccountField
              active={payment.method === 'TRANSFER'}
              onResolve={(id) => updatePayment(idx, { bank_account_id: id })}
            />
          )}
        </div>
      ))}
      <Button size="sm" onClick={addPaymentLine} startIcon={<Plus size={14} />} disabled={disabled}>
        {t('wizard.addPayment', { defaultValue: 'Add Payment' })}
      </Button>
    </div>
  );
}

// ── Early-payoff: waiting on a discount decision ─────────────────────────────
//
// The bill and the discount request both exist by now. Nothing can be taken
// from the customer until a company admin decides, so this view reports where
// the request stands and offers the ways out. It reads the decision from the
// contract's own payoff reading, which is refreshed when a decision lands.

function AwaitingDiscountView({
  openBill,
  payoffBill,
  branchId,
  preview,
  payments,
  onPaymentsChange,
  isRefreshing,
  checkedAt,
  isPending,
  step,
  onRefresh,
  onWithdraw,
  onResubmit,
  onDropDiscount,
  onProceed,
  onClose,
}: {
  openBill: OpenPayoffBill | null;
  payoffBill: PayoffBillInfo | null;
  branchId: number | null;
  preview: PayoffPreview | undefined;
  payments: EarlyPayoffPayment[];
  onPaymentsChange: (payments: EarlyPayoffPayment[]) => void;
  isRefreshing: boolean;
  /** When the status was last read (ms); shown so a refresh that finds no change still shows it ran. */
  checkedAt: number;
  isPending: boolean;
  step: string;
  onRefresh: () => void;
  onWithdraw: () => void;
  onResubmit: () => void;
  onDropDiscount: () => void;
  onProceed: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();

  const status = openBill?.discount_approval_status ?? 'PENDING';
  const billCode = openBill?.bill_code ?? payoffBill?.bill_code ?? '';
  const billId = openBill?.bill_id ?? payoffBill?.bill_id ?? null;
  const discountAmount = openBill?.discount_amount ?? 0;
  const netAmount = openBill?.total_amount ?? payoffBill?.bill_total ?? 0;
  const totalPayment = payments.reduce((sum, p) => sum + (p.amount || 0), 0);
  const isBalanced = netAmount > 0 && Math.abs(totalPayment - netAmount) < 0.01;

  // Written out in full rather than built from the status: a class name pieced
  // together at runtime is never generated into the stylesheet.
  const toneBox =
    status === 'APPROVED' ? 'bg-success-soft border-success-border' :
    status === 'REJECTED' ? 'bg-danger-soft border-danger-border' :
    'bg-info-soft border-info-border';
  const toneText =
    status === 'APPROVED' ? 'text-success-fg' :
    status === 'REJECTED' ? 'text-danger-fg' :
    'text-info-fg';

  return (
    <>
      <div className={`mb-4 px-3 py-2.5 rounded-md border ${toneBox}`}>
        <div className={`text-sm font-medium ${toneText}`}>
          {t(`contract.payoffDiscount_status_${status}`)}
        </div>
        <div className="text-xs text-subtle mt-1">
          {t(`contract.payoffDiscount_statusHint_${status}`)}
        </div>
        <CheckedAt at={checkedAt} checking={isRefreshing} className="mt-1" testId="payoff-discount-checked-at" />
        {status === 'REJECTED' && openBill?.discount_decision_reason && (
          <div className="text-xs text-subtle mt-1">
            {t('contract.payoffDiscount_decisionReason')}: {openBill.discount_decision_reason}
          </div>
        )}
      </div>

      <div className="mb-4 rounded-md border border-line divide-y divide-line text-sm">
        <Line
          label={t('contract.complete_done_bill')}
          value={billId != null
            ? <EntityCodeLink to={`/admin/accounting/bills/${billId}`} code={billCode} />
            : billCode}
        />
        <Line label={t('contract.payoffDiscount_amount')} value={discountText(discountAmount)} />
        <Line label={t('contract.payoffDiscount_net')} value={fmtCurrency(netAmount)} kind="net" />
      </div>

      {/* Once the discount is agreed the money is taken here, on the bill that
       *  already exists — the amount to reach is the discounted one. */}
      {status === 'APPROVED' && (
        <>
          <PayoffPaymentRows
            preview={preview}
            branchId={branchId}
            payments={payments}
            onPaymentsChange={onPaymentsChange}
            billTotal={netAmount}
            disabled={isPending}
          />
          <div className={`flex justify-between items-center p-3 rounded-lg border mb-4 ${
            isBalanced ? 'border-success-border bg-success-soft' : 'border-warning-border bg-warning-soft'
          }`}>
            <span className="text-sm">{t('wizard.totalPayment', { defaultValue: 'Total Payment' })}</span>
            <span className={`font-semibold tabular-nums ${isBalanced ? 'text-success' : 'text-warning-fg'}`}>
              {fmtCurrency(totalPayment)} / {fmtCurrency(netAmount)}
            </span>
          </div>
        </>
      )}

      <ModalFooterButtons className="justify-between flex-wrap">
        <Button
          variant="outline"
          onClick={onRefresh}
          disabled={isPending || isRefreshing}
          startIcon={<RefreshCw size={16} className={isRefreshing ? 'animate-spin' : ''} />}
        >
          {t('common.refresh')}
        </Button>
        <div className="flex gap-2">
          <Button variant="outline" onClick={onClose} disabled={isPending}>
            {t('common.close')}
          </Button>
          {status === 'PENDING' && (
            <Button variant="outline" color="danger" onClick={onWithdraw} disabled={isPending}>
              {t('contract.payoffDiscount_withdraw')}
            </Button>
          )}
          {status === 'NEEDS_APPROVAL' && (
            <Button color="primary" onClick={onResubmit} disabled={isPending}>
              {t('contract.payoffDiscount_resubmit')}
            </Button>
          )}
          {(status === 'REJECTED' || status === 'NEEDS_APPROVAL') && (
            <Button variant="outline" onClick={onDropDiscount} disabled={isPending}>
              {t('contract.payoffDiscount_dropAndPayFull')}
            </Button>
          )}
          {status === 'APPROVED' && (
            <Button color="primary" onClick={onProceed} disabled={isPending || !isBalanced}>
              {isPending
                ? (step === 'payment' ? t('contract.earlyPayoff_stepPayment')
                  : step === 'confirm' ? t('contract.earlyPayoff_stepConfirm', { defaultValue: 'Confirming...' })
                  : t('common.loading'))
                : t('contract.payoffDiscount_takePayment')}
            </Button>
          )}
        </div>
      </ModalFooterButtons>
    </>
  );

  /** `net` = the figure to collect: largest. A discount is a plain deduction (discountText). */
  function Line({ label, value, kind }: { label: string; value: React.ReactNode; kind?: 'net' }) {
    const valueClass = kind === 'net' ? 'text-lg font-bold text-fg' : '';
    return (
      <div className="flex items-center justify-between gap-4 px-3 py-2">
        <span className="text-subtle text-xs">{label}</span>
        <span className={`tabular-nums text-right ${valueClass}`}>{value}</span>
      </div>
    );
  }
}

// Validation helper for the payoff payment form (returns user-facing error or null)
function validatePayoffPayment(
  preview: PayoffPreview | undefined,
  payments: EarlyPayoffPayment[],
  t: ReturnType<typeof useTranslation>['t'],
  /** A formula step back's net (the backend's figure), when one is chosen. */
  stepBackNet?: number | null,
): string | null {
  if (!preview) return t('contract.earlyPayoff_noPreview', { defaultValue: 'Loading payoff data...' });
  if (payments.length === 0) return t('contract.earlyPayoff_noPayment', { defaultValue: 'Add at least one payment' });
  const emptyMethod = payments.find(p => !p.method);
  if (emptyMethod) return t('contract.earlyPayoff_selectMethod', { defaultValue: 'Select payment method for all rows' });
  const zeroAmount = payments.find(p => p.amount <= 0);
  if (zeroAmount) return t('contract.earlyPayoff_enterAmount', { defaultValue: 'Enter amount for all rows' });
  const missingBank = payments.find(p => p.method === 'TRANSFER' && !p.bank_account_id);
  if (missingBank) return t('contract.earlyPayoff_selectBank', { defaultValue: 'Select bank account for transfer payment' });
  // An open bill's own total wins — it is what the backend raised, discounts
  // included. Failing that, the backend's net rather than the instalment total:
  // on a fund contract the bill carries that contract's settlement discount, so
  // checking against the gross would demand more than the bill asks for.
  const billTotal = preview.open_bill?.total_amount
    ?? stepBackNet
    ?? preview.summary?.net
    ?? preview.installments.gross_remaining;
  const total = payments.reduce((s, p) => s + (p.amount || 0), 0);
  if (Math.abs(total - billTotal) >= 0.01) return t('contract.earlyPayoff_notBalanced', { defaultValue: 'Total payment must match the payoff amount' });
  return null;
}

// ── Early-payoff: Conflict view ──────────────────────────────────────────────

function ConflictView({
  conflictBill,
  conflictPin,
  onConflictPinChange,
  pinRequired,
  isPending,
  step,
  onBack,
  onConfirm,
}: {
  conflictBill: ConflictBill;
  conflictPin: string;
  onConflictPinChange: (v: string) => void;
  /** null = the bill's actions are still loading. */
  pinRequired: boolean | null;
  isPending: boolean;
  step: string;
  onBack: () => void;
  onConfirm: () => void;
}) {
  const { t } = useTranslation();
  const stepLabel = step === 'void' ? t('contract.earlyPayoff_stepVoid', { defaultValue: 'Voiding old bill...' })
    : step === 'collect' ? t('contract.earlyPayoff_stepCollect', { defaultValue: 'Creating bill...' })
    : step === 'payment' ? t('contract.earlyPayoff_stepPayment')
    : step === 'confirm' ? t('contract.earlyPayoff_stepConfirm', { defaultValue: 'Confirming...' })
    : '';

  return (
    <>
      <div className="alert alert-warning mb-4">
        <XCircle size={16} />
        <div>
          <div className="alert-title">{t('contract.earlyPayoff_conflictTitle', { defaultValue: 'Existing payoff bill found' })}</div>
          <div className="alert-description">
            {t('contract.earlyPayoff_conflictDesc', { defaultValue: 'You must void the existing bill before creating a new one. Any payments already recorded will be reversed (CREDIT_NOTE).' })}
          </div>
        </div>
      </div>

      <div className="mb-4 px-3 py-2.5 rounded-md bg-surface border border-line">
        <div className="text-sm font-medium">{conflictBill.bill_code}</div>
        <div className="text-xs text-subtle mt-1">
          {t('contract.earlyPayoff_conflictTotal', { defaultValue: 'Total' })}: {fmtCurrency(conflictBill.bill_total)} · {conflictBill.bill_status}
        </div>
        <div className="text-xs text-subtle">
          {t('contract.earlyPayoff_conflictCreated', { defaultValue: 'Created' })}: <DateTime value={conflictBill.created_at || null} />
        </div>
      </div>

      {pinRequired && (
        <div className="form-grid mb-4">
          <BranchPinInput value={conflictPin} onChange={onConflictPinChange} required />
        </div>
      )}

      <ModalFooterButtons>
        <Button variant="outline" onClick={onBack} disabled={isPending}>
          {t('common.back')}
        </Button>
        <Button
          color="danger"
          onClick={onConfirm}
          disabled={pinRequired == null || (pinRequired && !conflictPin) || isPending}
        >
          {isPending ? stepLabel || t('common.loading') : t('contract.earlyPayoff_voidAndRetry', { defaultValue: 'Void existing and continue' })}
        </Button>
      </ModalFooterButtons>
    </>
  );
}
