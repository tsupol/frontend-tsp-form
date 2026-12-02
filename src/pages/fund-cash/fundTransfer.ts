// "โยกเงิน" — moving a fund's receiving account (บัญชีรับ, where the shop QR
// money lands) into its paying account (บัญชีจ่าย), work order 2026-11-27
// fund_receive_pay_accounts_and_transfer §3.1–3.4.
//
// ⛔ The amount moved is always the whole `system_balance` of the preview, typed
// back by the person as the confirmation. Nothing here works it out.

import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../lib/api';
import type { PaymentRecorder, PaymentSlip } from '../../components/installmentPayments/installmentPaymentsApi';

/** `RECEIVE` บัญชีรับ · `PAY` บัญชีจ่าย — only a fund's company-level accounts carry one. */
export type FundAccountRole = 'RECEIVE' | 'PAY';

export type TransferBlockingReason = 'nothing_to_move' | 'fund_day' | 'no_pay_account' | 'items_mismatch';

/** What a transfer is made of (work order 2026-12-02 fund_transfer_items §3.5). */
export type FundTransferItemKind =
  | 'SLIP' | 'PAYMENT_NO_SLIP' | 'PAYMENT_CANCEL' | 'CUSTOMER_REFUND' | 'BANK_ITEM' | 'FUND_DOCUMENT';

export interface TransferKindTotal {
  item_kind: FundTransferItemKind;
  count: number;
  total: number;
}

interface TransferBillRef { bill_id: number; bill_code: string }

export interface FundTransferItem {
  item_kind: FundTransferItemKind;
  /** + into the receiving account, − out of it. */
  signed_amount: number;
  money_date: string;
  source_table: string;
  source_id: number;
  is_reversal?: boolean;

  // from a customer payment
  bill_id?: number | null;
  bill_code?: string | null;
  branch_name?: string | null;
  contract_id?: number | null;
  contract_code?: string | null;
  customer_name?: string | null;
  /** True whether or not this account may open the slip. */
  has_slip?: boolean;
  /** null while `has_slip` is true = a slip this account cannot open. */
  slip?: (PaymentSlip & { reviewed_at: string | null; reviewed_by: PaymentRecorder | null }) | null;
  cancels_slip_code?: string | null;
  /** The transfer the cancelled slip's money already went into; null = never moved. */
  cancels_payment_transfer?: TransferBillRef | null;

  // from a fund document
  fund_bill_id?: number | null;
  fund_bill_code?: string | null;
  line_types?: string[] | null;
  reference?: string | null;

  // only on a recorded transfer
  item_id?: number;
  is_released?: boolean;
  released_by_bill?: TransferBillRef | null;
  /** Where the item went after its transfer was cancelled. */
  next_transfer?: (TransferBillRef & { is_released: boolean }) | null;
}

/** The items of a transfer document, or of the transfer a cancellation undid. */
export interface FundTransferItems {
  /** false = made before items were kept (2026-12-02) — not "no items". */
  items_recorded: boolean;
  item_count: number;
  items_total: number;
  items_match: boolean;
  items_by_kind: TransferKindTotal[];
  items: FundTransferItem[];
}

export interface TransferBranchAccount {
  branch_id: number;
  branch_name: string;
  account_id: number;
  account_name: string | null;
  account_kind: string | null;
  merchant_ref: string | null;
}

export interface TransferReceiveAccount {
  account_id: number;
  account_name: string | null;
  bank_code: string | null;
  bank_name: string | null;
  account_kind: string | null;
  /** Dashed; null = a receiving account still without a number. */
  account_number: string | null;
  fund_account_role: 'RECEIVE';
  /** The amount moved and the amount typed back to confirm. */
  system_balance: number;
  line_count: number;
  last_money_date: string | null;
  min_paid_date: string | null;
  branch_account_count: number;
  branches: TransferBranchAccount[];
  can_transfer: boolean;
  blocking_reason: TransferBlockingReason | null;
  /** The items this move would take, and their figures as the backend adds them. */
  pending_count: number;
  pending_total: number;
  pending_by_kind: TransferKindTotal[];
  pending_items: FundTransferItem[];
  items_match: boolean;
  /** The shown set's ticket: sent back as it was shown, never read again first. */
  pending_token: string;
}

