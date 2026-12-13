import { useTranslation } from 'react-i18next';
import type { RepoState } from './queueApi';
import { REPO_LOOK, REPO_ZONE } from './repoLook';
import { DunningZoneIcon, isDunningZone } from '../../../components/dunningZone/DunningZoneIcon';

/** The chip in the row over a head (same height as the relief hourglass).
 *  With the repo / legal team it is their mark — the running person / the scales, the same
 *  look as on every other screen (WO 1988), decided by `dunning_status`. "Sent back by the
 *  repo team" has no such status, so it keeps its round chip. */
export function RepoBadge({ state, dunningStatus }: { state: RepoState; dunningStatus?: string | null }) {
  const { t } = useTranslation();
  if (isDunningZone(dunningStatus)) {
    return (
      <i className="dq-tag-zone" aria-label={t(`dunningZone.${dunningStatus}`)}>
        {/* The head tag is white in both themes, so the light-ground colours. */}
        <DunningZoneIcon status={dunningStatus} size={16} theme="light" />
      </i>
    );
  }
  if (state !== 'RETURNED') return null;
  const { color, Icon } = REPO_LOOK.RETURNED;
  return (
    <i className="dq-tag-repo" style={{ background: color }} aria-label={t(`dunningQueue.repoState.${state}`)}>
      <Icon size={9} strokeWidth={2.6} />
    </i>
  );
}

/** Chip + words, for the legend and the work panel. */
export function RepoLabel({ state }: { state: RepoState }) {
  const { t } = useTranslation();
  if (state === 'NONE') return null;
  const zone = REPO_ZONE[state];
  if (zone) {
    return (
      <span className="dq-repo-label">
        <DunningZoneIcon status={zone} size={16} />
        {t(`dunningQueue.repoState.${state}`)}
      </span>
    );
  }
  const { color, Icon } = REPO_LOOK[state];
  return (
    <span className="dq-repo-label">
      <i className="dq-tag-repo" style={{ background: color }}><Icon size={10} strokeWidth={2.6} /></i>
      {t(`dunningQueue.repoState.${state}`)}
    </span>
  );
}
