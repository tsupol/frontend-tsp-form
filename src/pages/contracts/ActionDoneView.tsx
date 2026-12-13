import { useCallback, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Badge, Button } from 'tsp-form';
import { AlertTriangle, ArrowRight, CheckCircle, ExternalLink, Info, Printer, Download, Loader2, XOctagon } from 'lucide-react';
import { apiClient } from '../../lib/api';
import { printWithMarker } from '../../lib/printDoc';
import { useBillPdfDownload } from '../../hooks/useBillPdfDownload';
import { BillReceipt } from './workspace/BillReceipt';
import { middleClick } from '../../lib/middleClick';

export type ActionDoneTone = 'success' | 'warning' | 'danger' | 'neutral';

export type BadgeColor = 'default' | 'info' | 'success' | 'warning' | 'danger';

export interface ActionDoneDetailRow {
  label: string;
  value: ReactNode;
  emphasis?: boolean;
}

export interface ActionDoneStateTransition {
  from: string;
  to: string;
  /** Badge color for the "to" state. Defaults match the action tone. */
  toColor?: BadgeColor;
  /** Badge color for the "from" state. Defaults to "info". */
  fromColor?: BadgeColor;
}

export interface ActionDoneSecondaryAction {
  label: string;
  /** Called BEFORE onClose so the parent can navigate/select. The done view itself does not call onClose after — the secondary's onClick should call onClose if it wants to dismiss. */
  onClick: () => void;
  /** The page this button leads to, if it leads to one: ctrl/middle-click then opens it in a new tab (and leaves the window open) instead of calling onClick. */
  to?: string;
  startIcon?: ReactNode;
  endIcon?: ReactNode;
  /** When the action only produced something that still needs work (a draft), the secondary IS the next step: it takes the primary colour and Done drops to outline. */
  isNextStep?: boolean;
}

export interface ActionDoneViewProps {
  /** Big bold headline (e.g. "Payment recorded", "Contract terminated"). */
  headline: string;
  /** Subtitle shown under the headline — typically a contract code, PO code, or asset code. */
  contractCode: string;
  /** Makes the subtitle code a link to that page (ctrl/middle-click opens a new tab).
   *  `onNavigate` runs on a plain click only — use it to close the host modal. */
  contractLink?: { to: string; onNavigate?: () => void };
  /** Action tone — drives icon + accent color. Default: success. */
  tone?: ActionDoneTone;
  /** Optional state badge: from → to. */
  stateTransition?: ActionDoneStateTransition;
  /** Receipt-style key/value rows. */
  detailRows?: ActionDoneDetailRow[];
  /** Free-form slot below the rows (banners, device movements, lists). */
  extras?: ReactNode;
  /** If set, a secondary "View bill" button opens a nested receipt modal for this bill id. */
  billId?: number | null;
  /** Optional explicit secondary button (e.g. "Open PO", "View asset"). Rendered to the left of Done. With billId set it shows only when isNextStep — an unpaid bill still needs its next step. */
  secondaryAction?: ActionDoneSecondaryAction;
  /** Done button label override. Default: t('common.done'). */
  doneLabel?: string;
  /** Done button color override. Default: 'primary'. */
  doneColor?: 'primary' | 'danger';
  /** Required — closes the parent modal. */
  onClose: () => void;
}

const TONE_ICON = {
  success: CheckCircle,
  warning: AlertTriangle,
  danger: XOctagon,
  neutral: Info,
} as const;

const TONE_COLOR_CLASS: Record<ActionDoneTone, string> = {
  success: 'text-success',
  warning: 'text-warning-fg',
  danger: 'text-danger',
  neutral: 'text-info-fg',
};

/**
 * Stay-open success view for contract action modals.
 *
 * Replaces the pattern of auto-close + snackbar with an in-modal confirmation
 * showing what actually happened — bill code, state transition, asset movements,
 * etc. — so the user can verify the result before dismissing.
 *
 * The host modal renders this inside its `modal-content` area. This component
 * provides the modal-content body and the modal-footer.
 */
