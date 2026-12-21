import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Alert, Button, PopOver } from 'tsp-form';
import { AlertTriangle, CalendarRange, ChevronRight, Info, Lock } from 'lucide-react';
import { apiClient, ApiError } from '../lib/api';
import { translateApiError } from '../lib/apiErrors';
import { fmtCurrency } from '../lib/format';
import { canPickScope, defaultScopeFor, scopeKey, type Scope } from '../lib/scope';
import { useAuth } from '../contexts/AuthContext';
import { CollectionStrip } from './CollectionDailyChart';
import { GROUP_COLOR, groupLabelKey, shownFigure, type CollectionFigures, type ShownGroup } from '../pages/accounting/collectionDailyTypes';

/* ───────────────────────────────────────────────────────────────────────────
 * Dashboard → ภาพรวมวันนี้ → "งวดครบกำหนดวันนี้" (mig 1863 §2).
 * fn_installments_collection_today = today's row of เก็บค่างวด(รายวัน), cheap
 * enough for the dashboard (the month RPC is 25× the cost — never use it here).
 * Counted by DUE DATE, so it is not today's income: the name says so and the ℹ️
 * says why the two figures differ. Every number is the RPC's.
 * - Only for people who see the เก็บค่างวด(รายวัน) menu; the caller gates it.
 * - Scope: null/null unless an admin picked a company or branch in the
 *   dashboard picker. A branch user's own branch is never sent — the database
 *   picks branches by right ∪ pool, and sending one would shrink that (§2.2).
 * - No refetchInterval: read on open, on tab return, on scope change (§2.4).
 * - Not counted in the "ต้องทำ" badge.
 * ─────────────────────────────────────────────────────────────────────────── */

interface CollectionToday extends CollectionFigures {
  day: string;
  today: string;
  is_today: boolean;
  is_future: boolean;
  branch_id: number | null;
}

interface NamedRow { id: number; name: string }

/** The groups shown as links, "นัดแล้ว" first — it is the owner's question.
 *  The repo / legal group (WO 1988 §4) after the red ones, as its two statuses in the icon's
 *  violet / blue (WO 2070 §3.8): moved out of them, not the collectors' work. */
const CARD_GROUPS: ShownGroup[] = ['PROMISED', 'SLIP_PENDING', 'BROKEN', 'NO_PROMISE', 'WAIT_FOR_REPO', 'WAIT_FOR_LEGAL', 'PAID', 'CLOSED'];

/** §2.2 — what the dashboard picker means for the card's params. */
function cardParams(scope: Scope, user: ReturnType<typeof useAuth>['user']) {
  const none = { p_company_id: null as number | null, p_branch_id: null as number | null };
  if (!canPickScope(user) || scopeKey(scope) === scopeKey(defaultScopeFor(user))) return none;
  if (scope.kind === 'branch') return { ...none, p_branch_id: scope.branchId };
  if (scope.kind === 'company') return { ...none, p_company_id: scope.companyId };
  return none;
}

