import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Input, IconText } from 'tsp-form';
import { AlertTriangle, CheckCircle, Clock, ExternalLink, Info, XCircle } from 'lucide-react';
import { apiClient, ApiError } from '../../../lib/api';
import { translateApiError } from '../../../lib/apiErrors';
import { approvalPath } from '../../../lib/approvalLinks';
import { DateTime } from '../../../components/DateTime';
import { fmtCurrency } from '../../../lib/format';
import { useInvalidateContract } from './useContractQuery';

// ============================================================================
// The discount gate of a FIN2 contract (work order 2026-12-04
// contract_discount_approval, mig 1884): one box that says where the agreed
// price stands against the company's discount ceiling and offers the next step
// the backend allows.
//
// Everything comes from the backend — the status, every figure, and which
// button shows (`fix_rpc`). Nothing here works out a ceiling, a percent or a
// permission. Used by the price step and by every readiness list, so the line
// reads the same wherever it appears — never as a bare "no permission".
// ============================================================================

export const DISCOUNT_GATE_CODES = new Set([
  'CONTRACT.STATE.DISCOUNT_APPROVAL_REQUIRED',
  'CONTRACT.STATE.NEGOTIATION_APPROVAL_REQUIRED',
]);

/** The open call's refusals that carry a gate as their params. */
export const DISCOUNT_GATE_ERROR_CODES = new Set([
  'SALE.STATE.DISCOUNT_PENDING_APPROVAL',
  'SALE.STATE.DISCOUNT_APPROVAL_STALE',
  'SALE.STATE.DISCOUNT_REJECTED',
]);

export type DiscountGateStatus =
  | 'NOT_NEEDED' | 'NEEDS_REQUEST' | 'PENDING' | 'APPROVED'
  | 'EXCEEDS_APPROVED' | 'STALE' | 'REJECTED' | 'EXPIRED';

export interface DiscountGateRequest {
  id: number;
  status: string;
  requested_by_name: string | null;
  requested_at: string | null;
  requested_reason: string | null;
  expires_at: string | null;
  decided_by_name: string | null;
  decision_at: string | null;
  decision_reason: string | null;
}

export interface DiscountGate {
  status: DiscountGateStatus;
  blocks: boolean;
  reason: string | null;
  contract_id?: number;
  down_payment?: number | null;
  installment_amount?: number | null;
  term_months?: number | null;
  requested_discount_percent?: number | null;
  max_discount_percent?: number | null;
  min_installment_amount?: number | null;
  approved_discount_percent?: number | null;
  required_role_code?: string | null;
  request?: DiscountGateRequest | null;
}

/** Reads a gate out of whatever carries it (a readiness `detail`, an error's `params`). */
export function asDiscountGate(value: unknown): DiscountGate | null {
  if (!value || typeof value !== 'object') return null;
  const g = value as Partial<DiscountGate>;
  return typeof g.status === 'string' ? (g as DiscountGate) : null;
}

const pct1 = (v: number | null | undefined) => (v == null ? '—' : Number(v).toFixed(1));
// A ceiling is a setting (25, 35, 60): shown as set, with no forced decimal.
const pctPlain = (v: number | null | undefined) =>
  v == null ? '—' : new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 }).format(Number(v));

type Tone = 'warning' | 'info' | 'success' | 'danger' | 'neutral';

const TONE: Record<Exclude<DiscountGateStatus, 'NOT_NEEDED'>, Tone> = {
  NEEDS_REQUEST: 'warning',
  PENDING: 'info',
  APPROVED: 'success',
  EXCEEDS_APPROVED: 'warning',
  STALE: 'warning',
  REJECTED: 'danger',
  EXPIRED: 'neutral',
};

const ICON: Record<Tone, typeof Info> = {
  warning: AlertTriangle,
  info: Clock,
  success: CheckCircle,
  danger: XCircle,
  neutral: Info,
};

const fixOf = (rpc: string | null | undefined) => (rpc ? rpc.replace(/^api\./, '') : null);

export interface DiscountGateBoxProps {
  gate: DiscountGate;
  /** The step the backend offers this user (`fix_rpc`); null = status only, no buttons. */
  fixRpc: string | null | undefined;
  contractId: number;
  /** Called after any action here. The contract and every readiness check are
   *  re-read by the box itself; this is for whatever else the host holds. */
  onChanged?: (change: { kind: 'request' | 'cancel' | 'useMin'; installment?: number }) => void;
}

