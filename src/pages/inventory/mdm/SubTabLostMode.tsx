// ============================================================================
// Sub-tab 6 — โหมดสูญหาย & ตำแหน่ง (131 §8). Three clusters:
//   Field find: the repo team's one-press lock + locate (+ sound) — FieldFindPanel
//              (IMPLEMENT 2026-11-16 field_find_buttons_477), on MDM.FIELD_FIND
//   Lost Mode: state + the off switch only. Turning it on and the stand-alone sound
//              were removed (IMPLEMENT 2026-11-28 field_find_manual_message_preview_518
//              §6): the field-find buttons do both, with the message typed there.
//   Location:  request once (only meaningful while lost mode is ON). Looking at the
//              fixes is the one location window (the button above the sub-tabs).
//   Loop:      continuous location loop (§8.1) — start/stop, live status polled
//              by next_poll_at (§8.2), guarded against double-fire by
//              pending_intent_count
//
// Gotchas honoured:
//   - request-location gated on is_mdm_lost_mode_enabled — Apple only reports
//     location in Lost Mode (§8).
//   - after an action, poll with backoff (3·5·8·13·20·30s, ~2min ceiling, §8.3)
//     for the value that action changes; then "device hasn't answered", never
//     "error".
//   - loop status lives in the DB (§8.1) so it survives tab switches; poll it by
//     next_poll_at, not a fixed interval (§8.2).
// ============================================================================

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from 'tsp-form';
import {
  MapPin, BellOff, LocateFixed, AlertTriangle,
  Repeat, Square, Loader2,
} from 'lucide-react';
import { DateTime } from '../../../components/DateTime';
import { formatDateTime } from '../../../lib/format';
import { RelativeDateTime } from './RelativeDateTime';
import { useAuth } from '../../../contexts/AuthContext';
import {
  disableLostMode,
  requestLocation, signalLocationLoop, stopLocationLoop,
  fetchLostModeCompliance, fetchActiveLoop, fetchLastLocationAt, healthCheckKey,
  type AssetMdmStatus, type MdmActiveLoop,
} from './mdmApi';
import { useMdmCommand } from './useMdmCommand';
import { MDM_NO_CACHE } from './useMdmStatus';
import { MdmErrorAlert, CommandAckNote } from './MdmSharedBits';
import { FieldFindPanel } from '../../../components/fieldFind/FieldFindPanel';
import { fetchFieldFindStatus, fieldFindKey, isJobOpen } from '../../../components/fieldFind/fieldFindApi';
import { MdmHealthCheckCard } from './MdmHealthCheckCard';

const LOOP_WINDOW_SEC = 3600; // 60 min, matching ops (§8.4).

