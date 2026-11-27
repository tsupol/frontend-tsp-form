import { useTranslation } from 'react-i18next';
import { MenuItem, MenuSeparator } from 'tsp-form';
import { Users } from 'lucide-react';
import { UserAvatar } from '../UserAvatar';
import { linkDisplayName, type MyUserLink } from '../../lib/userLinks';

/**
 * The user-account part of the user menu (user_link_switch §3 B): only the
 * linked user accounts that can be switched to now, each saying who you would
 * become (full username, role, shop), then one way into the linked-accounts
 * page. Ended or blocked links, adding and unlinking live on that page.
 *
 * Picking a row does not switch: the host closes the menu and opens
 * SwitchUserConfirmModal, which says where the switch lands (Ton 11-27).
 * Shown for read-only viewers too; not rendered for SYSTEM_DEV (host decides).
 */
/** Keep both ends of a long username — the end is usually what differs (…_a1 / …_a2). */
function shortUsername(u: string, max = 16): string {
  return u.length <= max ? u : `${u.slice(0, max - 7)}…${u.slice(-6)}`;
}

export function UserLinksMenuSection({ links, onPick, onManage }: {
  links: MyUserLink[];
  onPick: (row: MyUserLink) => void;
  onManage: () => void;
}) {
  const { t } = useTranslation();
  const switchable = links.filter(l => l.can_switch);

  return (
    <>
      {switchable.length > 0 && (
        <>
          <div className="px-3 pt-2 pb-1 text-xs text-subtler">{t('userLinks.switchTitle')}</div>
          {switchable.map((row) => {
            // The shop (else the company) is what tells two accounts apart at a glance.
            const where = row.branch_name || row.company_name || row.holding_name;
            return (
              <MenuItem
                key={row.link_id}
                data-testid="user-link-switch-row"
                onClick={() => onPick(row)}
                label={
                  // Avatar in the account's colour — the one its user button takes
                  // after the switch. The label has no min-width, so the text
                  // column gets a width of its own for … to work (role and the
                  // full names are in the confirm window).
                  <span className="flex items-center gap-2.5">
                    <UserAvatar userId={row.user_id} name={linkDisplayName(row)} size={28} />
                    <span className="flex flex-col w-[7.75rem] min-w-0">
                      <span className="truncate font-medium leading-snug">{shortUsername(row.username)}</span>
                      {where && <span className="truncate text-xs text-subtle leading-snug">{where}</span>}
                    </span>
                  </span>
                }
              />
            );
          })}
        </>
      )}
      <MenuItem icon={<Users size={14} />} label={t('userLinks.manage')} onClick={onManage} />
      <MenuSeparator />
    </>
  );
}
