/* ───────────────────────────────────────────────────────────────────────────
 * ตรวจสลิปชนบัญชี — work order 2026-12-02 slip_bank_reconcile_1868.
 *
 * Staff who still keep the old system share the bank account with NNF; when
 * they go down a bank statement they need to know which money already has a
 * slip here. Pick a time window (≤ 31 days) → one row per slip in statement
 * order, the open slip's picture large beside it → compare, tick "matched", write
 * a note. Arrow keys move down the list, Space ticks. Searching by the
 * statement's amount finds a slip by the typed or the read amount; nothing found
 * = the customer has not sent one. The system never pairs anything itself.
 *
 * Every row and number is fn_payment_submission_recon_list's, paged in the
 * database — nothing here filters, searches or re-sorts loaded rows. A tick or a
 * note writes one RPC and puts its answer into the row; no polling.
 * ─────────────────────────────────────────────────────────────────────────── */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import {
  PageNav, PageNavPanel, MobileHeader, DataTable, Badge, Button, Checkbox, IconText, Select, Tooltip,
  InputDateRangePicker, MaskedInput, createDateRangePresets, useSnackbarContext,
} from 'tsp-form';
import { ArrowLeft, Inbox, Keyboard, StickyNote, XCircle } from 'lucide-react';
import { apiClient, ApiError } from '../lib/api';
import { translateApiError } from '../lib/apiErrors';
import { fmtCurrency, makeDateRangePickerFormat, parseLocalDate, toLocalDateStr } from '../lib/format';
import { useAuth } from '../contexts/AuthContext';
import { useNavGuard } from '../contexts/NavGuardContext';
import { DateTime } from '../components/DateTime';
import { SearchInput } from '../components/SearchInput';
import { FilterBar } from '../components/FilterBar';
import { BankAccountSelect } from '../components/BankAccountSelect';
import { SlipReconcileDetail, slipOnlyName } from '../components/SlipReconcileDetail';
import { submissionStatusColor, type SubmissionStatus } from '../components/SubmissionReviewPanel';
import {
  setSlipReconCheck, useSlipStaffNote, type SlipNoteResult, type SlipReconCheckResult,
} from '../components/SlipStaffNote';

const STATUSES: SubmissionStatus[] = ['PENDING_REVIEW', 'APPROVED', 'REJECTED', 'CANCELLED'];
const MAX_DAYS = 31;
const PAGE_SIZES = [100, 200, 500];
const DEFAULT_PAGE_SIZE = 200;

type TimeBasis = 'SLIP' | 'SUBMITTED';
type CheckedFilter = '' | 'yes' | 'no';

interface ReconAccount {
  branch_id: number;
  branch_name: string;
  bank_account_id: number;
  bank_name: string | null;
  account_name: string | null;
  /** null for a QR account — show the account name. */
  account_number_display: string | null;
}

export interface ReconRow {
  id: number;
  code_display: string | null;
  status: SubmissionStatus;
  sort_time: string;
  transfer_at: string | null;
  submitted_at: string;
  reviewed_at: string | null;
  amount: number;
  ocr_amount: number | null;
  ocr_amount_match: boolean | null;
  transaction_ref: string | null;
  contract_id: number;
  contract_code_display: string | null;
  customer_id: number;
  customer_name: string | null;
  sender_account_name: string | null;
  ocr_sender_name: string | null;
  sender_bank: string | null;
  sender_account_no: string | null;
  branch_id: number;
  branch_name: string | null;
  receiving_bank_name: string | null;
  receiving_account_name: string | null;
  receiving_account_number_display: string | null;
  is_staff_submitted: boolean;
  recon_checked: boolean;
  recon_checked_at: string | null;
  recon_checked_by: number | null;
  recon_checked_by_name: string | null;
  staff_last_note: string | null;
  staff_last_note_at: string | null;
  staff_last_note_by: number | null;
  staff_last_note_by_name: string | null;
}

