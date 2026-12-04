import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../lib/api';

export type BillActionCode =
  | 'ADD_PAYMENT'
  | 'CONFIRM_PAYMENT'
  | 'VOID_PAYMENT'
  | 'ADD_LINE'
  | 'EDIT_LINE'
  | 'REMOVE_LINE'
  | 'CONVERT_TO_GIFT'
  | 'SUBMIT_APPROVAL'
  | 'REVIEW_APPROVAL'
  | 'CANCEL_APPROVAL'
  | 'CANCEL_BILL'
  | 'VOID_BILL'
  | 'CANCEL_CLOSED_DAY'
  | 'REVERSE_BILL'
  | 'REVERSE_CREDIT_NOTE'
  // mig 1159: waive the late fee on an already-issued CONTRACT_FEE bill
  | 'WAIVE_LATE_FEE';

export type BillActionCategory = 'PAYMENT' | 'LINE' | 'APPROVAL' | 'LIFECYCLE';

export type BillBlockingReason =
  | 'status_not_allowed'
  | 'bill_purpose_not_match'
  | 'bill_is_a_reversal'
  | 'pending_approval_blocks'
  | 'not_paid_in_full'
  | 'permission_denied'
  // CANCEL_CLOSED_DAY day-close guards (mig 953+954). The three lifecycle verbs
  // are mutually exclusive: a bill's day is either closed (only CANCEL_CLOSED_DAY)
  // or not (only CANCEL_BILL/VOID_BILL), and a reversed bill blocks all of them.
  | 'day_closed'
  | 'day_not_closed'
  | 'bill_already_reversed'
  // WAIVE_LATE_FEE guards (mig 1159): not a late-fee bill / nothing unpaid left to waive
  | 'charge_type_not_match'
  | 'nothing_remaining'
  // Previous-day guards (mig 1213). fn_bill_cancel has always refused a PAID bill
  // while the branch's earlier day was still open; now the evaluator says so up
  // front instead of letting the click fail. Two distinct cases:
  //   previous_day_not_closed — the bill is today's; close `unclosed_date` and retry
  //   previous_day_bill       — the bill belongs to that still-open earlier day and
  //                             its type must not be cancelled now: contract-open or
  //                             device-sale bills (mig 1590). Other bills of an open
  //                             earlier day can be cancelled, so this no longer blocks.
  | 'previous_day_not_closed'
  | 'previous_day_bill'
  // The shop's payment request locks the contract's opening bill once the shop
  // submits its close-out (mig 1250). `blocking_params.code` names the error the
  // RPC would answer, so the button says exactly what a failed call would.
  | 'partner_settlement_locked'
  // mig 1278: the shop's branch only manages its contract-opening bill. Every
  // button on a fund-money bill (installment, penalty, early payoff, fee,
  // wallet) is closed to the shop — the fund's finance desk owns those.
  | 'partner_bill_not_managed'
  // mig 1883: a wallet journal (JN, CONTRACT_WALLET) is never cancelled on its
  // own — cancelling its parent bill reverses it. `blocking_params` carries
  // bill_id/bill_code and parent_bill_id/parent_bill_code/parent_status;
  // parent_bill_id is null on old data that has no parent.
  | 'wallet_journal_cancel_parent';

/** Facts behind a blocking reason, for interpolation into its message.
 *  Populated only for the mig-1213 previous-day reasons; `null` otherwise. */
export interface BillBlockingParams {
  bill_date?: string;
  unclosed_date?: string;
  today?: string;
  // Open-ended: a later migration can add facts to a reason without this type
  // having to know them, and the message just interpolates whatever arrives.
  [key: string]: unknown;
}

export interface BillAction {
  action_code: BillActionCode;
  category: BillActionCategory;
  rpc_name: string;
  is_available: boolean;
  blocking_reason: BillBlockingReason | null;
  blocking_params: BillBlockingParams | null;
  require_pin: boolean;
  /** mig 1278: whether THIS caller must supply a branch PIN. `require_pin` is the
   *  action's own setting and ignores who is asking; this one is per-caller — a
   *  company admin cancelling a paid bill gets `false` and sends no PIN. Always
   *  decide the PIN dialog from this field, never from `require_pin`. */
  pin_required: boolean;
  creates_credit_note: boolean;
  target_status: string | null;
  sort_order: number;
  required_permission?: string | null;
}

export interface BillActionsResponse {
  bill_id: number;
  code_display: string;
  status: string;
  bill_purpose: string;
  total_amount: number;
  paid_amount: number;
  has_pending_approval: boolean;
  pending_approval_count: number;
  pending_approval_total: number;
  remaining_amount: number;
  role_code: string;
  actions: BillAction[];
}

/** Whether THIS user must type a branch PIN to cancel the bill: read off the
 *  evaluator (mig 1278), never hard-coded. The three lifecycle verbs are mutually
 *  exclusive, so whichever one is offered decides. */
export function billCancelPinRequired(actions: BillAction[]): boolean {
  const verb = (['CANCEL_BILL', 'VOID_BILL', 'REVERSE_BILL'] as const)
    .map(code => actions.find(a => a.action_code === code && a.is_available))
    .find(Boolean);
  return verb?.pin_required ?? true;
}

const STALE_TIME = 30 * 1000;

export function useBillActions(billId: number | null) {
  const query = useQuery({
    queryKey: ['bill-actions', billId],
    queryFn: () => apiClient.rpc<BillActionsResponse>('fn_bill_available_actions', {
      p_bill_id: billId,
    }),
    enabled: billId != null,
    staleTime: STALE_TIME,
  });

  const getAction = (code: BillActionCode): BillAction | undefined =>
    query.data?.actions.find(a => a.action_code === code);

  const isAvailable = (code: BillActionCode): boolean =>
    getAction(code)?.is_available ?? false;

  return {
    ...query,
    getAction,
    isAvailable,
  };
}
