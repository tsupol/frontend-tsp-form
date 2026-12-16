// ============================================================================
// Sub-tab "ถอดออก & รหัสปลดล็อก" — the phone's passcode: does it have one, and
// clear it when the customer forgot it.
// IMPLEMENT 2026-12-16 mdm_clear_passcode_576 (the clear button) and
// mdm_security_info_577 (the check + its result line) — one card.
//
// • Clear: MDM.CLEAR_PASSCODE only. Same preview → 5 s → 4-digit code → commit
//   as erase (MdmChallengeDialog). The screen never hides or greys the button
//   by the phone's state (Lost Mode, no key, already waiting): the preview
//   answers with an error and no dialog opens. No identity check box, no reason
//   field — checking the customer is the shop's job (owner cut D2).
// • Check: anyone who sees the phone's MDM tab. Read-only, no dialog. Asked
//   only when a person presses it — never on open, never on a timer.
// • The result line prints fn_mdm_security_info as it comes; it is never
//   worked out from the clear command's own status.
// • After a press we re-read every 5 s while the answer is still owed: a check
//   for up to 1 minute, a clear for up to 3 (the backend asks the phone itself
//   about a minute after the clear lands).
// ============================================================================

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Button, IconText } from 'tsp-form';
import { LockOpen, Lock, CheckCircle2, XCircle, Loader2, ScanSearch, AlertTriangle } from 'lucide-react';
import { useAuth } from '../../../contexts/AuthContext';
import { useMyPermissions } from '../../../hooks/useMyPermissions';
import { formatRelativeAgo } from '../../../lib/format';
import { MdmChallengeDialog } from './MdmChallengeDialog';
import { MDM_NO_CACHE } from './useMdmStatus';
import {
  clearPasscodePreview, clearPasscodeCommit, fetchSecurityInfo, requestSecurityInfo, parseMdmError,
  type AssetMdmStatus, type MdmChallenge, type MdmClearPasscodePreview, type MdmSecurityInfo,
} from './mdmApi';

const POLL_MS = 5_000;
const CHECK_WINDOW_MS = 60_000;
const CLEAR_WINDOW_MS = 180_000;

/** What we are still waiting to hear about after a press. */
type Waiting =
  | { kind: 'check'; at: number; until: number }
  | { kind: 'clear'; at: number; until: number; intentId: number | null };

function stillOwed(w: Waiting | null, d: MdmSecurityInfo | undefined): boolean {
  if (!w || Date.now() > w.until) return false;
  if (!d) return true;
  if (w.kind === 'check') return d.pending != null;
  const last = d.last_clear_passcode;
  // The clear we sent has not shown up yet, or has but the phone's answer is not in.
  if (!last || (w.intentId != null && last.intent_id !== w.intentId)) return true;
  return last.passcode_present_after == null;
}

