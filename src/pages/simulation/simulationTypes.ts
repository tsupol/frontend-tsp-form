// Simulation (ภาพจำลองสาขา) — UI_SUMMARY/156_SIMULATION.md §2.
// One call to fn_simulation_live = one company's rooms, today's money and the
// customers standing in them. Every "who stands where" and every money figure
// is decided by the DB; the page only draws. Fields that the viewer may not see
// arrive as null together with a false can_see_* flag (§3) — the flag, never
// the role, decides what is drawn.

import { situationText } from '../../lib/situation';

export const SIMULATION_PERMISSION = 'REPORT.SIMULATION.VIEW';
export const SIMULATION_PATH = '/admin/simulation';

export type CompanyType = 'OPERATING' | 'FINANCIER';
export type ViewerScope = 'GLOBAL' | 'HOLDING' | 'COMPANY' | 'BRANCH';

export interface SimCompany {
  id: number;
  name: string;
  company_type: CompanyType;
  branch_count: number;
  opened_today: number;
}

export interface SimOpened {
  code: string;
  asset: string;
  product: string;
  grade: string;
  financed: number;
  commission: number;
  future: number | null;
  profit: number | null;
  investment: number | null;
  months: number;
  down: number;
  device_price: number;
  down_pct: number | null;
  // mig 1630 — the contract's terms. Optional until the migration is live on
  // every server; once live they're never null (0 / "" = none). Not flag-hidden.
  /** Per-installment amount; 0 = none → fall back to `{code} ({months}m)`. */
  installment?: number;
  /** Serial of the device issued; "" = none → no serial part. */
  serial?: string;
  /** The shop's selling price (FINANCIER line "ขาย … + อัพ …"). */
  sale_price?: number;
  /** Uplift; FINANCIER sale_price + uplift = device_price. Never worked out here. */
  uplift?: number;
}

/** chat[] — one seated customer = one contract with unread messages (§2e, mig 1628). */
export interface SimChat {
  /** Contract id — a different set from waiting[].id; the same contract can be in both. */
  id: number;
  branch_id: number;
  code: string;
  /** Customer messages staff haven't read yet. */
  unread: number;
  /** Minutes since the oldest unread message. */
  age_min: number;
  /** mig 1653 — the customer's situation, same value as v_branch_chat_list. Colours the
   *  bubble (src/lib/situation.ts); null = the contract no longer collects. */
  situation_code?: string | null;
  /** Days overdue · 0 = not overdue. */
  overdue_days?: number | null;
  /** mig 1654 — the collector holding the contract; null = nobody. Holding ≠ overdue. */
  collector_user_id?: number | null;
  collector_name?: string | null;
}

export type HqPoolKind = 'CREDIT' | 'PAYOUT' | 'CUSTOMER_SERVICE';

export interface HqCreditDay { day: string; submitted: number; approved: number; returned: number }
export interface HqPayoutDay { day: string; unchecked: number; checked: number; in_payout: number; pending: number; paid: number }

/** hq.pools[] — one room per company pool, ordered CREDIT → PAYOUT → CUSTOMER_SERVICE (§2f). */
export interface HqPool {
  id: number;
  kind: HqPoolKind;
  name: string;
  members: number;
  active_today: number;
  branch_ids: number[];
  /** CREDIT: requests to check · PAYOUT: close-outs to check · CUSTOMER_SERVICE: null. */
  waiting: number | null;
  /** PAYOUT only (฿). */
  pending: number | null;
  paid: number | null;
  /** CUSTOMER_SERVICE only; null when can_see_chat is false. */
  unread: number | null;
  unread_threads: number | null;
  oldest_unread_min: number | null;
  /** CREDIT: HqCreditDay · PAYOUT: HqPayoutDay (a day "" row = older backlog, first) · CS: []. */
  days: (HqCreditDay | HqPayoutDay)[];
}

export interface HqCase {
  id: number;
  pool_id: number;
  branch_id: number;
  code: string;
  status: 'SUBMITTED' | 'APPROVED' | 'RETURNED' | 'WITHDRAWN';
  seq: number;
  age_min: number;
  product: string;
}

export interface HqSettlement {
  id: number;
  /** 0 = the shop isn't tied to a payout pool. */
  pool_id: number;
  branch_id: number;
  code: string;
  status: string;
  checked: boolean;
  /** The payout bill it went out on; 0 = not in a payout run yet. */
  bill_id: number;
  amount: number;
  /** Day the shop submitted the close-out. */
  day: string;
  age_min: number;
}

export type HqTeamKind = 'COLLECTION' | 'REPO' | 'LEGAL';

