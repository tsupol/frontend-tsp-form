import { useCallback, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import {
  MobileHeader, Select, Badge, Button, InputDateRangePicker, IconText,
} from 'tsp-form';
import {
  ArrowRightFromLine, Keyboard, FileSpreadsheet, Loader2, Repeat, Flag,
  Landmark, Smartphone, User, Receipt, Image as ImageIcon,
} from 'lucide-react';
import { ApiError, apiClient } from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { DateTime } from '../../components/DateTime';
import { EntityCodeLink } from '../../components/EntityCodeLink';
import { MediaLightbox } from '../../components/MediaLightbox';
import { FilterBar, type FilterBarItem } from '../../components/FilterBar';
import {
  fmtCurrency, formatTel, toLocalDateStr, parseLocalDate, makeDateRangePickerFormat,
} from '../../lib/format';
import type { Branch, InstallmentCheckResult, InstallmentCheckRow } from './accountingTypes';
import { exportInstallmentCheck } from './dayCloseExport';

// Toggleable channels. Transfer is split into front-store vs back-office (slip) —
// both are method=TRANSFER to the RPC; the split is decided client-side on
// from_slip_submission (spec: never guess from slip_media_id). The other codes map
// 1:1 to payment methods. Order matters — it's how the toggle chips render.
const CHANNEL_OPTIONS = ['TRANSFER_FRONT', 'TRANSFER_BACK', 'CASH', 'SAVING_WALLET', 'CREDIT_WALLET', 'INSURANCE_WALLET'] as const;
const DEFAULT_CHANNELS = ['TRANSFER_FRONT', 'TRANSFER_BACK'];

// A selected channel → the RPC payment method it needs fetched. Both transfer
// sides need TRANSFER; the front/back distinction is applied client-side.
const channelToMethod = (channel: string): string =>
  channel === 'TRANSFER_FRONT' || channel === 'TRANSFER_BACK' ? 'TRANSFER' : channel;

// Format installment_nos into a chip label: single → "งวด 3", contiguous run →
// "งวด 1–12", gaps → "งวด 1, 3, 5".
function fmtInstallmentNos(nos: number[], t: ReturnType<typeof useTranslation>['t']): string {
  if (!nos || nos.length === 0) return '';
  if (nos.length === 1) return t('accounting.installmentCheck.installmentNo_one', { list: nos[0] });
  const contiguous = nos.every((v, i) => i === 0 || v === nos[i - 1] + 1);
  return contiguous
    ? t('accounting.installmentCheck.installmentNo_range', { from: nos[0], to: nos[nos.length - 1] })
    : t('accounting.installmentCheck.installmentNo_list', { list: nos.join(', ') });
}

function todayStr() {
  return toLocalDateStr(new Date());
}

export function InstallmentCheckPage() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const isBranchUser = ['BRANCH_STAFF', 'BRANCH_MANAGER'].includes(user?.role_code ?? '');
  const userBranchId = isBranchUser && user?.branch_id ? String(user.branch_id) : '';

  const [searchParams, setSearchParams] = useSearchParams();
  const branchId = searchParams.get('branch_id') ?? (isBranchUser ? userBranchId : '__ALL__');
  const fromParam = searchParams.get('from');
  const toParam = searchParams.get('to');
  const fromDate = fromParam === null ? todayStr() : fromParam;
  const toDate = toParam === null ? todayStr() : toParam;
  // channels: absent param = default (both transfer sides); "__ALL__" = every channel;
  // otherwise a comma list of selected channel codes (front/back are UI-only).
  const methodsParam = searchParams.get('methods');
  const selectedChannels: string[] | null = methodsParam === null
    ? DEFAULT_CHANNELS
    : methodsParam === '__ALL__'
      ? null
      : methodsParam.split(',').filter(Boolean);
  // The RPC fetches by payment method — dedup the channel→method mapping. null = all.
  const selectedMethods: string[] | null = selectedChannels === null
    ? null
    : [...new Set(selectedChannels.map(channelToMethod))];

  const [isTypingRange, setIsTypingRange] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [slipImageKey, setSlipImageKey] = useState<string | null>(null);

  const pendingPatchRef = useRef<Record<string, string> | null>(null);
  const updateFilters = useCallback((patch: Record<string, string>) => {
    if (pendingPatchRef.current) {
      Object.assign(pendingPatchRef.current, patch);
      return;
    }
    pendingPatchRef.current = { ...patch };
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

  const selectedBranch = branches.find(b => String(b.id) === branchId);
  const allBranches = branchId === '__ALL__';
  // Company comes from the selected branch, or the user's own company (JWT) for
  // "all branches" — or for a branch id not in the visible list (a hand-crafted
  // ?branch_id=X for a branch the user can't see). The RPC re-scopes by role and
  // returns FORBIDDEN in that last case, which we surface below.
  const companyId = selectedBranch?.company_id ?? user?.company_id ?? null;

  const { data, isFetching, error } = useQuery({
    queryKey: ['accounting', 'installment-check', branchId, companyId, fromDate, toDate, methodsParam],
    queryFn: () => apiClient.rpc<InstallmentCheckResult>('fn_installment_check', {
      p_company_id: companyId,
      p_branch_id: allBranches ? null : (branchId ? Number(branchId) : null),
      p_date_from: fromDate,
      p_date_to: toDate,
      p_methods: selectedMethods,
    }),
    enabled: !!branchId && !!companyId,
    placeholderData: keepPreviousData,
    retry: false,
  });

  const isForbidden = error instanceof ApiError && error.message === 'AUTH.AUTH.FORBIDDEN';

  const channelOn = (c: string) => selectedChannels === null || selectedChannels.includes(c);
  // Whether a fetched row survives the channel filter. Only TRANSFER needs the
  // client-side front/back split (from_slip_submission); all other methods pass
  // through once their channel is on (the RPC already scoped them).
  const rowInSelectedChannel = (r: InstallmentCheckRow): boolean => {
    if (selectedChannels === null) return true;
    if (r.method === 'TRANSFER') {
      return r.from_slip_submission ? channelOn('TRANSFER_BACK') : channelOn('TRANSFER_FRONT');
    }
    return channelOn(r.method);
  };
  const rows = (data?.rows ?? []).filter(rowInSelectedChannel);

  // The RPC's own totals whenever the front/back transfer split drops nothing.
  // Only when it does (one transfer channel on, the other off) is there no
  // server figure for what is left, and the shown rows are added up instead.
  const splitDropsRows = !!data && rows.length !== data.rows.length;
  const countedRows = rows.filter(r => !r.is_reversed);
  const countedTotal = splitDropsRows || !data
    ? countedRows.reduce((s, r) => s + r.amount, 0)
    : data.total_amount;
  const reversedRows = rows.filter(r => r.is_reversed);
  const reversedTotal = splitDropsRows || !data
    ? reversedRows.reduce((s, r) => s + r.amount, 0)
    : data.reversed_total;

  const toggleChannel = (c: string) => {
    const current = selectedChannels ?? [...CHANNEL_OPTIONS];
    const next = current.includes(c) ? current.filter(x => x !== c) : [...current, c];
    // Empty selection is meaningless — fall back to the default.
    updateFilters({ methods: next.length ? next.join(',') : DEFAULT_CHANNELS.join(',') });
  };
  const setAllChannels = () => updateFilters({ methods: '__ALL__' });

  const handleExport = async () => {
    if (!data || rows.length === 0) return;
    setExporting(true);
    try {
      const branchLabel = selectedBranch?.name ?? (allBranches ? t('accounting.installmentCheck.allBranches') : branchId);
      // Pass the counted (reversal-excluded) total so Excel's header matches the
      // on-screen figure under the current front/back filter.
      await exportInstallmentCheck(
        rows,
        data.by_method,
        countedTotal,
        t,
        `${t('accounting.installmentCheck.title')}_${branchLabel}_${fromDate}_${toDate}`,
      );
    } finally {
      setExporting(false);
    }
  };
  const canExport = rows.length > 0 && !exporting;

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
    <Select
      value={branchId || null}
      onChange={(v) => updateFilters({ branch_id: (v as string) ?? '' })}
      placeholder={t('accounting.reconcile.pickBranch')}
      options={[
        ...(isBranchUser ? [] : [{ label: t('accounting.installmentCheck.allBranches'), value: '__ALL__' }]),
        ...branches.map(b => ({ label: b.name, value: String(b.id) })),
      ]}
      size="sm"
      showChevron
      clearable={false}
      disabled={isBranchUser}
    />
  );
  const filterItems: FilterBarItem[] = [
    { key: 'date', width: 260, node: dateFilter, priority: 20 },
    ...(isBranchUser ? [] : [{ key: 'branch', width: 200, node: branchNode, priority: 10 }]),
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
          {t('accounting.installmentCheck.title')}
        </div>
        <div className="mobile-header-end w-nav flex items-center justify-center">
          <Button
            size="sm"
            variant="ghost"
            className="btn-icon-sm"
            startIcon={exporting ? <Loader2 size={16} className="animate-spin" /> : <FileSpreadsheet size={16} />}
            onClick={handleExport}
            disabled={!canExport}
            aria-label={t('accounting.installmentCheck.export')}
          />
        </div>
      </MobileHeader>

      <div className="flex flex-col h-dvh">
        <div className="flex-none px-4 py-2.5 border-b border-line items-center gap-4 max-md:hidden flex">
          <h1 className="heading-2 shrink-0">{t('accounting.installmentCheck.title')}</h1>
          <Button
            size="sm"
            variant="outline"
            className="ml-auto"
            startIcon={exporting ? <Loader2 size={16} className="animate-spin" /> : <FileSpreadsheet size={16} />}
            onClick={handleExport}
            disabled={!canExport}
          >
            {exporting ? t('accounting.installmentCheck.exporting') : t('accounting.installmentCheck.export')}
          </Button>
        </div>

        <FilterBar
          className="flex-none p-2 border-b border-line"
          items={filterItems}
          activeCount={0}
        />

        {/* Channel toggles — Buttons, like ตรวจเงิน's "from slip only" toggle */}
        <div className="flex-none flex items-center gap-1.5 flex-wrap px-3 py-2 border-b border-line">
          <span className="text-xs text-subtle shrink-0 mr-0.5">{t('accounting.installmentCheck.channels')}</span>
          {CHANNEL_OPTIONS.map(c => (
            <Button
              key={c}
              size="xs"
              variant={channelOn(c) ? undefined : 'outline'}
              color={channelOn(c) ? 'primary' : undefined}
              onClick={() => toggleChannel(c)}
            >
              {c === 'TRANSFER_FRONT' || c === 'TRANSFER_BACK'
                ? t(`accounting.installmentCheck.channel_${c}`)
                : t(`paymentMethod.${c}`)}
            </Button>
          ))}
          <Button
            size="xs"
            variant={selectedChannels === null ? undefined : 'outline'}
            color={selectedChannels === null ? 'primary' : undefined}
            onClick={setAllChannels}
          >
            {t('accounting.installmentCheck.allChannels')}
          </Button>
        </div>

        {/* The counted total on one baseline line, like ยอดนำส่ง — outside the scroll. */}
        {data && rows.length > 0 && (
          <div className="flex-none px-4 py-3 border-b border-line flex flex-wrap items-baseline gap-x-6 gap-y-1 text-sm">
            <span className="text-lg font-semibold tabular-nums text-primary-fg">
              {t('accounting.installmentCheck.countedLabel', { count: countedRows.length, amount: fmtCurrency(countedTotal) })}
            </span>
            <span className="text-subtle">{t('accounting.installmentCheck.totalLabel', { count: rows.length })}</span>
            {reversedRows.length > 0 && (
              <span className="text-danger-fg tabular-nums">
                {t('accounting.installmentCheck.reversedLabel', { count: reversedRows.length, amount: fmtCurrency(reversedTotal) })}
              </span>
            )}
          </div>
        )}

        <div className={`flex-1 min-h-0 overflow-auto better-scroll ${isFetching ? 'opacity-60 transition-opacity' : 'transition-opacity'}`}>
          {isForbidden ? (
            <div className="p-8 text-center text-danger-fg">{t('accounting.installmentCheck.forbidden')}</div>
          ) : !branchId ? (
            <div className="p-8 text-center text-subtle">{t('accounting.reconcile.pickBranch')}</div>
          ) : data && rows.length === 0 ? (
            <div className="p-8 text-center text-subtle">{t('accounting.installmentCheck.empty')}</div>
          ) : data ? (
            <div className="max-w-3xl mx-auto p-4">
              {/* One box of payments, a line between them — the same box as the other pages
                  of the group. Line 1 is 13px with the amount; the rest 12px. */}
              <section className="rounded-lg border border-line overflow-hidden bg-bg divide-y divide-line-subtle">
              {rows.map(r => {
                // Channel label: transfers split front/back on from_slip_submission
                // (spec ④ — never guess from slip_media_id).
                const channelLabel = r.method === 'TRANSFER'
                  ? t(`accounting.installmentCheck.channel_${r.from_slip_submission ? 'TRANSFER_BACK' : 'TRANSFER_FRONT'}`)
                  : t(`paymentMethod.${r.method}`);
                const installmentChip = fmtInstallmentNos(r.installment_nos, t);
                const struck = r.is_reversed ? 'line-through text-subtle' : '';
                // Payment code → payment-list, filtered to this payment (shows voided/reversed there).
                const listParams = new URLSearchParams({ q: r.payment_code, from: fromDate, to: toDate });
                if (!allBranches && branchId) listParams.set('branch_id', branchId);
                return (
                <div key={r.payment_id} className="px-3 py-2.5 flex flex-col gap-1">
                  {/* Line 1 — kind · payment code · badges · amount */}
                  <div className="flex items-baseline gap-2 flex-wrap text-small">
                    <IconText
                      className={r.kind === 'EARLY_PAYOFF' ? 'text-warning-fg' : 'text-subtle'}
                      startIcon={r.kind === 'EARLY_PAYOFF' ? <Flag /> : <Repeat />}
                    />
                    <EntityCodeLink
                      to={`/admin/accounting/payment-list?${listParams.toString()}`}
                      code={r.payment_code}
                      className={struck}
                    />
                    <Badge color={r.kind === 'EARLY_PAYOFF' ? 'warning' : 'secondary'} size="xs">
                      {t(`accounting.installmentCheck.kind_${r.kind}`)}
                    </Badge>
                    {installmentChip && (
                      <Badge color={r.kind === 'EARLY_PAYOFF' ? 'warning' : 'default'} size="xs">
                        {installmentChip}
                      </Badge>
                    )}
                    {r.is_reversed && (
                      <Badge color="danger" size="xs">{t('accounting.installmentCheck.reversed')}</Badge>
                    )}
                    <span className={`ml-auto tabular-nums font-semibold ${struck}`}>
                      {fmtCurrency(r.amount)}
                    </span>
                  </div>
                  <div className="text-xs text-subtle">
                    {channelLabel}
                    {' · '}
                    {r.transfer_at
                      ? <>{t('accounting.installmentCheck.transferredAt')} <DateTime value={r.transfer_at} showTime={true} /></>
                      : <><DateTime value={r.paid_at} showTime={true} /></>}
                    {r.days_early != null && r.days_early > 0 && (
                      <> · {t('accounting.installmentCheck.daysEarly', { count: r.days_early })}</>
                    )}
                  </div>

                  {/* Line 2 — bill · contract · customer (bill + contract link out) */}
                  <div className="flex items-baseline gap-1.5 text-xs text-subtle flex-wrap">
                    <IconText startIcon={<Receipt />} />
                    <EntityCodeLink to={`/admin/accounting/bills/${r.bill_id}`} code={r.bill_code} />
                    <span>·</span>
                    <IconText startIcon={<User />} />
                    <EntityCodeLink to={`/admin/contracts/search/${r.contract_id}`} code={r.contract_code} />
                    <span className="text-fg">{r.customer_name}</span>
                    {r.customer_tel && <span>· {formatTel(r.customer_tel)}</span>}
                  </div>

                  {/* Line 3 — device */}
                  {(r.product_display_name || r.device_serial || r.device_imei) && (
                    <div className="flex items-baseline gap-1.5 text-xs text-subtle flex-wrap">
                      <IconText startIcon={<Smartphone />} />
                      {r.product_display_name && <span className="text-fg">{r.product_display_name}</span>}
                      {r.device_serial && <span>· S/N <span className="font-mono">{r.device_serial}</span></span>}
                      {r.device_imei && <span>· IMEI <span className="font-mono">{r.device_imei}</span></span>}
                      {r.device_external_ref && <span>· ref {r.device_external_ref}</span>}
                    </div>
                  )}

                  {/* Line 4 — transfer origin + slip (transfers only) */}
                  {(r.sender_account_name || r.sender_bank || r.transaction_ref || r.slip_key) && (
                    <div className="flex items-baseline gap-1.5 text-xs text-subtle flex-wrap">
                      <IconText startIcon={<Landmark />} />
                      {(r.sender_account_name || r.sender_bank) && (
                        <span>
                          {t('accounting.installmentCheck.from')}{' '}
                          {r.sender_account_name}{r.sender_bank ? `/${r.sender_bank}` : ''}
                          {r.sender_account_no ? ` ${r.sender_account_no}` : ''}
                        </span>
                      )}
                      {r.transaction_ref && <span>· ref {r.transaction_ref}</span>}
                      {r.slip_key && (
                        <button
                          type="button"
                          onClick={() => setSlipImageKey(r.slip_key)}
                          className="text-primary-fg hover:underline bg-transparent border-none p-0 cursor-pointer ml-1"
                        >
                          <IconText startIcon={<ImageIcon />}>{t('accounting.installmentCheck.viewSlip')}</IconText>
                        </button>
                      )}
                    </div>
                  )}
                </div>
                );
              })}
              </section>
            </div>
          ) : (
            <div className="p-8 text-center text-subtle">{t('accounting.reconcile.pickBranch')}</div>
          )}
        </div>
      </div>

      <MediaLightbox
        open={slipImageKey !== null}
        onClose={() => setSlipImageKey(null)}
        mediaKey={slipImageKey}
        alt={t('accounting.installmentCheck.slipImageAlt')}
      />
    </>
  );
}