export function SubTabLostMode({
  status,
  canLostMode,
  canLocation,
  canFieldFind,
  onAck,
  onNotEnrolled,
}: {
  status: AssetMdmStatus;
  canLostMode: boolean;
  canLocation: boolean;
  /** MDM.FIELD_FIND — the field-find buttons (a permission, no per-device flag). */
  canFieldFind: boolean;
  onAck: (intentIds: number[]) => void;
  onNotEnrolled: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const actorId = user?.user_id ?? null;
  const cmd = useMdmCommand({ onAck, onNotEnrolled });

  // The field-find job, read from the panel's own query (same key, one request): while
  // one is open its stop button is what unlocks the phone, not Lost Mode off.
  const { data: fieldFind } = useQuery({
    queryKey: fieldFindKey({ assetId: status.asset_id }),
    queryFn: () => fetchFieldFindStatus({ assetId: status.asset_id }),
    enabled: canFieldFind,
    staleTime: 10_000,
  });
  const fieldFindOpen = isJobOpen(fieldFind);

  // The health-check card's block_code moves with a find job (FIELD_FIND_ACTIVE,
  // a waiting round cancelled) and with Lost Mode off (567 §7): re-read it when
  // either happens. Watches the job flag rather than editing the shared panel.
  const queryClient = useQueryClient();
  const refreshHealthCheck = () => queryClient.invalidateQueries({ queryKey: healthCheckKey(status.asset_id) });
  const prevFieldFindOpen = useRef<boolean | null>(null);
  useEffect(() => {
    if (fieldFind === undefined) return; // not read yet — no change to react to
    if (prevFieldFindOpen.current != null && prevFieldFindOpen.current !== fieldFindOpen) void refreshHealthCheck();
    prevFieldFindOpen.current = fieldFindOpen;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fieldFindOpen, fieldFind === undefined]);

  // Lost-mode signals — the ack-driven state machine flag, not the slow
  // device-reported one (see fetchLostModeCompliance). Owner asked this panel
  // to keep itself fresh (2026-08-30), so both status queries poll at the tab's
  // idle cadence while visible; the next_poll_at timer and post-action backoffs
  // layer faster reloads on top when something is actually moving.
  const { data: compliance, refetch: refetchLost } = useQuery({
    queryKey: ['mdm-lost-compliance', status.asset_id],
    queryFn: () => fetchLostModeCompliance(status.asset_id),
    ...MDM_NO_CACHE,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
  const lostOn = compliance?.state_machine_lost_mode_active === true;
  // We commanded one thing, the device hasn't confirmed the other yet.
  const lostSwitching =
    compliance?.expected_enabled != null && compliance.expected_enabled !== lostOn;
  // The phone itself reported Lost Mode on its last observation while the record says
  // off (the 2026-12-10 case): warn, the off switch is the way out.
  const phoneSaysOn = compliance?.observed_enabled === true && !lostOn;

  // Active location loop (§8.1) — polled by next_poll_at (§8.2) + the same
  // 30s keep-fresh baseline (a loop another staffer starts/stops shows up too).
  const { data: loop, refetch: refetchLoop } = useQuery({
    queryKey: ['mdm-active-loop', status.asset_id],
    queryFn: () => fetchActiveLoop(status.asset_id),
    ...MDM_NO_CACHE,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
  useNextPollAt(loop?.next_poll_at ?? null, refetchLoop);

  // Post-action backoff (§8.3): after firing, poll the relevant view until the
  // awaited value flips, then stop.
  const lostBackoff = useBackoffPoll(refetchLost);
  const loopBackoff = useBackoffPoll(refetchLoop);

  // §8.3 row "ขอตำแหน่ง 1 ครั้ง": backoff-poll the FREE last_location_at timestamp
  // (not a PDPA access) until a fix newer than the press-time baseline lands.
  // Looking at the fix itself is the audited location window, opened by hand.
  const [probedFixAt, setProbedFixAt] = useState<string | null>(null);
  const locBackoff = useBackoffPoll(() => {
    void fetchLastLocationAt(status.asset_id).then(setProbedFixAt).catch(() => {});
  });
  const locReqBaseline = useRef<string | null>(null);

  // Newest fix the system knows about, from whichever free source answered
  // last: the loop row (fastest while looping), the tab's polled status row,
  // or the post-press probe. ISO strings from the same API compare lexically.
  const newestFixAt = [loop?.last_location_at, status.last_location_at, probedFixAt]
    .filter((v): v is string => v != null)
    .sort()
    .at(-1) ?? null;

  // §8.3 "เห็นผลแล้ว → หยุดถาม": each backoff ends quietly the moment its
  // awaited value flips (the old code ran the full 2 min and then showed
  // "เครื่องยังไม่ตอบ" even after success). The location backoff waits for a
  // fix NEWER than the baseline — a pre-existing fix must not satisfy it.
  const stopWhenFlipped = (backoff: { active: boolean; stop: () => void }) => {
    if (backoff.active) backoff.stop();
  };
  /* eslint-disable react-hooks/exhaustive-deps */
  useEffect(() => stopWhenFlipped(lostBackoff), [lostOn]);
  // Lost Mode really went off/on (the phone confirmed) → LOST_MODE_ACTIVE may have cleared.
  const prevLostOn = useRef<boolean | null>(null);
  useEffect(() => {
    if (compliance === undefined) return;
    if (prevLostOn.current != null && prevLostOn.current !== lostOn) void refreshHealthCheck();
    prevLostOn.current = lostOn;
  }, [lostOn, compliance === undefined]);
  useEffect(() => stopWhenFlipped(loopBackoff), [loop != null]);
  useEffect(() => {
    if (locBackoff.active && newestFixAt
      && (locReqBaseline.current == null || newestFixAt > locReqBaseline.current)) {
      locBackoff.stop();
    }
  }, [newestFixAt]);
  /* eslint-enable react-hooks/exhaustive-deps */

  const run = (key: string, fire: () => Promise<{ intent_id: number }>, after?: () => void) =>
    cmd.run(fire, (r) => [r.intent_id], key).then((res) => { if (res) after?.(); return res; });

  // Re-press guard (481): each button's state.
  const disableBtn = cmd.button('LOST_OFF');
  const locateBtn = cmd.button('LOCATE');
  const loopStartBtn = cmd.button('LOOP_START');
  const loopStopBtn = cmd.button('LOOP_STOP');

  const loopActive = loop != null;
  // START is blocked while a loop intent is still queued (don't stack loops) or
  // while we're waiting for a just-fired start to land. STOP must NOT be blocked
  // by the loop's own pending location requests — a running loop always has one,
  // which used to lock the Stop button forever (Ohm's report). Stop is only busy
  // while a stop command itself is in flight.
  const startBusy = (loop?.pending_intent_count ?? 0) > 0 || loopBackoff.active;
  const stopBusy = loopStopBtn.busy || loopBackoff.active;

  return (
    <div className="flex flex-col gap-4">
      <MdmErrorAlert error={cmd.error} onGoToEnroll={onNotEnrolled} />
      <CommandAckNote show={cmd.acked && !cmd.error} />

      {/* ── Field find ── */}
      {canFieldFind && <FieldFindPanel target={{ assetId: status.asset_id }} />}

      {/* ── Lost Mode ── */}
      {canLostMode && (
        <div className="border border-line rounded-md p-4 flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <MapPin size={16} className="text-danger" />
            <span className="text-sm font-semibold">{t('asset.mdm.lost.title')}</span>
            {lostSwitching ? (
              <span className="ml-auto text-xs px-2 py-0.5 rounded-full border bg-warning-soft border-warning-border text-warning-fg inline-flex items-center gap-1">
                <Loader2 size={11} className="animate-spin" />{t('asset.mdm.lost.switching')}
              </span>
            ) : (
              <span className={`ml-auto text-xs px-2 py-0.5 rounded-full border ${lostOn ? 'bg-danger-soft border-danger-border text-danger-fg' : 'bg-surface border-line text-subtle'}`}>
                {lostOn ? t('asset.mdm.lost.on') : t('asset.mdm.lost.off')}
              </span>
            )}
          </div>

          {lostBackoff.timedOut && (
            <div className="text-xs text-warning-fg flex items-center gap-1">
              <AlertTriangle size={12} />{t('asset.mdm.lost.noAnswer')}
            </div>
          )}

          {/* Turning Lost Mode on (and the stand-alone sound) is the field-find buttons'
              job now (518 §6) — this box only says where, and keeps the off switch for a
              phone left locked with no field-find job to stop. */}
          {/* The off switch shows whenever this box does (IMPLEMENT 2026-12-10
              lost_mode_release_button_always): a phone stuck locked while the record
              said unlocked (JV65N91HFM) had no way out. Only an open field-find job
              still unlocks through its own stop button. */}
          {fieldFindOpen ? (
            <p className="text-xs text-subtle">{t('asset.mdm.lost.stopViaFieldFind')}</p>
          ) : (
            <div className="flex flex-col gap-2">
              {lostOn && <p className="text-xs text-subtle">{t('asset.mdm.lost.disableHint')}</p>}
              {phoneSaysOn && (
                <div className="alert alert-warning">
                  <AlertTriangle size={16} className="shrink-0" />
                  <div>{t('asset.mdm.lost.phoneSaysOn', { at: formatDateTime(compliance?.last_observation_at ?? null, i18n.language) })}</div>
                </div>
              )}
              {!lostOn && !phoneSaysOn && <p className="text-xs text-subtle">{t('asset.mdm.lost.releaseAnyway')}</p>}
              <div>
                <Button color={lostOn || phoneSaysOn ? 'primary' : undefined} variant={lostOn || phoneSaysOn ? 'solid' : 'outline'} size="sm"
                  startIcon={disableBtn.icon ?? <BellOff />} disabled={disableBtn.busy || actorId == null}
                  // The backoff waits for the record to flip to off, so it only runs when
                  // the record says on; otherwise the command's ack note answers the press.
                  onClick={() => actorId != null && run('LOST_OFF', () => disableLostMode(status.asset_id, actorId), () => { void refreshHealthCheck(); if (lostOn) lostBackoff.start(); })}>
                  {disableBtn.label ?? t('asset.mdm.lost.disable')}
                </Button>
              </div>
              {!lostOn && <p className="text-xs text-subtle">{t('asset.mdm.lost.useFieldFind')}</p>}
            </div>
          )}
        </div>
      )}

      {/* ── Location ── */}
      {canLocation && (
        <div className="border border-line rounded-md p-4 flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <LocateFixed size={16} className="text-info-fg" />
            <span className="text-sm font-semibold">{t('asset.mdm.location.title')}</span>
          </div>

          {!lostOn && (
            <div className="text-xs text-warning-fg flex items-center gap-1">
              <AlertTriangle size={12} />{t('asset.mdm.location.needLostMode')}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" startIcon={locateBtn.icon ?? <MapPin size={15} />}
              disabled={locateBtn.busy || actorId == null || !lostOn || locBackoff.active}
              onClick={() => actorId != null && run('LOCATE', () => requestLocation(status.asset_id, actorId), () => {
                locReqBaseline.current = newestFixAt; // only a fix newer than this answers the press
                locBackoff.start();
              })}>
              {locateBtn.label ?? t('asset.mdm.location.request')}
            </Button>
          </div>

          {/* Continuous loop (§8.1). */}
          <div className="border-t border-line pt-3 flex flex-col gap-2">
            {loopActive ? (
              <>
                <LoopStatus loop={loop!} />
                <div>
                  <Button variant="outline" size="sm" startIcon={loopStopBtn.icon ?? <Square size={14} />}
                    disabled={actorId == null || stopBusy}
                    onClick={() => actorId != null && run('LOOP_STOP', () => stopLocationLoop(status.asset_id, actorId), () => loopBackoff.start())}>
                    {loopStopBtn.label ?? t('asset.mdm.location.stopLoop')}
                  </Button>
                </div>
              </>
            ) : (
              <div>
                <Button variant="outline" size="sm" startIcon={loopStartBtn.icon ?? <Repeat size={14} />}
                  disabled={loopStartBtn.busy || actorId == null || !lostOn || startBusy}
                  onClick={() => actorId != null && run('LOOP_START', () => signalLocationLoop(status.asset_id, actorId, LOOP_WINDOW_SEC), () => loopBackoff.start())}>
                  {loopStartBtn.label ?? t('asset.mdm.location.startLoop')}
                </Button>
                <div className="text-xs text-subtler mt-1">{t('asset.mdm.location.loopHint')}</div>
              </div>
            )}
            {loopBackoff.timedOut && (
              <div className="text-xs text-warning-fg flex items-center gap-1">
                <AlertTriangle size={12} />{t('asset.mdm.lost.noAnswer')}
              </div>
            )}
          </div>

          {locBackoff.active && (
            <div className="text-xs text-subtle flex items-center gap-1">
              <Loader2 size={12} className="animate-spin" />{t('asset.mdm.location.waitingFix')}
            </div>
          )}
          {locBackoff.timedOut && (
            <div className="text-xs text-warning-fg flex items-center gap-1">
              <AlertTriangle size={12} />{t('asset.mdm.lost.noAnswer')}
            </div>
          )}

          {newestFixAt && (
            <div className="text-xs text-subtle">
              {t('asset.mdm.location.lastFix')} <DateTime value={newestFixAt} showTime />
            </div>
          )}
        </div>
      )}

      {/* ── Health check (IMPLEMENT 2026-12-13 manual_health_check_567) — drawn on
          its own status's may_start, not on canLostMode / canLocation. ── */}
      <MdmHealthCheckCard key={status.asset_id} assetId={status.asset_id} onAck={onAck} />

    </div>
  );
}

function LoopStatus({ loop }: { loop: MdmActiveLoop }) {
  const { t } = useTranslation();
  // NOT loop.progress — that column is text ("7/20"), which as a number is NaN
  // and silently killed this bar for weeks.
  const pct = loop.attempts_made != null && loop.max_attempts
    ? Math.round((loop.attempts_made / loop.max_attempts) * 100)
    : null;
  return (
    <div className="rounded-md border border-info-border bg-info-soft p-3 flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5 text-xs text-info-fg font-medium">
        <Loader2 size={13} className="animate-spin" />{t('asset.mdm.location.loopRunning')}
      </div>
      {pct != null && (
        <div className="h-1.5 rounded-full bg-info-border/40 overflow-hidden">
          <div className="h-full bg-info-fg" style={{ width: `${pct}%` }} />
        </div>
      )}
      <div className="text-xs text-subtle flex flex-wrap gap-x-3 gap-y-0.5">
        {loop.attempts_made != null && loop.max_attempts != null && (
          <span>{t('asset.mdm.location.loopAttempts', { made: loop.attempts_made, max: loop.max_attempts })}</span>
        )}
        {loop.ends_at && <span>{t('asset.mdm.location.loopEnds')} <RelativeDateTime value={loop.ends_at} staleAfterDays={9999} /></span>}
        {loop.last_location_at && <span>{t('asset.mdm.location.loopLast')} <RelativeDateTime value={loop.last_location_at} /></span>}
      </div>
    </div>
  );
}

// ── Polling helpers ──────────────────────────────────────────────────────────

/** Schedule ONE refetch shortly after next_poll_at (§8.2) — the system's own
 *  next round — instead of a fixed interval. If it's already past, wait 15s. */
function useNextPollAt(nextPollAt: string | null, refetch: () => void) {
  const refetchRef = useRef(refetch);
  refetchRef.current = refetch;
  useEffect(() => {
    if (!nextPollAt) return;
    const due = new Date(nextPollAt).getTime() + 5000;
    const delay = Number.isFinite(due) ? Math.max(due - Date.now(), 15000) : 15000;
    const id = setTimeout(() => refetchRef.current(), delay);
    return () => clearTimeout(id);
  }, [nextPollAt]);
}

const BACKOFF_STEPS = [3000, 5000, 8000, 13000, 20000, 30000]; // §8.3

/** After an action, refetch on a widening backoff for ~2 min, then give up with
 *  a "device hasn't answered" flag (§8.3) — never surfaced as an error. `step`
 *  is state so each tick re-schedules the next (wider) delay. Callers `stop()`
 *  when the awaited value flips, so success never shows the timeout note. */
function useBackoffPoll(refetch: () => void) {
  const [step, setStep] = useState(-1); // -1 = idle
  const [timedOut, setTimedOut] = useState(false);
  const refetchRef = useRef(refetch);
  refetchRef.current = refetch;

  const start = () => { setTimedOut(false); setStep(0); };
  const stop = () => { setTimedOut(false); setStep(-1); };

  useEffect(() => {
    if (step < 0) return;
    if (step >= BACKOFF_STEPS.length) { setStep(-1); setTimedOut(true); return; }
    const id = setTimeout(() => {
      refetchRef.current();
      setStep((s) => s + 1);
    }, BACKOFF_STEPS[step]);
    return () => clearTimeout(id);
  }, [step]);

  return { active: step >= 0, timedOut, start, stop };
}
