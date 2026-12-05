// "สร้างรหัส logout" — makes the 6-digit code a customer needs to log out of the
// app (BE IMPLEMENT 2026-12-05 customer_logout_otp_1894). Used everywhere the
// reset-password button is: NNF App menu, customer page, contract page (per lessee).
//
// Flow: form (one line: an unused older code is cancelled) → done (the code,
// big, 3-3, copy, countdown from expires_at). The code is shown once — the
// database keeps no copy — so it lives only in this component's state, is
// cleared on every open and close, and closing while it is still valid asks first.

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Modal } from 'tsp-form';
import { Check, Copy, KeySquare, Loader2, RefreshCw } from 'lucide-react';
import { ApiError } from '../lib/api';
import { translateApiError } from '../lib/apiErrors';
import { createCustomerLogoutOtp, type LogoutOtpResult } from '../pages/nnf-app/nnfAppApi';
import { ActionDoneView } from '../pages/contracts/ActionDoneView';
import { ModalErrorBand } from './ModalErrorBand';
import { ConfirmDialog } from './ConfirmDialog';
import { DateTime } from './DateTime';

interface Props {
  open: boolean;
  customerId: number | null;
  customerName?: string | null;
  onClose: () => void;
}

export function CustomerLogoutOtpModal({ open, customerId, customerName, onClose }: Props) {
  const { t } = useTranslation();
  const [view, setView] = useState<'form' | 'done'>('form');
  const [result, setResult] = useState<LogoutOtpResult | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const now = useNowWhile(open && view === 'done');

  // The NNF App page clears its target on close: keep the name for the close animation.
  const lastName = useRef(customerName);
  if (customerName) lastName.current = customerName;
  const name = customerName ?? lastName.current ?? '';

  useEffect(() => {
    if (open) { setView('form'); setResult(null); setError(''); setPending(false); setConfirmClose(false); }
  }, [open]);

  const expiresMs = result ? new Date(result.expires_at).getTime() : 0;
  const expired = !!result && now >= expiresMs;

  const create = async () => {
    if (customerId == null || pending) return;
    setPending(true);
    setError('');
    try {
      const res = await createCustomerLogoutOtp(customerId);
      setResult(res);
      setView('done');
    } catch (err) {
      setError(errorText(err, t));
    } finally {
      setPending(false);
    }
  };

  const close = () => { setResult(null); onClose(); };
  // A valid code can't be shown again once the box closes: ask first.
  const handleClose = () => {
    if (pending) return;
    if (view === 'done' && !expired) setConfirmClose(true);
    else close();
  };

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="30rem" width="100%" ariaLabel={t('customer.logoutOtp.title')}>
        <div className="modal-header">
          <h2 className="modal-title">{t('customer.logoutOtp.title')}</h2>
          <button type="button" className="modal-close-btn" onClick={handleClose} aria-label={t('common.close')}>&times;</button>
        </div>

        {view === 'done' && result ? (
          <ActionDoneView
            tone={expired ? 'warning' : 'success'}
            headline={expired ? t('customer.logoutOtp.expiredHeadline') : t('customer.logoutOtp.doneHeadline')}
            contractCode={name}
            detailRows={[
              {
                label: t('customer.logoutOtp.expiresAt'),
                value: (
                  <span className="inline-flex items-center gap-1.5 flex-wrap justify-end">
                    <DateTime value={result.expires_at} showTime />
                    <span className={expired ? 'text-danger-fg' : 'text-subtle tabular-nums'} data-testid="logout-otp-left">
                      {expired
                        ? t('customer.logoutOtp.expired')
                        : t('customer.logoutOtp.timeLeft', { time: formatLeft(expiresMs - now) })}
                    </span>
                  </span>
                ),
              },
              {
                label: t('customer.logoutOtp.rules'),
                value: t('customer.logoutOtp.rulesValue', { attempts: result.max_attempts }),
              },
            ]}
            extras={<OtpBox otp={result.otp} expired={expired} />}
            secondaryAction={expired ? {
              label: t('customer.logoutOtp.createAgain'),
              startIcon: <RefreshCw size={16} />,
              onClick: () => { setResult(null); setView('form'); },
              isNextStep: true,
            } : undefined}
            onClose={handleClose}
          />
        ) : (
          <>
            <div className="modal-content flex flex-col gap-3">
              <div className="rounded-md bg-surface border border-line px-3 py-2">
                <div className="font-semibold">{name || '—'}</div>
              </div>
              <p className="text-sm">{t('customer.logoutOtp.confirmBody')}</p>
              <p className="text-sm text-subtle">{t('customer.logoutOtp.confirmCancelsOld')}</p>
            </div>
            <ModalErrorBand message={error} onDismiss={() => setError('')} />
            <div className="modal-footer">
              <Button variant="ghost" onClick={handleClose} disabled={pending}>{t('common.cancel')}</Button>
              <Button
                color="primary"
                onClick={create}
                disabled={pending || customerId == null}
                startIcon={pending ? <Loader2 className="animate-spin" /> : <KeySquare />}
              >
                {t('customer.logoutOtp.create')}
              </Button>
            </div>
          </>
        )}
      </Modal>

      <ConfirmDialog
        open={confirmClose}
        onClose={() => setConfirmClose(false)}
        onConfirm={() => { setConfirmClose(false); close(); }}
        title={t('customer.logoutOtp.closeTitle')}
        message={t('customer.logoutOtp.closeBody')}
        confirmLabel={t('customer.logoutOtp.closeConfirm')}
        cancelLabel={t('customer.logoutOtp.closeCancel')}
      />
    </>
  );
}

