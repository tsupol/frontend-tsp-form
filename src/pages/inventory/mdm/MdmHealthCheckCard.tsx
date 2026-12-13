// ============================================================================
// "ตรวจสุขภาพเครื่อง" — the third card of sub-tab 6 (โหมดสูญหาย & ตำแหน่ง).
// IMPLEMENT 2026-12-13 manual_health_check_567 (nnf-mdm migs 567a–c).
//
// Staff ask one phone for the same check the system runs every morning: the
// screen locks for a few seconds ("ตรวจสอบระบบความปลอดภัยของเครื่อง"), sends a
// fix, and unlocks itself. A phone that is offline keeps the command for the
// chosen number of hours (1–12) and runs it when it comes back.
//
// Rules from the work order that the screen relies on:
//   - drawn only when status.may_start (§4); a failed status read = no card.
//   - every line comes from current/last.result_code and block_code (§5, §6);
//     never worked out from `state`, times or lock_seconds (§8).
//   - `current` wins over block_code (§4, §6).
//   - not an intent_id command, so NOT useMdmCommand: plain query + mutations,
//     and start/cancel return the same object as status (setQueryData, §7).
//   - polled only while `current` is set (§7, §8); no coordinates here (§4).
// ============================================================================

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { Button, Modal, RadioGroup } from 'tsp-form';
import {
  HeartPulse, Loader2, CheckCircle2, AlertTriangle, XCircle, MinusCircle, Square,
} from 'lucide-react';
import { ApiError } from '../../../lib/api';
import { DateTime } from '../../../components/DateTime';
import { formatDateTime } from '../../../lib/format';
import { ModalErrorBand } from '../../../components/ModalErrorBand';
import { ActionDoneView } from '../../contracts/ActionDoneView';
import { MDM_NO_CACHE } from './useMdmStatus';
import {
  fetchHealthCheckStatus, startHealthCheck, cancelHealthCheck, parseMdmError, healthCheckKey,
  type MdmHealthCheckStatus, type MdmHealthCheckEpisode,
} from './mdmApi';

const HOUR_CHOICES = [1, 3, 6, 12];
const FAST_WINDOW_MS = 60_000;

// ── Wording, all by code (§5.1 / §6) ────────────────────────────────────────

/** The result line of one round, prefixed with its kind when it isn't a health
 *  check (a dunning round's "passed" must not read as a health-check result). */
function episodeText(t: TFunction, lang: string, ep: MdmHealthCheckEpisode): string {
  const code = ep.result_code;
  const at = (iso: string | null | undefined) => formatDateTime(iso ?? null, lang);
  let text: string;
  switch (code) {
    case 'WAITING_PHONE':
      text = ep.wait_until
        ? t('asset.mdm.health.result.WAITING_PHONE', { until: at(ep.wait_until) })
        : t('asset.mdm.health.result.WAITING_PHONE_noTime');
      break;
    case 'PASSED':
      text = ep.lock_seconds != null
        ? t('asset.mdm.health.result.PASSED', { seconds: ep.lock_seconds })
        : t('asset.mdm.health.result.PASSED_noSeconds');
      break;
    case 'CANCELED_BY_STAFF':
      text = ep.cancel_requested_by?.username
        ? t('asset.mdm.health.result.CANCELED_BY_STAFF', { name: ep.cancel_requested_by.username })
        : t('asset.mdm.health.result.CANCELED_BY_STAFF_noName');
      break;
    default:
      // Unknown code → the code itself (§5.1).
      text = code ? t(`asset.mdm.health.result.${code}`, { defaultValue: code }) : '—';
  }
  if (ep.purpose && ep.purpose !== 'HEALTH_CHECK') {
    return `${t(`asset.mdm.health.purpose.${ep.purpose}`, { defaultValue: ep.purpose })}: ${text}`;
  }
  return text;
}

/** "โดยระบบ" for the system's own rounds, else the person who started it. */
function launchedBy(t: TFunction, ep: MdmHealthCheckEpisode): string | null {
  if (ep.launch_source === 'AUTO') return t('asset.mdm.health.bySystem');
  return ep.launched_by?.username ? t('asset.mdm.health.byUser', { name: ep.launched_by.username }) : null;
}

