// The shop's "ซื้อเครื่องคืน" menu (mig 2016–2017, 2020, 2021): devices the
// fund asked this shop to buy back after the customer returned them.
//
// Money the shop pays OUT — kept apart from everything it receives. Two views,
// both shop-only (`nnf_partner`): one row per return, and one summary row for
// the dashboard. Nothing here adds or nets amounts; `buyback_amount` is what is
// owed. The fund's spread, the down payment and the commission never come down
// these views and must not be fetched from anywhere else.

import { useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { useCallback } from 'react';
import { apiClient } from '../../lib/api';
import type { BuybackSlip } from '../partner-returns/partnerReturnTypes';

export type BuybackTab = 'WAITING' | 'PAID';
export type BuybackPayState = 'WAITING_PAY' | 'SUBMITTED' | 'CONFIRMED';

export interface ShopBuyback {
  return_id: number;
  return_code: string;
  return_status: string;
  branch_id: number;
  contract_id: number | null;
  contract_code_display: string | null;
  customer_name: string | null;
  device_id: number | null;
  device_code: string | null;
  product_display_name: string | null;
  /** The bill the fund paid the shop with when it bought the device. */
  sold_bill_code: string | null;
  buyback_list_amount: number;
  /** Signed: −500 taken off for the shop, +300 the shop pays more. */
  buyback_adjustment: number;
  buyback_adjustment_reason: string | null;
  /** What the shop owes. */
  buyback_amount: number;
  buyback_issued_at: string;
  pay_state: BuybackPayState;
  tab: BuybackTab;
  can_submit: boolean;
  shop_paid_date: string | null;
  shop_paid_reference: string | null;
  shop_paid_note: string | null;
  shop_paid_at: string | null;
  shop_paid_by_name: string | null;
  confirmed_paid_date: string | null;
  confirmed_at: string | null;
  buyback_bill_id: number | null;
  buyback_bill_code: string | null;
  /** Confirmed date, else the shop's date. */
  paid_date: string | null;
  pay_to_bank_code: string | null;
  pay_to_bank_name: string | null;
  pay_to_account_number: string | null;
  pay_to_account_name: string | null;
  slip_count: number;
  slip_photos: BuybackSlip[];
  can_attach_slip: boolean;
}

export interface ShopBuybackSummary {
  branch_id: number;
  today: string;
  waiting_count: number;
  waiting_amount: number;
  submitted_count: number;
  submitted_amount: number;
  paid_today_count: number;
  paid_today_amount: number;
}

const TAB_ORDER: Record<BuybackTab, string> = {
  WAITING: 'order=buyback_issued_at.asc',
  PAID: 'order=paid_date.desc.nullslast',
};

export function tabFromParam(raw: string | null): BuybackTab | null {
  return raw === 'WAITING' || raw === 'PAID' ? raw : null;
}

export function useShopBuybacks(tab: BuybackTab, pageIndex: number, pageSize: number) {
  const query = useQuery({
    queryKey: ['shop-buybacks', 'list', tab, pageIndex, pageSize],
    queryFn: () => apiClient.getPaginated<ShopBuyback>(
      `/v_partner_my_buybacks?tab=eq.${tab}&${TAB_ORDER[tab]}`,
      { page: pageIndex + 1, pageSize },
    ),
    placeholderData: keepPreviousData,
  });
  return { ...query, rows: query.data?.data ?? [], totalCount: query.data?.totalCount ?? 0 };
}

/** One row, for the detail panel — a link may name a return the open tab doesn't list. */
export function useShopBuyback(returnId: number | null) {
  const query = useQuery({
    queryKey: ['shop-buybacks', 'row', returnId],
    queryFn: () => apiClient
      .get<ShopBuyback[]>(`/v_partner_my_buybacks?return_id=eq.${returnId}`)
      .then(rows => rows[0] ?? null),
    enabled: returnId != null,
    staleTime: 15 * 1000,
  });
  return { ...query, row: query.data ?? null };
}

export function useShopBuybackSummary(enabled = true) {
  return useQuery({
    queryKey: ['shop-buybacks', 'summary'],
    queryFn: () => apiClient.get<ShopBuybackSummary[]>('/v_partner_my_buyback_summary').then(r => r[0] ?? null),
    enabled,
    staleTime: 30 * 1000,
  });
}

/** After a pay record or a slip: the menu, its count, the dashboard box, the return. */
export function useShopBuybacksInvalidate() {
  const qc = useQueryClient();
  return useCallback(() => {
    void qc.invalidateQueries({ queryKey: ['shop-buybacks'] });
    void qc.invalidateQueries({ queryKey: ['partner-returns'] });
    void qc.invalidateQueries({ queryKey: ['nav', 'counters'] });
  }, [qc]);
}

export function payStateColor(state: BuybackPayState): 'warning' | 'info' | 'success' {
  return state === 'WAITING_PAY' ? 'warning' : state === 'SUBMITTED' ? 'info' : 'success';
}
