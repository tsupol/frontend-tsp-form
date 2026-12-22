// Open find jobs (UI_SUMMARY 186 · work order 2026-12-17 · nnf 2046 · nnf-mdm 579).
// The owner's question: "which contracts, which devices have we told the system to
// chase, and for how long?" A find job never ends by itself, so this list is where
// staff see every job still running and decide whether to keep it or stop it.
//
// The backend picks the rows (same gate as the find buttons), orders them (oldest
// press first) and counts the days (`running_days`). The screen filters, sorts and
// counts none of it. No stop button here: a row opens the device's MDM tab, whose
// find box has stop behind its own confirm (186 §5).

import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, DataTable, MobileHeader, PageNav, PageNavPanel, Tooltip, IconText } from 'tsp-form';
import { AlertTriangle, ArrowRightFromLine, CheckCircle2, CircleHelp, Info, Lock, LockOpen, MapPin, Radar, RefreshCw, Smartphone, Store, UserRound, Volume2, VolumeX, XCircle } from 'lucide-react';
import { EntityCodeLink } from '../../components/EntityCodeLink';
import { HomePin } from '../../components/homePin/HomePin';
import { DunningZoneMark } from '../../components/dunningZone/DunningZoneMark';
import { isDunningZone } from '../../components/dunningZone/DunningZoneIcon';
import { DateTime } from '../../components/DateTime';
import { formatRelativeAgo } from '../../lib/format';
import { ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { useAuth } from '../../contexts/AuthContext';
import { defaultScopeFor, scopeKey, type Scope } from '../../lib/scope';
import { fetchFieldFindList, type FieldFindListRow } from '../../components/fieldFind/fieldFindApi';

/** The list takes company / branch only; a holding-wide or unscoped caller sends `{}`. */
function listParams(scope: Scope) {
  if (scope.kind === 'branch') return { p_branch_id: scope.branchId };
  if (scope.kind === 'company') return { p_company_id: scope.companyId };
  return {};
}

export function useFieldFindList() {
  const { user, isDealPartner } = useAuth();
  const scope = defaultScopeFor(user);
  return useQuery({
    queryKey: ['field-find-list', scopeKey(scope)],
    queryFn: () => fetchFieldFindList(listParams(scope)),
    // A shop session gets 403 (186 §2).
    enabled: !!user && !isDealPartner,
    // Coming back after pressing stop on a device must show the row gone (186 §4.4).
    refetchOnMount: 'always',
    retry: false,
  });
}

/** "เริ่มวันนี้" · "ตามมาแล้ว 12 วัน" · "ตามมาแล้ว 1 เดือน 23 วัน" from `running_days` (186 §3.3). */
function useRunningFor() {
  const { t } = useTranslation();
  return (days: number) => {
    if (days <= 0) return t('fieldFind.list.startedToday');
    if (days < 30) return t('fieldFind.list.runningDays', { d: days });
    const m = Math.floor(days / 30);
    const d = days % 30;
    return d === 0 ? t('fieldFind.list.runningMonths', { m }) : t('fieldFind.list.runningMonthsDays', { m, d });
  };
}

const assetMdmPath = (r: FieldFindListRow) => `/admin/inventory/assets/${r.asset_id}?tab=mdm`;

export function FieldFindListPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { data, error, isLoading, isFetching, refetch } = useFieldFindList();
  const rows = data?.rows ?? [];

  // The backend sends every open job in one answer (no page params; ~24 on production).
  // Paging is the screen's, and only once the list is longer than one page.
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const paged = rows.length > PAGE_SIZE;
  const lastPage = Math.max(0, Math.ceil(rows.length / pageSize) - 1);
  // Coming back after a stop can leave the page past the end.
  useEffect(() => { if (pageIndex > lastPage) setPageIndex(lastPage); }, [pageIndex, lastPage]);

  const refresh = () => {
    void refetch();
    void qc.invalidateQueries({ queryKey: ['nav', 'counters'] });
  };
  const reloadButton = (
    <Button variant="ghost" size="sm" aria-label={t('fieldFind.list.reload')} startIcon={<RefreshCw className={isFetching ? 'animate-spin' : ''} />} disabled={isFetching} onClick={refresh} />
  );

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
              <div className="mobile-header-title mobile-header-title-truncate">{t('fieldFind.list.title')}</div>
              <div className="mobile-header-end w-nav">{reloadButton}</div>
            </MobileHeader>
          )}
          {!isMobile && (
            <div className="flex-none px-4 py-2.5 border-b border-line flex items-center gap-3">
              <h1 className="heading-2 shrink-0">{t('fieldFind.list.title')}</h1>
              <div className="ml-auto">
                <Tooltip content={t('fieldFind.list.reload')} placement="bottom">{reloadButton}</Tooltip>
              </div>
            </div>
          )}
          <div className={isMobile ? 'pagenav-panels' : 'flex flex-1 min-h-0'}>
            {/* Desktop: the rows scroll inside the table and the summary and paging stay put.
                Phone: the whole panel scrolls, so the summary leaves the rows the screen. */}
            <PageNavPanel id="list" className={`flex-1 min-w-0 min-h-0 ${isMobile ? 'overflow-auto better-scroll' : 'flex flex-col'}`}>
              <div className={`max-w-5xl w-full mx-auto p-4 flex flex-col gap-3 ${isMobile ? '' : 'flex-1 min-h-0'}`}>
                <div className="alert alert-info">
                  <Info size={16} />
                  <div className="alert-description flex flex-col gap-0.5">
                    <span>{t('fieldFind.list.intro')}</span>
                    <span className="text-xs">{t('fieldFind.list.introStop')}</span>
                  </div>
                </div>
                {data && (
                  <div className="grid grid-cols-3 gap-2" data-testid="field-find-counts">
                    {/* BE's own counts (186 §4), shown as they come: no colour, since a waiting
                        job is fine on its first day and the rows carry the health. */}
                    <CountTile label={t('fieldFind.list.countOpen')} n={data.counts.open} />
                    <CountTile label={t('fieldFind.list.countWaiting')} n={data.counts.waiting} />
                    <CountTile label={t('fieldFind.list.countTracking')} n={data.counts.tracking} />
                  </div>
                )}
                {error ? (
                  <div className="alert alert-danger"><XCircle size={16} /><span className="alert-description">{error instanceof ApiError ? translateApiError(error, t) : t('common.error')}</span></div>
                ) : (
                  <DataTable<FieldFindListRow>
                    data={rows}
                    outlined
                    // The row itself goes nowhere (Ton 2026-12-22): its codes are the links (CT → the
                    // contract, AT → the device and its find box), so a tap lands where it says.
                    renderRow={(row) => <FindRow r={row.original} />}
                    enablePagination={paged}
                    pageIndex={pageIndex}
                    pageSize={pageSize}
                    pageSizeOptions={[PAGE_SIZE, 50, 100]}
                    onPageChange={({ pageIndex: pi, pageSize: ps }) => { setPageIndex(pi); setPageSize(ps); }}
                    className={`${isMobile ? 'h-auto! [&_.data-table-content]:overflow-visible!' : 'flex-1 min-h-0'} ${isFetching ? 'opacity-60' : ''} transition-opacity`}
                    noResults={
                      <div className="p-8 text-center text-subtle flex flex-col items-center gap-2">
                        <Radar size={28} />
                        {isLoading ? t('common.loading') : t('fieldFind.list.empty')}
                      </div>
                    }
                  />
                )}
              </div>
            </PageNavPanel>
          </div>
        </>
      )}
    </PageNav>
  );
}

