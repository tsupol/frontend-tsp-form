// ลานงานยึด — the repo pool as a picture for the repo team (UI_SUMMARY 168 · IMPLEMENT
// 2026-11-15 repo_yard). A view of the same pool as the list (v_repo_pool): which jobs are
// new, which nobody has picked, which are easy to find (located / MDM still answering), and
// which shop each came from. Tap a person → the job's card with its actions.

import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Button, IconText, MobileHeader, PageNav, PageNavPanel, Tooltip } from 'tsp-form';
import { AlertTriangle, ArrowRightFromLine, Maximize2, Minimize2, RefreshCw } from 'lucide-react';
import { EntityCodeLink } from '../../../components/EntityCodeLink';
import { HomePin } from '../../../components/homePin/HomePin';
import { FieldFindMark } from '../../../components/fieldFind/FieldFindMark';
import { SimWindow } from '../../simulation/SimWindow';
import { useWindowStack } from '../../simulation/useWindowStack';
import { QueueSheet } from '../../call-center/queue/QueueSheet';
import '../../simulation/simulation.css';
import '../../call-center/queue/queue.css';
import './yard.css';
import { useRepoYard, type YardData, type YardJob } from './yardApi';
import { YardScene, type YardSceneHandle } from './YardScene';
import { YardCard } from './YardCard';
import { YardChips, type YardChip } from './YardChips';
import { YardInfo } from './YardInfo';

const WIDE = '(min-width: 1024px)';
/** One colour per shop — the dot over a head is the only sign of the shop there, so shops on
    screen together must not share one. Past 16 shops they repeat. */
const SHOP_COLORS = [
  '#dc2626', '#2563eb', '#f97316', '#7c3aed', '#0d9488', '#ec4899', '#84cc16', '#38bdf8',
  '#eab308', '#78350f', '#166534', '#1e3a8a', '#c084fc', '#64748b', '#fda4af', '#111827',
];
const BY_SHOP_KEY = 'repoYard.byShop';
const readByShop = () => { try { return localStorage.getItem(BY_SHOP_KEY) === '1'; } catch { return false; } };

export function RepoYardPage() {
  const { t } = useTranslation();
  return (
    <PageNav panels={['list']} className="h-dvh overflow-hidden">
      {({ isMobile }) => (
        <>
          {isMobile && (
            <MobileHeader className="mobile-header-bordered">
              <div className="mobile-header-start">
                <button className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current" aria-label={t('common.openMenu', { defaultValue: 'Open menu' })} onClick={() => window.dispatchEvent(new CustomEvent('sidemenu:open'))}>
                  <ArrowRightFromLine size={18} />
                </button>
              </div>
              <div className="mobile-header-title mobile-header-title-truncate">{t('repoYard.title')}</div>
              <div className="mobile-header-end w-nav" />
            </MobileHeader>
          )}
          <div className={isMobile ? 'pagenav-panels' : 'flex flex-1 min-h-0'}>
            <PageNavPanel id="list" className="flex-1 min-w-0 min-h-0 flex flex-col">
              <RepoYardView />
            </PageNavPanel>
          </div>
        </>
      )}
    </PageNav>
  );
}

