/* ───────────────────────────────────────────────────────────────────────────
 * เก็บค่างวด(รายวัน) — shapes of fn_installments_collection_daily /
 * fn_installments_collection_day_list (mig 1857) and the one colour table the
 * whole page draws from (bars, calendar strips, today card, filter chips,
 * row badges). Spec: UI_FEEDBACK/2026-12-01_IMPLEMENT_collection_daily_1857.md
 *
 * ⛔ Every figure is the RPC's. Nothing here adds, subtracts or works out a %:
 * each bar segment is ONE RPC field (§3 "สีในแท่ง"), and the segments add up
 * to `expected_total` because the database guarantees it, not because we sum.
 * ─────────────────────────────────────────────────────────────────────────── */

import type { CSSProperties } from 'react';
import type { PaySignalFields } from '../../components/paySignal/PaySignal';
import { dunningZoneColor, type DunningZone } from '../../components/dunningZone/DunningZoneIcon';

/** The follow-up groups, in the RPC's order (§4). REPO_LEGAL (WO 1988 §4) is last: unpaid
 *  installments of contracts with the repo / legal team — not the collectors' work any more. */
export const GROUP_CODES = ['NO_PROMISE', 'BROKEN', 'PROMISED', 'SLIP_PENDING', 'NOT_DUE', 'PAID', 'CLOSED', 'REPO_LEGAL'] as const;
export type GroupCode = typeof GROUP_CODES[number];

/** WO 2070 — the REPO_LEGAL group's two statuses, the contract's dunning_status. BE sends both
 *  keys in `REPO_LEGAL.by_status` always (0 when none), and the two add up to REPO_LEGAL. */
export const REPO_LEGAL_STATUSES = ['WAIT_FOR_REPO', 'WAIT_FOR_LEGAL'] as const satisfies readonly DunningZone[];
export type RepoLegalStatus = typeof REPO_LEGAL_STATUSES[number];
export const isRepoLegalStatus = (c: string | null | undefined): c is RepoLegalStatus =>
  c === 'WAIT_FOR_REPO' || c === 'WAIT_FOR_LEGAL';

export interface GroupFigure {
  installments: number;
  remaining: number;
  /** REPO_LEGAL only (WO 2070 §4.1) — inside the group, never a 9th group: never add it to REPO_LEGAL. */
  by_status?: Record<RepoLegalStatus, { installments: number; remaining: number }>;
}

/** What the page draws: every group, with REPO_LEGAL drawn as its two statuses (WO 2070). */
export type ShownGroup = Exclude<GroupCode, 'REPO_LEGAL'> | RepoLegalStatus;

/** One drawn group's figures — a status reads REPO_LEGAL.by_status (the RPC's, never worked out). */
export function shownFigure(groups: Partial<Record<GroupCode, GroupFigure>>, code: ShownGroup): { installments: number; remaining: number } | undefined {
  return isRepoLegalStatus(code) ? groups.REPO_LEGAL?.by_status?.[code] : groups[code];
}

/** A drawn group's name: a status reads the words of its icon (dunningZone.*), so the page and
 *  the icon's tooltip say the same thing. */
export const groupLabelKey = (code: ShownGroup | GroupCode): string =>
  isRepoLegalStatus(code) ? `dunningZone.${code}` : `collectionDaily.group.${code}`;

/** The group filter (the URL's `g`, sent as p_group) is a drawn group: a group, or one REPO_LEGAL
 *  status (WO 2070 §3.6, §4.2). p_group 'REPO_LEGAL' still works on BE, but no button sends it and
 *  an old link carrying it opens the whole day. */
export const isShownGroup = (c: string | null | undefined): c is ShownGroup =>
  c !== 'REPO_LEGAL' && ((GROUP_CODES as readonly string[]).includes(c ?? '') || isRepoLegalStatus(c));

/** Fields shared by `totals`, `to_date` and every `days[]` row. */
export interface CollectionFigures {
  contracts_due: number;
  contracts_paid: number;
  installments_due: number;
  installments_paid: number;
  expected_total: number;
  collected_on_time: number;
  collected_late: number;
  outstanding_total: number;
  collected_total: number;
  collection_pct: number | null;
  groups: Partial<Record<GroupCode, GroupFigure>>;
}

