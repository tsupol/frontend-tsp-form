// หมายเลขร้านค้า of a QR-only account (work order 2026-11-27 slip_merchant_ref_account_match §2–§4).
//
// The 15-digit "หมายเลขร้านค้า1" a bank prints on slips. With it the database can
// tell which of a branch's accounts a slip paid into; the slip-review panel then
// puts that account first. Optional — a help, not a rule (owner).
//
// It saves on its own, like the QR above it (fn_bank_account_merchant_ref_set),
// apart from the form's Save. After a QR upload the number read from the QR is
// only offered: nothing is set until the person presses (owner: staff confirm).
// The database checks the format and duplicates; the screen only shows its answer.
// A plain Input, not a number mask: it is an identifier (leading zeros, no commas).

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Input } from 'tsp-form';
import { AlertTriangle, CheckCircle } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';

/** The QR part of fn_bank_account_qr_set's answer. */
export interface QrMerchantRefResult {
  qr_merchant_ref: string | null;
  merchant_ref: string | null;
  merchant_ref_differs: boolean;
}

interface MerchantRefSetResult {
  changed: boolean;
  merchant_ref: string | null;
  qr_merchant_ref: string | null;
  matches_qr: boolean | null;
}

export function MerchantRefField({ accountId, value, canEdit, qrResult, onQrResultDone, onSaved, onDirtyChange }: {
  accountId: number;
  /** The account's merchant_ref as last read. */
  value: string | null;
  canEdit: boolean;
  /** Set after a QR upload; drives the offer / the question. */
  qrResult: QrMerchantRefResult | null;
  /** The offer was answered or set aside. */
  onQrResultDone: () => void;
  /** Saved — the host refetches the account. */
  onSaved: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const { t } = useTranslation();
  const [current, setCurrent] = useState<string | null>(value);
  const [draft, setDraft] = useState(value ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<{ kind: 'saved' | 'cleared'; notQr: string | null } | null>(null);

  // A different account, or a fresh read from the server: start from it.
  useEffect(() => {
    setCurrent(value);
    setDraft(value ?? '');
    setError(null);
  }, [accountId, value]);

  const dirty = draft.trim() !== (current ?? '');
  useEffect(() => { onDirtyChange(dirty); }, [dirty, onDirtyChange]);

  const save = async (ref: string) => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const res = await apiClient.rpc<MerchantRefSetResult>('fn_bank_account_merchant_ref_set', {
        p_account_id: accountId,
        p_merchant_ref: ref.trim(),
      });
      setCurrent(res.merchant_ref);
      setDraft(res.merchant_ref ?? '');
      setNote({
        kind: res.merchant_ref ? 'saved' : 'cleared',
        notQr: res.matches_qr === false ? res.qr_merchant_ref : null,
      });
      onQrResultDone();
      onSaved();
    } catch (err) {
      let message = translateApiError(err, t);
      // Name the account that already has the number.
      const otherId = err instanceof ApiError ? Number(err.messageParams?.other_account_id) : NaN;
      if (err instanceof ApiError && err.code === 'CORE.CONFLICT.MERCHANT_REF_DUPLICATE' && Number.isFinite(otherId)) {
        const other = await apiClient.get<{ account_name: string; bank_name: string }[]>(
          `/v_bank_accounts?id=eq.${otherId}&select=account_name,bank_name`,
        ).catch(() => []);
        if (other[0]) message += ` · ${t('settings.bankAccounts.merchantRefUsedBy', { name: `${other[0].account_name} (${other[0].bank_name})` })}`;
      }
      setError(message);
    } finally {
      setBusy(false);
    }
  };

  const qrRef = qrResult?.qr_merchant_ref ?? null;
  const offer = !!qrRef && !current;
  const differs = !!qrRef && !!current && qrRef !== current;
  const sameAsQr = !!qrRef && !!current && qrRef === current;

  return (
    <div className="flex flex-col" data-testid="merchant-ref-field">
      <label className="form-label">{t('settings.bankAccounts.merchantRef')}</label>
      {canEdit ? (
        <div className="flex items-start gap-2">
          <div className="flex-1 min-w-0">
            <Input
              value={draft}
              onChange={e => { setDraft(e.target.value); setNote(null); setError(null); }}
              inputMode="numeric"
              placeholder="006000000000000"
              className="w-full tabular-nums"
              error={!!error}
              disabled={busy}
              data-testid="merchant-ref-input"
            />
          </div>
          <Button type="button" variant="outline" onClick={() => { void save(draft); }} disabled={busy || !dirty} data-testid="merchant-ref-save">
            {busy ? t('common.saving') : t('settings.bankAccounts.merchantRefSave')}
          </Button>
        </div>
      ) : (
        <div className="text-sm tabular-nums">{current ?? <span className="text-subtle">{t('settings.bankAccounts.merchantRefNotSet')}</span>}</div>
      )}
      {/* In the flow, not FormErrorMessage: that keeps one line's room, and the
          duplicate message (with the other account's name) runs to two. */}
      {error && <span className="text-xs text-danger-fg mt-1" data-testid="merchant-ref-error">{error}</span>}
      {note && (
        <p className="text-xs mt-1.5 text-success-fg flex items-start gap-1" data-testid="merchant-ref-saved">
          <CheckCircle size={12} className="shrink-0 mt-0.5" />
          <span>{t(note.kind === 'saved' ? 'settings.bankAccounts.merchantRefSaved' : 'settings.bankAccounts.merchantRefCleared')}</span>
        </p>
      )}
      {note?.notQr && (
        <p className="text-xs mt-1 text-warning-fg">{t('settings.bankAccounts.merchantRefNotQr', { qr: note.notQr })}</p>
      )}

      {/* After a QR upload: the number read from it, offered — never set unasked. */}
      {canEdit && offer && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md border border-line bg-surface-soft px-3 py-2" data-testid="merchant-ref-offer">
          <span className="text-sm flex-1 min-w-0 tabular-nums">{t('settings.bankAccounts.merchantRefFromQr', { ref: qrRef })}</span>
          <Button type="button" size="sm" color="primary" disabled={busy} onClick={() => { void save(qrRef!); }}>
            {t('settings.bankAccounts.merchantRefUse')}
          </Button>
        </div>
      )}
      {canEdit && differs && (
        <div className="alert alert-warning mt-2" data-testid="merchant-ref-differs">
          <AlertTriangle size={14} />
          <div className="alert-description flex flex-col gap-2">
            <span className="text-xs">{t('settings.bankAccounts.merchantRefDiffers', { qr: qrRef, current })}</span>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => { void save(qrRef!); }}>
                {t('settings.bankAccounts.merchantRefChangeTo', { ref: qrRef })}
              </Button>
              <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={onQrResultDone}>
                {t('settings.bankAccounts.merchantRefKeep')}
              </Button>
            </div>
          </div>
        </div>
      )}
      {sameAsQr && (
        <p className="text-xs mt-1.5 text-success-fg flex items-start gap-1">
          <CheckCircle size={12} className="shrink-0 mt-0.5" />
          <span>{t('settings.bankAccounts.merchantRefMatchesQr')}</span>
        </p>
      )}
      <p className="text-xs text-subtle mt-1.5">{t('settings.bankAccounts.merchantRefHint')}</p>
    </div>
  );
}
