// ============================================================================
// Sub-tab 7, lower half — the company_admin actions that take a device OUT of
// enforcement permanently, plus the codes needed after one has been erased.
// IMPLEMENT 2026-08-11 (remove_enforcement_and_erase · tab7_company_admin_actions).
//
// Why these three sit together: sub-tab 7 is "getting a device out from under
// enforcement", and pause is only the temporary form of it. The full arc is
//   overdue → locked → { paused | enforcement removed | erased } → erased devices
//   come back on Activation Lock → you need the unlock codes.
// The person who erases is the person who needs the codes, so the codes live here.
//
// Visibility is by CAPABILITY, not role_code. All three RPCs reject on their own,
// but a button that only ever 403s is a support call. (The pause block above uses
// per-device may_* flags; these permissions are company-scoped and resolve from
// the asset, so they hold even once the binding is gone — which is exactly when a
// repossessed device gets wiped.)
//
// Erase is ONE button (CHANGE 2026-08-12, mig 229). It used to be two: a dry run
// the operator had to pass before the real wipe would unlock, because the DB
// refused a wet erase without a passing dry run in the last hour. That rule is
// gone — dry run is a dev/owner test, not a step for staff, and the accident it
// guarded against (a sender that ignored dry_run) was fixed at the source. The
// remaining rails are unchanged: MDM.ERASE, the Activation-Lock brick check at
// preview, and the 4-digit challenge.
//
// One erase button per stage (Ton 2026-12-15). A device at life-end (direction
// not null) is erased from the life-end sub-tab only, which gates on its own
// may_act; here the button gives way to a line that points there. Two buttons
// for the same wipe, gated by different rights, let one user press it in one
// place and be refused in the other.
// ============================================================================

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from 'tsp-form';
import { ShieldOff, Trash2, KeyRound, CheckCircle2, XCircle, ArrowRight } from 'lucide-react';
import { useAuth } from '../../../contexts/AuthContext';
import { ApiError } from '../../../lib/api';
import { useMyPermissions } from '../../../hooks/useMyPermissions';
import { ActivationLockRevealModal } from '../../nnf-extra/ActivationLockRevealModal';
import { EraseNotesLines, MdmChallengeDialog, NO_ERASE_NOTES, eraseNotesFrom, hasEraseNotes, type EraseNotes } from './MdmChallengeDialog';
import {
  removeEnforcementPreview, removeEnforcementCommit,
  erasePreview, eraseCommit, parseMdmError,
  type AssetMdmStatus, type MdmChallenge,
} from './mdmApi';

/** Which flow the one challenge dialog is currently serving. */
type Flow = 'remove' | 'erase';