/** Why the button is grey (§6). Unknown code → the code itself. */
function blockText(t: TFunction, lang: string, code: string, nextAllowedAt: string | null | undefined): string {
  if (code === 'RECENT') {
    return nextAllowedAt
      ? t('asset.mdm.health.block.RECENT', { at: formatDateTime(nextAllowedAt, lang) })
      : t('asset.mdm.health.block.RECENT_noTime');
  }
  return t(`asset.mdm.health.block.${code}`, { defaultValue: code });
}

type Tone = 'busy' | 'success' | 'warning' | 'danger' | 'muted';
// Icon/colour only — the words come from the code above.
const RESULT_TONE: Record<string, Tone> = {
  WAITING_PHONE: 'busy', IN_PROGRESS: 'busy', CANCELING: 'busy',
  PASSED: 'success',
  NO_FIX: 'warning', NO_ANSWER: 'warning', OFFLINE: 'warning',
  FAILED: 'danger',
  CANCELED_BY_STAFF: 'muted', CANCELED: 'muted',
};
const TONE_CLASS: Record<Tone, string> = {
  busy: 'text-info-fg', success: 'text-success-fg', warning: 'text-warning-fg', danger: 'text-danger-fg', muted: 'text-subtle',
};
function ToneIcon({ tone }: { tone: Tone }) {
  const cls = `shrink-0 mt-0.5 ${TONE_CLASS[tone]}`;
  if (tone === 'busy') return <Loader2 size={14} className={`${cls} animate-spin`} />;
  if (tone === 'success') return <CheckCircle2 size={14} className={cls} />;
  if (tone === 'warning') return <AlertTriangle size={14} className={cls} />;
  if (tone === 'danger') return <XCircle size={14} className={cls} />;
  return <MinusCircle size={14} className={cls} />;
}

// ── The card ────────────────────────────────────────────────────────────────

