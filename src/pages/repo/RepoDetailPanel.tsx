import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Badge, Tooltip, PopOver, useSnackbarContext } from 'tsp-form';
import {
  User, Phone, Smartphone, Loader2, ClipboardList, Scale,
  Star, StarOff, CheckCircle, AlertTriangle, Repeat, ExternalLink,
  Printer, FileText, ChevronDown, PenLine, Eye, Store, History, Truck, Undo2, NotebookPen,
} from 'lucide-react';
import { DateTime } from '../../components/DateTime';
import { apiClient } from '../../lib/api';
import { formatTel } from '../../lib/format';
import { DeviceLink } from '../call-center/ccBadges';
import {
  fetchContractRepo, fetchRepoActions, fetchContractDeviceId, fetchRepoStatusReason, invalidateRepoQueries,
  dedupeRepoActions, POOL_TARGET,
  type RepoAction, type RepoActionCode,
} from './repoApi';
import { SendToRepoModal, type PoolMove } from '../call-center/SendToRepoModal';
import { DunningTimeline } from '../call-center/DunningTimeline';
import { LegalLogStepModal, legalResultLabel } from './LegalLogStepModal';
import { useRefreshRepoLegal } from './RepoLegalPanel';
import { RepoLogAttemptModal } from './RepoLogAttemptModal';
import { RepoGiveUpModal } from './RepoGiveUpModal';
import { RepoNoteActionModal, type NoteActionConfig } from './RepoNoteActionModal';
import { NOTE_ACTIONS } from './repoNoteActions';
import { RepoPrintModal, type RepoPrintDoc } from './RepoPrintModal';
import { beMediaRepoAuthorityPdf, beMediaRepoContractPdf, openPdfInNewTab } from '../../lib/beMedia';
import { RepoIcloudRevealModal, CopyRow } from './RepoIcloudRevealModal';
import { RepoHandoverModal } from './RepoHandoverModal';
import { RepoAlbum } from './RepoAlbum';
import { FieldFindPanel } from '../../components/fieldFind/FieldFindPanel';
import { DeviceLocationButton } from '../../components/deviceLocation/DeviceLocationDialog';
import { useMyPermissions } from '../../hooks/useMyPermissions';
import { DetailLine, DetailSection } from '../../components/DetailLine';
import { DeviceSignalsPanel, useDeviceSignals } from '../../components/DeviceSignalsPanel';
import { middleClick } from '../../lib/middleClick';

// Actions handled inline (focus toggle) or dedicated modals — not the note modal.
const INLINE_OR_DEDICATED = new Set<RepoActionCode>([
  'REPO_LOG_ATTEMPT', 'REPO_GIVE_UP', 'REPO_FOCUS_ADD', 'REPO_FOCUS_REMOVE', 'REPO_SET_TARGET',
  'REPO_PRINT_AUTHORITY', 'REPO_PRINT_CONTRACT', 'REPO_HANDOVER_START', 'LEGAL_LOG_STEP',
]);

const ACTION_COLOR: Partial<Record<RepoActionCode, 'primary' | 'warning' | 'danger'>> = {
  REPO_LOG_ATTEMPT: 'primary',
  REPO_GIVE_UP: 'warning',
  LEGAL_FINISH: 'primary',
};

const ACTION_ICON: Partial<Record<RepoActionCode, React.ReactNode>> = {
  REPO_GIVE_UP: <Scale size={14} />,
  REPO_PRINT_AUTHORITY: <Printer size={14} />,
  REPO_PRINT_CONTRACT: <FileText size={14} />,
  REPO_HANDOVER_START: <PenLine size={14} />,
  // Same icons as the contract page's ยึด/คดี tab (RepoLegalPanel).
  POOL_TO_REPO: <Truck size={14} />,
  LEGAL_RETURN_TO_REPO: <Truck size={14} />,
  POOL_TO_LEGAL: <Scale size={14} />,
  POOL_RETURN_ACTIVE: <Undo2 size={14} />,
  REPO_REVERT_ACTIVE: <Undo2 size={14} />,
  LEGAL_LOG_STEP: <NotebookPen size={14} />,
  LEGAL_FINISH: <CheckCircle size={14} />,
};