export function DiscountGateBox({ gate, fixRpc, contractId, onChanged }: DiscountGateBoxProps) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<'request' | 'cancel' | 'useMin' | null>(null);
  const [error, setError] = useState('');
  const queryClient = useQueryClient();
  const invalidateContract = useInvalidateContract();

  if (gate.status === 'NOT_NEEDED') return null;

  const tone = TONE[gate.status] ?? 'neutral';
  const Icon = ICON[tone];
  const req = gate.request ?? null;
  const fix = fixOf(fixRpc);
  const role = gate.required_role_code
    ? t(`role.${gate.required_role_code}`, { defaultValue: gate.required_role_code })
    : '';
  const minInstallment = gate.min_installment_amount != null ? fmtCurrency(gate.min_installment_amount) : null;

  const run = async (kind: 'request' | 'cancel' | 'useMin', call: () => Promise<unknown>) => {
    setBusy(kind);
    setError('');
    try {
      await call();
      setReason('');
      invalidateContract(contractId);
      queryClient.invalidateQueries({ queryKey: ['contract-readiness'] });
      onChanged?.({
        kind,
        ...(kind === 'useMin' && gate.min_installment_amount != null ? { installment: gate.min_installment_amount } : {}),
      });
    } catch (err) {
      if (err instanceof ApiError) {
        // The catalog's sentence for this code is about a branch; here it can
        // only mean the user may not ask for a discount.
        setError(kind === 'request' && err.code === 'SALE.AUTH.PERMISSION_DENIED'
          ? t('discountGate.requestDenied')
          : translateApiError(err, t) || err.message);
      } else {
        setError(String(err));
      }
    } finally {
      setBusy(null);
    }
  };

  const sendRequest = () => run('request', () => apiClient.rpc('fn_contract_negotiation_request', {
    p_contract_id: contractId,
    p_requested_reason: reason.trim() || null,
  }));

  const cancelRequest = () => req && run('cancel', () => apiClient.rpc('fn_negotiation_cancel', {
    p_request_id: req.id,
    p_note: null,
  }));

  // "Use the lowest installment the branch may give": same down and term, the
  // backend's own minimum — never a figure worked out here.
  const useMin = () => gate.min_installment_amount != null && run('useMin', () =>
    apiClient.rpc('fn_contract_apply_negotiation', {
      p_contract_id: contractId,
      p_installment_amount: gate.min_installment_amount,
      ...(gate.term_months != null ? { p_value_month: gate.term_months } : {}),
      ...(gate.down_payment != null ? { p_down_payment: gate.down_payment } : {}),
    }));

  // ── What the box says ──────────────────────────────────────────────
  const headline = (() => {
    switch (gate.status) {
      case 'NEEDS_REQUEST':
        return t('discountGate.needsRequest', {
          requested: pct1(gate.requested_discount_percent), max: pctPlain(gate.max_discount_percent),
        });
      case 'PENDING': return t('discountGate.pending', { role });
      case 'APPROVED': return t('discountGate.approved', { approved: pct1(gate.approved_discount_percent) });
      case 'EXCEEDS_APPROVED':
        return t('discountGate.exceedsApproved', { approved: pct1(gate.approved_discount_percent), min: minInstallment ?? '—' });
      case 'STALE': return t('discountGate.stale');
      case 'REJECTED': return t('discountGate.rejected');
      case 'EXPIRED': return t('discountGate.expired');
    }
  })();

  const lines: React.ReactNode[] = [];
  if (gate.status === 'NEEDS_REQUEST' && minInstallment) {
    lines.push(t('discountGate.minInstallmentSelf', { amount: minInstallment }));
  }
  if (gate.status === 'APPROVED' && minInstallment) {
    lines.push(t('discountGate.minInstallmentApproved', { amount: minInstallment }));
  }
  if (gate.status === 'PENDING' && req) {
    lines.push(
      <span className="inline-flex flex-wrap items-baseline gap-x-1">
        <span>{t('discountGate.sentBy', { name: req.requested_by_name ?? '—' })}</span>
        {req.requested_at && <DateTime value={req.requested_at} showTime />}
        {req.expires_at && (
          <>
            <span>· {t('discountGate.expires')}</span>
            <DateTime value={req.expires_at} showTime />
          </>
        )}
      </span>,
    );
    if (req.requested_reason) lines.push(t('discountGate.requestReason', { reason: req.requested_reason }));
  }
  if (gate.status === 'REJECTED' && req?.decision_reason) {
    lines.push(t('discountGate.rejectReason', { reason: req.decision_reason }));
  }

  // ── What this user can do ──────────────────────────────────────────
  const canRequest = fix === 'fn_contract_negotiation_request';
  const canReview = fix === 'fn_negotiation_approve' && !!req;
  const canCancel = fix === 'fn_negotiation_cancel' && !!req;
  // Needs no approval, but it is still a price change: only for someone the
  // backend lets act on this gate (an accountant sees the status, no button).
  const canUseMin = !!fix && !!minInstallment
    && (gate.status === 'NEEDS_REQUEST' || gate.status === 'EXCEEDS_APPROVED');

  const alertClass = tone === 'neutral' ? 'alert' : `alert alert-${tone}`;

  return (
    <div className={alertClass} data-testid="discount-gate" data-status={gate.status}>
      <Icon size={16} />
      <div className="flex flex-col gap-2 min-w-0 flex-1">
        <div>
          <div className="alert-title">{headline}</div>
          {lines.map((line, i) => (
            <div key={i} className="alert-description">{line}</div>
          ))}
        </div>

        {canRequest && (
          <Input
            size="sm"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={t('discountGate.reasonPlaceholder')}
            disabled={!!busy}
            className="w-full"
          />
        )}

        {(canRequest || canUseMin || canCancel) && (
          <div className="flex flex-wrap gap-2">
            {canRequest && (
              <Button size="sm" color="primary" disabled={!!busy} onClick={sendRequest}>
                {busy === 'request' ? t('common.saving') : t('discountGate.sendRequest')}
              </Button>
            )}
            {canUseMin && (
              <Button size="sm" variant="outline" disabled={!!busy} onClick={useMin}>
                {busy === 'useMin' ? t('common.saving') : t('discountGate.useMin', { amount: minInstallment })}
              </Button>
            )}
            {canCancel && (
              <Button size="sm" variant="outline" color="danger" disabled={!!busy} onClick={cancelRequest}>
                {busy === 'cancel' ? t('common.saving') : t('discountGate.cancelRequest')}
              </Button>
            )}
          </div>
        )}

        {/* The approver decides on the approvals page, where the full request is. */}
        {canReview && (
          <Link
            to={approvalPath('NEGOTIATION', req!.id)}
            className="text-sm font-medium text-primary-fg hover:underline inline-flex self-start"
          >
            <IconText endIcon={<ExternalLink />}>{t('discountGate.review')}</IconText>
          </Link>
        )}

        {error && <div className="text-sm text-danger-fg">{error}</div>}
      </div>
    </div>
  );
}