/** hq.teams[] (mig 2059, WO 2026-12-18): a room per collection pool, then repo, then legal,
 *  after the hq.pools rooms. `id` is a collection pool's own number (another set from
 *  hq.pools[].id), null for repo / legal — never send it as p_pool_id. */
export interface HqTeam {
  /** "COLLECTION:<id>" · "REPO" · "LEGAL" — the React key. */
  key: string;
  id: number | null;
  kind: HqTeamKind;
  /** The pool's own name; null = the kind's word. */
  name: string | null;
  members: number;
  active_today: number;
  /** COLLECTION: overdue contracts of its shops · REPO: to repossess · LEGAL: with legal. */
  waiting: number;
  /** COLLECTION only: of `waiting`, sent on to repo / legal. */
  with_repo: number | null;
  with_legal: number | null;
  /** REPO only: to repossess, someone has picked it. */
  picked: number | null;
  done_today: number;
  /** One row per hq.days; `done` means what done_today means, on that day. */
  days: { day: string; done: number }[];
  /** COLLECTION: its shops · REPO / LEGAL: [] (the whole company). */
  branch_ids: number[];
}

export interface SimHq {
  /** The last 4 days, oldest → today. */
  days: string[];
  /** Open close-outs of shops not tied to a payout pool; > 0 → a warning. */
  no_pool: number;
  pools: HqPool[];
  cases: HqCase[];
  settlements: HqSettlement[];
  /** mig 2059 — absent from an older answer: no extra rooms, no error. */
  teams?: HqTeam[];
  /** mig 2059 — overdue contracts of shops in no collection pool; > 0 → a warning. */
  collection_no_pool?: number;
}

/** Every room of the building in drawing order: hq.pools, then hq.teams. A room's index is its
 *  place here, so a pool's index is still its index in hq.pools (seats, flights rely on it). */
export type HqRoom = { kind: 'pool'; pool: HqPool } | { kind: 'team'; team: HqTeam };
export const hqRoomsOf = (hq: SimHq | null | undefined): HqRoom[] => (hq
  ? [...hq.pools.map(pool => ({ kind: 'pool' as const, pool })), ...(hq.teams ?? []).map(team => ({ kind: 'team' as const, team }))]
  : []);

export interface SimPayoutDay {
  day: string;
  pending: number;
  paid: number;
}

export interface SimBranch {
  id: number;
  code: string;
  name: string;
  type: 'INTERNAL' | 'DEAL_PARTNER';
  company_id: number;
  company: string;
  company_type: CompanyType;
  day_closed: boolean;
  cash: number;
  transfer: number;
  wallet: number;
  received: number;
  /** Old figure: counts only bills with no contract. Not shown since WO 2055; the page
   *  overwrites it with the figure it shows (see SimulationPage). */
  retail: number;
  /** WO 2055 §2: today's retail, the company's share (sold − returned). */
  retail_company?: number | null;
  /** WO 2055 §2: today's retail, the holding's share. */
  retail_holding?: number | null;
  service: number;
  /** WO 2055 §2: late fees actually collected today; null for a deal-partner shop. */
  late_fee_collected?: number | null;
  other: number;
  opened_today: number;
  financed: number;
  commission: number;
  down: number;
  device_price: number;
  down_pct: number | null;
  future: number | null;
  profit: number | null;
  investment: number | null;
  capital_years: number | null;
  payout: number;
  pending_payout: number;
  pending_older: number;
  pending_before: number;
  pending_bills: number;
  pending_ready: number;
  payout_days: SimPayoutDay[];
  opened: SimOpened[];
  /** Contracts of this branch in a collector's hand today (held at day open + handed out
   *  since; paid ones still count) · null = the viewer is a deal partner shop (mig 1729). */
  dunning_in_hand: number | null;
  /** Contacted today (anyone, any way) OR paid today — the bar's filled part. */
  dunning_done: number | null;
  /** Paid today (≤ done) — the bar's gold part. */
  dunning_paid: number | null;
}

export interface SimWaiting {
  id: number;
  branch_id: number;
  code: string;
  state: string;
  age_min: number;
  months: number;
  /** The model the contract was priced on, before any device is bound (mig 1624).
   *  "" = no model chosen yet (a real value: print nothing, not a placeholder). */
  product: string;
  /** AT- of the bound or reserved device; "" when there is none. */
  asset: string;
  // mig 1635 — the same terms opened[] carries, for a contract not signed yet. Optional
  // until it is live everywhere; 0 / "" = not set yet (a DRAFT before pricing) → drop that part.
  grade?: string;
  down?: number;
  installment?: number;
  serial?: string;
  sale_price?: number;
  uplift?: number;
  /** FINANCIER only (operating: 0 / 0 / null). Never worked out here. */
  financed?: number;
  device_price?: number;
  down_pct?: number | null;
}

