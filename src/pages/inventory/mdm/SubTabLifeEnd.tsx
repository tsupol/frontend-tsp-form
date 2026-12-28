// ============================================================================
// Sub-tab "ปลด/ล้าง MDM" — where the device goes after its contract
// (IMPLEMENT 2026-11-25 mdm_life_end_tab, migs 1758–1761).
//
//   RELEASE_TO_CUSTOMER — paid up, the device is the customer's: 5 rows saying
//                         how far the system got taking our controls off.
//   RESELL_PREP         — back with us, unbound from its contract: 4 rows that
//                         walk the staffer through ERASING (not releasing) it.
//                         A device still in ABM needs no re-scan.
//
// The DB decides every state, word (by code), button, who may press it and
// which row is "now". This file only draws:
//   - row state/wording = that row's `state` + `reason` — never derived
//   - button = that row's `action_code`, pressable on `may_act` alone (it
//     overrides the old role/permission gating of the danger-zone buttons)
//   - may_act false → "ask someone who can" + that row's `actors` (never hidden)
// ============================================================================

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button } from 'tsp-form';
import {
  CheckCircle2, Hourglass, Hand, PauseCircle, MinusCircle, Ban,
  Trash2, KeyRound, ArrowRight, CloudUpload, XCircle,
} from 'lucide-react';
import { useAuth } from '../../../contexts/AuthContext';
import { formatDateTime } from '../../../lib/format';
import { DateTime } from '../../../components/DateTime';
import { ActivationLockRevealModal } from '../../nnf-extra/ActivationLockRevealModal';
import { EraseNotesLines, MdmChallengeDialog, NO_ERASE_NOTES, eraseNotesFrom, hasEraseNotes, type EraseNotes } from './MdmChallengeDialog';
import {
  erasePreview, eraseCommit, parseMdmError,
  type MdmChallenge, type MdmLifeEnd, type MdmLifeEndRow, type MdmLifeEndState,
} from './mdmApi';

type BadgeColor = 'success' | 'info' | 'warning' | 'default' | 'danger';

const STATE_LOOK: Record<MdmLifeEndState, { icon: typeof CheckCircle2; cls: string; badge: BadgeColor }> = {
  DONE: { icon: CheckCircle2, cls: 'text-success-fg', badge: 'success' },
  WAITING_DEVICE: { icon: Hourglass, cls: 'text-info-fg', badge: 'info' },
  NEEDS_PERSON: { icon: Hand, cls: 'text-warning-fg', badge: 'warning' },
  NOT_ENABLED: { icon: PauseCircle, cls: 'text-subtler', badge: 'default' },
  NOT_APPLICABLE: { icon: MinusCircle, cls: 'text-subtler', badge: 'default' },
  TOO_LATE: { icon: Ban, cls: 'text-danger-fg', badge: 'danger' },
};

/** Reasons whose sentence already carries `at` — don't print it twice. */
const AT_IN_TEXT = new Set(['LEFT_MDM_BY_DEVICE', 'ERASE_RETRY', 'AUTO_REENROLL']);

