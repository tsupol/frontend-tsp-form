import { useState, useEffect, useRef, useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Modal, Button, Select, MaskedInput, NumberSpinner, PopOver, TextArea } from 'tsp-form';
import { Plus, Trash2, XCircle, AlertCircle, ChevronsRight, Loader2, CheckCircle, Gift, ShoppingBag, Pencil, Wrench } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { useBillSettle } from '../../hooks/useBillSettle';
import { fmtCurrency } from '../../lib/format';
import { useAuth } from '../../contexts/AuthContext';
import { BranchPaymentAccountField } from '../../components/BranchPaymentAccountField';
import { useAllowedPaymentMethods, useBranchIsPartner } from '../../hooks/useAllowedPaymentMethods';
import { ProductPickerModal, type SellableVariant } from '../../components/ProductPickerModal';
import { ActionDoneView, type ActionDoneDetailRow } from './ActionDoneView';
import { BillDayBlockedNotice } from '../../components/BillDayPreview';
import { useBillDatePreview, useBillDayConfirm } from '../../hooks/useBillDay';
import { billDayDoneRow, type BillDay } from '../../lib/billDay';
import { translateApiError } from '../../lib/apiErrors';

/* ─────────────────────────────────────────────────────────────────────────────
   Contract Add-on (CONTRACT_ADDON) — ขาย/แถมของภายหลัง on an ACTIVE contract.

   Doc 24 (UI_SUMMARY/24_CONTRACT_ADDON_FLOW.md). Two things a user can do:
     • ACCESSORY_SALE — customer buys an accessory after the contract is running
     • GIFT_LATE      — we give one away (compensation / service gesture)

   Server sequence on Confirm — all verified live against bill 4101/4102:

     fn_bill_create(CONTRACT_ADDON, p_line_items: [...all lines])
       → loop fn_bill_payment_add
       → fn_bill_payment_confirm

   Three things the flow depends on, each learned the hard way:

   1. p_line_items MUST be non-empty. fn_bill_create rejects [] with
      SALE.VALIDATION.LINE_ITEMS_REQUIRED, so there is no "open an empty bill then
      fill it" path — despite doc 24 §4.1 showing exactly that.

   2. GIFT_LATE goes straight into p_line_items. fn_bill_create auto-inserts the
      paired negative GIFT_LATE_DISCOUNT itself (net 0). The
      SALE.VALIDATION.USE_CONVERT_TO_GIFT guard that forces the add-then-convert
      dance lives in fn_bill_line_item_add — a DIFFERENT RPC this flow doesn't use.
      Calling fn_bill_line_convert_to_gift here would be wrong and unnecessary.

   3. p_amount is PER UNIT; the server multiplies it by quantity. Our cart tracks
      `amount` as the line total, so it must be divided before sending. Sending the
      total billed qty² — a 2× item at 500 total came back as a 1,000 bill.

   Gifts bill at catalog retail (the auto-paired discount cancels it), so a gift
   contributes 0 to what the customer owes but still moves stock and records its
   gross value for reporting.
   ──────────────────────────────────────────────────────────────────────────── */

interface ContractForAddon {
  id: number;
  code: string;
  code_display: string | null;
  state: string;
  branch_id: number;
  company_id?: number | null;
  holding_id: number;
  customer_id?: number | null;
}

interface AddableChargeRow {
  charge_type: string;
  line_type: string;
  name_th: string;
  name_en: string;
  is_user_addable: boolean;
}

/* Charge types the view returns for CONTRACT_ADDON that this modal deliberately
   does NOT offer:

     • the wallet ops (SAVING_*, INSURANCE_*, CREDIT_CASHOUT) each have a dedicated
       Wallets-tab screen with balance validation this cart doesn't do — see
       ACTION_PLACEMENT in ContractActions.tsx, which routes staff there on purpose.
     • ACCESSORY_RETURN is a DISCOUNT line (negative); the payment/balance maths
       here assumes every line is positive.

   Everything else flows through from the view, so a future whitelist addition
   (as SERVICE_CHARGE was on 2026-08-14) appears with no code change. */
const EXCLUDED_CHARGE_TYPES = new Set([
  'SAVING_DEPOSIT', 'SAVING_CASHOUT', 'INSURANCE_TOPUP', 'INSURANCE_CASHOUT',
  'CREDIT_CASHOUT', 'ACCESSORY_RETURN',
]);

/** Charge types picked from the catalog (need a variant + stock). Anything else
    the view offers is a free-form description + amount line. */
const SELLABLE_CHARGE_TYPES = new Set(['ACCESSORY_SALE', 'GIFT_LATE']);

