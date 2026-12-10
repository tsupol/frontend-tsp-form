// ── Modal & Card identifiers ─────────────────────────────────────────────

export type ModalId =
  | 'productPlan'
  | 'saving'
  | 'insurance'
  | 'customer'
  | 'commissionOwner'
  | 'contactRef'
  | 'co_lessee'
  | 'documents'
  | 'signatory'
  | 'handover'
  | 'payment'
  | 'reviewPay'
  | null;

export type CardStatus = 'empty' | 'partial' | 'complete' | 'warning' | 'locked';

// ── Quote types (from fn_pricing_calculate) ──────────────────────────────

export interface PricingQuote {
  term_months: number;
  down_percent: number;
  down_amount: number;
  retail_price: number;
  installment_amount: number;
  total_amount: number;
  financed_amount: number;
  cost_price: number;
  interest_percent_total: number | null;
  profit_amount: number | null;
}

export interface PricingResponse {
  resolved_cost: number;
  resolved_retail: number;
  quotes: PricingQuote[];
}

// Keep old Quote type for backward compat with fn_quote_calculate
export interface Quote {
  variant_id: number;
  item_name: string;
  finance_model: string;
  term_months: number;
  down_percent: number;
  down_amount: number;
  retail_price: number;
  installment_amount: number;
  total_amount: number;
  financed_amount: number;
  cost_price: number;
  interest_percent_total: number | null;
  fin2_profit_amount: number | null;
  /** Catalog term used for fn_contract_set_rate (differs from term_months when FIN2 calculator used) */
  base_term_months?: number;
}

export interface QuoteResponse {
  model_id: number;
  model_name: string;
  model_code: string;
  quote_count: number;
  quotes: Quote[];
}

// ── Product types ────────────────────────────────────────────────────────

export interface ProductModel {
  model_id: number;
  model_name: string;
  family_name: string;
  brand_name: string;
  variant_count: number;
}

export interface Variant {
  variant_id: number;
  item_name: string;
}

// ── Customer types ───────────────────────────────────────────────────────

export interface CustomerRegisterResult {
  customer_id: number;
  is_new: boolean;
  id_type: string;
  id_number: string;
  full_name: string;
  is_blacklisted: boolean;
  blacklist_reasons: Array<{ reason: string; created_at: string }>;
  has_overdue: boolean;
  overdue_contract_count: number;
  active_contract_count: number;
  action: 'BLOCK' | 'WARNING' | 'OK';
}

export interface CustomerAddress {
  id: number;
  customer_id: number;
  address_type: string;
  label: string | null;
  is_default: boolean;
  address_line1: string;
  address_line2: string | null;
  soi: string | null;
  road: string | null;
  sub_district: string;
  district: string;
  province: string;
  /** Null only outside Thailand (mig 1933: optional abroad). */
  postal_code: string | null;
  /** v_ref_countries code; 'TH' unless the address is abroad (mig 1933). */
  country_code?: string;
  recipient_name: string | null;
  recipient_tel: string | null;
  note: string | null;
}

export interface CustomerContact {
  id: number;
  customer_id: number;
  contact_type: string;
  value: string;
  label: string | null;
  is_primary: boolean;
}

export interface CustomerReference {
  id: number;
  customer_id: number;
  name: string;
  last_name: string | null;
  tel: string | null;
  relation: string | null;
}

export interface PostalLookup {
  postal_code: string;
  sub_district: string;
  district: string;
  province: string;
}

// ── Draft / Bill types ───────────────────────────────────────────────────

export interface DraftCreateResult {
  contract_id: number;
  contract_code: string;
}

// fn_bill_contract_open response (idempotent since mig 576, 2026-07-10). The
// call now returns ok:true with `already_open` instead of throwing when the
// contract is already open — always carries enough to route the user onward.
export type ContractOpenState =
  | 'PENDING_PAYMENT' | 'PENDING_SIGN' | 'PENDING_PAYMENT_AND_SIGN' | 'ACTIVE';

export interface BillOpenResult {
  /** true = contract was already open; DON'T re-run the open sequence — route by contract_state. */
  already_open?: boolean;
  /** the contract's state after (or as of) this call — drives where the UI sends the user. */
  contract_state?: ContractOpenState;
  bill_id: number;
  bill_code: string;
  bill_code_display?: string;
  bill_status?: string;
  contract_id?: number;
  contract_code?: string;
  contract_code_display?: string;
  snapshot_id?: number;
  down_payment: number;
  insurance_deposit: number;
  total_amount: number;
  lines: Array<{
    line_item_id: number;
    line_type: string;
    description: string;
    amount: number;
  }>;
}

export type PaymentMethod = 'CASH' | 'TRANSFER' | 'SAVING_WALLET' | 'PARTNER_COLLECT';

export interface PaymentLine {
  method: PaymentMethod;
  amount: number;
  bank_account_id: number | null;
}

export interface BankAccount {
  id: number;
  bank_name: string;
  account_name: string;
  account_number: string;
  is_active: boolean;
}

// ── Readiness ────────────────────────────────────────────────────────────