interface ReconList {
  from: string;
  to: string;
  time_basis: TimeBasis;
  branch_id: number | null;
  total_rows: number;
  limit: number;
  offset: number;
  accounts: ReconAccount[];
  rows: ReconRow[];
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** 'YYYY-MM-DD' + n days, as a date string (no time zone involved). */
function addDaysStr(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}
function todayBangkok(): string {
  return new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
}
function parseTypedDate(raw: string): Date | null {
  if (raw.length !== 8) return null;
  const day = parseInt(raw.slice(0, 2), 10);
  const month = parseInt(raw.slice(2, 4), 10);
  let year = parseInt(raw.slice(4, 8), 10);
  if (year > 2400) year -= 543;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(year, month - 1, day);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
  return d;
}

/** The account choice's words: bank · number (or the account's name for a QR
 *  account, which has no number) · branch. */

export function SlipReconcilePage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { addSnackbar } = useSnackbarContext();
  const { isReadOnlyViewer, isDealPartner } = useAuth();
  const [params, setParams] = useSearchParams();

  // ── Filters, kept in the address so a reload or a shared link reopens them ──
  const today = todayBangkok();
  const from = ISO_DAY.test(params.get('f') ?? '') ? params.get('f')! : today;
  const to = ISO_DAY.test(params.get('t') ?? '') ? params.get('t')! : from;
  const basis: TimeBasis = params.get('basis') === 'SUBMITTED' ? 'SUBMITTED' : 'SLIP';
  const stParam = params.get('st') ?? '';
  const status = (STATUSES as string[]).includes(stParam) ? stParam as SubmissionStatus : null;
  const branch = /^\d+$/.test(params.get('b') ?? '') ? Number(params.get('b')) : null;
  const checked: CheckedFilter = params.get('c') === '1' ? 'yes' : params.get('c') === '0' ? 'no' : '';
  const keyword = params.get('q') ?? '';
  const amountParam = /^\d+(\.\d+)?$/.test(params.get('amt') ?? '') ? params.get('amt')! : '';
  const selectedId = /^\d+$/.test(params.get('s') ?? '') ? Number(params.get('s')) : null;
  const pageIndex = Math.max(0, Number(params.get('p') ?? 0) || 0);
  const pageSize = PAGE_SIZES.includes(Number(params.get('ps'))) ? Number(params.get('ps')) : DEFAULT_PAGE_SIZE;

  const patch = (next: Record<string, string | null>, keepPage = false) => {
    // From the address as it is now: the search boxes write after a pause, and the
    // params they were rendered with may miss a slip opened since.
    const now = new URLSearchParams(window.location.search);
    const p = new URLSearchParams(now);
    for (const [k, v] of Object.entries(next)) {
      if (v == null || v === '') p.delete(k); else p.set(k, v);
    }
    if (p.toString() === now.toString()) return;
    if (!keepPage) p.delete('p');
    setParams(p, { replace: true });
  };