const PAGE_SIZE = 20;

// ── How good each sign of life is ────────────────────────────────────────
// The reader is deciding whether a job is still worth running, so every line of a
// row says how alive the phone is: good (it answers), watch (it has gone quiet),
// bad (nothing from it). Sound / no sound and who pressed it are facts, not health,
// so they stay grey and never compete with the colours that matter.
//
// The screen's own thresholds, anchored on the job's rhythm: after the first 30 fast
// minutes the system asks for a location every 2 hours (nnf-mdm 477/522).
//   fresh ≤ 6 h  (3 rounds)  → good
//   ≤ 7 days                 → watch   (7 days = the MDM "device unreachable" line)
//   older                    → bad
// Nothing at all is only "watch" on the day of the press (the phone may simply be
// off for now); from the next day on it is the worst case.
type Tone = 'good' | 'watch' | 'bad' | 'neutral';

const FRESH_MS = 6 * 3_600_000;
const STALE_MS = 7 * 86_400_000;

const TONE_TEXT: Record<Tone, string> = {
  good: 'text-success-fg',
  watch: 'text-warning-fg',
  bad: 'text-danger-fg',
  neutral: 'text-subtle',
};
const TONE_BADGE: Record<Tone, 'success' | 'warning' | 'danger' | 'default'> = {
  good: 'success',
  watch: 'warning',
  bad: 'danger',
  neutral: 'default',
};
const RANK: Record<Tone, number> = { neutral: 0, good: 1, watch: 2, bad: 3 };
const worst = (...ts: Tone[]) => ts.reduce((a, b) => (RANK[b] > RANK[a] ? b : a), 'neutral' as Tone);

