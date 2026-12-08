import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Select, MaskedInput, Modal } from 'tsp-form';
import {
  Plus, Trash2, XCircle, Loader2, CheckCircle,
  ChevronsRight, Link2, FileText, Printer, PenLine, AlertTriangle, CreditCard,
} from 'lucide-react';
import { apiClient, ApiError } from '../../../lib/api';
import { fmtCurrency } from '../../../lib/format';
import { printWithMarker } from '../../../lib/printDoc';
import { OccupationMissingLine } from '../../../components/occupation/OccupationRows';
import { useWorkspace } from './WorkspaceContext';
import { useBillSettle, usePaidOpenBillConfirm, readBillStatus } from '../../../hooks/useBillSettle';
import type { PaymentMethod, PaymentLine, BillOpenResult, ContractOpenState } from './WorkspaceTypes';
import { ReadinessChecklist, type ReadinessItem } from './ReadinessChecklist';
import { readinessErrorsFromApiError } from './readinessFromError';
import { BranchPaymentAccountField, useBranchPaymentAccount } from '../../../components/BranchPaymentAccountField';
import { BillReceipt, type BillDetail } from './BillReceipt';
import { BillCart, type DraftCartLine } from './BillCart';
import { signContractOpenParties } from './signContractOpenParties';
import { translateApiError } from '../../../lib/apiErrors';
import { useAuth } from '../../../contexts/AuthContext';
import { buildSavingSeededPayments, savingApplied, unusedSaving } from '../savingAutoFill';
import { SavingRowNote, SavingUnusedWarning, SavingUnusedConfirmDialog } from '../SavingAppliedNotice';
import { ConfirmDialog } from '../../../components/ConfirmDialog';

/* ─────────────────────────────────────────────────────────────────────────────
   ⚠️  ONE-GO ACTIVATION — DO NOT FIRE BILL/ACTIVATE RPCs ON MOUNT.

   The user only ever changes contract state by clicking "Confirm & Activate".
   Nothing in this panel may call:
     • fn_bill_contract_open  (DRAFT/SAVING → PENDING_PAYMENT)
     • fn_bill_line_item_add / _remove
     • fn_bill_payment_add / _confirm
     • fn_contract_activate
   …from a useEffect, on render, or from any "preview" path. They are all
   server-side state changes.

   The cart in <BillCart /> is purely client-side until Confirm runs the full
   sequence in this file. The previous version auto-opened the bill on mount,
   which silently flipped contracts to PENDING_PAYMENT just by viewing the
   screen — that is the bug we are NOT going back to.
   ──────────────────────────────────────────────────────────────────────── */

const BASE_PAYMENT_METHOD_VALUES = ['CASH', 'TRANSFER'] as const;

interface ReadinessResult {
  ready: boolean;
  errors: Array<{ code: string; detail?: Record<string, unknown> }>;
  warnings?: Array<{ code: string; severity?: string; detail?: Record<string, unknown> }>;
}

