// Shared by the ready-to-close list page and its dashboard card
// (UI_FEEDBACK 2026-11-24 IMPLEMENT ready_to_close_menu_dashboard).

export type ReadyToCloseStep =
  | 'CLOSE' | 'NO_DEVICE' | 'OUTSTANDING' | 'LATE_FEE'
  | 'SAVING_BALANCE' | 'CREDIT_BALANCE' | 'INSURANCE_BALANCE';

/** Every value next_step / close_blockers can carry, in the close button's own check order. */
export const NEXT_STEPS: ReadyToCloseStep[] = [
  'CLOSE', 'NO_DEVICE', 'OUTSTANDING', 'LATE_FEE', 'SAVING_BALANCE', 'CREDIT_BALANCE', 'INSURANCE_BALANCE',
];

/** One row of GET /v_contracts_ready_to_close. */
export interface ReadyToCloseRow {
  id: number;
  code: string;
  code_display: string | null;
  branch_name: string | null;
  customer_name: string | null;
  customer_tel: string | null;
  c_late_fee_balance: number | null;
  c_saving_balance: number | null;
  c_credit_balance: number | null;
  c_insurance_balance: number | null;
  recommended_close_reason: 'NORMAL' | 'EARLY_PAYOFF';
  c_payoff_discount_amount: number | null;
  close_blockers: ReadyToCloseStep[] | null;
  next_step: ReadyToCloseStep;
  fully_paid_at: string | null;
  waiting_days: number | null;
}

/** The balance that goes with the step, as the row carries it (no sums). */
export function nextStepAmount(r: Pick<ReadyToCloseRow, 'next_step' | 'c_late_fee_balance' | 'c_saving_balance' | 'c_credit_balance' | 'c_insurance_balance'>): number {
  switch (r.next_step) {
    case 'LATE_FEE': return r.c_late_fee_balance ?? 0;
    case 'SAVING_BALANCE': return r.c_saving_balance ?? 0;
    case 'CREDIT_BALANCE': return r.c_credit_balance ?? 0;
    case 'INSURANCE_BALANCE': return r.c_insurance_balance ?? 0;
    default: return 0;
  }
}

/** Green when the close can be pressed now, yellow when something comes first. */
export function nextStepColor(step: string): 'success' | 'warning' {
  return step === 'CLOSE' ? 'success' : 'warning';
}