export interface ReadinessError {
  code: string;
  detail?: unknown;
}

// Non-blocking advisories from fn_contract_validate_ready → warnings[].
// `ready` gates on errors[] only; warnings never block signing (e.g. minor
// primary lessee without an adult co-lessee — CO_LESSEE_REQUIRED_FOR_MINOR).
export interface ReadinessWarning {
  code: string;
  severity?: string;
  detail?: unknown;
}

export interface ReadinessResult {
  ready: boolean;
  errors: ReadinessError[];
  warnings?: ReadinessWarning[];
  /** The discount gate on every answer, APPROVED and NOT_NEEDED included
   *  (mig 1891); null when the caller may not see the contract. No buttons:
   *  those stay on the errors[] line (fix_rpc). */
  discount_gate?: unknown;
}

// Map readiness error codes to which modal can fix them
export const ERROR_TO_MODAL: Record<string, ModalId> = {
  'CONTRACT.VALIDATION.CUSTOMER_REQUIRED': 'customer',
  'CONTRACT.VALIDATION.MODEL_REQUIRED': 'productPlan',
  'CONTRACT.VALIDATION.PRICING_REQUIRED': 'productPlan',
  'CONTRACT.VALIDATION.CO_LESSEE_REQUIRED_FOR_MINOR': 'co_lessee',
  'CONTRACT.VALIDATION.REFERENCE_REQUIRED': 'customer',
  'CONTRACT.VALIDATION.CUSTOMER_ADDRESS_REQUIRED': 'customer',
  'CONTRACT.VALIDATION.CO_LESSEE_ADDRESS_REQUIRED': 'co_lessee',
  'CONTRACT.VALIDATION.CUSTOMER_ID_CARD_REQUIRED': 'documents',
  'CONTRACT.VALIDATION.CO_LESSEE_ID_CARD_REQUIRED': 'co_lessee',
  'CONTRACT.VALIDATION.CUSTOMER_SIGNATURE_REQUIRED': 'documents',
  'CONTRACT.VALIDATION.CO_LESSEE_SIGNATURE_REQUIRED': 'co_lessee',
  'CONTRACT.VALIDATION.RATE_CARD_REQUIRED': 'productPlan',
  'CONTRACT.VALIDATION.SNAPSHOT_REQUIRED': 'productPlan',
  'CONTRACT.STATE.DISCOUNT_APPROVAL_REQUIRED': null,
  // Deal-partner contracts are blocked until the credit-department approval flow
  // ships (mig 1231 retired the old request/approve RPCs). No modal can clear it,
  // and there is deliberately no "request approval" button — fix_rpc is null.
  'CONTRACT.STATE.PARTNER_APPROVAL_REQUIRED': null,
  // A shop's contract must point at a device from the draft on (mig 1235), and
  // a device that has since become unusable has to be re-picked — both are
  // answered in the product step.
  'CONTRACT.VALIDATION.TARGET_ASSET_REQUIRED': 'productPlan',
  'CONTRACT.STATE.TARGET_ASSET_UNAVAILABLE': 'productPlan',
  'CONTRACT.VALIDATION.FIN1_SNAPSHOT_REQUIRED': 'productPlan',
  'CONTRACT.VALIDATION.SIGNATORY_INCOMPLETE': 'signatory',
  'CONTRACT.VALIDATION.NO_BRANCH_DEFAULT_SIGNATORY': 'signatory',
  'SALE.VALIDATION.NO_OPEN_AMOUNT': 'productPlan',
};

// ── Brand/Family lookups ─────────────────────────────────────────────────

export interface BrandLookup {
  id: number;
  name: string;
}

export interface FamilyLookup {
  id: number;
  brand_id: number;
  display_name: string;
}

// ── Workspace data ───────────────────────────────────────────────────────

export interface WorkspaceData {
  // Branch
  branchId: number | null;

  // Product + Plan
  modelId: number | null;
  modelName: string;
  familyName: string;
  brandName: string;
  variantId: number | null;
  variantName: string;
  selectedQuote: Quote | null;
  savingEnabled: boolean;
  savingTargetAmount: number;
  savingBalance: number;

  // Customer
  customerId: number | null;
  customerName: string;
  customerResult: CustomerRegisterResult | null;
  customerDateOfBirth: string | null;
  customerAddresses: { home: boolean; work: boolean; shipping: boolean };
  customerContactCount: number;
  customerReferenceCount: number;

  // Co-lessees (multiple)
  coLessees: Array<{ customerId: number; fullName: string; idNumber: string }>;
  coLesseeSkipped: boolean;
  coLesseesComplete: boolean;

  // Documents
  hasIdPhoto: boolean;
  hasSignature: boolean;
  evidenceCount: number;
  // Draft
  contractId: number | null;
  contractCode: string;
  draftCreating: boolean;
  draftError: string;

  // Negotiation
  negotiationStatus: 'none' | 'pending' | 'approved' | 'rejected';

  // Bill
  billId: number | null;
  billCode: string;
  billData: BillOpenResult | null;
  billConfirmed: boolean;

  // Post
  deliveryDone: boolean;
  slipCount: number;
}
