import { useTranslation } from 'react-i18next';
import { MenuItem, MenuSeparator } from 'tsp-form';
import { Users } from 'lucide-react';
import { UserAvatar } from '../UserAvatar';
import { getRoleLabel } from '../../lib/roleLabel';
import { type MyUserLink } from '../../lib/userLinks';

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
            const detail = [getRoleLabel(t, row.role_code), row.branch_name || row.company_name || row.holding_name]
              .filter(Boolean).join(' · ');
            return (
              <MenuItem
                key={row.link_id}
                data-testid="user-link-switch-row"
                // The account's avatar colour — the one its user button takes after the switch.
                icon={<UserAvatar userId={row.user_id} name={null} size={14} />}
                onClick={() => onPick(row)}
                label={
                  // .menu-item is nowrap; these lines wrap inside a width that
                  // fits the side-nav menu, so the full username always shows.
                  <span className="flex flex-col max-w-[8.5rem] whitespace-normal wrap-anywhere">
                    <span className="leading-snug">{row.username}</span>
                    {detail && <span className="text-xs text-subtle leading-snug">{detail}</span>}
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