// Why an action can't be used right now.
//
// The repossession evaluator sends only "are you allowed" and "is it possible",
// with no reason — unlike the contract one, which also sends a blocking code.
// But its rules are fixed and public: each action is possible only in a given
// stage of the job. So the reason is derivable here rather than guessed, and
// the user gets "only while the job is waiting for legal" instead of a shrug.
//
// If the backend ever sends a reason of its own, prefer that and delete this.
const STAGE_REQUIRED: Partial<Record<RepoActionCode, 'REPO' | 'LEGAL' | 'EITHER'>> = {
  REPO_LOG_ATTEMPT: 'REPO',
  REPO_GIVE_UP: 'REPO',
  REPO_REVERT_ACTIVE: 'REPO',
  // REPO_ADD_NOTE has no entry: since mig 1806 a note is also allowed after the
  // recovery (REPO_COMPLETED / LEGAL_COMPLETED), so "only while in the pool" would
  // be wrong — it falls back to the generic "not possible now".
  REPO_SET_TARGET: 'EITHER',
  REPO_PRINT_AUTHORITY: 'EITHER',
  REPO_PRINT_CONTRACT: 'EITHER',
  REPO_HANDOVER_START: 'EITHER',
  LEGAL_FINISH: 'LEGAL',
  LEGAL_RETURN_TO_REPO: 'LEGAL',
  // WO 1987: the pool's own moves + the legal progress log.
  POOL_TO_LEGAL: 'REPO',
  POOL_RETURN_ACTIVE: 'EITHER',
  LEGAL_LOG_STEP: 'LEGAL',
};

function unavailableReason(
  action: RepoActionCode, t: ReturnType<typeof useTranslation>['t'],
): string {
  const stage = STAGE_REQUIRED[action];
  if (stage === 'REPO') return t('repo.action.onlyWhileAwaitingRepo');
  if (stage === 'LEGAL') return t('repo.action.onlyWhileAwaitingLegal');
  if (stage === 'EITHER') return t('repo.action.onlyWhileInPool');
  return t('repo.action.notAvailableNow');
}

