// Shared by the device-unbound list page and its dashboard card
// (UI_FEEDBACK 2026-11-25 IMPLEMENT device_unbound_menu, mig 1762).

/** One row of GET /v_contracts_device_unbound. No next_step on purpose: the
 *  system does not decide between a device swap and a termination. */
export interface DeviceUnboundRow {
  id: number;
  code: string;
  code_display: string | null;
  branch_name: string | null;
  state: string;
  customer_name: string | null;
  customer_tel: string | null;
  activated_at: string | null;
  unbound_at: string | null;
  unbound_days: number | null;
  /** Typed by the staffer when unbinding — shown as typed, never translated. */
  unbind_reason: string | null;
  unbound_by_name: string | null;
  old_device_code: string | null;
  c_overdue_count: number | null;
  c_overdue_amount: number | null;
  c_late_fee_balance: number | null;
}
