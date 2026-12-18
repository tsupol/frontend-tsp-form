// อันดับสาขา — two rankings, one at a time (IMPLEMENT 2026-11-28 report_branch_ranking_1801).
//
//   อันดับยอดขาย        opened contracts · expected profit · retail (company / holding) ·
//                       service fee · late fee collected (WO 2055 §3), over a picked period (since the system started / this month / last month)
//   อันดับการเก็บค่างวด  collected % of instalments due 15+ days, cumulative to today
//
// One table = one question = one period, and the period is written out under the picker
// (the owner was lost on the first prototype, which put this month's sales beside
// cumulative collection with no dates). Everything comes from api.fn_branch_ranking: the
// rows, their order, rank_no, and the total row (total_*). This screen never sorts,
// filters, adds or ranks — pressing a column header asks the RPC again (§1). null = "-".
//
// Used by the Simulation's [อันดับ] window (156 §7d) and the report menu page.

import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Button, DataTable, DataTableColumnHeader, Switch, type ColumnDef } from 'tsp-form';
import { BarChart3 } from 'lucide-react';
import { apiClient } from '../lib/api';
import { translateApiError } from '../lib/apiErrors';
import { fmtCurrency } from '../lib/format';
import { DateTime } from './DateTime';
import { Baht } from './Baht';

type Dir = 'asc' | 'desc';
type RankView = 'sales' | 'collect';
type RankPeriod = 'all' | 'month' | 'prev';

/** One row of api.fn_branch_ranking — only the fields this screen reads (§3.1). */
export interface BranchRankRow {
  rank_no: number | null;
  branch_id: number;
  branch_name: string;
  opened_contracts: number | null;
  expected_profit_total: number | null;
  retail_net: number | null;
  /** WO 2055 §3: retail net, the company's share / the holding's share. */
  retail_net_company: number | null;
  retail_net_holding: number | null;
  service_fee_total: number | null;
  /** WO 2055 §3: late fees actually collected (after waivers). */
  late_fee_collected: number | null;
  collected_pct: number | null;
  due_amount: number | null;
  collected_amount: number | null;
  uncollected_amount: number | null;
  collection_min_days: number;
  date_from: string;
  date_to: string;
  order_by: string;
  order_dir: Dir;
  total_opened_contracts: number | null;
  total_expected_profit: number | null;
  total_retail_net: number | null;
  total_retail_net_company: number | null;
  total_retail_net_holding: number | null;
  total_service_fee: number | null;
  total_late_fee_collected: number | null;
  total_collected_pct: number | null;
  total_due_amount: number | null;
  total_collected_amount: number | null;
  total_uncollected_amount: number | null;
}

type Fmt = 'count' | 'baht' | 'pct';
interface RankCol {
  key: keyof BranchRankRow & string;
  total: keyof BranchRankRow & string;
  labelKey: string;
  fmt: Fmt;
  /** Direction on the first press of this header (§5 suggestion). */
  first: Dir;
  /** Hidden when its total is 0 — the holding's retail where a company sends it all to itself (WO 2055 §3). */
  hideWhenZero?: boolean;
}

