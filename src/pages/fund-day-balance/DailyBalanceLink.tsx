import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ChartLine } from 'lucide-react';
import { useMyPermissions } from '../../hooks/useMyPermissions';
import { FUND_DAY_BALANCE_PATH, FUND_DAY_BALANCE_PERMISSION } from './fundDayBalance';

/** The dashboard button (174 §2). The permission is given person by person, so
 *  only `hasPermission` knows it — `can()` counts roles. No permission = nothing. */
export function DailyBalanceLink() {
  const { t } = useTranslation();
  const { hasPermission } = useMyPermissions();
  if (!hasPermission(FUND_DAY_BALANCE_PERMISSION)) return null;
  return (
    <Link to={FUND_DAY_BALANCE_PATH} className="btn btn-outline-default btn-sm inline-flex items-center gap-2 no-underline shrink-0" data-testid="daily-balance-link">
      <ChartLine size={14} />
      {t('fundDayBalance.button')}
    </Link>
  );
}
