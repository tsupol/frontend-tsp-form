import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import { Button, DataTable, Input, MaskedInput, MobileHeader, PageNav, PageNavPanel, Slider } from 'tsp-form';
import { DownPercentChips } from '../../components/DownPercentChips';
import { ArrowLeft, ArrowRight, ArrowRightFromLine, Calculator, Lock, RefreshCw, Search, ShieldCheck, X, XCircle } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { fmtCurrency } from '../../lib/format';
import { isSearchable, isBelowSearchMin, SEARCH_MIN_CHARS } from '../../lib/searchKeyword';
import { DScoreLine } from '../../components/DScore';
import { LiveNumber } from '../../components/LiveNumber';
import { useDelayedFlag } from '../../hooks/useDelayedFlag';
import {
  CommissionChooser,
  fmtCommissionPct,
  type Fin1Commission,
  type Fin1CommissionPolicy,
} from '../contracts/workspace/Fin1PlanEditor';

// ============================================================================
// เช็คราคา — deal-partner face (DELIVERY 2026-09-04, merged 09-06).
//
// The customer looks at this screen together with the staff, so it shows ONLY
// down / per-month / last installment / total / doc fee — no rates, no interest,
// nothing that names the financing product. The server strips the rate fields
// for branch scope anyway; nothing here may recompute them.
//
// One fn_fin1_price_table call per (model, uplift) returns the whole grid
// (every down % × every active term); the sliders just point at cells — no
// requests while sliding. The "customer says X per month" mode is the one
// exception: it asks fn_fin1_plan_by_monthly, which does the bank-style search
// (pay X for n−1 months, lighter final installment settles the remainder).
//
// Layout: PageNav two-panel like the internal price-check face — product rail
// left, negotiation right. mobileBreakpoint 1024 so iPad portrait gets the
// stacked pick-then-negotiate flow instead of two cramped panels.
//
// A shop on an adjustable commission plan (IMPLEMENT 2026-10-26 calculator
// commission) also tries its own commission here — the same control as the
// contract's plan step, and every figure is the one the contract would get.
// Drawn only when `commission.adjustable`; staff and fixed plans see the page
// as before and never send a commission. Moving the commission refetches the
// grid / the baht quotes / the monthly plan with `p_commission_pct`; once
// touched it rides along on every later call. The selected cell's commission
// box and the typed installment come from fn_fin1_quote. Nothing is saved.
// ============================================================================

// Model-level rows (fn_product_search): FIN1 retail price lives on the model —
// capacity is its own model row, colour variants underneath all share one price
// (RESPONSE 2026-09-08). Variant search flooded the rail with one row per colour.
interface ModelSearchRow {
  model_id: number;
  model_name: string;
  brand_name: string | null;
  family_name: string | null;
  product_display_name: string | null;
  is_active: boolean;
}

interface PriceTableCell {
  term_months: number;
  installment_amount: number;
  last_installment_amount: number;
  total_effective: number;
  d_score?: number | null;
  /** Null = no uplift chosen, no second row. */
  d_score_ex_uplift?: number | null;
}

interface PriceTableRow {
  down_percent: number;
  down_amount: number;
  financed_amount: number;
  cells: PriceTableCell[];
}

/** `data.commission` on the price table / baht quotes / monthly plan. */
interface CommissionInfo extends Fin1CommissionPolicy {
  chosen_pct: number | null;
  commission_amount?: number;
}

/** fn_fin1_quote — one cell, priced the way the contract would be. */
interface CellQuote {
  price: number;
  down_payment: number;
  financed_amount: number;
  term_months: number;
  installment_amount: number;
  last_installment_amount: number;
  total_effective: number;
  commission: Fin1Commission;
}

const COMMISSION_NOT_ADJUSTABLE = 'PRICING.VALIDATION.FIN1_COMMISSION_NOT_ADJUSTABLE';

interface PriceTable {
  price: number;
  base_price?: number;
  uplift_amount?: number;
  guarantee_days?: number | null;
  /** 'catalog' (p_model_id) or 'manual' (p_price — the มือสอง path). */
  source?: string;
  // ── The MODEL's own uplift bounds (mig 1181/1189). These — not
  // policy.uplift_max, which is the holding-wide ceiling — are what the server
  // validates p_uplift against. Absent in manual-price mode.
  uplift_min?: number;
  uplift_max?: number;
  uplift_source?: string;
  uplift_options?: number[];
  // Used-device (มือสอง) bounds. retail min/max are null when the model has no
  // used pricing; the uplift pair falls back to the holding default, so
  // "does this model have a used price?" must test the RETAIL pair.
  used_retail_min?: number | null;
  used_retail_max?: number | null;
  used_uplift_min?: number | null;
  used_uplift_max?: number | null;
  policy: {
    min_down_percent: number;
    max_down_percent: number;
    doc_fee_amount: number;
    rounding_unit?: number;
    /** HOLDING-wide ceiling — never bound the slider with this. */
    uplift_max: number;
    guarantee_days?: number | null;
    guarantee_days_uplift?: number | null;
  };
  terms: Array<{ term_months: number }>;
  rows: PriceTableRow[];
  commission?: CommissionInfo | null;
}

/** One row of fn_fin1_quote_all. A wrong down fails the whole call (mig 1492c);
 *  a row only carries `error_code` for a problem with that one term. */
interface QuoteRow {
  term_months?: number;
  installment_amount?: number;
  last_installment_amount?: number;
  total_effective?: number;
  d_score?: number | null;
  d_score_ex_uplift?: number | null;
  down_payment?: number;
  down_percent?: number;
  financed_amount?: number;
  error_code?: string;
}

/** The logged-in branch's down range — `data.down` on success, and the same
 *  keys in `error.params` when the down is rejected (mig 1492c). */
interface DownBounds {
  min_down_amount?: number;
  max_down_amount?: number;
  min_down_percent?: number;
  max_down_percent?: number;
  rounded_down?: number;
  rounded_up?: number;
}

/** The three down-payment rejections, one cause each (mig 1492c). */
const DOWN_ERROR_CODES = [
  'PRICING.VALIDATION.FIN1_DOWN_NOT_ROUNDED',
  'PRICING.VALIDATION.FIN1_DOWN_BELOW_MIN',
  'PRICING.VALIDATION.FIN1_DOWN_ABOVE_MAX',
];

interface PlanByMonthly {
  price: number;
  base_price?: number;
  uplift_amount?: number;
  guarantee_days?: number;
  down_payment: number;
  financed_amount: number;
  term_months: number;
  installment_amount: number;
  last_installment_amount: number;
  total_effective: number;
  exact: boolean;
  requested_monthly: number;
  doc_fee_amount: number;
  /** Not sent yet (mig 1610 left this RPC out) — the stars stay hidden until it is. */
  d_score?: number | null;
}