const VIEWS: Record<RankView, { cols: RankCol[]; first: { by: string; dir: Dir } }> = {
  sales: {
    first: { by: 'opened_contracts', dir: 'desc' },
    cols: [
      { key: 'opened_contracts', total: 'total_opened_contracts', labelKey: 'branchRanking.col.opened', fmt: 'count', first: 'desc' },
      { key: 'expected_profit_total', total: 'total_expected_profit', labelKey: 'branchRanking.col.profit', fmt: 'baht', first: 'desc' },
      // WO 2055 §3: retail split by whose money it is, in place of the old retail_net.
      { key: 'retail_net_company', total: 'total_retail_net_company', labelKey: 'branchRanking.col.retailCompany', fmt: 'baht', first: 'desc' },
      { key: 'retail_net_holding', total: 'total_retail_net_holding', labelKey: 'branchRanking.col.retailHolding', fmt: 'baht', first: 'desc', hideWhenZero: true },
      // Always shown, even at 0 (owner could not find it when it was hidden) — retail excludes it.
      { key: 'service_fee_total', total: 'total_service_fee', labelKey: 'branchRanking.col.serviceFee', fmt: 'baht', first: 'desc' },
      { key: 'late_fee_collected', total: 'total_late_fee_collected', labelKey: 'branchRanking.col.lateFee', fmt: 'baht', first: 'desc' },
    ],
  },
  collect: {
    // Least collected first — the question SBY asked.
    first: { by: 'collected_pct', dir: 'asc' },
    cols: [
      { key: 'collected_pct', total: 'total_collected_pct', labelKey: 'branchRanking.col.collectedPct', fmt: 'pct', first: 'asc' },
      { key: 'due_amount', total: 'total_due_amount', labelKey: 'branchRanking.col.due', fmt: 'baht', first: 'desc' },
      { key: 'collected_amount', total: 'total_collected_amount', labelKey: 'branchRanking.col.collected', fmt: 'baht', first: 'desc' },
      { key: 'uncollected_amount', total: 'total_uncollected_amount', labelKey: 'branchRanking.col.uncollected', fmt: 'baht', first: 'desc' },
    ],
  },
};

const PERIODS: RankPeriod[] = ['all', 'month', 'prev'];
/** A day before the system started — "since the beginning" (§2.1, a constant). */
const SINCE_START = '2020-01-01';

/** Today's year and month in Thai time — "last month" turns over at Bangkok midnight, not UTC (§3.2). */
function bangkokToday(): { y: number; m: number } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit' }).formatToParts(new Date());
  return { y: Number(parts.find(p => p.type === 'year')?.value), m: Number(parts.find(p => p.type === 'month')?.value) };
}
const ymd = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/** The sales period as RPC dates; '' = not sent (the RPC's own default). */
function periodRange(p: RankPeriod): { from: string; to: string } {
  if (p === 'all') return { from: SINCE_START, to: '' };
  if (p === 'month') return { from: '', to: '' };
  const { y, m } = bangkokToday();
  const py = m === 1 ? y - 1 : y;
  const pm = m === 1 ? 12 : m - 1;
  const lastDay = new Date(Date.UTC(py, pm, 0)).getUTCDate();
  return { from: ymd(py, pm, 1), to: ymd(py, pm, lastDay) };
}

type TableRow = BranchRankRow & { __total?: boolean };

