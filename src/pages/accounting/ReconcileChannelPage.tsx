import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import {
  MobileHeader, Badge, InputDateRangePicker, Button, IconText,
} from 'tsp-form';
import {
  ArrowRightFromLine, Keyboard, ChevronRight, ChevronDown, Banknote, Landmark, Building2, Wallet, FileSpreadsheet, Loader2, Receipt, Image as ImageIcon, XCircle,
} from 'lucide-react';
import { apiClient } from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { DateTime } from '../../components/DateTime';
import { MediaLightbox } from '../../components/MediaLightbox';
import { FilterBar, type FilterBarItem } from '../../components/FilterBar';
import {
  fmtCurrency, toLocalDateStr, parseLocalDate, makeDateRangePickerFormat,
} from '../../lib/format';
import type { Branch, ReconcileChannelResult, ReconcileChannelPayment } from './accountingTypes';
import { exportReconcileChannel } from './dayCloseExport';
import { MiniPager } from './MiniPager';
import { useReconcileBranchScope, useReconcileDateRange, branchRpcParams, type BranchScope } from './useReconcileBranchScope';
import { BranchScopeSelect } from './BranchScopeSelect';
import { BranchBreakdownStrip } from './BranchBreakdownStrip';
import { translateApiError } from '../../lib/apiErrors';
import { BankAccountInline } from '../../components/BankAccountLine';
import { MoneyBox, MoneyItem, MoneyLine, MoneyParts } from '../../components/MoneySheet';

type Channel = 'CASH' | 'TRANSFER' | 'HOLDING_BUDGET' | 'WALLET';

const SLIPS_PER_PAGE = 10;

function defaultRange() {
  const today = new Date();
  const to = toLocalDateStr(today);
  const fromD = new Date(today);
  fromD.setDate(fromD.getDate() - 6);
  return { from: toLocalDateStr(fromD), to };
}