  const [searchInput, setSearchInput] = useState(keyword);
  const [amountInput, setAmountInput] = useState(amountParam);
  const [rangeTyping, setRangeTyping] = useState(false);
  const [presetKey, setPresetKey] = useState<string | null>(params.get('f') ? null : 'today');
  // The amount searches once typing stops — the same pause as the keyword box.
  useEffect(() => {
    const id = window.setTimeout(() => {
      if (amountInput !== amountParam) patch({ amt: amountInput || null });
    }, 400);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [amountInput]);

  const span = daysBetween(from, to);
  const rangeOk = span >= 1 && span <= MAX_DAYS;

  const rpcParams = useMemo(() => ({
    p_from: `${from}T00:00:00+07:00`,
    p_to: `${addDaysStr(to, 1)}T00:00:00+07:00`,
    p_time_basis: basis,
    p_statuses: status ? [status] : null,
    p_branch_id: branch,
    p_checked: checked === '' ? null : checked === 'yes',
    p_keyword: keyword.trim() || null,
    p_amount: amountParam ? Number(amountParam) : null,
    p_limit: pageSize,
    p_offset: pageIndex * pageSize,
  }), [from, to, basis, status, branch, checked, keyword, amountParam, pageSize, pageIndex]);
  const queryKey = useMemo(() => ['slip-reconcile', rpcParams] as const, [rpcParams]);

  const { data, isFetching, error } = useQuery({
    queryKey,
    queryFn: () => apiClient.rpc<ReconList>('fn_payment_submission_recon_list', rpcParams),
    enabled: rangeOk && !isDealPartner,
    placeholderData: keepPreviousData,
  });

  // A remembered account the user may no longer see: drop it and ask again once.
  useEffect(() => {
    if (error instanceof ApiError && error.code === 'SALE.AUTH.PERMISSION_DENIED' && branch != null) patch({ b: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [error]);

  const rows = data?.rows ?? [];
  const accounts = data?.accounts ?? [];

  // Put a tick's or a note's answer into the row on screen — no reload.
  const updateRow = (id: number, fields: Partial<ReconRow>) => {
    queryClient.setQueryData<ReconList>(queryKey, old => old && ({
      ...old,
      rows: old.rows.map(r => (r.id === id ? { ...r, ...fields } : r)),
    }));
  };

  const [ticking, setTicking] = useState<Set<number>>(new Set());
  const showError = (message: string) => addSnackbar({ type: 'error', message, duration: 5000 });

  const toggleTick = async (row: ReconRow) => {
    setTicking(s => new Set(s).add(row.id));
    try {
      const r: SlipReconCheckResult = await setSlipReconCheck(row.id, !row.recon_checked);
      updateRow(row.id, {
        recon_checked: r.recon_checked,
        recon_checked_at: r.recon_checked_at,
        recon_checked_by: r.recon_checked_by,
        recon_checked_by_name: r.recon_checked_by_name,
      });
      if (!r.changed) {
        addSnackbar({
          type: 'info',
          message: r.recon_checked
            ? t('slipRecon.alreadyChecked', { name: r.recon_checked_by_name ?? '—' })
            : t('slipRecon.alreadyUnchecked'),
        });
      }
    } catch (e) {
      // The row keeps its old tick — never a colour for a tick that didn't land.
      if (e instanceof ApiError && e.code === 'SALE.NOT_FOUND.PAYMENT_SUBMISSION') {
        void queryClient.invalidateQueries({ queryKey: ['slip-reconcile'] });
      }
      showError(translateApiError(e, t));
    } finally {
      setTicking(s => { const n = new Set(s); n.delete(row.id); return n; });
    }
  };

  const noteSaved = (r: SlipNoteResult) => updateRow(r.submission_id, {
    staff_last_note: r.staff_last_note,
    staff_last_note_at: r.staff_last_note_at,
    staff_last_note_by: r.staff_last_note_by,
    staff_last_note_by_name: r.staff_last_note_by_name,
  });

  // ── The open slip ──
  // The panel only shows a slip the list holds. A slip that drops out of the list
  // (search, filter, page) stays open while a note on it is typed and not saved.
  const inList = selectedId != null ? rows.find(r => r.id === selectedId) ?? null : null;
  const [noteTyped, setNoteTyped] = useState(false);
  const lastOpen = useRef<ReconRow | null>(null);
  if (inList) lastOpen.current = inList;
  const open = inList ?? (noteTyped ? lastOpen.current : null);
  const staffNote = useSlipStaffNote({
    submissionId: open?.id ?? null,
    note: open?.staff_last_note ?? null,
    noteAt: open?.staff_last_note_at ?? null,
    noteBy: open?.staff_last_note_by_name ?? null,
    readOnly: isReadOnlyViewer,
    onSaved: noteSaved,
  });
  const guardNote = staffNote.guard;
  useEffect(() => { setNoteTyped(staffNote.dirty); }, [staffNote.dirty]);
  const noteDirtyRef = useRef(false);
  noteDirtyRef.current = staffNote.dirty;
  const navGuard = useNavGuard();
  useEffect(() => { navGuard?.setDirtyRef(noteDirtyRef); }, [navGuard]);

  const pick = (row: ReconRow, then?: () => void) => {
    if (row.id === open?.id) { then?.(); return; }
    guardNote(() => { patch({ s: String(row.id) }, true); then?.(); });
  };

  // Space ticks the open slip. The list itself would take Space as "open the row",
  // which the arrows have done already.
  const listRef = useRef<HTMLDivElement>(null);
  const tickOnSpace = (e: React.KeyboardEvent) => {
    if (e.key !== ' ' || !open || isReadOnlyViewer) return;
    if ((e.target as HTMLElement).closest('input, textarea, select, button, a')) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat && !ticking.has(open.id)) void toggleTick(open);
  };
  const focusList = () => {
    listRef.current?.querySelector<HTMLElement>('[role="listbox"]')?.focus({ preventScroll: true });
  };
  // A tick with the mouse leaves the focus on a box that goes disabled while it
  // writes; give the arrows back to the list.
  const tickRow = async (row: ReconRow) => {
    await toggleTick(row);
    const focused = document.activeElement;
    if (focused && focused !== document.body && !focused.matches('[data-testid^="slip-recon-tick"]')) return;
    focusList();
  };

  const rangePresets = useMemo(
    () => createDateRangePresets({
      today: t('common.dateRangePresets.today'),
      yesterday: t('common.dateRangePresets.yesterday'),
      'last-7-days': t('common.dateRangePresets.last7Days'),
      'last-30-days': t('common.dateRangePresets.last30Days'),
      'this-month': t('common.dateRangePresets.thisMonth'),
      'last-month': t('common.dateRangePresets.lastMonth'),
    }),
    [t],
  );

  const dateFilter = (
    <InputDateRangePicker
      fromDate={parseLocalDate(from)}
      toDate={parseLocalDate(to)}
      onFromDateChange={d => { patch({ f: toLocalDateStr(d) || null }); setPresetKey(null); }}
      onToDateChange={d => { patch({ t: toLocalDateStr(d) || null }); setPresetKey(null); }}
      presets={rangePresets}
      presetKey={presetKey}
      onPresetKeyChange={setPresetKey}
      presetsLabel={t('common.dateRangePresets.presetsLabel')}
      moreLabel={t('common.dateRangePresets.more')}
      // The calendar's own footer ships English labels.
      datePickerProps={{
        labels: {
          clear: t('common.clear', { defaultValue: 'Clear' }),
          today: t('common.dateRangePresets.today'),
        },
      }}
      dateFormat={makeDateRangePickerFormat(i18n.language)}
      size="sm"
      locale={i18n.language}
      calendar="gregorian"
      endIcon={<Keyboard size={14} />}
      onEndIconClick={() => setRangeTyping(v => !v)}
      typingMode={rangeTyping}
      onTypingModeChange={setRangeTyping}
      typingMask="##/##/#### - ##/##/####"
      typingPlaceholder="DD/MM/YYYY - DD/MM/YYYY"
      parseTypedDates={raw => ({
        from: parseTypedDate(raw.slice(0, 8)),
        to: raw.length >= 16 ? parseTypedDate(raw.slice(8, 16)) : null,
      })}
    />
  );

  const basisSelect = (
    <Select
      options={(['SLIP', 'SUBMITTED'] as const).map(b => ({ value: b, label: t(`slipRecon.basis_${b}`) }))}
      value={basis}
      onChange={v => patch({ basis: v === 'SUBMITTED' ? 'SUBMITTED' : null })}
      size="sm"
      searchable={false}
    />
  );
  const statusSelect = (
    <Select
      options={STATUSES.map(s => ({ value: s, label: t(`paymentSubmissions.status_${s}`) }))}
      value={status}
      onChange={v => patch({ st: (v as string) ?? null })}
      placeholder={t('slipRecon.allStatuses')}
      size="sm"
      clearable
      searchable={false}
    />
  );
  const accountSelect = (
    <BankAccountSelect
      // account_number null = a QR account, which then reads "QR"
      accounts={accounts.map(a => ({ ...a, account_number: a.account_number_display }))}
      valueOf={a => String(a.branch_id)}
      labelSuffix={a => ` · ${a.branch_name}`}
      value={branch != null ? String(branch) : null}
      onChange={v => patch({ b: v })}
      placeholder={t('slipRecon.allAccounts')}
      size="sm"
      clearable
    />
  );
  const amountBox = (
    <MaskedInput
      mask="number"
      decimalScale={2}
      value={amountInput}
      onChange={raw => setAmountInput(raw)}
      placeholder={t('slipRecon.amountPlaceholder')}
      size="sm"
      className="w-full"
      data-testid="slip-recon-amount"
    />
  );
  const checkedSwitch = (
    <div className="btn-group" data-testid="slip-recon-checked-filter">
      {(['', 'no', 'yes'] as const).map(c => (
        <Button
          key={c || 'all'}
          size="sm"
          variant={checked === c ? 'solid' : 'outline'}
          color={checked === c ? 'primary' : 'default'}
          onClick={() => patch({ c: c === '' ? null : c === 'yes' ? '1' : '0' })}
          aria-pressed={checked === c}
        >
          {t(`slipRecon.checked_${c || 'all'}`)}
        </Button>
      ))}
    </div>
  );

  const activeCount = (status ? 1 : 0) + (branch != null ? 1 : 0) + (basis !== 'SLIP' ? 1 : 0) + (amountParam ? 1 : 0);
  const errorText = error ? translateApiError(error, t) : null;
  const emptyText = amountParam ? t('slipRecon.emptyAmount') : t('slipRecon.empty');
  const leave = () => guardNote(() => navigate('/admin/payment-submissions'));

  const filters = (
    <div className="@container">
      <div className="flex flex-wrap items-center gap-2 p-2">
        {/* One row from 40rem up; under it the dates take a row, the tick filter and search share the next. */}
        <div className="w-full @min-[40rem]:w-64">{dateFilter}</div>
        {checkedSwitch}
        <FilterBar
          className="flex-1 min-w-40"
          leading={
            <SearchInput
              value={searchInput}
              onChange={setSearchInput}
              onDebouncedChange={q => patch({ q: q || null })}
              placeholder={t('slipRecon.searchPlaceholder')}
              size="sm"
              className="w-full"
            />
          }
          leadingMinWidth={180}
          items={[
            { key: 'amount', width: 120, node: amountBox, priority: 20 },
            { key: 'account', width: 240, node: accountSelect, priority: 15 },
            { key: 'status', width: 140, node: statusSelect, priority: 10 },
            { key: 'basis', width: 170, node: basisSelect, priority: 5 },
          ]}
          activeCount={activeCount}
        />
      </div>
    </div>
  );
  const notices = (
    <>
      {!rangeOk && (
        <div className="flex-none p-2">
          <div className="alert alert-warning" data-testid="slip-recon-range">
            <span>{t('slipRecon.rangeTooLong', { max: MAX_DAYS })}</span>
          </div>
        </div>
      )}
      {errorText && (
        <div className="flex-none p-2">
          <div className="alert alert-danger" data-testid="slip-recon-error">
            <XCircle size={16} />
            <span>{errorText}</span>
          </div>
        </div>
      )}
    </>
  );

  if (isDealPartner) {
    return (
      <div className="page-content">
        <h1 className="heading-2">{t('slipRecon.title')}</h1>
        <div className="alert alert-warning mt-3"><span>{t('slipRecon.noAccess')}</span></div>
      </div>
    );
  }

  return (
    <PageNav
      panels={['list', 'detail']}
      defaultPanel={selectedId != null ? 'detail' : undefined}
      className="h-dvh overflow-hidden"
    >
      {({ isMobile, isRoot, goTo: goToPanel, goBack }) => (
        <>
          {isMobile && (
            <MobileHeader className="mobile-header-bordered">
              <div className="mobile-header-start">
                <button
                  className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current"
                  aria-label={t('common.back')}
                  onClick={isRoot ? leave : () => guardNote(goBack)}
                >
                  <ArrowLeft size={20} />
                </button>
              </div>
              <div className="mobile-header-title mobile-header-title-truncate">
                {isRoot ? t('slipRecon.title') : open?.code_display ?? t('slipRecon.title')}
              </div>
              <div className="mobile-header-end w-nav" />
            </MobileHeader>
          )}

          {!isMobile && (
            <div className="flex-none px-4 py-2.5 border-b border-line flex items-center gap-2 min-w-0">
              <Button variant="ghost" size="sm" startIcon={<ArrowLeft />} onClick={leave} aria-label={t('common.back')} />
              <h1 className="heading-2 shrink-0">{t('slipRecon.title')}</h1>
              <span className="text-xs text-subtle truncate">{t('slipRecon.subtitle')}</span>
            </div>
          )}
          {!isMobile && <div className="flex-none border-b border-line">{filters}</div>}
          {!isMobile && notices}

          <div className={isMobile ? 'pagenav-panels' : 'flex flex-1 min-h-0'}>
            {/* ── List ── */}
            <PageNavPanel id="list" mobileClassName="flex flex-col" className={isMobile ? '' : 'w-5/12 min-w-72 border-r border-line flex flex-col'}>
              {isMobile && <div className="flex-none border-b border-line">{filters}</div>}
              {isMobile && notices}
              {rangeOk && !errorText && (
                <div ref={listRef} className="flex-1 min-h-0 flex flex-col" onKeyDownCapture={tickOnSpace}>
                  <DataTable<ReconRow>
                    data={rows}
                    renderRow={row => (
                      <ReconRowView
                        row={row.original}
                        basis={basis}
                        selected={row.original.id === open?.id}
                        readOnly={isReadOnlyViewer}
                        ticking={ticking.has(row.original.id)}
                        onPick={() => pick(row.original, isMobile ? () => goToPanel('detail') : undefined)}
                        onTick={() => { void tickRow(row.original); }}
                      />
                    )}
                    getRowProps={row => ({
                      'data-state': row.original.id === open?.id ? 'selected' : undefined,
                      'data-checked': row.original.recon_checked ? 'true' : undefined,
                    })}
                    enableKeyboardNav={!isMobile}
                    onRowActivate={row => pick(row.original)}
                    enablePagination
                    pageIndex={pageIndex}
                    pageSize={pageSize}
                    pageSizeOptions={PAGE_SIZES}
                    rowCount={data?.total_rows ?? 0}
                    onPageChange={({ pageIndex: pi, pageSize: ps }) => patch({
                      p: pi ? String(pi) : null,
                      ps: ps === DEFAULT_PAGE_SIZE ? null : String(ps),
                    }, ps === pageSize)}
                    className={`flex-1 min-h-0 panel-datatable transition-opacity ${isFetching ? 'opacity-60' : ''}`}
                    noResults={(
                      <div className="p-8 text-center text-subtler" data-testid="slip-recon-empty">
                        {data ? emptyText : t('common.loading')}
                      </div>
                    )}
                  />
                </div>
              )}
            </PageNavPanel>

            {/* ── The open slip ── */}
            <PageNavPanel id="detail" mobileClassName="flex flex-col" className={isMobile ? '' : 'flex-1 min-w-0 flex flex-col'}>
              {open ? (
                <SlipReconcileDetail
                  row={open}
                  onPictureClosed={focusList}
                  readOnly={isReadOnlyViewer}
                  ticking={ticking.has(open.id)}
                  onTick={() => { void tickRow(open); }}
                  noteAddButton={staffNote.addButton}
                  noteBox={staffNote.box}
                />
              ) : (
                <div className="flex-1 h-full flex items-center justify-center text-subtler">
                  <div className="text-center">
                    <Inbox size={32} className="mx-auto mb-2" />
                    {t('slipRecon.selectToView')}
                  </div>
                </div>
              )}
            </PageNavPanel>
          </div>
          {staffNote.dialog}
        </>
      )}
    </PageNav>
  );
}

/** One slip in the list: what a statement line is found by — when, how much, from
 *  whom — and the tick. Everything else is in the panel beside it. */
function ReconRowView({ row, basis, selected, readOnly, ticking, onPick, onTick }: {
  row: ReconRow;
  basis: TimeBasis;
  selected: boolean;
  readOnly: boolean;
  ticking: boolean;
  onPick: () => void;
  onTick: () => void;
}) {
  const { t } = useTranslation();
  const sender = row.sender_account_name ?? slipOnlyName(row);
  return (
    <div
      // Ticked: the soft green plus a green bar on the left edge — the soft fill
      // alone is 8% in the dark theme and hard to pick out down a long list. The
      // open row keeps the list's own colour and only gets the bar.
      className={`flex items-start gap-3 pl-4 pr-4 py-2 cursor-pointer ${row.recon_checked ? `shadow-[inset_3px_0_0_var(--color-success)] ${selected ? '' : 'bg-success-soft'}` : ''}`}
      onClick={onPick}
      data-testid="slip-recon-row"
      data-id={row.id}
    >
      {/* The tick is its own target: it neither opens the row nor moves the cursor. */}
      <span className="shrink-0 mt-0.5" onClick={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}>
        <Tooltip
          content={row.recon_checked
            ? <span>{t('slipRecon.checkedBy', { name: row.recon_checked_by_name ?? '—' })}{row.recon_checked_at && <> · <DateTime value={row.recon_checked_at} showTime /></>}</span>
            : t('slipRecon.tickHint')}
        >
          <Checkbox
            checked={row.recon_checked}
            onChange={onTick}
            disabled={readOnly || ticking}
            aria-label={t('slipRecon.colChecked')}
            data-testid="slip-recon-tick"
          />
        </Tooltip>
      </span>
      <span className="flex-1 min-w-0 flex flex-col gap-0.5">
        <span className="flex items-baseline flex-wrap gap-x-2 tabular-nums text-sm leading-5">
          <DateTime value={row.sort_time} showTime />
          {/* Said in words: this time will not match the bank statement. */}
          {basis === 'SLIP' && !row.transfer_at && (
            <span className="text-xs text-subtle" data-testid="slip-recon-sent-time">{t('slipRecon.noTransferTime')}</span>
          )}
        </span>
        {sender && <span className="truncate text-sm">{sender}</span>}
        <span className="truncate text-xs text-subtle tabular-nums">
          {[row.contract_code_display, row.customer_name].filter(Boolean).join(' · ')}
        </span>
        {row.staff_last_note && (
          <IconText startIcon={<StickyNote />} truncate className="text-xs min-w-0" data-testid="slip-recon-row-note">
            {row.staff_last_note}
          </IconText>
        )}
      </span>
      <span className="shrink-0 flex flex-col items-end gap-0.5">
        <span className="text-base leading-5 font-semibold tabular-nums">{fmtCurrency(row.amount)}</span>
        {row.ocr_amount_match === false && row.ocr_amount != null && (
          <span className="text-xs text-warning-fg tabular-nums">
            {t('slipRecon.onSlip', { amount: fmtCurrency(row.ocr_amount) })}
          </span>
        )}
        <Badge size="xs" color={submissionStatusColor(row.status)}>{t(`paymentSubmissions.status_${row.status}`)}</Badge>
      </span>
    </div>
  );
}