/** Decorative only — an unmapped charge type falls back to a generic +. */
const CHARGE_ICONS: Record<string, ReactNode> = {
  ACCESSORY_SALE: <ShoppingBag size={14} />,
  GIFT_LATE: <Gift size={14} />,
  SERVICE_CHARGE: <Wrench size={14} />,
};

/** CONTRACT_ADDON allows CASH + TRANSFER only (v_purpose_allowed_methods, verified live). */
type PaymentMethod = 'CASH' | 'TRANSFER';

interface BillCreateResult {
  bill_id: number;
  /** mig 1407: the day the bill landed on, and why (fund day close §D2). */
  bill_date?: string;
  bill_day?: BillDay | null;
  code_display?: string;
  bill_code?: string;
}

let lineIdCounter = 0;
const nextLineId = () => `addon-${++lineIdCounter}`;

interface CartLine {
  id: string;
  /** From v_bill_line_addable_by_purpose — never hardcoded at submit time. */
  charge_type: string;
  line_type: string;
  description: string;
  /** Unit price × qty for a sale. Gift lines carry 0 — the customer pays nothing. */
  amount: number;
  quantity: number;
  /** Null for a free-form charge (e.g. SERVICE_CHARGE) — no catalog item behind it. */
  variant_id: number | null;
  /** Add as ACCESSORY_SALE then convert to GIFT_LATE. */
  as_gift: boolean;
  /** Catalog total at pick time, so we can show a negotiated override struck through. */
  catalog_amount: number;
  /** Unit retail price — re-derives the catalog total when qty changes in the cart. */
  unit_price: number;
  /** Branch stock at pick time; caps the cart's qty editor the same way the picker
      does. Infinity for free-form lines, which no stock constrains. */
  stock: number;
}

interface PaymentRow {
  method: PaymentMethod;
  amount: number;
  bank_account_id: number | null;
}