export function PanelReviewPay({ onClose: _onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { data, updateData, contract, coLesseeList, invalidateContract, setOpenModal } = useWorkspace();
  const { isDealPartner } = useAuth();
  const queryClient = useQueryClient();

  const savingBalance = contract?.saving_balance ?? 0;

  // ── Readiness check (read-only — DOES NOT open the bill) ─────────────
  // fn_contract_validate_ready is pure: it returns blockers and never
  // mutates state. We poll it so the user sees blockers inline before they
  // click Confirm — that click is the only thing that may change state.
  const { data: readiness, isFetching: readinessFetching } = useQuery({
    queryKey: ['contract-readiness', data.contractId],
    queryFn: () => apiClient.rpc<ReadinessResult>('fn_contract_validate_ready', {
      p_contract_id: data.contractId,
    }),
    enabled: !!data.contractId && !data.billConfirmed,
    staleTime: 0,
  });
  // While the readiness query is refetching after an action (score set, etc.)
  // we treat the result as "unknown" so the alert doesn't show stale blockers
  // and Confirm doesn't reactivate prematurely.
  const readinessErrors = !readiness || readinessFetching || readiness.ready ? [] : readiness.errors;
  // Non-blocking advisories (e.g. minor primary lessee). Shown regardless of
  // ready — they never gate Confirm.
  const readinessWarnings = !readiness || readinessFetching ? [] : (readiness.warnings ?? []);
  const readinessKnown = !!readiness && !readinessFetching;
  const readinessReady = readinessKnown && readiness.ready;
  // Blockers the open call itself reported. The pre-flight check above can be
  // seconds out of date — a customer blacklisted in between is refused here,
  // and this is the list that explains why.
  const [openBlockers, setOpenBlockers] = useState<ReadinessItem[] | null>(null);

  // ── System (auto) lines — shown read-only at the top of the cart ─────
  const downPayment = contract?.down_payment ?? 0;
  const insuranceDeposit = contract?.insurance_deposit ?? 0;
  // The contract fee (FIN1) is a line the backend puts on the opening bill
  // itself. Leaving it off this list made the screen collect the down payment
  // only and the bill stayed part-paid.
  const docFee = contract?.doc_fee_amount ?? 0;
  const systemLines = useMemo(() => {
    const items: Array<{ key: string; description: string; amount: number }> = [];
    if (downPayment > 0) items.push({ key: 'down', description: t('contract.downPayment'), amount: downPayment });
    if (docFee > 0) items.push({ key: 'docFee', description: t('fin1Plan.rowDocFee'), amount: docFee });
    if (insuranceDeposit > 0) items.push({ key: 'insurance', description: t('contract.insuranceDeposit'), amount: insuranceDeposit });
    return items;
  }, [downPayment, docFee, insuranceDeposit, t]);

  // ── Draft cart (client-side only, until Confirm) ─────────────────────
  const [cartLines, setCartLines] = useState<DraftCartLine[]>([]);
  const cartChargeTotal = cartLines.reduce((sum, l) => sum + (l.as_gift ? 0 : l.amount), 0);
  const totalAmount = downPayment + docFee + insuranceDeposit + cartChargeTotal;

  // Zero-open (BE mig 971): down 0 + no insurance deposit + empty cart = a
  // contract that collects nothing today. fn_bill_contract_open now opens a
  // 0-baht bill that is born PAID and drops the contract straight to
  // PENDING_SIGN (skipping payment). This is a deliberate, supported config —
  // NOT an unset-insurance error. So there is no payment to record and no
  // balance to check; the whole payment section is hidden and Confirm goes via
  // a 2-step "no amount to collect" dialog straight to signing.
  const isNoCharge = totalAmount <= 0;

  // ── Payment rows ─────────────────────────────────────────────────────
  // NOTICE 1196: the CONTRACT_OPEN bill of a DEAL_PARTNER branch accepts only
  // PARTNER_COLLECT ("หน้าร้าน" — the down payment and contract fee stay with
  // the shop and are netted in the payout round), and no other branch may use
  // it. The server enforces both; here we just offer the right option.
  //
  // Still true after doc 144 / mig 1266, and ONLY here. That migration split
  // the rule by bill purpose: the opening bill is unchanged, but every later
  // bill of a partner branch (installment, payoff, fee, addon, wallet) takes
  // TRANSFER + wallets and never PARTNER_COLLECT or CASH, because that money
  // goes to the fund's own account rather than the shop's till. This panel
  // only ever opens CONTRACT_OPEN, so it keeps the fixed option; the later
  // bills read the rule from v_purpose_allowed_methods via
  // useAllowedPaymentMethods.
  const paymentMethodOptions = useMemo(() => {
    if (isDealPartner) {
      return [{ value: 'PARTNER_COLLECT', label: t('paymentMethod.PARTNER_COLLECT') }];
    }
    const opts = BASE_PAYMENT_METHOD_VALUES.map(v => ({ value: v as string, label: t(`paymentMethod.${v}`) }));
    if (savingBalance > 0) {
      opts.push({ value: 'SAVING_WALLET', label: `${t('workspace.savingWallet')} (${fmtCurrency(savingBalance)})` });
    }
    return opts;
  }, [savingBalance, t, isDealPartner]);

  // Saving wallet is auto-spent on open (owner request — see savingAutoFill.ts).
  // DEAL_PARTNER bills take only PARTNER_COLLECT, so no wallet row there.
  const savingAutoFillOn = !isDealPartner && savingBalance > 0;
  const savingUsable = savingAutoFillOn ? savingApplied(savingBalance, totalAmount) : 0;

  const [payments, setPayments] = useState<PaymentLine[]>(() => {
    if (isDealPartner) {
      return [{ method: 'PARTNER_COLLECT' as PaymentMethod, amount: totalAmount, bank_account_id: null }];
    }
    return buildSavingSeededPayments(savingBalance, totalAmount) as PaymentLine[];
  });
  // Auto-sync the default payment rows to the cart total until the user
  // manually edits a row. With a saving balance this re-seeds both rows
  // (wallet + remainder) so the split follows the cart as lines are added.
  const userEditedPayments = useRef(false);
  useEffect(() => {
    if (userEditedPayments.current) return;
    if (savingAutoFillOn) {
      setPayments(prev => {
        const next = buildSavingSeededPayments(savingBalance, totalAmount) as PaymentLine[];
        const same = prev.length === next.length
          && prev.every((p, i) => p.method === next[i].method && p.amount === next[i].amount);
        return same ? prev : next;
      });
      return;
    }
    if (payments.length !== 1) return;
    if (payments[0].amount === totalAmount) return;
    setPayments([{ ...payments[0], amount: totalAmount }]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [totalAmount, savingAutoFillOn, savingBalance]);

  // Confirm gate when the rows leave saving unspent. No announce-on-entry
  // dialog: the decision belongs at the one moment it stops being reversible.
  const [savingConfirmOpen, setSavingConfirmOpen] = useState(false);
  // Removing a payment row wipes an amount the user typed, with no undo —
  // confirm it, whatever the method.
  const [removePaymentIdx, setRemovePaymentIdx] = useState<number | null>(null);

  // Single override-aware receiving account for this (own) branch. Used to
  // label the printed receipt's TRANSFER lines; the picker auto-selects it.
  const { data: paymentAccount = null } = useBranchPaymentAccount();

  const totalPayment = payments.reduce((sum, p) => sum + (p.amount || 0), 0);
  const isBalanced = totalAmount > 0 && Math.abs(totalPayment - totalAmount) < 0.01;

  // How much of the usable saving the current rows actually spend.
  const savingUsed = savingAutoFillOn
    ? payments.filter(p => p.method === 'SAVING_WALLET').reduce((sum, p) => sum + (p.amount || 0), 0)
    : 0;
  const savingLeftUnused = savingAutoFillOn ? unusedSaving(payments, savingBalance, totalAmount) : 0;

  const updatePayment = (idx: number, updates: Partial<PaymentLine>) => {
    userEditedPayments.current = true;
    setPayments(prev => prev.map((p, i) => {
      if (i !== idx) return p;
      const merged = { ...p, ...updates };
      if (merged.method === 'SAVING_WALLET') {
        merged.amount = Math.min(merged.amount, savingBalance);
      }
      if (updates.method === 'SAVING_WALLET' && !('amount' in updates)) {
        merged.amount = Math.min(p.amount, savingBalance);
      }
      return merged;
    }));
  };

  // Commission owner moved to its own step (CardCommissionOwner /
  // PanelCommissionOwner) — block below Customer in the left summary.

  // ── Unofficial invoice print ─────────────────────────────────────────
  // No bill exists in DRAFT, so we print the staged cart through the SAME
  // BillReceipt + print isolation used everywhere else (BillsPage pattern:
  // mount the receipt off-screen via a body portal, then window.print()).
  // The receipt is fed a pre-built BillDetail — header shows the contract
  // code, not a bill number. There is no on-screen receipt and exactly one
  // .bill-receipt node at print time, so print isolation is unchanged.
  const draftBill = useMemo<BillDetail | null>(() => {
    if (!contract) return null;
    const lineItems = [
      ...systemLines.map((l, i) => ({
        line_id: -1 - i,
        description: l.description,
        charge_type: l.key,
        amount: l.amount,
        quantity: 1,
      })),
      ...cartLines.map((l, i) => ({
        line_id: 1000 + i,
        description: l.description,
        charge_type: l.charge_type,
        amount: l.as_gift ? 0 : l.amount,
        quantity: l.quantity,
      })),
    ];
    const billPayments = payments
      .filter(p => p.amount > 0)
      .map((p, i) => {
        const bank = p.bank_account_id != null && p.bank_account_id === paymentAccount?.account_id
          ? paymentAccount
          : null;
        return {
          id: i,
          code_display: '',
          method: p.method,
          amount: p.amount,
          bank_name: bank?.bank_name ?? null,
          account_number: bank?.account_number_display ?? bank?.account_number ?? null,
          reference: null,
        };
      });
    const paid = billPayments.reduce((s, p) => s + p.amount, 0);
    return {
      bill_id: -1,
      bill_code: '',
      bill_code_display: '—',
      bill_type: 'INVOICE',
      bill_purpose: 'CONTRACT_OPEN',
      ref_bill_id: null,
      ref_bill_code: null,
      branch_id: contract.branch_id,
      branch_name: contract.branch_name,
      customer_id: contract.customer_id,
      customer_name: contract.customer_name,
      customer_tel: null,
      contract_id: contract.id,
      contract_code: contract.code_display ?? contract.code,
      total_amount: totalAmount,
      paid_amount: paid,
      change_amount: 0,
      status: 'OPEN',
      is_voided: false,
      bill_date: new Date().toISOString(),
      created_at: new Date().toISOString(),
      created_by_name: null,
      line_items: lineItems,
      payments: billPayments,
      cancel_info: null,
    };
  }, [contract, systemLines, cartLines, payments, paymentAccount, totalAmount]);

  const [printReady, setPrintReady] = useState(false);
  const handlePrintInvoice = useCallback(() => {
    if (!draftBill) return;
    setPrintReady(true);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      printWithMarker('bill');
      setPrintReady(false);
    }));
  }, [draftBill]);

  // ── Confirm & Activate (the ONLY user action that mutates state) ─────
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  // Set when the sequence got past step 1 (bill opened server-side) but a later
  // step threw. The contract is now at PENDING_PAYMENT_AND_SIGN with an orphaned
  // open bill — we must NOT let the user re-run fn_bill_contract_open (it would
  // fail on the existing bill). Instead we show a recovery view pointing at the
  // bill. billId is already stored in workspace data at step 1.
  const [billOpenFailed, setBillOpenFailed] = useState(false);
  // The bill is PAID but confirm hasn't gone through — the contract has not
  // moved on. Only confirm is retried; the screen stays here until it succeeds
  // (BUG 2026-10-04_payment_confirm_not_retried_after_add §3.4–3.5).
  const [paidUnconfirmedBillId, setPaidUnconfirmedBillId] = useState<number | null>(null);
  // Set once this screen starts taking the payment itself, so the come-back
  // self-repair below never races the screen's own confirm.
  const [submittedHere, setSubmittedHere] = useState(false);
  const { settle } = useBillSettle();
  // Came back to a contract whose opening bill is paid but never confirmed —
  // confirm it now (§3.6).
  const selfRepair = usePaidOpenBillConfirm({
    contractId: data.contractId,
    contractState: contract?.state,
    enabled: !submittedHere,
    onConfirmed: () => { updateData({ billConfirmed: true }); invalidateContract(); },
  });

  const apiErrorText = (err: unknown) => {
    if (err instanceof ApiError) return translateApiError(err, t) || err.message;
    return err instanceof Error ? err.message : String(err);
  };

  /** Confirm a bill that is already paid; stay on the retry view if it fails. */
  const finishConfirm = async (billId: number) => {
    if (!data.contractId) return;
    setLoading(true);
    setError('');
    try {
      await settle({ billId, tenders: [], confirm: { p_contract_id: data.contractId } });
      setPaidUnconfirmedBillId(null);
      updateData({ billConfirmed: true });
      invalidateContract();
    } catch (err) {
      setError(apiErrorText(err));
      setPaidUnconfirmedBillId(billId);
    } finally {
      setLoading(false);
    }
  };

  /** After the bill exists but the sequence stopped: a PAID bill only needs
   *  confirming; an unpaid one goes to the recovery view. */
  const recoverOpenedBill = async (billId: number) => {
    if (await readBillStatus(billId) === 'PAID') {
      await finishConfirm(billId);
      return;
    }
    setBillOpenFailed(true);
    invalidateContract();
  };
  // Task #4: 2-step confirm before opening a no-charge contract (down 0 + no
  // insurance). Guards against a staff member opening a contract that collects
  // no money without meaning to. Only shown when isNoCharge.
  const [confirmNoCharge, setConfirmNoCharge] = useState(false);

  // A no-charge open needs readiness only — there is nothing to balance. The
  // normal path additionally requires a balanced, non-zero payment.
  const canConfirm = readinessReady
    && !!data.contractId
    && !loading
    && (isNoCharge || (isBalanced && totalAmount > 0));

  // Confirm button: for a no-charge contract, first open the 2-step dialog;
  // otherwise run the open sequence directly.
  const onConfirmClick = () => {
    if (!canConfirm) return;
    if (isNoCharge) { setConfirmNoCharge(true); return; }
    // Opening while part (or all) of the saving balance goes unspent is the
    // mistake this whole feature exists to catch — confirm it explicitly.
    if (savingLeftUnused > 0.01) { setSavingConfirmOpen(true); return; }
    void runOpenSequence();
  };

  const runOpenSequence = async () => {
    setConfirmNoCharge(false);
    setSavingConfirmOpen(false);
    if (!canConfirm || !data.contractId) return;
    setSubmittedHere(true);
    setLoading(true);
    setError('');
    setOpenBlockers(null);
    // Tracks the bill opened at step 1 so the catch can tell "failed before any
    // server state changed" from "bill opened, later step failed" (updateData is
    // async, so data.billId isn't reliable inside this closure).
    let openedBillId: number | null = null;
    try {
      // 1. Open the bill — DRAFT/SAVING → PENDING_PAYMENT.
      const bill = await apiClient.rpc<BillOpenResult>('fn_bill_contract_open', {
        p_contract_id: data.contractId,
      });
      openedBillId = bill.bill_id;
      updateData({ billId: bill.bill_id, billCode: bill.bill_code, billData: bill });

      // Idempotent (mig 576): the contract was ALREADY open — a prior attempt
      // opened the bill (+ lines) and possibly got interrupted mid-payment. Do
      // NOT re-run the add-lines / payment sequence against the existing bill;
      // send the user onward by the returned contract_state instead. This is the
      // recovery for the old "stuck at PENDING_PAYMENT_AND_SIGN" dead-end.
      //
      // A bill that is already PAID only needs confirming — the payment went in
      // but confirm never did (BUG 2026-10-04 §3.5). Confirm it here.
      if (bill.already_open) {
        await recoverOpenedBill(bill.bill_id);
        return;
      }

      // 2. Add each cart line. GIFT entries are a two-step: add as
      //    ACCESSORY_SALE then convert. (The backend has no batch add.)
      for (const line of cartLines) {
        const added = await apiClient.rpc<{ line_item_id: number }>(
          'fn_bill_line_item_add',
          {
            p_bill_id: bill.bill_id,
            p_line_type: line.line_type,
            p_charge_type: line.charge_type,
            p_description: line.description,
            p_amount: line.amount,
            p_quantity: line.quantity,
            p_variant_id: line.variant_id,
          },
        );
        if (line.as_gift) {
          await apiClient.rpc('fn_bill_line_convert_to_gift', { p_line_id: added.line_item_id });
        }
      }

      // 3. Bind the STAFF signatures (LESSOR + WITNESS) on the auto-created
      //    CONTRACT_OPEN snapshot. Opening the bill creates a COLLECTING
      //    FULL_CONTRACT snapshot whose parties (LESSEE + co-lessees + lessor +
      //    2 witnesses) all start unsigned. We bind only the pre-registered
      //    staff signatures here; the customer parties (LESSEE/CO_LESSEE) stay
      //    COLLECTING and sign later on the capture bridge (iPad QR). So the
      //    contract does NOT activate at confirm — it sits at PENDING_SIGN until
      //    the customer signs. (UI_FEEDBACK signing-bridge GUIDE §6.1.)
      const signRes = await signContractOpenParties(data.contractId);
      if (signRes.unsigned.length > 0) {
        const who = signRes.unsigned
          .map(u => u.name || t(`signing.role_${u.role}`, { defaultValue: u.role }))
          .join(', ');
        throw new Error(
          t('wizard.signMissingStaffSignatures', {
            defaultValue: 'Cannot proceed — branch signatory not set for: {{who}}',
            who,
          }),
        );
      }

      // 4 + 5 — payment. A no-charge open (BE mig 971) has a 0-baht bill that is
      // already PAID and the contract is already at PENDING_SIGN, so there is
      // nothing to add or confirm. Route by the state the open RPC returned
      // instead of assuming payment-then-sign (doc task #2). For a real bill we
      // record the payments and confirm as before.
      //
      // The open RPC's total is from before the cart lines were added, so with
      // any add-on it is short by their price. Read the bill's total again.
      let billTotal = bill.total_amount;
      if (cartLines.length > 0) {
        const rows = await apiClient.get<Array<{ total_amount: number }>>(
          `/v_bills?id=eq.${bill.bill_id}&select=total_amount`,
        );
        billTotal = rows[0]?.total_amount ?? null;
        // The paid screen reads this too ("nothing charged" vs a receipt).
        if (billTotal != null) updateData({ billData: { ...bill, total_amount: billTotal } });
      }
      const noChargeBill = billTotal != null
        ? billTotal <= 0
        : isNoCharge;

      if (!noChargeBill) {
        // The bill's own total is the figure to collect — the screen's sum is
        // only a preview. With a single payment line, pay what the bill says;
        // with several, a mismatch means the split is wrong, so stop before
        // recording anything rather than leave the bill part-paid.
        let toRecord = payments;
        if (billTotal != null && Math.abs(billTotal - totalPayment) >= 0.01) {
          if (payments.length === 1) {
            toRecord = [{ ...payments[0], amount: billTotal }];
          } else {
            throw new Error(t('wizard.billTotalMismatch', {
              total: fmtCurrency(billTotal),
              entered: fmtCurrency(totalPayment),
            }));
          }
        }

        // 4 + 5. Record payments, then confirm. Contract moves to PENDING_SIGN
        //    (paid, awaiting the customer signature on the bridge) — it
        //    activates only after the snapshot seals once the customer has signed.
        await settle({
          billId: bill.bill_id,
          tenders: toRecord.map(p => ({ method: p.method, amount: p.amount, bank_account_id: p.bank_account_id })),
          confirm: { p_contract_id: data.contractId },
        });
      }

      updateData({ billConfirmed: true });
      invalidateContract();
    } catch (err) {
      // A refusal from the open call carries the full blocker list inside it.
      // Show that checklist instead of the envelope's generic sentence, which
      // names nothing the user can act on.
      const blockers = readinessErrorsFromApiError(err);
      if (blockers && blockers.length > 0) {
        setOpenBlockers(blockers);
        queryClient.invalidateQueries({ queryKey: ['contract-readiness', data.contractId] });
      } else {
        setError(apiErrorText(err));
      }
      // If the bill was already opened before the failure (payment or staff-sign
      // step threw), the contract is stuck at PENDING_PAYMENT_AND_SIGN. A bill
      // that got paid only needs confirming — retried here, never skipped. An
      // unpaid one goes to the recovery view (re-clicking Confirm would re-open
      // the bill); it is paid on the Pending Payment page.
      if (openedBillId != null) await recoverOpenedBill(openedBillId);
    } finally {
      setLoading(false);
    }
  };

  // ── Post-confirm: confirmation summary + direct print via portal ──
  // No on-screen receipt preview. Print goes through the same
  // createPortal(.print-only-receipt, body) pattern as BillsPage /
  // ContractDetailPanel so the 80mm @page resolves cleanly.
  if (data.billConfirmed && data.billId) {
    // A shop never binds by hand: the device its contract was approved with is
    // bound when the customer signs, so the button would send it on a detour.
    const needsBindDevice = !isDealPartner && contract != null && contract.device_id == null;
    const noChargeBill = data.billData?.total_amount != null
      ? data.billData.total_amount <= 0
      : isNoCharge;
    return (
      <PostConfirmView
        billId={data.billId}
        contractId={data.contractId ?? null}
        needsBindDevice={needsBindDevice}
        noCharge={noChargeBill}
        onNavigate={navigate}
        t={t}
      />
    );
  }

  // Bill opened but a later step (payment / staff-sign) failed — or the user
  // came back to a contract whose bill is issued but not fully paid. Either way
  // the bill exists, so the form (which would try to issue a second one and be
  // refused) gives way to the recovery view that says where to pay the rest.
  const billAwaitingPayment = !loading && !!data.billId
    && (contract?.state === 'PENDING_PAYMENT' || contract?.state === 'PENDING_PAYMENT_AND_SIGN');

  // The bill is paid but confirm hasn't gone through — this screen's own
  // attempt, or a contract left that way earlier. Retry confirm only; nothing
  // moves on until it succeeds.
  if (paidUnconfirmedBillId != null || selfRepair.stuckBillId != null || (billAwaitingPayment && selfRepair.checking)) {
    const own = paidUnconfirmedBillId != null;
    const repairError = selfRepair.error ? apiErrorText(selfRepair.error) : '';
    return (
      <PaidUnconfirmedView
        billCode={data.billCode || null}
        busy={own ? loading : (selfRepair.checking || selfRepair.confirming)}
        error={own ? error : repairError}
        onRetry={own ? () => void finishConfirm(paidUnconfirmedBillId) : selfRepair.retry}
        t={t}
      />
    );
  }

  if ((billOpenFailed || billAwaitingPayment) && data.billId) {
    return (
      <PostFailView
        billCode={data.billCode || null}
        contractId={data.contractId ?? null}
        contractState={data.billData?.contract_state ?? (contract?.state as BillOpenResult['contract_state'])}
        error={error}
        onNavigate={navigate}
        t={t}
      />
    );
  }

  return (
    <div className="flex flex-col h-full">
      <div className="flex-1 overflow-y-auto better-scroll p-4 flex flex-col gap-5">

        {/* ── Section 1: Bill / Cart ───────────────────────────── */}
        <div>
          <label className="form-label">{t('workspace.billPreview')}</label>
          <BillCart
            branchId={contract?.branch_id ?? null}
            systemLines={systemLines}
            lines={cartLines}
            onChange={setCartLines}
            rowAction={
              <Button
                size="sm"
                variant="outline"
                startIcon={<Printer size={14} />}
                onClick={handlePrintInvoice}
              >
                {t('workspace.previewInvoice', { defaultValue: 'Print invoice' })}
              </Button>
            }
          />
        </div>

        {/* ── Section 2: Payment Methods ───────────────────────── */}
        {/* Zero-open: nothing to collect, so there is no payment UI at all —
            just a clear note. The Confirm button (via a 2-step dialog) opens
            the 0-baht bill and routes straight to signing. */}
        {isNoCharge ? (
          <div className="alert alert-info">
            <CheckCircle size={16} />
            <div>
              <div className="alert-title">{t('wizard.noChargeTitle')}</div>
              <div className="alert-description">{t('wizard.noChargeBody')}</div>
            </div>
          </div>
        ) : (
        <div>
          <label className="form-label">{t('wizard.paymentMethods')}</label>
          <div className="flex flex-col gap-3">
            {payments.map((payment, idx) => (
              <div
                key={idx}
                className={`border rounded-lg p-3 flex flex-col gap-3 ${
                  payment.method === 'SAVING_WALLET'
                    ? 'border-info-border bg-info-soft'
                    : 'border-line'
                }`}
              >
                <div className="flex gap-3 items-end">
                  <div className="flex flex-col" style={{ width: '10rem' }}>
                    <label className="form-label text-xs">{t('wizard.method')}</label>
                    <Select
                      options={paymentMethodOptions}
                      value={payment.method}
                      onChange={(val) => updatePayment(idx, { method: val as PaymentMethod, bank_account_id: null })}
                      size="sm"
                    />
                  </div>
                  <div className="flex flex-col flex-1 min-w-0">
                    <label className="form-label text-xs">{t('contract.amount')}</label>
                    <MaskedInput
                      mask="number"
                      decimalScale={2}
                      value={String(payment.amount || '')}
                      onChange={(raw) => updatePayment(idx, { amount: parseFloat(raw) || 0 })}
                      size="sm"
                      className="w-full"
                      endIcon={<ChevronsRight size={14} />}
                      onEndIconClick={() => {
                        const otherTotal = payments.reduce((sum, p, i) => i === idx ? sum : sum + (p.amount || 0), 0);
                        const remaining = Math.max(0, totalAmount - otherTotal);
                        const fill = payment.method === 'SAVING_WALLET'
                          ? Math.min(savingBalance, remaining)
                          : remaining;
                        updatePayment(idx, { amount: fill });
                      }}
                    />
                  </div>
                  {payments.length > 1 && (
                    <Button
                      size="sm"
                      className="shrink-0"
                      startIcon={<Trash2 size={14} />}
                      onClick={() => setRemovePaymentIdx(idx)}
                    />
                  )}
                </div>
                {payment.method === 'SAVING_WALLET' && (
                  <SavingRowNote used={payment.amount || 0} available={savingUsable} />
                )}
                {payment.method === 'TRANSFER' && (
                  <div className="flex flex-col">
                    <label className="form-label text-xs">{t('wizard.bankAccount')}</label>
                    <BranchPaymentAccountField
                      active={payment.method === 'TRANSFER'}
                      onResolve={(id) => updatePayment(idx, { bank_account_id: id })}
                    />
                  </div>
                )}
              </div>
            ))}
            <Button
              size="sm"
              onClick={() => {
                const remaining = totalAmount - totalPayment;
                userEditedPayments.current = true;
                setPayments(prev => [...prev, { method: isDealPartner ? 'PARTNER_COLLECT' : 'CASH', amount: remaining > 0 ? remaining : 0, bank_account_id: null }]);
              }}
              startIcon={<Plus size={14} />}
            >
              {t('wizard.addPayment')}
            </Button>
          </div>

          <div className={`flex justify-between items-center p-3 rounded-lg border mt-3 ${
            isBalanced ? 'border-success-border bg-success-soft' : 'border-warning-border bg-warning-soft'
          }`}>
            <span className="text-sm">{t('wizard.totalPayment')}</span>
            <span className={`font-semibold tabular-nums ${isBalanced ? 'text-success' : 'text-warning-fg'}`}>
              {fmtCurrency(totalPayment)}
            </span>
          </div>

          {/* Saving wallet left on the table — the "removed it / didn't use it
              all" alert the owner asked for. Never blocks Confirm. */}
          <SavingUnusedWarning unused={savingLeftUnused} />
        </div>
        )}

        {/* Confidence score moved to the Documents step (it's a readiness
            prerequisite, surfaced there with the other missing-field items). */}

        {/* ── Confirm error ────────────────────────────────────── */}
        {error && (
          <div className="alert alert-danger">
            <XCircle size={16} />
            <div><div className="alert-description">{error}</div></div>
          </div>
        )}
      </div>

      {/* ── Footer ───────────────────────────────────────────── */}
      <div className="shrink-0 border-t border-line bg-bg flex flex-col">
        {/* One checklist for both sources: the pre-flight readiness check and
            the blockers the open call itself came back with. The latter wins —
            it is the newer answer, and it is what stopped the button. */}
        {(openBlockers?.length || readinessErrors.length > 0 || readinessWarnings.length > 0) ? (
          <>
            <div className="px-4 py-2">
              <ReadinessChecklist
                errors={openBlockers ?? readinessErrors}
                warnings={readinessWarnings}
                contractId={data.contractId}
                onOpenModal={setOpenModal}
                onRecheck={() => {
                  setOpenBlockers(null);
                  queryClient.invalidateQueries({ queryKey: ['contract-readiness', data.contractId] });
                }}
                showHeadline={!!openBlockers?.length}
              />
            </div>
            <div className="border-t border-line" />
          </>
        ) : null}
        {/* Not a blocker: a nudge beside the button (UI 179 §2 B). */}
        {contract?.customer_id != null && (
          <div className="px-4 pt-3 flex justify-end">
            <OccupationMissingLine
              people={[
                { customerId: contract.customer_id, name: contract.customer_name ?? null },
                ...coLesseeList.map(g => ({ customerId: g.customer_id, name: g.customer_name })),
              ]}
            />
          </div>
        )}
        <div className="px-4 py-3 flex justify-end gap-2">
          <Button
            color="primary"
            onClick={onConfirmClick}
            disabled={!canConfirm}
            startIcon={loading ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle size={16} />}
          >
            {loading
              ? t('common.loading')
              : isNoCharge
                ? t('wizard.confirmOpenNoCharge')
                : t('wizard.confirmPayment')}
          </Button>
        </div>
      </div>

      {/* Removing a payment row — always mounted, `open` controls it. */}
      <ConfirmDialog
        open={removePaymentIdx !== null}
        onClose={() => setRemovePaymentIdx(null)}
        onConfirm={() => {
          userEditedPayments.current = true;
          setPayments(prev => prev.filter((_, i) => i !== removePaymentIdx));
          setRemovePaymentIdx(null);
        }}
        title={t('wizard.removePaymentTitle')}
        message={t('wizard.removePaymentBody', {
          method: removePaymentIdx !== null && payments[removePaymentIdx]
            ? t(`paymentMethod.${payments[removePaymentIdx].method}`)
            : '',
          amount: fmtCurrency(
            removePaymentIdx !== null ? payments[removePaymentIdx]?.amount ?? 0 : 0,
          ),
        })}
        confirmLabel={t('common.remove')}
      />

      {/* Saving left unspent — confirm gate at Confirm. Always mounted. */}
      <SavingUnusedConfirmDialog
        open={savingConfirmOpen}
        onClose={() => setSavingConfirmOpen(false)}
        onConfirm={() => void runOpenSequence()}
        used={savingUsed}
        available={savingUsable}
      />

      {/* Task #4 — 2-step confirm before opening a no-charge contract. Always
          mounted; visibility via `open`. */}
      <Modal open={confirmNoCharge} onClose={() => setConfirmNoCharge(false)} maxWidth="26rem" width="100%">
        <div className="modal-header">
          <h2 className="modal-title">{t('wizard.noChargeConfirmTitle')}</h2>
        </div>
        <div className="modal-content">
          <div className="alert alert-warning">
            <AlertTriangle size={16} />
            <div><div className="alert-description">{t('wizard.noChargeConfirmBody')}</div></div>
          </div>
        </div>
        <div className="modal-footer">
          <Button variant="ghost" onClick={() => setConfirmNoCharge(false)}>{t('common.cancel')}</Button>
          <Button
            color="primary"
            onClick={() => void runOpenSequence()}
            startIcon={<CheckCircle size={16} />}
          >
            {t('wizard.noChargeConfirmCta')}
          </Button>
        </div>
      </Modal>

      {/* Unofficial invoice print — same off-screen body portal + isolation
          as BillsPage. Exactly one .bill-receipt node, only at print time. */}
      {printReady && draftBill && createPortal(
        <div className="print-only-receipt" aria-hidden>
          <BillReceipt bill={draftBill} hidePrintButton unofficial />
        </div>,
        document.body,
      )}
    </div>
  );
}

