import { useTranslation } from 'react-i18next';
import { MenuItem, MenuSeparator } from 'tsp-form';
import { ArrowLeftRight, Loader2, UserPlus, Users } from 'lucide-react';
import { linkStatusText, workplaceLabel, type MyUserLink } from '../../lib/userLinks';
import { useSwitchUser } from './useSwitchUser';

/**
 * The account part of the user menu (user_link_switch §3 B/C): the linked
 * accounts to switch to — only when there is at least one — then "add
 * account". A row is clickable only when the backend says `can_switch`; the
 * others stay in the list, disabled, saying why.
 *
 * Shown for read-only viewers too: the backend exempts linking and switching
 * from read-only mode. Not rendered for SYSTEM_DEV (the host decides).
 *
 * A switch row keeps the menu open on purpose: on success the page reloads,
 * on failure the reason shows right under the rows. `onAdd` / `onManage` are
 * the host's — they close the menu and open the dialog / page.
 */
export function UserLinksMenuSection({ links, onAdd, onManage }: {
  links: MyUserLink[];
  onAdd: () => void;
  onManage: () => void;
}) {
  const { t } = useTranslation();
  const { switchTo, pendingUserId, error } = useSwitchUser();

  return (
    <>
      {links.length > 0 && (
        <>
          <div className="px-3 pt-2 pb-1 text-[11px] font-medium text-subtler uppercase tracking-wide">
            {t('userLinks.switchTitle')}
          </div>
          {links.map((row) => {
            const reason = linkStatusText(row, t);
            const where = workplaceLabel(row);
            const pending = pendingUserId === row.user_id;
            return (
              <MenuItem
                key={row.link_id}
                data-testid="user-link-switch-row"
                data-can-switch={row.can_switch ? 'true' : 'false'}
                icon={pending ? <Loader2 size={14} className="animate-spin" /> : <ArrowLeftRight size={14} />}
                disabled={!row.can_switch || pendingUserId !== null}
                onClick={() => switchTo(row.user_id)}
                label={
                  // .menu-item is nowrap and its label has no min-width, so
                  // truncate can't work here — wrap instead, breaking anywhere,
                  // so a long workplace never widens the menu.
                  <span className="flex flex-col whitespace-normal wrap-anywhere">
                    <span>{row.username}</span>
                    {where && <span className="text-xs text-subtle">{where}</span>}
                    {reason && <span className="text-xs text-warning-fg">{reason}</span>}
                    {pending && <span className="text-xs text-subtle">{t('userLinks.switching')}</span>}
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
      <MenuItem icon={<UserPlus size={14} />} label={t('userLinks.addAccount')} onClick={onAdd} />
      {links.length > 0 && (
        <MenuItem icon={<Users size={14} />} label={t('userLinks.manage')} onClick={onManage} />
      )}
      <MenuSeparator />
    </>
  );
}