/** Slider granularity for the uplift.
 *
 *  The backend rule is: p_uplift must be 0, OR inside the MODEL's own
 *  uplift_min..uplift_max, and a multiple of 100 (`round(v/100)*100`).
 *  500 is a comfortable slider step that satisfies the multiples-of-100 rule —
 *  it is not itself the granularity the server enforces. (Earlier comment here
 *  claimed "steps of 500"; 250 fails only because it isn't a multiple of 100.)
 *
 *  `uplift_options` (0, then min..max by 1,000) is the suggestion list the
 *  finance-rates chips use — a subset of what the slider can reach. */
const UPLIFT_STEP = 500;

/** Which condition the customer is being quoted on. */
type Condition = 'new' | 'used';

/** Which box the down payment was entered in — only one is sent. */
type DownMode = 'percent' | 'amount';

/** Snap a slider value onto the server's allowed set: 0, or min..max.
 *  With a non-zero min there is a dead zone below it — land on whichever end
 *  of that gap is nearer so the handle never rests on a rejected value. */
function snapUplift(v: number, min: number, max: number): number {
  const stepped = Math.round(v / UPLIFT_STEP) * UPLIFT_STEP;
  const clamped = Math.min(max, Math.max(0, stepped));
  if (min <= 0 || clamped >= min) return clamped;
  return clamped >= min / 2 ? min : 0;
}

// The backend's full name (DELIVERY 2026-10-20, mig 1469) already carries the
// brand, so the brand line only shows for a row that lacks it.
const modelLabel = (m: ModelSearchRow) =>
  m.product_display_name || [m.family_name, m.model_name].filter(Boolean).join(' ');

const modelSubLabel = (m: ModelSearchRow) => (m.product_display_name ? '' : m.brand_name ?? '');

