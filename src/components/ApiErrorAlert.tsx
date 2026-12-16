import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { XCircle, ExternalLink } from 'lucide-react';
import { ApiError } from '../lib/api';
import { translateApiError } from '../lib/apiErrors';
import { ModalErrorBand } from './ModalErrorBand';
import { IconText } from 'tsp-form';

/**
 * Standard `alert alert-danger` block for a failed API call.
 *
 * Beyond translating the message, it turns an identifier conflict into a way
 * out: `INV.CONFLICT.IDENTIFIER_CONFLICT` names the asset already holding the
 * value, so the alert offers a link to it. That is the whole point of the
 * error — staff hit it when the device is already registered but they searched
 * by an identifier the import never carried, and "duplicate" alone leaves them
 * stuck. The link only renders when the backend actually sent the asset id
 * (it degrades to `{type, value}` if the conflicting row vanishes mid-request).
 *
 * Pass either a caught error (preferred — enables the link) or a plain string
 * for callers that only kept the message.
 */
export function ApiErrorAlert({
  error,
  className = 'alert alert-danger mb-4 animate-pop-in',
}: {
  error: unknown;
  className?: string;
}) {
  const { t } = useTranslation();

  if (!error) return null;

  const message = typeof error === 'string' ? error : translateApiError(error, t);
  if (!message) return null;

  return (
    <div className={className}>
      <XCircle size={16} />
      <div className="flex flex-col gap-1 min-w-0">
        <span>{message}</span>
        <ErrorWayOutLink error={error} />
      </div>
    </div>
  );
}

/**
 * The same error as a write-modal's submit error: placed between
 * `.modal-content` and `.modal-footer` (see ModalErrorBand), so it shows above
 * the button that caused it however far the form is scrolled. Keeps the
 * conflict link.
 */
export function ApiErrorBand({ error, onDismiss, onNavigate }: {
  error: unknown;
  onDismiss?: () => void;
  /** Runs when the conflict link is followed in this tab — pass the modal's close,
   *  or the asset page opens underneath a modal that stays on top of it. */
  onNavigate?: () => void;
}) {
  const { t } = useTranslation();
  if (!error) return null;
  const message = typeof error === 'string' ? error : translateApiError(error, t);
  return <ModalErrorBand message={message} onDismiss={onDismiss} action={<ErrorWayOutLink error={error} onNavigate={onNavigate} />} />;
}

/**
 * The page that clears the blocker an error names, as a link — or nothing when
 * the error names none. Three cases: an identifier conflict (the asset holding
 * the value), SALE.STATE.PAYOFF_BILL_OPEN (mig 1736: the contract's open
 * payoff bill, which must be paid or cancelled before a normal installment) and
 * SALE.STATE.CANNOT_CANCEL_WALLET_JOURNAL (mig 1883: a wallet journal is
 * cancelled through its parent bill).
 */
export function ErrorWayOutLink({ error, onNavigate }: { error: unknown; onNavigate?: () => void }) {
  const { t } = useTranslation();
  if (error instanceof ApiError && error.code === 'SALE.STATE.PAYOFF_BILL_OPEN') {
    const billId = error.messageParams?.payoff_bill_id;
    const billCode = error.messageParams?.payoff_bill_code_display;
    if (typeof billId !== 'number') return null;
    return (
      <Link
        to={`/admin/accounting/bills/${billId}`}
        onClick={(e) => { if (e.button === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey) onNavigate?.(); }}
        className="text-sm font-medium text-primary-fg hover:underline inline-flex self-start"
      >
        <IconText endIcon={<ExternalLink />}>{t('paymentSubmissions.openPayoffBill', { code: typeof billCode === 'string' ? billCode : '' })}</IconText>
      </Link>
    );
  }
  if (error instanceof ApiError && error.code === 'SALE.STATE.CANNOT_CANCEL_WALLET_JOURNAL') {
    const billId = error.messageParams?.parent_bill_id;
    const billCode = error.messageParams?.parent_bill_code;
    if (typeof billId !== 'number') return null;
    return (
      <Link
        to={`/admin/accounting/bills/${billId}`}
        onClick={(e) => { if (e.button === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey) onNavigate?.(); }}
        className="text-sm font-medium text-primary-fg hover:underline inline-flex self-start"
      >
        <IconText endIcon={<ExternalLink />}>{t('accounting.bills.cancelAtParent', { code: typeof billCode === 'string' ? billCode : '' })}</IconText>
      </Link>
    );
  }
  // mig 1997: one unpaid fund charge bill of a kind per contract — the way out is
  // that bill (take the money or cancel it there).
  if (error instanceof ApiError && error.code === 'SALE.STATE.CHARGE_BILL_ALREADY_OPEN') {
    const billId = error.messageParams?.bill_id;
    const billCode = error.messageParams?.bill_code_display;
    if (typeof billId !== 'number') return null;
    return (
      <Link
        to={`/admin/accounting/bills/${billId}`}
        onClick={(e) => { if (e.button === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey) onNavigate?.(); }}
        className="text-sm font-medium text-primary-fg hover:underline inline-flex self-start"
      >
        <IconText endIcon={<ExternalLink />}>{t('fundChargeBill.openExistingBill', { code: typeof billCode === 'string' ? billCode : '' })}</IconText>
      </Link>
    );
  }
  return <ConflictAssetLink error={error} onNavigate={onNavigate} />;
}

function ConflictAssetLink({ error, onNavigate }: { error: unknown; onNavigate?: () => void }) {
  const { t } = useTranslation();

  const params = error instanceof ApiError ? error.messageParams : undefined;
  const conflictAssetId = params?.existing_asset_id;
  const conflictAssetCode = params?.existing_asset_code;
  const canLink =
    (typeof conflictAssetId === 'number' || typeof conflictAssetId === 'string') && !!conflictAssetId;
  if (!canLink) return null;

  return (
    <Link
      to={`/admin/inventory/assets/${conflictAssetId}`}
      onClick={(e) => { if (e.button === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey) onNavigate?.(); }}
      className="text-sm font-medium text-primary-fg hover:underline inline-flex self-start"
    >
      <IconText endIcon={<ExternalLink />}>
        {t('inventory.viewConflictingAsset', {
          code: typeof conflictAssetCode === 'string' ? conflictAssetCode : '',
        })}
      </IconText>
    </Link>
  );
}