export interface DayBranchRow {
  branch_id: number;
  branch_code: string;
  branch_name: string;
  contracts_due: number;
  contracts_paid: number;
  expected_total: number;
  collected_total: number;
  outstanding_total: number;
  collection_pct: number | null;
  no_promise_installments: number;
}

export interface CollectionDay extends CollectionFigures {
  day: string;
  is_today: boolean;
  is_future: boolean;
  by_branch: DayBranchRow[];
}

export interface CollectionBranch { branch_id: number; branch_code: string; branch_name: string; company_id: number }

export interface CollectionDaily {
  month: string;
  today: string;
  branch_id: number | null;
  holder?: 'MINE' | 'UNASSIGNED' | null;
  branches: CollectionBranch[];
  totals: CollectionFigures;
  to_date: CollectionFigures | null;
  days: CollectionDay[];
}

export interface DayGroupFigures {
  installments: number;
  contracts: number;
  expected: number;
  collected: number;
  remaining: number;
}

export interface DayGroupSummary extends DayGroupFigures {
  code: GroupCode;
  /** REPO_LEGAL only (WO 2070 §4.2). */
  by_status?: Record<RepoLegalStatus, DayGroupFigures>;
}

export interface DayListRow extends PaySignalFields {
  installment_id: number;
  contract_id: number;
  contract_code_display: string;
  /** WO 2051: a home pin is drawn only when true. */
  home_known?: boolean;
  /** This user may open the contract's map (WO 2072): the pin gets its ring and is a button. */
  can_view_location?: boolean;
  contract_state: string;
  customer_id: number;
  customer_name: string | null;
  tel: string | null;
  company_id: number;
  branch_id: number;
  branch_name: string;
  pay_no: number;
  total_installments: number;
  due_date: string;
  due_amount: number;
  paid_amount: number;
  remaining_amount: number;
  is_paid: boolean;
  paid_at: string | null;
  is_late: boolean;
  group_code: GroupCode;
  pending_slip_amount: number;
  promise_date: string | null;
  promise_note: string | null;
  overdue_days: number;
  collector_user_id: number | null;
  collector_name: string | null;
  /** mig 1860 — the status of the phone the customer holds, the same code as
   *  v_contract_mdm_story.status_code. null = no phone on the contract (no chip). */
  mdm_status_code: string | null;
  /** 0 normal · 1 picture · 2 apps limited · 3 apps limited more — never picks the colour. */
  mdm_customer_sees_level: number | null;
}

/** mig 1863 — whose contracts the page counts. '' = everyone (p_holder null). */
export const HOLDER_FILTERS = ['mine', 'unassigned'] as const;
export type HolderFilter = typeof HOLDER_FILTERS[number] | '';
export const holderParam = (h: HolderFilter): 'MINE' | 'UNASSIGNED' | null =>
  h === 'mine' ? 'MINE' : h === 'unassigned' ? 'UNASSIGNED' : null;

export interface CollectionDayList {
  day: string;
  today: string;
  is_future: boolean;
  group: GroupCode | RepoLegalStatus | null;
  limit: number;
  offset: number;
  total_rows: number;
  groups: DayGroupSummary[];
  rows: DayListRow[];
}

/* ── Colours (§3 — tone and order are fixed by the owner) ──────────────────
 * One token per group in chart-theme.css (--chart-collect-*). The two red groups
 * share one colour on purpose: they draw as one red block. */
export const COLOR_COLLECTED = 'var(--chart-collect-paid)';
export const COLOR_SLIP = 'var(--chart-collect-slip)';
export const COLOR_PROMISED = 'var(--chart-collect-promised)';
export const COLOR_UNPAID = 'var(--chart-collect-unpaid)';
export const COLOR_NOT_DUE = 'var(--chart-collect-not-due)';
export const COLOR_CLOSED = 'var(--chart-collect-closed)';
/** WO 2070 §2: the REPO_LEGAL group in the colour of the contract's icon — the same token
 *  DunningZoneIcon draws with (violet = with the repo team · blue = awaiting legal action). */
