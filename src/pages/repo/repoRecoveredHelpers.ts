// Non-component helpers for the two recovered-device screens (ยึดสำเร็จแล้ว and
// รายงานยึดเครื่อง): code labels, the company badge colour, the lookups read on
// entering the menu, the mine/all default, and the card counts.
// Spec: UI_FEEDBACK/2026-11-28_IMPLEMENT_repo_recovered_menu_and_report_1806.md

import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { BUCKET_CONFIG } from '../inventory/inventoryUtils';
import {
  fetchRepoRecoveredCompanies, fetchRepoRecoveredSummary, recoveredKeys,
  type RepoRecoveredCompany, type RepoRecoveredCounts, type RepoRecoveredSummary,
} from './repoRecoveredApi';

// ── Code labels ────────────────────────────────────────────────────────────
// The backend sends codes; the screen translates. Existing app words are reused
// (contract states, close reasons, inventory buckets, repo statuses); an unknown
// code shows as the raw code, never hidden (spec §3.4).

export function contractStateLabel(code: string, t: TFunction): string {
  return t(`contract.state_${code}`, { defaultValue: code });
}

export function closeReasonLabel(code: string, t: TFunction): string {
  return t(`contract.closeReason_${code}`, { defaultValue: code });
}

export function bucketLabel(code: string, t: TFunction): string {
  const cfg = BUCKET_CONFIG[code];
  return cfg ? t(cfg.labelKey) : code;
}

export function methodLabel(code: string, t: TFunction): string {
  return t(`repo.recovered.method.${code}`, { defaultValue: code });
}

export function repoStatusLabel(code: string, t: TFunction): string {
  return t(`repo.status.${code}`, { defaultValue: code });
}

// ── Company badge ──────────────────────────────────────────────────────────
// A fixed colour per company_id (the screen's own choice, spec §4), so the same
// company reads the same on every row and on both screens.
const COMPANY_COLORS = ['primary', 'info', 'success', 'warning', 'secondary'] as const;
export function companyBadgeColor(companyId: number): (typeof COMPANY_COLORS)[number] {
  return COMPANY_COLORS[Math.abs(companyId) % COMPANY_COLORS.length];
}

// ── Lookups read once on entering the menu (spec §4, §7.2) ─────────────────
// Not keyed on any filter, so paging / switching filters never re-calls them.
// staleTime 0 → entering the menu again reloads them.
export function useRecoveredLookups() {
  const summaryQ = useQuery({
    queryKey: recoveredKeys.summary,
    queryFn: fetchRepoRecoveredSummary,
    staleTime: 0,
  });
  const companiesQ = useQuery({
    queryKey: recoveredKeys.companies,
    queryFn: fetchRepoRecoveredCompanies,
    staleTime: 0,
  });
  return { summaryQ, companiesQ };
}

/**
 * The mine/all switch. Default (spec §4): "mine" when the user has recovered
 * anything themselves (summary.all_mine > 0), else "all". `null` until the
 * summary is in, so the first list call already carries the right p_mine; a
 * failed summary falls back to "all" rather than leaving the list unloaded.
 */
export function useMineSwitch(summary: RepoRecoveredSummary | null | undefined, summaryFailed: boolean) {
  const [choice, setChoice] = useState<boolean | null>(null);
  const derived = summary ? summary.all_mine > 0 : summaryFailed ? false : null;
  const mine = choice ?? derived;
  return { mine, setMine: (v: boolean) => setChoice(v) };
}

/** The counts the cards show: the picked company's row, else the summary. */
export function pickCounts(
  summary: RepoRecoveredSummary | null | undefined,
  companies: RepoRecoveredCompany[],
  companyId: number | null,
): RepoRecoveredCounts | null {
  if (companyId != null) return companies.find((c) => c.company_id === companyId) ?? null;
  return summary ?? null;
}

/** Refresh after the detail closes or switches to another contract: a note or a
 *  photo may have been added there, and the album doesn't refresh the section. */
export function useRefreshOnLeave(selectedId: number | null, refresh: () => void) {
  const prev = useRef<number | null>(selectedId);
  useEffect(() => {
    if (prev.current != null && prev.current !== selectedId) refresh();
    prev.current = selectedId;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);
}
