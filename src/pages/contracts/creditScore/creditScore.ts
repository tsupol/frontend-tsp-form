// Credit team's assessment score (work order 2026-12-12 #7, migs 1975a–1978a).
//
// Six categories, 1–5 each (mig 2001; was 0–5), one shared score per category (whoever touched it
// last is shown). Everything comes from one RPC: fn_credit_score_get returns the
// categories with their names, the scores, who/when, the total, whether the
// caller may edit and why not, the history, the frozen scores at each decision
// and the customer's earlier contracts. fn_credit_score_set answers with the
// same blob, so a write replaces the cache — no second read.
//
// Rules the screen must keep:
// - Categories, names and hints come from the RPC; never list them here.
// - "Not scored" is score === null. Test with == null, never by truthiness
//   (old DEV history may still hold a 0).
// - Use the RPC's total / scored_count; never add the scores up here.
// - p_score is always sent (number or null) — leaving the key out is a 404.
// - Shown only to holders of CREDIT.SCORE_VIEW who are not a deal-partner shop
//   (§3.4). The shop sends no request at all: the query is disabled for it.

import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient, ApiError } from '../../../lib/api';
import { useAuth } from '../../../contexts/AuthContext';
import { useMyPermissions } from '../../../hooks/useMyPermissions';

export interface CreditScoreDimension {
  code: string;
  name_th: string;
  name_en: string;
  hint_th: string | null;
  hint_en: string | null;
  score: number | null;
  note: string | null;
  scored_by: number | null;
  scored_by_name: string | null;
  scored_at: string | null;
}

export interface CreditScoreHistoryRow {
  id: number;
  code: string;
  name_th: string | null;
  name_en: string | null;
  old_score: number | null;
  new_score: number | null;
  old_note: string | null;
  new_note: string | null;
  actor_user_id: number | null;
  actor_name: string | null;
  created_at: string;
}

export interface CreditScoreSnapshot {
  id: number;
  reason: string;
  case_id: number | null;
  taken_at: string;
  taken_by: number | null;
  taken_by_name: string | null;
  total: number;
  max_total: number;
  scored_count: number;
  dimension_count: number;
  dimensions: CreditScoreDimension[];
}

export interface CreditScorePreviousContract {
  contract_id: number;
  contract_code: string;
  contract_state: string;
  total: number;
  max_total: number;
  scored_count: number;
  scores: Record<string, number | null>;
}

/** The contract's device and money, shown beside the score (ฉบับ 5 §3.1b). Every field may be
 *  null (a draft not filled in yet). The owner wants only the name and the down payment shown. */
export interface CreditScoreProduct {
  product_display_name: string | null;
  down_payment: number | null;
  down_pct: number | null;
  d_score: number | null;
}

export interface CreditScore {
  contract_id: number;
  contract_state: string;
  score_min: number;
  score_max: number;
  enabled: boolean;
  can_edit: boolean;
  locked_reason: string | null;
  total: number;
  max_total: number;
  scored_count: number;
  dimension_count: number;
  dimensions: CreditScoreDimension[];
  history: CreditScoreHistoryRow[];
  snapshots: CreditScoreSnapshot[];
  previous_contracts: CreditScorePreviousContract[];
  product?: CreditScoreProduct | null;
}

export const creditScoreKey = (contractId: number | null) => ['credit-score', contractId] as const;

/** §3.4 (1)+(2): may this user see the score at all. Hidden while permissions load. */
export function useCanViewCreditScore(): boolean {
  const { isDealPartner } = useAuth();
  const { hasPermission, isLoading } = useMyPermissions();
  return !isLoading && !isDealPartner && hasPermission('CREDIT.SCORE_VIEW');
}

/**
 * One read for the badge strip, the panel and the approve line. Refetched on
 * window focus (several reviewers score at once and there is no live channel).
 * `visible` folds in §3.4 (3): enabled and at least one category.
 */
export function useCreditScore(contractId: number | null) {
  const canView = useCanViewCreditScore();
  const query = useQuery({
    queryKey: creditScoreKey(contractId),
    queryFn: () => apiClient.rpc<CreditScore>('fn_credit_score_get', { p_contract_id: contractId }),
    enabled: canView && contractId != null,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });
  const data = query.data;
  const visible = canView && !!data && data.enabled && data.dimensions.length > 0;
  return { ...query, data: visible ? data : undefined, visible };
}

const REFETCH_ON = new Set(['SALE.STATE.CREDIT_SCORE_LOCKED', 'SALE.VALIDATION.CREDIT_DIMENSION_INVALID']);

/** Give / change / clear one category. The answer replaces the cached blob. */
export function useSetCreditScore(contractId: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (v: { dimension: string; score: number | null; note?: string | null }) =>
      apiClient.rpc<CreditScore>('fn_credit_score_set', {
        p_contract_id: contractId,
        p_dimension: v.dimension,
        p_score: v.score,
        // Left out = keep the reason; '' = clear it.
        ...(v.note !== undefined ? { p_note: v.note } : {}),
      }),
    onSuccess: (data) => queryClient.setQueryData(creditScoreKey(contractId), data),
    onError: (err) => {
      // Approved by someone else meanwhile, or a category closed: read again.
      if (err instanceof ApiError && err.code && REFETCH_ON.has(err.code)) {
        queryClient.invalidateQueries({ queryKey: creditScoreKey(contractId) });
      }
    },
  });
}

/** Category name / hint in the screen's language. */
export function useDimText() {
  const { i18n } = useTranslation();
  const th = i18n.language.startsWith('th');
  return useCallback((d: { name_th?: string | null; name_en?: string | null; hint_th?: string | null; hint_en?: string | null; code: string }) => ({
    name: (th ? d.name_th : d.name_en) || d.name_th || d.name_en || d.code,
    hint: (th ? d.hint_th : d.hint_en) || d.hint_th || d.hint_en || '',
  }), [th]);
}
