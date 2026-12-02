/* ───────────────────────────────────────────────────────────────────────────
 * ตรวจสลิปชนบัญชี — work order 2026-12-02 slip_bank_reconcile_1868.
 *
 * Staff who still keep the old system share the bank account with NNF; when
 * they go down a bank statement they need to know which money already has a
 * slip here. Pick a time window (≤ 31 days) → one row per slip in statement
 * order → look at the picture, tick "matched", write a note. Searching by the
 * statement's amount finds a slip by the typed or the read amount; nothing found
 * = the customer has not sent one. The system never pairs anything itself.
 *
 * Every row and number is fn_payment_submission_recon_list's, paged in the
 * database — nothing here filters, searches or re-sorts loaded rows. A tick or a
 * note writes one RPC and puts its answer into the row; no polling.
 * ─────────────────────────────────────────────────────────────────────────── */
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import {
  PageNav, PageNavPanel, MobileHeader, DataTable, Badge, Button, Checkbox, IconText, Select, Tooltip,
  InputDateRangePicker, MaskedInput, createDateRangePresets, useSnackbarContext,
} from 'tsp-form';
import { ArrowLeft, ExternalLink, Image as ImageIcon, Info, Keyboard, UserCog, XCircle } from 'lucide-react';
import { apiClient, ApiError } from '../lib/api';
import { translateApiError } from '../lib/apiErrors';
import { fmtCurrency, makeDateRangePickerFormat, parseLocalDate, toLocalDateStr } from '../lib/format';
import { normalizeKey } from '../lib/mediaPath';
import { useAuth } from '../contexts/AuthContext';
import { DateTime } from '../components/DateTime';
import { SearchInput } from '../components/SearchInput';
import { FilterBar } from '../components/FilterBar';
import { MediaLightboxKeyGallery } from '../components/MediaLightbox';
import { submissionStatusColor, type SubmissionStatus } from '../components/SubmissionReviewPanel';
import {
  SlipNoteCell, setSlipReconCheck, type SlipNoteResult, type SlipReconCheckResult,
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
function accountLabel(a: ReconAccount): string {
  return [a.bank_name, a.account_number_display ?? a.account_name, a.branch_name].filter(Boolean).join(' · ');
}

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
  const pageIndex = Math.max(0, Number(params.get('p') ?? 0) || 0);
  const pageSize = PAGE_SIZES.includes(Number(params.get('ps'))) ? Number(params.get('ps')) : DEFAULT_PAGE_SIZE;

  const patch = (next: Record<string, string | null>, keepPage = false) => {
    setParams(prev => {
      const p = new URLSearchParams(prev);
      for (const [k, v] of Object.entries(next)) {
        if (v == null || v === '') p.delete(k); else p.set(k, v);
      }
      if (!keepPage) p.delete('p');
      return p;
    }, { replace: true });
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

  // ── Slip pictures: a gallery over the page; the list stays as it is ──
  const [viewing, setViewing] = useState<number | null>(null);
  const [galleryIndex, setGalleryIndex] = useState(0);
  const { data: viewingKeys = [], isFetching: viewingLoading } = useQuery({
    queryKey: ['payment-submission-slips', viewing, 'keys'],
    queryFn: () => apiClient.get<{ storage_path: string; variants_json: Record<string, string> | null }[]>(
      `/v_entity_media?entity_type=eq.PAYMENT_SUBMISSION&entity_id=eq.${viewing}&order=sort_order`,
    ).then(ms => ms.map(m => {
      const v = m.variants_json ?? {};
      return normalizeKey(v.original || v.lg || v.md || m.storage_path);
    })),
    enabled: viewing != null,
  });
  useEffect(() => {
    if (viewing != null && !viewingLoading && viewingKeys.length === 0) {
      setViewing(null);
      addSnackbar({ type: 'warning', message: t('slipRecon.noPicture') });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewing, viewingLoading, viewingKeys.length]);
  const openPictures = (id: number) => { setGalleryIndex(0); setViewing(id); };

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
    <Select
      options={accounts.map(a => ({ value: String(a.branch_id), label: accountLabel(a) }))}
      value={branch != null ? String(branch) : null}
      onChange={v => patch({ b: (v as string) ?? null })}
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
  const goBack = () => navigate('/admin/payment-submissions');

  if (isDealPartner) {
    return (
      <div className="page-content">
        <h1 className="heading-2">{t('slipRecon.title')}</h1>
        <div className="alert alert-warning mt-3"><span>{t('slipRecon.noAccess')}</span></div>
      </div>
    );
  }

  return (
    <PageNav panels={['list']} className="h-dvh overflow-hidden">
      {({ isMobile }) => (
        <>
          {isMobile && (
            <MobileHeader className="mobile-header-bordered">
              <div className="mobile-header-start">
                <button
                  className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current"
                  aria-label={t('common.back')}
                  onClick={goBack}
                >
                  <ArrowLeft size={20} />
                </button>
              </div>
              <div className="mobile-header-title mobile-header-title-truncate">{t('slipRecon.title')}</div>
              <div className="mobile-header-end w-nav" />
            </MobileHeader>
          )}

          <PageNavPanel id="list" className="flex-1 min-h-0 flex flex-col @container">
            {!isMobile && (
              <div className="flex-none px-4 py-2.5 border-b border-line flex items-center gap-2 min-w-0">
                <Button variant="ghost" size="sm" startIcon={<ArrowLeft />} onClick={goBack} aria-label={t('common.back')} />
                <h1 className="heading-2 shrink-0">{t('slipRecon.title')}</h1>
                <span className="text-xs text-subtle truncate">{t('slipRecon.subtitle')}</span>
              </div>
            )}
            <div className="flex-none flex flex-wrap items-center gap-2 p-2 border-b border-line">
              <div className="w-72 max-w-full">{dateFilter}</div>
              {checkedSwitch}
            </div>
            <FilterBar
              className="flex-none p-2 border-b border-line"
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
              leadingMinWidth={200}
              items={[
                { key: 'amount', width: 150, node: amountBox, priority: 20 },
                { key: 'account', width: 260, node: accountSelect, priority: 15 },
                { key: 'status', width: 160, node: statusSelect, priority: 10 },
                { key: 'basis', width: 170, node: basisSelect, priority: 5 },
              ]}
              activeCount={activeCount}
            />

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

            {rangeOk && !errorText && (
              <DataTable<ReconRow>
                data={rows}
                renderHeader={() => <ReconHeader />}
                renderRow={row => (
                  <ReconRowView
                    row={row.original}
                    basis={basis}
                    readOnly={isReadOnlyViewer}
                    ticking={ticking.has(row.original.id)}
                    onTick={() => { void toggleTick(row.original); }}
                    onPictures={() => openPictures(row.original.id)}
                    onNoteSaved={noteSaved}
                    onNoteError={showError}
                  />
                )}
                getRowProps={row => ({ 'data-checked': row.original.recon_checked ? 'true' : undefined })}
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
            )}
          </PageNavPanel>

          <MediaLightboxKeyGallery
            open={viewing != null && viewingKeys.length > 0}
            onClose={() => setViewing(null)}
            mediaKeys={viewingKeys}
            index={galleryIndex}
            onIndexChange={setGalleryIndex}
            alt={t('slipRecon.viewSlip')}
          />
        </>
      )}
    </PageNav>
  );
}

// ── Table ──────────────────────────────────────────────────────────────────
// One grid template for the header and every row so the columns line up
// (fixed / minmax tracks, never `auto`). Three widths of the panel, which the side
// menu also changes: 64rem and up = every column on one line; 47rem and up = the
// receiving account and the note go to a second line; under that = a card in two
// columns. 64rem / 47rem are the sums of the tracks, gaps, row padding and scrollbar: widen a
// track, raise them.
const COLS = `grid gap-x-3
  @min-[47rem]:grid-cols-[1.5rem_8.25rem_6rem_minmax(7rem,1fr)_minmax(8.5rem,1fr)_9rem]
  @min-[64rem]:grid-cols-[1.5rem_8.25rem_6rem_minmax(9rem,1.3fr)_minmax(8.5rem,1fr)_minmax(6.5rem,1fr)_9rem_minmax(7rem,1.2fr)]`;

function ReconHeader() {
  const { t } = useTranslation();
  return (
    <div className={`${COLS} @max-[47rem]:hidden px-4 py-2 text-xs text-subtle`}>
      {/* sr-only is absolute — keep the grid cell, hide only the words. */}
      <span><span className="sr-only">{t('slipRecon.colChecked')}</span></span>
      <span>{t('slipRecon.colTime')}</span>
      <span className="text-right">{t('slipRecon.colAmount')}</span>
      <span>{t('slipRecon.colSender')}</span>
      <span>{t('slipRecon.colContract')}</span>
      <span className="hidden @min-[64rem]:block">
        <IconText endIcon={<Info />} endIconLabel={t('slipRecon.accountHint')}>{t('slipRecon.colAccount')}</IconText>
      </span>
      <span>{t('slipRecon.colSlip')}</span>
      <span className="hidden @min-[64rem]:block">{t('slipRecon.colNote')}</span>
    </div>
  );
}

// A cell that is on the row's second line while the panel is 47–64rem wide.
const LINE_2 = '@min-[47rem]:order-1 @min-[64rem]:order-none @min-[64rem]:col-auto!';

function ReconRowView({ row, basis, readOnly, ticking, onTick, onPictures, onNoteSaved, onNoteError }: {
  row: ReconRow;
  basis: TimeBasis;
  readOnly: boolean;
  ticking: boolean;
  onTick: () => void;
  onPictures: () => void;
  onNoteSaved: (r: SlipNoteResult) => void;
  onNoteError: (message: string) => void;
}) {
  const { t } = useTranslation();
  // The name read off the slip, when it differs from the typed one.
  const slipName = row.ocr_sender_name && row.ocr_sender_name !== row.sender_account_name ? row.ocr_sender_name : null;

  const tick = (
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
  );

  const time = (
    <span className="flex flex-col tabular-nums text-sm whitespace-nowrap">
      <DateTime value={row.sort_time} showTime />
      {/* Said in words: this time will not match the bank statement. */}
      {basis === 'SLIP' && !row.transfer_at && (
        <span className="text-xs text-subtle" data-testid="slip-recon-sent-time">{t('slipRecon.noTransferTime')}</span>
      )}
    </span>
  );

  const amount = (
    <span className="flex flex-col items-end tabular-nums">
      <span className="text-sm font-semibold">{fmtCurrency(row.amount)}</span>
      {row.ocr_amount_match === false && row.ocr_amount != null && (
        <span className="text-xs text-warning-fg" data-testid="slip-recon-ocr-amount">
          {t('slipRecon.onSlip', { amount: fmtCurrency(row.ocr_amount) })}
        </span>
      )}
    </span>
  );

  const sender = (
    <span className="flex flex-col min-w-0 text-sm">
      {/* No typed name: the one on the slip stands in its place, not under a dash. */}
      <span className="truncate">{row.sender_account_name ?? slipName ?? '—'}</span>
      {slipName && (
        <span className="text-xs text-subtle truncate">
          {t('paymentSubmissions.ocrSenderName')}{row.sender_account_name ? `: ${slipName}` : ''}
        </span>
      )}
    </span>
  );

  const contract = (
    <span className="flex flex-col min-w-0 text-sm">
      <Link
        to={`/admin/contracts/search/${row.contract_id}`}
        className="text-primary-fg no-underline hover:underline min-w-0 tabular-nums"
      >
        <IconText endIcon={<ExternalLink />} truncate>{row.contract_code_display ?? '—'}</IconText>
      </Link>
      <span className="text-xs text-subtle truncate">{row.customer_name ?? '—'}</span>
    </span>
  );

  const account = (
    <span className={`flex flex-col min-w-0 text-sm ${LINE_2} @min-[47rem]:col-span-2 @min-[47rem]:col-start-2`}>
      <span className="truncate">{row.receiving_bank_name ?? '—'}</span>
      <span className="text-xs text-subtle truncate tabular-nums">
        {row.receiving_account_number_display ?? row.receiving_account_name ?? '—'}
      </span>
    </span>
  );

  const slip = (
    <span className="flex items-center gap-1.5 min-w-0">
      <span className="flex flex-col min-w-0">
        <span className="text-xs tabular-nums truncate">{row.code_display ?? '—'}</span>
        <span className="inline-flex items-center gap-1">
          <Badge size="xs" color={submissionStatusColor(row.status)}>{t(`paymentSubmissions.status_${row.status}`)}</Badge>
          {row.is_staff_submitted && (
            <IconText startIcon={<UserCog />} startIconLabel={t('slipRecon.staffSubmitted')} className="text-xs text-subtle" />
          )}
        </span>
      </span>
      <Tooltip content={t('slipRecon.viewSlip')}>
        <Button
          size="sm"
          variant="ghost"
          startIcon={<ImageIcon />}
          onClick={onPictures}
          aria-label={t('slipRecon.viewSlip')}
          className="shrink-0 ml-auto"
          data-testid="slip-recon-picture"
        />
      </Tooltip>
    </span>
  );

  // The tooltip's trigger is inline-block and fit-content; stretch it so the
  // note field fills its column whether or not it has a tooltip.
  const note = (
    <div className={`min-w-0 col-span-2 ${LINE_2} @min-[47rem]:col-span-3 @min-[47rem]:col-start-4 [&>.tooltip-trigger]:block [&>.tooltip-trigger]:w-full`}>
      <SlipNoteCell
        submissionId={row.id}
        note={row.staff_last_note}
        noteAt={row.staff_last_note_at}
        noteBy={row.staff_last_note_by_name}
        readOnly={readOnly}
        onSaved={onNoteSaved}
        onError={onNoteError}
      />
    </div>
  );

  return (
    <div
      // Ticked: the soft green plus a green bar on the left edge — the soft fill
      // alone is 8% in the dark theme and hard to pick out down a long list.
      className={`px-4 py-2 ${row.recon_checked ? 'bg-success-soft shadow-[inset_3px_0_0_var(--color-success)]' : ''}`}
      data-testid="slip-recon-row"
      data-id={row.id}
    >
      <div className={`${COLS} grid-cols-2 gap-y-1.5 items-start @min-[47rem]:items-center`}>
        <div className="col-span-2 flex items-center gap-3 @min-[47rem]:contents">
          {tick}
          {time}
          <span className="ml-auto @min-[47rem]:ml-0">{amount}</span>
        </div>
        {sender}
        {contract}
        {account}
        {slip}
        {note}
      </div>
    </div>
  );
}
