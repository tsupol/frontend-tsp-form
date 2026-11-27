import { useTranslation } from 'react-i18next';
import { Badge } from 'tsp-form';

/**
 * How a pair of user accounts came to be linked, as a small badge.
 * `GROUP` / `GROUP_ADMIN` (mig 1797) are pairs the system wrote itself when an
 * account joined a group of linked accounts — `GROUP_ADMIN` when an admin
 * brought it in — so they get their own colour next to the ones a person made.
 */
export function LinkViaBadge({ via }: { via: string }) {
  const { t } = useTranslation();
  const known = via === 'ADMIN' || via === 'GROUP' || via === 'GROUP_ADMIN' ? via : 'SELF_PROOF';
  const group = known === 'GROUP' || known === 'GROUP_ADMIN';
  return (
    <Badge size="xs" variant="outline" color={group ? 'info' : 'default'}>
      {t(`userLinks.via.${known}`)}
    </Badge>
  );
}
