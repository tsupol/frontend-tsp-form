import { Badge } from 'tsp-form';
import { useConditionGrades } from '../hooks/useConditionGrades';

/**
 * A device condition grade (PO line, receipt line, lot) as a badge, named from
 * `v_ref_condition_grades`. Second-hand grades stand out in warning; new and
 * refurbished stay neutral.
 */
export function ConditionBadge({ code, size = 'xs' }: { code: string | null | undefined; size?: 'xs' | 'sm' }) {
  const { label, isUsed } = useConditionGrades();
  if (!code) return null;
  return (
    <Badge size={size} color={isUsed(code) ? 'warning' : 'default'} data-condition={code}>
      {label(code)}
    </Badge>
  );
}