export function ContractAddonModal({ open, contract, onClose, onSuccess }: {
  open: boolean;
  contract: ContractForAddon | null;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();

  // Data-driven payment methods, narrowed by the kind of branch the bill
  // belongs to (doc 144 §2, mig 1266/1268). On a deal-partner branch an add-on
  // is money the customer transfers to the fund, so CASH drops out and only
  // TRANSFER remains; an internal branch is unchanged. Read, never hardcoded —
  // the same view drives the wizard cart and the fee modal.
  const { isPartnerBranch, isFundBranch } = useBranchIsPartner(open ? (contract?.branch_id ?? null) : null);
  const { methods: methodRows, codes: allowedMethodCodes } = useAllowedPaymentMethods(
    'CONTRACT_ADDON',
    isPartnerBranch,
    { enabled: open, isFundBranch },
  );

  const methodOptions = useMemo(
    () => methodRows.map(m => ({ value: m.method, label: t(`wizard.method_${m.method}`, { defaultValue: m.method }) })),
    [methodRows, t],
  );

  // The row a fresh cart starts on. CASH is not offered at a partner branch, so
  // seeding it there would hand the user a row the server refuses.
  const defaultMethod = (allowedMethodCodes.includes('CASH') ? 'CASH' : allowedMethodCodes[0] ?? 'CASH') as PaymentMethod;


  const [view, setView] = useState<'form' | 'done'>('form');
  const [lines, setLines] = useState<CartLine[]>([]);
  const [payments, setPayments] = useState<PaymentRow[]>([{ method: 'CASH', amount: 0, bank_account_id: null }]);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const createdBill = useRef<BillCreateResult | null>(null);
  const { settle, reset: resetSettle } = useBillSettle();
  const [result, setResult] = useState<{ billId: number; code: string; billDay: BillDay | null } | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);

  // Add-line composer. `pickCharge` holds the catalog-backed charge type being
  // picked (drives ProductPickerModal); `freeForm` holds the description+amount
  // composer for charge types with no catalog item.
  const [addOpen, setAddOpen] = useState(false);
  const [pickCharge, setPickCharge] = useState<AddableChargeRow | null>(null);
  const [freeForm, setFreeForm] = useState<AddableChargeRow | null>(null);
  const [freeFormDesc, setFreeFormDesc] = useState('');
  const [freeFormAmount, setFreeFormAmount] = useState('');
  const [priceEdit, setPriceEdit] = useState<CartLine | null>(null);
  const [priceDraft, setPriceDraft] = useState('');
  const [qtyDraft, setQtyDraft] = useState(1);

  const resetForm = () => {
    createdBill.current = null;
    resetSettle();
    setView('form');
    setLines([]);
    setPayments([{ method: defaultMethod, amount: 0, bank_account_id: null }]);
    setError('');
    setSubmitting(false);
    setResult(null);
    setConfirmClose(false);
    setAddOpen(false);
    setPickCharge(null);
    setFreeForm(null);
    setFreeFormDesc('');
    setFreeFormAmount('');
    setPriceEdit(null);
    setPriceDraft('');
    setQtyDraft(1);
  };

  useEffect(() => {
    if (open) resetForm();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // The allowed set arrives after the form has already been reset (the query
  // resolves a tick later), and it also changes if the modal is reopened on a
  // different contract. Re-point any row still holding a method this branch
  // cannot use, so the picker never shows a value that is not in its own list.
  useEffect(() => {
    if (allowedMethodCodes.length === 0) return;
    setPayments(prev => (prev.every(p => allowedMethodCodes.includes(p.method))
      ? prev
      : prev.map(p => (allowedMethodCodes.includes(p.method) ? p : { ...p, method: defaultMethod, bank_account_id: null }))));
  }, [allowedMethodCodes, defaultMethod]);


  // Addable charge types come from the DB whitelist per bill purpose — same view
  // the Review & Pay cart and the fee modal read. Never hardcode the list: BE
  // extends it (mig 1093 added SERVICE_CHARGE here) and a hardcoded menu silently
  // misses every addition.
  const { data: chargeRows = [] } = useQuery({
    queryKey: ['bill-addable', 'CONTRACT_ADDON'],
    queryFn: () => apiClient.get<AddableChargeRow[]>(
      '/v_bill_line_addable_by_purpose?bill_purpose=eq.CONTRACT_ADDON&is_user_addable=eq.true&order=sort_order',
    ),
    enabled: open,
    staleTime: 5 * 60 * 1000,
  });

  const chargeTypes = useMemo(
    () => chargeRows.filter(r => !EXCLUDED_CHARGE_TYPES.has(r.charge_type)),
    [chargeRows],
  );

  const chargeLabel = (row: AddableChargeRow) =>
    (i18n.language === 'th' ? row.name_th : row.name_en) || row.charge_type;

  // ── Totals ──────────────────────────────────────────────────────────────
  // Gifts are free to the customer: they contribute 0 to what must be collected.
  const total = lines.reduce((s, l) => s + (l.as_gift ? 0 : l.amount), 0);
  const giftValue = lines.reduce((s, l) => s + (l.as_gift ? l.catalog_amount : 0), 0);
  const totalPaid = payments.reduce((s, p) => s + (p.amount || 0), 0);
  // An all-gift bill is legitimately 0 — nothing to collect, so it counts as balanced.
  const isBalanced = total === 0 ? totalPaid === 0 : Math.abs(totalPaid - total) < 0.01;

  const isDirty = lines.length > 0 || payments.some(p => p.amount > 0);

  // ── Add / remove lines ──────────────────────────────────────────────────
  const handlePick = (variant: SellableVariant, qty: number) => {
    if (!pickCharge) return;
    const asGift = pickCharge.charge_type === 'GIFT_LATE';
    const catalogTotal = variant.retail_price * qty;
    // Dedupe by variant + gift-ness, matching BillCart: re-picking the same item
    // updates qty instead of stacking a duplicate line. A sale and a gift of the
    // same variant stay distinct.
    const existing = lines.find(l => l.variant_id === variant.variant_id && l.as_gift === asGift);
    if (existing) {
      setLines(prev => prev.map(l => (
        l.id === existing.id
          ? {
            ...l,
            quantity: qty,
            amount: asGift ? 0 : catalogTotal,
            catalog_amount: catalogTotal,
            unit_price: variant.retail_price,
            stock: variant.qty,
          }
          : l
      )));
    } else {
      setLines(prev => [...prev, {
        id: nextLineId(),
        charge_type: pickCharge.charge_type,
        line_type: pickCharge.line_type,
        description: variant.full_name,
        amount: asGift ? 0 : catalogTotal,
        quantity: qty,
        variant_id: variant.variant_id,
        as_gift: asGift,
        catalog_amount: catalogTotal,
        unit_price: variant.retail_price,
        stock: variant.qty,
      }]);
    }
    setPickCharge(null);
  };

  // Free-form line: a charge type with no catalog item behind it (SERVICE_CHARGE
  // and anything similar BE adds later). Always qty 1 — there is nothing to count.
  const handlePickCharge = (row: AddableChargeRow) => {
    setAddOpen(false);
    if (SELLABLE_CHARGE_TYPES.has(row.charge_type)) {
      setPickCharge(row);
    } else {
      setFreeForm(row);
      setFreeFormDesc(chargeLabel(row));
      setFreeFormAmount('');
    }
  };

  const handleAddFreeForm = () => {
    if (!freeForm) return;
    const amount = parseFloat(freeFormAmount) || 0;
    if (!freeFormDesc.trim() || amount <= 0) return;
    setLines(prev => [...prev, {
      id: nextLineId(),
      charge_type: freeForm.charge_type,
      line_type: freeForm.line_type,
      description: freeFormDesc.trim(),
      amount,
      quantity: 1,
      variant_id: null,
      as_gift: false,
      catalog_amount: amount,
      unit_price: amount,
      stock: Infinity,
    }]);
    setFreeForm(null);
    setFreeFormDesc('');
    setFreeFormAmount('');
  };

  const removeLine = (id: string) => setLines(prev => prev.filter(l => l.id !== id));

  const openPriceEdit = (line: CartLine) => {
    setPriceEdit(line);
    setPriceDraft(String(line.amount));
    setQtyDraft(line.quantity);
  };

  // Changing qty re-prices the line at catalog rate UNLESS the staff already
  // negotiated a custom amount — an override is a deliberate number and must not
  // be silently rewritten. Without this, bumping qty to 3 left the amount at the
  // 1-unit price and the bill under-charged.
  const handleQtyDraftChange = (next: number) => {
    setQtyDraft(next);
    if (!priceEdit || priceEdit.as_gift) return;
    const wasOverridden = Math.abs(priceEdit.amount - priceEdit.catalog_amount) > 0.001;
    if (!wasOverridden) setPriceDraft(String(priceEdit.unit_price * next));
  };

  const saveLineEdit = () => {
    if (!priceEdit) return;
    // A free-form line has no stock and no qty editor — it stays at 1.
    const qty = priceEdit.variant_id == null
      ? 1
      : Math.max(1, Math.min(qtyDraft, priceEdit.stock));
    // A gift's price is server-owned (convert overwrites it with RETAIL_PRICE),
    // so only qty is editable there. For a sale we keep whatever the staff typed,
    // but re-scale the catalog reference to the new qty so the struck-through
    // "was" price stays truthful.
    const amount = priceEdit.as_gift ? 0 : (parseFloat(priceDraft) || 0);
    if (!priceEdit.as_gift && amount <= 0) return;
    setLines(prev => prev.map(l => (
      l.id === priceEdit.id
        ? { ...l, quantity: qty, amount, catalog_amount: l.unit_price * qty }
        : l
    )));
    setPriceEdit(null);
    setPriceDraft('');
  };

  // variant_id → qty in cart for the mode being picked, so the picker flags
  // existing items and switches its button to "Update".
  const cartQtys = useMemo(() => {
    const m: Record<number, number> = {};
    const pickingGift = pickCharge?.charge_type === 'GIFT_LATE';
    for (const l of lines) {
      if (l.variant_id != null && l.as_gift === pickingGift) {
        m[l.variant_id] = (m[l.variant_id] ?? 0) + l.quantity;
      }
    }
    return m;
  }, [lines, pickCharge]);

  // ── Payments ────────────────────────────────────────────────────────────
  const updatePayment = (idx: number, patch: Partial<PaymentRow>) =>
    setPayments(prev => prev.map((p, i) => (i === idx ? { ...p, ...patch } : p)));

  const addPaymentRow = () => {
    const remaining = Math.max(0, total - totalPaid);
    setPayments(prev => [...prev, { method: defaultMethod, amount: remaining, bank_account_id: null }]);
  };

  const removePaymentRow = (idx: number) => setPayments(prev => prev.filter((_, i) => i !== idx));

  // ── Validation ──────────────────────────────────────────────────────────
  // Only non-obvious blockers get surfaced. Empty cart / unbalanced are already
  // visible in the cart and the paid-vs-total box, so those just disable the button.
  const displayReasons: string[] = [];
  payments.forEach(p => {
    if (p.method === 'TRANSFER' && p.amount > 0 && !p.bank_account_id) {
      displayReasons.push(t('contractAddon.blockNoBank'));
    }
  });
  // Fund day close §D1: which day will the bill land on? Asked when the box
  // opens. Once a bill exists (an earlier press whose payment failed) its day is
  // fixed, so the question no longer applies.
  const billDayPreview = useBillDatePreview(contract?.branch_id ?? null, 'CONTRACT_ADDON', open && view === 'form');
  const billDayConfirm = useBillDayConfirm(billDayPreview);
  const billDayBlocked = billDayPreview.data?.state === 'BLOCKED' && !createdBill.current;

  const canSubmit = lines.length > 0 && isBalanced && displayReasons.length === 0 && !submitting && !!contract && !billDayBlocked;

  // ── Confirm — full server sequence ──────────────────────────────────────
  const handleConfirm = async () => {
    if (!canSubmit || !contract) return;
    setSubmitting(true);
    setError('');
    try {
      // 1. Create the bill WITH all lines. fn_bill_create rejects an empty
      //    p_line_items (SALE.VALIDATION.LINE_ITEMS_REQUIRED), and it auto-pairs
      //    the negative GIFT_LATE_DISCOUNT for any GIFT_LATE line itself — so
      //    gifts go in directly here and need no convert call. (The
      //    USE_CONVERT_TO_GIFT guard lives in fn_bill_line_item_add, a different
      //    RPC that this flow no longer uses.)
      //
      //    p_amount is PER UNIT — the server multiplies by quantity. Our cart
      //    tracks `amount` as the line total, so divide. Sending the total here
      //    billed qty² (a 2× hoco at 500 total came back as 1,000).
      // A bill made on an earlier press whose payment then failed is finished,
      // not made again.
      const created = createdBill.current ?? await apiClient.rpc<BillCreateResult>('fn_bill_create', {
        p_branch_id: contract.branch_id,
        p_customer_id: contract.customer_id ?? null,
        p_contract_id: contract.id,
        p_bill_purpose: 'CONTRACT_ADDON',
        p_line_items: lines.map(l => ({
          charge_type: l.charge_type,
          description: l.description,
          // A gift bills at catalog retail (the server pairs it off to net 0);
          // a sale bills at whatever the staff agreed.
          amount: l.as_gift ? l.unit_price : l.amount / l.quantity,
          quantity: l.quantity,
          variant_id: l.variant_id,
        })),
        p_created_by: user?.user_id ?? null,
      });
      createdBill.current = created;
      const billId = created.bill_id;

      // 2. Record payments. A pure-gift bill has nothing to collect.
      //    Pressing again after a failure adds only what the bill doesn't have yet.
      // 3. Confirm — stock deducts (STOCK_SELL, owner-FIFO) for both sale and
      //    gift lines. No contract_txn / installment impact (doc 24 §12).
      await settle({
        billId,
        tenders: payments.map(p => ({
          method: p.method,
          amount: p.amount,
          bank_account_id: p.bank_account_id,
          extra: { p_added_by: user?.user_id ?? null, p_contract_id: null },
        })),
        confirm: { p_contract_id: contract.id, p_confirmed_by: user?.user_id ?? null },
      });

      setResult({ billId, code: created.code_display ?? created.bill_code ?? String(billId), billDay: created.bill_day ?? null });
      setView('done');
      onSuccess();
    } catch (err) {
      if (err instanceof ApiError) {
        const translated = translateApiError(err, t);
        setError(translated || err.message);
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setSubmitting(false);
    }
  };

  // ── Close handling (write-modal checklist rule 3) ───────────────────────
  const forceClose = () => { setConfirmClose(false); onClose(); };
  const handleClose = () => {
    if (view === 'done') { forceClose(); return; }
    if (isDirty) { setConfirmClose(true); return; }
    forceClose();
  };

  const contractCode = contract?.code_display ?? contract?.code ?? '';

  const doneDetailRows: ActionDoneDetailRow[] = result ? [
    { label: t('contractAddon.total'), value: fmtCurrency(total), emphasis: true },
    ...(giftValue > 0 ? [{ label: t('contractAddon.giftValue'), value: fmtCurrency(giftValue) }] : []),
    ...[billDayDoneRow(result.billDay, t, i18n.language)].filter(r => r != null),
  ] : [];

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="40rem" width="100%" ariaLabel="Contract Add-on">
        <div className="flex flex-col overflow-hidden" style={{ maxHeight: '90dvh' }}>
          <div className="modal-header">
            <h2 className="modal-title">{t('contractAddon.title')}</h2>
            <button type="button" className="modal-close-btn" onClick={handleClose} aria-label="Close">×</button>
          </div>

          {view === 'done' && result ? (
            <ActionDoneView
              headline={t('contractAddon.done')}
              contractCode={contractCode}
              billId={result.billId}
              detailRows={doneDetailRows}
              onClose={forceClose}
            />
          ) : (
            <>
              <div className="modal-content flex flex-col gap-4">
                {/* Contract target */}
                <div className="px-3 py-2.5 rounded-md bg-surface border border-line">
                  <div className="font-medium text-sm">{contractCode}</div>
                  {contract?.state && (
                    <div className="text-xs text-subtle">
                      {t(`contract.state_${contract.state}`, { defaultValue: contract.state })}
                    </div>
                  )}
                </div>

                {/* ── Cart ──────────────────────────────────────────── */}
                <div className="flex flex-col gap-2">
                  <label className="form-label">{t('contractAddon.linesLabel')}</label>
                  <div className="border border-line rounded-md overflow-hidden">
                    {lines.length === 0 ? (
                      <div className="py-8 text-center text-subtler text-sm">{t('contractAddon.emptyCart')}</div>
                    ) : (
                      <table className="w-full text-sm">
                        <tbody className="divide-y divide-line">
                          {lines.map(line => (
                            <tr key={line.id}>
                              <td className="px-3 py-2">
                                <div className="flex items-center gap-2 min-w-0">
                                  <span className="text-info shrink-0">
                                    {CHARGE_ICONS[line.charge_type] ?? <Plus size={14} />}
                                  </span>
                                  <span className="truncate">{line.description}</span>
                                  {line.quantity > 1 && (
                                    <span className="text-xs text-subtle shrink-0">× {line.quantity}</span>
                                  )}
                                </div>
                                {line.as_gift && (
                                  <div className="text-xs text-subtle ml-5 mt-0.5">
                                    {t('contractAddon.giftHint', { value: fmtCurrency(line.catalog_amount) })}
                                  </div>
                                )}
                              </td>
                              <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                                {line.as_gift ? (
                                  <div className="flex items-center justify-end gap-1.5">
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      className="btn-icon-xs"
                                      startIcon={<Pencil size={12} />}
                                      onClick={() => openPriceEdit(line)}
                                      aria-label={t('contractAddon.editQty')}
                                    />
                                    <span className="text-subtle">{fmtCurrency(0)}</span>
                                  </div>
                                ) : (
                                  <div className="flex flex-col items-end gap-0.5">
                                    <div className="flex items-center justify-end gap-1.5">
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        className="btn-icon-xs"
                                        startIcon={<Pencil size={12} />}
                                        onClick={() => openPriceEdit(line)}
                                        aria-label={t('contractAddon.editPrice')}
                                      />
                                      <span className="tabular-nums">{fmtCurrency(line.amount)}</span>
                                    </div>
                                    {/* Only a catalog line has a "was" price to strike through. */}
                                    {line.variant_id != null && line.amount !== line.catalog_amount && (
                                      <span className="text-[10px] text-subtle line-through">
                                        {fmtCurrency(line.catalog_amount)}
                                      </span>
                                    )}
                                  </div>
                                )}
                              </td>
                              <td className="px-3 py-2 w-10">
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="btn-icon-sm"
                                  startIcon={<Trash2 size={14} />}
                                  onClick={() => removeLine(line.id)}
                                  aria-label={t('common.delete')}
                                />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>

                  <PopOver
                    isOpen={addOpen}
                    onClose={() => setAddOpen(false)}
                    trigger={
                      <Button
                        size="sm"
                        color="primary"
                        startIcon={<Plus size={14} />}
                        onClick={() => setAddOpen(v => !v)}
                        className="self-start"
                      >
                        {t('contractAddon.addLine')}
                      </Button>
                    }
                    placement="bottom"
                    align="start"
                    minWidth="16rem"
                  >
                    <div className="flex flex-col py-1">
                      {chargeTypes.map(row => (
                        <button
                          key={row.charge_type}
                          type="button"
                          className="flex items-center gap-2 px-3 py-2 text-sm text-left bg-transparent border-none cursor-pointer hover:bg-surface-hover"
                          onClick={() => handlePickCharge(row)}
                        >
                          <span className="text-info shrink-0">
                            {CHARGE_ICONS[row.charge_type] ?? <Plus size={14} />}
                          </span>
                          <span>{chargeLabel(row)}</span>
                        </button>
                      ))}
                    </div>
                  </PopOver>

                  {giftValue > 0 && (
                    <div className="flex justify-between text-xs text-subtle pl-1">
                      <span>{t('contractAddon.giftValue')}</span>
                      <span className="tabular-nums">{fmtCurrency(giftValue)}</span>
                    </div>
                  )}
                </div>

                {/* ── Payments — hidden for a pure-gift bill (nothing to collect) ── */}
                {total > 0 && (
                  <div className="flex flex-col gap-2">
                    <label className="form-label">{t('contractAddon.paymentsLabel')}</label>
                    <div className="flex flex-col gap-3">
                      {payments.map((p, idx) => (
                        <div key={idx} className="border border-line rounded-lg p-3 flex flex-col gap-3">
                          <div className="flex gap-3 items-end">
                            <div className="flex flex-col" style={{ width: '11rem' }}>
                              <label className="form-label text-xs">{t('wizard.method')}</label>
                              <Select
                                options={methodOptions}
                                value={p.method}
                                onChange={(v) => updatePayment(idx, { method: (v as PaymentMethod) ?? 'CASH', bank_account_id: null })}
                                size="sm"
                                searchable={false}
                              />
                            </div>
                            <div className="flex flex-col flex-1 min-w-0">
                              <label className="form-label text-xs">{t('contract.amount')}</label>
                              <MaskedInput
                                mask="number"
                                decimalScale={2}
                                value={p.amount ? String(p.amount) : ''}
                                onChange={(raw) => updatePayment(idx, { amount: parseFloat(raw) || 0 })}
                                size="sm"
                                className="w-full"
                                placeholder="0.00"
                                endIcon={<ChevronsRight size={14} />}
                                onEndIconClick={() => {
                                  const others = payments.reduce((s, q, i) => (i === idx ? s : s + (q.amount || 0)), 0);
                                  updatePayment(idx, { amount: Math.max(0, total - others) });
                                }}
                              />
                            </div>
                            {payments.length > 1 && (
                              <Button
                                size="sm"
                                className="shrink-0"
                                startIcon={<Trash2 size={14} />}
                                onClick={() => removePaymentRow(idx)}
                                aria-label={t('common.delete')}
                              />
                            )}
                          </div>
                          {p.method === 'TRANSFER' && (
                            <BranchPaymentAccountField
                              active={p.method === 'TRANSFER'}
                              onResolve={(id) => updatePayment(idx, { bank_account_id: id })}
                            />
                          )}
                        </div>
                      ))}
                      <Button size="sm" startIcon={<Plus size={14} />} onClick={addPaymentRow} className="self-start">
                        {t('wizard.addPayment')}
                      </Button>
                    </div>

                    <div className={`flex justify-between items-center p-3 rounded-lg border mt-1 ${
                      isBalanced ? 'border-success-border bg-success-soft' : 'border-warning-border bg-warning-soft'
                    }`}>
                      <span className="text-sm">
                        {t('contractAddon.paid')} / {t('contractAddon.total')}
                      </span>
                      <span className={`font-semibold tabular-nums ${isBalanced ? 'text-success-fg' : 'text-warning-fg'}`}>
                        {fmtCurrency(totalPaid)} / {fmtCurrency(total)}
                      </span>
                    </div>
                  </div>
                )}

                {lines.length > 0 && total === 0 && (
                  <div className="alert alert-info">
                    <AlertCircle size={16} />
                    <div className="alert-description">{t('contractAddon.giftOnlyNotice')}</div>
                  </div>
                )}

                {error && (
                  <div className="alert alert-danger">
                    <XCircle size={16} />
                    <div className="alert-description">{error}</div>
                  </div>
                )}
              </div>

              <div className="modal-footer flex-col items-stretch gap-2">
                {displayReasons.length > 0 && (
                  <div className="alert alert-warning">
                    <AlertCircle size={16} />
                    <ul className="list-disc pl-4 text-sm space-y-0.5">
                      {[...new Set(displayReasons)].map((r, i) => <li key={i}>{r}</li>)}
                    </ul>
                  </div>
                )}
                <BillDayBlockedNotice preview={billDayPreview.data} />
                <div className="flex justify-end gap-2">
                  <Button variant="outline" onClick={handleClose}>{t('common.cancel')}</Button>
                  <Button
                    color="primary"
                    disabled={!canSubmit}
                    startIcon={submitting ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle size={16} />}
                    onClick={() => (createdBill.current ? handleConfirm() : billDayConfirm.guard(() => { void handleConfirm(); }))}
                  >
                    {submitting ? t('common.loading') : t('contractAddon.confirm')}
                  </Button>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Price override composer */}
        <Modal open={priceEdit != null} onClose={() => setPriceEdit(null)} maxWidth="22rem" width="100%">
          <div className="modal-header">
            <h2 className="modal-title">
              {priceEdit?.as_gift ? t('contractAddon.editQty') : t('contractAddon.editLine')}
            </h2>
            <button type="button" className="modal-close-btn" onClick={() => setPriceEdit(null)} aria-label="Close">×</button>
          </div>
          <div className="modal-content">
            <div className="form-grid">
              {/* Qty + stock only mean something for a catalog line. A free-form
                  charge is a single amount with nothing to count. */}
              {priceEdit?.variant_id != null ? (
                <div className="flex flex-col">
                  <label className="form-label">{priceEdit.description}</label>
                  <NumberSpinner
                    value={qtyDraft}
                    onChange={(val) => handleQtyDraftChange(Math.max(1, val === '' ? 1 : Number(val)))}
                    min={1}
                    max={priceEdit.stock}
                    scale="sm"
                  />
                  <span className="text-xs text-subtle mt-1">
                    {t('retail.create.stock')}: {priceEdit.stock}
                  </span>
                </div>
              ) : (
                <div className="flex flex-col">
                  <label className="form-label">{t('contractAddon.lineDescription')}</label>
                  <TextArea
                    value={priceEdit?.description ?? ''}
                    onChange={(e) => setPriceEdit(prev => (prev ? { ...prev, description: e.target.value } : prev))}
                    rows={2}
                  />
                </div>
              )}
              {/* A gift's amount is set server-side from the catalog retail price,
                  so editing it here would be a lie — qty only. */}
              {priceEdit && !priceEdit.as_gift && (
                <div className="flex flex-col">
                  <label className="form-label">{t('contract.amount')}</label>
                  <MaskedInput
                    mask="number"
                    decimalScale={2}
                    value={priceDraft}
                    onChange={setPriceDraft}
                    size="sm"
                    className="w-full"
                    placeholder="0.00"
                    endIcon={priceEdit.variant_id != null ? <ChevronsRight size={14} /> : undefined}
                    onEndIconClick={priceEdit.variant_id != null
                      ? () => setPriceDraft(String(priceEdit.unit_price * qtyDraft))
                      : undefined}
                  />
                  {priceEdit.variant_id != null && (
                    <span className="text-xs text-subtle mt-1">
                      {t('contractAddon.catalogHint', {
                        value: fmtCurrency(priceEdit.unit_price * qtyDraft),
                      })}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
          <div className="modal-footer">
            <Button variant="outline" onClick={() => setPriceEdit(null)}>{t('common.cancel')}</Button>
            <Button
              color="primary"
              disabled={priceEdit != null && !priceEdit.as_gift && !(parseFloat(priceDraft) > 0)}
              onClick={saveLineEdit}
            >
              {t('common.save')}
            </Button>
          </div>
        </Modal>
      </Modal>

      {/* Product picker — same component the wizard cart uses */}
      <ProductPickerModal
        open={pickCharge != null}
        branchId={contract?.branch_id ?? null}
        cartQtys={cartQtys}
        onClose={() => setPickCharge(null)}
        onPick={handlePick}
        titleKey={pickCharge?.charge_type === 'GIFT_LATE' ? 'workspace.cart_pickGift' : 'workspace.cart_pickAccessory'}
      />

      {/* Free-form line composer — charge types with no catalog item behind them */}
      <Modal open={freeForm != null} onClose={() => setFreeForm(null)} maxWidth="22rem" width="100%">
        <div className="modal-header">
          <h2 className="modal-title">{freeForm ? chargeLabel(freeForm) : ''}</h2>
          <button type="button" className="modal-close-btn" onClick={() => setFreeForm(null)} aria-label="Close">×</button>
        </div>
        <div className="modal-content">
          <div className="form-grid">
            {/* RETAIL_EXTRA is named on the bill by the DB (mig 1845) — typed text
                would be dropped, so there is nothing to type. */}
            {freeForm?.charge_type !== 'RETAIL_EXTRA' && (
              <div className="flex flex-col">
                <label className="form-label">{t('contractAddon.lineDescription')}</label>
                <TextArea
                  value={freeFormDesc}
                  onChange={(e) => setFreeFormDesc(e.target.value)}
                  rows={2}
                />
              </div>
            )}
            <div className="flex flex-col">
              <label className="form-label">{t('contract.amount')}</label>
              <MaskedInput
                mask="number"
                decimalScale={2}
                value={freeFormAmount}
                onChange={setFreeFormAmount}
                size="sm"
                className="w-full"
                placeholder="0.00"
              />
            </div>
          </div>
        </div>
        <div className="modal-footer">
          <Button variant="outline" onClick={() => setFreeForm(null)}>{t('common.cancel')}</Button>
          <Button
            color="primary"
            disabled={!freeFormDesc.trim() || !(parseFloat(freeFormAmount) > 0)}
            onClick={handleAddFreeForm}
          >
            {t('common.add')}
          </Button>
        </div>
      </Modal>

      {billDayConfirm.dialog}

      {/* Discard-confirm sub-modal (always mounted) */}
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
