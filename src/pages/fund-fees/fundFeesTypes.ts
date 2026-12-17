// The fund's monthly fees, balance sheet and "ต้องเติม" (UI_SUMMARY/172,
// work orders 2026-11-26 fund_fees_balance_sheet + fund_cash_and_fund_book_align).
//
// ⛔ Every figure here comes down ready-made: the fee amounts, what the fund owes
// others, the usable cash and the top-up. The screens never add or subtract
// them — the one exception the spec allows is summing the ticked rows' `amount`
// to show in the pay confirmation (the backend's own `total` is the figure of
// record), and the difference against last month on a closed balance sheet.
//
// ⛔ The fee items are data: their names come from `name_th` and their number is
// whatever the backend sends (six today). Nothing branches on a name.

/** `VENDOR` = an outside payee from the fund's payee register · `COMPANY` = the fund company itself. */
export type FeePayeePartyType = 'VENDOR' | 'COMPANY';

/** One account in the cash total. */
export interface FundCashAccount {
  balance: number;
  bank_code: string | null;
  branch_id: number | null;
  last_date: string | null;
  account_key: string;
  account_kind: string | null;
  account_name: string | null;
  account_number: string | null;
  bank_account_id: number | null;
  /** False = a shop's instalment account — still the fund's money. */
  is_company_account: boolean;
  /** บัญชีรับ / บัญชีจ่าย (work order 2026-11-27 fund_receive_pay_accounts §3.5). */
  fund_account_role?: 'RECEIVE' | 'PAY' | null;
  /** How many branch accounts pay into this one ("รับจาก N สาขา"). */
  branch_account_count?: number;
}

/** The accounts added up by type — every type always present, even at 0. */
export interface FundCashGroup {
  /** null = accounts with no type that still hold money. */
  fund_account_role: 'RECEIVE' | 'PAY' | null;
  name_th: string | null;
  total: number;
  accounts: number;
  branch_account_count: number;
}

export interface FundCash {
  /** Every account added up — the fund's cash. */
  total: number;
  /** Null on a closed month: only the total was kept. */
  accounts: FundCashAccount[] | null;
  accounts_as_of?: string | null;
  accounts_total?: number;
  /** As of now only; a closed month has no groups. */
  groups?: FundCashGroup[];
  /** Paid by customers today; the per-account balances catch up tomorrow morning. */
  not_in_accounts_yet?: number | null;
}

/** A fee item the backend does not compute yet (ค่าบริหาร ทีมงาน today). */
export interface FeePendingItem {
  reason: string;
  name_th: string;
  fee_kind: string;
  formula_code: string | null;
}

/** `OPEN` รอจ่าย · `ACCRUING` สะสมถึงวันนี้ · `NOT_CAPTURED` month ended, not yet frozen. */
export type FeeItemState = 'OPEN' | 'ACCRUING' | 'NOT_CAPTURED';

export interface OwedFeeItem {
  state: FeeItemState;
  amount: number;
  name_th: string;
  fee_kind: string;
  fee_month: string;
  sort_order: number;
  statement_id: number | null;
  payee_party_type: FeePayeePartyType;
}

/** "ต้องจ่ายคนอื่น" — what of the cash belongs to someone else. */
export interface FundOwed {
  total: number;
  shop: { docs: number; amount: number; not_submitted_docs: number; not_submitted_amount: number };
  fees: { items: OwedFeeItem[]; amount: number };
  company_book: { amount: number };
  other_docs: { docs: number; amount: number };
  pending: FeePendingItem[];
}

export type TopupStatus = 'BELOW' | 'ABOVE' | 'NO_TARGET';

/** "ต้องเติมอีก" — the same figure on every page. Null on a closed month. */
export interface FundTopup {
  target: number | null;
  all_accounts_total: number;
  payables_total: number;
  /** Cash less what is owed. Negative when more is owed than held. */
  usable_cash: number;
  need_topup: number | null;
  can_withdraw_over_target: number | null;
  target_status: TopupStatus;
  pending_items: FeePendingItem[];
}