export function SubTabLifeEnd({ data, loadFailed, onChanged }: {
  data: MdmLifeEnd;
  /** Last re-read failed: keep drawing `data`, add a small retry note. */
  loadFailed: boolean;
  onChanged: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const fmt = (iso: string | null | undefined) => formatDateTime(iso ?? null, i18n.language);

  const [challenge, setChallenge] = useState<MdmChallenge | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [revealOpen, setRevealOpen] = useState(false);
  /** nnf-mdm 535: whose phone, when it is on a contract and in for repair. */
  const [eraseNotes, setEraseNotes] = useState<EraseNotes>(NO_ERASE_NOTES);

  const serial = data.serial_number ?? null;
  const actorId = user?.user_id ?? null;
  const isRelease = data.direction === 'RELEASE_TO_CUSTOMER';
  /** Same direction, no contract: a deal-partner shop took its own device out of
   *  stock (mig 2096 §6.2). Only the header's words differ. */
  const isShopExit = data.end_reason_code === 'PARTNER_STOCK_EXIT';

  /** The brick 409 gets the WO's own wording. No contract-bound case: a device
   *  still bound to a contract never reaches life-end (mig 1761), so that 409
   *  only happens in the danger zone. */
  const eraseErrorMessage = (e: unknown): string => {
    const parsed = parseMdmError(e, t);
    const upper = parsed.code.toUpperCase();
    if (upper === 'MDM.STATE.ERASE_WOULD_BRICK') return t('asset.mdm.lifeEnd.err.wouldBrick');
    return parsed.message;
  };

  const startErase = async () => {
    if (!serial || actorId == null) return;
    setBusy(true); setPageError(null); setNotice(null); setDialogError(null);
    try {
      const res = await erasePreview(serial, actorId);
      setEraseNotes(eraseNotesFrom(res));
      if (res.activation_lock && !res.has_bypass_key) {
        setPageError(t('asset.mdm.lifeEnd.err.wouldBrick'));
        return;
      }
      if (!res.challenge) {
        setPageError(t('asset.mdm.danger.noChallenge'));
        return;
      }
      setChallenge(res.challenge);
    } catch (e) {
      setPageError(eraseErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const confirmErase = async (code: string) => {
    if (!serial || actorId == null || !challenge) return;
    setBusy(true); setDialogError(null);
    try {
      await eraseCommit(serial, actorId, challenge.challenge_id, code);
      setChallenge(null);
      setNotice(t('asset.mdm.danger.eraseQueued'));
      onChanged();
    } catch (e) {
      // Stay in the dialog: a wrong / early code is fixed by retyping or waiting.
      setDialogError(eraseErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  /** The row's sentence, filled from the row (and the device for SENT). */
  const reasonText = (row: MdmLifeEndRow): string | null => {
    const r = row.reason;
    if (!r) return null;
    switch (r) {
      case 'LEFT_MDM_BY_DEVICE':
        return row.unenroll_reason
          ? t('asset.mdm.lifeEnd.reason.LEFT_MDM_BY_DEVICE_why', {
            why: t(`asset.mdm.lifeEnd.unenroll.${row.unenroll_reason}`, { defaultValue: row.unenroll_reason }),
            at: fmt(row.at),
          })
          : t('asset.mdm.lifeEnd.reason.LEFT_MDM_BY_DEVICE', { at: fmt(row.at) });
      case 'SENT':
        return t('asset.mdm.lifeEnd.reason.SENT', { seen: fmt(data.last_seen_at) });
      case 'ERASE_RETRY':
        return t('asset.mdm.lifeEnd.reason.ERASE_RETRY', {
          state: t(`asset.mdm.lifeEnd.eraseState.${row.last_erase_state}`, { defaultValue: row.last_erase_state ?? '—' }),
          at: fmt(row.at),
        });
      case 'AUTO_REENROLL':
        return t('asset.mdm.lifeEnd.reason.AUTO_REENROLL')
          + (row.at ? ' ' + t('asset.mdm.lifeEnd.reason.AUTO_REENROLL_at', { at: fmt(row.at) }) : '');
      case 'LOCK_ON': {
        const revealedAt = row.code_revealed_at ?? data.code_revealed_at ?? null;
        const revealedBy = row.code_revealed_by ?? data.code_revealed_by ?? null;
        const base = t(row.row_code === 'UNLOCK_SCREEN'
          ? 'asset.mdm.lifeEnd.reason.LOCK_ON_UNLOCK_SCREEN'
          : 'asset.mdm.lifeEnd.reason.LOCK_ON_ORG_LOCK');
        const seen = revealedAt
          ? t('asset.mdm.lifeEnd.revealedBy', { at: fmt(revealedAt), by: revealedBy ?? '—' })
          : t('asset.mdm.lifeEnd.notRevealed');
        return `${base} · ${seen}`;
      }
      default:
        return t(`asset.mdm.lifeEnd.reason.${r}`, { defaultValue: r });
    }
  };

  const rows = data.rows ?? [];

  return (
    <div className="flex flex-col gap-3">
      {/* ── Header: which direction, which contract, when ─────────────────── */}
      <div className="rounded-md border border-line bg-surface p-4 flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-base font-semibold">{t(`asset.mdm.lifeEnd.direction.${isShopExit ? 'PARTNER_STOCK_EXIT' : data.direction}`)}</h3>
          {data.contract_state && (
            <Badge size="sm">{t(`contract.state_${data.contract_state}`, { defaultValue: data.contract_state })}</Badge>
          )}
          {isRelease && data.end_reason_code && (
            <Badge size="sm" color="info">
              {t(`asset.mdm.lifeEnd.endReason.${data.end_reason_code}`, { defaultValue: data.end_reason_code })}
            </Badge>
          )}
        </div>
        <div className="text-sm text-subtle flex flex-wrap gap-x-3 gap-y-0.5">
          {!isShopExit && (
            <span>{t('asset.mdm.lifeEnd.contract')}: <span className="font-medium text-fg">{data.contract_code_display ?? '—'}</span></span>
          )}
          <span>
            {t(isShopExit ? 'asset.mdm.lifeEnd.shopExitAt' : isRelease ? 'asset.mdm.lifeEnd.closedAt' : 'asset.mdm.lifeEnd.unboundAt')}:{' '}
            <DateTime value={data.ended_at ?? null} showTime />
          </span>
          {serial && <span>{t('asset.mdm.lifeEnd.serial')}: <span className="font-mono">{serial}</span></span>}
          {isRelease && data.release_id != null && (
            <span>{t('asset.mdm.lifeEnd.releaseId', { id: data.release_id })}</span>
          )}
        </div>
        {/* Typed by the staffer when unbinding — shown as typed, never translated. */}
        {!isRelease && data.end_note && (
          <div className="text-xs text-subtler">{t('asset.mdm.lifeEnd.endNote')}: {data.end_note}</div>
        )}
        {/* Facts for context only — they decide nothing on this tab. */}
        <div className="text-xs text-subtler flex flex-wrap gap-x-3">
          <span>MDM: {t(data.in_mdm ? 'asset.mdm.lifeEnd.inYes' : 'asset.mdm.lifeEnd.inNo')}</span>
          <span>ABM: {t(data.in_abm ? 'asset.mdm.lifeEnd.inYes' : 'asset.mdm.lifeEnd.inNo')}</span>
          <span>{t('asset.mdm.lifeEnd.lastSeen')}: <DateTime value={data.last_seen_at ?? null} showTime /></span>
        </div>
      </div>

      {!isRelease && data.path_code && (
        <div className="alert alert-info">
          <ArrowRight size={16} className="shrink-0" />
          <div className="alert-title">{t(`asset.mdm.lifeEnd.path.${data.path_code}`, { defaultValue: data.path_code })}</div>
        </div>
      )}

      {data.backup_now_hint && (
        <div className="alert alert-warning">
          <CloudUpload size={16} className="shrink-0" />
          <div className="min-w-0">
            <div className="alert-title">{t('asset.mdm.lifeEnd.backup.title')}</div>
            <div className="alert-description">{t('asset.mdm.lifeEnd.backup.why')}</div>
          </div>
        </div>
      )}

      {loadFailed && <p className="text-xs text-danger-fg">{t('asset.mdm.lifeEnd.loadFailed')}</p>}
      {pageError && <div className="alert alert-danger"><XCircle size={16} /><span>{pageError}</span></div>}
      {notice && (
        <div className="alert alert-success">
          <CheckCircle2 size={16} className="shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {data.current_row_code == null && (
        <p className="text-sm text-subtle">{t('asset.mdm.lifeEnd.nothingToDo')}</p>
      )}

      {/* ── Rows, in the DB's order ──────────────────────────────────────── */}
      <ol className="flex flex-col gap-2">
        {rows.map((row, i) => {
          const look = STATE_LOOK[row.state] ?? STATE_LOOK.NOT_APPLICABLE;
          const Icon = look.icon;
          const isNow = row.row_code === data.current_row_code;
          const text = reasonText(row);
          const showAt = !!row.at && !AT_IN_TEXT.has(row.reason ?? '');
          return (
            <li
              key={row.row_code}
              data-row={row.row_code}
              className={`rounded-md border p-3 flex gap-3 ${isNow ? 'border-primary bg-primary-soft' : 'border-line'}`}
            >
              <Icon size={20} className={`shrink-0 mt-0.5 ${look.cls}`} />
              <div className="min-w-0 flex-1 flex flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium">
                    {i + 1}. {t(`asset.mdm.lifeEnd.row.${row.row_code}`, { defaultValue: row.row_code })}
                  </span>
                  <Badge size="sm" color={look.badge}>
                    {t(`asset.mdm.lifeEnd.state.${row.state}`, { defaultValue: row.state })}
                  </Badge>
                  {isNow && <Badge size="sm" color="primary">{t('asset.mdm.lifeEnd.now')}</Badge>}
                </div>
                {text && <div className="text-sm text-subtle">{text}</div>}
                {showAt && (
                  <div className="text-xs text-subtler">
                    {t(`asset.mdm.lifeEnd.atLabel.${row.reason ?? 'DONE'}`, { defaultValue: t('asset.mdm.lifeEnd.atLabel.default') })}{' '}
                    <DateTime value={row.at} showTime />
                  </div>
                )}

                {row.action_code && (
                  <div className="flex flex-wrap items-center gap-2 mt-1">
                    {row.action_code === 'ERASE' ? (
                      <Button
                        color="danger" size="sm"
                        startIcon={<Trash2 />}
                        disabled={!row.may_act || busy || !serial || actorId == null}
                        onClick={startErase}
                      >
                        {t('asset.mdm.danger.eraseButton')}
                      </Button>
                    ) : (
                      <Button
                        variant="outline" size="sm"
                        startIcon={<KeyRound />}
                        disabled={!row.may_act || busy}
                        onClick={() => setRevealOpen(true)}
                      >
                        {t('asset.mdm.danger.revealButton')}
                      </Button>
                    )}
                    {!row.may_act && (
                      <span className="text-xs text-subtle">
                        {row.actors && row.actors.length > 0
                          ? t('asset.mdm.lifeEnd.askActors', { names: row.actors.join(', ') })
                          : t('asset.mdm.lifeEnd.contactOffice')}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      <MdmChallengeDialog
        challenge={challenge}
        serial={serial ?? '—'}
        title={t('asset.mdm.danger.eraseTitle')}
        body={t('asset.mdm.danger.eraseBody')}
        confirmLabel={t('asset.mdm.danger.eraseConfirm')}
        tone="danger"
        note={null}
        extraFields={hasEraseNotes(eraseNotes)
          ? <EraseNotesLines notes={eraseNotes} />
          : undefined}
        busy={busy}
        error={dialogError}
        onDismissError={() => setDialogError(null)}
        onConfirm={confirmErase}
        onClose={() => { setChallenge(null); setDialogError(null); }}
      />

      <ActivationLockRevealModal
        target={revealOpen ? { asset_id: data.asset_id, serial_number: serial } : null}
        onClose={() => { setRevealOpen(false); onChanged(); }}
      />
    </div>
  );
}