export function MdmPasscodeCard({ status, onChanged }: {
  status: AssetMdmStatus;
  onChanged: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const { hasPermission } = useMyPermissions();
  const mayClear = hasPermission('MDM.CLEAR_PASSCODE');

  const serial = status.serial_number;
  const actorId = user?.user_id ?? null;
  const ready = actorId != null && !!serial;

  const [waiting, setWaiting] = useState<Waiting | null>(null);
  const [busy, setBusy] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [challenge, setChallenge] = useState<MdmChallenge | null>(null);
  const [preview, setPreview] = useState<MdmClearPasscodePreview | null>(null);
  const [dialogError, setDialogError] = useState<string | null>(null);

  const info = useQuery({
    queryKey: ['mdm-security-info', serial],
    queryFn: () => fetchSecurityInfo(serial!),
    enabled: !!serial,
    ...MDM_NO_CACHE,
    refetchInterval: (q) => (stillOwed(waiting, q.state.data) ? POLL_MS : false),
  });

  // The answer is in: the "waiting for the phone" notice is no longer true.
  // Only a read made after the press counts. Running out of time leaves the
  // notice — the phone really hasn't answered.
  useEffect(() => {
    if (waiting && info.data && info.dataUpdatedAt > waiting.at
      && Date.now() <= waiting.until && !stillOwed(waiting, info.data)) {
      setWaiting(null);
      setNotice(null);
    }
  }, [info.data, info.dataUpdatedAt, waiting]);

  // Inside a sentence, so Thai keeps "ที่แล้ว".
  const rel = (iso: string | null | undefined) => formatRelativeAgo(iso, i18n.language, { thSuffix: true }).rel;

  const check = async () => {
    if (!ready) return;
    setBusy(true); setPageError(null); setNotice(null);
    try {
      await requestSecurityInfo(serial!, actorId!);
      setNotice(t('asset.mdm.passcode.checkSent'));
      setWaiting({ kind: 'check', at: Date.now(), until: Date.now() + CHECK_WINDOW_MS });
      info.refetch();
    } catch (e) {
      setPageError(parseMdmError(e, t).message);
    } finally {
      setBusy(false);
    }
  };

  const startClear = async () => {
    if (!ready) return;
    setBusy(true); setPageError(null); setNotice(null); setDialogError(null);
    try {
      const res = await clearPasscodePreview(serial!, actorId!);
      if (!res.challenge) {
        setPageError(t('asset.mdm.danger.noChallenge'));
        return;
      }
      setPreview(res);
      setChallenge(res.challenge);
    } catch (e) {
      // Lost Mode / no key / already waiting: the reason shows here, no dialog.
      setPageError(parseMdmError(e, t).message);
    } finally {
      setBusy(false);
    }
  };

  const closeDialog = () => { setChallenge(null); setDialogError(null); };

  const confirm = async (code: string) => {
    if (!ready || !challenge) return;
    setBusy(true); setDialogError(null);
    try {
      const res = await clearPasscodeCommit(serial!, actorId!, challenge.challenge_id, code);
      setNotice(t('asset.mdm.passcode.clearSent'));
      setWaiting({ kind: 'clear', at: Date.now(), until: Date.now() + CLEAR_WINDOW_MS, intentId: res?.intent_id ?? null });
      closeDialog();
      onChanged();
      info.refetch();
    } catch (e) {
      // Stay open: a wrong or early code is fixed by retyping or waiting.
      setDialogError(parseMdmError(e, t).message);
    } finally {
      setBusy(false);
    }
  };

  const d = info.data;
  const last = d?.last_clear_passcode;
  // The phone's latest answer is the one it gave after the last clear.
  const confirmedCleared = !!d && last?.passcode_present_after === false
    && last.verify_intent_id != null && last.verify_intent_id === d.answer_intent_id;

  const resultLine = (() => {
    if (!d) return null;
    if (d.pending) {
      return <IconText startIcon={<Loader2 className="animate-spin" />} className="text-sm text-subtle">{t('asset.mdm.passcode.asking')}</IconText>;
    }
    if (confirmedCleared) {
      return <IconText startIcon={<CheckCircle2 />} className="text-sm text-success-fg">{t('asset.mdm.passcode.cleared', { rel: rel(d.reported_at) })}</IconText>;
    }
    if (d.passcode_present === true) {
      return <IconText startIcon={<Lock />} className="text-sm">{t('asset.mdm.passcode.present', { rel: rel(d.reported_at) })}</IconText>;
    }
    if (d.passcode_present === false) {
      // Info colour: the two lock icons alone are too alike to tell apart at a glance.
      return <IconText startIcon={<LockOpen />} className="text-sm text-info-fg">{t('asset.mdm.passcode.absent', { rel: rel(d.reported_at) })}</IconText>;
    }
    return <span className="text-sm text-subtler">{t('asset.mdm.passcode.notChecked')}</span>;
  })();

  // Long lines: plain text that wraps (IconText never wraps).
  const dialogExtras = preview && (
    <div className="flex flex-col gap-2 text-sm">
      {preview.passcode_present === false && (
        <div className="alert alert-warning">
          <AlertTriangle size={16} className="shrink-0" />
          <span>{t('asset.mdm.passcode.alreadyAbsent', { rel: rel(preview.passcode_reported_at) })}</span>
        </div>
      )}
      {preview.contract_code && <p>{t('asset.mdm.passcode.contractLine', { contract: preview.contract_code })}</p>}
      <p className="text-subtle">
        {t('asset.mdm.passcode.lastSeenLine', {
          rel: preview.last_seen_at ? rel(preview.last_seen_at) : t('asset.mdm.passcode.never'),
          minutes: preview.expires_in_minutes ?? 30,
        })}
      </p>
    </div>
  );

  return (
    <div className="border border-line rounded-md p-4 flex flex-col gap-3" data-testid="mdm-passcode-card">
      <div>
        <h3 className="text-sm font-semibold">{mayClear ? t('asset.mdm.passcode.heading') : t('asset.mdm.passcode.headingCheckOnly')}</h3>
        {mayClear && <p className="text-xs text-subtle mt-0.5">{t('asset.mdm.passcode.intro')}</p>}
      </div>

      {info.isError
        ? <div className="alert alert-danger"><XCircle size={16} className="shrink-0" /><span>{parseMdmError(info.error, t).message}</span></div>
        : resultLine}

      {pageError && <div className="alert alert-danger"><XCircle size={16} className="shrink-0" /><span>{pageError}</span></div>}
      {notice && (
        <div className="alert alert-success">
          <CheckCircle2 size={16} className="shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {mayClear && (
          <Button variant="outline" size="sm" startIcon={<LockOpen />} disabled={busy || !ready} onClick={startClear}>
            {t('asset.mdm.passcode.clearButton')}
          </Button>
        )}
        <Button variant="outline" size="sm" startIcon={<ScanSearch />} disabled={busy || !ready} onClick={check}>
          {t('asset.mdm.passcode.checkButton')}
        </Button>
      </div>

      <MdmChallengeDialog
        challenge={challenge}
        serial={serial ?? '—'}
        title={t('asset.mdm.passcode.dialogTitle')}
        body={t('asset.mdm.passcode.dialogBody')}
        confirmLabel={t('asset.mdm.passcode.clearButton')}
        tone="warning"
        extraFields={dialogExtras || undefined}
        busy={busy}
        error={dialogError}
        onDismissError={() => setDialogError(null)}
        onConfirm={confirm}
        onClose={closeDialog}
      />
    </div>
  );
}
