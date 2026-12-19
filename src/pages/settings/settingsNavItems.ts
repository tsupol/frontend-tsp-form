// The settings section's pages, shared by the settings page's own side menu
// (SettingsLayout, wide screens only) and the user menu at the bottom of the
// main side menu, which is the way in on an iPad: below 1024px the settings
// side menu is hidden, and these pages are not in the main side menu.
import { User, Building2, Store, Bell, Palette, Smartphone, ImageIcon, MessageSquareReply, PenLine, Users, PhoneCall, type LucideIcon } from 'lucide-react';
import { canUseUserLinks } from '../../lib/userLinks';
import { useAuth } from '../../contexts/AuthContext';
import { useMdmEnabled } from '../../hooks/useMdmEnabled';
import { useVoiceCall } from '../../voice-call/CallProvider';
import { CALL_SETTINGS_PATH } from '../../voice-call/voiceCall';

export interface SettingsNavItem {
  path: string;
  labelKey: string;
  icon: LucideIcon;
}

/** Who gets the on-device pictures page (menu, route and the device-page link). */
export function canOpenWallpaperPage(can: (p: string) => boolean, isDealPartner: boolean): boolean {
  return !isDealPartner && can('MDM.WALLPAPER');
}

export function useSettingsNavItems(): SettingsNavItem[] {
  const { user, can, isDealPartner } = useAuth();
  const mdmEnabled = useMdmEnabled();
  const { available: callingAvailable } = useVoiceCall();
  const role = user?.role_code ?? '';
  const canManageOrg = ['HOLDING_ADMIN', 'SYSTEM_DEV'].includes(role);
  // Slip auto-reply config is a COMPANY_ADMIN feature (RPC resolves company from
  // JWT). Show the nav item for those roles only — the page itself hides on
  // PERMISSION_DENIED, so this just avoids a dead entry for everyone else.
  const canManageAutoReply = ['COMPANY_ADMIN', 'SYSTEM_DEV'].includes(role);

  return [
    { path: '/admin/settings/profile', labelKey: 'nav.profile', icon: User },
    { path: '/admin/settings/signature', labelKey: 'nav.mySignature', icon: PenLine },
    // SYSTEM_DEV cannot be linked (work order 2026-11-27 user_link_switch §3).
    ...(canUseUserLinks(user?.actual_role_code ?? user?.role_code) ? [
      { path: '/admin/settings/linked-accounts', labelKey: 'nav.linkedAccounts', icon: Users },
    ] : []),
    { path: '/admin/settings/my-assets', labelKey: 'nav.myAssets', icon: Smartphone },
    // Partner shops hold MDM.WALLPAPER but their DB role can't read this page's
    // views or call its RPCs (WO 528 §2.3) — hide it from them.
    ...(mdmEnabled && canOpenWallpaperPage(can, isDealPartner) ? [
      { path: '/admin/settings/branch-wallpaper', labelKey: 'branchWallpaper.navLabel', icon: ImageIcon },
    ] : []),
    { path: '/admin/settings/appearance', labelKey: 'appearance.title', icon: Palette },
    { path: '/admin/settings/notifications', labelKey: 'notifPrefs.title', icon: Bell },
    // Only while calling is on for this company (UI_SUMMARY/175) — never by permission.
    ...(callingAvailable ? [{ path: CALL_SETTINGS_PATH, labelKey: 'voiceCall.menu.settings', icon: PhoneCall }] : []),
    ...(canManageAutoReply ? [
      { path: '/admin/settings/slip-autoreply', labelKey: 'slipAutoReply.navLabel', icon: MessageSquareReply },
    ] : []),
    ...(canManageOrg ? [
      { path: '/admin/settings/holdings', labelKey: 'settings.holdings', icon: Building2 },
      { path: '/admin/settings/companies', labelKey: 'settings.companies', icon: Store },
    ] : []),
  ];
}