function RepoYardView() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const sceneRef = useRef<YardSceneHandle>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const stack = useWindowStack();

  const [companyId, setCompanyId] = useState<number | null>(null);
  const [branchId, setBranchId] = useState<number | null>(null);
  const { data, error, isFetching, isLoading, isPlaceholderData, refetch } = useRepoYard(companyId, branchId);
  // What the picture shows: after a filter tap the last answer stays up until the new one is in,
  // and the scene fits itself to the jobs it has, so it hears of the change only then.
  const shownScope = useRef('');
  if (data && !isPlaceholderData) shownScope.current = `${companyId ?? 'all'}|${branchId ?? 'all'}`;

  // The company list comes from the all-companies answer (the filtered one lists only itself);
  // the shop list from the answer before a shop is picked.
  const companiesRef = useRef<YardData['companies']>([]);
  const branchesRef = useRef<{ key: string; list: YardData['branches'] }>({ key: '', list: [] });
  if (data && companyId == null && branchId == null) companiesRef.current = data.companies;
  if (data && branchId == null) branchesRef.current = { key: String(companyId), list: data.branches };
  const companies = companiesRef.current;
  const branches = useMemo(
    () => (branchesRef.current.key === String(companyId) ? branchesRef.current.list : (data?.branches ?? [])),
    [data, companyId],
  );
  // A shop keeps its colour as long as the page is open: counts reorder the list, and picking a
  // company shortens it. Handed out company by company, so one company's shops all differ.
  const shopColors = useRef(new Map<number, string>());
  const colorOf = useMemo(() => {
    const m = shopColors.current;
    [...branches].sort((a, b) => a.company_id - b.company_id || a.branch_id - b.branch_id)
      .forEach(b => { if (!m.has(b.branch_id)) m.set(b.branch_id, SHOP_COLORS[m.size % SHOP_COLORS.length]); });
    return (id: number) => m.get(id) ?? '#52616b';
  }, [branches]);

  const [byShop, setByShop] = useState(readByShop);
  const pickByShop = (on: boolean) => {
    setByShop(on);
    try { localStorage.setItem(BY_SHOP_KEY, on ? '1' : '0'); } catch { /* private mode */ }
  };
  const [picked, setPicked] = useState<number | null>(null);
  const [full, setFull] = useState(false);
  const [wide, setWide] = useState(() => window.matchMedia(WIDE).matches);
  useEffect(() => {
    const mq = window.matchMedia(WIDE);
    const on = () => setWide(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  useEffect(() => {
    if (!full) return;
    // Esc with a popover open closes the popover only. The popover's own listener runs before
    // this one, so what was open is noted on the way down.
    let popover = false;
    const onDown = () => { popover = !!document.querySelector('[data-popover-mount] .popover'); };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || popover || document.body.classList.contains('has-modal-open')) return;
      setFull(false);
    };
    window.addEventListener('keydown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onDown, true); window.removeEventListener('keydown', onKey); };
  }, [full]);

  // The open job — kept after it leaves the yard so the card can say so.
  const lastJob = useRef<YardJob | null>(null);
  const live = picked != null ? data?.jobs.find(j => j.contract_id === picked) ?? null : null;
  if (live) lastJob.current = live;
  const job = live ?? (picked != null && lastJob.current?.contract_id === picked ? lastJob.current : null);
  const pick = (id: number | null) => {
    setPicked(id);
    if (id != null) requestAnimationFrame(() => sceneRef.current?.show(id));
  };
  const blocker = () => {
    const stage = stageRef.current;
    const box = stage?.querySelector<HTMLElement>('.dq-panelbox');
    if (!stage || !box) return null;
    const a = stage.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    return { x: b.left - a.left, y: b.top - a.top, w: b.width, h: b.height };
  };

  const band = (code: string) => data?.bands.find(b => b.code === code)?.count ?? 0;
  const scopeName = branchId != null
    ? branches.find(b => b.branch_id === branchId)?.name ?? ''
    : companyId != null ? companies.find(c => c.company_id === companyId)?.name ?? '' : t('repoYard.allCompanies');
  const sub = data ? t('repoYard.sub', { n: data.job_count, free: data.free_count, fix: data.with_fix_count }) : '';

  const companyChips: YardChip[] = [
    { id: null, name: t('repoYard.allCompanies') },
    ...companies.map(c => ({ id: c.company_id, name: c.name, count: c.count })),
  ];
  const shopChips: YardChip[] = branches.map(b => ({ id: b.branch_id, name: b.name, count: b.count, color: colorOf(b.branch_id) }));

  const card = job && (() => {
    const head = (
      <h3 className="dq-title">
        <EntityCodeLink to={`/admin/contracts/search/${job.contract_id}`} code={job.code_display} icon={null} className="font-mono shrink-0" />
        {/* One unit, so the two touch; gone from the row's gaps when neither is drawn. */}
        <span className="inline-flex items-center shrink-0 empty:hidden">
          <HomePin contractId={job.contract_id} known={job.home_known} canView={job.can_view_location} size={16} />
          <FieldFindMark row={job} />
        </span>
        <span className="truncate">{job.customer_name ?? '—'}</span>
      </h3>
    );
    const body = <YardCard job={job} gone={!live} />;
    return wide ? (
      <SimWindow id="repo-yard-job" openWidth={440} stack={stack} head={head} headClassName="dq-win-head" onClose={() => setPicked(null)} className="dq-win dq-panelbox">{body}</SimWindow>
    ) : (
      <QueueSheet head={head} onClose={() => setPicked(null)} onResized={() => sceneRef.current?.show(job.contract_id)}>{body}</QueueSheet>
    );
  })();

  return (
    <div className={`dq yd${full ? ' dq--full' : ''}`}>
      <div className="dq-bar">
        <h1 className="heading-3 max-md:hidden shrink-0">{t('repoYard.title')}</h1>
        {/* All companies together, or one company (owner 11-15). */}
        {companies.length > 1 && (
          <YardChips chips={companyChips} value={companyId} label={t('repoYard.companyPick')} moreLabel={n => t('repoYard.moreCompanies', { n })} storeKey="repoYard.companiesOpen"
            onPick={id => { setCompanyId(id); setBranchId(null); setPicked(null); }} />
        )}
        <div className="yd-tools">
          <YardInfo data={data} failed={!!error} byShop={byShop} shopColor={branches[0] ? colorOf(branches[0].branch_id) : SHOP_COLORS[0]} />
          <Tooltip content={t('silentWatch.reload')}>
            <Button size="sm" variant="ghost" aria-label={t('silentWatch.reload')} startIcon={<RefreshCw className={isFetching ? 'animate-spin' : ''} />}
              onClick={() => { void refetch(); void qc.invalidateQueries({ queryKey: ['repo', 'actions'] }); }} />
          </Tooltip>
          <Tooltip content={full ? t('dunningQueue.exitFullHint') : t('dunningQueue.fullHint')}>
            <Button size="sm" variant={full ? 'solid' : 'ghost'} color={full ? 'primary' : 'default'} aria-pressed={full} aria-label={t('dunningQueue.full')}
              startIcon={full ? <Minimize2 /> : <Maximize2 />} onClick={() => setFull(v => !v)} />
          </Tooltip>
        </div>
      </div>

      {/* Counts of what is on screen — the RPC's numbers — and the shops the jobs came from (tap = only that shop). */}
      {data && (
        <div className="dq-chips">
          {error && <IconText startIcon={<AlertTriangle />} className="yd-count text-warning-fg">{t('dunningQueue.refreshFailed')}</IconText>}
          <span className="yd-count">{t('repoYard.jobs')} <b>{data.job_count}</b></span>
          <span className="yd-count">{t('repoYard.band.NEW', { d: data.rules.new_days })} <b>{band('NEW')}</b></span>
          <span className="yd-count">{t('repoYard.nobodyPicked')} <b className={data.free_count ? 'text-danger-fg' : undefined}>{data.free_count}</b></span>
          <span className="yd-count">{t('repoYard.pickedN')} <b>{data.picked_count}</b></span>
          <span className="yd-count">{t('repoYard.band.WORKED')} <b>{band('WORKED')}</b></span>
          <span className="yd-count">{t('repoYard.withFix')} <b>{data.with_fix_count}</b></span>
          <span className="yd-count">{t('repoYard.bySystem')} <b>{data.sent_by_system_count}</b></span>
        </div>
      )}
      {branches.length > 0 && (
        <div className="dq-chips">
          <YardChips chips={shopChips} value={branchId} label={t('repoYard.shops')} lead={t('repoYard.shops')} moreLabel={n => t('repoYard.moreShops', { n })} storeKey="repoYard.shopsOpen"
            onPick={id => { setBranchId(cur => (cur === id ? null : id)); setPicked(null); }} />
        </div>
      )}

      <div className="dq-stage" ref={stageRef}>
        {data && (
          <YardScene
            ref={sceneRef}
            sceneKey={shownScope.current}
            data={data}
            title={`${t('repoYard.title')} · ${scopeName}`}
            sub={sub}
            branchColor={colorOf}
            byShop={byShop}
            onByShop={pickByShop}
            picked={picked}
            onPick={pick}
            blocker={blocker}
          />
        )}
        {isLoading && <div className="dq-empty">{t('common.loading')}</div>}
        {data && data.job_count === 0 && <div className="dq-empty dq-empty--yay yd-empty">{t('repoYard.empty')}</div>}
        {!data && error && <div className="dq-empty"><div className="alert alert-danger"><AlertTriangle size={16} /><span>{t('repoYard.loadFailed')}</span></div></div>}
        {card}
      </div>
    </div>
  );
}