export function CollectionTodayCard({ scope }: { scope: Scope }) {
  const { t } = useTranslation();
  const { user, isFundCompany } = useAuth();
  const qc = useQueryClient();
  const params = cardParams(scope, user);

  const q = useQuery({
    queryKey: ['collection-today', params.p_company_id, params.p_branch_id],
    queryFn: () => apiClient.rpc<CollectionToday>('fn_installments_collection_today', params),
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    retry: false,
  });

  // What the card covers, under its title (§2.2): the picked branch / company by
  // name (the picker already loaded the names), else "everything you can see".
  const pickedName = params.p_branch_id != null
    ? qc.getQueryData<NamedRow[]>(['scope-picker', 'branches'])?.find(b => b.id === params.p_branch_id)?.name
    : params.p_company_id != null
      ? qc.getQueryData<NamedRow[]>(['scope-picker', 'companies', user?.holding_id ?? 'all'])?.find(c => c.id === params.p_company_id)?.name
      : undefined;
  const scopeText = pickedName ?? t(isFundCompany ? 'collectionToday.scopeAllShops' : 'collectionToday.scopeAllBranches');

  // A role the database refuses outright: no card at all (§5).
  if (q.error instanceof ApiError && (q.error.httpStatus === 403 || q.error.code === '42501')) return null;

  const d = q.data;
  const pageUrl = (group?: ShownGroup) => {
    const p = new URLSearchParams();
    if (d) p.set('d', d.today);
    if (params.p_branch_id != null) p.set('b', String(params.p_branch_id));
    if (group) p.set('g', group);
    return `/admin/accounting/collection-daily?${p.toString()}`;
  };

  return (
    <div className="border border-line bg-surface rounded-lg p-4 flex flex-col gap-2" data-testid="collection-today-dashboard-card">
      <div className="flex items-center gap-2">
        <CalendarRange size={18} className="text-primary-fg shrink-0" />
        <h3 className="text-sm font-semibold truncate">{t('collectionToday.title')}</h3>
        <CardInfo />
        <span className="ml-auto text-xs text-subtle truncate">{scopeText}</span>
      </div>

      {q.isError ? (
        q.error instanceof ApiError && q.error.code === 'CORE.AUTH.PERMISSION_DENIED' ? (
          <div className="text-sm text-subtle flex items-center gap-1.5" data-testid="collection-today-denied">
            <Lock size={14} className="shrink-0" />{t('collectionToday.noPermission')}
          </div>
        ) : (
          // Never a 0 for a failed read (§5).
          <Alert
            color="danger"
            icon={<AlertTriangle />}
            actions={<Button size="sm" variant="outline" onClick={() => q.refetch()}>{t('collectionDaily.retry')}</Button>}
          >
            {translateApiError(q.error, t)}
          </Alert>
        )
      ) : !d ? (
        // Same height as a filled card, so the grid does not jump when it lands.
        <div className="min-h-[6.5rem] text-sm text-subtle">{t('common.loading')}</div>
      ) : d.contracts_due === 0 ? (
        <div className="text-sm text-subtle" data-testid="collection-today-none">{t('collectionToday.none')}</div>
      ) : (
        <>
          <div className="text-sm tabular-nums">
            {t('collectionToday.dueContracts', { count: d.contracts_due })}
            <span className="text-subtle"> · </span>
            {t('collectionToday.paidContracts', { count: d.contracts_paid })}
          </div>
          <div className="text-sm tabular-nums">
            <span className="text-subtle">{t('collectionDaily.collected')}</span>{' '}
            <span className="font-semibold">{fmtCurrency(d.collected_total)}</span>
            <span className="text-subtle"> / {fmtCurrency(d.expected_total)}</span>
            <span className="text-subtle"> · </span>
            <span className="font-semibold">{d.collection_pct == null ? '-' : `${d.collection_pct}%`}</span>
          </div>
          <CollectionStrip figures={d} />
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
            {CARD_GROUPS.map(g => ({ g, f: shownFigure(d.groups, g) })).filter(({ f }) => (f?.installments ?? 0) > 0).map(({ g, f }) => (
              <Link
                key={g}
                to={pageUrl(g)}
                className="inline-flex items-center gap-1.5 tabular-nums text-subtle hover:underline"
                data-group={g}
              >
                <span className="w-2 h-2 rounded-full shrink-0" style={{ background: GROUP_COLOR[g] }} />
                {t(groupLabelKey(g))}{' '}
                <span className="font-semibold text-fg">{f!.installments}</span>
                {(f!.remaining ?? 0) > 0 && <span>· {fmtCurrency(f!.remaining)}</span>}
              </Link>
            ))}
          </div>
        </>
      )}

      <div className="mt-auto pt-1 flex justify-end">
        <Link
          to={pageUrl()}
          className="text-sm font-medium text-primary-fg hover:underline inline-flex items-center gap-0.5"
          data-testid="collection-today-open"
        >
          {t('collectionDaily.viewContracts')}<ChevronRight size={14} />
        </Link>
      </div>
    </div>
  );
}

/** ℹ️ — why this is not today's income (§2.1). */
function CardInfo() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <PopOver
      isOpen={open}
      onClose={() => setOpen(false)}
      placement="bottom"
      align="start"
      maxWidth="20rem"
      trigger={
        <Button size="xs" variant="ghost" startIcon={<Info />} onClick={() => setOpen(o => !o)} aria-label={t('collectionToday.infoLabel')} />
      }
    >
      <div className="p-3 text-xs leading-relaxed">{t('collectionToday.info')}</div>
    </PopOver>
  );
}