export type WhoseCashCode = 'SHOP' | 'OUTSIDE_PAYEE' | 'COMPANY' | 'FUND';

/** "เงินในบัญชีเป็นของใคร" — four groups that always add up to the cash total. */
export interface WhoseCash {
  total: number;
  items: {
    code: WhoseCashCode;
    amount: number;
    parts?: Record<string, number>;
    pending?: FeePendingItem[];
  }[];
}

/** `fn_fund_position` — the piece shared by fund-cash, fund-book and the balance sheet. */
export interface FundPosition {
  company_id: number;
  company_name: string | null;
  as_of: string;
  this_month: string;
  cash: FundCash;
  owed: FundOwed;
  topup: FundTopup;
  whose_cash: WhoseCash;
}

// ── Balance sheet ─────────────────────────────────────────────────────────

export interface MonthAvailable {
  month: string;
  is_exact: boolean;
  captured_at: string | null;
}

export interface FundTransferRoute {
  from_account_id: number;
  from_account_name: string | null;
  from_bank_code: string | null;
  to_account_id: number;
  to_account_name: string | null;
  to_bank_code: string | null;
  to_account_number: string | null;
  /** Net of the cancellations in the same month. */
  amount: number;
  docs: number;
  reversed_docs: number;
}

export interface FundMonthFlow {
  /** First day of the month the box speaks of. */
  month: string;
  capital_in: number;
  capital_in_docs: number;
  capital_out: number;
  capital_out_docs: number;
  capital_net: number;
  transfers: {
    amount: number;
    docs: number;
    reversed_docs: number;
    routes: FundTransferRoute[];
  };
  /** Bank fees / interest of the month (fund_bank_fee_interest §3.5, mig 1800). Not a
   *  top-up and not a transfer — never added to those figures. Missing = has_items false. */
  bank_items?: FundMonthBankItems;
  /** Money a shop paid to buy a device back, and damage a customer paid (mig 2048), in
   *  the month the fund confirmed it. Already inside the cash: never added to any figure. */
  recoveries?: FundMonthRecoveries;
}

export interface FundMonthRecoveries {
  /** false = nothing about it shows (not even 0.00). */
  has_items: boolean;
  kinds: {
    kind: 'SHOP_BUYBACK' | 'CUSTOMER_DAMAGE' | string;
    name_th: string;
    /** Minus = more was cancelled than received this month; 0 still shows its row. */
    signed_amount: number;
    docs: number;
    reversed_docs: number;
    /** Rows under CUSTOMER_DAMAGE; they add up to signed_amount. Empty for a buyback. */
    parts: { part: 'FUND_CAPITAL' | 'COMPANY_SHARE' | string; name_th: string; signed_amount: number }[];
  }[];
}

export interface FundMonthBankItems {
  /** The one switch: false = nothing about bank items shows. */
  has_items: boolean;
  /** Σ signed_amount — minus = the bank took more than it put in. */
  net: number;
  docs: number;
  reversed_docs: number;
  kinds: {
    kind: string;
    name_th: string;
    money_direction: 'IN' | 'OUT';
    /** Signed as the bank account sees it, net of cancellations dated in the month. */
    signed_amount: number;
    docs: number;
    reversed_docs: number;
  }[];
}

