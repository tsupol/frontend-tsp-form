import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import {
  MobileHeader, Badge, InputDateRangePicker, Button, IconText,
} from 'tsp-form';
import {
  ArrowRightFromLine, Keyboard, ChevronRight, ChevronDown, Truck, Building2, FileSpreadsheet, Loader2, XCircle,
} from 'lucide-react';
import { apiClient } from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { FilterBar, type FilterBarItem } from '../../components/FilterBar';
import { DateTime } from '../../components/DateTime';
import { EntityCodeLink } from '../../components/EntityCodeLink';
import {
  fmtCurrency, toLocalDateStr, parseLocalDate, makeDateRangePickerFormat,
} from '../../lib/format';
import type { Branch, ReconcileItemResult, ReconcileItemGroup, ReconcileItemRow } from './accountingTypes';
import { exportReconcileItems } from './dayCloseExport';
import { MiniPager } from './MiniPager';
import { useReconcileBranchScope, useReconcileDateRange, branchRpcParams, type BranchScope } from './useReconcileBranchScope';
import { BranchScopeSelect } from './BranchScopeSelect';
import { BranchBreakdownStrip } from './BranchBreakdownStrip';
import { translateApiError } from '../../lib/apiErrors';

type OwnerType = 'HOLDING' | 'COMPANY';

const ROWS_PER_PAGE = 10;

// Identity of a rendered group. HOLDING_INSTALLMENT is split into two (front/back)
// by from_slip, so the key folds from_slip in; every other bucket has from_slip=null
// and keys on subgroup alone.
const groupKey = (subgroup: string, fromSlip: boolean | null): string =>
  fromSlip === null ? subgroup : `${subgroup}:${fromSlip ? 'slip' : 'front'}`;

function defaultRange() {
  // Time-aware: a fresh day has no data yet, so default to the last 7 days
  // rather than today-only (which renders empty at the start of the day).
  const today = new Date();
  const to = toLocalDateStr(today);
  const fromD = new Date(today);
  fromD.setDate(fromD.getDate() - 6);
  return { from: toLocalDateStr(fromD), to };
}