export function BranchRanking({ companyId, companyName, className = '', fill = false, holdingToggle = false }: {
  /** Sent as p_company_id — a holding user picks one; company and branch users' JWT wins anyway. */
  companyId: number | null;
  /** For the total row: "รวม {name}". */
  companyName: string;
  className?: string;
  /** Fill the parent's height (a flex column): the table's frame takes what is left and
   *  scrolls both ways inside it, so its sideways scrollbar and total row stay in view. */
  fill?: boolean;
  /** "Retail (holding)" hidden behind a switch, off by default — the Simulation's window is
   *  short of width (Ohm 2026-12-18). Not remembered across openings. */
  holdingToggle?: boolean;
}) {
  const { t } = useTranslation();
  const [view, setView] = useState<RankView>('sales');
  // Opens on everything since the start — the owner opened "this month" and asked why so few.
  const [period, setPeriod] = useState<RankPeriod>('all');
  const [order, setOrder] = useState(VIEWS.sales.first);
  const [showHolding, setShowHolding] = useState(false);

  // The collection ranking does not depend on dates — none are sent.
  const range = view === 'sales' ? periodRange(period) : { from: '', to: '' };

  const q = useQuery({
    queryKey: ['branch-ranking', companyId, order.by, order.dir, range.from, range.to],
    queryFn: () => apiClient.rpc<BranchRankRow[]>('fn_branch_ranking', {
      ...(companyId != null ? { p_company_id: companyId } : {}),
      ...(range.from ? { p_date_from: range.from } : {}),
      ...(range.to ? { p_date_to: range.to } : {}),
      p_order_by: order.by,
      p_order_dir: order.dir,
    }),
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });

  const rows = q.data ?? [];
  const head = rows[0];
  const V = VIEWS[view];
  const hasTotal = (c: RankCol) => ((head?.[c.total] as number | null) ?? 0) !== 0;
  // The switch only shows where the holding has a share (else the column is hidden anyway).
  const holdingCol = V.cols.find(c => c.key === 'retail_net_holding');
  const canToggleHolding = holdingToggle && view === 'sales' && !!holdingCol && hasTotal(holdingCol);
  const cols = V.cols.filter(c => (!c.hideWhenZero || hasTotal(c)) && !(holdingToggle && c.key === 'retail_net_holding' && !showHolding));
  // The arrow follows what the RPC says it used, not what was asked.
  const by = head?.order_by ?? order.by;
  const dir = head?.order_dir ?? order.dir;
  // A branch user gets their own row with no rank — then there is no rank column (§4).
  const ranked = rows.some(r => r.rank_no != null);

  const pickView = (v: RankView) => { setView(v); setOrder(VIEWS[v].first); };
  // Hiding the column the table is sorted by goes back to the view's first order.
  const toggleHolding = (on: boolean) => {
    setShowHolding(on);
    if (!on && by === 'retail_net_holding') setOrder(VIEWS.sales.first);
  };

  const show = (fmt: Fmt, v: number | null | undefined) => {
    if (v == null) return '-';
    if (fmt === 'pct') return `${v}%`;
    if (fmt === 'count') return fmtCurrency(v);
    return <Baht value={Math.round(v)} />;
  };

  const columns = useMemo<ColumnDef<TableRow>[]>(() => [
    {
      id: 'branch',
      accessorKey: 'branch_name',
      enableSorting: false,
      header: () => <span>{ranked ? t('branchRanking.col.rankBranch') : t('branchRanking.col.branch')}</span>,
      cell: ({ row }) => (row.original.__total ? (
        <span className="font-semibold">{t('branchRanking.total', { name: companyName })}</span>
      ) : (
        <span className="flex items-baseline gap-2 min-w-0">
          {ranked && <span className="w-6 shrink-0 text-right tabular-nums font-semibold text-subtle">{row.original.rank_no ?? ''}</span>}
          <span className="min-w-0 break-words text-small">{row.original.branch_name}</span>
        </span>
      )),
    },
    ...cols.map<ColumnDef<TableRow>>(c => ({
      id: c.key,
      accessorKey: c.key,
      enableSorting: true,
      className: 'text-right',
      header: ({ column }) => <DataTableColumnHeader column={column} title={t(c.labelKey)} className="ml-auto" />,
      cell: ({ row }) => (
        <span className={`tabular-nums ${row.original.__total ? 'font-semibold' : ''}`}>
          {show(c.fmt, (row.original.__total ? row.original[c.total] : row.original[c.key]) as number | null)}
        </span>
      ),
    })),
  ], [cols.map(c => c.key).join(), ranked, companyName, t]); // eslint-disable-line react-hooks/exhaustive-deps

  // The total row is the RPC's total_* (same on every row), drawn last — never added up here.
  // A branch user's single unranked row has no company total to show (its total_* is its own
  // row again, and "รวม {company}" over it would read as the company's figure).
  const tableData = useMemo<TableRow[]>(
    () => (head && ranked ? [...rows, { ...head, __total: true, branch_id: -1 }] : rows),
    [rows, head, ranked],
  );

  const err = q.error ? translateApiError(q.error, t) : null;

  return (
    <div className={`flex flex-col gap-3 min-w-0 ${fill ? 'flex-1 min-h-0' : ''} ${className}`} data-testid="branch-ranking" data-view={view}>
      <div className="flex flex-wrap items-center gap-2">
        <div className="btn-group" role="group" aria-label={t('branchRanking.title')}>
          {(['sales', 'collect'] as RankView[]).map(v => (
            <Button key={v} size="sm" color={view === v ? 'primary' : 'default'} variant={view === v ? 'solid' : 'outline'}
              onClick={() => pickView(v)} data-testid={`branch-ranking-view-${v}`} aria-pressed={view === v}>
              {t(`branchRanking.view.${v}`)}
            </Button>
          ))}
        </div>
        {canToggleHolding && (
          <label className="inline-flex items-center gap-1.5 text-xs text-subtle cursor-pointer ml-auto">
            <Switch size="sm" checked={showHolding} onChange={e => toggleHolding(e.target.checked)} data-testid="branch-ranking-holding" />
            {t('branchRanking.showHolding')}
          </label>
        )}
        {view === 'sales' && (
          <div className={`btn-group ${canToggleHolding ? '' : 'ml-auto'}`} role="group" aria-label={t('branchRanking.periodLabel')}>
            {PERIODS.map(p => (
              <Button key={p} size="sm" variant={period === p ? 'solid' : 'outline'} color={period === p ? 'primary' : 'default'}
                onClick={() => setPeriod(p)} data-testid={`branch-ranking-period-${p}`} aria-pressed={period === p}>
                {t(`branchRanking.period.${p}`)}
              </Button>
            ))}
          </div>
        )}
      </div>

      {/* What the table counts, and over which dates — always in words (§1). */}
      {head && (
        <p className="text-xs text-subtle" data-testid="branch-ranking-what">
          {view === 'sales' ? (
            <>
              {t('branchRanking.whatSales')}{' '}
              <span className="font-semibold text-fg">
                {period === 'all'
                  ? <>{t('branchRanking.sinceStart')} <DateTime value={head.date_to} showTime={false} /></>
                  : <><DateTime value={head.date_from} showTime={false} /> – <DateTime value={head.date_to} showTime={false} /></>}
              </span>
              {' · '}{t('branchRanking.sortedSales')}
            </>
          ) : (
            <>
              {t('branchRanking.whatCollect', { days: head.collection_min_days })}{' '}
              <span className="font-semibold text-fg">{t('branchRanking.cumulative')}</span>
              {' · '}{t('branchRanking.whatCollectTail')}
            </>
          )}
        </p>
      )}

      {err ? (
        <div className="alert alert-danger"><div className="alert-description">{err}</div></div>
      ) : (
        <div className={`${q.isFetching ? 'opacity-60' : ''} transition-opacity ${fill ? 'flex-1 min-h-0 flex flex-col' : ''}`}>
          <DataTable<TableRow>
            className={fill ? 'flex-1 min-h-0' : undefined}
            data={tableData}
            columns={columns}
            enableSorting
            manualSorting
            sorting={[{ id: by, desc: dir === 'desc' }]}
            onSortingChange={(updater) => {
              const next = typeof updater === 'function' ? updater([{ id: by, desc: dir === 'desc' }]) : updater;
              const id = next[0]?.id ?? by;
              const col = V.cols.find(c => c.key === id);
              if (!col) return;
              // Same header again = flip; a new one starts at its own first direction.
              setOrder(id === by ? { by: id, dir: dir === 'asc' ? 'desc' : 'asc' } : { by: id, dir: col.first });
            }}
            outlined
            noResults={q.isLoading ? (
              <div className="p-8 text-center text-subtler text-sm">{t('common.loading')}</div>
            ) : (
              <div className="p-8 flex flex-col items-center gap-2 text-subtler">
                <BarChart3 size={26} strokeWidth={1.5} />
                <span className="text-sm">{t('branchRanking.empty')}</span>
              </div>
            )}
          />
        </div>
      )}
    </div>
  );
}
