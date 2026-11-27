// The bar at the top of every admin page after a user-account switch: who this
// is now, who it was, and a way straight back (Ton 11-27: the switch dropped
// people on the dashboard with nothing saying what happened). It stays until
// closed, or until the next switch or logout clears it.

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from 'tsp-form';
import { ArrowLeftRight, Loader2, X } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import {
  canUseUserLinks, readUserSwitchNotice, useMyUserLinks, USER_SWITCH_NOTICE_KEY,
} from '../../lib/userLinks';
import { useSwitchUser } from './useSwitchUser';

export function UserSwitchBanner() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [notice, setNotice] = useState(readUserSwitchNotice);
  const linksAllowed = canUseUserLinks(user?.actual_role_code ?? user?.role_code);
  const { data: links = [] } = useMyUserLinks(linksAllowed && notice != null);
  const { switchTo, pendingUserId, error } = useSwitchUser();

  // Only on the account the switch landed on.
  if (!notice || !user || notice.to_user_id !== user.user_id) return null;

  const back = links.find(l => l.user_id === notice.from_user_id && l.can_switch) ?? null;
  const close = () => {
    try { sessionStorage.removeItem(USER_SWITCH_NOTICE_KEY); } catch { /* ignore */ }
    setNotice(null);
  };
  // The shortest place that names it (shop, else company): the bar must stay one
  // line on a phone; the full holding · company · shop label is on the user button.
  const where = user.branch_name || user.company_name || user.holding_name;

  return (
    <div className="sticky top-0 z-20 flex items-center gap-2 px-3 py-1.5 text-sm bg-primary-soft border-b border-line text-primary-fg" data-testid="user-switch-banner">
      <ArrowLeftRight size={16} className="shrink-0" />
      <span className="flex-1 min-w-0 line-clamp-2 leading-snug">
        {/* A shorter lead-in on a phone, so the shop still fits in two lines. */}
        <span className="sm:hidden">{t('userLinks.bannerNowShort')}</span>
        <span className="hidden sm:inline">{t('userLinks.bannerNow')}</span>{' '}
        <span className="font-semibold break-all">{user.username}</span>
        {where && <> · {where}</>}
        {notice.from_username && (
          <span className="text-subtle hidden md:inline"> ({t('userLinks.bannerFrom', { username: notice.from_username })})</span>
        )}
        {error && <span className="block text-danger-fg text-xs">{error}</span>}
      </span>
      {back && (
        <Button
          size="sm"
          variant="outline"
          className="shrink-0"
          disabled={pendingUserId !== null}
          startIcon={pendingUserId !== null ? <Loader2 className="animate-spin" /> : undefined}
          onClick={() => { void switchTo(back.user_id); }}
        >
          {t('userLinks.switchBack')}
        </Button>
      )}
      <Button size="sm" variant="ghost" className="shrink-0" startIcon={<X />} aria-label={t('common.close')} onClick={close} />
    </div>
  );
}