export interface TransferPayAccount {
  account_id: number;
  account_name: string | null;
  bank_code: string | null;
  bank_name: string | null;
  account_kind: string | null;
  account_number: string | null;
  fund_account_role: 'PAY';
  is_default: boolean;
  system_balance: number;
}

export interface FundTransferPreview {
  today: string;
  company_id: number;
  required_permission: string;
  /** Same shape as the fund pay screens' day-close error. */
  fund_day_block: { code: string; params: Record<string, unknown> } | null;
  default_to_account_id: number | null;
  receive_accounts: TransferReceiveAccount[];
  pay_accounts: TransferPayAccount[];
}

export interface FundTransferSide {
  account_id: number;
  account_name: string | null;
  bank_code: string | null;
  account_number?: string | null;
  balance_before: number;
  balance_after: number;
}

export interface FundTransferResult {
  bill_id: number;
  bill_code: string;
  amount: number;
  paid_date: string;
  reference: string | null;
  from: FundTransferSide;
  to: FundTransferSide;
  /** The OUT row — the one the slip goes on. */
  payment_id: number;
  out_payment_id: number;
  in_payment_id: number;
  item_count: number;
  items_total: number;
  items_by_kind: TransferKindTotal[];
}

export interface FundTransferReverseResult {
  bill_id: number;
  bill_code: string;
  credit_note_id: number;
  credit_note_code: string;
  amount: number;
  paid_date: string;
  /** Items that went back to waiting for a transfer. */
  released_item_count: number;
}

/** Read when the window opens, never on page load (§3.1). */
export function useFundTransferPreview(companyId: number | null, open: boolean) {
  const query = useQuery({
    queryKey: ['fund-cash', 'transfer-preview', companyId],
    queryFn: () => apiClient.rpc<FundTransferPreview>('fn_fund_account_transfer_preview', { p_company_id: companyId }),
    enabled: open && companyId != null,
    staleTime: 0,
    gcTime: 0,
    // The list on screen is what the person confirms, with its own token: it
    // changes only when the window asks (opening, or after a refusal).
    refetchOnReconnect: false,
    refetchOnWindowFocus: false,
  });
  return { preview: query.data ?? null, isLoading: query.isLoading, error: query.error, refetch: query.refetch };
}

/** What a transfer document is made of. Anyone who sees the document may read it. */
export function useFundTransferItems(billId: number) {
  return useQuery({
    queryKey: ['fund-bills', 'transfer-items', billId],
    queryFn: () => apiClient.rpc<FundTransferItems>('fn_fund_account_transfer_items', { p_bill_id: billId }),
    staleTime: 10 * 1000,
  });
}

/** A transfer moves both accounts, both books and the fund's document list. */
export function useFundTransferInvalidate() {
  const queryClient = useQueryClient();
  return useCallback(() => {
    for (const key of ['fund-cash', 'fund-book', 'fund-fees', 'fund-bills']) {
      queryClient.invalidateQueries({ queryKey: [key] });
    }
  }, [queryClient]);
}

/** A fund's company account's type, for the account rows that come without one. */
export interface FundAccountRoleRow {
  id: number;
  fund_account_role: FundAccountRole | null;
}

export function useFundAccountRoles(companyId: number | null) {
  const query = useQuery({
    queryKey: ['fund-cash', 'account-roles', companyId],
    queryFn: () => apiClient.get<FundAccountRoleRow[]>(
      `/v_bank_accounts?company_id=eq.${companyId}&branch_id=is.null&select=id,fund_account_role`,
    ),
    enabled: companyId != null,
    staleTime: 60 * 1000,
  });
  return query.data ?? [];
}

export interface FundAccountRoleRef {
  code: FundAccountRole;
  name_th: string;
  name_en: string;
  is_default: boolean;
  sort_order: number;
}

/** The two account types and their names (§3.7). */
export function useFundAccountRoleRefs() {
  const query = useQuery({
    queryKey: ['ref', 'fund-account-roles'],
    queryFn: () => apiClient.get<FundAccountRoleRef[]>('/v_ref_fund_account_roles?order=sort_order'),
    staleTime: 60 * 60 * 1000,
  });
  return query.data ?? [];
}

/** The type's name in the screen's language, from the reference list. */
export function roleName(refs: FundAccountRoleRef[], code: string | null | undefined, lang: string): string | null {
  const r = refs.find(x => x.code === code);
  if (!r) return null;
  return lang === 'th' ? r.name_th : r.name_en;
}
