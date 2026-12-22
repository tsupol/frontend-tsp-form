import { useState } from 'react';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  PageNav, PageNavPanel, MobileHeader, DataTable, Select, Badge, Tooltip,
  Button, Checkbox, IconText, useSnackbarContext,
} from 'tsp-form';
import {
  ArrowRightFromLine, ArrowLeft, Search, X, MapPin, Star, AlertTriangle, Clock,
  ExternalLink, CheckCircle, Loader2, StarOff, Store, Footprints, History, Map as MapIcon,
} from 'lucide-react';
import { DateTime } from '../../components/DateTime';
import { SearchInput } from '../../components/SearchInput';
import { HomePin } from '../../components/homePin/HomePin';
import { FieldFindMark } from '../../components/fieldFind/FieldFindMark';
import { fmtCurrency } from '../../lib/format';
import { ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import {
  fetchRepoPool, repoFocusAdd, repoFocusRemove, repoFocusAddMany, repoFocusRemoveMany,
  invalidateRepoQueries,
  type RepoPoolRow, type DunningStatus,
} from './repoApi';
import { RepoDetailPanel } from './RepoDetailPanel';

const STATUS_TABS: Array<{ value: DunningStatus; labelKey: string }> = [
  { value: 'WAIT_FOR_REPO', labelKey: 'repo.pool.tabRepo' },
  { value: 'WAIT_FOR_LEGAL', labelKey: 'repo.pool.tabLegal' },
];

// "Jobs I picked up" is a lens on the same view, not a third status — a picked-up
// job is still waiting for repo or for legal.
const MINE_LENS = 'mine';

// "Movement" lenses — how the repo team actually triages (not by debt size).
const LENS_OPTIONS = [
  { value: '', labelKey: 'repo.pool.lensAll' },
  { value: MINE_LENS, labelKey: 'repo.pool.lensMine' },     // on_focus=is.true
  { value: 'never', labelKey: 'repo.pool.lensNever' },      // never_actioned=is.true
  { value: 'unclaimed', labelKey: 'repo.pool.lensUnclaimed' }, // is_unclaimed=is.true
  { value: 'stale', labelKey: 'repo.pool.lensStale' },      // order last_action_at.asc.nullsfirst
  { value: 'nogeo', labelKey: 'repo.pool.lensNoGeo' },      // province_code=is.null
];

export function RepoPoolPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { contractId: contractIdParam } = useParams();
  const selectedId = contractIdParam ? Number(contractIdParam) : null;

  const queryClient = useQueryClient();
  const { addSnackbar } = useSnackbarContext();

  const [status, setStatus] = useState<DunningStatus>('WAIT_FOR_REPO');
  const [lens, setLens] = useState<string>('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  // Contracts ticked for a bulk pick-up. These SURVIVE paging and filtering —
  // losing a tick because you looked at page two is the one behaviour nobody
  // expects. The cost is that some ticks may be off-screen, so the bulk bar
  // always states the total and says when part of it is elsewhere.
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [focusBusy, setFocusBusy] = useState(false);
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState(25);

  // Build the PostgREST query from status + lens + search. Area filtering by
  // *_code (typeahead) is deferred to the map screen; here we keep the movement
  // lenses + a free-text customer/code search.
  const params = (() => {
    // No limit here — the row range comes from the pager.
    const p: string[] = [`dunning_status=eq.${status}`];
    let order = 'days_waiting.desc';
    if (lens === MINE_LENS) p.push('on_focus=is.true');
    else if (lens === 'never') p.push('never_actioned=is.true');
    else if (lens === 'unclaimed') p.push('is_unclaimed=is.true');
    else if (lens === 'stale') order = 'last_action_at.asc.nullsfirst';
    else if (lens === 'nogeo') p.push('province_code=is.null');
    if (search.trim()) {
      const term = search.trim();
      // customer name OR contract code — PostgREST or=()
      p.push(`or=(customer_name.ilike.*${term}*,contract_code_display.ilike.*${term}*)`);
    }
    p.push(`order=${order}`);
    return p.join('&');
  })();

  const { data: poolPage, isFetching } = useQuery({
    queryKey: ['repo', 'pool', status, lens, search, pageIndex, pageSize],
    queryFn: () => fetchRepoPool(params, pageIndex + 1, pageSize),
    staleTime: 15_000,
    placeholderData: keepPreviousData,
  });
  const rows = poolPage?.data ?? [];
  const totalCount = poolPage?.totalCount ?? 0;

  // How many ticks are on this page, and how many are elsewhere. The second
  // number is what makes an off-screen selection honest instead of a surprise.
  const visibleIds = new Set(rows.map((r) => r.contract_id));
  const pickedHere = [...picked].filter((id) => visibleIds.has(id)).length;
  const pickedElsewhere = picked.size - pickedHere;

  // A tick says "I marked this row"; the star says "this job is mine today".
  // They are different things, so a mixed selection has no single action — some
  // ticked rows may already be mine and some not. Each button therefore acts
  // ONLY on the rows it applies to and says how many that is, so nothing is a
  // surprise. Rows ticked on another page can't be classified from here, so
  // they are counted as addable: adding one already picked up is harmless (the
  // backend reports it as already-on-focus), whereas removing one silently
  // would not be.
  const onFocusIds = new Set(rows.filter((r) => r.on_focus).map((r) => r.contract_id));
  const toRemoveIds = [...picked].filter((id) => onFocusIds.has(id));
  const toAddIds = [...picked].filter((id) => !onFocusIds.has(id));


  const selectRow = (id: number, goTo?: (p: string) => void) => {
    navigate(`/admin/repo/pool/${id}`);
    goTo?.('detail');
  };

  // Both panels read overlapping data, so every change refreshes the whole
  // section through the one shared helper — see the note on it in repoApi.
  const invalidateRepo = () => invalidateRepoQueries(queryClient);

  const ok = (message: string) => addSnackbar({
    message: <div className="alert alert-success"><CheckCircle size={16} /><span className="alert-description">{message}</span></div>,
    type: 'success',
  });
  const fail = (message: string) => addSnackbar({
    message: <div className="alert alert-danger"><AlertTriangle size={16} /><span className="alert-description">{message}</span></div>,
    type: 'error',
  });
  const failFrom = (err: unknown) => fail(err instanceof ApiError ? translateApiError(err, t) : t('common.error'));

  // One row's star. Picking a job up is not a lock — several agents may hold the
  // same one — so this never checks who else has it.
  const toggleOne = async (contractId: number, add: boolean) => {
    setFocusBusy(true);
    try {
      if (add) await repoFocusAdd(contractId);
      else await repoFocusRemove(contractId);
      invalidateRepo();
      ok(add ? t('repo.focus.added') : t('repo.focus.removed'));
    } catch (err) {
      failFrom(err);
    } finally {
      setFocusBusy(false);
    }
  };

  // Many rows in ONE call — never a loop. It doesn't reject when some contracts
  // aren't the caller's, so the result has to be read and reported.
  //
  // This is the SAME action as the star on a row, so it must settle the same
  // way: the rows update in place and nothing else moves. Clearing the ticks
  // before the refresh made the bar collapse and the list jump underneath,
  // which read as a different, heavier thing happening — so the ticks are
  // cleared only after the refreshed rows are in.
  // An action consumes ONLY the rows it applied to. Tick four, press remove on
  // the one that was yours, and the other three stay ticked with "Add 3 to
  // today" ready — clearing the lot would silently throw away a selection the
  // user was still working with. When the action covered everything ticked,
  // nothing is left and the bar hides on its own.
  const unpick = (ids: number[]) => setPicked((prev) => {
    const next = new Set(prev);
    ids.forEach((id) => next.delete(id));
    return next;
  });

  const pickUpSelected = async () => {
    if (toAddIds.length === 0) return;
    setFocusBusy(true);
    try {
      const res = await repoFocusAddMany(toAddIds);
      invalidateRepo();
      if (res.skipped_no_access > 0) {
        fail(t('repo.focus.addManyPartial', { added: res.added, requested: res.requested }));
      } else {
        ok(t('repo.focus.addManyDone', { added: res.added }));
      }
      unpick(toAddIds);
    } catch (err) {
      failFrom(err);
    } finally {
      setFocusBusy(false);
    }
  };

  const dropSelected = async () => {
    if (toRemoveIds.length === 0) return;
    setFocusBusy(true);
    try {
      const res = await repoFocusRemoveMany(toRemoveIds);
      invalidateRepo();
      ok(t('repo.focus.removeManyDone', { removed: res.removed }));
      unpick(toRemoveIds);
    } catch (err) {
      failFrom(err);
    } finally {
      setFocusBusy(false);
    }
  };

  const togglePick = (contractId: number) => {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(contractId)) next.delete(contractId);
      else next.add(contractId);
      return next;
    });
  };

  const selectedRow = rows.find((r) => r.contract_id === selectedId) ?? null;
  const detailTitle = selectedRow?.contract_code_display ?? t('repo.pool.title');

  return (
    <PageNav panels={['list', 'detail']} defaultPanel={selectedId ? 'detail' : undefined} className="h-dvh overflow-hidden">
      {({ isMobile, isRoot, goTo, goBack }) => (
        <>
          {isMobile && (
            <MobileHeader className="mobile-header-bordered">
              <div className="mobile-header-start">
                {isRoot ? (
                  <button className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current" aria-label="Open menu" onClick={() => window.dispatchEvent(new CustomEvent('sidemenu:open'))}>
                    <ArrowRightFromLine size={18} />
                  </button>
                ) : (
                  <button className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current" onClick={goBack}>
                    <ArrowLeft size={20} />
                  </button>
                )}
              </div>
              <div className="mobile-header-title mobile-header-title-truncate">
                {isRoot ? t('repo.pool.title') : detailTitle}
              </div>
              <div className="mobile-header-end w-12" />
            </MobileHeader>
          )}

          {!isMobile && (
            <div className="flex-none px-4 py-2.5 border-b border-line flex items-center gap-4">
              <h1 className="heading-2 shrink-0">{t('repo.pool.title')}</h1>
              <span className="text-sm text-subtle">{t('repo.pool.count', { count: totalCount })}</span>
            </div>
          )}

          <div className={isMobile ? 'pagenav-panels' : 'flex flex-1 min-h-0'}>
            <PageNavPanel id="list" className={isMobile ? '' : 'w-1/2 xl:w-5/12 border-r border-line flex flex-col'}>
              {/* Filters */}
              <div className="flex-none p-2 border-b border-line flex items-center gap-2">
                <SearchInput
                  value={searchInput}
                  onChange={setSearchInput}
                  onDebouncedChange={(v) => { setSearch(v); setPageIndex(0); }}
                  placeholder={t('repo.pool.searchPlaceholder')}
                  size="sm"
                  className="w-full flex-1 min-w-0"
                  startIcon={<Search size={14} />}
                  endIcon={searchInput ? <X size={14} /> : undefined}
                  onEndIconClick={searchInput ? () => { setSearchInput(''); setSearch(''); setPageIndex(0); } : undefined}
                />
                <div style={{ width: '11rem' }} className="shrink-0">
                  <Select
                    value={lens || null}
                    onChange={(v) => { setLens((v as string) ?? ''); setPageIndex(0); }}
                    options={LENS_OPTIONS.map((o) => ({ value: o.value, label: t(o.labelKey) }))}
                    size="sm"
                    showChevron
                    clearable
                    placeholder={t('repo.pool.lensAll')}
                  />
                </div>
              </div>

              {/* Status tabs */}
              <div className="flex-none flex items-center border-b border-line">
                {STATUS_TABS.map((s) => (
                  <button
                    key={s.value}
                    className={`flex-1 py-2 text-sm font-medium transition-colors cursor-pointer border-b-2 ${
                      status === s.value ? 'border-primary-fg text-primary-fg' : 'border-transparent text-fg'
                    }`}
                    onClick={() => { setStatus(s.value); setPageIndex(0); }}
                  >
                    {t(s.labelKey)}
                  </button>
                ))}
              </div>

              {/* Bulk pick-up — hidden until something is ticked, so the rail
                  stays quiet in normal use.

                  Kept MOUNTED and toggled with `hidden`, not mounted on the
                  first tick. Mounting it made the first tick build the bar and
                  lay the rail out again, on top of the table's own re-render of
                  every row, so the bar arrived visibly later the first time than
                  on every tick after. */}
              <div
                hidden={picked.size === 0}
                className="flex-none px-2 py-1.5 border-b border-line flex items-center gap-2 bg-surface"
              >
                  <span className="text-xs text-subtle">
                    {t('repo.focus.selectedCount', { count: picked.size })}
                    {pickedElsewhere > 0 && (
                      <span className="text-warning-fg">
                        {' · '}{t('repo.focus.selectedOffPage', { count: pickedElsewhere })}
                      </span>
                    )}
                  </span>
                  <div className="ml-auto flex items-center gap-2">
                    {/* "Deselect all", not "Clear" — it unticks, it does not
                        undo the action. Naming it Clear invited the reading
                        "clear these from my day", which is the button beside
                        it. */}
                    <Button variant="ghost" size="sm" onClick={() => setPicked(new Set())} disabled={focusBusy}>
                      {t('repo.focus.deselectAll')}
                    </Button>
                    {toRemoveIds.length > 0 && (
                      <Button
                        variant="outline"
                        size="sm"
                        startIcon={focusBusy ? <Loader2 size={14} className="animate-spin" /> : <StarOff size={14} />}
                        disabled={focusBusy}
                        onClick={dropSelected}
                      >
                        {t('repo.focus.removeSelected', { count: toRemoveIds.length })}
                      </Button>
                    )}
                    {toAddIds.length > 0 && (
                      <Button
                        variant="primary"
                        size="sm"
                        startIcon={focusBusy ? <Loader2 size={14} className="animate-spin" /> : <Star size={14} />}
                        disabled={focusBusy}
                        onClick={pickUpSelected}
                      >
                        {t('repo.focus.addSelected', { count: toAddIds.length })}
                      </Button>
                    )}
                  </div>
              </div>

              {/* Worklist */}
              <DataTable<RepoPoolRow>
                data={rows}
                // Two different things can be true of a row, so they get two
                // different marks: the one whose detail is open on the right
                // (data-state, the table's own highlight), and the ones ticked
                // for a bulk pick-up (data-picked, the accent bar + tint). A row
                // can be both.
                getRowProps={(row) => ({
                  'data-state': selectedId === row.original.contract_id ? 'selected' : undefined,
                  'data-picked': picked.has(row.original.contract_id) ? 'true' : undefined,
                })}
                enableKeyboardNav={!isMobile}
                onRowActivate={(row) => selectRow(row.original.contract_id)}
                renderRow={(row) => {
                  const r = row.original;
                  // District and province are what the repo team chooses a trip
                  // by; the full address was cut off before it reached them. The
                  // full address stays in the detail panel. Free-text-only
                  // addresses (no district/province) fall back to that text.
                  const area = [r.district, r.province].filter(Boolean).join(', ') || r.address_display;
                  return (
                    <div
                      key={r.contract_id}
                      className="w-full text-left px-4 py-3 flex items-start gap-3 transition-colors cursor-pointer"
                      onClick={() => selectRow(r.contract_id, isMobile ? goTo : undefined)}
                    >
                      {/* The checkbox is a column of its own, centred on the first
                          line, so every line of the row starts where the code does.
                          It used to sit inside line 1 while lines 2-3 started under
                          it, so the row had two left edges (Ton 2026-12-14, iPad). */}
                      {/* Ticking a row must not also open it. */}
                      <span onClick={(e) => e.stopPropagation()} className="shrink-0 flex items-center h-5">
                        <Checkbox
                          checked={picked.has(r.contract_id)}
                          onChange={() => togglePick(r.contract_id)}
                          aria-label={t('repo.focus.select')}
                        />
                      </span>
                      <div className="flex-1 min-w-0 flex flex-col gap-1">
                        {/* Code, star (both inside Tooltip wrappers) and amount share one
                            baseline, so the star sits level with the code's icon. */}
                        <div className="flex items-center gap-2 min-w-0 [&>.tooltip-trigger]:self-baseline">
                          {/* A real link, not a button: ctrl/cmd-click and
                              middle-click then open the contract in a new tab, and
                              the address is visible on hover. stopPropagation keeps
                              a plain click from also opening the row here. */}
                          <Tooltip content={t('repo.pool.openContract')} placement="top">
                            <Link
                              to={`/admin/contracts/search/${r.contract_id}`}
                              onClick={(e) => e.stopPropagation()}
                              className="font-mono text-sm font-medium text-primary-fg no-underline hover:underline"
                            >
                              {/* align-baseline: IconText is vertical-align: middle, which inside
                                  the Link left its words 1.4px under the amount. */}
                              <IconText endIcon={<ExternalLink />} className="align-baseline">{r.contract_code_display}</IconText>
                            </Link>
                          </Tooltip>
                          {/* One unit, so the two touch; gone from the row's gaps when neither is drawn. */}
                          <span className="inline-flex items-center shrink-0 empty:hidden">
                            <HomePin contractId={r.contract_id} known={r.home_known} canView={r.can_view_location} size={16} />
                            <FieldFindMark row={r} />
                          </span>
                          <Tooltip content={r.on_focus ? t('repo.focus.remove') : t('repo.focus.add')} placement="top">
                            <button
                              type="button"
                              // The star is placed like the code's own icon: an IconText in the
                              // code's font, on the code's baseline (the Tooltip wrapper is
                              // self-baseline above). Centred on the row it sat 2.2px high.
                              className="shrink-0 bg-transparent border-none p-0 cursor-pointer font-mono text-sm text-current disabled:cursor-not-allowed"
                              disabled={focusBusy}
                              aria-label={r.on_focus ? t('repo.focus.remove') : t('repo.focus.add')}
                              onClick={(e) => { e.stopPropagation(); toggleOne(r.contract_id, !r.on_focus); }}
                            >
                              {/* Filled = picked up, plain outline = not yet. A crossed-out
                                  star here read as "you may not pick this up", which is wrong —
                                  anyone may, and several people can hold the same job. */}
                              <IconText startIcon={<Star
                                className={r.on_focus ? 'text-primary-fg' : 'text-subtler'}
                                fill={r.on_focus ? 'currentColor' : 'none'}
                              />} className="align-baseline">{'\u200B'}</IconText>
                            </button>
                          </Tooltip>
                          {/* The loss on this contract (capital not yet recovered), straight from
                              the view (IMPLEMENT 2026-12-16 mig 2040). null = this user can't see
                              the capital → no figure at all, never outstanding in its place. */}
                          {r.damage_amount != null && (
                            <span className="self-baseline ml-auto text-sm font-medium tabular-nums shrink-0">{t('repo.pool.damage', { amount: fmtCurrency(r.damage_amount) })}</span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 text-xs text-subtle min-w-0">
                          {/* The branch the contract came from — the repo team works
                              for several companies and asked to see it (IMPLEMENT
                              2026-10-19). Never shrinks; the customer line gives way. */}
                          {r.branch_name && (
                            <>
                              <IconText startIcon={<Store />} className="shrink-0">{t('repo.pool.branch', { name: r.branch_name })}</IconText>
                              <span className="shrink-0">·</span>
                            </>
                          )}
                          <span className="truncate min-w-0">{r.customer_name ?? '—'}</span>
                        </div>
                        {/* Each piece is IconText (nowrap), and the line wraps
                            between pieces: a narrow pane moves a whole piece down,
                            never splits "299d waiting" in two. No "·" separators —
                            one would start the wrapped line; the icons separate. */}
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-subtler">
                          {/* The badges are the job's state, like the rest of this
                              line. On the code line, two of them pushed the amount
                              out of a narrow pane ("16,80"). */}
                          {r.never_actioned && <Badge color="danger" size="xs">{t('repo.pool.neverBadge')}</Badge>}
                          {r.is_unclaimed && <Badge color="warning" size="xs">{t('repo.pool.unclaimedBadge')}</Badge>}
                          <IconText startIcon={<Clock />}>{t('repo.pool.daysWaiting', { days: r.days_waiting })}</IconText>
                          {r.attempt_count > 0 && (
                            <IconText startIcon={<Footprints />}>{t('repo.pool.attempts', { count: r.attempt_count })}</IconText>
                          )}
                          {/* The area lives here, not beside the name: on line 2,
                              branch + name + area cut both name and area with "…"
                              in 16 of 25 rows. Here it wraps whole; it is cut only
                              if it is wider than the whole line. */}
                          {area && <IconText startIcon={<MapIcon />} truncate className="text-subtle">{area}</IconText>}
                          {r.geo_precision === 'CENTROID' && (
                            <Tooltip content={t('repo.geo.CENTROID')} placement="top">
                              <IconText startIcon={<MapPin />} className="text-warning-fg">{t('repo.pool.approxArea')}</IconText>
                            </Tooltip>
                          )}
                          {r.geo_precision === 'NONE' && (
                            <Tooltip content={t('repo.geo.NONE')} placement="top">
                              <IconText startIcon={<AlertTriangle />}>{t('repo.pool.noGeo')}</IconText>
                            </Tooltip>
                          )}
                          {/* Set by every logged attempt (ops_repo_log_attempt, which
                              also counts the attempts), so "last visit" is honest. */}
                          {r.last_action_at && (
                            <IconText startIcon={<History />}>
                              {t('repo.pool.lastVisit')} <DateTime value={r.last_action_at} showTime={false} />
                            </IconText>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                }}
                enablePagination
                pageIndex={pageIndex}
                pageSize={pageSize}
                pageSizeOptions={[15, 25, 50]}
                rowCount={totalCount}
                onPageChange={({ pageIndex: pi, pageSize: ps }) => { setPageIndex(pi); setPageSize(ps); }}
                className={`flex-1 min-h-0 panel-datatable ${isFetching ? 'opacity-60 transition-opacity' : 'transition-opacity'}`}
                noResults={<div className="p-8 text-center text-subtler">{t('repo.pool.empty')}</div>}
              />
            </PageNavPanel>

            <PageNavPanel id="detail" className="flex-1 min-w-0 min-h-0 flex flex-col">
              {selectedId ? (
                <RepoDetailPanel
                  key={selectedId}
                  contractId={selectedId}
                  isMobile={isMobile}
                  onChanged={invalidateRepo}
                />
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center text-subtler gap-2">
                  <MapPin size={32} className="opacity-40" />
                  <div className="text-sm">{t('repo.pool.selectHint')}</div>
                </div>
              )}
            </PageNavPanel>
          </div>
        </>
      )}
    </PageNav>
  );
}