export function ReconcileItemPage() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const isBranchUser = ['BRANCH_STAFF', 'BRANCH_MANAGER'].includes(user?.role_code ?? '');
  const userBranchId = isBranchUser && user?.branch_id ? String(user.branch_id) : '';

  const initial = defaultRange();
  const [, setSearchParams] = useSearchParams();
  // Branch user is pinned to their own branch; company-level users start on "ทุกสาขา".
  const fallbackScope: BranchScope = userBranchId
    ? { mode: 'SET', branchIds: [Number(userBranchId)] }
    : { mode: 'ALL' };
  const { scope, setScope } = useReconcileBranchScope(fallbackScope);
  // Date range is shared with ② too — same branches over different dates would
  // make the two pages' totals incomparable.
  const { from: fromDate, to: toDate } = useReconcileDateRange(initial);

  const [isTypingRange, setIsTypingRange] = useState(false);
  // Every group starts open (Ton 12-17: ค่าปรับ should show its bills without a click);
  // only the ones the user folds are remembered.
  const [closedGroups, setClosedGroups] = useState<Set<string>>(() => new Set());
  const toggleGroup = (key: string) => setClosedGroups(prev => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  const [exporting, setExporting] = useState(false);

  const pendingPatchRef = useRef<Record<string, string> | null>(null);
  const updateFilters = useCallback((patch: Partial<{ from: string; to: string }>) => {
    if (pendingPatchRef.current) {
      Object.assign(pendingPatchRef.current, patch);
      return;
    }
    pendingPatchRef.current = { ...patch } as Record<string, string>;
    queueMicrotask(() => {
      const merged = pendingPatchRef.current ?? {};
      pendingPatchRef.current = null;
      setSearchParams(prev => {
        const next = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(merged)) {
          if (v) next.set(k, v);
          else if (k === 'from' || k === 'to') next.set(k, '');
          else next.delete(k);
        }
        return next;
      }, { replace: true });
    });
  }, [setSearchParams]);

  const { data: branches = [] } = useQuery({
    queryKey: ['branches-active'],
    queryFn: () => apiClient.get<Branch[]>('/v_branches?is_active=is.true&order=name'),
  });

  // Company comes from the JWT; the picked branches only narrow the scope within
  // it. Falling back to a selected branch's company keeps holding-level users
  // (no company in JWT) working.
  const scopedBranches = scope.mode === 'SET'
    ? branches.filter(b => scope.branchIds.includes(b.id))
    : branches;
  const companyId = user?.company_id ?? scopedBranches[0]?.company_id ?? null;

  const branchParams = branchRpcParams(scope);
  const { data, isFetching, error } = useQuery({
    queryKey: ['accounting', 'reconcile-item', branchParams.p_branch_ids?.join(',') ?? 'all', companyId, fromDate, toDate],
    queryFn: () => apiClient.rpc<ReconcileItemResult>('fn_reconcile_by_item', {
      p_company_id: companyId,
      ...branchParams,
      p_date_from: fromDate,
      p_date_to: toDate,
    }),
    enabled: !!companyId,
    placeholderData: keepPreviousData,
  });
  const errorMessage = error ? translateApiError(error, t) : null;

  // by_branch[] is the DB's own per-branch split — shown whenever more than one
  // branch is in scope so the total's composition is visible.
  const branchBreakdown = (data?.by_branch ?? []).map(b => ({
    branchId: b.branch_id,
    name: b.branch_name,
    amount: b.total,
  }));

  const groups = data?.groups ?? [];
  // rows already ordered (owner → subgroup → time) by the RPC; bucket by
  // subgroup + from_slip. HOLDING_INSTALLMENT arrives as two groups (front/back)
  // that share a subgroup but differ on from_slip — keying on subgroup alone would
  // merge them, so the composite key keeps each side's rows under its own header.
  const rowsBySubgroup = useMemo(() => {
    const m = new Map<string, ReconcileItemRow[]>();
    for (const r of data?.rows ?? []) {
      const key = groupKey(r.subgroup, r.from_slip);
      const arr = m.get(key) ?? [];
      arr.push(r);
      m.set(key, arr);
    }
    return m;
  }, [data?.rows]);

  const owners: OwnerType[] = ['HOLDING', 'COMPANY'];

  const handleExport = async () => {
    if (!data || groups.length === 0) return;
    setExporting(true);
    try {
      const branchLabel = scope.mode === 'ALL'
        ? 'all'
        : scopedBranches.map(b => b.name).join('-') || scope.branchIds.join('-');
      await exportReconcileItems(
        data.groups,
        data.rows,
        t,
        `remit_${branchLabel}_${fromDate}_${toDate}`,
        (data.by_branch?.length ?? 0) > 1,
      );
    } finally {
      setExporting(false);
    }
  };
  const canExport = !!data && groups.length > 0 && !exporting;

  const dateFilter: ReactNode = (
    <InputDateRangePicker
      fromDate={parseLocalDate(fromDate)}
      toDate={parseLocalDate(toDate)}
      onFromDateChange={(d) => updateFilters({ from: toLocalDateStr(d) })}
      onToDateChange={(d) => updateFilters({ to: toLocalDateStr(d) })}
      dateFormat={makeDateRangePickerFormat(i18n.language)}
      size="sm"
      locale={i18n.language}
      calendar="gregorian"
      endIcon={<Keyboard size={14} />}
      onEndIconClick={() => setIsTypingRange(v => !v)}
      typingMode={isTypingRange}
      onTypingModeChange={setIsTypingRange}
      typingMask="##/##/#### - ##/##/####"
      typingPlaceholder="DD/MM/YYYY - DD/MM/YYYY"
      parseTypedDates={(raw) => {
        const parse = (digits: string) => {
          if (digits.length !== 8) return null;
          const day = parseInt(digits.slice(0, 2), 10);
          const month = parseInt(digits.slice(2, 4), 10);
          let year = parseInt(digits.slice(4, 8), 10);
          if (year > 2400) year -= 543;
          if (month < 1 || month > 12 || day < 1 || day > 31) return null;
          const d = new Date(year, month - 1, day);
          if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
          return d;
        };
        return {
          from: parse(raw.slice(0, 8)),
          to: raw.length >= 16 ? parse(raw.slice(8, 16)) : null,
        };
      }}
    />
  );
  const branchNode: ReactNode = (
    <BranchScopeSelect
      branches={branches}
      scope={scope}
      onChange={setScope}
      disabled={isBranchUser}
    />
  );
  // Date sits in `items` (fixed width), not the `leading` slot — leading takes all
  // remaining space, which stretched the range picker across the whole bar. Same
  // config as ②ตรวจเงิน so the two filter rows line up.
  const filterItems: FilterBarItem[] = [
    { key: 'date', width: 260, node: dateFilter, priority: 20 },
    { key: 'branch', width: 240, node: branchNode, priority: 10 },
  ];

  return (
    <>
      <MobileHeader className="mobile-header-scrolled-shadow md:hidden">
        <div className="mobile-header-start">
          <button
            className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current"
            aria-label="Open menu"
            onClick={() => window.dispatchEvent(new CustomEvent('sidemenu:open'))}
          >
            <ArrowRightFromLine size={18} />
          </button>
        </div>
        <div className="mobile-header-title mobile-header-title-truncate">
          {t('accounting.reconcile.itemTitle')}
        </div>
        <div className="mobile-header-end w-nav flex items-center justify-center">
          <Button
            size="sm"
            variant="ghost"
            className="btn-icon-sm"
            startIcon={exporting ? <Loader2 size={16} className="animate-spin" /> : <FileSpreadsheet size={16} />}
            onClick={handleExport}
            disabled={!canExport}
            aria-label={t('accounting.reconcile.export')}
          />
        </div>
      </MobileHeader>

      <div className="flex flex-col h-dvh">
        <div className="flex-none px-4 py-2.5 border-b border-line items-center gap-4 max-md:hidden flex">
          <h1 className="heading-2 shrink-0">{t('accounting.reconcile.itemTitle')}</h1>
          <Button
            size="sm"
            variant="outline"
            className="ml-auto"
            startIcon={exporting ? <Loader2 size={16} className="animate-spin" /> : <FileSpreadsheet size={16} />}
            onClick={handleExport}
            disabled={!canExport}
          >
            {exporting ? t('accounting.reconcile.exporting') : t('accounting.reconcile.export')}
          </Button>
        </div>

        <FilterBar
          className="flex-none p-2 border-b border-line"
          items={filterItems}
          activeCount={0}
        />

        {/* Scope totals — remit total + holding/company split */}
        {/* One baseline row: every piece is plain text or IconText inside baseline flex,
            so the words sit on the big figure's baseline (a hand-made inline-flex with a
            bare svg centred them instead, and they rode high). */}
        {groups.length > 0 && (
          <div className="flex-none px-4 py-3 border-b border-line flex flex-wrap items-baseline gap-x-6 gap-y-1 text-sm">
            <span className="flex items-baseline gap-2">
              <span className="text-subtle">{t('accounting.reconcile.totalRemit')}</span>
              <span className="text-lg font-semibold tabular-nums text-primary-fg">{fmtCurrency(data?.total_amount ?? 0)}</span>
            </span>
            {owners.map(owner => (
              <span key={owner} className="flex items-baseline gap-1.5">
                <IconText className="text-subtle" startIcon={<OwnerIcon owner={owner} />}>
                  {t(`accounting.reconcile.owner_${owner}`)}
                </IconText>
                <span className="tabular-nums font-medium">
                  {fmtCurrency((owner === 'HOLDING' ? data?.holding_total : data?.company_total) ?? 0)}
                </span>
              </span>
            ))}
          </div>
        )}

        {/* Per-branch split (by_branch[]) — only when the scope spans >1 branch */}
        <BranchBreakdownStrip
          entries={branchBreakdown}
          label={t('accounting.reconcile.totalRemit')}
          total={data?.total_amount}
        />

        <div className={`flex-1 min-h-0 overflow-auto better-scroll ${isFetching ? 'opacity-60 transition-opacity' : 'transition-opacity'}`}>
          {errorMessage && (
            <div className="m-4 alert alert-danger">
              <XCircle size={16} />
              <span>{errorMessage}</span>
            </div>
          )}
          {!errorMessage && groups.length === 0 && (
            <div className="p-8 text-center text-subtler">{t('accounting.reconcile.noData')}</div>
          )}
          {/* One box per owner, its total in the header (the backend's holding_total /
              company_total), like the MoneyBox of fund-balance-sheet. The owner used to be a
              table row with only a name, so its ขาย / คืน / สุทธิ cells sat empty. The groups
              inside keep three figure columns, which MoneyLine (one figure) can't hold. */}
          {groups.length > 0 && (
            <div className="max-w-3xl mx-auto p-4 flex flex-col gap-4">
              {owners.map(owner => {
                const ownerGroups = groups.filter(g => g.owner_type === owner);
                if (ownerGroups.length === 0) return null;
                const ownerTotal = owner === 'HOLDING' ? data?.holding_total : data?.company_total;
                return (
                  <section key={owner} className="rounded-lg border border-line overflow-hidden bg-surface">
                    <div className="flex items-baseline gap-2 px-3 py-2 border-b border-line">
                      <IconText className="text-sm font-medium flex-1" startIcon={<OwnerIcon owner={owner} />}>
                        {t(`accounting.reconcile.owner_${owner}`)}
                      </IconText>
                      <span className="text-base font-semibold tabular-nums">{fmtCurrency(ownerTotal ?? 0)}</span>
                    </div>
                    {/* Column heads — the same cells as GroupRow */}
                    <div className="flex items-baseline gap-3 pl-9 pr-3 py-1.5 text-xs text-subtle bg-bg border-b border-line-subtle">
                      <span className="flex-1 min-w-0">{t('accounting.reconcile.group')}</span>
                      <span className={FIG_COL}>{t('accounting.reconcile.sales')}</span>
                      <span className={FIG_COL}>{t('accounting.reconcile.refund')}</span>
                      <span className={FIG_COL}>{t('accounting.reconcile.net')}</span>
                    </div>
                    <div className="bg-bg divide-y divide-line-subtle">
                      {ownerGroups.map(g => {
                        const key = groupKey(g.subgroup, g.from_slip);
                        return (
                          <GroupRow
                            key={key}
                            group={g}
                            rows={rowsBySubgroup.get(key) ?? []}
                            open={!closedGroups.has(key)}
                            onToggle={() => toggleGroup(key)}
                            t={t}
                          />
                        );
                      })}
                    </div>
                  </section>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

/* One subgroup: folded header (name · count · ขาย/คืน/สุทธิ), expand → its rows. */
function GroupRow({
  group, rows, open, onToggle, t,
}: {
  group: ReconcileItemGroup;
  rows: ReconcileItemRow[];
  open: boolean;
  onToggle: () => void;
  t: ReturnType<typeof useTranslation>['t'];
}) {
  const baseLabel = t(`accounting.reconcile.subgroup.${group.subgroup}`, { defaultValue: group.name_th });
  // HOLDING_INSTALLMENT arrives as two groups; suffix the channel so the closer sees
  // "ค่างวด (หน้าร้าน)" vs "ค่างวด (หลังร้าน)". Other buckets (from_slip null) keep the plain name.
  const label = group.from_slip === null
    ? baseLabel
    : `${baseLabel} ${t(group.from_slip ? 'accounting.reconcile.channelBackSuffix' : 'accounting.reconcile.channelFrontSuffix')}`;
  const [page, setPage] = useState(1);
  const totalPages = Math.ceil(rows.length / ROWS_PER_PAGE);
  useEffect(() => { if (!open) setPage(1); }, [open]);
  const pageRows = rows.slice((page - 1) * ROWS_PER_PAGE, page * ROWS_PER_PAGE);
  return (
    <div>
      {/* Only the leading chevron is interactive; the row body is not hoverable. */}
      <div className="flex items-center pr-3 min-h-10">
        <span className="w-9 shrink-0 flex items-center justify-center">
          <Button
            size="sm"
            variant="ghost"
            className="btn-icon-sm"
            startIcon={open ? <ChevronDown /> : <ChevronRight />}
            onClick={onToggle}
            aria-label={t('accounting.reconcile.expand', { defaultValue: 'Expand' })}
          />
        </span>
        <span className="flex-1 min-w-0 flex items-baseline gap-3 text-small">
          <span className="flex-1 min-w-0 flex items-baseline gap-2">
            <span className="font-medium truncate">{label}</span>
            <span className="text-xs text-subtle shrink-0">{group.count} {t('accounting.reconcile.items')}</span>
          </span>
          <span className={FIG_COL}>{fmtCurrency(group.sales)}</span>
          <span className={`${FIG_COL} ${group.refund !== 0 ? 'text-warning-fg' : 'text-subtle'}`}>
            {group.refund === 0 ? '—' : fmtCurrency(group.refund)}
          </span>
          <span className={`${FIG_COL} font-semibold`}>{fmtCurrency(group.total)}</span>
        </span>
      </div>

      {/* The bills of the group: small, their amount under the สุทธิ column. */}
      {open && rows.length > 0 && (
        <div className="pb-1.5">
          {pageRows.map(r => (
            <div key={r.line_id} className="flex items-baseline gap-2 pl-9 pr-3 py-1 text-xs">
              <span className="text-subtle shrink-0 tabular-nums whitespace-nowrap w-32">
                <DateTime value={r.bill_created_at} />
              </span>
              <EntityCodeLink
                to={`/admin/accounting/bills/${r.bill_id}`}
                code={r.bill_code}
                className="shrink-0"
              />
              <span className="flex-1 min-w-0 truncate text-subtle">
                {r.customer_name?.trim() && <>{r.customer_name} · </>}
                {r.charge_name_th || r.charge_type}
              </span>
              {!r.is_remittable && (
                <Badge color="warning" size="xs" className="shrink-0">{t('accounting.reconcile.notCounted')}</Badge>
              )}
              <span className={`shrink-0 tabular-nums ${r.remit_amount < 0 ? 'text-danger-fg' : ''}`}>
                {fmtCurrency(r.remit_amount)}
              </span>
            </div>
          ))}
          <MiniPager page={page} totalPages={totalPages} onPage={setPage} />
        </div>
      )}
    </div>
  );
}

/** The figure columns of the table: ขาย / คืน / สุทธิ, one width so heads and rows line up. */
const FIG_COL = 'w-24 shrink-0 text-right tabular-nums';

function OwnerIcon({ owner }: { owner: OwnerType }) {
  return owner === 'HOLDING'
    ? <Truck className="text-primary-fg" />
    : <Building2 className="text-secondary-fg" />;
}
