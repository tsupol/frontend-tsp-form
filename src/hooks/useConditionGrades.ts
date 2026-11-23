import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../lib/api';

export interface ConditionGrade {
  code: string;
  name_th: string;
  name_en: string;
  sort_order: number;
  is_active: boolean;
  is_used: boolean;
}

/**
 * Device condition grades (NEW / REFURBISHED / USED_A / USED_B …) and their
 * names, from `v_ref_condition_grades`. Never type this list in code
 * (UI_FEEDBACK/2026-11-23_IMPLEMENT_po_item_condition_1746.md §5).
 */
export function useConditionGrades() {
  const { i18n } = useTranslation();
  const { data } = useQuery({
    queryKey: ['ref-condition-grades'],
    queryFn: () => apiClient.get<ConditionGrade[]>('/v_ref_condition_grades?is_active=is.true&order=sort_order'),
    staleTime: 60 * 60_000,
  });
  const grades = useMemo(() => data ?? [], [data]);
  const isTh = i18n.language === 'th';

  const label = useCallback((code: string | null | undefined): string => {
    if (!code) return '';
    const g = grades.find(x => x.code === code);
    if (!g) return code;
    return (isTh ? g.name_th : g.name_en) || code;
  }, [grades, isTh]);

  const isUsed = useCallback(
    (code: string | null | undefined) => !!code && !!grades.find(x => x.code === code)?.is_used,
    [grades],
  );

  const options = useMemo(
    () => grades.map(g => ({ value: g.code, label: (isTh ? g.name_th : g.name_en) || g.code })),
    [grades, isTh],
  );

  return { grades, label, isUsed, options, loaded: !!data };
}
