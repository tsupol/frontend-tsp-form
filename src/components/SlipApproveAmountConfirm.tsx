// Typed amount confirm before อนุมัติ (UI_FEEDBACK/2026-12-10_IMPLEMENT_slip_approve_confirm_amount,
// UI 64 §5.1b). Screen only — the approve RPC is unchanged and never gets what was
// typed. Every approve asks, except when the database says the amount matches the
// picture (ocr_amount_match = true): the amount differs from the picture (A), the
// system read the picture but found no amount (B), or it has not read it yet (C).
// The reviewer types the amount about to be taken; only that unlocks the button.
// Built like the bill-day question: `guard(row, run)` either runs at once or opens
// the box, and the box's confirm closes it and runs — the approve itself, its
// errors and its result stay with the caller.
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, IconText, Modal } from 'tsp-form';
import { AlertTriangle, CheckCircle2, Info, PencilLine, XCircle } from 'lucide-react';
import { fmtCurrency } from '../lib/format';
import { CurrencyInput } from './CurrencyInput';
import { SlipActionSummary } from './SlipActionSummary';
import { SlipPictureBox } from './SlipPictureBox';
import type { SubmissionRow } from './SubmissionReviewPanel';

/** Rule of §5.1b: ask unless the database says the amount matches the picture. */
export const slipNeedsAmountConfirm = (row: SubmissionRow) => row.ocr_amount_match !== true;

/** Which sentence explains the read: A differs · B unreadable · C not read yet. */
function readCase(row: SubmissionRow): 'A' | 'B' | 'C' {
  if (row.ocr_status == null || row.ocr_status === 'PENDING') return 'C';
  return row.ocr_amount != null ? 'A' : 'B';
}

/** Typed text in satang (2 decimals), or null when it is not a number. */
const toSatang = (raw: string) => {
  const n = Number(raw.replace(/,/g, '').trim());
  return raw.trim() !== '' && Number.isFinite(n) ? Math.round(n * 100) : null;
};

interface Pending {
  /** The row as it was when อนุมัติ was pressed — the box does not change case
   *  while open, even if the read finishes meanwhile (work order). */
  row: SubmissionRow;
  run: () => void;
  /** 'split' when the check runs before the split box (work order 2002 §A5): the
   *  title and button then say split, not อนุมัติ. */
  mode: 'approve' | 'split';
}