interface PostConfirmViewProps {
  billId: number;
  contractId: number | null;
  needsBindDevice: boolean;
  /** No-charge open (0-baht bill): nothing was collected — adapt the copy. */
  noCharge: boolean;
  onNavigate: (to: string) => void;
  t: ReturnType<typeof useTranslation>['t'];
}

function PostConfirmView({ billId, contractId, needsBindDevice, noCharge, onNavigate, t }: PostConfirmViewProps) {
  const queryClient = useQueryClient();
  const [printReady, setPrintReady] = useState(false);

  const handlePrint = useCallback(async () => {
    try {
      const billRows = await queryClient.fetchQuery({
        queryKey: ['bill-detail', billId],
        queryFn: () => apiClient.get<unknown[]>(`/v_bill_detail?bill_id=eq.${billId}`).then(rows => rows[0] ?? null),
      });
      const branchId = (billRows as { branch_id?: number } | null)?.branch_id;
      if (branchId != null) {
        await queryClient.fetchQuery({
          queryKey: ['branch-info', branchId],
          queryFn: () => apiClient.get(`/v_branches?id=eq.${branchId}&select=id,name,address`).then((rows: unknown) => (rows as unknown[])[0] ?? null),
        });
      }
    } catch {
      // Fall through — receipt will show its loading state and still print empty if data fails.
    }
    setPrintReady(true);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      printWithMarker('bill');
      setPrintReady(false);
    }));
  }, [billId, queryClient]);

  return (
    <div className="flex flex-col h-full">
      <div className="flex-1 overflow-y-auto better-scroll p-6 flex items-center justify-center">
        <div className="flex flex-col items-center gap-3 text-center max-w-sm">
          <CheckCircle size={56} className="text-success" />
          <div className="text-lg font-semibold">
            {noCharge
              ? t('wizard.bill_opened_no_charge_title', { defaultValue: 'Contract opened' })
              : t('wizard.bill_confirmed_title', { defaultValue: 'Payment confirmed' })}
          </div>
          <div className="text-sm text-subtle">
            {noCharge
              ? t('wizard.bill_opened_no_charge_body', { defaultValue: 'No amount was collected. Next, have the customer sign on the Signing tab.' })
              : t('wizard.bill_confirmed_body_signing', { defaultValue: 'The bill has been recorded. Next, have the customer sign on the Signing tab.' })}
          </div>
        </div>
      </div>
      <div className="shrink-0 border-t border-line bg-bg px-4 py-3 flex justify-end gap-2 print:hidden">
        <Button variant="outline" startIcon={<Printer size={16} />} onClick={handlePrint}>
          {t('wizard.receipt_printReceipt')}
        </Button>
        {needsBindDevice && contractId != null && (
          <Button
            variant="outline"
            startIcon={<Link2 size={16} />}
            onClick={() => onNavigate(`/admin/contracts/pending-pairing/${contractId}?tab=device`)}
          >
            {t('wizard.action_bindDevice')}
          </Button>
        )}
        {contractId != null && (
          <Button
            variant="outline"
            startIcon={<FileText size={16} />}
            onClick={() => onNavigate(`/admin/contracts/search/${contractId}`)}
          >
            {t('wizard.action_viewInContract')}
          </Button>
        )}
        {contractId != null && (
          <Button
            color="primary"
            startIcon={<PenLine size={16} />}
            onClick={() => onNavigate(`/admin/contracts/search/${contractId}?tab=signing`)}
          >
            {t('wizard.action_goToSigning', { defaultValue: 'Go to signing' })}
          </Button>
        )}
      </div>

      {printReady && createPortal(
        <div className="print-only-receipt" aria-hidden>
          <BillReceipt billId={billId} hidePrintButton />
        </div>,
        document.body,
      )}
    </div>
  );
}