function ageTone(iso: string | null, missing: Tone): Tone {
  if (!iso) return missing;
  const age = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(age)) return missing;
  return age <= FRESH_MS ? 'good' : age <= STALE_MS ? 'watch' : 'bad';
}

function rowSigns(r: FieldFindListRow) {
  const missing: Tone = r.running_days <= 0 ? 'watch' : 'bad';
  // confirmed_at null = the phone has never taken the command since the press (186 §3.2).
  const answered = r.confirmed_at != null;
  const answer: Tone = answered ? 'good' : missing;
  // lost_mode_on: "the device confirmed Lost Mode is on" (DELIVERY 2026-10-01 §mdm_lost_mode_on);
  // 186 does not define it for this list, so it colours its own line but never the verdict.
  const lock: Tone = r.lost_mode_on == null ? 'neutral' : r.lost_mode_on ? 'good' : 'watch';
  const seen = ageTone(r.phone_last_seen_at, missing);
  const fix = ageTone(r.last_fix_at, missing);
  const verdict = worst(answer, seen, fix);
  // The word says why: never answered the press, or answered and how it is doing now.
  const word = !answered ? (verdict === 'bad' ? 'neverAnswered' : 'waiting')
    : verdict === 'good' ? 'good' : verdict === 'watch' ? 'watch' : 'bad';
  return { answer, lock, seen, fix, verdict, word };
}

const VERDICT_ICON: Record<Tone, ReactNode> = {
  good: <CheckCircle2 />,
  watch: <AlertTriangle />,
  bad: <XCircle />,
  neutral: <CircleHelp />,
};

function CountTile({ label, n }: { label: string; n: number }) {
  return (
    <div className="rounded-md border border-line px-3 py-1.5 flex flex-col min-w-0">
      <span className="text-xs text-subtle truncate">{label}</span>
      <b className="text-base tabular-nums leading-tight text-fg">{n}</b>
    </div>
  );
}

/** "label · 17 ธ.ค. 69 16:20 · 3 ชม.ที่แล้ว" in the line's own colour, or the missing text. */
function SignLine({ tone, icon, label, iso, missingText, testId }: {
  tone: Tone; icon: ReactNode; label: string; iso: string | null; missingText: string; testId: string;
}) {
  const { i18n } = useTranslation();
  return (
    <IconText className={`text-xs ${TONE_TEXT[tone]}`} startIcon={icon} data-testid={testId} data-tone={tone}>
      {iso
        ? <>{label} <b className="font-semibold">{formatRelativeAgo(iso, i18n.language).rel}</b> <span className="text-subtle">· <DateTime value={iso} showTime /></span></>
        : missingText}
    </IconText>
  );
}

/** One open job. Line 1 answers "is it working, and for how long"; then whose device;
 *  then each sign of life on its own line in its own colour. */
