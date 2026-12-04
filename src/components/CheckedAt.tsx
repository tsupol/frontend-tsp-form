import { useTranslation } from 'react-i18next';
import { bangkokTime } from '../lib/format';

/**
 * "ตรวจล่าสุด 18:40:08" under something that waits on another person's
 * decision, "กำลังตรวจ…" while a refresh runs (useVisibleRefresh). `at` is the
 * query's dataUpdatedAt; nothing shows before the first answer.
 */
export function CheckedAt({ at, checking, className = '', testId }: {
  at: number;
  checking: boolean;
  className?: string;
  testId?: string;
}) {
  const { t } = useTranslation();
  if (!at) return null;
  return (
    <div className={`text-xs text-subtle tabular-nums ${className}`} data-testid={testId}>
      {checking ? t('common.checking') : t('common.checkedAt', { time: bangkokTime(at, true) })}
    </div>
  );
}
