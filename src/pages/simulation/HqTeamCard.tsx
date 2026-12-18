import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import { IconText } from 'tsp-form';
import { DateTime } from '../../components/DateTime';
import { useAuth } from '../../contexts/AuthContext';
import { isRepoMenuRole } from '../../lib/repoMenu';
import { teamName, type HqTeam, type HqTeamKind, type SimBranch } from './simulationTypes';
import { SimWindow } from './SimWindow';
import type { WindowStack } from './useWindowStack';

// The card a collection / repo / legal room opens (WO 2026-12-18 mig 2059 §3): the same frame
// as a pool's card. Every figure is the room's own (hq.teams[] row), never added up here. No
// contract list (the RPC sends none for these rooms; the work screen has it) and no [พนักงาน]:
// that button sends hq.pools[].id, and a collection room's id is another set of numbers.

/** The work screen each room leads to, and its menu label. */
const WORK: Record<HqTeamKind, { path: string; labelKey: string }> = {
  COLLECTION: { path: '/admin/collections/worklist', labelKey: 'nav.overdueWorklist' },
  REPO: { path: '/admin/repo/yard', labelKey: 'nav.repoYard' },
  LEGAL: { path: '/admin/repo/pool', labelKey: 'nav.repoPool' },
};

export function HqTeamCard({ team, branches, stack, onClose }: {
  team: HqTeam;
  branches: SimBranch[];
  stack: WindowStack;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { user, isDealPartner } = useAuth();
  const nameOf = (id: number) => branches.find(b => b.id === id)?.name ?? `#${id}`;
  // The link shows when its menu does (AppSideNav): collections for everyone but a deal-partner
  // shop, repo / legal for the repo-menu roles.
  const work = WORK[team.kind];
  const canWork = team.kind === 'COLLECTION' ? !isDealPartner : isRepoMenuRole(user?.role_code);
  const doneKey = `simulation.hq.done_${team.kind}`;

  return (
    <SimWindow id="hq" openWidth={300} stack={stack} onClose={onClose} className="sim__detail" data-testid="sim-hq-team-card" data-team={team.key}
      head={<h3>{teamName(t, team)}{team.name && <small>{t(`simulation.hq.kind_${team.kind}`)}</small>}</h3>}>
      {canWork && (
        <div className="mb-2">
          <Link to={work.path} className="text-sm font-medium text-primary-fg hover:underline inline-flex" data-testid="sim-team-work">
            <IconText endIcon={<ExternalLink />}>{t(work.labelKey)}</IconText>
          </Link>
        </div>
      )}
      <dl>
        <dt>{t(`simulation.hq.waiting_${team.kind}`)}</dt><dd>{team.waiting}</dd>
        {team.kind === 'COLLECTION' && (
          <>
            <dt>{t('simulation.hq.withRepo')}</dt><dd>{team.with_repo ?? 0}</dd>
            <dt>{t('simulation.hq.withLegal')}</dt><dd>{team.with_legal ?? 0}</dd>
          </>
        )}
        {team.kind === 'REPO' && <><dt>{t('simulation.hq.picked')}</dt><dd>{team.picked ?? 0}</dd></>}
        <dt>{t(`${doneKey}Today`)}</dt><dd>{team.done_today}</dd>
        <dt>{t('simulation.hq.teamMembers')}</dt><dd>{t('simulation.hq.membersValue', { m: team.members, a: team.active_today })}</dd>
      </dl>

      {team.days.length > 0 && (
        <table className="sim__days" data-testid="sim-hq-team-days">
          <thead className="table-header">
            <tr className="table-row">
              <th className="table-head">{t('simulation.hq.day')}</th>
              <th className="table-head">{t(doneKey)}</th>
            </tr>
          </thead>
          <tbody>
            {team.days.map(d => (
              <tr key={d.day}><td><DateTime value={d.day} showTime={false} /></td><td>{d.done}</td></tr>
            ))}
          </tbody>
        </table>
      )}

      {team.kind === 'COLLECTION' && (
        <>
          <h4 className="sim__sub">{t('simulation.hq.shops')}</h4>
          <div className="sim__waiter">{team.branch_ids.map(nameOf).join(' · ') || t('simulation.hq.none')}</div>
        </>
      )}
    </SimWindow>
  );
}