// The bill is fully paid but confirming it failed, so the contract has not
// moved on. Only confirm is retried — the money is already on the bill.
function PaidUnconfirmedView({ billCode, busy, error, onRetry, t }: {
  billCode: string | null;
  busy: boolean;
  error: string;
  onRetry: () => void;
  t: ReturnType<typeof useTranslation>['t'];
}) {
  return (
    <div className="flex flex-col h-full">
      <div className="flex-1 overflow-y-auto better-scroll p-6 flex items-center justify-center">
        <div className="flex flex-col items-center gap-3 text-center max-w-sm">
          {busy
            ? <Loader2 size={56} className="text-subtle animate-spin" />
            : <AlertTriangle size={56} className="text-warning-fg" />}
          <div className="text-lg font-semibold">{t('wizard.paidUnconfirmed_title')}</div>
          <div className="text-sm text-subtle">{t('wizard.paidUnconfirmed_body', { billCode: billCode ?? '' })}</div>
          {error && !busy && (
            <div className="alert alert-danger w-full text-left">
              <XCircle size={16} />
              <div><div className="alert-description">{error}</div></div>
            </div>
          )}
        </div>
      </div>
      <div className="shrink-0 border-t border-line bg-bg px-4 py-3 flex justify-end gap-2 print:hidden">
        <Button color="primary" onClick={onRetry} disabled={busy} startIcon={busy ? <Loader2 size={16} className="animate-spin" /> : undefined}>
          {t('wizard.paidUnconfirmed_retry')}
        </Button>
      </div>
    </div>
  );
}