export function MdmHealthCheckCard({ assetId, onAck }: {
  assetId: number;
  /** The tab's own status reload — the round's fix moves "ตำแหน่งล่าสุด" (§7). */
  onAck: (intentIds: number[]) => void;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const qc = useQueryClient();
  const key = healthCheckKey(assetId);

  // Pressed it here → ask every 5 s for a minute, then every 30 s (§7).
  const fastUntil = useRef(0);
  const { data: d, isError } = useQuery<MdmHealthCheckStatus>({
    queryKey: key,
    queryFn: () => fetchHealthCheckStatus(assetId),
    ...MDM_NO_CACHE,
    retry: false,
    refetchIntervalInBackground: false,
    refetchInterval: (q) => {
      const r = q.state.data?.current?.result_code;
      if (!r) return false; // no open round = no polling (§8)
      if (r === 'IN_PROGRESS' || r === 'CANCELING') return 5_000;
      return Date.now() < fastUntil.current ? 5_000 : 30_000;
    },
  });

  // A round that was open has ended → reload the tab's status row (§7).
  const currentId = d?.current?.episode_id ?? null;
  const prevCurrentId = useRef<number | null>(null);
  const onAckRef = useRef(onAck);
  onAckRef.current = onAck;
  useEffect(() => {
    if (prevCurrentId.current != null && currentId == null && d) onAckRef.current([]);
    prevCurrentId.current = currentId;
  }, [currentId, d]);

  const [cancelError, setCancelError] = useState<string | null>(null);
  const cancel = useMutation({
    mutationFn: () => cancelHealthCheck(assetId),
    onMutate: () => setCancelError(null),
    onSuccess: (data) => qc.setQueryData(key, data),
    onError: (err) => {
      void qc.invalidateQueries({ queryKey: key });
      // Nothing waiting any more (the phone took it, someone else cancelled):
      // just redraw from the fresh status, no error (§5.3).
      if (parseMdmError(err, t).code.toUpperCase() === 'MDM.STATE.HEALTH_CHECK_NOT_WAITING') return;
      setCancelError(parseMdmError(err, t).message);
    },
  });

  const [modalOpen, setModalOpen] = useState(false);

  if (isError || !d?.may_start) return null;

  const current = d.current ?? null;
  const last = d.last ?? null;

  return (
    <div className="border border-line rounded-md p-4 flex flex-col gap-3" data-testid="mdm-health-check">
      <div className="flex items-center gap-2">
        <HeartPulse size={16} className="text-success-fg" />
        <span className="text-sm font-semibold">{t('asset.mdm.health.title')}</span>
      </div>

      {current ? (
        // An open round — shown whatever block_code says (§4).
        <div className="flex flex-col gap-2">
          <EpisodeLine ep={current} />
          {current.can_cancel && (
            <div>
              <Button size="sm" variant="outline" startIcon={<Square />}
                disabled={cancel.isPending} onClick={() => cancel.mutate()}>
                {t('asset.mdm.health.cancelWait')}
              </Button>
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          <div>
            <Button size="sm" variant="outline" startIcon={<HeartPulse />}
              disabled={!d.can_start} data-action="HEALTH_CHECK"
              onClick={() => setModalOpen(true)}>
              {t('asset.mdm.health.start')}
            </Button>
          </div>
          {/* Grey with the reason, never hidden (§4). */}
          {!d.can_start && d.block_code && (
            <p className="text-xs text-subtle">{blockText(t, lang, d.block_code, d.next_allowed_at)}</p>
          )}
        </div>
      )}

      {cancelError && (
        <div className="alert alert-danger">
          <XCircle size={16} />
          <div className="alert-description">{cancelError}</div>
        </div>
      )}

      {d.phone_last_seen_at && (
        <div className="text-xs text-subtle">
          {t('asset.mdm.health.lastSeen')} <DateTime value={d.phone_last_seen_at} showTime />
        </div>
      )}

      {!current && last && (
        <div className="border-t border-line pt-3 flex flex-col gap-1">
          <div className="text-xs text-subtler">{t('asset.mdm.health.lastRound')}</div>
          <EpisodeLine ep={last} />
        </div>
      )}

      <HealthCheckStartModal
        open={modalOpen}
        assetId={assetId}
        status={d}
        onClose={() => setModalOpen(false)}
        onStarted={(data) => {
          qc.setQueryData(key, data);
          fastUntil.current = Date.now() + FAST_WINDOW_MS;
        }}
      />
    </div>
  );
}

/** One round: icon + result line, then who started it and when. */
function EpisodeLine({ ep }: { ep: MdmHealthCheckEpisode }) {
  const { t, i18n } = useTranslation();
  const tone = RESULT_TONE[ep.result_code ?? ''] ?? 'muted';
  const by = launchedBy(t, ep);
  const when = ep.is_open ? ep.created_at : (ep.closed_at ?? ep.created_at);
  return (
    <div className="flex items-start gap-1.5" data-result-code={ep.result_code ?? ''}>
      <ToneIcon tone={tone} />
      <div className="min-w-0 flex flex-col gap-0.5">
        <span className={`text-sm ${tone === 'muted' ? 'text-subtle' : ''}`}>{episodeText(t, i18n.language, ep)}</span>
        {(by || when) && (
          <span className="text-xs text-subtle">
            {by}{by && when ? ' · ' : ''}{when && <DateTime value={when} showTime />}
          </span>
        )}
      </div>
    </div>
  );
}

// ── Confirm + hours (§4: must say the customer's screen locks for a few seconds) ──

function HealthCheckStartModal({ open, assetId, status, onClose, onStarted }: {
  open: boolean;
  assetId: number;
  status: MdmHealthCheckStatus;
  onClose: () => void;
  onStarted: (data: MdmHealthCheckStatus) => void;
}) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const fh = status.follow_hours ?? { min: 1, max: 12, default: 1 };
  const clamp = (h: number) => Math.min(Math.max(Math.round(h), fh.min), fh.max);
  const choices = [...new Set([...HOUR_CHOICES, fh.default].map(clamp))].sort((a, b) => a - b);

  const [view, setView] = useState<'form' | 'done'>('form');
  const [hours, setHours] = useState(clamp(fh.default));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<MdmHealthCheckStatus | null>(null);

  useEffect(() => {
    if (!open) return;
    setView('form');
    setHours(clamp(fh.default));
    setSaving(false);
    setError(null);
    setResult(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // The only input is one tap on the hours; nothing typed to lose, so every
  // way out closes straight away (no discard question).
  const handleClose = () => { if (!saving) onClose(); };

  const handleSubmit = async () => {
    setSaving(true);
    setError(null);
    try {
      const data = await startHealthCheck(assetId, hours);
      onStarted(data);
      setResult(data);
      setView('done');
    } catch (err) {
      const parsed = parseMdmError(err, t);
      if (parsed.code.toUpperCase() === 'MDM.STATE.HEALTH_CHECK_BLOCKED' && err instanceof ApiError) {
        // The reason is in params.block_code (§5.2). Read status again first:
        // RECENT's "available again" time only comes with the status.
        const p = err.messageParams as { block_code?: string } | undefined;
        await qc.invalidateQueries({ queryKey: healthCheckKey(assetId) }).catch(() => {});
        const fresh = qc.getQueryData<MdmHealthCheckStatus>(healthCheckKey(assetId));
        const code = p?.block_code ?? fresh?.block_code ?? null;
        setError(code
          ? blockText(t, i18n.language, code, fresh?.block_code === code ? fresh.next_allowed_at : null)
          : parsed.message);
      } else {
        void qc.invalidateQueries({ queryKey: healthCheckKey(assetId) });
        setError(parsed.message);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={handleClose} maxWidth="30rem" width="100%" ariaLabel={t('asset.mdm.health.confirmTitle')}>
      <div className="modal-header">
        <h2 className="modal-title">{t('asset.mdm.health.confirmTitle')}</h2>
        <button type="button" className="modal-close-btn" onClick={handleClose}>&times;</button>
      </div>
      {view === 'form' ? (
        <>
          <div className="modal-content min-w-0">
            {status.serial_number && (
              <div className="px-3 py-2.5 rounded-md bg-surface border border-line mb-3">
                <div className="font-medium text-sm font-mono">{status.serial_number}</div>
                {status.phone_last_seen_at && (
                  <div className="text-xs text-subtle">
                    {t('asset.mdm.health.lastSeen')} <DateTime value={status.phone_last_seen_at} showTime />
                  </div>
                )}
              </div>
            )}
            <p className="text-sm">{t('asset.mdm.health.confirmBody', { hours })}</p>
            <div className="form-grid mt-4">
              <div className="flex flex-col">
                <label className="form-label">{t('asset.mdm.health.followHours')}</label>
                <RadioGroup
                  name={t('asset.mdm.health.followHours')}
                  value={hours}
                  onChange={setHours}
                  className="flex flex-wrap gap-x-5 gap-y-2"
                  options={choices.map((h) => ({ value: h, label: t('asset.mdm.health.hours', { count: h }) }))}
                />
              </div>
            </div>
          </div>
          <ModalErrorBand message={error} onDismiss={() => setError(null)} />
          <div className="modal-footer">
            <Button variant="ghost" onClick={handleClose} disabled={saving}>{t('common.cancel')}</Button>
            <Button color="primary" startIcon={saving ? <Loader2 className="animate-spin" /> : <HeartPulse />}
              onClick={handleSubmit} disabled={saving}>
              {t('asset.mdm.health.confirmButton')}
            </Button>
          </div>
        </>
      ) : result && (
        <ActionDoneView
          // Sent, not done: the phone answers when it is online (§1).
          headline={t('asset.mdm.health.doneHeadline')}
          tone="neutral"
          contractCode={result.serial_number ?? ''}
          detailRows={[
            ...(result.current ? [{ label: t('asset.mdm.health.doneStatus'), value: episodeText(t, i18n.language, result.current) }] : []),
            { label: t('asset.mdm.health.followHours'), value: t('asset.mdm.health.hours', { count: hours }) },
          ]}
          onClose={onClose}
        />
      )}
    </Modal>
  );
}