// The code, big and split 3-3 so staff can read it out; copy sends the raw 6
// digits. The old-app line (§6.1) sits under it: apps without the shop-code
// field take the password followed by the code in the password field.
function OtpBox({ otp, expired }: { otp: string; expired: boolean }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const copy = () => {
    navigator.clipboard?.writeText(otp).then(
      () => { setCopied(true); setTimeout(() => setCopied(false), 1500); },
      () => {},
    );
  };
  return (
    <div className="mt-4 flex flex-col gap-3">
      <div className="rounded-md border border-line bg-surface-shallow px-4 py-3 flex items-center justify-between gap-3">
        <span
          data-testid="logout-otp-code"
          className={`text-4xl font-semibold tabular-nums tracking-widest ${expired ? 'line-through text-subtler' : ''}`}
        >
          {otp.slice(0, 3)} {otp.slice(3)}
        </span>
        {!expired && (
          <Button
            size="sm"
            variant={copied ? 'solid' : 'outline'}
            color={copied ? 'success' : undefined}
            startIcon={copied ? <Check /> : <Copy />}
            onClick={copy}
          >
            {copied ? t('common.copied') : t('common.copy')}
          </Button>
        )}
      </div>
      {!expired && (
        <>
          <p className="text-sm">{t('customer.logoutOtp.shownOnce')}</p>
          <p className="text-xs text-subtle">
            {t('customer.logoutOtp.oldAppHint', { otp, example: `0812345678${otp}` })}
          </p>
        </>
      )}
    </div>
  );
}

// Ticks once a second while the code is on screen, for the countdown.
function useNowWhile(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

function formatLeft(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function errorText(err: unknown, t: ReturnType<typeof useTranslation>['t']): string {
  if (err instanceof ApiError) {
    if (err.code === 'CORE.AUTH.PERMISSION_DENIED') return t('customer.logoutOtp.errNoPermission');
    if (err.code === 'AUTH.CUSTOMER.ACCOUNT_NOT_FOUND') return t('customer.logoutOtp.errNotFound');
    return translateApiError(err, t) || err.message;
  }
  // No answer (network dropped): we can't tell whether a code was made, so the
  // way out is to make a new one — that cancels any code that did get made.
  return t('customer.logoutOtp.errNoAnswer');
}