export function Fin1CalculatorPage() {
  const { t } = useTranslation();

  // ── Product selection ──────────────────────────────────────────────────────
  // ?q= seeds the search — the finance-rates page's per-model "คำนวณ" button
  // jumps here with the model name so the rail opens on its capacity models.
  // ?model= keeps the picked phone, so a reload or a shared link reopens it.
  const [searchParams, setSearchParams] = useSearchParams();
  const [keyword, setKeyword] = useState(() => searchParams.get('q') ?? '');
  const [debounced, setDebounced] = useState('');
  const [model, setModel] = useState<ModelSearchRow | null>(null);
  // The model from the address, picked once the search returns its row.
  const [pendingModelId, setPendingModelId] = useState<number | null>(() => {
    const v = Number(searchParams.get('model'));
    return Number.isInteger(v) && v > 0 ? v : null;
  });
  const [uplift, setUplift] = useState(0);

  // ── Shop commission (adjustable plans only) ────────────────────────────────
  // Null until the shop touches it: nothing is sent and the backend prices at
  // the ceiling. Once set it is sent on every call, whatever else changes.
  const [commissionPct, setCommissionPct] = useState<number | null>(null);
  // The plan stopped being adjustable while the page was open — drop the section.
  const [commissionOff, setCommissionOff] = useState(false);
  const commParam = commissionPct != null ? { p_commission_pct: commissionPct } : {};
  const dropCommission = (err: unknown) => {
    if (err instanceof ApiError && err.code === COMMISSION_NOT_ADJUSTABLE) {
      setCommissionPct(null);
      setCommissionOff(true);
      return true;
    }
    return false;
  };

  // ── มือ 1 / มือสอง ─────────────────────────────────────────────────────────
  // Used mode keeps the same model selection — only the price source changes:
  // instead of the catalog retail price it asks the manual-price overload with
  // whatever the staff types inside the model's used range.
  const [condition, setCondition] = useState<Condition>('new');
  const [usedPriceStr, setUsedPriceStr] = useState('');
  const [usedPriceDebounced, setUsedPriceDebounced] = useState('');

  useEffect(() => {
    const tm = setTimeout(() => setUsedPriceDebounced(usedPriceStr), 300);
    return () => clearTimeout(tm);
  }, [usedPriceStr]);

  useEffect(() => {
    const next = isSearchable(keyword) ? keyword.trim() : '';
    const tm = setTimeout(() => setDebounced(next), 300);
    return () => clearTimeout(tm);
  }, [keyword]);

  // The rail stays live after a pick — "what about this one?" mid-negotiation
  // is one click, so the query is not gated on having no selection.
  const { data: searchResults, isFetching: searching } = useQuery({
    queryKey: ['fin1-calc-model-search', debounced],
    queryFn: () =>
      apiClient.rpc<{ rows: ModelSearchRow[] }>('fn_product_search', {
        p_q: debounced,
        p_is_contractable: true,
        p_limit: 20,
      }).then(res => ({ rows: (res.rows ?? []).filter(r => r.is_active) })),
    enabled: debounced.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 30 * 1000,
  });

  // ── Catalog probe: the model's own bounds ──────────────────────────────────
  // Always at uplift 0, so it is one cached call per model and it is the SAME
  // query the new-condition table uses when uplift is 0. It answers two things
  // the used path can't ask for itself: the model's new/used uplift bounds, and
  // whether the model has a used price at all (used_retail_min/max non-null).
  const { data: bounds } = useQuery({
    queryKey: ['fin1-price-table', model?.model_id, 0, null],
    queryFn: () =>
      apiClient.rpc<PriceTable>('fn_fin1_price_table', { p_model_id: model!.model_id, p_uplift: 0 }),
    enabled: model != null,
    staleTime: 60 * 1000,
    retry: false,
  });

  // Who sees the commission section: `adjustable` alone, never the plan code.
  const commissionPolicy = !commissionOff && bounds?.commission?.adjustable ? bounds.commission : null;

  const hasUsed = bounds?.used_retail_min != null && bounds?.used_retail_max != null;
  const usedMode = condition === 'used' && hasUsed;

  // Uplift bounds follow the selected condition (work order #2 — the owner's
  // "slider and maximum don't match" bug was this reading policy.uplift_max).
  const upliftMin = usedMode ? (bounds?.used_uplift_min ?? 0) : (bounds?.uplift_min ?? 0);
  const upliftMax = usedMode ? (bounds?.used_uplift_max ?? 0) : (bounds?.uplift_max ?? 0);

  // The used price is capped at the model's max and may go as low as the staff
  // negotiates (owner 2026-10-24: "max only"); seeded with the max.
  const usedPriceRaw = usedPriceDebounced === '' ? null : parseFloat(usedPriceDebounced);
  const usedPrice = usedMode && usedPriceRaw != null && usedPriceRaw > 0
    ? Math.min(bounds!.used_retail_max!, usedPriceRaw)
    : null;

  /** Price the table/quotes are actually computed from, in either condition. */
  const effectivePrice = usedMode
    ? (usedPrice != null ? usedPrice + uplift : null)
    : (bounds?.base_price != null ? bounds.base_price + uplift : null);

  // ── Price table (one call per model × uplift, or per manual price) ─────────
  const {
    data: rawTable,
    error: tableError,
    isFetching: tableLoading,
  } = useQuery({
    queryKey: usedMode
      ? ['fin1-price-table-manual', usedPrice != null ? usedPrice + uplift : null, commissionPct]
      : ['fin1-price-table', model?.model_id, uplift, commissionPct],
    queryFn: () =>
      apiClient.rpc<PriceTable>('fn_fin1_price_table', usedMode
        ? { p_price: usedPrice! + uplift, ...commParam }
        : { p_model_id: model!.model_id, p_uplift: uplift, ...commParam }),
    enabled: usedMode ? usedPrice != null : model != null,
    placeholderData: keepPreviousData,
    staleTime: 60 * 1000,
    retry: false,
  });

  // In manual-price mode the response's `guarantee_days` is the uplift-0
  // baseline (the server has no model to read the uplifted figure from), so
  // derive it from policy instead. Null on either side hides the line.
  const table = useMemo<PriceTable | undefined>(() => {
    if (!rawTable) return rawTable;
    if (!usedMode) return rawTable;
    const g = uplift > 0
      ? rawTable.policy.guarantee_days_uplift
      : rawTable.policy.guarantee_days;
    return { ...rawTable, guarantee_days: g ?? null };
  }, [rawTable, usedMode, uplift]);

  // ── Selection state (sliders point at table cells) ─────────────────────────
  const [downPct, setDownPct] = useState<number | null>(null);
  const [termMonths, setTermMonths] = useState<number | null>(null);
  const [monthlyStr, setMonthlyStr] = useState('');
  const [downMode, setDownMode] = useState<DownMode>('percent');
  const [downAmountStr, setDownAmountStr] = useState('');
  const [downAmountDebounced, setDownAmountDebounced] = useState('');
  const [downNotice, setDownNotice] = useState(false);
  const amountMode = downMode === 'amount';
  // One box for "the customer wants X a month". A shop that picks its own
  // commission chooses what that amount moves: the commission (months stay —
  // the contract's own equal payments) or the months (commission stays — the
  // bank-style search). Shops without the choice only get the months search.
  // The monthly search takes a down in % or in baht (mig 1492c), so it works
  // in both down modes.
  const [targetMode, setTargetMode] = useState<'commission' | 'months'>('commission');
  const monthlyTyped = monthlyStr !== '' && parseFloat(monthlyStr) > 0;
  const commissionTarget = monthlyTyped && commissionPolicy != null && targetMode === 'commission';
  const monthlyMode = monthlyTyped && !commissionTarget;

  useEffect(() => {
    const tm = setTimeout(() => setDownAmountDebounced(downAmountStr), 300);
    return () => clearTimeout(tm);
  }, [downAmountStr]);

  // Terms come from the price table in % mode; in baht mode only the terms
  // fn_fin1_quote_all actually returned a quote for are selectable.
  const tableTerms = useMemo(() => (table?.terms ?? []).map(x => x.term_months), [table]);

  const row = useMemo(
    () => table?.rows.find(r => r.down_percent === downPct) ?? null,
    [table, downPct],
  );

  const cell = useMemo(
    () => row?.cells.find(c => c.term_months === termMonths) ?? null,
    [row, termMonths],
  );

  // ── Down in exact baht (work order #3) ────────────────────────────────────
  // The price table is a grid of whole down-PERCENTS, so an arbitrary baht
  // amount has no cell to point at. fn_fin1_quote_all answers the same
  // question the other way round: one row per active term at this exact down.
  const downAmountNum = downAmountDebounced === '' ? null : parseFloat(downAmountDebounced);
  const { data: quoteAll, error: quotesError, isFetching: quotesLoading } = useQuery({
    queryKey: ['fin1-quote-all', effectivePrice, downAmountNum, uplift, commissionPct],
    queryFn: () =>
      apiClient.rpc<{ quotes: QuoteRow[]; down?: DownBounds }>('fn_fin1_quote_all', {
        p_price: effectivePrice!,
        p_down: downAmountNum!,
        // Already inside p_price. Only used for the D-score with the uplift taken off.
        p_uplift: uplift,
        ...commParam,
      }),
    enabled: amountMode && effectivePrice != null && downAmountNum != null && downAmountNum > 0,
    placeholderData: keepPreviousData,
    staleTime: 60 * 1000,
    retry: false,
  });

  // A rejected down fails the whole call with one code per cause; the screen
  // reads the code, never compares the numbers itself.
  const downError = amountMode && quotesError instanceof ApiError
    && DOWN_ERROR_CODES.includes(quotesError.code)
    ? quotesError : null;
  const quotesErrorMsg = amountMode && quotesError ? translateApiError(quotesError, t) : '';
  const quotes = useMemo(
    () => (quotesError ? [] : (quoteAll?.quotes ?? [])).filter((q): q is QuoteRow & { term_months: number } =>
      q.error_code == null && q.term_months != null),
    [quoteAll, quotesError],
  );
  // The branch's down range in baht — from the answer, or from the rejection.
  const downBounds: DownBounds | null = downError
    ? (downError.messageParams as DownBounds | undefined) ?? null
    : quoteAll?.down ?? null;

  const quoteTerms = useMemo(() => quotes.map(q => q.term_months), [quotes]);
  const terms = amountMode && quoteTerms.length > 0 ? quoteTerms : tableTerms;
  const quote = useMemo(
    () => quotes.find(q => q.term_months === termMonths) ?? null,
    [quotes, termMonths],
  );

  // Snap selection into whatever list is current (first load, a rate change
  // that removed a term, or switching down mode). The chosen term survives a
  // down-% change (§3.6).
  useEffect(() => {
    if (!table) return;
    setDownPct(p => {
      if (p != null && p >= table.policy.min_down_percent && p <= table.policy.max_down_percent) return p;
      return table.policy.min_down_percent;
    });
  }, [table]);

  useEffect(() => {
    if (terms.length === 0) return;
    setTermMonths(tm => (tm != null && terms.includes(tm) ? tm : terms[terms.length - 1]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [terms.join(',')]);

  // ── "Customer says X/month" mode ───────────────────────────────────────────
  const [plan, setPlan] = useState<PlanByMonthly | null>(null);
  const [planError, setPlanError] = useState('');
  const [planLoading, setPlanLoading] = useState(false);
  const planSeq = useRef(0);

  // Cheapest installment reachable at this down-% (the longest active term).
  // Anything under it is FIN1_MONTHLY_TOO_LOW, so we already know the answer
  // and don't have to ask. Used to stay quiet while a number is half-typed:
  // "4", "45", "450" on the way to "4,500" are all below the floor, and the
  // debounce is shorter than a normal pause between digits — without this the
  // customer watches a red "lowest possible is X" flash after every keystroke.
  const monthlyFloor = useMemo(() => {
    if (amountMode) return quotes.length > 0 ? Math.min(...quotes.map(q => q.installment_amount ?? Infinity)) : null;
    return row ? Math.min(...row.cells.map(c => c.installment_amount)) : null;
  }, [amountMode, quotes, row]);
  const belowFloor = monthlyMode && monthlyFloor != null && parseFloat(monthlyStr) < monthlyFloor;
  const [floorNotice, setFloorNotice] = useState(false);

  useEffect(() => {
    const downReady = amountMode ? downAmountNum != null && downAmountNum > 0 : downPct != null;
    if (!monthlyMode || !model || !downReady) { setPlan(null); setPlanError(''); return; }
    // A rejected baht down already says why under the down box; the plan
    // would only repeat the same rejection.
    if (belowFloor || downError) { setPlan(null); setPlanError(''); setPlanLoading(false); return; }
    const seq = ++planSeq.current;
    setPlanLoading(true);
    const tm = setTimeout(async () => {
      try {
        const res = await apiClient.rpc<PlanByMonthly>('fn_fin1_plan_by_monthly', {
          p_monthly: parseFloat(monthlyStr),
          ...(amountMode ? { p_down_amount: downAmountNum } : { p_down_percent: downPct }),
          // Used mode has no catalog price to start from — send the manual
          // price directly (p_uplift is ignored when p_price is set, so the
          // uplift is already folded into effectivePrice).
          ...(usedMode
            ? { p_price: effectivePrice }
            : { p_model_id: model.model_id, p_uplift: uplift }),
          ...commParam,
        });
        if (seq === planSeq.current) { setPlan(res); setPlanError(''); }
      } catch (err) {
        if (seq === planSeq.current) {
          setPlan(null);
          if (dropCommission(err)) {
            setPlanError('');
          } else if (err instanceof ApiError && err.code === 'PRICING.VALIDATION.FIN1_MONTHLY_TOO_LOW') {
            const p = err.messageParams as { min_monthly?: number; at_term_months?: number } | undefined;
            setPlanError(t('fin1Calc.monthlyTooLow', {
              min: fmtCurrency(p?.min_monthly ?? 0),
              months: p?.at_term_months ?? terms[terms.length - 1] ?? 0,
            }));
          } else {
            setPlanError(translateApiError(err, t));
          }
        }
      } finally {
        if (seq === planSeq.current) setPlanLoading(false);
      }
    }, 300);
    return () => clearTimeout(tm);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monthlyMode, monthlyStr, downPct, uplift, model?.model_id, belowFloor, usedMode, effectivePrice,
    amountMode, downAmountNum, !!downError, commissionPct]);

  // The grid or the baht quotes refused the commission: the plan is no longer
  // adjustable — refetch without it and hide the section.
  useEffect(() => { dropCommission(tableError); dropCommission(quotesError); }, [tableError, quotesError]);

  // ── The selected cell, priced the way the contract would be ────────────────
  // Same price, down (baht) and term as the cell on screen — in the monthly
  // mode, the term the plan landed on. Debounced so sliding doesn't fire a call
  // per step.
  const cellArgs = commissionPolicy && table && termMonths != null
    ? {
        p_price: table.price,
        p_down: amountMode ? (quote?.down_payment ?? null) : (row?.down_amount ?? null),
        p_term: monthlyMode && plan ? plan.term_months : termMonths,
      }
    : null;
  const cellKey = cellArgs && cellArgs.p_down != null && !downError
    ? JSON.stringify({ ...cellArgs, ...commParam })
    : null;
  const [cellKeyDebounced, setCellKeyDebounced] = useState<string | null>(null);
  useEffect(() => {
    const tm = setTimeout(() => setCellKeyDebounced(cellKey), 300);
    return () => clearTimeout(tm);
  }, [cellKey]);
  const { data: cellQuote, error: cellQuoteError, isFetching: cellQuoteLoading } = useQuery({
    queryKey: ['fin1-quote', cellKeyDebounced],
    queryFn: () => apiClient.rpc<CellQuote>('fn_fin1_quote', JSON.parse(cellKeyDebounced!)),
    enabled: cellKeyDebounced != null,
    placeholderData: keepPreviousData,
    staleTime: 60 * 1000,
    retry: false,
  });
  useEffect(() => { dropCommission(cellQuoteError); }, [cellQuoteError]);

  // ── Monthly amount → the backend finds the commission (months stay) ───────
  // Re-priced a moment after typing stops, and again whenever the down, term or
  // price moves — the customer's amount stays, the commission follows it.
  const [targetError, setTargetError] = useState('');
  const [targetBusy, setTargetBusy] = useState(false);
  const targetSeq = useRef(0);
  // True while the user is typing in the box (until they leave it).
  const targetTypingRef = useRef(false);
  const targetAmount = commissionTarget ? parseFloat(monthlyStr) : null;
  const cellArgsKey = cellArgs && cellArgs.p_down != null ? JSON.stringify(cellArgs) : null;
  // The installments reachable at this down and term (0% … ceiling).
  const targetRange = cellQuote?.commission?.adjustable ? cellQuote.commission : null;

  const runTarget = async (settled: boolean) => {
    if (targetAmount == null || !cellArgs || cellArgs.p_down == null) return;
    // A half-typed amount is always below the lowest installment — stay quiet
    // until the user leaves the box.
    if (!settled && targetRange && targetAmount < targetRange.installment_min) { setTargetError(''); return; }
    const seq = ++targetSeq.current;
    setTargetBusy(true);
    try {
      // One or the other, never both: the amount replaces the commission.
      const res = await apiClient.rpc<CellQuote>('fn_fin1_quote', { ...cellArgs, p_installment: targetAmount });
      if (seq !== targetSeq.current) return;
      setTargetError('');
      setCommissionPct(res.commission.chosen_pct);
    } catch (err) {
      if (seq !== targetSeq.current) return;
      // The commission and the plan on screen stay as they were.
      if (!dropCommission(err)) setTargetError(translateApiError(err, t));
    } finally {
      if (seq === targetSeq.current) setTargetBusy(false);
    }
  };

  useEffect(() => {
    if (targetAmount == null) { targetSeq.current++; setTargetError(''); setTargetBusy(false); return; }
    const tm = setTimeout(() => { void runTarget(!targetTypingRef.current); }, 500);
    return () => clearTimeout(tm);
    // The months, down and price are what the user holds: moving one re-solves
    // the commission for the same amount.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runTarget reads the same inputs
  }, [targetAmount, cellArgsKey]);

  const changeCommission = (pct: number) => {
    setTargetError('');
    setCommissionPct(pct);
  };

  // While an amount is typed, one of months / commission is held (locked) and
  // the other follows the amount. Marked on both, so the shop sees which is which.
  const lockBadge = (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-warning-fg">
      <Lock size={12} />
      {t('fin1Calc.badgeLocked')}
    </span>
  );
  const followsBadge = (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-primary-fg">
      <RefreshCw size={12} />
      {t('fin1Calc.badgeFollows')}
    </span>
  );
  const showLocks = commissionPolicy != null && monthlyTyped;

  const pickTargetMode = (m: 'commission' | 'months') => {
    setTargetMode(m);
    setTargetError('');
    setFloorNotice(false);
  };

  // ── Picked phone ↔ address ─────────────────────────────────────────────────
  // Restore: select the phone from the address once the search returns it.
  useEffect(() => {
    if (pendingModelId == null || model || !searchResults) return;
    const found = searchResults.rows.find(m => m.model_id === pendingModelId);
    if (found) setModel(found);
    setPendingModelId(null);
  }, [searchResults, pendingModelId, model]);

  // Write: replace (not push), so switching phones doesn't fill the back history.
  useEffect(() => {
    const next = new URLSearchParams();
    const q = keyword.trim();
    if (q) next.set('q', q);
    const modelId = model?.model_id ?? pendingModelId;
    if (modelId != null) next.set('model', String(modelId));
    if (next.toString() !== searchParams.toString()) setSearchParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- searchParams is only compared, never a trigger
  }, [keyword, model, pendingModelId]);

  const pickModel = (m: ModelSearchRow) => {
    if (m.model_id !== model?.model_id) {
      setUplift(0);
      setMonthlyStr('');
      setPlan(null);
      setCondition('new');
      setUsedPriceStr('');
      setUsedPriceDebounced('');
      setDownMode('percent');
      setDownAmountStr('');
      setDownNotice(false);
    }
    setModel(m);
  };

  // Switching condition resets the uplift — the two conditions have different
  // bounds, so the old number is not necessarily still allowed.
  const pickCondition = (c: Condition) => {
    if (c === condition) return;
    setCondition(c);
    setUplift(0);
    setPlan(null);
    if (c === 'used' && usedPriceStr === '' && bounds?.used_retail_max != null) {
      // Seed with the top of the range — the staff negotiates downward.
      setUsedPriceStr(String(bounds.used_retail_max));
      setUsedPriceDebounced(String(bounds.used_retail_max));
    }
  };

  // A used price above the model's max is clamped for the query; tell the
  // staff which number is actually being used rather than silently disagreeing.
  const usedPriceClamped = usedMode && usedPriceRaw != null && usedPrice != null
    && usedPriceRaw !== usedPrice;

  const tableErrorMsg = tableError
    ? (tableError instanceof ApiError && tableError.code === 'PRICING.VALIDATION.FIN1_NO_RETAIL_PRICE'
      ? t('fin1Calc.noRetailPrice')
      : translateApiError(tableError, t))
    : '';

  // ── Summary numbers (quote row, table cell, or bank-style plan) ───────────
  // While the typed amount is still below the floor we hold the slider-derived
  // plan on screen rather than blanking the panel — the customer is mid-number,
  // not looking at an empty result.
  const summary = monthlyMode && !belowFloor && !downError
    ? (plan && {
        down: plan.down_payment,
        // ยอดจัด comes from the response, never price − down: the price
        // carries the uplift and the down is rounded by the DB (IMPLEMENT
        // 2026-11-25 fin1_calculator_financed_row).
        financed: plan.financed_amount,
        months: plan.term_months,
        monthly: plan.installment_amount,
        last: plan.last_installment_amount,
        total: plan.total_effective,
        docFee: plan.doc_fee_amount,
        exact: plan.exact,
        dScore: plan.d_score,
        dScoreExUplift: null,
      })
    : amountMode
    ? (quote && table && {
        down: quote.down_payment ?? downAmountNum ?? 0,
        financed: quote.financed_amount ?? null,
        months: quote.term_months,
        monthly: quote.installment_amount ?? 0,
        last: quote.last_installment_amount ?? 0,
        total: quote.total_effective ?? 0,
        // fn_fin1_quote_all doesn't carry the contract fee — it is a policy
        // figure, identical to the one the price table already returned.
        docFee: table.policy.doc_fee_amount,
        exact: true,
        dScore: quote.d_score,
        dScoreExUplift: quote.d_score_ex_uplift,
      })
    : (row && cell && table && {
        down: row.down_amount,
        financed: row.financed_amount,
        months: cell.term_months,
        monthly: cell.installment_amount,
        last: cell.last_installment_amount,
        total: cell.total_effective,
        docFee: table.policy.doc_fee_amount,
        exact: true,
        dScore: cell.d_score,
        dScoreExUplift: cell.d_score_ex_uplift,
      });

  // The answer to the typed amount, in one line under the box. Hidden while
  // it is being worked out or when the amount was refused (the alert says why).
  const targetResult = (() => {
    if (!monthlyTyped || targetError || !commissionPolicy) return null;
    if (commissionTarget) {
      const c = cellQuote?.commission;
      if (!c?.adjustable || targetBusy || cellQuote?.installment_amount !== targetAmount) return null;
      return t('fin1Calc.resultCommission', {
        pct: fmtCommissionPct(c.chosen_pct),
        earn: fmtCurrency(c.commission_amount),
      });
    }
    if (!plan || planLoading) return null;
    return plan.last_installment_amount !== plan.installment_amount
      ? t('fin1Calc.resultMonthsLast', { count: plan.term_months, last: fmtCurrency(plan.last_installment_amount) })
      : t('fin1Calc.resultMonths', { count: plan.term_months });
  })();

  // Fade the summary only when an answer is slow: each price step refetches the
  // table, and a fade on every step made the card blink while the slider moved.
  const summaryStale = useDelayedFlag(tableLoading || planLoading || quotesLoading, 400);

  const searchRows = searchResults?.rows ?? [];

  return (
    <PageNav
      panels={['list', 'detail']}
      mobileBreakpoint={1024}
      // Reopened from the address with a model: go straight to the plan on mobile.
      defaultPanel={pendingModelId != null ? 'detail' : undefined}
      className="h-dvh overflow-hidden"
    >
      {({ isMobile, isRoot, goTo, goBack }) => (
        <>
          {isMobile && (
            <MobileHeader className="mobile-header-bordered">
              <div className="mobile-header-start">
                {isRoot ? (
                  <button
                    className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current"
                    aria-label="Open menu"
                    onClick={() => window.dispatchEvent(new CustomEvent('sidemenu:open'))}
                  >
                    <ArrowRightFromLine size={18} />
                  </button>
                ) : (
                  <button
                    className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current"
                    aria-label={t('common.back')}
                    onClick={goBack}
                  >
                    <ArrowLeft size={18} />
                  </button>
                )}
              </div>
              <div className="mobile-header-title mobile-header-title-truncate">
                {t('nav.priceCheck')}
              </div>
              <div className="mobile-header-end w-nav" />
            </MobileHeader>
          )}
          {!isMobile && (
            <div className="flex-none px-4 py-2.5 border-b border-line flex items-center gap-4">
              <h1 className="heading-2">{t('nav.priceCheck')}</h1>
            </div>
          )}

          <div className={isMobile ? 'pagenav-panels' : 'flex flex-1 min-h-0'}>
            {/* ── Left: product rail ── */}
            <PageNavPanel id="list" className={isMobile ? '' : 'w-2/5 xl:w-1/3 border-r border-line flex flex-col'}>
              <div className="flex-none p-2 border-b border-line">
                <Input
                  value={keyword}
                  onChange={(e) => setKeyword(e.target.value)}
                  placeholder={t('fin1Calc.searchPlaceholder')}
                  startIcon={<Search size={16} />}
                  endIcon={isBelowSearchMin(keyword)
                    ? <span className="text-[11px] whitespace-nowrap">
                        {t('common.searchMinCharsShort', { n: SEARCH_MIN_CHARS })}
                      </span>
                    : undefined}
                  size="sm"
                  className="w-full"
                  autoFocus={!isMobile}
                />
              </div>
              <DataTable<ModelSearchRow>
                data={searchRows}
                getRowProps={r => ({ 'data-state': r.original.model_id === model?.model_id ? 'selected' : undefined })}
                enableKeyboardNav={!isMobile}
                keyboardActivateMode="manual"
                onRowActivate={r => pickModel(r.original)}
                renderRow={r => (
                  <button
                    type="button"
                    className="w-full text-left px-4 py-2.5 transition-colors cursor-pointer"
                    onClick={() => { pickModel(r.original); if (isMobile) goTo('detail'); }}
                  >
                    <div className="min-w-0 text-sm font-medium truncate">{modelLabel(r.original)}</div>
                    <div className="min-w-0 text-xs text-subtle truncate">{modelSubLabel(r.original)}</div>
                  </button>
                )}
                className={`flex-1 min-h-0 panel-datatable ${searching ? 'opacity-60' : ''} transition-opacity`}
                noResults={
                  <div className="p-8 text-center text-subtler text-sm">
                    {debounced.length === 0
                      ? t('fin1Calc.railHint')
                      : searching ? t('common.loading') : t('common.noData')}
                  </div>
                }
              />
            </PageNavPanel>

            {/* ── Right: negotiation panel ── */}
            <PageNavPanel id="detail" className={isMobile ? '' : 'flex-1 min-w-0 flex flex-col'}>
              {model ? (
                <>
                  <div className="flex-none flex items-center h-panel-header-h px-4 border-b border-line gap-2 min-w-0">
                    <span className="text-sm font-medium truncate">{modelLabel(model)}</span>
                    <span className="text-xs text-subtle truncate">{modelSubLabel(model)}</span>
                  </div>
                  <div className="@container flex-1 overflow-auto better-scroll px-4 py-3">
                    <div className="flex flex-col gap-4 @3xl:grid @3xl:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] @3xl:gap-8 @3xl:items-start">
                      <div className="flex flex-col gap-4">
                        {tableErrorMsg && (
                          <div className="alert alert-warning">
                            <XCircle size={16} />
                            <span>{tableErrorMsg}</span>
                          </div>
                        )}

                        {/* ── มือ 1 / มือสอง ─────────────────────────────── */}
                        {hasUsed && (
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="form-label mb-0">{t('fin1Calc.conditionTitle')}</span>
                            <div className="flex items-center gap-1">
                              <Button
                                size="sm"
                                variant={condition === 'new' ? 'solid' : 'outline'}
                                color={condition === 'new' ? 'primary' : 'default'}
                                onClick={() => pickCondition('new')}
                              >
                                {t('fin1Calc.conditionNew')}
                              </Button>
                              <Button
                                size="sm"
                                variant={condition === 'used' ? 'solid' : 'outline'}
                                color={condition === 'used' ? 'primary' : 'default'}
                                onClick={() => pickCondition('used')}
                              >
                                {t('fin1Calc.conditionUsed')}
                              </Button>
                            </div>
                          </div>
                        )}

                        {/* ── Used-device price (replaces the catalog price) ── */}
                        {usedMode && bounds && (
                          <div className="flex flex-col">
                            <label className="form-label">{t('fin1Calc.usedPriceLabel')}</label>
                            <div className="w-full max-w-56">
                              <MaskedInput
                                mask="number"
                                decimalScale={0}
                                size="lg"
                                className="w-full fin1-amount-input"
                                value={usedPriceStr}
                                onChange={(raw) => setUsedPriceStr(raw)}
                              />
                            </div>
                            <span className={`text-xs mt-1 tabular-nums ${usedPriceClamped ? 'text-warning-fg' : 'text-subtle'}`}>
                              {t('fin1Calc.usedPriceHint', {
                                max: fmtCurrency(bounds.used_retail_max),
                              })}
                            </span>
                          </div>
                        )}

                        {table && (
                          <>
                            {/* ── Price + uplift ─────────────────────────── */}
                            <div className="flex flex-col gap-2">
                              <div className="flex items-baseline gap-2">
                                <span className="form-label mb-0">{t('fin1Calc.priceUplift')}</span>
                                {/* Always shown, +0 included, so the row keeps its height
                                    when the slider leaves 0 (same as the down figure). */}
                                <span className="text-2xl font-semibold tabular-nums leading-none">
                                  +{fmtCurrency(uplift)}
                                </span>
                              </div>
                              {/* The MODEL's own bound for the selected condition —
                                  policy.uplift_max is the holding ceiling and would
                                  offer values the server rejects (work order #2). */}
                              {upliftMax > 0 && (
                                <div className="flex flex-col gap-1">
                                  <Slider
                                    value={uplift}
                                    onChange={(v) => setUplift(snapUplift(v, upliftMin, upliftMax))}
                                    min={0}
                                    max={upliftMax}
                                    step={UPLIFT_STEP}
                                  />
                                  <div className="flex justify-between text-[11px] text-subtler tabular-nums">
                                    <span>+0</span>
                                    <span>+{fmtCurrency(upliftMax)}</span>
                                  </div>
                                </div>
                              )}
                              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 tabular-nums">
                                {/* Shown at +0 too: appearing only once the price moves made
                                    this line wrap on a phone and push the sliders down. */}
                                {table.base_price != null && (
                                  <span className="text-sm text-subtle">
                                    {fmtCurrency(usedMode ? usedPrice : table.base_price)} + {fmtCurrency(uplift)} =
                                  </span>
                                )}
                                <span className="text-3xl font-semibold leading-none">{fmtCurrency(table.price)}</span>
                                <span className="text-sm text-subtle">{t('fin1Calc.baht')}</span>
                                {table.guarantee_days != null && (
                                  <span className="inline-flex items-center gap-1 text-xs text-success-fg">
                                    <ShieldCheck size={13} />
                                    {t('fin1Calc.guaranteeDays', { days: table.guarantee_days })}
                                  </span>
                                )}
                              </div>
                            </div>

                            {/* ── Down: % slider or exact baht ───────────── */}
                            <div className="flex flex-col gap-1">
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <div className="flex flex-wrap items-baseline gap-x-2">
                                  <span className="form-label mb-0">{t('fin1Calc.downTitle')}</span>
                                  {amountMode ? (
                                    quote?.down_payment != null && (
                                      <>
                                        <span className="text-2xl font-semibold tabular-nums leading-none">
                                          {fmtCurrency(quote.down_payment)}
                                        </span>
                                        <span className="text-sm text-subtle tabular-nums">
                                          {t('fin1Calc.baht')}
                                          {quote.down_percent != null && ` · ${quote.down_percent}%`}
                                        </span>
                                      </>
                                    )
                                  ) : row && downPct != null && (
                                    <>
                                      <span className="text-2xl font-semibold tabular-nums leading-none">
                                        {fmtCurrency(row.down_amount)}
                                      </span>
                                      <span className="text-sm text-subtle tabular-nums">
                                        {t('fin1Calc.baht')} · {downPct}%
                                      </span>
                                    </>
                                  )}
                                </div>
                                <div className="flex items-center gap-1">
                                  <Button
                                    size="sm"
                                    variant={!amountMode ? 'solid' : 'outline'}
                                    color={!amountMode ? 'primary' : 'default'}
                                    onClick={() => { setDownMode('percent'); setDownNotice(false); }}
                                  >
                                    {t('fin1Calc.downByPercent')}
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant={amountMode ? 'solid' : 'outline'}
                                    color={amountMode ? 'primary' : 'default'}
                                    onClick={() => {
                                      setDownMode('amount');
                                      // Seed the box from whatever the % slider
                                      // was resting on, so the numbers don't jump —
                                      // rounded up to the baht step the server
                                      // requires (a % of the price rarely lands on it).
                                      if (downAmountStr === '' && row) {
                                        const unit = table.policy.rounding_unit ?? 10;
                                        const seeded = String(Math.ceil(row.down_amount / unit) * unit);
                                        setDownAmountStr(seeded);
                                        setDownAmountDebounced(seeded);
                                      }
                                    }}
                                  >
                                    {t('fin1Calc.downByAmount')}
                                  </Button>
                                </div>
                              </div>

                              {amountMode ? (
                                <div className="w-full max-w-56">
                                  <MaskedInput
                                    mask="number"
                                    decimalScale={0}
                                    size="lg"
                                    className="w-full fin1-amount-input"
                                    value={downAmountStr}
                                    onChange={(raw) => { setDownAmountStr(raw); setDownNotice(false); }}
                                    // Same rule as the monthly box: a half-typed
                                    // amount is always below the minimum, so the
                                    // guidance waits for blur.
                                    onBlur={() => setDownNotice(true)}
                                  />
                                </div>
                              ) : downPct != null && row ? (
                                <>
                                  <Slider
                                    value={downPct}
                                    onChange={(v) => setDownPct(Math.round(v))}
                                    min={table.policy.min_down_percent}
                                    max={table.policy.max_down_percent}
                                    step={1}
                                    showMinMax
                                  />
                                  {/* Percents come from the rows the server actually priced,
                                      so a chip can never point at a down the branch's
                                      policy doesn't allow. */}
                                  <DownPercentChips
                                    percents={(table.rows ?? []).map(r => r.down_percent)}
                                    value={downPct}
                                    onChange={setDownPct}
                                  />
                                </>
                              ) : null}

                              {amountMode && downBounds?.min_down_amount != null && downBounds.max_down_amount != null && (
                                <span className="text-xs text-subtle tabular-nums">
                                  {t('fin1Calc.downRange', {
                                    min: fmtCurrency(downBounds.min_down_amount),
                                    max: fmtCurrency(downBounds.max_down_amount),
                                  })}
                                </span>
                              )}

                              {/* A down rejection waits for blur — a half-typed
                                  amount is always below the minimum. Anything
                                  else shows at once. */}
                              {quotesErrorMsg && (!downError || downNotice) && (
                                <div className="alert alert-warning">
                                  <XCircle size={16} />
                                  <span className="flex flex-col gap-2">
                                    <span>{quotesErrorMsg}</span>
                                    {downError?.code === 'PRICING.VALIDATION.FIN1_DOWN_NOT_ROUNDED'
                                      && downBounds?.rounded_down != null && downBounds.rounded_up != null && (
                                      <span className="flex gap-2">
                                        {[downBounds.rounded_down, downBounds.rounded_up].map(v => (
                                          <Button
                                            key={v}
                                            size="sm"
                                            variant="outline"
                                            onClick={() => {
                                              setDownAmountStr(String(v));
                                              setDownAmountDebounced(String(v));
                                              setDownNotice(false);
                                            }}
                                          >
                                            {fmtCurrency(v)}
                                          </Button>
                                        ))}
                                      </span>
                                    )}
                                  </span>
                                </div>
                              )}
                            </div>

                            {/* ── Months ─────────────────────────────────── */}
                            {termMonths != null && terms.length > 0 && (
                              <div className={`flex flex-col gap-1 ${monthlyMode ? 'opacity-50' : ''}`}>
                                <div className="flex flex-wrap items-baseline gap-x-2">
                                  <span className="form-label mb-0">
                                    {monthlyMode && plan && !showLocks ? t('fin1Calc.termFromMonthly') : t('fin1Calc.termTitle')}
                                  </span>
                                  <span className="text-2xl font-semibold tabular-nums leading-none">
                                    {monthlyMode && plan ? plan.term_months : termMonths}
                                  </span>
                                  <span className="text-sm text-subtle">{t('fin1Calc.monthsUnit')}</span>
                                  {showLocks && (commissionTarget ? lockBadge : followsBadge)}
                                </div>
                                <Slider
                                  value={terms.indexOf(termMonths)}
                                  onChange={(v) => {
                                    const idx = Math.min(terms.length - 1, Math.max(0, Math.round(v)));
                                    setTermMonths(terms[idx]);
                                  }}
                                  min={0}
                                  max={terms.length - 1}
                                  step={1}
                                  disabled={monthlyMode}
                                />
                                <div className="flex justify-between text-[11px] text-subtler tabular-nums">
                                  <span>{t('fin1Calc.months', { count: terms[0] })}</span>
                                  <span>{t('fin1Calc.months', { count: terms[terms.length - 1] })}</span>
                                </div>
                              </div>
                            )}

                            {/* ── Shop commission (adjustable plans only) ── */}
                            {commissionPolicy && (
                              <CommissionChooser
                                policy={commissionPolicy}
                                pct={commissionPct ?? commissionPolicy.ceiling_pct}
                                onPct={changeCommission}
                                commission={cellQuote?.commission?.adjustable ? cellQuote.commission : null}
                                financed={cellQuote?.financed_amount ?? null}
                                dim={cellQuoteLoading || targetBusy || cellKey !== cellKeyDebounced}
                                badge={showLocks ? (commissionTarget ? followsBadge : lockBadge) : undefined}
                                sliderDisabled={commissionTarget}
                                t={t}
                              />
                            )}

                            {/* ── Customer's target monthly ──────────────── */}
                            {/* One card: the amount, what the system finds for it,
                                and the answer in one line under the box. */}
                            <div className="rounded-md border border-line px-4 py-3 flex flex-col gap-2">
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <label className="form-label mb-0">{t('fin1Calc.monthlyTarget')}</label>
                                {commissionPolicy && (
                                  <div
                                    role="radiogroup"
                                    aria-label={t('fin1Calc.monthlyTarget')}
                                    className="inline-flex rounded-md border border-line overflow-hidden text-sm"
                                  >
                                    {(['commission', 'months'] as const).map(m => (
                                      <button
                                        key={m}
                                        type="button"
                                        role="radio"
                                        aria-checked={targetMode === m}
                                        onClick={() => pickTargetMode(m)}
                                        className={`px-3 py-1 transition-colors cursor-pointer border-none ${
                                          targetMode === m
                                            ? 'bg-primary text-primary-contrast font-medium'
                                            : 'bg-transparent text-subtle hover:bg-item-hover-bg hover:text-fg'
                                        }`}
                                      >
                                        {m === 'commission' ? t('fin1Calc.targetFindCommission') : t('fin1Calc.targetFindMonths')}
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </div>
                              <div className="w-full max-w-56">
                                <MaskedInput
                                  mask="number"
                                  decimalScale={0}
                                  size="lg"
                                  className="w-full fin1-amount-input"
                                  value={monthlyStr}
                                  onChange={(raw) => { targetTypingRef.current = true; setMonthlyStr(raw); setFloorNotice(false); setTargetError(''); }}
                                  // A too-low amount stays silent while it is
                                  // being typed; on blur the customer has settled
                                  // on it, so the guidance is finally worth showing.
                                  onBlur={() => {
                                    targetTypingRef.current = false;
                                    if (commissionTarget) void runTarget(true);
                                    else setFloorNotice(belowFloor);
                                  }}
                                  placeholder={amountMode
                                    ? (quote?.installment_amount != null ? fmtCurrency(quote.installment_amount) : '')
                                    : (cell ? fmtCurrency(cell.installment_amount) : '')}
                                  // The icon slot is pointer-events:none until
                                  // onEndIconClick marks it clickable, so the
                                  // handler has to go here — a <button> nested
                                  // in the slot never receives the click.
                                  endIcon={monthlyStr ? <X size={14} /> : undefined}
                                  onEndIconClick={monthlyStr
                                    ? () => { setMonthlyStr(''); setFloorNotice(false); setTargetError(''); }
                                    : undefined}
                                  reserveIconSlots
                                />
                              </div>
                              {targetResult ? (
                                <span className="text-sm font-medium tabular-nums inline-flex items-center gap-1.5">
                                  <ArrowRight size={14} className="text-primary-fg shrink-0" />
                                  {targetResult}
                                </span>
                              ) : (
                              <span className="text-xs text-subtle tabular-nums">
                                {commissionPolicy && targetMode === 'commission'
                                  ? (targetRange
                                    ? t('fin1Calc.targetCommissionHint', {
                                        min: fmtCurrency(targetRange.installment_min),
                                        max: fmtCurrency(targetRange.installment_max),
                                      })
                                    : t('fin1Calc.targetCommissionHintBare'))
                                  : commissionPolicy ? t('fin1Calc.targetMonthsHint') : t('fin1Calc.monthlyTargetHint')}
                              </span>
                              )}
                            </div>

                            {(targetError || planError || (floorNotice && belowFloor && monthlyFloor != null)) && (
                              <div className="alert alert-warning">
                                <XCircle size={16} />
                                <span>
                                  {targetError || planError || t('fin1Calc.monthlyTooLow', {
                                    min: fmtCurrency(monthlyFloor ?? 0),
                                    months: terms[terms.length - 1] ?? 0,
                                  })}
                                </span>
                              </div>
                            )}
                          </>
                        )}

                        {!table && tableLoading && (
                          <div className="p-6 text-center text-subtle text-sm">{t('common.loading')}</div>
                        )}
                      </div>

                      {/* ── Summary ────────────────────────────────────── */}
                      {summary && (
                        <div className="order-first @3xl:order-none @3xl:sticky @3xl:top-0">
                          <div className={`rounded-md border border-line overflow-hidden ${summaryStale ? 'opacity-60' : ''} transition-opacity`}>
                            <div className="px-4 py-3 bg-surface flex flex-col gap-1">
                              <div className="text-sm text-subtle">{t('fin1Calc.summaryTitle')}</div>
                              {(() => {
                                const headline = t('fin1Calc.summaryMonthly', {
                                  amount: fmtCurrency(summary.monthly),
                                  count: summary.last !== summary.monthly ? summary.months - 1 : summary.months,
                                });
                                return (
                                  <div className="text-2xl @3xl:text-3xl font-semibold tabular-nums">
                                    <LiveNumber value={headline} className="origin-left" />
                                  </div>
                                );
                              })()}
                              {/* Always takes its line, hidden when the last installment is the
                                  same: on a phone the box sits above the sliders, so a line that
                                  comes and goes while the down slider moves pulls the slider out
                                  from under the finger. */}
                              <div
                                className={`text-base @3xl:text-lg tabular-nums ${summary.last === summary.monthly ? 'invisible' : ''}`}
                                aria-hidden={summary.last === summary.monthly || undefined}
                              >
                                <LiveNumber value={summary.last} className="origin-left">
                                  {t('fin1Calc.summaryLast', { amount: fmtCurrency(summary.last) })}
                                </LiveNumber>
                              </div>
                              {monthlyMode && plan && !plan.exact && (
                                <div className="text-xs text-warning-fg">
                                  {t('fin1Calc.notExact', { count: plan.term_months, amount: fmtCurrency(plan.installment_amount) })}
                                </div>
                              )}
                              {/* Both lines stay, with a dash when there is no score (the
                                  "ex uplift" one only exists while the price is raised), so
                                  moving the price slider off +0 doesn't push the sliders down. */}
                              <DScoreLine score={summary.dScore} size={16} showEmpty />
                              <DScoreLine score={summary.dScoreExUplift} size={16} label={t('dScore.exUplift')} showEmpty />
                            </div>
                            <div className="border-t border-line">
                              {[
                                { label: t('fin1Calc.rowDown'), value: fmtCurrency(summary.down) },
                                { label: t('fin1Plan.rowFinanced'), value: summary.financed != null ? fmtCurrency(summary.financed) : '—' },
                                { label: t('fin1Calc.rowMonths'), value: String(summary.months), suffix: t('fin1Calc.monthsUnit') },
                                { label: t('fin1Calc.rowTotal'), value: fmtCurrency(summary.total) },
                                { label: t('fin1Calc.rowDocFee'), value: fmtCurrency(summary.docFee), suffix: t('fin1Calc.docFeeWhen') },
                              ].map((r, i) => (
                                <div key={i} className="flex items-baseline justify-between gap-2 px-4 py-2 border-b border-line last:border-b-0">
                                  <span className="text-sm text-subtle">{r.label}</span>
                                  <span className="flex items-baseline gap-1.5 min-w-0">
                                    <LiveNumber value={r.value} className="text-xl font-semibold tabular-nums leading-none origin-right">{r.value}</LiveNumber>
                                    {r.suffix && <span className="text-xs text-subtle truncate">{r.suffix}</span>}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </>
              ) : (
                <div className="flex-1 h-full flex flex-col items-center justify-center text-subtler gap-2">
                  <Calculator size={28} className="opacity-30" />
                  <div className="text-sm">{t('fin1Calc.pickHint')}</div>
                </div>
              )}
            </PageNavPanel>
          </div>
        </>
      )}
    </PageNav>
  );
}