export const COLOR_WAIT_REPO = dunningZoneColor('WAIT_FOR_REPO');
export const COLOR_WAIT_LEGAL = dunningZoneColor('WAIT_FOR_LEGAL');

export const GROUP_COLOR: Record<ShownGroup, string> = {
  NO_PROMISE: COLOR_UNPAID,
  BROKEN: COLOR_UNPAID,
  PROMISED: COLOR_PROMISED,
  SLIP_PENDING: COLOR_SLIP,
  NOT_DUE: COLOR_NOT_DUE,
  PAID: COLOR_COLLECTED,
  CLOSED: COLOR_CLOSED,
  WAIT_FOR_REPO: COLOR_WAIT_REPO,
  WAIT_FOR_LEGAL: COLOR_WAIT_LEGAL,
};

/** A bar/strip segment: one RPC field each, bottom → top (left → right). */
export interface Segment { key: string; value: number; color: string }

/** The §3 stack for one day (or a month total). `PAID.remaining` is always 0
 *  and lives inside the green, so it is never drawn. */
export function segmentsOf(f: CollectionFigures): Segment[] {
  const g = (c: GroupCode) => f.groups[c]?.remaining ?? 0;
  const s = (c: RepoLegalStatus) => f.groups.REPO_LEGAL?.by_status?.[c]?.remaining ?? 0;
  return [
    { key: 'collected', value: f.collected_total, color: COLOR_COLLECTED },
    { key: 'SLIP_PENDING', value: g('SLIP_PENDING'), color: COLOR_SLIP },
    { key: 'PROMISED', value: g('PROMISED'), color: COLOR_PROMISED },
    { key: 'BROKEN', value: g('BROKEN'), color: COLOR_UNPAID },
    { key: 'NO_PROMISE', value: g('NO_PROMISE'), color: COLOR_UNPAID },
    // Right after green / orange / red (WO 1988 §4), as its two statuses, violet below (WO 2070 §3.1).
    // Never REPO_LEGAL as well: by_status is inside it, the bar would overshoot.
    { key: 'WAIT_FOR_REPO', value: s('WAIT_FOR_REPO'), color: COLOR_WAIT_REPO },
    { key: 'WAIT_FOR_LEGAL', value: s('WAIT_FOR_LEGAL'), color: COLOR_WAIT_LEGAL },
    { key: 'NOT_DUE', value: g('NOT_DUE'), color: COLOR_NOT_DUE },
    { key: 'CLOSED', value: g('CLOSED'), color: COLOR_CLOSED },
  ];
}

/** The four groups a collector acts on — counted on the calendar cell and the
 *  today card (§5.2, §10 "แต่ละวันเห็นจำนวนสลิป / นัด / ผิดนัด / ยังไม่มีนัด"). */
export const ACTION_GROUPS = ['SLIP_PENDING', 'PROMISED', 'BROKEN', 'NO_PROMISE'] as const satisfies readonly GroupCode[];

/** The calendar cell's counts: the collector's four, then the repo / legal group (WO 1988 §4) as its
 *  two statuses (WO 2070 §3.5). Not action groups: nobody in the collector team acts on them. */
export const CALENDAR_GROUPS: ShownGroup[] = [...ACTION_GROUPS, ...REPO_LEGAL_STATUSES];

/** Label key of the green part: a future day's money came in early. */
export function collectedLabelKey(day: { is_future?: boolean } | null | undefined): string {
  return day?.is_future ? 'collectionDaily.paidAhead' : 'collectionDaily.collected';
}

/** WO 2070 §3.7 — a REPO_LEGAL row's badge says its status in the colour of the icon on the same
 *  row. tsp-form's Badge has no violet, so the solid default badge is given the status's colour
 *  through its own tokens: a light tint of it behind, the colour itself as the words (a 12% tint
 *  keeps the words at ≥ 4.5:1 in both themes; 15% left the light violet at 4.4). */
export function tintBadgeStyle(c: string): CSSProperties {
  return {
    '--color-badge-default-bg': `color-mix(in srgb, ${c} 12%, var(--color-surface))`,
    '--color-badge-default-fg': c,
  } as CSSProperties;
}