export interface SimulationData {
  generated_at: string;
  refresh_sec: number;
  viewer_scope: ViewerScope;
  company_id: number;
  can_see_profit: boolean;
  can_see_future: boolean;
  can_see_collection: boolean;
  companies: SimCompany[];
  branches: SimBranch[];
  waiting: SimWaiting[];
  /** false → chat is [] and nothing about chat is drawn (§3). */
  can_see_chat?: boolean;
  chat?: SimChat[];
  /** false → hq is null: no company building at all (§3). */
  can_see_hq?: boolean;
  hq?: SimHq | null;
}

/** Portrait iPad: the page's own narrow layout (simulation.css uses the same width). */
export const NARROW_QUERY = '(max-width: 1023px)';

/** `12,345` / `2,770.5` — the contract-terms lines carry no ฿ (NOTICE 1630). */
export const plainNum = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });

/** `CT-… • 4,200 + 2,770 x 13m`; without a per-installment amount, the old `CT-… (13m)` (§6d). */
export function termsOf(o: Pick<SimOpened, 'code' | 'months' | 'down' | 'installment'>) {
  if (!o.installment || !o.months) return codeOf(o.code, o.months);
  return `${o.code} • ${plainNum(o.down)} + ${plainNum(o.installment)} x ${o.months}m`;
}

/** `AT-… • M9VM2NJLWX`; no serial → just the asset. */
export const assetOf = (asset: string, serial?: string) => (asset && serial ? `${asset} • ${serial}` : asset || serial || '');

/** fn_installments_collection_monthly — a plain array (older RPC, no envelope). §7 */
export interface CollectionMonth {
  month: string;
  expected_total: number;
  collected_total: number;
  collected_on_time: number;
  collected_late: number;
  collection_pct: number | null;
  installments_due: number;
  installments_paid: number;
}

/** What the opened-contracts / collection windows show (156 §7c, owner 11-15): the picked
 *  shop, or the whole company from the button pair on the branch card. */
export type SimPanelTarget =
  | { scope: 'branch'; branch: SimBranch }
  | {
    scope: 'company';
    companyId: number;
    name: string;
    companyType: CompanyType;
    /** branches[] of fn_simulation_live — a holding user's opened-contracts rows cover every
     *  company of the holding, so only rows of these branches are kept. */
    branchIds: number[];
  };

export const panelTargetKey = (t: SimPanelTarget) => (t.scope === 'branch' ? `b${t.branch.id}` : `c${t.companyId}`);

const BANGKOK = 'Asia/Bangkok';

/** `YYYY-MM` of an ISO instant in Thai time — "this month" of the screen comes from generated_at, never the device clock. */
export function bangkokYearMonth(iso: string): { year: number; month: number } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: BANGKOK, year: 'numeric', month: '2-digit' }).formatToParts(new Date(iso));
  const year = Number(parts.find(p => p.type === 'year')?.value);
  const month = Number(parts.find(p => p.type === 'month')?.value);
  return { year, month };
}

/** First day of (year, month + delta) as YYYY-MM-DD. */
export function monthStart(year: number, month: number, delta: number): string {
  const d = new Date(Date.UTC(year, month - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

/** `YYYY-MM-DD` of an instant in Thai time. */
export const bangkokDay = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone: BANGKOK, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));

export function bangkokClock(d: Date): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: BANGKOK, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(d);
}

/** Whole baht, `฿12,345` (§2b). */
export const baht = (n: number | null | undefined) => `฿${Math.round(n ?? 0).toLocaleString('en-US')}`;

/** `฿2.09M` for bar labels in the collection chart (§7). */
export const compactBaht = (n: number) => `฿${new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 }).format(n)}`;

// Annual % (owner KB #496): sum numerators and denominators first, never average percentages.
export const COLLECT_RATE = 0.9;
export const annualPct = (profit: number, capitalYears: number) =>
  (capitalYears > 0 ? `${((profit / capitalYears) * 100).toFixed(1)}%` : '—');
export const annualAtRate = (future: number, investment: number, capitalYears: number) =>
  annualPct(COLLECT_RATE * future - investment, capitalYears);