export function MdmDangerZone({ status, onChanged, atLifeEnd, lifeEndLoading, onOpenLifeEnd }: {
  status: AssetMdmStatus;
  onChanged: () => void;
  /** fn_asset_mdm_life_end direction is set: erase lives on that sub-tab. */
  atLifeEnd: boolean;
  /** Not answered yet: neither the button nor the pointer, so it can't flip. */
  lifeEndLoading: boolean;
  onOpenLifeEnd: () => void;
}) {
  const { t } = useTranslation();
  const { user } = useAuth();
  // v_my_permissions, not my_capabilities: it also sees per-user grants
  // (NOTICE 2026-10-30 — company inventory holds all three since mig 1532).
  const { hasPermission } = useMyPermissions();

  // Removing the profile and erasing are commands sent to the device, so they
  // need it enrolled. The unlock codes don't — a device the customer pulled out
  // of MDM and that came back Activation-Locked is when they're needed most.
  const mayRemove = status.in_mdm && hasPermission('MDM.PROFILE_REMOVE');
  const mayErase = status.in_mdm && hasPermission('MDM.ERASE');
  const mayReveal = hasPermission('MDM.ACTIVATION_LOCK_REVEAL');
  const showErase = mayErase && !atLifeEnd && !lifeEndLoading;

  const [flow, setFlow] = useState<Flow | null>(null);
  const [challenge, setChallenge] = useState<MdmChallenge | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Banner errors — a failed PREVIEW never opens a dialog, so it needs a home. */
  const [pageError, setPageError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reconcilerNote, setReconcilerNote] = useState<string | null>(null);
  /** From the remove preview (mig 504): how many profiles come off, and whether
   *  this press also lifts the NNF app's delete protection (contract fully paid).
   *  Both pick the dialog body — a paid device can have 0 profiles left and
   *  still get a challenge, and the old body would claim a profile comes off. */
  const [removeCount, setRemoveCount] = useState(0);
  const [unprotectsApp, setUnprotectsApp] = useState(false);
  const [revealOpen, setRevealOpen] = useState(false);
  /** From the erase preview (nnf-mdm 535): set when the phone is on a contract
   *  and in for repair — the window then says whose phone is about to be wiped. */
  const [eraseNotes, setEraseNotes] = useState<EraseNotes>(NO_ERASE_NOTES);

  const actorId = user?.user_id ?? null;
  const serial = status.serial_number;
  const ready = actorId != null && !!serial;

  if (!mayRemove && !mayErase && !mayReveal) return null;

  const closeDialog = () => { setFlow(null); setChallenge(null); setError(null); };

  /** The contract-bound 409 names the contract (params.contract_code). */
  const errorText = (e: unknown): string => {
    const parsed = parseMdmError(e, t);
    if (parsed.code.toUpperCase() === 'MDM.STATE.ERASE_CONTRACT_BOUND') {
      const p = e instanceof ApiError ? (e.messageParams as Record<string, unknown> | undefined) : undefined;
      if (typeof p?.contract_code === 'string') return t('asset.mdm.danger.eraseContractBound', { contract_code: p.contract_code });
    }
    return parsed.message;
  };

  /** preview → open the dialog with the server's challenge. */
  const startFlow = async (next: Flow) => {
    if (!ready) return;
    setBusy(true); setPageError(null); setNotice(null); setError(null);
    try {
      if (next === 'remove') {
        const res = await removeEnforcementPreview(serial!, actorId!);
        setReconcilerNote(res.reconciler_note ?? null);
        setRemoveCount(res.would_remove?.length ?? 0);
        setUnprotectsApp(res.would_unprotect_nnf_app === true);
        // Nothing on the device to strip → say so and stop. No challenge exists.
        if (res.nothing_to_remove || !res.challenge) {
          setNotice(t('asset.mdm.danger.nothingToRemove'));
          return;
        }
        setChallenge(res.challenge);
      } else {
        const res = await erasePreview(serial!, actorId!);
        setEraseNotes(eraseNotesFrom(res));
        // Erasing a device whose Activation Lock is on with no key on file
        // leaves a brick. The BE refuses; warn before the dialog, not after.
        if (res.activation_lock && !res.has_bypass_key) {
          setPageError(t('asset.mdm.danger.wouldBrick'));
          return;
        }
        if (!res.challenge) {
          setPageError(t('asset.mdm.danger.noChallenge'));
          return;
        }
        setChallenge(res.challenge);
      }
      setFlow(next);
    } catch (e) {
      setPageError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  /** commit → consume the challenge. */
  const confirm = async (code: string) => {
    if (!ready || !challenge || !flow) return;
    setBusy(true); setError(null);
    try {
      if (flow === 'remove') {
        const res = await removeEnforcementCommit(serial!, actorId!, challenge.challenge_id, code);
        setReconcilerNote(res.reconciler_note ?? reconcilerNote);
        const appSent = res.nnf_app_unprotect?.action?.toUpperCase() === 'SENT';
        setNotice(
          removeCount > 0
            ? t(appSent ? 'asset.mdm.danger.removeDoneAndAppUnprotect' : 'asset.mdm.danger.removeDone')
            : t(appSent ? 'asset.mdm.danger.appUnprotectSent' : 'asset.mdm.danger.removeDone'),
        );
      } else {
        await eraseCommit(serial!, actorId!, challenge.challenge_id, code);
        setNotice(t('asset.mdm.danger.eraseQueued'));
      }
      closeDialog();
      onChanged();
    } catch (e) {
      // Stay in the dialog: CHALLENGE_INVALID / _TOO_SOON are recoverable by
      // retyping or waiting, and closing would throw away the challenge.
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const dialogCopy: Record<Flow, { title: string; body: string; confirm: string; tone: 'warning' | 'danger' }> = {
    remove: {
      title: t('asset.mdm.danger.removeTitle'),
      body: removeCount === 0 && unprotectsApp
        ? t('asset.mdm.danger.appUnprotectOnlyBody')
        : unprotectsApp
          ? t('asset.mdm.danger.removeBodyWithApp')
          : t('asset.mdm.danger.removeBody'),
      confirm: t('asset.mdm.danger.removeConfirm'),
      tone: 'warning',
    },
    erase: {
      title: t('asset.mdm.danger.eraseTitle'),
      body: t('asset.mdm.danger.eraseBody'),
      confirm: t('asset.mdm.danger.eraseConfirm'),
      tone: 'danger',
    },
  };

  return (
    <div className="border border-danger-border rounded-md p-4 flex flex-col gap-3">
      <div>
        {/* Only the codes to offer (off the MDM, or no remove/erase right):
            the remove/erase heading and its "every button asks for the serial
            and a code" line would describe buttons that aren't there. */}
        {mayRemove || showErase ? (
          <>
            <h3 className="text-sm font-semibold text-danger-fg">{t('asset.mdm.danger.heading')}</h3>
            <p className="text-xs text-subtle mt-0.5">{t('asset.mdm.danger.intro')}</p>
          </>
        ) : (
          <>
            <h3 className="text-sm font-semibold text-danger-fg">{t('asset.mdm.danger.revealOnlyHeading')}</h3>
            <p className="text-xs text-subtle mt-0.5">{t('asset.mdm.danger.revealOnlyIntro')}</p>
          </>
        )}
      </div>

      {pageError && <div className="alert alert-danger"><XCircle size={16} /><span>{pageError}</span></div>}
      {notice && (
        <div className="alert alert-success">
          <CheckCircle2 size={16} className="shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {/* Dunning re-applies the lock on the next pass while the device is still
          overdue — the operator has to know the unlock may not stick. */}
      {reconcilerNote && <div className="alert alert-info"><span>{reconcilerNote}</span></div>}

      {!serial && <p className="text-xs text-subtler">{t('asset.mdm.danger.noSerial')}</p>}

      <div className="flex flex-wrap gap-2">
        {mayRemove && (
          <Button
            variant="outline" size="sm"
            startIcon={<ShieldOff size={15} />}
            disabled={busy || !ready}
            onClick={() => startFlow('remove')}
          >
            {t('asset.mdm.danger.removeButton')}
          </Button>
        )}

        {showErase && (
          <Button
            color="danger" size="sm"
            startIcon={<Trash2 size={15} />}
            disabled={busy || !ready}
            onClick={() => startFlow('erase')}
          >
            {t('asset.mdm.danger.eraseButton')}
          </Button>
        )}

        {mayReveal && (
          <Button
            variant="outline" size="sm"
            startIcon={<KeyRound size={15} />}
            disabled={busy}
            onClick={() => setRevealOpen(true)}
          >
            {t('asset.mdm.danger.revealButton')}
          </Button>
        )}
      </div>

      {showErase && <p className="text-xs text-subtler">{t('asset.mdm.danger.eraseHint')}</p>}
      {mayErase && atLifeEnd && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-subtle" data-testid="erase-at-life-end">
          <span>{t('asset.mdm.danger.eraseAtLifeEnd')}</span>
          <Button variant="outline" size="xs" endIcon={<ArrowRight />} onClick={onOpenLifeEnd}>
            {t('asset.mdm.danger.openLifeEnd')}
          </Button>
        </div>
      )}

      <MdmChallengeDialog
        challenge={challenge}
        serial={serial ?? '—'}
        title={flow ? dialogCopy[flow].title : ''}
        body={flow ? dialogCopy[flow].body : ''}
        confirmLabel={flow ? dialogCopy[flow].confirm : ''}
        tone={flow ? dialogCopy[flow].tone : 'warning'}
        note={flow === 'remove' ? reconcilerNote : null}
        extraFields={flow === 'erase' && hasEraseNotes(eraseNotes)
          ? <EraseNotesLines notes={eraseNotes} />
          : undefined}
        busy={busy}
        error={error}
        onDismissError={() => setError(null)}
        onConfirm={confirm}
        onClose={closeDialog}
      />

      <ActivationLockRevealModal
        target={revealOpen ? {
          asset_id: status.asset_id,
          serial_number: status.serial_number,
        } : null}
        onClose={() => setRevealOpen(false)}
      />
    </div>
  );
}