export function useSlipAmountConfirm({ onAdjust }: {
  /** Open แก้ยอด instead (offered when the typed figure is the picture's); null
   *  when the person cannot adjust this slip. */
  onAdjust: (() => void) | null;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [typed, setTyped] = useState('');
  // Messages wait until the field is left, Enter, or a pause in typing: mid-typing
  // "4710" on the way to "47100" must not flash "that is the picture's amount",
  // yet someone who types and reaches for the (greyed) mouse button still learns why.
  const [checked, setChecked] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setTyped(''); setChecked(false);
    // The field stays mounted between opens, so autoFocus would fire only once.
    const id = window.setTimeout(() => inputRef.current?.focus(), 50);
    return () => window.clearTimeout(id);
  }, [open]);

  useEffect(() => {
    if (!open || typed === '') return;
    const id = window.setTimeout(() => setChecked(true), 900);
    return () => window.clearTimeout(id);
  }, [open, typed]);

  const guard = (row: SubmissionRow, run: () => void, mode: 'approve' | 'split' = 'approve') => {
    if (!slipNeedsAmountConfirm(row)) { run(); return; }
    setPending({ row, run, mode });
    setOpen(true);
  };

  const row = pending?.row ?? null;
  const kind = row ? readCase(row) : 'C';
  const typedSatang = toSatang(typed);
  const amountSatang = row ? Math.round(row.amount * 100) : null;
  const matches = typedSatang != null && typedSatang === amountSatang;
  const isOcrFigure = !matches && kind === 'A' && row?.ocr_amount != null
    && typedSatang === Math.round(row.ocr_amount * 100);

  const close = () => setOpen(false);
  const confirm = () => {
    if (!matches || !pending) return;
    setOpen(false);
    pending.run();
  };
  const goAdjust = () => { setOpen(false); onAdjust?.(); };

  const amountText = row ? fmtCurrency(row.amount) : '';
  const takingLine = row && (row.amount_adjusted
    ? t('slipApproveConfirm.takingAdjusted', { amount: amountText, customer: fmtCurrency(row.customer_amount ?? row.amount) })
    : t('slipApproveConfirm.takingCustomer', { amount: amountText }));
  const readLine = row && (kind === 'A'
    ? t('slipApproveConfirm.readA', { amount: fmtCurrency(row.ocr_amount ?? 0) })
    : kind === 'B' ? t('slipApproveConfirm.readB') : t('slipApproveConfirm.readC'));

  const dialog = (
    <Modal open={open} onClose={close} maxWidth="30rem" width="100%" ariaLabel={t(pending?.mode === 'split' ? 'slipApproveConfirm.titleSplit' : 'slipApproveConfirm.title')}>
      <div className="flex flex-col overflow-hidden" style={{ maxHeight: '90dvh' }} data-testid="slip-approve-confirm">
        <div className="modal-header">
          <h2 className="modal-title">{t(pending?.mode === 'split' ? 'slipApproveConfirm.titleSplit' : 'slipApproveConfirm.title')}</h2>
          <button type="button" className="modal-close-btn" onClick={close} aria-label="Close">×</button>
        </div>
        <div className="modal-content min-w-0">
          {row && (
            <div className="form-grid gap-3 pb-0">
              <SlipActionSummary row={row} />
              <div className="text-base font-medium" data-testid="slip-approve-confirm-taking">{takingLine}</div>
              <div className="alert alert-warning" data-testid={`slip-approve-confirm-read-${kind}`}>
                <AlertTriangle size={16} />
                <div className="alert-description text-sm">{readLine}</div>
              </div>
              <SlipPictureBox submissionId={row.id} className="h-56" />
              {/* Enter is caught here: an onKeyDown on the input would replace
                  MaskedInput's own key handling (its props are spread last). */}
              <div
                className="flex flex-col"
                onKeyDown={(e) => {
                  // Only Enter in the field: Enter on the แก้ยอด button must press it.
                  if (e.key !== 'Enter' || (e.target as HTMLElement).tagName !== 'INPUT') return;
                  e.preventDefault();
                  if (matches) confirm(); else setChecked(true);
                }}
              >
                <label className="form-label">{t('slipApproveConfirm.typeLabel')} <span className="text-danger-fg">*</span></label>
                {/* Left empty on purpose: never filled for the reviewer. */}
                <CurrencyInput
                  ref={inputRef}
                  value={typed}
                  onChange={(raw: string) => { setTyped(raw); setChecked(false); }}
                  onBlur={() => setChecked(true)}
                  error={checked && typed !== '' && !matches}
                  className="w-full"
                  data-testid="slip-approve-confirm-input"
                />
                {/* One line under the field that is always there, so the box never grows or
                    shrinks while typing: a hint, then green on a match or red once checked.
                    Its height is the แก้ยอด button's, which shares the line. */}
                <div className="flex items-center gap-2 mt-1.5 min-h-8 text-xs min-w-0" data-testid="slip-approve-confirm-status">
                  {matches ? (
                    <IconText startIcon={<CheckCircle2 />} className="text-success-fg" data-testid="slip-approve-confirm-match">
                      {t('slipApproveConfirm.typedOk')}
                    </IconText>
                  ) : checked && isOcrFigure ? (
                    <>
                      <IconText startIcon={<XCircle />} className="text-danger-fg" truncate data-testid="slip-approve-confirm-ocr-typed">
                        {t('slipApproveConfirm.typedOcr')}
                      </IconText>
                      {onAdjust && (
                        <Button variant="outline" size="sm" startIcon={<PencilLine />} onClick={goAdjust} className="ml-auto shrink-0" data-testid="slip-approve-confirm-adjust">
                          {t('slipAdjust.button')}
                        </Button>
                      )}
                    </>
                  ) : checked && typed !== '' ? (
                    <IconText startIcon={<XCircle />} className="text-danger-fg" truncate data-testid="slip-approve-confirm-wrong">
                      {t('slipApproveConfirm.typedWrong', { amount: amountText })}
                    </IconText>
                  ) : (
                    <IconText startIcon={<Info />} className="text-subtle" truncate>{t('slipApproveConfirm.hint')}</IconText>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
        <div className="modal-footer">
          <Button variant="ghost" size="sm" onClick={close}>{t('common.cancel')}</Button>
          <Button color="success" size="sm" onClick={confirm} disabled={!matches} data-testid="slip-approve-confirm-ok">
            {t(pending?.mode === 'split' ? 'slipApproveConfirm.confirmSplit' : 'slipApproveConfirm.confirm')}
          </Button>
        </div>
      </div>
    </Modal>
  );

  return { guard, dialog };
}
