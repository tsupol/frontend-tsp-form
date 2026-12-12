// Which installment(s) a payment slip pays — `installment_target` on every row of
// v_payment_submissions / fn_payment_submission_search (mig 1957–1959,
// UI_FEEDBACK 2026-12-12_IMPLEMENT_slip_installment_target.md, reference code in
// UI_SUMMARY/64_REFERENCE/installmentTarget.ts).
//
// Every number comes from the database. This file never counts days, guesses an
// installment or adds money up — it only picks what the screen draws.
//   - `days` is measured against the TRANSFER date (`basis_date`), not today: a
//     slip waiting overnight keeps its number. Never recompute it.
//   - `closes` says whether the installment is paid in full; never compare
//     `applied` with `due_amount` (an installment part-paid earlier closes with
//     less than its full amount). On a voided slip `closes` is always false and
//     means nothing — it never reads as "partial".
//   - `current_installment_no` is where the contract stands NOW, not what this
//     slip paid; never use it as the slip's installment.
import type { TFunction } from 'i18next';

export type TimingCode = 'EARLY' | 'ON_TIME' | 'LATE';

export interface InstallmentTargetItem {
  pay_no: number;
  /** 'YYYY-MM-DD', a calendar date. */
  due_date: string;
  /** The installment's full amount. */
  due_amount: number;
  /** PREVIEW only: what was still owed on it before this slip. */
  outstanding?: number;
  applied: number;
  closes: boolean;
  timing_code: TimingCode;
  days: number;
}

export interface InstallmentTarget {
  mode: 'PREVIEW' | 'ACTUAL' | 'PAYOFF';
  // The rest is there for PREVIEW / ACTUAL, absent for PAYOFF.
  basis_date?: string;
  basis_source?: 'SLIP_READ' | 'CUSTOMER' | 'SUBMITTED';
  count?: number;
  count_closed?: number;
  first_pay_no?: number | null;
  last_pay_no?: number | null;
  /** Of the oldest installment reached. */
  timing_code?: TimingCode | null;
  days?: number | null;
  credit_amount?: number;
  /** PREVIEW only. */
  other_pending_slips?: number;
  items?: InstallmentTargetItem[];
}

export interface TargetRow extends InstallmentTargetItem {
  /** Draw "partial". Never on a voided slip. */
  showPartial: boolean;
}

export type TargetView =
  | { kind: 'HIDDEN' }
  | { kind: 'NO_INSTALLMENT'; isPreview: boolean; creditAmount: number; otherPendingSlips: number; voided: boolean }
  | {
      kind: 'SINGLE' | 'MULTI';
      isPreview: boolean;
      voided: boolean;
      tone: 'good' | 'bad';
      headTiming: TimingCode;
      headDays: number;
      firstPayNo: number;
      lastPayNo: number;
      count: number;
      rows: TargetRow[];
      creditAmount: number;
      otherPendingSlips: number;
      basisNote: 'NONE' | 'CUSTOMER' | 'SUBMITTED';
      basisDate: string;
    };

/** `isVoided` is the slip row's own `is_voided` (not inside installment_target). */
export function toTargetView(t: InstallmentTarget | null | undefined, isVoided = false): TargetView {
  if (!t || t.mode === 'PAYOFF') return { kind: 'HIDDEN' };
  const isPreview = t.mode === 'PREVIEW';
  const voided = !isPreview && isVoided;
  const items = t.items ?? [];
  const creditAmount = t.credit_amount ?? 0;
  const otherPendingSlips = isPreview ? (t.other_pending_slips ?? 0) : 0;
  if (items.length === 0 || t.timing_code == null) {
    return { kind: 'NO_INSTALLMENT', isPreview, creditAmount, otherPendingSlips, voided };
  }
  return {
    kind: items.length === 1 ? 'SINGLE' : 'MULTI',
    isPreview,
    voided,
    tone: t.timing_code === 'LATE' ? 'bad' : 'good',
    headTiming: t.timing_code,
    headDays: t.days ?? 0,
    firstPayNo: t.first_pay_no ?? items[0].pay_no,
    lastPayNo: t.last_pay_no ?? items[items.length - 1].pay_no,
    count: items.length,
    rows: items.map((it) => ({ ...it, showPartial: !voided && !it.closes })),
    creditAmount,
    otherPendingSlips,
    basisNote: t.basis_source === 'CUSTOMER' || t.basis_source === 'SUBMITTED' ? t.basis_source : 'NONE',
    basisDate: t.basis_date ?? '',
  };
}

/** "25 days early" / "on the due date" / "119 days late". */
export function timingText(t: TFunction, code: TimingCode, days: number): string {
  return t(`paymentSubmissions.target.timing_${code}`, { count: days });
}

/**
 * The short label "No. 1–2/12 · 119 days late" — on a queue row and on the chat
 * slip card. null = no label (no target, a payoff slip, or nothing to pay).
 * `total` is the row's own `total_installments`; null drops the "/12".
 * Tone: `bad` (late) is the only coloured one; a voided slip is always `muted`.
 */
export function shortLabel(
  t: TFunction,
  target: InstallmentTarget | null | undefined,
  total: number | null | undefined,
  isVoided = false,
): { text: string; tone: 'good' | 'bad' | 'muted' } | null {
  const v = toTargetView(target, isVoided);
  if (v.kind !== 'SINGLE' && v.kind !== 'MULTI') return null;
  const timing = timingText(t, v.headTiming, v.headDays);
  const single = v.firstPayNo === v.lastPayNo;
  const key = `paymentSubmissions.target.${single ? 'shortSingle' : 'shortRange'}${total != null ? '' : 'NoTotal'}`;
  const text = t(key, { no: v.firstPayNo, first: v.firstPayNo, last: v.lastPayNo, total, timing });
  return { text, tone: v.voided ? 'muted' : v.tone };
}
