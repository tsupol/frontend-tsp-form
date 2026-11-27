import { useTranslation } from 'react-i18next';
import { MenuItem, MenuSeparator } from 'tsp-form';
import { ArrowLeftRight, Loader2, Users } from 'lucide-react';
import { type MyUserLink } from '../../lib/userLinks';
import { useSwitchUser } from './useSwitchUser';

/**
 * The account part of the user menu (user_link_switch §3 B), kept small the
 * way account menus usually are: only the accounts that can be switched to
 * now, one line each (username · where it works, cut with …), then one way
 * into the linked-accounts card on the profile page. Ended or blocked links,
 * adding and unlinking live in that card, not here (Ton 11-27: the full list
 * took over the menu).
 *
 * Shown for read-only viewers too: the backend exempts linking and switching
 * from read-only mode. Not rendered for SYSTEM_DEV (the host decides).
 *
 * A switch row keeps the menu open on purpose: on success the page reloads,
 * on failure the reason shows right under the rows.
 */
export function UserLinksMenuSection({ links, onManage }: {
  links: MyUserLink[];
  onManage: () => void;
}) {
  const { t } = useTranslation();
  const { switchTo, pendingUserId, error } = useSwitchUser();
  const switchable = links.filter(l => l.can_switch);

  return (
    <>
      {switchable.length > 0 && (
        <>
          <div className="px-3 pt-2 pb-1 text-xs text-subtler">{t('userLinks.switchTitle')}</div>
          {switchable.map((row) => {
            const pending = pendingUserId === row.user_id;
            // The shortest place that tells two accounts apart: the shop, else the company.
            const where = row.branch_name || row.company_name || row.holding_name;
            return (
              <MenuItem
                key={row.link_id}
                data-testid="user-link-switch-row"
                icon={pending ? <Loader2 size={14} className="animate-spin" /> : <ArrowLeftRight size={14} />}
                disabled={pendingUserId !== null}
                onClick={() => switchTo(row.user_id)}
                label={
                  // .menu-item is nowrap and its label has no min-width, so each
                  // line gets a width of its own (what fits the side-nav menu)
                  // for … to work without widening the menu.
                  <span className="flex flex-col max-w-[8.5rem]">
                    <span className="truncate">{row.username}</span>
                    {where && <span className="truncate text-xs text-subtle">{where}</span>}
                  </span>
                }
              />
            );
          })}
          {error && (
            <div className="px-3 py-1.5 text-xs text-danger-fg whitespace-normal" role="alert">{error}</div>
          )}
        </>
      )}
      <MenuItem icon={<Users size={14} />} label={t('userLinks.manage')} onClick={onManage} />
      <MenuSeparator />
    </>
  );
}
