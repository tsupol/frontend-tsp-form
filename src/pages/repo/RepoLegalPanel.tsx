// ยึด/คดี — the contract's place with the repo / legal teams, in one place (WO 1988 §5, WO 1987).
// The body of the contract page's "ยึด/คดี" tab, and of the window the silent-watch detail opens
// (1988 §6) — one component so the two can't drift apart.
//
//  · now: the mark, the status, since when, why, and who set it (latest STATUS_CHANGED row —
//    so a collector who can't pull it back knows whom to ask, 1988 header)
//  · buttons: fn_repo_available_actions only (1987 §3) — drawn when is_permitted, greyed when
//    not is_available; same-job pairs de-duplicated (dedupeRepoActions)
//  · the yard's latest work (v_repo_pool; no row = this user can't read the pool → hidden)
//  · history: v_contract_dunning_timeline, repo / legal rows and status changes by default
//  · "เปิดในกองยึด" when the pool has the contract
// After any success: the contract, the buttons and the history are read again.

import { useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Modal, Tooltip } from 'tsp-form';
import {
  ClipboardList, ExternalLink, Flag, Loader2, NotebookPen, Scale, Truck, Undo2, CheckCircle,
} from 'lucide-react';
import { apiClient } from '../../lib/api';
import { DateTime } from '../../components/DateTime';
import { DetailLine, DetailSection } from '../../components/DetailLine';
import { DunningZoneIcon, isDunningZone } from '../../components/dunningZone/DunningZoneIcon';
import { DunningTimeline } from '../call-center/DunningTimeline';
import { ccKeys, type TimelineRow } from '../call-center/callCenterApi';
import { SendToRepoModal, type PoolMove } from '../call-center/SendToRepoModal';
import { RepoGiveUpModal } from './RepoGiveUpModal';
import { RepoNoteActionModal, type NoteActionConfig } from './RepoNoteActionModal';
import { NOTE_ACTIONS } from './repoNoteActions';
import { LegalLogStepModal, legalResultLabel } from './LegalLogStepModal';
import {
  dedupeRepoActions, fetchContractZone, fetchRepoActions, fetchRepoPoolLatest, invalidateRepoQueries,
  POOL_TARGET, REPO_LEGAL_TAB_ACTIONS, repoZoneKey, type RepoAction, type RepoActionCode,
} from './repoApi';

/** Statuses the tab shows for everyone who can open the contract, read-only (1988 §5). */
const ZONE_STATUSES = ['WAIT_FOR_REPO', 'WAIT_FOR_LEGAL', 'REPO_COMPLETED', 'LEGAL_COMPLETED'];

/** The evaluator for this contract, on the key the pool screen uses, so one refresh covers both.
 *  A shop session is refused by it: that is "no buttons", not an error to show. */
export function useRepoActions(contractId: number, enabled = true) {
  return useQuery({
    queryKey: ['repo', 'actions', contractId],
    queryFn: () => fetchRepoActions(contractId),
    staleTime: 15_000,
    retry: false,
    enabled,
  });
}

/** Whether the ยึด/คดี tab (or the silent-watch button) shows: the contract is with the teams
 *  (read-only for everyone), or this user has a tab button (the pool — they need it while the
 *  contract is still with the collectors, it is where they send it). `resolved` = both answers in. */
export function useRepoLegalVisible(contractId: number, dunningStatus: string | null | undefined, statusKnown: boolean) {
  const actions = useRepoActions(contractId);
  const inZone = ZONE_STATUSES.includes(dunningStatus ?? '');
  const hasButton = (actions.data ?? []).some((a) => a.is_permitted && REPO_LEGAL_TAB_ACTIONS.includes(a.action_code));
  return {
    visible: inZone || hasButton,
    resolved: statusKnown && (inZone || !actions.isLoading),
  };
}

/** Everything that shows the contract's place with the teams, read again after a change. */
export function useRefreshRepoLegal(contractId: number) {
  const queryClient = useQueryClient();
  return () => {
    invalidateRepoQueries(queryClient);
    void queryClient.invalidateQueries({ queryKey: ['contract-detail', contractId] });
    void queryClient.invalidateQueries({ queryKey: ccKeys.timeline(contractId) });
    void queryClient.invalidateQueries({ queryKey: ccKeys.bookRow(contractId) });
    void queryClient.invalidateQueries({ queryKey: ['cc', 'book'] });
    void queryClient.invalidateQueries({ queryKey: ['contract-search'] });
    void queryClient.invalidateQueries({ queryKey: ['chat-thread-meta', contractId] });
    void queryClient.invalidateQueries({ queryKey: ['silent-watch'] });
  };
}

const ACTION_ICON: Partial<Record<RepoActionCode, ReactNode>> = {
  POOL_TO_REPO: <Truck size={14} />,
  LEGAL_RETURN_TO_REPO: <Truck size={14} />,
  POOL_TO_LEGAL: <Scale size={14} />,
  POOL_RETURN_ACTIVE: <Undo2 size={14} />,
  REPO_REVERT_ACTIVE: <Undo2 size={14} />,
  REPO_GIVE_UP: <Scale size={14} />,
  LEGAL_LOG_STEP: <NotebookPen size={14} />,
  LEGAL_FINISH: <CheckCircle size={14} />,
};