// Down payment % of device price (mig 1612): `20%` when whole, else `22.7%`, null → `—` (§6d).
export const downPct = (pct: number | null | undefined) => (pct == null ? '—' : `${+pct.toFixed(1)}%`);
// The company card sums every room's down and device price first, never averages the rooms' % (§5).
export const downPctOf = (down: number, devicePrice: number) =>
  downPct(devicePrice > 0 ? (down / devicePrice) * 100 : null);

// ── Wording: the DB sends codes, the screen owns the words (§8) ──────────────
type T = (key: string, opts?: Record<string, unknown>) => string;

/** A collection / repo / legal room's name: the pool's own, else the kind's word (WO 2059 §1). */
export const teamName = (t: T, team: HqTeam) => team.name || t(`simulation.hq.kind_${team.kind}`);

export const stateLabel = (t: T, state: string) => t(`simulation.state.${state}`, { defaultValue: state });

export function gradeLabel(t: T, grade: string) {
  if (!grade) return '—';
  return t(`simulation.grade.${grade}`, { defaultValue: t('simulation.grade.USED') });
}

/** `CT-2611-000000-1 (18m)` — no brackets until a rate has been picked. */
export const codeOf = (code: string, months: number) => (months > 0 ? `${code} (${months}m)` : code);

/** Contracts stuck awaiting signature for days are real, so age runs up to days (§2c). */
export function ageText(t: T, min: number) {
  if (min < 60) return t('simulation.ageMin', { n: min });
  if (min < 1440) return t('simulation.ageHour', { n: Math.floor(min / 60) });
  return t('simulation.ageDay', { n: Math.floor(min / 1440) });
}

/** A waiting chat customer in one line for the shop card's list (§2e, owner 11-11):
 *  `CT-… · Overdue 12 days · with nongpleng · 3 unread messages · waiting 5 min`.
 *  The note on the floor is two lines and builds its own parts (SimulationScene). */
export function chatterText(
  t: T,
  c: { code: string; unread: number; age: number; situation: string; overdueDays: number; collector: string },
) {
  return t('simulation.chatRow', {
    code: c.code,
    sit: situationText(t, c.situation || null, c.overdueDays),
    held: c.collector ? t('simulation.chatHeld', { name: c.collector }) : '',
    n: c.unread,
    count: c.unread,
    age: ageText(t, c.age),
  });
}

// ── Scene palette: the floor is an illustration, so it keeps its own colours ──
export const STATE_COLOR: Record<string, string> = {
  DRAFT: '#7b8794',
  PENDING_APPROVAL: '#d9921a',
  APPROVED: '#2a9d8f',
  PENDING_SIGN: '#7a5cd6',
  PENDING_PAYMENT: '#2f7fd6',
  PENDING_PAYMENT_AND_SIGN: '#c2478f',
};
export const stateColor = (state: string) => STATE_COLOR[state] ?? '#7b8794';

/** A status colour darkened just enough for white text at 4.5:1 — the same hue as the person,
 *  readable as a filled flag (owner 11-09 picked darker boxes with white digits for tiles). */
export function flagColor(hex: string): string {
  const lum = (r: number, g: number, b: number) => {
    const ch = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
  };
  let [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  for (let i = 0; i < 12 && 1.05 / (lum(r, g, b) + 0.05) < 4.5; i++) [r, g, b] = [r, g, b].map(v => Math.round(v * 0.92));
  return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
}
export const SOLD_EDGE = '#4aa25e';
export const FLOOR = { idle: '#fbfdfb', guest: '#fff4d8', busy: '#fde8e4', sold: '#d6f0da', closed: '#eef0f2' };
export const companyEdge = (type?: CompanyType) => (type === 'FINANCIER' ? '#4f46b8' : '#0f8f7a');

export type PileKey = 'cash' | 'transfer' | 'wallet' | 'other' | 'pending_payout' | 'payout';
export type Shades = [string, string, string];
export const GREEN: Shades = ['#58b56b', '#3f9153', '#4aa25e'];
export const BLUE: Shades = ['#5a9de0', '#3f7cc0', '#4d8ed2'];
export const AMBER: Shades = ['#e8b64c', '#c7942f', '#d8a53c'];
export const PURPLE: Shades = ['#a58bd6', '#8469bb', '#9478c9'];
export const PILES: Record<CompanyType, { key: PileKey; c: Shades }[]> = {
  OPERATING: [
    { key: 'cash', c: GREEN },
    { key: 'transfer', c: BLUE },
    { key: 'wallet', c: AMBER },
    { key: 'other', c: PURPLE },
  ],
  FINANCIER: [
    { key: 'pending_payout', c: AMBER },
    { key: 'payout', c: GREEN },
  ],
};
