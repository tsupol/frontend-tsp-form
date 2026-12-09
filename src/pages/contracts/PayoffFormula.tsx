import { Trans, useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Button, Modal, TextArea, FormErrorMessage } from 'tsp-form';
import { Calculator, Info, Loader2 } from 'lucide-react';
import { apiClient } from '../../lib/api';
import { fmtCurrency } from '../../lib/format';
import { DateTime } from '../../components/DateTime';
import { PickRow } from '../../components/PickRow';
import { ApiErrorBand } from '../../components/ApiErrorAlert';

// ============================================================================
// A fund's own early-payoff discount formula (work order 2026-12-04
// fund_payoff_formula_1887): a tier by the instalment the contract is on, and
// one step back with a reason, no approval.
//
// Every figure — the percent, the discount, the payoff — comes from the
// backend's `payoff_discount.formula`. Nothing here works out a tier or an
// amount: they change with the day and with what has been paid.
// ============================================================================

export interface PayoffFormulaStep {
  installment: number;
  pct: number;
  amount: number;
  net: number;
}

export interface PayoffFormula {
  formula_code: string;
  kind?: string;
  /** The day the figures are for — they move with the date. */
  as_of: string;
  installment_now: number;
  grace_days: number;
  step_back_tiers?: number;
  rounding_unit?: number;
  base: number;
  current: PayoffFormulaStep;
  /** null = nothing to step back to (already on the first tier). */
  step_back: PayoffFormulaStep | null;
  max_amount?: number;
  reason_required_above?: number;
  requires_approval?: boolean;
  tiers: { from_installment: number; pct: number }[];
}

/** `payoff_discount` as the contract's payoff preview carries it. */
export interface PayoffDiscountInfo {
  /** FORMULA = the fund's own formula · FIN2_CAP · FIN1_FORMULA · NONE. Absent on older servers. */
  mode?: string;
  enabled: boolean;
  commercial_model: string | null;
  max_pct: number;
  base: number;
  max_amount: number;
  formula?: PayoffFormula | null;
}

/** The formula when the contract runs on one, else null (every other mode works as before). */
export function formulaOf(discount: PayoffDiscountInfo | null | undefined): PayoffFormula | null {
  return discount?.mode === 'FORMULA' && discount.formula ? discount.formula : null;
}

export const pctText = (n: number) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(n);

/** The figures inside a muted sentence stand out: `<b>` in the strings (as AmendSignedTermsModal). */
const FIG = { b: <strong className="font-semibold text-fg tabular-nums" /> };

/** A payoffFormula sentence with its figures in `<b>`. */
export function FormulaText({ k, values, components = FIG }: {
  k: string;
  values: Record<string, string | number>;
  components?: Record<string, React.ReactElement>;
}) {
  return <Trans i18nKey={`payoffFormula.${k}`} values={values} components={components} />;
}