export function ReconcileChannelPage() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const isBranchUser = ['BRANCH_STAFF', 'BRANCH_MANAGER'].includes(user?.role_code ?? '');
  const userBranchId = isBranchUser && user?.branch_id ? String(user.branch_id) : '';

  const initial = defaultRange();
  const [, setSearchParams] = useSearchParams();
  // Shared with ① ยอดนำส่ง — the two pages must always read the same branch set
  // so ①total_amount and ②remit_total stay comparable.
  const fallbackScope: BranchScope = userBranchId
    ? { mode: 'SET', branchIds: [Number(userBranchId)] }
    : { mode: 'ALL' };
  const { scope, setScope } = useReconcileBranchScope(fallbackScope);
  const { from: fromDate, to: toDate } = useReconcileDateRange(initial);

  const [isTypingRange, setIsTypingRange] = useState(false);
  const [expanded, setExpanded] = useState<Set<Channel>>(new Set());
  const [exporting, setExporting] = useState(false);
  const [slipOnly, setSlipOnly] = useState(false);
  // Slip image lightbox (private key → presigned via useMediaUrl inside).
  const [slipImageKey, setSlipImageKey] = useState<string | null>(null);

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

  const scopedBranches = scope.mode === 'SET'
    ? branches.filter(b => scope.branchIds.includes(b.id))
    : branches;
  // Company comes from the JWT; picked branches only narrow within it. RLS still
  // scopes the RPC to what the user may see.
  const companyId = user?.company_id ?? scopedBranches[0]?.company_id ?? null;

  const branchParams = branchRpcParams(scope);
  const { data, isFetching, error } = useQuery({
    queryKey: ['accounting', 'reconcile-channel', branchParams.p_branch_ids?.join(',') ?? 'all', companyId, fromDate, toDate],
    queryFn: () => apiClient.rpc<ReconcileChannelResult>('fn_reconcile_by_channel', {
      p_company_id: companyId,
      ...branchParams,
      p_date_from: fromDate,
      p_date_to: toDate,
    }),
    enabled: !!companyId,
    placeholderData: keepPreviousData,
  });
  const errorMessage = error ? translateApiError(error, t) : null;

  // by_branch[] here carries no branch_name (unlike ①'s) — join the names from
  // the branch list. `physical` is the per-branch figure that matters on ②:
  // the cash+transfer the branch has to count.
  const branchNameById = useMemo(
    () => new Map(branches.map(b => [b.id, b.name])),
    [branches],
  );
  // Carry the per-branch problem signals too — a closer scanning 30 branches
  // needs to see which ones are short/over or owe a wallet settlement, not just
  // who has the biggest till.
  const branchBreakdown = (data?.by_branch ?? []).map(b => ({
    branchId: b.branch_id,
    name: branchNameById.get(b.branch_id) ?? String(b.branch_id),
    amount: b.physical,
    shortage: b.shortage,
    overage: b.overage,
    walletAction: b.wallet_action,
    walletActionAmount: b.wallet_action_amount,
  }));

  const summary = data?.summary;
  // "เฉพาะจากสลิป" filters the expandable payment lists (client-side — payments[]
  // arrives un-paginated). The channel totals above stay unchanged.
  const shownPayments = useMemo(
    () => slipOnly ? (data?.payments ?? []).filter(p => p.from_slip_submission) : (data?.payments ?? []),
    [data?.payments, slipOnly],
  );
  const paymentsByMethod = useMemo(() => {
    const m = new Map<string, ReconcileChannelPayment[]>();
    for (const p of shownPayments) {
      const arr = m.get(p.method) ?? [];
      arr.push(p);
      m.set(p.method, arr);
    }
    return m;
  }, [shownPayments]);
  const hasSlipPayments = (summary?.slip_payment_count ?? 0) > 0;

  // Holding-budget (คืนเงินเจรจา) net, from the backend: closed days from the
  // day_close snapshot, open days live (fn_reconcile_by_channel, mig 875).
  const holdingBudgetNet = summary?.net_holding_budget ?? 0;

  const toggle = (c: Channel) => setExpanded(prev => {
    const next = new Set(prev);
    next.has(c) ? next.delete(c) : next.add(c);
    return next;
  });

  const handleExport = async () => {
    if (!summary) return;
    setExporting(true);
    try {
      const branchLabel = scope.mode === 'ALL'
        ? 'all'
        : scopedBranches.map(b => b.name).join('-') || scope.branchIds.join('-');
      // Export what's on screen — respects the "เฉพาะจากสลิป" filter.
      await exportReconcileChannel(
        summary,
        shownPayments,
        t,
        `moneycheck_${branchLabel}_${fromDate}_${toDate}`,
      );
    } finally {
      setExporting(false);
    }
  };
  const canExport = !!summary && !exporting;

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
  const slipToggleNode: ReactNode = (
    <Button
      size="sm"
      variant={slipOnly ? undefined : 'outline'}
      color={slipOnly ? 'primary' : undefined}
      startIcon={<Receipt size={14} />}
      onClick={() => setSlipOnly(v => !v)}
    >
      {t('accounting.reconcile.slipOnly', { defaultValue: 'From slip only' })}
    </Button>
  );
  const filterItems: FilterBarItem[] = [
    { key: 'date', width: 260, node: dateFilter, priority: 20 },
    { key: 'branch', width: 240, node: branchNode, priority: 10 },
    ...(hasSlipPayments ? [{ key: 'slip', width: 150, node: slipToggleNode, priority: 8 }] : []),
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
          {t('accounting.reconcile.channelTitle')}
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
          <h1 className="heading-2 shrink-0">{t('accounting.reconcile.channelTitle')}</h1>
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

        {/* Per-branch split (by_branch[]) — only when the scope spans >1 branch */}
        <BranchBreakdownStrip
          entries={branchBreakdown}
          label={t('accounting.reconcile.mustCount')}
          total={summary?.physical}
        />

        <div className={`flex-1 min-h-0 overflow-auto better-scroll ${isFetching ? 'opacity-60 transition-opacity' : 'transition-opacity'}`}>
          {errorMessage && (
            <div className="m-4 alert alert-danger">
              <XCircle size={16} />
              <span>{errorMessage}</span>
            </div>
          )}
          {!errorMessage && summary && (
            <div className="max-w-3xl mx-auto p-4 flex flex-col gap-4">
              {/* The money the branch counts: cash + transfer, the backend's `physical` in
                  the header. Same box as ยอดนำส่ง's owner boxes. */}
              <section className="rounded-lg border border-line overflow-hidden bg-surface" data-testid="reconcile-must-count">
                <div className="flex items-baseline gap-2 px-3 py-2 border-b border-line">
                  <span className="text-sm font-medium flex-1">{t('accounting.reconcile.mustCount')}</span>
                  <span className="text-base font-semibold tabular-nums">{fmtCurrency(summary.physical)}</span>
                </div>
                {/* Column heads — the same cells as ChannelRow */}
                <div className="flex items-baseline gap-3 pl-9 pr-3 py-1.5 text-xs text-subtle bg-bg border-b border-line-subtle">
                  <span className="flex-1 min-w-0" />
                  <span className={FIG_COL}>{t('accounting.reconcile.system')}</span>
                  <span className={FIG_COL}>{t('accounting.reconcile.counted')}</span>
                  <span className={FIG_COL}>{t('accounting.reconcile.diff')}</span>
                  <span className={VERDICT_COL}>{t('accounting.reconcile.shortOver')}</span>
                </div>
                <div className="bg-bg divide-y divide-line-subtle">
                  <ChannelRow
                    icon={<Banknote className="text-success-fg" />}
                    label={t('accounting.reconcile.cash')}
                    net={summary.net_cash}
                    counted={summary.counted_cash}
                    diff={summary.diff_cash}
                    shortage={summary.cash_shortage}
                    overage={summary.cash_overage}
                    open={expanded.has('CASH')}
                    onToggle={() => toggle('CASH')}
                    payments={paymentsByMethod.get('CASH') ?? []}
                    onViewSlip={setSlipImageKey}
                  />
                  <ChannelRow
                    icon={<Landmark className="text-primary-fg" />}
                    label={t('accounting.reconcile.transfer')}
                    net={summary.net_transfer}
                    counted={summary.counted_transfer}
                    diff={summary.diff_transfer}
                    shortage={summary.transfer_shortage}
                    overage={summary.transfer_overage}
                    open={expanded.has('TRANSFER')}
                    onToggle={() => toggle('TRANSFER')}
                    payments={paymentsByMethod.get('TRANSFER') ?? []}
                    onViewSlip={setSlipImageKey}
                    parts={
                      // How net_transfer arrived: front-store vs back-office (slip-checked).
                      // Both are already inside net_transfer; a bracket, like MoneyParts.
                      <>
                        <PartRow
                          label={t('accounting.reconcile.transferFront')}
                          value={summary.transfer_front_total}
                          // mig 1014 — the gross split only on days with a refund.
                          sub={summary.transfer_front_refund !== 0 ? t('accounting.reconcile.transferFrontDetail', {
                            received: fmtCurrency(summary.transfer_front_in),
                            refunded: fmtCurrency(summary.transfer_front_refund),
                          }) : undefined}
                        />
                        <PartRow
                          label={t('accounting.reconcile.transferBack')}
                          value={summary.slip_payment_total}
                          sub={summary.slip_reversed_total !== 0 ? t('accounting.reconcile.transferBackDetail', {
                            count: summary.slip_payment_count,
                            reversed: fmtCurrency(Math.abs(summary.slip_reversed_total)),
                            net: fmtCurrency(summary.slip_payment_total),
                          }) : undefined}
                        />
                      </>
                    }
                  />
                </div>
              </section>

              {/* งบ holding — holding-refund payouts (mig 714). Shown only when there's
                  activity; not counted, not in `physical`, so it's its own box. */}
              {holdingBudgetNet !== 0 && (
                <section className="rounded-lg border border-line overflow-hidden bg-surface">
                  <div className="flex items-baseline gap-2 px-3 py-2 border-b border-line">
                    <IconText className="text-sm font-medium" startIcon={<Building2 className="text-secondary-fg" />}>
                      {t('accounting.reconcile.holdingBudget')}
                    </IconText>
                    <span className="text-xs text-subtle flex-1">{t('accounting.reconcile.holdingBudgetNote')}</span>
                    <span className="text-base font-semibold tabular-nums">{fmtCurrency(holdingBudgetNet)}</span>
                  </div>
                  <div className="bg-bg">
                    <ChannelRow
                      icon={null}
                      label={t('accounting.reconcile.holdingBudget')}
                      net={holdingBudgetNet}
                      counted={null}
                      diff={null}
                      shortage={0}
                      overage={0}
                      readOnly
                      open={expanded.has('HOLDING_BUDGET')}
                      onToggle={() => toggle('HOLDING_BUDGET')}
                      payments={paymentsByMethod.get('HOLDING_BUDGET') ?? []}
                      onViewSlip={setSlipImageKey}
                    />
                  </div>
                </section>
              )}

              {/* Wallet — in/usage/cashout/net + what the branch must do about it (mig 488).
                  Not a till count: a MoneyBox. */}
              <MoneyBox
                testId="reconcile-wallet"
                title={
                  <span className="flex items-baseline gap-2 flex-wrap">
                    <IconText startIcon={<Wallet className="text-secondary-fg" />}>{t('accounting.reconcile.wallet')}</IconText>
                    {summary.wallet_action !== 'NONE' && (
                      <Badge size="xs" color={summary.wallet_action === 'WITHDRAW_FROM_COMPANY' ? 'warning' : 'success'}>
                        {t(`accounting.reconcile.walletAction_${summary.wallet_action}`, {
                          amount: fmtCurrency(summary.wallet_action_amount),
                        })}
                      </Badge>
                    )}
                  </span>
                }
              >
                {/* The net, then the steps that give it in a bracket (MoneyParts). Usage and
                    cash-out arrive as positive amounts going out: shown with a minus. */}
                <MoneyItem>
                  <MoneyLine strong label={t('accounting.reconcile.walletNet')} value={summary.wallet_net} signed />
                  <MoneyParts>
                    <MoneyLine part label={t('accounting.reconcile.walletIn')} value={summary.wallet_in} signed />
                    <MoneyLine part label={t('accounting.reconcile.walletUsage')} value={summary.wallet_usage ? -summary.wallet_usage : 0} />
                    <MoneyLine part label={t('accounting.reconcile.walletCashout')} value={summary.wallet_cashout ? -summary.wallet_cashout : 0} />
                  </MoneyParts>
                </MoneyItem>
              </MoneyBox>

              {/* Remit total (= ยอดนำส่ง's total) */}
              <div className="flex items-baseline gap-2 px-3 py-2.5 rounded-lg border border-line bg-surface">
                <span className="text-sm font-medium flex-1">{t('accounting.reconcile.totalRemit')}</span>
                <span className="text-lg font-semibold tabular-nums text-primary-fg">{fmtCurrency(summary.remit_total)}</span>
              </div>

              {(summary.diff_cash === null || summary.diff_transfer === null) && (
                <div className="text-center text-xs text-subtle">
                  {t('accounting.reconcile.notClosedYet')}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      <MediaLightbox
        open={slipImageKey !== null}
        onClose={() => setSlipImageKey(null)}
        mediaKey={slipImageKey}
        alt={t('accounting.reconcile.slipImageAlt', { defaultValue: 'Payment slip' })}
      />
    </>
  );
}

/** The figure columns: ระบบ / นับได้ / ต่าง, one width so heads and rows line up. */
const FIG_COL = 'w-24 shrink-0 text-right tabular-nums';
/** The verdict column (ขาด / เกิน): a Badge, so it reads as a state, not a fourth figure. */
const VERDICT_COL = 'w-28 shrink-0 flex justify-end';

/** One part of a channel line inside its bracket: small, its figure under ระบบ. */
function PartRow({ label, value, sub }: { label: string; value: number; sub?: string }) {
  return (
    <div className="flex items-baseline gap-3 pl-3 pr-3 py-1 text-xs">
      <span className="flex-1 min-w-0">
        <span className="text-subtle">{label}</span>
        {sub && <span className="block text-subtle mt-0.5">{sub}</span>}
      </span>
      <span className={FIG_COL}>{fmtCurrency(value)}</span>
      <span className="w-24 shrink-0" />
      <span className="w-24 shrink-0" />
      <span className="w-28 shrink-0" />
    </div>
  );
}

function ChannelRow({
  icon, label, net, counted, diff, shortage, overage, open, onToggle, payments, onViewSlip,
  readOnly = false, parts,
}: {
  icon: ReactNode;
  label: string;
  net: number;
  counted: number | null;
  diff: number | null;
  shortage: number;
  overage: number;
  open: boolean;
  onToggle: () => void;
  payments: ReconcileChannelPayment[];
  onViewSlip: (key: string) => void;
  // readOnly = a shown-not-counted channel (งบ holding): blanks the
  // counted/diff/short-over columns — no till count, no shortage/overage.
  readOnly?: boolean;
  /** The channel's parts, shown in a bracket under it. */
  parts?: ReactNode;
}) {
  const { t } = useTranslation();
  const hasSlips = payments.length > 0;
  // 4 states (§89): counted === null → รอนับ; shortage=overage=0 → ตรง;
  // else ขาด / เกิน with the amount. Use counted, not the value, to detect
  // "uncounted" — the range summary COALESCEs shortage to 0 even then.
  const uncounted = counted === null;
  const [page, setPage] = useState(1);
  const totalPages = Math.ceil(payments.length / SLIPS_PER_PAGE);
  useEffect(() => { if (!open) setPage(1); }, [open]);
  const pageSlips = payments.slice((page - 1) * SLIPS_PER_PAGE, page * SLIPS_PER_PAGE);
  return (
    <div>
      <div className="flex items-center pr-3 min-h-10">
        <span className="w-9 shrink-0 flex items-center justify-center">
          <Button
            size="sm"
            variant="ghost"
            className="btn-icon-sm"
            startIcon={open ? <ChevronDown /> : <ChevronRight />}
            onClick={onToggle}
            disabled={!hasSlips}
            aria-label={t('accounting.reconcile.expand', { defaultValue: 'Expand' })}
          />
        </span>
        <span className="flex-1 min-w-0 flex items-baseline gap-3 text-small">
          <span className="flex-1 min-w-0 flex items-baseline gap-2">
            {icon
              ? <IconText truncate className="font-medium" startIcon={icon}>{label}</IconText>
              : <span className="font-medium truncate">{label}</span>}
            {hasSlips && <span className="text-xs text-subtle shrink-0">{payments.length} {t('accounting.reconcile.slips')}</span>}
          </span>
          <span className={`${FIG_COL} font-semibold`}>{fmtCurrency(net)}</span>
          {readOnly ? (
            <>
              <span className="w-24 shrink-0" />
              <span className="w-24 shrink-0" />
              <span className="w-28 shrink-0" />
            </>
          ) : (
            <>
              <span className={`${FIG_COL} ${counted === null ? 'text-subtle' : ''}`}>
                {counted === null ? '—' : fmtCurrency(counted)}
              </span>
              <span className={`${FIG_COL} ${diff ? (diff < 0 ? 'text-danger-fg' : 'text-warning-fg') : 'text-subtle'}`}>
                {diff === null ? '—' : fmtCurrency(diff)}
              </span>
              <span className={VERDICT_COL}>
                {uncounted ? (
                  <Badge size="xs">{t('accounting.reconcile.pendingCount')}</Badge>
                ) : shortage > 0 ? (
                  <Badge size="xs" color="danger">{t('accounting.reconcile.shortage')} {fmtCurrency(shortage)}</Badge>
                ) : overage > 0 ? (
                  <Badge size="xs" color="warning">{t('accounting.reconcile.overage')} {fmtCurrency(overage)}</Badge>
                ) : (
                  <Badge size="xs" color="success">{t('accounting.reconcile.matched')}</Badge>
                )}
              </span>
            </>
          )}
        </span>
      </div>

      {parts && (
        <div className="ml-9 mb-1.5 border-l-2 border-line-subtle flex flex-col">{parts}</div>
      )}

      {/* The payments of the channel: small, their amount under the ระบบ column. */}
      {open && hasSlips && (
        <div className="pb-1.5">
          {pageSlips.map(p => (
            <div key={p.payment_id} className="flex items-baseline gap-3 pl-9 pr-3 py-1 text-xs">
              <span className="flex-1 min-w-0 flex flex-col">
                <span className="flex items-baseline gap-1.5 min-w-0 flex-wrap">
                  <span className="entity-code truncate">{p.code}</span>
                  {p.is_reversal && <Badge color="danger" size="xs">{t('accounting.reconcile.refund')}</Badge>}
                  {p.from_slip_submission && (
                    <Badge color="info" size="xs" startIcon={<Receipt />}>
                      {p.submission_code ?? t('accounting.reconcile.fromSlip', { defaultValue: 'From slip' })}
                    </Badge>
                  )}
                  {p.from_slip_submission && p.slip_key && (
                    <button
                      type="button"
                      onClick={() => onViewSlip(p.slip_key!)}
                      className="text-primary-fg hover:underline bg-transparent border-none p-0 cursor-pointer"
                    >
                      <IconText startIcon={<ImageIcon />}>{t('accounting.reconcile.viewSlip', { defaultValue: 'View slip' })}</IconText>
                    </button>
                  )}
                </span>
                <span className="text-subtle truncate">
                  {p.bank_name && <><BankAccountInline account={p} size={14} /> · </>}
                  {p.payer_name && <>{p.payer_name} · </>}
                  <DateTime value={p.created_at} showTime={true} />
                </span>
              </span>
              <span className={`${FIG_COL} ${p.amount < 0 ? 'text-danger-fg' : ''}`}>
                {fmtCurrency(p.amount)}
              </span>
              <span className="w-24 shrink-0" />
              <span className="w-24 shrink-0" />
              <span className="w-28 shrink-0" />
            </div>
          ))}
          <MiniPager page={page} totalPages={totalPages} onPage={setPage} />
        </div>
      )}
    </div>
  );
}