/** Why a button is grey: the stage it needs (the evaluator sends no reason). */
function unavailableText(code: RepoActionCode, status: string | null | undefined, t: ReturnType<typeof useTranslation>['t']): string {
  if (status === 'REPO_COMPLETED' || status === 'LEGAL_COMPLETED') return t('repoLegal.unavailable.closed');
  switch (code) {
    case 'POOL_TO_REPO': return t('repoLegal.unavailable.alreadyRepo');
    case 'POOL_TO_LEGAL': return t('repoLegal.unavailable.alreadyLegal');
    case 'POOL_RETURN_ACTIVE': return t('repoLegal.unavailable.alreadyActive');
    case 'REPO_REVERT_ACTIVE':
    case 'REPO_GIVE_UP': return t('repo.action.onlyWhileAwaitingRepo');
    default: return t('repo.action.onlyWhileAwaitingLegal');
  }
}

export function RepoLegalPanel({ contractId }: { contractId: number }) {
  const { t } = useTranslation();
  const refresh = useRefreshRepoLegal(contractId);
  const { data: zone, isLoading } = useQuery({
    queryKey: repoZoneKey(contractId),
    queryFn: () => fetchContractZone(contractId),
    staleTime: 15_000,
  });
  const { data: actions = [] } = useRepoActions(contractId);
  const status = zone?.dunning_status ?? 'ACTIVE';
  const inPool = status === 'WAIT_FOR_REPO' || status === 'WAIT_FOR_LEGAL';
  const { data: latest = null } = useQuery({
    queryKey: ['repo', 'pool-latest', contractId],
    queryFn: () => fetchRepoPoolLatest(contractId),
    enabled: inPool,
    staleTime: 15_000,
    retry: false,
  });
  // Who set the status now in force (1988 header): the newest status change.
  const { data: lastChange = null } = useQuery({
    queryKey: [...ccKeys.timeline(contractId), 'last-status'],
    queryFn: () => apiClient
      .get<TimelineRow[]>(`/v_contract_dunning_timeline?contract_id=eq.${contractId}&event_type=eq.STATUS_CHANGED&order=created_at.desc,id.desc&limit=1`)
      .then((rows) => rows[0] ?? null),
    staleTime: 15_000,
  });

  const [move, setMove] = useState<PoolMove | null>(null);
  const lastMove = useRef<PoolMove>({ from: 'ACTIVE', to: 'WAIT_FOR_REPO' });
  if (move) lastMove.current = move;
  const [noteAction, setNoteAction] = useState<NoteActionConfig | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  const [giveUpOpen, setGiveUpOpen] = useState(false);

  if (isLoading) {
    return <div className="py-10 flex justify-center text-subtler"><Loader2 size={20} className="animate-spin" /></div>;
  }
  if (!zone) return <div className="py-6 text-sm text-subtler text-center">{t('common.noData')}</div>;

  const code = zone.code_display;
  const shown = dedupeRepoActions(
    actions.filter((a) => a.is_permitted && REPO_LEGAL_TAB_ACTIONS.includes(a.action_code)),
    status,
  );
  const statusButtons = shown.filter((a) => a.action_code !== 'LEGAL_LOG_STEP' && a.action_code !== 'LEGAL_FINISH');
  const legalButtons = shown.filter((a) => a.action_code === 'LEGAL_LOG_STEP' || a.action_code === 'LEGAL_FINISH');

  const run = (a: RepoAction) => {
    const target = POOL_TARGET[a.action_code];
    if (target) { setMove({ from: status, to: target }); return; }
    if (a.action_code === 'LEGAL_LOG_STEP') { setLogOpen(true); return; }
    if (a.action_code === 'REPO_GIVE_UP') { setGiveUpOpen(true); return; }
    const cfg = NOTE_ACTIONS[a.action_code];
    if (cfg) setNoteAction(cfg);
  };

  const button = (a: RepoAction) => {
    const label = t(`repoLegal.action.${a.action_code}`, { defaultValue: t(`repo.action.${a.action_code}`, { defaultValue: a.action_code }) });
    return (
      <Tooltip key={a.action_code} content={a.is_available ? label : unavailableText(a.action_code, status, t)} placement="top">
        <span className="inline-flex">
          <Button
            variant="outline"
            size="sm"
            startIcon={ACTION_ICON[a.action_code] ?? <ClipboardList size={14} />}
            disabled={!a.is_available}
            onClick={() => run(a)}
            data-action={a.action_code}
          >
            {label}
          </Button>
        </span>
      </Tooltip>
    );
  };

  const setter = lastChange && !lastChange.is_system
    ? (lastChange.actor_display_name || lastChange.actor_username)
    : lastChange ? t('callCenter.systemActor') : null;

  return (
    <div className="flex flex-col gap-3" data-repo-legal>
      <DetailSection icon={<Flag size={14} />} title={t('repoLegal.nowTitle')}>
        <DetailLine label={t('repoLegal.status')}>
          <span className="inline-flex items-center gap-2 flex-wrap">
            {isDunningZone(status) && <DunningZoneIcon status={status} size={20} />}
            <Badge size="sm" color={inPool ? 'info' : status === 'ACTIVE' ? 'default' : 'success'} data-status={status}>
              {t(`callCenter.dunningStatus.${status}`, { defaultValue: status })}
            </Badge>
          </span>
        </DetailLine>
        {zone.dunning_status_at && (
          <DetailLine label={t('repoLegal.since')}>
            <DateTime value={zone.dunning_status_at} showTime />
            {setter && <span className="text-xs text-subtle">{t('repoLegal.setBy', { name: setter })}</span>}
          </DetailLine>
        )}
        {zone.dunning_status_reason && (
          <DetailLine label={t('repoLegal.reason')}>
            <span className="whitespace-pre-wrap break-words">{zone.dunning_status_reason}</span>
          </DetailLine>
        )}
        {(statusButtons.length > 0 || legalButtons.length > 0) && (
          <div className="pt-2 mt-1 border-t border-line-subtle flex flex-col gap-2">
            {statusButtons.length > 0 && <div className="flex flex-wrap gap-2" data-repo-legal-moves>{statusButtons.map(button)}</div>}
            {legalButtons.length > 0 && <div className="flex flex-wrap gap-2" data-repo-legal-steps>{legalButtons.map(button)}</div>}
          </div>
        )}
      </DetailSection>

      {inPool && latest && (
        <DetailSection icon={<ClipboardList size={14} />} title={t('repoLegal.latestTitle')}>
          <DetailLine label={t('repo.detail.inStatus')}>
            <span>{t('repo.detail.days', { count: latest.days_waiting })}</span>
            <span className="text-xs text-subtle">{t('repo.detail.attempts', { count: latest.attempt_count })}</span>
          </DetailLine>
          <DetailLine label={t('repo.detail.lastAction')}>
            {/* A legal progress step lands here too (1987 §4.2) without counting as a field visit,
                so the result decides, not never_actioned. */}
            {!latest.last_action_result ? (
              <span className="text-subtler">{t('repo.detail.neverActioned')}</span>
            ) : (
              <>
                <span>{t(`repo.result.${latest.last_action_result}`, { defaultValue: legalResultLabel(t, latest.last_action_result) })}</span>
                {latest.last_action_at && <span className="text-xs text-subtle"><DateTime value={latest.last_action_at} showTime /></span>}
              </>
            )}
          </DetailLine>
          <div className="pt-1">
            <Link
              to={`/admin/repo/pool/${contractId}`}
              className="text-sm text-primary-fg hover:underline inline-flex items-center gap-1"
              data-open-in-pool
            >
              {t('repoLegal.openInPool')}
              <ExternalLink size={12} />
            </Link>
          </div>
        </DetailSection>
      )}

      <DetailSection icon={<ClipboardList size={14} />} title={t('repoLegal.historyTitle')}>
        <DunningTimeline contractId={contractId} repoLegalOnly emptyText={t('repoLegal.noHistory')} />
      </DetailSection>

      <SendToRepoModal
        open={!!move}
        direction="send"
        pool={move ?? lastMove.current}
        contractId={contractId}
        contractCode={code}
        onClose={() => setMove(null)}
        onChanged={refresh}
      />
      <RepoNoteActionModal
        open={!!noteAction}
        config={noteAction}
        contractId={contractId}
        contractCode={code}
        onClose={() => setNoteAction(null)}
        onSuccess={refresh}
      />
      <RepoGiveUpModal
        open={giveUpOpen}
        contractId={contractId}
        contractCode={code}
        onClose={() => setGiveUpOpen(false)}
        onSuccess={refresh}
      />
      <LegalLogStepModal
        open={logOpen}
        contractId={contractId}
        contractCode={code}
        onClose={() => setLogOpen(false)}
        onSuccess={refresh}
      />
    </div>
  );
}

/** The same body in a window, for screens that must not be left (silent watch, 1988 §6;
 *  the collector's dunning view for a pool member, 1987 header §4). */
export function RepoLegalDialog({ open, contractId, contractCode, onClose }: {
  open: boolean;
  contractId: number;
  contractCode: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Modal open={open} onClose={onClose} maxWidth="40rem" width="100%" ariaLabel={t('repoLegal.tab')}>
      <div className="flex flex-col overflow-hidden" style={{ maxHeight: '90dvh' }}>
        <div className="modal-header">
          <h2 className="modal-title">{t('repoLegal.dialogTitle', { code: contractCode })}</h2>
          <button type="button" className="modal-close-btn" onClick={onClose} aria-label={t('common.close')}>×</button>
        </div>
        <div className="modal-content min-w-0">
          {open && <RepoLegalPanel contractId={contractId} />}
        </div>
      </div>
    </Modal>
  );
}