export interface FundBalanceSheet {
  mode: 'LIVE' | 'CLOSED';
  month: string | null;
  as_of: string;
  company_id: number;
  company_name: string | null;
  is_exact: boolean;
  inexact_detail?: unknown;
  captured_at?: string | null;
  capture_source?: 'SCHEDULED' | 'MANUAL' | null;
  has: {
    total: number;
    cash: FundCash;
    receivables: {
      face: number;
      contracts: number;
      expected: number;
      expected_percent: number;
      overdue: number;
      by_due_month?: { month: string; installments: number; amount: number }[] | null;
      /** mig 1836: the two parts of `face` — still to collect + slips waiting
       *  for review. to_collect + slip_pending = face. Both null on a month
       *  closed before mig 1836 (not stored) → the two lines are hidden. */
      to_collect?: number | null;
      slip_pending?: number | null;
    };
  };
  owed: FundOwed;
  owners: {
    total: number;
    capital_in: number;
    remainder: number;
    remainder_expected: number;
    remainder_ladder: { receivables: number; sunk_cash: number; owed: number };
  };
  topup: FundTopup | null;
  whose_cash: WhoseCash;
  check: { books_consistent: boolean; books_difference: number };
  previous?: {
    month: string;
    has_total: number;
    cash: number;
    receivables: number;
    owed_total: number;
    owners_total: number;
    capital_in: number;
    remainder: number;
  } | null;
  /** This month's (or the picked month's) money in and out — top-ups from
   *  outside against moves from a receiving account (work order 2026-11-27
   *  fund_receive_pay_accounts §3.5). */
  month_flow?: FundMonthFlow | null;
  months_available: MonthAvailable[];
  months_not_captured: string[] | { month: string }[];
  can_capture_month: boolean;
  can_pay_fees?: boolean;
}

// ── Monthly fees (payables) ───────────────────────────────────────────────

export interface FeePayee {
  name: string;
  payee_id?: number | null;
  bank_code?: string | null;
  bank_name?: string | null;
  account_no?: string | null;
  account_name?: string | null;
  is_fund_company: boolean;
}

/** One fee of one month, frozen and waiting to be paid. */
export interface FeeOpenRow {
  statement_id: number;
  status: 'OPEN';
  fee_kind: string;
  name_th: string;
  fee_month: string;
  /** What to pay. The only figure summed for the confirmation. */
  amount: number;
  units_open: number;
  rate_per_open: number;
  amount_open: number;
  collection_base: number;
  rate_percent: number;
  amount_collection: number;
  carry_in: number;
  detail: {
    contracts: { contract_id: number; contract_code: string; activated_on: string }[];
    collection_by_day: { date: string; amount: number; entries: number }[];
    /** `RETURN_SPREAD` only (mig 2013/2015): one row per confirmed device return. */
    returns?: FeeReturnSpreadRow[] | null;
    window_from?: string;
    window_to?: string;
  } | null;
  payee_party_type: FeePayeePartyType;
  /** Null = no payee set yet. */
  payee: FeePayee | null;
  payee_missing: boolean;
  /** Rows with the same non-null key can be paid together. */
  pay_group: string | null;
  can_pay: boolean;
  min_paid_date: string;
  captured_at: string | null;
}

/** This month so far — read only. */
export interface FeeAccruingRow {
  state: 'ACCRUING';
  fee_kind: string;
  name_th: string;
  fee_month: string;
  amount: number;
  units_open: number;
  rate_per_open: number;
  amount_open: number;
  collection_base: number;
  rate_percent: number;
  amount_collection: number;
  carry_in: number;
  sort_order: number;
  payee_party_type: FeePayeePartyType;
  /** Sent for `RETURN_SPREAD` while it accrues (its per-return list). */
  detail?: FeeOpenRow['detail'];
}

/** The fee kind whose amount is the device-return spread owed to the company (mig 2013). */
export const RETURN_SPREAD_KIND = 'RETURN_SPREAD';

/** One device return inside the `RETURN_SPREAD` fee — every figure from the backend. */
export interface FeeReturnSpreadRow {
  return_id: number;
  return_code: string;
  contract_id: number;
  contract_code: string;
  device_id: number | null;
  device_code: string | null;
  confirmed_at: string | null;
  down_payment: number;
  commission: number;
  insurance_fee: number;
  /** Signed: negative = given to the shop, positive = shop paid extra. */
  adjustment: number;
  amount: number;
}

