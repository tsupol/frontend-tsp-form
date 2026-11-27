import { useQuery } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { apiClient } from './api';

// IMPLEMENT 2026-11-27 user_link_switch — one person, several staff accounts,
// linked so they can switch without typing the other password.

/**
 * How a pair came to be linked. `GROUP` / `GROUP_ADMIN` (mig 1797): pairs the
 * system wrote itself when an account joined a group of linked accounts —
 * `GROUP_ADMIN` when the one who brought it in was an admin.
 */
export type LinkedVia = 'SELF_PROOF' | 'ADMIN' | 'GROUP' | 'GROUP_ADMIN';

export function linkedViaText(via: string, t: TFunction): string {
  switch (via) {
    case 'ADMIN': return t('userLinks.linkedByAdmin');
    case 'GROUP': return t('userLinks.linkedByGroup');
    case 'GROUP_ADMIN': return t('userLinks.linkedByGroupAdmin');
    default: return t('userLinks.linkedBySelf');
  }
}

/** `user_link_remove` success (mig 1797): who left the group and how many pairs ended. */
export interface UserLinkRemoveResult {
  link_id: number;
  ended_reason: string;
  left_user_id: number;
  links_ended: number;
}

/** One row of `/v_my_user_links`: the account on the other side of a link. */
export interface MyUserLink {
  link_id: number;
  /** The other account — what `user_switch` takes as `p_target_user_id`. */
  user_id: number;
  username: string;
  role_code: string;
  holding_name: string | null;
  company_name: string | null;
  branch_name: string | null;
  company_type: string | null;
  branch_type: string | null;
  linked_at: string;
  linked_via: LinkedVia;
  is_open: boolean;
  ended_at: string | null;
  ended_reason: string | null;
  can_switch: boolean;
  blocked_reason: string | null;
  /** The other account's profile names (mig 1795); null when not filled in. */
  nickname: string | null;
  firstname: string | null;
}

/** The name the user button shows for an account — nickname, else first name,
 *  else username — so a linked account's avatar matches what its own button
 *  shows after the switch. */
export function linkDisplayName(row: Pick<MyUserLink, 'nickname' | 'firstname' | 'username'>): string {
  return row.nickname || row.firstname || row.username;
}

/** One row of `fn_user_links_list` (admin view of another user's links). */
export interface AdminUserLink {
  link_id: number;
  /** false = the other account is outside this admin's scope; its names are null. */
  other_visible: boolean;
  user_id: number | null;
  username: string | null;
  role_code: string | null;
  holding_name: string | null;
  company_name: string | null;
  branch_name: string | null;
  linked_at: string;
  linked_via: LinkedVia;
  linked_by_user_id: number | null;
  is_open: boolean;
  ended_at: string | null;
  ended_reason: string | null;
  blocked_reason: string | null;
}

/**
 * holding · company · branch, skipping what is missing. Whether the holding
 * shows is the backend's call (null for a fund company's people) — never
 * decided here.
 */
export function workplaceLabel(o: { holding_name?: string | null; company_name?: string | null; branch_name?: string | null } | null | undefined): string {
  if (!o) return '';
  return [o.holding_name, o.company_name, o.branch_name]
    .map((x) => x?.trim())
    .filter(Boolean)
    .join(' · ');
}

/**
 * Why a row cannot be switched to right now, or '' when it can. An ended link
 * says why it ended; an open one blocked by a rule names the rule.
 */
export function linkStatusText(
  row: { is_open: boolean; ended_reason: string | null; blocked_reason: string | null },
  t: TFunction,
): string {
  if (!row.is_open) {
    return row.ended_reason
      ? t(`userLinks.ended.${row.ended_reason}`, { defaultValue: t('userLinks.ended.other') })
      : t('userLinks.ended.other');
  }
  if (row.blocked_reason) {
    return t(`userLinks.blocked.${row.blocked_reason}`, { defaultValue: t('userLinks.blocked.other') });
  }
  return '';
}

export const MY_USER_LINKS_KEY = ['my-user-links'] as const;

/**
 * The accounts linked to the one in use. Not for SYSTEM_DEV (the backend
 * never links it — the list is always empty), so it is not even asked.
 * Open rows first, then the ones that ended in the last 30 days.
 */
export function useMyUserLinks(enabled: boolean) {
  return useQuery({
    queryKey: MY_USER_LINKS_KEY,
    queryFn: () => apiClient.get<MyUserLink[]>('/v_my_user_links?order=is_open.desc,linked_at.desc'),
    enabled,
    staleTime: 60_000,
  });
}

/** SYSTEM_DEV gets no switch menu and no "add account" (§3). */
export function canUseUserLinks(roleCode: string | undefined | null): boolean {
  return !!roleCode && roleCode !== 'SYSTEM_DEV';
}

/** sessionStorage: who the person was before the last user-account switch,
 *  read once by the bar on the next page (cleared with the user's state). */
export const USER_SWITCH_NOTICE_KEY = 'userSwitch.notice';

export interface UserSwitchNotice {
  from_user_id: number;
  from_username: string | null;
  to_user_id: number;
}

export function readUserSwitchNotice(): UserSwitchNotice | null {
  try {
    const raw = sessionStorage.getItem(USER_SWITCH_NOTICE_KEY);
    return raw ? JSON.parse(raw) as UserSwitchNotice : null;
  } catch {
    return null;
  }
}