export function ActionDoneView({
  headline,
  contractCode,
  contractLink,
  tone = 'success',
  stateTransition,
  detailRows,
  extras,
  billId,
  secondaryAction,
  doneLabel,
  doneColor = 'primary',
  onClose,
}: ActionDoneViewProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { downloading: downloadingPdf, download: downloadPdf } = useBillPdfDownload();
  const [printReady, setPrintReady] = useState(false);

  // Direct print — no preview modal. Same portal pattern as BillsPage/ContractDetailPanel
  // so the @page box gets the receipt unscaled and unclipped.
  const handlePrintBill = useCallback(async () => {
    if (billId == null) return;
    try {
      const billRows = await queryClient.fetchQuery({
        queryKey: ['bill-detail', billId],
        queryFn: () => apiClient.get<unknown[]>(`/v_bill_detail?bill_id=eq.${billId}`).then(rows => rows[0] ?? null),
      });
      const branchId = (billRows as { branch_id?: number } | null)?.branch_id;
      if (branchId != null) {
        await queryClient.fetchQuery({
          queryKey: ['branch-info', branchId],
          queryFn: () => apiClient.get(`/v_branches?id=eq.${branchId}&select=id,name,address`).then((rows: unknown) => (rows as unknown[])[0] ?? null),
        });
      }
    } catch {
      // Fall through — receipt will show its loading state and still print empty if data fails.
    }
    setPrintReady(true);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      printWithMarker('bill');
      setPrintReady(false);
    }));
  }, [billId, queryClient]);

  const Icon = TONE_ICON[tone];
  const iconClass = TONE_COLOR_CLASS[tone];

  // Default "to" badge color from tone
  const toColor: BadgeColor = stateTransition?.toColor
    ?? (tone === 'success' ? 'success'
      : tone === 'warning' ? 'warning'
      : tone === 'danger' ? 'danger'
      : 'info');
  const fromColor: BadgeColor = stateTransition?.fromColor ?? 'info';
  const isNextStep = secondaryAction?.isNextStep === true;

  const billButtons = billId != null && (
    <>
      <Button
        variant="outline"
        startIcon={downloadingPdf ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
        disabled={downloadingPdf}
        onClick={() => downloadPdf(billId)}
      >
        {t('wizard.receipt_download')}
      </Button>
      <Button variant="outline" startIcon={<Printer size={16} />} onClick={handlePrintBill}>
        {t('wizard.receipt_print')}
      </Button>
    </>
  );

  return (
    <>
      <div className="modal-content">
        <div className="flex flex-col items-center gap-2 pt-2 pb-2 text-center">
          <Icon size={48} className={iconClass} />
          <div className="text-lg font-semibold">{headline}</div>
          {contractLink ? (
            <Link
              to={contractLink.to}
              className="text-sm text-primary-fg inline-flex items-center gap-1 no-underline hover:underline"
              onClick={(e) => { if (e.button === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey) contractLink.onNavigate?.(); }}
            >
              {contractCode}
              <ExternalLink size={12} />
            </Link>
          ) : (
            <div className="text-sm text-subtle">{contractCode}</div>
          )}
        </div>

        {stateTransition && (
          <div className="mt-3 flex items-center justify-center gap-2 flex-wrap">
            <Badge color={fromColor} size="sm">{stateTransition.from}</Badge>
            <ArrowRight size={14} className="text-subtle" />
            <Badge color={toColor} size="sm">{stateTransition.to}</Badge>
          </div>
        )}

        {detailRows && detailRows.length > 0 && (
          <div className="mt-4 rounded-md border border-line overflow-hidden">
            {detailRows.map((row, i) => (
              <div key={i} className="flex items-center justify-between px-3 py-2 border-b border-line last:border-b-0">
                <span className="text-sm text-subtle">{row.label}</span>
                <span className={`text-sm tabular-nums ${row.emphasis ? 'font-semibold' : ''}`}>
                  {row.value}
                </span>
              </div>
            ))}
          </div>
        )}

        {extras && <div className="mt-3">{extras}</div>}
      </div>

      <div className={`modal-footer${isNextStep ? ' flex-row-reverse justify-start flex-wrap' : ''}`}>
        {!isNextStep && billButtons}
        {secondaryAction && (billId == null || isNextStep) && (
          <Button
            variant={isNextStep ? 'solid' : 'outline'}
            color={isNextStep ? 'primary' : undefined}
            onClick={(e) => {
              const to = secondaryAction.to;
              if (to && (e.ctrlKey || e.metaKey)) { window.open(to, '_blank'); return; }
              secondaryAction.onClick();
            }}
            {...(secondaryAction.to ? middleClick(() => window.open(secondaryAction.to, '_blank')) : {})}
            startIcon={secondaryAction.startIcon}
            endIcon={secondaryAction.endIcon}
          >
            {secondaryAction.label}
          </Button>
        )}
        <Button color={doneColor} variant={isNextStep ? 'outline' : undefined} onClick={onClose}>
          {doneLabel ?? t('common.done', { defaultValue: 'Done' })}
        </Button>
        {isNextStep && billButtons}
      </div>

      {printReady && billId != null && createPortal(
        <div className="print-only-receipt" aria-hidden>
          <BillReceipt billId={billId} hidePrintButton />
        </div>,
        document.body,
      )}
    </>
  );
}