export interface FeePaidRow {
  statement_id: number;
  status: 'PAID';
  fee_kind: string;
  name_th: string;
  fee_month: string;
  amount: number;
  paid_date: string;
  paid_at: string;
  paid_by_name: string | null;
  paid_payee_name: string | null;
  bill_id: number | null;
  bill_code: string | null;
  payout_bill_id: number | null;
  payout_bill_code: string | null;
  bill_total: number;
  /** How many fees went in the same transfer. */
  paid_together: number;
  reference: string | null;
  bank_account_id: number | null;
  /** The movement the slip goes on. */
  payment_id: number | null;
  evidence_count: number;
  can_reverse: boolean;
}

export interface FeeFundAccount {
  bank_account_id: number;
  bank_code: string | null;
  bank_name: string | null;
  account_name: string | null;
  account_number: string | null;
  is_default: boolean;
}

export interface FundPayables {
  company_id: number;
  company_name: string | null;
  today: string;
  this_month: string;
  can_pay: boolean;
  open: FeeOpenRow[];
  accruing: FeeAccruingRow[];
  not_captured: ({ month: string } | string)[];
  pending: FeePendingItem[];
  paid_recent: FeePaidRow[];
  fund_accounts: FeeFundAccount[];
  owed: FundOwed;
  topup: FundTopup;
}

export interface FeePayResult {
  statements: { statement_id: number; fee_kind: string; fee_month: string; amount: number }[];
  total: number;
  status: 'PAID';
  payee: FeePayee | null;
  paid_date: string;
  bank_account_id: number;
  reference: string | null;
  bill_id: number;
  bill_code: string;
  payout_bill_id: number | null;
  payout_bill_code: string | null;
  payment_id: number | null;
  payment_ids?: number[];
}

export interface FeePayReverseResult {
  statement_ids: number[];
  status: 'OPEN';
  reversed: { bill_code: string; credit_note_code: string }[];
}

// ── Settings ──────────────────────────────────────────────────────────────

export interface FeeSettingValue {
  effective_month: string;
  per_contract_open: number | null;
  collection_percent: number | null;
  formula_code: string | null;
  payee_id: number | null;
  payee_name: string | null;
  payee_is_active: boolean | null;
  note: string | null;
}

export interface FeeSettingItem {
  fee_kind: string;
  name_th: string;
  name_en: string | null;
  sort_order: number;
  payee_party_type: FeePayeePartyType;
  uses_per_contract: boolean;
  uses_collection_percent: boolean;
  collection_base_name_th: string | null;
  uses_formula: boolean;
  is_computed: boolean;
  /** Null = this fund has no setting for the item yet. */
  current: FeeSettingValue | null;
  upcoming: FeeSettingValue[];
  earliest_editable_month: string;
}

export interface FundPayeeRow {
  payee_id: number;
  name: string;
  bank_code: string | null;
  bank_name: string | null;
  account_no: string | null;
  account_name: string | null;
  note: string | null;
  is_active: boolean;
  in_use: boolean;
}

export interface FeeFormula {
  code: string;
  name_th: string;
  description: string | null;
  is_implemented: boolean;
}

export interface FundFeeSettings {
  company_id: number;
  this_month: string;
  can_edit: boolean;
  items: FeeSettingItem[];
  payees: FundPayeeRow[];
  formulas: FeeFormula[];
  saved_payee_id?: number;
}

/** A month value as the backend sends it: a bare string or `{ month }`. */
export function monthOf(m: { month: string } | string): string {
  return typeof m === 'string' ? m : m.month;
}

/** "ต.ค. 2569" / "Oct 2026" for a `YYYY-MM-01` month. */
export function formatFeeMonth(month: string | null | undefined, lang: string): string {
  if (!month) return '—';
  const [y, m] = month.split('-').map(Number);
  if (!y || !m) return month;
  return new Intl.DateTimeFormat(lang === 'th' ? 'th-TH' : 'en-GB', {
    month: 'short', year: 'numeric', timeZone: 'Asia/Bangkok',
  }).format(new Date(Date.UTC(y, m - 1, 15)));
}