/** The tier the contract is on at each instalment, its own cell lit; then the grace days. */
export function PayoffTiersLine({ formula }: { formula: PayoffFormula }) {
  const { t } = useTranslation();
  const tiers = [...formula.tiers].sort((a, b) => a.from_installment - b.from_installment);
  // The tier in force: the last one whose first instalment the contract has reached.
  const nowFrom = tiers.filter(tier => tier.from_installment <= formula.installment_now).pop()?.from_installment;
  return (
    <div className="flex flex-col gap-1.5" data-testid="payoff-formula-tiers">
      <div className="text-xs font-semibold text-subtle">{t('payoffFormula.tiersTitle')}</div>
      <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${tiers.length}, minmax(0, 1fr))` }}>
        {tiers.map((tier, i) => {
          const isNow = tier.from_installment === nowFrom;
          return (
            <div
              key={tier.from_installment}
              data-now={isNow || undefined}
              className={`rounded-md border px-2 py-1.5 text-center ${isNow ? 'bg-primary-soft border-primary-border' : 'border-line'}`}
            >
              <div className={`text-xs ${isNow ? 'text-primary-fg font-medium' : 'text-subtle'}`}>
                {t(i === tiers.length - 1 ? 'payoffFormula.tierFrom' : 'payoffFormula.tier', { n: tier.from_installment })}
              </div>
              <div className="text-sm font-semibold text-fg tabular-nums">
                {t('payoffFormula.tierPct', { pct: pctText(tier.pct) })}
              </div>
            </div>
          );
        })}
      </div>
      {formula.grace_days > 0 && (
        <div className="text-xs text-subtle">
          <FormulaText k="grace" values={{ days: formula.grace_days }} />
        </div>
      )}
    </div>
  );
}

/** A discount as the company's books show it: money not collected, written as a
 *  deduction in the ordinary text colour. Green would read as a gain, which it is
 *  only for the customer. */
export const discountText = (n: number) => `−${fmtCurrency(n)}`;

function StepLabel({ kind, step }: { kind: 'current' | 'stepBack'; step: PayoffFormulaStep }) {
  return (
    <span className="flex flex-col">
      <span className="font-medium">
        <FormulaText k={kind === 'current' ? 'current' : 'stepBack'} values={{ n: step.installment, pct: pctText(step.pct) }} />
      </span>
      <span className="text-xs text-subtle tabular-nums">
        <FormulaText k="figures" values={{ discount: discountText(step.amount), net: fmtCurrency(step.net) }} components={{
          d: <strong className="font-semibold text-fg tabular-nums" />,
          b: <strong className="font-semibold text-fg tabular-nums" />,
        }} />
      </span>
    </span>
  );
}

/** "ตอนนี้อยู่งวดที่ 2 · คิด ณ 4 ธ.ค. 2026" */
function FormulaHeader({ formula }: { formula: PayoffFormula }) {
  const { t } = useTranslation();
  return (
    <div className="text-sm flex flex-wrap items-baseline gap-x-1">
      <span><FormulaText k="installmentNow" values={{ n: formula.installment_now }} /></span>
      <span className="text-subtle">· {t('payoffFormula.asOf')}</span>
      <span className="text-subtle"><DateTime value={formula.as_of} showTime={false} /></span>
    </div>
  );
}

/**
 * The tier choice in the payoff dialog: this tier (default) or one step back,
 * which needs a reason. Shown only before a payoff bill exists — once it does,
 * its own total is the figure.
 */
export function PayoffTierChoice({ formula, stepBack, onStepBackChange, reason, onReasonChange, reasonMissing, disabled }: {
  formula: PayoffFormula;
  /** null = not picked yet: neither tier is ticked. */
  stepBack: boolean | null;
  onStepBackChange: (v: boolean) => void;
  reason: string;
  onReasonChange: (v: string) => void;
  reasonMissing?: boolean;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="mb-4 flex flex-col gap-2" data-testid="payoff-formula">
      {/* The table never changes while the dialog is open: on top, so the
       *  reason field opening below does not push it around. */}
      <div className="mb-2"><PayoffTiersLine formula={formula} /></div>
      <FormulaHeader formula={formula} />
      {formula.step_back ? (
        <div role="radiogroup" aria-label={t('payoffFormula.tiersTitle')} className="flex flex-col gap-2">
          <PickRow selected={stepBack === false} onPick={() => { if (!disabled) onStepBackChange(false); }} testId="payoff-tier-current">
            <StepLabel kind="current" step={formula.current} />
          </PickRow>
          <PickRow selected={stepBack === true} onPick={() => { if (!disabled) onStepBackChange(true); }} testId="payoff-tier-back">
            <StepLabel kind="stepBack" step={formula.step_back} />
          </PickRow>
        </div>
      ) : (
        <StepLabel kind="current" step={formula.current} />
      )}
      {stepBack && formula.step_back && (
        // pb-5: room for the error line, which takes no space of its own
        <div className="flex flex-col pb-5">
          <label className="form-label">{t('payoffFormula.reasonLabel')} <span className="text-danger-fg">*</span></label>
          <TextArea
            value={reason}
            onChange={(e) => onReasonChange(e.target.value)}
            placeholder={t('payoffFormula.reasonPlaceholder')}
            rows={2}
            disabled={disabled}
            error={reasonMissing}
          />
          {reasonMissing && <FormErrorMessage error={{ message: t('payoffFormula.reasonRequired') }} />}
        </div>
      )}
    </div>
  );
}

// ── "คำนวณยอดปิด": the payoff figure, read only ──────────────────────────────

interface CalcPreview {
  late_fee_balance: number;
  summary: {
    gross: number;
    discount?: number;
    net?: number;
    wallet_offset_max: number;
    cash_required_after_wallets: number;
    /** mig 1929: the same two figures when the insurance is NOT deducted. */
    wallet_offset_keep_insurance?: number;
    cash_required_keep_insurance?: number;
  };
  wallets?: { insurance?: { balance: number } };
  payoff_discount?: PayoffDiscountInfo | null;
  open_bill?: { bill_id: number; bill_code: string; total_amount: number } | null;
}

/** One figure. `net` = the number to tell the customer: largest. `sum` = a total
 *  that is not the last word (the payoff when wallets still come off it). */
function Row({ label, value, kind }: { label: React.ReactNode; value: React.ReactNode; kind?: 'net' | 'sum' }) {
  const valueClass = kind === 'net' ? 'text-lg font-bold text-fg' : kind === 'sum' ? 'font-semibold text-fg' : 'font-medium text-fg';
  return (
    <div className="flex items-baseline justify-between gap-3 px-3 py-2">
      <span className="text-subtle">{label}</span>
      <span className={`tabular-nums text-right ${valueClass}`}>{value}</span>
    </div>
  );
}

/** One tier's discount and payoff. The tier in force is tinted; the step back is the alternative. */
function StepCard({ heading, step, now, testId }: { heading: React.ReactNode; step: PayoffFormulaStep; now?: boolean; testId: string }) {
  const { t } = useTranslation();
  return (
    <div className={`rounded-md border text-sm ${now ? 'bg-primary-soft border-primary-border' : 'border-line'}`} data-testid={testId}>
      <div className={`px-3 pt-2 text-xs ${now ? 'text-primary-fg' : 'text-subtle'}`}>{heading}</div>
      <Row label={t('payoffFormula.discount')} value={discountText(step.amount)} />
      <Row label={t('payoffFormula.net')} value={fmtCurrency(step.net)} kind="net" />
    </div>
  );
}

/** One way to close: its name, what comes off the wallets, and the transfer. */
interface CashWay { key: string; label: string; walletNote: React.ReactNode; cash: number }

/**
 * What the customer actually transfers once the wallets are used — the figure
 * staff quote, so it is as large as the payoff it replaces. With insurance there
 * are two ways and the staff member chooses: both are shown alike, neither picked.
 */
function CashRows({ ways, divider }: { ways: CashWay[]; divider?: boolean }) {
  const { t } = useTranslation();
  return (
    <div className={divider ? 'border-t border-line' : undefined} data-testid="payoff-calc-cash">
      <div className="px-3 pt-2 text-xs text-subtle">{t('payoffFormula.cashTitle')}</div>
      {ways.map(w => (
        <div key={w.key} className="flex items-center justify-between gap-3 px-3 py-2" data-testid={`payoff-calc-cash-${w.key}`}>
          <span className="flex flex-col">
            <span className="font-medium text-fg">{w.label}</span>
            <span className="text-xs text-subtle tabular-nums">{w.walletNote}</span>
          </span>
          <span className="tabular-nums text-right text-lg font-bold text-fg">{fmtCurrency(w.cash)}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * What the customer would pay to close now — asked when a customer asks in the
 * chat, so it must make nothing: it reads `fn_bill_early_payoff_preview` only.
 * "เริ่มปิดยอด" hands over to the payoff dialog, which is where a bill is made.
 */
export function PayoffCalcModal({ open, contractId, contractCode, onClose, onStart }: {
  open: boolean;
  contractId: number;
  contractCode: string;
  onClose: () => void;
  /** Opens the payoff dialog. Omitted = this user may not start a payoff now. */
  onStart?: () => void;
}) {
  const { t } = useTranslation();
  const { data: preview, isFetching, error } = useQuery({
    // The payoff dialog's own query: the same figures, fresh again when that opens.
    queryKey: ['payoff-preview', contractId],
    queryFn: () => apiClient.rpc<CalcPreview>('fn_bill_early_payoff_preview', { p_contract_id: contractId }),
    enabled: open,
    staleTime: 0,
  });

  const formula = formulaOf(preview?.payoff_discount);
  const summary = preview?.summary;
  const openBill = preview?.open_bill ?? null;

  // What comes off the wallets, ready-made by the backend (mig 1929): with
  // insurance two ways the staff member chooses between, else one.
  const walletText = (n: number) => <FormulaText k={n > 0 ? 'walletKeep' : 'walletKeepNone'} values={{ wallet: discountText(n) }} />;
  const ways: CashWay[] = !summary || openBill || summary.wallet_offset_max <= 0 ? []
    : (preview?.wallets?.insurance?.balance ?? 0) > 0 && summary.cash_required_keep_insurance != null ? [
      { key: 'use', label: t('payoffFormula.wayUse'), cash: summary.cash_required_after_wallets,
        walletNote: <FormulaText k="walletUse" values={{ wallet: discountText(summary.wallet_offset_max) }} /> },
      { key: 'keep', label: t('payoffFormula.wayKeep'), cash: summary.cash_required_keep_insurance,
        walletNote: walletText(summary.wallet_offset_keep_insurance ?? 0) },
    ] : [
      { key: 'wallet', label: t('payoffFormula.wayWallet'), cash: summary.cash_required_after_wallets,
        walletNote: <FormulaText k="walletAll" values={{ wallet: discountText(summary.wallet_offset_max) }} /> },
    ];

  return (
    <Modal open={open} onClose={onClose} maxWidth="28rem" width="100%">
      <div className="flex flex-col overflow-hidden" data-testid="payoff-calc">
        <div className="modal-header">
          <h2 className="modal-title">{t('payoffFormula.title')}</h2>
          <button type="button" className="modal-close-btn" onClick={onClose} aria-label={t('common.close')}>&times;</button>
        </div>
        <div className="modal-content flex flex-col gap-4">
          <div className="px-3 py-2.5 rounded-md bg-surface border border-line">
            <div className="font-bold text-sm">{contractCode}</div>
            <div className="text-xs text-subtle">{t('payoffFormula.previewOnly')}</div>
          </div>

          {isFetching && !preview && (
            <div className="flex items-center gap-2 py-6 justify-center text-subtle">
              <Loader2 size={18} className="animate-spin" />
              <span>{t('common.loading')}</span>
            </div>
          )}

          {preview && summary && (
            <>
              {openBill ? (
                // A payoff bill is already open: its own total is the figure.
                <div className="alert alert-info">
                  <Info size={16} />
                  <div className="alert-description tabular-nums">
                    <FormulaText k="openBill" values={{ code: openBill.bill_code, amount: fmtCurrency(openBill.total_amount) }} />
                  </div>
                </div>
              ) : formula ? (
                <>
                  <FormulaHeader formula={formula} />
                  <div className="rounded-md border border-line text-sm">
                    <Row label={t('payoffFormula.gross')} value={fmtCurrency(summary.gross)} />
                  </div>
                  <StepCard
                    now
                    testId="payoff-calc-current"
                    step={formula.current}
                    heading={<FormulaText k="current" values={{ n: formula.current.installment, pct: pctText(formula.current.pct) }} />}
                  />
                  {formula.step_back && (
                    <StepCard
                      testId="payoff-calc-step-back"
                      step={formula.step_back}
                      heading={<FormulaText k="stepBackIf" values={{ n: formula.step_back.installment, pct: pctText(formula.step_back.pct) }} />}
                    />
                  )}
                  {/* The backend's transfer figures, after the tier cards they follow from. */}
                  {ways.length > 0 && <div className="rounded-md border border-line text-sm"><CashRows ways={ways} /></div>}
                  <PayoffTiersLine formula={formula} />
                </>
              ) : (
                <div className="rounded-md border border-line text-sm">
                  <Row label={t('payoffFormula.gross')} value={fmtCurrency(summary.gross)} />
                  {(summary.discount ?? 0) > 0 && <Row label={t('payoffFormula.discount')} value={discountText(summary.discount ?? 0)} />}
                  {/* With wallets the payoff is a step, not the figure to quote: the transfer below is. */}
                  <Row label={t('payoffFormula.net')} value={fmtCurrency(summary.net ?? summary.gross)} kind={ways.length > 0 ? 'sum' : 'net'} />
                  {ways.length > 0 && <CashRows ways={ways} divider />}
                </div>
              )}

              {/* Easy to forget when quoting the payoff: the customer still owes it. */}
              {!openBill && preview.late_fee_balance > 0 && (
                <div className="text-xs text-subtle">
                  <FormulaText k="lateFeeSeparate" values={{ amount: fmtCurrency(preview.late_fee_balance) }}
                    components={{ b: <strong className="font-semibold text-warning-fg tabular-nums" /> }} />
                </div>
              )}
            </>
          )}
        </div>
        <ApiErrorBand error={error} />
        <div className="modal-footer">
          <Button onClick={onClose}>{t('common.close')}</Button>
          {onStart && (
            <Button color="primary" onClick={onStart} disabled={!preview}>
              {t('payoffFormula.start')}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}

/** The small button in the contract's money box that opens the calculator. */
export function PayoffCalcButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation();
  return (
    <Button size="sm" variant="outline" startIcon={<Calculator size={14} />} className="-my-1.5"
      onClick={onClick} data-testid="payoff-calc-open">
      {t('payoffFormula.button')}
    </Button>
  );
}
