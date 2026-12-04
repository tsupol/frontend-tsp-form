import type { ReadinessItem } from './ReadinessChecklist';
import { DISCOUNT_GATE_ERROR_CODES, asDiscountGate } from './DiscountGateBox';

/**
 * Pull the inner checklist out of a failed `fn_bill_contract_open`. The envelope
 * code alone ("contract is not ready") tells the user nothing actionable; the
 * list it carries is the same shape the validate call returns.
 */
export function readinessErrorsFromApiError(err: unknown): ReadinessItem[] | null {
  const e = err as { code?: string; messageParams?: { errors?: unknown } } | null;
  // The open call refuses a discount still waiting, stale or refused with the
  // gate itself as params (mig 1884): shown as the same discount line the
  // readiness check gives, so the user sees the status and not a bare refusal.
  if (e?.code && DISCOUNT_GATE_ERROR_CODES.has(e.code) && asDiscountGate(e.messageParams)) {
    return [{ code: 'CONTRACT.STATE.DISCOUNT_APPROVAL_REQUIRED', detail: e.messageParams, fix_rpc: null }];
  }
  if (!e || e.code !== 'SALE.VALIDATION.CONTRACT_NOT_READY') return null;
  const inner = e.messageParams?.errors;
  if (!Array.isArray(inner)) return null;
  return inner.filter(
    (row): row is ReadinessItem =>
      !!row && typeof row === 'object' && typeof (row as ReadinessItem).code === 'string',
  );
}