function FindRow({ r }: { r: FieldFindListRow }) {
  const { t } = useTranslation();
  const runningFor = useRunningFor();
  const s = rowSigns(r);
  return (
    <div className="@container w-full px-4 py-2.5 flex flex-col gap-1.5" data-session={r.session_id} data-state={r.state} data-verdict={s.verdict}>
      <div className="flex items-center gap-x-2 gap-y-1 flex-wrap min-w-0">
        <IconText className={`text-base ${TONE_TEXT[s.verdict]}`} startIcon={VERDICT_ICON[s.verdict]}>
          <span className="font-semibold text-fg" data-testid="field-find-running">{runningFor(r.running_days)}</span>
        </IconText>
        <Badge size="xs" color={TONE_BADGE[s.verdict]} data-testid="field-find-verdict">{t(`fieldFind.list.verdict.${s.word}`)}</Badge>
        <span className="text-xs text-subtle ml-auto flex items-baseline gap-x-3">
          <span>{t(`fieldFind.list.state.${r.state}`, { defaultValue: r.state })}</span>
          <IconText startIcon={r.mode === 'FIND_SOUND' ? <Volume2 /> : <VolumeX />} data-testid="field-find-mode">
            {t(`fieldFind.list.mode.${r.mode}`, { defaultValue: r.mode })}
          </IconText>
        </span>
      </div>

      <div className="grid gap-x-6 gap-y-1.5 @lg:grid-cols-[minmax(0,1fr)_17.5rem]">
        {/* One line each: the code keeps its width, the name after it is cut with … */}
        <div className="flex flex-col gap-0.5 min-w-0">
          <div className="flex items-baseline gap-x-2 text-xs min-w-0">
            {r.contract_code
              // The pin centres on the code; the pair sits on the line by the code's baseline.
              ? <span className="inline-flex items-center shrink-0">
                  <EntityCodeLink to={r.contract_id != null ? `/admin/contracts/search/${r.contract_id}` : null} code={r.contract_code} className="text-small shrink-0" stopPropagation />
                  <HomePin contractId={r.contract_id} known={r.home_known} canView={r.can_view_location} size={16} />
                  {/* Already with the repo / legal team (WO 598): after the code and its home pin, at every
                      width, so the contract and asset codes start on one edge (Ton 2026-12-22).
                      Tooltip only, as on contract-search: a tap card on top of it was one thing too many.
                      [&>.tooltip-trigger]:flex: as a block on a text line it put the icon 2.2px above the code.
                      Ink to ink as ↗ → pin (6.4px): the pin's button already leaves that much; after the ↗
                      alone the mark takes it as a margin (all measured). */}
                  {isDunningZone(r.dunning_status) && (
                    <span className={`flex [&>.tooltip-trigger]:flex ${r.home_known ? '' : 'ml-[4px]'}`}><DunningZoneMark row={r} size={16} /></span>
                  )}
                </span>
              : <span className="text-subtle truncate">{t('fieldFind.list.noContract')}</span>}
            {r.customer_name && <span className="truncate min-w-0">{r.customer_name}</span>}
          </div>
          <div className="flex items-baseline gap-x-2 text-xs min-w-0">
            <EntityCodeLink to={assetMdmPath(r)} code={r.asset_code} className="text-small shrink-0" stopPropagation />
            <span className="truncate min-w-0">{r.product_name ?? '—'}</span>
          </div>
          <div className="flex items-baseline gap-x-3 text-xs text-subtle min-w-0">
            <IconText className="shrink-0" startIcon={<Store />}>{r.branch_name ?? '—'}</IconText>
            <IconText className="truncate min-w-0" startIcon={<UserRound />}>
              {r.started_by === 0 ? t('fieldFind.list.startedBySystem') : t('fieldFind.list.startedBy', { user: r.started_by_name ?? '—' })} <DateTime value={r.started_at} showTime />
            </IconText>
          </div>
        </div>

        <div className="flex flex-col gap-0.5 min-w-0" data-testid="field-find-signs">
          <IconText className={`text-xs ${TONE_TEXT[s.lock]}`} startIcon={r.lost_mode_on ? <Lock /> : r.lost_mode_on === false ? <LockOpen /> : <CircleHelp />} data-testid="field-find-lock" data-tone={s.lock}>
            {r.lost_mode_on == null ? t('fieldFind.list.lockUnknown') : r.lost_mode_on ? t('fieldFind.list.lockOn') : t('fieldFind.list.lockOff')}
          </IconText>
          <SignLine tone={s.seen} icon={<Smartphone />} label={t('fieldFind.list.lastSeen')} iso={r.phone_last_seen_at} missingText={t('fieldFind.list.neverSeen')} testId="field-find-seen" />
          <SignLine tone={s.fix} icon={<MapPin />} label={t('fieldFind.list.lastFix')} iso={r.last_fix_at} missingText={t('fieldFind.list.noFix')} testId="field-find-fix" />
        </div>
      </div>
    </div>
  );
}