interface PostFailViewProps {
  billCode: string | null;
  contractId: number | null;
  /** Contract state from the idempotent open (mig 576) — routes the primary CTA. */
  contractState?: ContractOpenState;
  error: string;
  onNavigate: (to: string) => void;
  t: ReturnType<typeof useTranslation>['t'];
}

// Shown when the bill was opened but a later step (payment or staff signature)
// failed. The contract sits at PENDING_PAYMENT_AND_SIGN with an open, unpaid
// bill. There is no "retry" here — retrying Confirm would re-open a second bill.
// The bill is settled on the Pending Payment page instead.
function PostFailView({ billCode, contractId, contractState, error, onNavigate, t }: PostFailViewProps) {
  // Route the primary CTA by the contract's state (idempotent open, mig 576):
  //   PENDING_SIGN / ACTIVE → paid already, go to the contract (signing lives there)
  //   PENDING_PAYMENT(_AND_SIGN) / unknown → still needs payment → Pending Payment page
  const paidAwaitingSign = contractState === 'PENDING_SIGN' || contractState === 'ACTIVE';
  const title = paidAwaitingSign
    ? t('wizard.bill_open_awaiting_sign_title', { defaultValue: 'Paid — awaiting signature' })
    : t('wizard.bill_open_payment_failed_title', { defaultValue: 'Payment not completed' });
  const body = paidAwaitingSign
    ? t('wizard.bill_open_awaiting_sign_body', {
        defaultValue: 'Bill {{billCode}} is paid. Go to the contract to complete signing.',
        billCode: billCode ?? '',
      })
    : t('wizard.bill_open_payment_failed_body', {
        defaultValue: 'The bill {{billCode}} was created but payment was not completed. Go to the Pending Payment page to record the payment.',
        billCode: billCode ?? '',
      });

  return (
    <div className="flex flex-col h-full">
      <div className="flex-1 overflow-y-auto better-scroll p-6 flex items-center justify-center">
        <div className="flex flex-col items-center gap-3 text-center max-w-sm">
          <AlertTriangle size={56} className="text-warning-fg" />
          <div className="text-lg font-semibold">{title}</div>
          <div className="text-sm text-subtle">{body}</div>
          {error && (
            <div className="alert alert-danger w-full text-left">
              <XCircle size={16} />
              <div><div className="alert-description">{error}</div></div>
            </div>
          )}
        </div>
      </div>
      <div className="shrink-0 border-t border-line bg-bg px-4 py-3 flex justify-end gap-2 print:hidden">
        {contractId != null && paidAwaitingSign ? (
          <Button
            color="primary"
            startIcon={<FileText size={16} />}
            onClick={() => onNavigate(`/admin/contracts/search/${contractId}`)}
          >
            {t('wizard.action_goToContractSign', { defaultValue: 'Go to contract' })}
          </Button>
        ) : contractId != null && (
          <>
            <Button
              variant="outline"
              startIcon={<FileText size={16} />}
              onClick={() => onNavigate(`/admin/contracts/search/${contractId}`)}
            >
              {t('wizard.action_viewInContract')}
            </Button>
            <Button
              color="primary"
              startIcon={<CreditCard size={16} />}
              onClick={() => onNavigate(`/admin/contracts/pending-payment/${contractId}`)}
            >
              {t('wizard.action_goToPendingPayment', { defaultValue: 'Go to bill' })}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