export function RepoDetailPanel({ contractId, onChanged }: {
  contractId: number;
  isMobile: boolean;
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { addSnackbar } = useSnackbarContext();

  const { data: detail, isLoading } = useQuery({
    queryKey: ['repo', 'detail', contractId],
    queryFn: () => fetchContractRepo(contractId),
    staleTime: 15_000,
  });
  const { data: actions = [] } = useQuery({
    queryKey: ['repo', 'actions', contractId],
    queryFn: () => fetchRepoActions(contractId),
    staleTime: 15_000,
  });
  // The asset page routes by id; the repo views only give the device's code.
  const { data: deviceId = null } = useQuery({
    queryKey: ['repo', 'deviceId', contractId],
    queryFn: () => fetchContractDeviceId(contractId),
    staleTime: 5 * 60_000,
  });

  const { data: statusReason = null } = useQuery({
    queryKey: ['repo', 'statusReason', contractId],
    queryFn: () => fetchRepoStatusReason(contractId),
    staleTime: 15_000,
  });
  // MDM + NNF app facts, shown under whichever device the customer holds.
  const { data: signals } = useDeviceSignals(contractId);
  const mayFieldFind = useMyPermissions().hasPermission('MDM.FIELD_FIND');

  const [logOpen, setLogOpen] = useState(false);
  const [giveUpOpen, setGiveUpOpen] = useState(false);
  const [noteAction, setNoteAction] = useState<NoteActionConfig | null>(null);
  // The pool's three moves (WO 1987 §4.1) and the legal progress log (§4.2).
  const [move, setMove] = useState<PoolMove | null>(null);
  const lastMove = useRef<PoolMove>({ from: 'WAIT_FOR_REPO', to: 'WAIT_FOR_LEGAL' });
  if (move) lastMove.current = move;
  const [logStepOpen, setLogStepOpen] = useState(false);
  const [focusBusy, setFocusBusy] = useState(false);
  const [printDoc, setPrintDoc] = useState<RepoPrintDoc | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreTriggerRef = useRef<HTMLDivElement>(null);
  const [icloudOpen, setIcloudOpen] = useState(false);
  // Set when the iCloud modal learns the job has left this user's pool. The
  // refresh waits for the close: refetching now can empty this panel, which
  // would unmount the open modal and strand its backdrop.
  const refreshOnIcloudClose = useRef(false);
  const [handoverOpen, setHandoverOpen] = useState(false);

  // Refresh the whole section, not just this contract: the worklist behind the
  // panel shows the same job, and picking it up here used to leave that row
  // stale. onChanged still fires so the host can react (scroll, close, …).
  const refresh = () => {
    invalidateRepoQueries(queryClient);
    onChanged();
  };
  // A status change or a legal step also moves the contract's timeline and its page.
  const refreshRepoLegal = useRefreshRepoLegal(contractId);
  const refreshAll = () => { refreshRepoLegal(); onChanged(); };

  const contractCode = detail?.contract_code_display ?? '';

  const toggleFocus = async (add: boolean) => {
    setFocusBusy(true);
    try {
      await apiClient.rpc(add ? 'ops_repo_focus_add' : 'ops_repo_focus_remove', { p_contract_id: contractId });
      refresh();
      addSnackbar({
        message: <div className="alert alert-success"><CheckCircle size={16} /><span className="alert-description">{add ? t('repo.focus.added') : t('repo.focus.removed')}</span></div>,
        type: 'success',
      });
    } catch {
      addSnackbar({
        message: <div className="alert alert-danger"><AlertTriangle size={16} /><span className="alert-description">{t('common.error')}</span></div>,
        type: 'error',
      });
    } finally {
      setFocusBusy(false);
    }
  };

  // A print button: in place by default, in a new tab on ctrl/cmd or middle
  // click. If the browser blocks the new tab we fall back to showing it here
  // rather than doing nothing.
  const openPrint = async (action: RepoActionCode, newTab: boolean) => {
    const doc: RepoPrintDoc = action === 'REPO_PRINT_AUTHORITY' ? 'authority' : 'contract';
    if (!newTab) { setPrintDoc(doc); return; }
    const opened = await openPdfInNewTab(() => (
      doc === 'authority'
        ? beMediaRepoAuthorityPdf(contractId)
        : beMediaRepoContractPdf(contractId)
    ));
    if (!opened) setPrintDoc(doc);
  };

  const runAction = (a: RepoAction) => {
    if (!a.is_available) return;
    switch (a.action_code) {
      case 'REPO_LOG_ATTEMPT': setLogOpen(true); break;
      case 'REPO_GIVE_UP': setGiveUpOpen(true); break;
      case 'REPO_FOCUS_ADD': toggleFocus(true); break;
      case 'REPO_FOCUS_REMOVE': toggleFocus(false); break;
      case 'REPO_PRINT_AUTHORITY': setPrintDoc('authority'); break;
      case 'REPO_PRINT_CONTRACT': setPrintDoc('contract'); break;
      case 'REPO_HANDOVER_START': setHandoverOpen(true); break;
      case 'LEGAL_LOG_STEP': setLogStepOpen(true); break;
      default: {
        const target = POOL_TARGET[a.action_code];
        if (target && detail) { setMove({ from: detail.dunning_status, to: target }); break; }
        const cfg = NOTE_ACTIONS[a.action_code];
        if (cfg) setNoteAction(cfg);
      }
    }
  };

  if (isLoading) {
    return <div className="flex-1 flex items-center justify-center text-subtle"><Loader2 size={24} className="animate-spin" /></div>;
  }
  if (!detail) {
    return <div className="flex-1 flex items-center justify-center text-subtler text-sm">{t('common.noData')}</div>;
  }

  // Hide not-permitted; show permitted-but-unavailable as disabled with a tooltip.
  // REPO_SET_TARGET is deferred (no address picker in the MVP) — treat as not-wired.
  // This screen exists so an agent standing outside a customer's house can
  // record what happened. So the actions are split by their role here rather
  // than shown as eleven equals:
  //   · recording the visit      → the one primary button
  //   · the two printed sheets   → beside the device they describe, in the body
  //   · picking the job up       → its own header control
  //   · everything else          → one menu, every action listed with its
  //                                reason when it can't be used
  // One button per job (WO 1987 §3): the older "send back" / "back to repo" wins in its stage.
  const permitted = dedupeRepoActions(actions.filter((a) => a.is_permitted), detail.dunning_status);
  const isFocusAction = (c: RepoActionCode) => c === 'REPO_FOCUS_ADD' || c === 'REPO_FOCUS_REMOVE';
  const isPrintAction = (c: RepoActionCode) => c === 'REPO_PRINT_AUTHORITY' || c === 'REPO_PRINT_CONTRACT';
  // Lock + locate live in their own section with the device's status.
  const isLocateAction = (c: RepoActionCode) =>
    c === 'REPO_LOCATE_START' || c === 'REPO_LOCATE_STOP' || c === 'REPO_LOCATION_TRAIL';

  const primaryAction = permitted.find((a) => a.action_code === 'REPO_LOG_ATTEMPT') ?? null;
  // The good ending at the door — the customer hands the device back and
  // signs. Sits beside the primary button, not in the menu.
  const handoverAction = permitted.find((a) => a.action_code === 'REPO_HANDOVER_START') ?? null;
  const printActions = permitted.filter((a) => isPrintAction(a.action_code));
  // The album's add/remove needs the repo/legal grant; the evaluator's
  // is_permitted on any grant-only action says exactly that.
  const canEditAlbum = !!actions.find((a) => a.action_code === 'REPO_ADD_NOTE')?.is_permitted;
  const moreActions = permitted.filter(
    (a) => a.action_code !== 'REPO_LOG_ATTEMPT'
      && a.action_code !== 'REPO_HANDOVER_START'
      && !isFocusAction(a.action_code)
      && !isPrintAction(a.action_code)
      && !isLocateAction(a.action_code),
  );

  // Picking a job up is the gate on the iCloud password, so the control must be
  // findable even when the evaluator says no: permitted-but-unavailable renders
  // disabled with the reason, matching every other action here. Filtering on
  // is_available (as this did) made the button disappear entirely, which reads
  // as "the feature doesn't exist" — the reason production shows no picked-up
  // jobs at all (RECHECK 2026-09-30).
  const onFocus = detail.on_focus;
  // Past the pool (completed, or back to ACTIVE) the password is no longer
  // readable; the Apple ID still shows.
  const inPool = detail.dunning_status === 'WAIT_FOR_REPO' || detail.dunning_status === 'WAIT_FOR_LEGAL';
  const focusAction = actions.find(
    (a) => a.action_code === (onFocus ? 'REPO_FOCUS_REMOVE' : 'REPO_FOCUS_ADD') && a.is_permitted,
  );
  // Seeing the password takes the same repo/legal grant as picking the job up,
  // so the evaluator's permission on that action decides who gets the button.
  const canRevealIcloud = inPool && !!focusAction;

  const statusColor = detail.dunning_status === 'WAIT_FOR_LEGAL' ? 'warning'
    : detail.dunning_status === 'REPO_COMPLETED' || detail.dunning_status === 'LEGAL_COMPLETED' ? 'success'
    : 'danger';

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* Header */}
      {/* Wraps instead of forcing a minimum width: at a narrow window the code,
          the badge and the two controls could not fit on one line, and because
          nothing here shrinks they pushed the whole panel off the right edge.
          min-h rather than a fixed height so a second line has room. */}
      <div className="flex-none flex items-center flex-wrap gap-2 min-h-panel-header-h px-4 py-1.5 border-b border-line">
        {/* A real link, so ctrl/cmd-click and middle-click open the contract
            in a new tab. */}
        <Link
          to={`/admin/contracts/search/${contractId}`}
          className="font-mono text-sm font-medium truncate text-primary-fg hover:underline inline-flex items-center gap-1"
        >
          {contractCode}
          <ExternalLink size={12} className="shrink-0" />
        </Link>
        <Badge color={statusColor} size="sm">{t(`repo.status.${detail.dunning_status}`, { defaultValue: detail.dunning_status })}</Badge>
        {detail.branch_name && (
          <span className="text-sm text-subtle whitespace-nowrap inline-flex items-center gap-1"><Store size={13} />{t('repo.pool.branch', { name: detail.branch_name })}</span>
        )}
        <div className="ml-auto flex items-center gap-2">
          {focusAction && (
            <Tooltip
              content={focusAction.is_available
                ? (onFocus ? t('repo.focus.remove') : t('repo.focus.add'))
                : t('repo.action.notAvailableNow')}
              placement="top"
            >
              <Button
                variant="outline"
                size="sm"
                startIcon={focusBusy ? <Loader2 size={14} className="animate-spin" /> : onFocus ? <StarOff size={14} /> : <Star size={14} />}
                disabled={focusBusy || !focusAction.is_available}
                onClick={() => toggleFocus(!onFocus)}
              >
                {onFocus ? t('repo.focus.remove') : t('repo.focus.add')}
              </Button>
            </Tooltip>
          )}
        </div>
      </div>

      {/* Body — three plain sections, each a column of label/value rows:
          the job (why it is here, where it stands), the customer (who and
          where to go, the sheets to print before setting off), the device
          (what to bring back, its status, lock + locate). Photos last. */}
      <div className="flex-1 overflow-auto better-scroll px-4 py-3 flex flex-col gap-3">
        <DetailSection icon={<ClipboardList size={14} />} title={t('repo.detail.jobTitle')}>
          <DetailLine label={t('repo.detail.inStatus')}>
            <span>{t('repo.detail.days', { count: detail.days_in_status })}</span>
            <span className="text-xs text-subtle">{t('repo.detail.attempts', { count: detail.attempt_count })}</span>
          </DetailLine>
          {statusReason?.status_reason && (
            <DetailLine label={t('repo.detail.sentBecause')}>
              <span className="whitespace-pre-wrap">{statusReason.status_reason}</span>
            </DetailLine>
          )}
          <DetailLine label={t('repo.detail.lastAction')}>
            {/* Since WO 1987 a legal progress step lands here too (its own result codes) while
                never_actioned stays true, so the result decides. */}
            {!detail.last_action_result ? (
              <span className="text-subtler">{t('repo.detail.neverActioned')}</span>
            ) : (
              <>
                <span>{t(`repo.result.${detail.last_action_result}`, { defaultValue: legalResultLabel(t, detail.last_action_result) })}</span>
                <span className="text-xs text-subtle">
                  {detail.last_action_at && <DateTime value={detail.last_action_at} showTime />}
                  {detail.last_action_by_username && <> · {detail.last_action_by_username}</>}
                </span>
              </>
            )}
          </DetailLine>
          {detail.note && (
            <DetailLine label={t('repo.detail.note')}>
              <span className="whitespace-pre-wrap text-subtle">{detail.note}</span>
            </DetailLine>
          )}
        </DetailSection>

        <DetailSection icon={<User size={14} />} title={t('repo.detail.customerTitle')}>
          <DetailLine label={t('repo.detail.name')}>
            <span className="font-medium">{detail.customer_name ?? '—'}</span>
          </DetailLine>
          {detail.customer_tel && (
            <DetailLine label={t('repo.detail.phone')}>
              <a href={`tel:${detail.customer_tel}`} className="inline-flex items-center gap-1 text-primary-fg hover:underline tabular-nums">
                <Phone size={12} />{formatTel(detail.customer_tel)}
              </a>
            </DetailLine>
          )}
          <DetailLine label={t('repo.detail.address')}>
            <span className={detail.address_display ? '' : 'text-subtler'}>{detail.address_display ?? t('repo.detail.noAddress')}</span>
            {detail.geo_precision === 'CENTROID' && (
              <span className="text-xs text-warning-fg flex items-start gap-1 basis-full">
                <AlertTriangle size={12} className="shrink-0 mt-0.5" />{t('repo.geo.centroidWarn')}
              </span>
            )}
          </DetailLine>
          {/* The two sheets describe this customer, address and device, and are
              printed before setting off — so here, not in the footer. */}
          {printActions.length > 0 && (
            <div className="pt-2 mt-1 border-t border-line-subtle flex flex-wrap gap-2">
              {printActions.map((a) => (
                <Tooltip
                  key={a.action_code}
                  content={a.is_available
                    ? t(`repo.action.${a.action_code}`)
                    : unavailableReason(a.action_code, t)}
                  placement="top"
                >
                  <Button
                    variant="outline"
                    size="sm"
                    startIcon={ACTION_ICON[a.action_code]}
                    disabled={!a.is_available}
                    {...middleClick(() => openPrint(a.action_code, true))}
                    onClick={(e) => openPrint(a.action_code, e.ctrlKey || e.metaKey)}
                  >
                    {t(`repo.action.${a.action_code}`, { defaultValue: a.action_code })}
                  </Button>
                </Tooltip>
              ))}
            </div>
          )}
        </DetailSection>

        {detail.device_code_display && (
          <DetailSection icon={<Smartphone size={14} />} title={t('repo.detail.deviceTitle')}>
            <DetailLine label={t('repo.detail.model')}>
              <span className="flex flex-col items-start gap-0.5 min-w-0">
                {detail.product_display_name && <span>{detail.product_display_name}</span>}
                <DeviceLink deviceId={deviceId} code={detail.device_code_display} product={null} />
                {detail.device_serial && <span className="text-xs text-subtle font-mono">{detail.device_serial}</span>}
              </span>
            </DetailLine>
            {signals && !signals.device_is_loaner && <DeviceSignalsPanel contractId={contractId} signals={signals} bare />}
            {/* The password button is never disabled while the job is in the
                pool: not picked up yet → the same press picks it up, then
                reveals (DELIVERY 2026-10-01). */}
            <DetailLine label={t('repo.icloud.short')}>
              {detail.has_icloud ? (
                <span className="flex flex-col gap-1.5 flex-1 min-w-0">
                  {detail.device_icloud_apple_id && <CopyRow label="" value={detail.device_icloud_apple_id} />}
                  {canRevealIcloud && (
                    <span>
                      <Button variant="outline" size="sm" startIcon={<Eye size={14} />} onClick={() => setIcloudOpen(true)}>
                        {onFocus ? t('repo.icloud.revealButton') : t('repo.icloud.pickUpAndReveal')}
                      </Button>
                    </span>
                  )}
                </span>
              ) : (
                <span className="text-subtler">{t('repo.icloud.noIcloud')}</span>
              )}
            </DetailLine>
            {/* Loaner — prominent: the crew must collect it too */}
            {detail.has_loaner && (
              <div className="flex items-start gap-2 text-sm rounded-md bg-danger-soft border border-danger-border px-2.5 py-2">
                <Repeat size={14} className="text-danger-fg shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="text-xs font-medium text-danger-fg">{t('callCenter.loanerToCollect')}</div>
                  {detail.loaner_product_display_name && <div className="text-sm">{detail.loaner_product_display_name}</div>}
                  <DeviceLink deviceId={detail.loaner_device_id} code={detail.loaner_code_display} product={null} />
                </div>
              </div>
            )}
            {signals?.device_is_loaner && <DeviceSignalsPanel contractId={contractId} signals={signals} bare />}
            {/* Field find (IMPLEMENT 2026-11-16 field_find_buttons_477) replaced the old
                lock + locate pair (REPO_LOCATE_START/STOP, §3); the location window stays. */}
            <div className="pt-2 mt-1 border-t border-line-subtle flex flex-col gap-2">
              {mayFieldFind && signals?.mdm_enrolled !== false && <FieldFindPanel target={{ contractId }} />}
              <div>
                <DeviceLocationButton contractId={contractId} lastFixAt={signals?.mdm_last_location_at ?? null} />
              </div>
            </div>
          </DetailSection>
        )}

        <RepoAlbum contractId={contractId} contractCode={contractCode} canEdit={canEditAlbum} />

        {/* The job's story (WO 1987 §4.3): the pool reads the contract's timeline — repo / legal
            rows and status changes, everything one switch away. */}
        <DetailSection icon={<History size={14} />} title={t('repoLegal.historyTitle')}>
          <DunningTimeline contractId={contractId} repoLegalOnly emptyText={t('repoLegal.noHistory')} />
        </DetailSection>
      </div>

      {/* Actions.
          One primary button for the job this screen exists for; everything else
          behind a menu so it can't compete with it. Every action the backend
          returns is listed there — disabled with its reason, never hidden. */}
      {(primaryAction || handoverAction || moreActions.length > 0) && (
        <div className="flex-none border-t border-line px-4 py-3 flex items-center gap-2">
          {primaryAction && (
            <Tooltip
              content={primaryAction.is_available
                ? t('repo.action.REPO_LOG_ATTEMPT')
                : unavailableReason(primaryAction.action_code, t)}
              placement="top"
            >
              <Button
                variant="primary"
                size="sm"
                startIcon={<ClipboardList size={14} />}
                disabled={!primaryAction.is_available}
                onClick={() => runAction(primaryAction)}
              >
                {t('repo.action.REPO_LOG_ATTEMPT')}
              </Button>
            </Tooltip>
          )}

          {handoverAction && (
            <Tooltip
              content={handoverAction.is_available
                ? t('repo.handover.tooltip')
                : unavailableReason(handoverAction.action_code, t)}
              placement="top"
            >
              <Button
                variant="outline"
                size="sm"
                startIcon={<PenLine size={14} />}
                disabled={!handoverAction.is_available}
                onClick={() => runAction(handoverAction)}
              >
                {t('repo.action.REPO_HANDOVER_START')}
              </Button>
            </Tooltip>
          )}

          {moreActions.length > 0 && (
            <div ref={moreTriggerRef} className="ml-auto">
              <Button
                variant="outline"
                size="sm"
                endIcon={<ChevronDown size={14} />}
                onClick={() => setMoreOpen((v) => !v)}
              >
                {t('repo.action.more')}
              </Button>
            </div>
          )}
        </div>
      )}

      <PopOver
        isOpen={moreOpen}
        onClose={() => setMoreOpen(false)}
        triggerRef={moreTriggerRef}
        placement="top"
        align="end"
        maxWidth="22rem"
      >
        <div className="flex flex-col p-1.5">
          {moreActions.map((a) => {
            const wired = INLINE_OR_DEDICATED.has(a.action_code) || !!NOTE_ACTIONS[a.action_code] || !!POOL_TARGET[a.action_code];
            const isSetTarget = a.action_code === 'REPO_SET_TARGET'; // no address picker yet
            const disabled = !a.is_available || !wired || isSetTarget;
            const reason = isSetTarget
              ? t('repo.action.setTargetDeferred')
              : !a.is_available
                ? unavailableReason(a.action_code, t)
                : !wired
                  ? t('repo.action.notWiredHere')
                  : null;
            return (
              <button
                key={a.action_code}
                type="button"
                disabled={disabled}
                onClick={() => { setMoreOpen(false); runAction(a); }}
                className="text-left px-2.5 py-2 rounded-md flex items-start gap-2.5 bg-transparent border-none cursor-pointer hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:bg-transparent"
              >
                <span className="shrink-0 mt-0.5 text-subtle">
                  {ACTION_ICON[a.action_code] ?? <ClipboardList size={14} />}
                </span>
                <span className="min-w-0 flex flex-col gap-0.5">
                  <span className={`text-sm ${ACTION_COLOR[a.action_code] === 'danger' || a.action_code === 'REPO_GIVE_UP' ? 'text-warning-fg' : ''}`}>
                    {t(`repo.action.${a.action_code}`, { defaultValue: a.action_code })}
                  </span>
                  {reason && <span className="text-xs text-subtle">{reason}</span>}
                </span>
              </button>
            );
          })}
        </div>
      </PopOver>

      <RepoLogAttemptModal
        open={logOpen}
        contractId={contractId}
        contractCode={contractCode}
        onClose={() => setLogOpen(false)}
        onSuccess={refresh}
      />
      <RepoGiveUpModal
        open={giveUpOpen}
        contractId={contractId}
        contractCode={contractCode}
        onClose={() => setGiveUpOpen(false)}
        onSuccess={refresh}
      />
      <RepoNoteActionModal
        open={!!noteAction}
        config={noteAction}
        contractId={contractId}
        contractCode={contractCode}
        onClose={() => setNoteAction(null)}
        onSuccess={refresh}
      />
      <SendToRepoModal
        open={!!move}
        direction="send"
        pool={move ?? lastMove.current}
        contractId={contractId}
        contractCode={contractCode}
        onClose={() => setMove(null)}
        onChanged={refreshAll}
      />
      <LegalLogStepModal
        open={logStepOpen}
        contractId={contractId}
        contractCode={contractCode}
        onClose={() => setLogStepOpen(false)}
        onSuccess={refreshAll}
      />
      <RepoPrintModal
        open={!!printDoc}
        doc={printDoc ?? 'authority'}
        contractId={contractId}
        contractCode={contractCode}
        onClose={() => setPrintDoc(null)}
      />
      <RepoHandoverModal
        open={handoverOpen}
        contractId={contractId}
        contractCode={contractCode}
        onClose={() => setHandoverOpen(false)}
        onSuccess={refresh}
      />
      <RepoIcloudRevealModal
        open={icloudOpen}
        contractId={contractId}
        contractCode={contractCode}
        deviceCode={detail.device_code_display}
        pickUpFirst={!onFocus}
        onClose={() => {
          setIcloudOpen(false);
          if (refreshOnIcloudClose.current) { refreshOnIcloudClose.current = false; refresh(); }
        }}
        onFocusChanged={refresh}
        onLeftPool={() => { refreshOnIcloudClose.current = true; }}
      />
    </div>
  );
}
