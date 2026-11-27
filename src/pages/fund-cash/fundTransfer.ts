// "โยกเงิน" — moving a fund's receiving account (บัญชีรับ, where the shop QR
// money lands) into its paying account (บัญชีจ่าย), work order 2026-11-27
// fund_receive_pay_accounts_and_transfer §3.1–3.4.
//
// ⛔ The amount moved is always the whole `system_balance` of the preview, typed
// back by the person as the confirmation. Nothing here works it out.

import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../lib/api';

/** `RECEIVE` บัญชีรับ · `PAY` บัญชีจ่าย — only a fund's company-level accounts carry one. */
export type FundAccountRole = 'RECEIVE' | 'PAY';

export type TransferBlockingReason = 'nothing_to_move' | 'fund_day' | 'no_pay_account';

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
}

export interface FundTransferReverseResult {
  bill_id: number;
  bill_code: string;
  credit_note_id: number;
  credit_note_code: string;
  amount: number;
  paid_date: string;
}

/** Read when the window opens, never on page load (§3.1). */
export function useFundTransferPreview(companyId: number | null, open: boolean) {
  const query = useQuery({
    queryKey: ['fund-cash', 'transfer-preview', companyId],
    queryFn: () => apiClient.rpc<FundTransferPreview>('fn_fund_account_transfer_preview', { p_company_id: companyId }),
    enabled: open && companyId != null,
    staleTime: 0,
    gcTime: 0,
  });
  return { preview: query.data ?? null, isLoading: query.isLoading, error: query.error, refetch: query.refetch };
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
