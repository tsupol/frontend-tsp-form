import { SideMenu, SideMenuItems, type SideMenuItemData, PopOver, MenuItem, SubMenu, MenuSeparator, Checkmark, Badge } from 'tsp-form';
import { useNavigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useState, useSyncExternalStore } from 'react';
import { clsx } from 'clsx';
import {
  ArrowLeftFromLine,
  ArrowRightFromLine,
  LayoutDashboard,
  Trophy,
  Users,
  Package,
  Headset,
  DollarSign,
  Warehouse,
  Building2,
  FileText,
  Calculator,
  UserSearch,
  Scale, ReceiptText,
  BookOpen,
  Settings,
  HelpCircle,
  LogOut,
  ChevronsUpDown,
  Languages,
  // Fanout child icons — Products
  Tag, Layers, SlidersHorizontal, Box, BadgePercent,
  // Fanout child icons — Pricing
  TrendingUp, Percent, Handshake,
  // Fanout child icons — Price check
  Table2, Tags,
  // Fanout child icons — Inventory
  BarChart3, Boxes, ClipboardList, PackagePlus, ArrowLeftRight, Wrench, RotateCcw, HandCoins, ShoppingCart, Barcode, UserCog,
  // Retail
  Store,
  // Fanout child icons — Company
  MapPin, KeyRound, Landmark, CalendarDays, AlertTriangle, ShieldBan, Cloud,
  // Fanout child icons — Commission
  UserCheck, ClipboardCheck, PackageCheck,
  // Fanout child icons — Accounting
  CalendarCheck, Receipt, ShieldAlert, Banknote, FileSpreadsheet, Coins, ArrowUpRight, ListChecks, ShoppingBag,
  // Fanout child icons — Branch expense
  Tag as TagIcon, BarChart3 as BarChartIcon, BookOpen as BookIcon, PieChart as PieChartIcon,
  // Fanout child icons — Collections
  Calendar, Users2,
  // Repo / legal
  Gavel, ShieldCheck, FileSignature,
  // Chat
  MessageSquare,
  PictureInPicture2,
  // NNF Extra (NNF App console + NNF MDM)
  Smartphone, Sparkles, MonitorSmartphone, MonitorX, LockKeyhole, ScanEye,
  // Dev sandbox
  FlaskConical, PenLine, Image as ImageIcon, Zap,
  // Signatories (v2)
  Stamp,
  Wallet,
  Undo2,
  ArchiveRestore,
  UserX,
  Phone, PhoneCall, ScanText,
  Hourglass,
  KeySquare,
  // Fund company — cash position, passbook, daily money summary + reconciliation history
  CalendarClock, History, PiggyBank, BookOpenText,
  // Accounting — เก็บค่างวด(รายวัน)
  CalendarRange,
  // Bank SMS phones
  MessageSquareText,
  // Who may view device locations
  MapPinned,
  Map as MapIcon,
  Medal,
  // Parts-change tasks
  Replace,
  // My reminders (account menu)
  BellRing,
  Radar,
} from 'lucide-react';
import { useLocationViewCan } from './components/deviceLocation/deviceLocationApi';
import { useSilentWatchCan } from './pages/nnf-extra/silentWatch/silentWatchApi';
import { usePartsTaskCan } from './pages/nnf-extra/partsTask/partsApi';
import { useAuth } from './contexts/AuthContext';
import { filterSideNavForShop } from './lib/shopMenu';
import { isRepoMenuRole } from './lib/repoMenu';
import { SHOP_STAGES, SHOP_STAGE_GROUP_LABEL } from './lib/shopStages';
import { STAFF_CONTRACT_MENU, STAFF_CONTRACT_GROUP_LABEL } from './lib/staffContractMenu';
import { stageDestination } from './lib/stagePick';
import { getRoleLabel } from './lib/roleLabel';
import { useTheme } from './contexts/ThemeContext';
import { useNavGuard } from './contexts/NavGuardContext';
import { UserLinksMenuSection } from './components/userLinks/UserLinksMenuSection';
import { SwitchUserConfirmModal } from './components/userLinks/SwitchUserConfirmModal';
import { UserAvatar } from './components/UserAvatar';
import { canUseUserLinks, useMyUserLinks, workplaceLabel, type MyUserLink } from './lib/userLinks';
import { isLocalDev } from './lib/devEnv';
import { useNavCounts, NAV_COUNT_CAP } from './hooks/useNavCounts';
import { useCanSeeCollectionDaily } from './hooks/useCanSeeCollectionDaily';
import { useMyCommercialModels } from './hooks/useMyCommercialModels';
import { useMyPermissions } from './hooks/useMyPermissions';
import { useMdmEnabled } from './hooks/useMdmEnabled';
import { useOverdueCallEnabled } from './hooks/useOverdueCallEnabled';
import { useApprovalScope, useScopedPendingApprovalCount } from './hooks/useApprovalScope';
import { useChatDock } from './contexts/ChatDockContext';
import { NotificationMenuItem } from './components/NotificationMenu';
import { SystemSignalSection, SystemSignalDialog, type SignalRow } from './components/SystemSignalSection';
import { contractMenuActivePath } from './lib/contractMenuPath';
import { useSettingsNavItems } from './pages/settings/settingsNavItems';
import { useVoiceCall } from './voice-call/CallProvider';
import { CALL_TEAM_PATH } from './voice-call/voiceCall';
import { MY_REMINDERS_PATH, useReminderCounts, useStaffRemindersAllowed } from './pages/staff-reminder/staffReminderApi';

// The menu highlights the item whose path is the longest prefix of the address.
// The dashboard's path '/admin' is a prefix of every page, so a page with no menu
// item of its own (settings, my assets) lit up the dashboard. Highlight it only on
// '/admin' itself: when no other item matches, highlight nothing.
const DASHBOARD_PATH = '/admin';
function sideMenuActivePath(items: SideMenuItemData[], path: string): string | undefined {
  if (path === DASHBOARD_PATH) return path;
  const matches = (nodes: SideMenuItemData[]): boolean =>
    nodes.some((n) => {
      if (n.type === 'group' || n.type === 'separator' || n.type === 'custom') return false;
      return (!!n.path && n.path !== DASHBOARD_PATH && path.startsWith(n.path)) || (!!n.children && matches(n.children));
    });
  return matches(items) ? path : undefined;
}

const lgQuery = window.matchMedia('(min-width: 1024px)');
const subscribeLg = (cb: () => void) => { lgQuery.addEventListener('change', cb); return () => lgQuery.removeEventListener('change', cb); };
const getIsLg = () => lgQuery.matches;

// User menu component
function UserMenu({ collapsed }: { collapsed: boolean }) {
  const [open, setOpen] = useState(false);
  // Lives here, not in the menu: the dialog must outlive the PopOver (see
  // SystemSignalDialog — unmounting it mid-close strands the modal backdrop).
  const [signalDetail, setSignalDetail] = useState<SignalRow | null>(null);
  // Same reason: the switch confirmation outlives the menu that opened it.
  const [switchTarget, setSwitchTarget] = useState<MyUserLink | null>(null);
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const { theme, setTheme } = useTheme();
  const settingsItems = useSettingsNavItems();
  const { available: callingAvailable, me: callMe, inCall } = useVoiceCall();
  // My reminders (WO 2026-12-13 staff_personal_reminder_1992 §4.2): the badge is the
  // DB's counts.due, loaded here at app open; not for deal-partner shops.
  const remindersAllowed = useStaffRemindersAllowed();
  const { data: reminderCounts } = useReminderCounts();
  const remindersDue = remindersAllowed ? reminderCounts?.due ?? 0 : 0;

  const handleLogout = async () => {
    setOpen(false);
    await logout();
    // Hard navigation, not navigate(): logout must nuke everything. A SPA
    // transition keeps the JS heap — React Query cache, component state,
    // timers — so the next user logging in would see the previous user's
    // data until each query went stale. Reloading drops all of it.
    window.location.replace('/login');
  };

  const displayName = user?.nickname || user?.firstname || user?.username || 'User';
  const roleName = user?.role_code ? getRoleLabel(t, user.actual_role_code ?? user.role_code) : '';
  // Where this account works: holding · company · branch, from what the
  // backend sent (no holding_name = no holding on the label, by its rule).
  const workplace = workplaceLabel(user);
  const linksAllowed = canUseUserLinks(user?.actual_role_code ?? user?.role_code);
  const { data: userLinks = [] } = useMyUserLinks(linksAllowed);

  return (
    <>
    {/* maxHeight: PopOver defaults to 300px, which clips this menu (settings →
        theme/language → help → 3 signal rows → logout ≈ 350px) and pushes
        logout behind a scroll. PopOver still clamps to the viewport itself. */}
    <PopOver
      isOpen={open}
      onClose={() => setOpen(false)}
      placement="top"
      align="center"
      offset={4}
      openDelay={0}
      triggerClassName="w-full"
      minWidth="calc(var(--spacing-side-menu) - 1rem)"
      maxWidth="calc(var(--spacing-side-menu) - 1rem)"
      maxHeight="min(32rem, 70dvh)"
      trigger={
        <button
          className={clsx('flex items-center gap-3 py-2.5 transition-all text-item-fg hover:bg-item-hover-bg w-full cursor-pointer', collapsed ? 'px-1.5' : 'px-3')}
          onClick={() => setOpen(!open)}
        >
          {/* Coloured by user id: two user accounts of one person share a name. */}
          <span className="relative shrink-0 inline-flex">
            <UserAvatar userId={user?.user_id} name={displayName} size={36} />
            {remindersDue > 0 && (
              <span
                className="absolute -top-0.5 -right-0.5 w-3 h-3 rounded-full bg-warning border-2 border-side-menu-bg"
                role="img"
                aria-label={t('staffReminder.menuDot', { count: remindersDue })}
                data-testid="reminder-due-dot"
              />
            )}
          </span>
          <div className="flex-1 text-left min-w-0 gap-1 flex flex-col">
            <div className="text-sm font-medium truncate leading-tight">{displayName}</div>
            <div className="text-xs leading-tight text-subtle truncate">{roleName}</div>
            {workplace && (
              <div className="text-xs leading-tight text-subtle truncate" data-testid="workplace-label" title={workplace}>{workplace}</div>
            )}
          </div>
          <ChevronsUpDown size={14} className="opacity-50 shrink-0" />
        </button>
      }
    >
      <div className="py-1">
        {linksAllowed && (
          <UserLinksMenuSection
            links={userLinks}
            onPick={(row) => { setOpen(false); setSwitchTarget(row); }}
            onManage={() => { setOpen(false); navigate('/admin/settings/linked-accounts'); }}
          />
        )}
        {/* Only while calling is on for this company (UI_SUMMARY/175). */}
        {callingAvailable && (
          <MenuItem
            icon={<Phone size={14} />}
            label={t('voiceCall.menu.team')}
            rightIcon={inCall
              ? <span className="w-2 h-2 rounded-full bg-success" role="img" aria-label={t('voiceCall.status.talking')} />
              : callMe && !callMe.profile.enabled ? <Badge size="xs">{t('voiceCall.menu.notEnabled')}</Badge> : undefined}
            onClick={() => { navigate(CALL_TEAM_PATH); setOpen(false); }}
          />
        )}
        {remindersAllowed && (
          <MenuItem
            icon={<BellRing size={14} />}
            label={t('staffReminder.pageTitle')}
            rightIcon={remindersDue > 0 ? <Badge size="xs" color="warning">{remindersDue}</Badge> : undefined}
            onClick={() => { navigate(MY_REMINDERS_PATH); setOpen(false); }}
          />
        )}
        <MenuItem
          icon={<Settings size={14} />}
          label={t('settings.title')}
          onClick={() => { navigate('/admin/settings/profile'); setOpen(false); }}
        />
        {/* The rest of the settings pages. Below 1024px (iPad) the settings page's own
            menu is hidden, so this is the only way in. Profile = the ตั้งค่า row above;
            appearance = the theme row below; linked accounts = the switch section's row. */}
        {settingsItems
          // linked accounts = the item under the switch rows above.
          .filter((it) => it.path !== '/admin/settings/profile' && it.path !== '/admin/settings/appearance'
            && !(linksAllowed && it.path === '/admin/settings/linked-accounts'))
          .map(({ path, labelKey, icon: Icon }) => (
            <MenuItem
              key={path}
              icon={<Icon size={14} />}
              label={t(labelKey)}
              onClick={() => { navigate(path); setOpen(false); }}
            />
          ))}
        <MenuSeparator />
        <SubMenu icon={<Settings size={14} />} label={t('theme.title')}>
          <MenuItem
            rightIcon={theme === 'light' ? <Checkmark width={14} height={14} /> : undefined}
            label={t('theme.light')}
            onClick={() => { setTheme('light'); setOpen(false); }}
          />
          <MenuItem
            rightIcon={theme === 'dark' ? <Checkmark width={14} height={14} /> : undefined}
            label={t('theme.dark')}
            onClick={() => { setTheme('dark'); setOpen(false); }}
          />
          <MenuItem
            rightIcon={theme === 'system' ? <Checkmark width={14} height={14} /> : undefined}
            label={t('theme.system')}
            onClick={() => { setTheme('system'); setOpen(false); }}
          />
        </SubMenu>
        <SubMenu icon={<Languages size={14} />} label={t('language.title')}>
          <MenuItem label={t('language.en')} onClick={() => { i18n.changeLanguage('en'); setOpen(false); }} />
          <MenuItem label={t('language.th')} onClick={() => { i18n.changeLanguage('th'); setOpen(false); }} />
        </SubMenu>
        <MenuItem
          icon={<HelpCircle size={14} />}
          label={t('help.title')}
          onClick={() => { navigate('/admin/help'); setOpen(false); }}
        />
        <MenuSeparator />
        <SystemSignalSection
          menuOpen={open}
          onSelect={(row) => { setSignalDetail(row); setOpen(false); }}
        />
        <MenuSeparator />
        <MenuItem
          icon={<LogOut size={14} />}
          label={t('auth.logout')}
          onClick={handleLogout}
          danger
        />
      </div>
    </PopOver>
    <SystemSignalDialog row={signalDetail} onClose={() => setSignalDetail(null)} />
    <SwitchUserConfirmModal target={switchTarget} onClose={() => setSwitchTarget(null)} />
    </>
  );
}

export const AppSideNav = () => {
  const [menuCollapsed, setMenuCollapsed] = useState(() => localStorage.getItem('sidebar-collapsed') === 'true');
  const [isMobile, setIsMobile] = useState(false);
  const isLg = useSyncExternalStore(subscribeLg, getIsLg);
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useTranslation();
  const navGuard = useNavGuard();
  const { user, can, isDealPartner, skipsDayClose, isFundCompany, inFundRepoPool } = useAuth();
  const role = user?.role_code ?? '';
  const { showFin1, showFin2 } = useMyCommercialModels();
  const { hasPermission } = useMyPermissions();
  const locationCan = useLocationViewCan().data;
  const canGrantLocation = locationCan?.can_grant === true;
  const canViewLocation = locationCan?.can_view === true;
  // Silent watch: only the RPC knows — the repo team reaches it through the
  // company's repo right, which no permission row shows (UI_SUMMARY 163 §2).
  const canViewSilent = useSilentWatchCan().data?.can_view === true;
  // Parts-change tasks: the same rule — fn_parts_task_can alone (work order 2026-12-06 §2).
  const canViewParts = usePartsTaskCan().data?.can_view === true;
  const mdmEnabled = useMdmEnabled();
  const overdueCallEnabled = useOverdueCallEnabled();
  // Company inventory approves POs and buybacks only (NOTICE 2026-10-30), so its
  // badge counts those kinds rather than counters.pending_approvals.
  const approvalScope = useApprovalScope();
  const { canApprove } = approvalScope;
  const scopedApprovalCount = useScopedPendingApprovalCount(approvalScope).data ?? 0;
  // Deal-partner credit review — the credit desk plus the admins above it.
  // Visibility only; every RPC re-checks PARTNER.CREDIT_APPROVE and pool
  // membership server-side.
  const canReviewPartnerCases = isFundCompany
    && ['COMPANY_CREDIT', 'COMPANY_ADMIN', 'HOLDING_ADMIN', 'SYSTEM_DEV'].includes(role);
  // Shop payouts — read the permission, never role_code. The role list this
  // used to carry named COMPANY_FINANCE, which is not a role that exists, and
  // omitted COMPANY_ACCOUNTANT, which is what the fund's finance desk actually
  // is: the desk that issues and pays these documents could not see its own
  // menu entry, so the payout screens fell through to the dashboard row.
  // PARTNER.PAYOUT_APPROVE reaches a user by role or by a per-user grant, and
  // only v_my_permissions sees both. Visibility only; every payout RPC
  // re-checks the permission and pool membership server-side.
  //
  // Every entry in the shop-money flow is also gated on the company being a
  // fund company. The owner's rule (09-21) is that an operating or external
  // company must not see these at all — not shown-and-empty, not
  // shown-and-blocked, absent. The permission alone is not enough: it can
  // reach someone on the operating side, and the database refusing the write
  // afterwards is a second line of defence, not the first.
  const canPayPartners = isFundCompany && hasPermission('PARTNER.PAYOUT_APPROVE');
  // Fund finance works the shop payment requests, so the accountant role joins
  // the credit/admin set the deal-partner group already used (C1a screen S5).
  const canSeePartnerSettlements = isFundCompany
    && ['COMPANY_ACCOUNTANT', 'COMPANY_CREDIT', 'COMPANY_ADMIN', 'HOLDING_ADMIN', 'SYSTEM_DEV'].includes(role);
  // Repo/legal access is grant-based at the DB, but nav visibility is by role:
  // repo staff + admins see the section (DB returns empty rows for anyone without a grant).
  const isRepoRole = isRepoMenuRole(role);
  // Setting repo/legal permissions is a company admin's job alone: the backend
  // reads the company from the caller's login and only company admins hold the
  // permission (a holding admin is refused "no company in token"). Same rule
  // in the section's own sub-nav (RepoLayout).
  const isRepoAdmin = role === 'COMPANY_ADMIN';
  const canChat = can('CONTRACT.CHAT');
  // Slip review queue. Read from v_my_permissions, not can() / role: the fund
  // company's finance desk gets PAYMENT.SUBMISSION_REVIEW by role but its
  // money permissions as per-user grants, and my_capabilities never sees a
  // grant (doc 144 §4). While the permission list is still loading the entry
  // stays hidden rather than flashing in and out. A branch collector in a
  // pool reviews slips too and holds the permission by role, so one test
  // covers both. Verified on DEV: db_fund_credit_a has no such permission and
  // the queue returns zero rows for them — an entry they can only ever find
  // empty.
  const canReviewSlips = hasPermission('PAYMENT.SUBMISSION_REVIEW');
  // A fund company's daily money screens (UI_SUMMARY/148). Read the permission
  // from v_my_permissions, never role_code: the finance desk and the fund admin
  // both hold FUND.RECON_SAVE, and the credit desk in the same company does
  // not. The summary itself needs only REPORT.DAILY.READ, but everyone who can
  // see these screens at all holds one of the two, and a shop or operating-side
  // user holds neither — the RPC answers FUND.NOT_FOUND.COMPANY for them, so
  // showing the entry would be showing a dead end.
  const canSeeFundDayMoney = isFundCompany
    && (hasPermission('FUND.RECON_SAVE') || hasPermission('REPORT.DAILY.READ'));
  // The cash position, passbooks and money book read on FUND.CAPITAL.READ — the
  // credit desk holds it and sees "ต้องเติม" there (work order 2026-11-26 §5).
  const canSeeFundCash = isFundCompany && !isDealPartner
    && (canSeeFundDayMoney || hasPermission('FUND.CAPITAL.READ'));
  // The balance sheet and the monthly fees (UI_SUMMARY/172 §1): the sheet on
  // FUND.BALANCE_SHEET.READ; the fees and their settings also for whoever pays
  // the shops (PARTNER.PAYOUT_APPROVE).
  const canSeeFundBalanceSheet = isFundCompany && !isDealPartner && hasPermission('FUND.BALANCE_SHEET.READ');
  const canSeeFundFees = isFundCompany && !isDealPartner
    && (hasPermission('FUND.BALANCE_SHEET.READ') || hasPermission('PARTNER.PAYOUT_APPROVE'));
  const canSeeFundMoney = canSeeFundDayMoney || canSeeFundCash || canSeeFundBalanceSheet || canSeeFundFees;
  // บัญชี → เก็บค่างวด(รายวัน) — its own audience (work order 1857 §2).
  const canSeeCollectionDaily = useCanSeeCollectionDaily();
  const { visible: dockVisible, toggleDock } = useChatDock();

  const {
    pendingApprovals,
    pendingSlips,
    pendingSlipBranches,
    unclosedCount,
    pendingPairingCount,
    savingContractsCount,
    draftContractsCount,
    pendingPaymentCount,
    partnerCasesPendingCount,
    partnerActionRequiredCount,
    partnerCasesReturnedCount,
    partnerSettlementsAwaitingCloseCount,
    partnerBuybacksWaitingPayCount,
    depositOverdueCount,
    pausedContractsCount,
    readyToCloseCount,
    deviceUnboundCount,
    unreadChatCount,
    callCenterMineCount,
    unassignedNoCollectorCount,
    legalWaitCount,
    unreadNotifCount,
    fundDayUnclosedCount,
    silentWatchCount,
    lostModeStuckCount,
    partsTaskCount,
    fieldFindCount,
  } = useNavCounts();

  // Render an icon with an optional count badge.
  // - Expanded: inline Badge to the right of the label (returned via `badge`).
  // - Collapsed: a small dot pinned to the top-right of the icon (returned via `icon` wrapper).
  //
  // `groupCount` is for badges that carry two readings — how many groups have work
  // waiting, and how much work that is in total. It renders as "3 (12)" and drives
  // visibility off the total, so a menu never goes quiet while work is pending.
  // Pass 0 to show the total alone.
  const iconWithCount = (
    icon: React.ReactNode,
    count: number,
    groupCount = 0,
  ): { icon: React.ReactNode; badge?: React.ReactNode } => {
    if (count <= 0) return { icon };
    const capped = (n: number) => (n > NAV_COUNT_CAP ? `${NAV_COUNT_CAP}+` : String(n));
    const label = groupCount > 0 ? `${capped(groupCount)} (${capped(count)})` : capped(count);
    if (menuCollapsed && !isMobile) {
      // The dot is a 14px pill riding the icon corner — only the total fits, so
      // the two-number form collapses to the number that means "how much work".
      const dotLabel = capped(count);
      return {
        icon: (
          <span key="icon-with-dot" className="relative inline-flex">
            {icon}
            <span
              key="dot"
              className="nav-count-dot absolute -top-1.5 -right-2 inline-flex items-center justify-center min-w-[14px] h-[14px] px-1 rounded-full text-[9px] font-semibold tabular-nums ring-1 ring-bg"
              style={{
                background: 'var(--color-badge-warning-bg, color-mix(in srgb, var(--color-warning) 20%, var(--color-surface)))',
                color: 'var(--color-badge-warning-fg, var(--color-warning-fade, var(--color-warning)))',
              }}
              aria-label={`${dotLabel} pending`}
            >
              <span>{dotLabel}</span>
            </span>
          </span>
        ),
      };
    }
    return {
      icon,
      badge: <Badge key="nav-count-badge" color="warning" size="xs">{label}</Badge>,
    };
  };

  // A deal-partner shop's contract menu: its own list, in the order a shop
  // works, under two headings. ContractsLayout builds from the same list.
  const shopCounts = { todo: partnerActionRequiredCount, draft: draftContractsCount, pendingApproval: partnerCasesPendingCount, returned: partnerCasesReturnedCount, pendingPayment: pendingPaymentCount, settlementClose: partnerSettlementsAwaitingCloseCount, buybacksWaitingPay: partnerBuybacksWaitingPayCount };
  const shopContractChildren: SideMenuItemData[] = [];
  let shopGroup: string | undefined;
  for (const s of SHOP_STAGES) {
    if (s.group && s.group !== shopGroup) {
      shopContractChildren.push({ type: 'group', key: `grp-shop-${s.group}`, label: t(SHOP_STAGE_GROUP_LABEL[s.group]) });
    }
    shopGroup = s.group;
    const Icon = s.icon;
    shopContractChildren.push(s.accent
      ? {
        key: s.key,
        icon: <Icon size="1rem" className="text-primary-fg" />,
        label: <span className="text-primary-fg font-medium">{t(s.labelKey)}</span>,
        path: s.path,
      }
      : {
        key: s.key,
        ...(s.count ? iconWithCount(<Icon size="1rem" />, shopCounts[s.count]) : { icon: <Icon size="1rem" /> }),
        label: t(s.labelKey),
        path: s.path,
      });
  }

  // Staff's contract menu: same shape as the shop's, from its own list.
  // ContractsLayout builds from the same list.
  const staffCounts = {
    saving: savingContractsCount, draft: draftContractsCount, pendingPayment: pendingPaymentCount,
    pendingPairing: pendingPairingCount, deposited: depositOverdueCount, paused: pausedContractsCount, readyToClose: readyToCloseCount, deviceUnbound: deviceUnboundCount,
  };
  const staffContractChildren: SideMenuItemData[] = [];
  let staffGroup: string | undefined;
  for (const s of STAFF_CONTRACT_MENU) {
    if (s.group && s.group !== staffGroup) {
      staffContractChildren.push({ type: 'group', key: `grp-staff-${s.group}`, label: t(STAFF_CONTRACT_GROUP_LABEL[s.group]) });
    }
    staffGroup = s.group;
    const Icon = s.icon;
    staffContractChildren.push(s.accent
      ? {
        key: s.key,
        icon: <Icon size="1rem" className="text-primary-fg" />,
        label: <span className="text-primary-fg font-medium">{t(s.labelKey)}</span>,
        path: s.path,
      }
      : {
        key: s.key,
        ...(s.count ? iconWithCount(<Icon size="1rem" />, staffCounts[s.count]) : { icon: <Icon size="1rem" /> }),
        label: t(s.labelKey),
        path: s.path,
      });
  }

  const menuItems: SideMenuItemData[] = [
    { key: 'dashboard', icon: <LayoutDashboard size="1rem" />, label: t('nav.dashboard'), path: '/admin' },
    {
      key: 'contracts', icon: <FileText size="1rem" />, label: t('nav.contracts'),
      path: '/admin/contracts',
      children: isDealPartner ? shopContractChildren : staffContractChildren,
    },
    // Roles without customer access (repo, inventory) got an empty page.
    ...(can('CUSTOMER.READ')
      ? [{
          key: 'customers', icon: <UserSearch size="1rem" />, label: t('nav.customers'),
          path: '/admin/customers',
        }]
      : []),
    ...(canReviewSlips
      ? [{
          key: 'payment-submissions',
          ...iconWithCount(<Receipt size="1rem" />, pendingSlips, pendingSlipBranches),
          label: t('nav.paymentSubmissions'),
          path: '/admin/payment-submissions',
        }]
      : []),
    ...(canChat
      ? [(() => {
          const base = iconWithCount(<MessageSquare size="1rem" />, unreadChatCount);
          return {
            key: 'chat',
            ...base,
            label: t('nav.chat'),
            path: '/admin/chat',
            // Toggle for the floating dock, alongside the unread count. Hidden
            // when collapsed (no room) and on mobile (no dock there — chat is
            // a full page). stopPropagation so it never triggers navigation.
            // Collapsed: no wrapper — an empty one is an extra child in the
            // button and pushed the icon 4px off-centre.
            badge: menuCollapsed || isMobile ? base.badge : (
              <span key="chat-nav-actions" className="inline-flex items-center gap-1">
                <span
                  role="button"
                  tabIndex={0}
                  aria-label={t('chat.dock.toggle')}
                  title={t('chat.dock.toggle')}
                  onClick={(e) => { e.stopPropagation(); e.preventDefault(); toggleDock(); }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.stopPropagation(); e.preventDefault(); toggleDock();
                    }
                  }}
                  className={`inline-flex items-center justify-center w-5 h-5 rounded transition-colors cursor-pointer hover:bg-surface-hover ${
                    dockVisible ? 'text-primary-fg' : 'text-subtle'
                  }`}
                >
                  <PictureInPicture2 size={13} />
                </span>
                {base.badge}
              </span>
            ),
          };
        })()]
      : []),
    // NNF Extra — labels are NNF brand names, intentionally English in every
    // language (owner: the name signals "NNF designed this"). Content inside
    // the screens is Thai as normal. Visible wherever NNF App was visible.
    {
      key: 'nnf-extra',
      // Device-watch work waiting: silent devices nobody checked + devices
      // stuck in Lost Mode (both from the counters RPC, 163 §3 / 164 §2).
      // All of it is MDM work, so a company without MDM has no badge here, and the
      // section opens on the first page it still has.
      ...iconWithCount(<Sparkles size="1rem" />, !mdmEnabled ? 0
        : (canViewSilent ? silentWatchCount : 0) + (canViewParts ? partsTaskCount : 0) + (isDealPartner ? 0 : lostModeStuckCount + fieldFindCount)),
      label: t('nav.nnfExtra'),
      path: mdmEnabled ? '/admin/nnf-extra/mdm-devices' : '/admin/nnf-extra/app',
      children: [
        ...(mdmEnabled
          ? [{ key: 'mdm-devices', icon: <ListChecks size="1rem" />, label: t('nav.mdmDevices'), path: '/admin/nnf-extra/mdm-devices' }]
          : []),
        ...(mdmEnabled && canViewSilent
          ? [{ key: 'silent-watch', ...iconWithCount(<MonitorX size="1rem" />, silentWatchCount), label: t('nav.silentWatch'), path: '/admin/nnf-extra/silent-watch' }]
          : []),
        // Parts-change tasks (work order 2026-12-06): fn_parts_task_can.can_view only.
        ...(mdmEnabled && canViewParts
          ? [{ key: 'parts-task', ...iconWithCount(<Replace size="1rem" />, partsTaskCount), label: t('nav.partsTask'), path: '/admin/nnf-extra/parts-task' }]
          : []),
        // Every staff role sees it (owner 11-13); a shop session has no list yet.
        ...(mdmEnabled && !isDealPartner
          ? [// Open find jobs (186): the list is empty for anyone who can't press find.
             { key: 'field-find', ...iconWithCount(<Radar size="1rem" />, fieldFindCount), label: t('nav.fieldFind'), path: '/admin/nnf-extra/field-find' },
             { key: 'lost-mode-stuck', ...iconWithCount(<LockKeyhole size="1rem" />, lostModeStuckCount), label: t('nav.lostModeStuck'), path: '/admin/nnf-extra/lost-mode-stuck' },
             // The picture of both (UI 165): every staff member, the silent part only for can_view.
             { key: 'device-watch', icon: <ScanEye size="1rem" />, label: t('nav.deviceWatch'), path: '/admin/nnf-extra/device-watch' }]
          : []),
        ...(mdmEnabled
          ? [{ key: 'nnf-mdm', icon: <MonitorSmartphone size="1rem" />, label: t('nav.mdmDetection'), path: '/admin/nnf-extra/mdm' }]
          : []),
        // The system's overdue-notice calls (UI 189): not MDM work, every staff role, no count.
        ...(overdueCallEnabled
          ? [{ key: 'overdue-call', icon: <PhoneCall size="1rem" />, label: t('nav.overdueCall'), path: '/admin/nnf-extra/overdue-call' }]
          : []),
        // What the system found on each slip (UI 191): every staff role, no feature flag, no count.
        ...(!isDealPartner
          ? [{ key: 'slip-assist', icon: <ScanText size="1rem" />, label: t('nav.slipAssist'), path: '/admin/nnf-extra/slip-assist' }]
          : []),
        { key: 'nnf-app', icon: <Smartphone size="1rem" />, label: t('nav.appDetection'), path: '/admin/nnf-extra/app' },
        ...(canViewLocation
          ? [{ key: 'customer-map', icon: <MapIcon size="1rem" />, label: t('nav.customerMap'), path: '/admin/nnf-extra/customer-map' }]
          : []),
        ...(canGrantLocation
          ? [{ key: 'location-access', icon: <MapPinned size="1rem" />, label: t('nav.locationAccess'), path: '/admin/nnf-extra/location-access' }]
          : []),
      ],
    },
    ...(canApprove
      ? [{
          key: 'approvals',
          ...iconWithCount(<ClipboardCheck size="1rem" />, approvalScope.types ? scopedApprovalCount : pendingApprovals),
          label: t('nav.approvals'),
          path: '/admin/approvals',
        }]
      : []),
    // Deal-partner work, gathered under one parent. Six sibling rows at the top
    // level read as six unrelated features; they are one relationship with a
    // shop, seen at different stages — the credit request, the money owed, the
    // payment, the device coming back. Each child keeps its own permission
    // gate, so the parent shows only what this user could already reach, and
    // disappears entirely when that is nothing.
    ...(() => {
      const dealPartnerChildren = [
        ...(canReviewPartnerCases || canSeePartnerSettlements || canPayPartners
          ? [{ type: 'group' as const, key: 'grp-deal-partner', label: t('nav.groupDealPartnerWork') }]
          : []),
        ...(canReviewPartnerCases
          ? [{
              key: 'partner-cases',
              icon: <Store size="1rem" />,
              label: t('nav.partnerCases'),
              path: '/admin/partner-cases',
            }]
          : []),
        ...(canSeePartnerSettlements
          ? [{
              key: 'partner-settlements',
              icon: <Receipt size="1rem" />,
              label: t('nav.partnerSettlements'),
              path: '/admin/partner-settlements',
            }]
          : []),
        ...(canPayPartners
          ? [{
              key: 'fund-bills',
              icon: <Banknote size="1rem" />,
              label: t('nav.fundBills'),
              path: '/admin/fund-bills',
            }, {
              key: 'fund-clawback',
              icon: <Undo2 size="1rem" />,
              label: t('nav.fundClawback'),
              path: '/admin/fund-clawback',
            }]
          : []),
        ...(canSeePartnerSettlements
          ? [{
              key: 'partner-balance',
              icon: <Wallet size="1rem" />,
              label: t('nav.partnerBalance'),
              path: '/admin/partner-balance',
            }, {
              key: 'shop-commission',
              icon: <Layers size="1rem" />,
              label: t('nav.shopCommission'),
              path: '/admin/shop-commission',
            }]
          : []),
        ...(canPayPartners
          ? [{
              key: 'staff-partner-returns',
              icon: <PackageCheck size="1rem" />,
              label: t('nav.staffPartnerReturns'),
              path: '/admin/partner-returns',
            }, {
              key: 'staff-partner-return-warehouse',
              icon: <Warehouse size="1rem" />,
              label: t('nav.staffPartnerReturnWarehouse'),
              path: '/admin/partner-returns/warehouse',
            }]
          : []),
      ];
      // The heading row is not a destination, so look past it for the first
      // real child — that is where the parent points, so clicking it lands
      // somewhere this user can actually go.
      const firstPath = dealPartnerChildren.find(c => 'path' in c && c.path)?.path;
      if (!firstPath) return [];
      return [{
        key: 'deal-partner',
        icon: <Handshake size="1rem" />,
        label: t('nav.dealPartner'),
        path: firstPath,
        children: dealPartnerChildren,
      }];
    })(),
    // The fund's money (doc 155 menu, owner 10-30): looking at money, from the
    // overall position down to the lines, then settings. Same items and order
    // as the section's own sub-nav (FundMoneyLayout).
    ...(canSeeFundMoney
      ? [{
          key: 'fund-money',
          ...iconWithCount(<PiggyBank size="1rem" />, fundDayUnclosedCount),
          label: t('nav.fundMoney'),
          path: '/admin/fund-cash',
          children: [
            { type: 'group' as const, key: 'grp-fund-view', label: t('nav.groupFundView') },
            ...(canSeeFundCash ? [
              { key: 'fund-cash', icon: <PiggyBank size="1rem" />, label: t('nav.fundCash'), path: '/admin/fund-cash' },
              { key: 'fund-passbook', icon: <BookOpenText size="1rem" />, label: t('nav.fundPassbook'), path: '/admin/fund-passbook' },
            ] : []),
            ...(canSeeFundDayMoney ? [{
              key: 'fund-day-money',
              // Fund days with activity still to close (always 0 while the
              // holding's day-close switch is off).
              ...iconWithCount(<CalendarClock size="1rem" />, fundDayUnclosedCount),
              label: t('nav.fundDayMoney'),
              path: '/admin/fund-day-money',
            },
            { key: 'fund-day-recon', icon: <History size="1rem" />, label: t('nav.fundDayRecon'), path: '/admin/fund-day-recon' },
            ] : []),
            // The books are read-only for anyone who can see the daily money; the
            // three movement buttons on the page carry their own permissions.
            ...(canSeeFundCash ? [
              { key: 'fund-book', icon: <Wallet size="1rem" />, label: t('nav.fundBook'), path: '/admin/fund-book' },
            ] : []),
            ...(canSeeFundBalanceSheet ? [
              { key: 'fund-balance-sheet', icon: <Scale size="1rem" />, label: t('nav.fundBalanceSheet'), path: '/admin/fund-balance-sheet' },
            ] : []),
            ...(canSeeFundFees ? [
              { key: 'fund-fees', icon: <ReceiptText size="1rem" />, label: t('nav.fundFees'), path: '/admin/fund-fees' },
            ] : []),
            // Settings: the fund's own accounts, and the phones that forward the
            // bank's SMS for them (also under Company — same page).
            ...(hasPermission('BANK_ACCOUNT.COMPANY_MANAGE') || hasPermission('SMS.VIEW') || hasPermission('SMS.MANAGE') || isFundCompany ? [
              { type: 'group' as const, key: 'grp-fund-settings', label: t('nav.groupFundSettings') },
              ...(canSeeFundFees ? [
                { key: 'fund-fee-settings', icon: <SlidersHorizontal size="1rem" />, label: t('nav.fundFeeSettings'), path: '/admin/fund-fee-settings' },
              ] : []),
              ...(hasPermission('BANK_ACCOUNT.COMPANY_MANAGE') ? [
                { key: 'fund-bank-accounts', icon: <Landmark size="1rem" />, label: t('nav.fundBankAccounts'), path: '/admin/company/bank-accounts?tab=company' },
              ] : []),
              // The shops' accounts the fund pays into — the other direction
              // from the fund's own accounts above; one tab on the same page.
              ...(isFundCompany ? [
                { key: 'fund-partner-payout-accounts', icon: <Store size="1rem" />, label: t('nav.fundPartnerPayoutAccounts'), path: '/admin/company/bank-accounts?tab=partner-payout' },
              ] : []),
              ...(hasPermission('SMS.VIEW') || hasPermission('SMS.MANAGE') ? [
                { key: 'fund-sms-relay', icon: <MessageSquareText size="1rem" />, label: t('nav.smsRelay'), path: '/admin/company/sms-relay' },
              ] : []),
            ] : []),
          ],
        }]
      : []),
    {
      key: 'retail', icon: <Store size="1rem" />, label: t('nav.retail'),
      path: '/admin/retail/bills',
    },
    {
      key: 'collections',
      icon: <AlertTriangle size="1rem" />,
      label: t('nav.collections'),
      path: '/admin/collections/worklist',
      children: [
        { type: 'group', key: 'grp-collections-daily', label: t('nav.groupCollectionsDaily') },
        { key: 'overdue-worklist', icon: <CalendarDays size="1rem" />, label: t('nav.overdueWorklist'), path: '/admin/collections/worklist' },
        { key: 'collections-calls', ...iconWithCount(<Headset size="1rem" />, callCenterMineCount), label: t('nav.callCenter'), path: '/admin/collections/calls' },
        ...((can('OPS.ASSIGN.MANAGE') || can('OPS.ASSIGN.OVERSEE')) ? [
          { type: 'group' as const, key: 'grp-collections-manage', label: t('nav.groupCollectionsManage') },
          ...(can('OPS.ASSIGN.OVERSEE') ? [
            { key: 'collections-branch-overview', icon: <LayoutDashboard size="1rem" />, label: t('nav.branchOverview'), path: '/admin/collections/branch-overview' },
            { key: 'collections-pools', icon: <Users2 size="1rem" />, label: t('nav.collectionPools'), path: '/admin/collections/pools' },
          ] : []),
          ...(can('OPS.ASSIGN.MANAGE') ? [
            { key: 'collections-team-load', icon: <Users size="1rem" />, label: t('nav.teamLoad'), path: '/admin/collections/team-load' },
            { key: 'collections-unassigned', ...iconWithCount(<UserX size="1rem" />, unassignedNoCollectorCount), label: t('nav.unassigned'), path: '/admin/collections/unassigned' },
            { key: 'collections-unassignable', icon: <AlertTriangle size="1rem" />, label: t('nav.unassignable'), path: '/admin/collections/unassignable' },
          ] : []),
        ] : []),
        { type: 'group' as const, key: 'grp-collections-reports', label: t('nav.groupCollectionsReports') },
        { key: 'collections-overdue-aging', icon: <Hourglass size="1rem" />, label: t('nav.overdueAging'), path: '/admin/collections/overdue-aging' },
        { key: 'collections-timeline', icon: <Calendar size="1rem" />, label: t('nav.timelineOverview'), path: '/admin/collections/timeline' },
        ...(['COMPANY_ADMIN', 'HOLDING_ADMIN', 'SYSTEM_DEV'].includes(role) ? [
          { type: 'group' as const, key: 'grp-collections-config', label: t('nav.groupCollectionsConfig') },
          { key: 'collections-config', icon: <Settings size="1rem" />, label: t('nav.dunningConfig'), path: '/admin/collections/config' },
        ] : []),
      ],
    },
    ...(isRepoRole
      ? [{
          key: 'repo',
          ...iconWithCount(<Gavel size="1rem" />, legalWaitCount),
          label: t('nav.repoLegal'),
          path: '/admin/repo/pool',
          children: [
            { type: 'group' as const, key: 'grp-repo-work', label: t('nav.groupRepoWork') },
            { key: 'repo-pool', icon: <ListChecks size="1rem" />, label: t('nav.repoPool'), path: '/admin/repo/pool' },
            // What the team already recovered — right after the pool, because the pool
            // only holds jobs still waiting (IMPLEMENT 2026-11-28 repo_recovered 1806 §2).
            { key: 'repo-recovered', icon: <PackageCheck size="1rem" />, label: t('nav.repoRecovered'), path: '/admin/repo/recovered' },
            { key: 'repo-yard', icon: <Warehouse size="1rem" />, label: t('nav.repoYard'), path: '/admin/repo/yard' },
            { key: 'repo-recovery-report', icon: <BarChart3 size="1rem" />, label: t('nav.repoRecoveryReport'), path: '/admin/repo/recovery-report' },
            { key: 'repo-authority', icon: <FileSignature size="1rem" />, label: t('nav.repoAuthority'), path: '/admin/repo/authority' },
            // The fund's repo/legal team may issue the shop's buyback on a device return
            // (NOTICE 2026-12-15 2026/2027). Same page as the deal-partner group's entry.
            ...(inFundRepoPool ? [
              { key: 'repo-partner-returns', icon: <ArchiveRestore size="1rem" />, label: t('nav.staffPartnerReturns'), path: '/admin/partner-returns' },
            ] : []),
            ...(isRepoAdmin ? [
              { type: 'group' as const, key: 'grp-repo-admin', label: t('nav.groupRepoAdmin') },
              { key: 'repo-grants', icon: <ShieldCheck size="1rem" />, label: t('nav.repoGrants'), path: '/admin/repo/grants' },
            ] : []),
          ],
        }]
      : []),
    {
      key: 'repairs-top', icon: <Wrench size="1rem" />, label: t('nav.repairs'),
      path: '/admin/inventory/repairs',
    },
    {
      key: 'accounting',
      ...iconWithCount(<BookOpen size="1rem" />, unclosedCount),
      label: t('nav.accounting'),
      // The parent row lands on the first screen of the section, and for a
      // fund branch that is no longer day-close — it has none.
      path: skipsDayClose ? '/admin/accounting/bills' : '/admin/accounting/day-close',
      children: [
        { type: 'group', key: 'grp-acct-daily', label: t('nav.groupDaily') },
        { key: 'bills', icon: <Receipt size="1rem" />, label: t('nav.bills'), path: '/admin/accounting/bills' },
        { key: 'payment-list', icon: <ArrowUpRight size="1rem" />, label: t('nav.paymentList'), path: '/admin/accounting/payment-list' },
        { type: 'group', key: 'grp-acct-check', label: t('nav.groupCheckItems') },
        { key: 'payments', icon: <Banknote size="1rem" />, label: t('nav.payments'), path: '/admin/accounting/payments' },
        { key: 'installment-check', icon: <ListChecks size="1rem" />, label: t('nav.installmentCheck'), path: '/admin/accounting/installment-check' },
        { type: 'group', key: 'grp-acct-remit', label: t('nav.groupRemitDayClose') },
        { key: 'reconcile-item', icon: <ClipboardList size="1rem" />, label: t('nav.reconcileByItem'), path: '/admin/accounting/reconcile-item' },
        { key: 'reconcile-channel', icon: <Coins size="1rem" />, label: t('nav.reconcileByChannel'), path: '/admin/accounting/reconcile-channel' },
        // A branch of a fund company has no day to close (mig 1300): its money
        // goes straight to the fund's account, so there is no till to count.
        ...(skipsDayClose ? [] : [{
          key: 'day-close',
          ...iconWithCount(<CalendarCheck size="1rem" />, unclosedCount),
          label: t('nav.dayClose'),
          path: '/admin/accounting/day-close',
        }]),
        { type: 'group', key: 'grp-acct-reports', label: t('nav.groupReports') },
        { key: 'branch-balance', icon: <Scale size="1rem" />, label: t('nav.branchBalance'), path: '/admin/accounting/balance' },
        ...(canSeeCollectionDaily ? [
          { key: 'collection-daily', icon: <CalendarRange size="1rem" />, label: t('nav.collectionDaily'), path: '/admin/accounting/collection-daily' },
        ] : []),
        ...(['BRANCH_MANAGER', 'COMPANY_ADMIN', 'COMPANY_ACCOUNTANT', 'COMPANY_INVENTORY', 'HOLDING_ADMIN', 'SYSTEM_DEV'].includes(role) ? [
          { key: 'contracts-opened', icon: <TrendingUp size="1rem" />, label: t('nav.contractsOpened'), path: '/admin/accounting/contracts-opened' },
          { key: 'opened-by-model', icon: <Package size="1rem" />, label: t('nav.openedByModel'), path: '/admin/accounting/opened-by-model' },
          { key: 'retail-sales', icon: <ShoppingBag size="1rem" />, label: t('nav.retailSales'), path: '/admin/accounting/retail-sales' },
          { key: 'retail-sales-by-type', icon: <PieChartIcon size="1rem" />, label: t('nav.retailSalesByType'), path: '/admin/accounting/retail-sales-by-type' },
          { key: 'service-fee', icon: <Wrench size="1rem" />, label: t('nav.serviceFee'), path: '/admin/accounting/service-fee' },
          { key: 'service-fee-by-type', icon: <PieChartIcon size="1rem" />, label: t('nav.serviceFeeByType'), path: '/admin/accounting/service-fee-by-type' },
          { key: 'lot-intake', icon: <PackagePlus size="1rem" />, label: t('nav.lotIntake'), path: '/admin/accounting/lot-intake' },
          { key: 'lot-intake-by-model', icon: <Boxes size="1rem" />, label: t('nav.lotIntakeByModel'), path: '/admin/accounting/lot-intake-by-model' },
          { key: 'collection-monthly', icon: <Wallet size="1rem" />, label: t('nav.collectionMonthly'), path: '/admin/accounting/collection-monthly' },
          { key: 'branch-ranking', icon: <Medal size="1rem" />, label: t('nav.branchRanking'), path: '/admin/accounting/branch-ranking' },
          { key: 'daily-reports', icon: <FileSpreadsheet size="1rem" />, label: t('nav.dailyReports'), path: '/admin/accounting/reports' },
        ] : []),
        // Commission reports are for EVERY role, not just the report-viewer set:
        // a branch caller gets their own row back (with their true company-wide
        // rank), which is the whole point of the screen for sales staff.
        { key: 'commission-sales', icon: <Trophy size="1rem" />, label: t('nav.commissionSales'), path: '/admin/accounting/commission-sales' },
        { key: 'commission-branch', icon: <Store size="1rem" />, label: t('nav.commissionBranch'), path: '/admin/accounting/commission-branch' },
        // Financier form filling is a branch/company chore — holding-scope users
        // (HOLDING_ADMIN / HOLDING_VIEWER) never do it, so hide it from them.
        ...(['BRANCH_MANAGER', 'BRANCH_COLLECTOR', 'COMPANY_ADMIN', 'COMPANY_ACCOUNTANT', 'COMPANY_INVENTORY', 'SYSTEM_DEV'].includes(role) ? [
          { key: 'financier-form', icon: <ClipboardList size="1rem" />, label: t('nav.financierForm'), path: '/admin/accounting/financier-form' },
        ] : []),
        ...(['COMPANY_ADMIN', 'HOLDING_ADMIN', 'SYSTEM_DEV'].includes(role) ? [
          { type: 'group' as const, key: 'grp-acct-audit', label: t('nav.groupAudit') },
          { key: 'audit-flags', icon: <ShieldAlert size="1rem" />, label: t('nav.auditFlags'), path: '/admin/accounting/audit-flags' },
        ] : []),
      ],
    },
    {
      key: 'inventory', icon: <Warehouse size="1rem" />, label: t('nav.inventory'),
      path: '/admin/inventory/stock',
      children: [
        { type: 'group', key: 'grp-stock', label: t('nav.groupStock') },
        { key: 'stock', icon: <BarChart3 size="1rem" />, label: t('nav.stock'), path: '/admin/inventory/stock' },
        { key: 'lots', icon: <Boxes size="1rem" />, label: t('nav.lots'), path: '/admin/inventory/lots' },
        { key: 'assets', icon: <Box size="1rem" />, label: t('nav.assets'), path: '/admin/inventory/assets' },
        {
          key: 'branch-stock',
          icon: <ShoppingCart size="1rem" className="text-primary-fg" />,
          label: <span className="text-primary-fg font-medium">{t('nav.branchStock')}</span>,
          path: '/admin/inventory/branch-stock',
        },
        { key: 'internal-use-stock', icon: <UserCog size="1rem" />, label: t('nav.internalUseStock'), path: '/admin/inventory/internal-use' },
        { type: 'group', key: 'grp-procurement', label: t('nav.groupProcurement') },
        { key: 'po', icon: <ClipboardList size="1rem" />, label: t('nav.purchaseOrders'), path: '/admin/inventory/po' },
        { key: 'receiving', icon: <PackagePlus size="1rem" />, label: t('nav.receiving'), path: '/admin/inventory/receiving' },
        { type: 'group', key: 'grp-operations', label: t('nav.groupOperations') },
        { key: 'transfers', icon: <ArrowLeftRight size="1rem" />, label: t('nav.transfers'), path: '/admin/inventory/transfers' },
        { key: 'repairs', icon: <Wrench size="1rem" />, label: t('nav.repairs'), path: '/admin/inventory/repairs' },
        { key: 'barcodes', icon: <Barcode size="1rem" />, label: t('nav.barcodes'), path: '/admin/inventory/barcodes' },
        { type: 'group', key: 'grp-buyback', label: t('nav.groupBuyback') },
        { key: 'buyback', icon: <RotateCcw size="1rem" />, label: t('nav.buyback'), path: '/admin/inventory/buyback' },
        {
          key: 'new-buyback',
          icon: <HandCoins size="1rem" className="text-primary-fg" />,
          label: <span className="text-primary-fg font-medium">{t('nav.newBuyback')}</span>,
          path: '/admin/inventory/buyback/new',
        },
        { type: 'group', key: 'grp-inv-sales', label: t('nav.groupSales') },
        { key: 'asset-sales', icon: <Receipt size="1rem" />, label: t('nav.assetSales'), path: '/admin/inventory/asset-sales' },
      ],
    },
    {
      key: 'branch-expense',
      icon: <BookIcon size="1rem" />,
      label: t('nav.branchExpense'),
      path: '/admin/branch-expense/entries',
      children: [
        { type: 'group', key: 'grp-bxp-record', label: t('branchExpense.groupRecord') },
        { key: 'bxp-entries', icon: <BookIcon size="1rem" />, label: t('branchExpense.entries'), path: '/admin/branch-expense/entries' },
        // Report is open to branch roles too (RLS scopes them to their own
        // branch) — DELIVERY 2026-07-05. Config stays company-only.
        ...(['COMPANY_ADMIN', 'COMPANY_ACCOUNTANT', 'HOLDING_ADMIN', 'SYSTEM_DEV', 'BRANCH_MANAGER', 'BRANCH_STAFF'].includes(role) ? [
          { type: 'group' as const, key: 'grp-bxp-reports', label: t('branchExpense.groupReports') },
          { key: 'bxp-summary', icon: <BarChartIcon size="1rem" />, label: t('branchExpense.summary'), path: '/admin/branch-expense/summary' },
          { key: 'bxp-by-category', icon: <PieChartIcon size="1rem" />, label: t('branchExpense.byCategory'), path: '/admin/branch-expense/by-category' },
        ] : []),
        ...(['COMPANY_ADMIN', 'COMPANY_ACCOUNTANT', 'HOLDING_ADMIN', 'SYSTEM_DEV'].includes(role) ? [
          { type: 'group' as const, key: 'grp-bxp-config', label: t('branchExpense.groupConfig') },
          { key: 'bxp-categories', icon: <TagIcon size="1rem" />, label: t('branchExpense.categories'), path: '/admin/branch-expense/categories' },
        ] : []),
      ],
    },
    // เช็คราคา fan-out (owner-final 09-07): FIN2 calculator · FIN1 calculator ·
    // FIN1 finance rates. Branch users see children per their branch's
    // commercial_models; holding/company users see all three. Keep in sync with
    // PriceCheckLayout (dual-nav rule).
    ...(showFin1 || showFin2 ? [{
      key: 'price-check',
      icon: <Calculator size="1rem" />,
      label: t('nav.priceCheck'),
      path: showFin2 ? '/admin/price-check/fin2' : '/admin/price-check/fin1',
      children: [
        ...(showFin2 ? [
          { key: 'pc-fin2', icon: <Calculator size="1rem" />, label: t('nav.priceCheckFin2'), path: '/admin/price-check/fin2' },
        ] : []),
        ...(showFin1 ? [
          { key: 'pc-fin1', icon: <Calculator size="1rem" />, label: t('nav.priceCheckFin1'), path: '/admin/price-check/fin1' },
          { key: 'pc-finance-rates', icon: <Table2 size="1rem" />, label: t('nav.financeRates'), path: '/admin/price-check/finance-rates' },
          { key: 'pc-fin1-price-table', icon: <Tags size="1rem" />, label: t('nav.fin1PriceTable'), path: '/admin/price-check/fin1-price-table' },
        ] : []),
      ],
    }] : []),
    {
      key: 'products', icon: <Package size="1rem" />, label: t('nav.products'),
      path: '/admin/products/models',
      children: [
        { key: 'brands', icon: <Tag size="1rem" />, label: t('nav.brands'), path: '/admin/products/brands' },
        { key: 'families', icon: <Layers size="1rem" />, label: t('nav.families'), path: '/admin/products/families' },
        { key: 'attributes', icon: <SlidersHorizontal size="1rem" />, label: t('nav.attributes'), path: '/admin/products/attributes' },
        { key: 'models', icon: <Box size="1rem" />, label: t('nav.models'), path: '/admin/products/models' },
      ],
    },
    {
      key: 'pricing', icon: <DollarSign size="1rem" />, label: t('nav.pricing'),
      path: '/admin/pricing/pricebook',
      children: [
        { key: 'pricebook', icon: <DollarSign size="1rem" />, label: t('nav.pricebook'), path: '/admin/pricing/pricebook' },
        // NOTICE 2026-09-05: FIN1 rate config is holding/company-side only — never in branch menus.
        ...(role.startsWith('HOLDING_') || role.startsWith('COMPANY_') || role === 'SYSTEM_DEV' ? [
          { key: 'fin1-rate-config', icon: <SlidersHorizontal size="1rem" />, label: t('nav.fin1RateConfig'), path: '/admin/pricing/fin1-rate-config' },
          // Shops that pick their own commission belong to the fund side only.
          ...(isFundCompany ? [
            { key: 'fin1-commission-rates', icon: <BadgePercent size="1rem" />, label: t('nav.fin1CommissionRates'), path: '/admin/pricing/fin1-commission-rates' },
          ] : []),
        ] : []),
        { key: 'fin2-rates', icon: <TrendingUp size="1rem" />, label: t('nav.fin2Rates'), path: '/admin/pricing/fin2-rates' },
        { key: 'discount-policies', icon: <Percent size="1rem" />, label: t('nav.discountPolicies'), path: '/admin/pricing/discount-policies' },
        // Deal-partner terms belong to the fund side only. The owner named this
        // menu specifically: an operating company must not see it at all. The
        // settings call now refuses a non-fund company too, but that is the
        // second line, not the first.
        ...(isFundCompany ? [
          { key: 'deal-partner-rates', icon: <Handshake size="1rem" />, label: t('nav.dealPartnerRates'), path: '/admin/pricing/deal-partner-rates' },
        ] : []),
      ],
    },
    {
      key: 'company', icon: <Building2 size="1rem" />, label: t('nav.company'),
      path: ['COMPANY_ADMIN', 'HOLDING_ADMIN', 'SYSTEM_DEV'].includes(role) ? '/admin/company/branches' : '/admin/company/config',
      children: [
        { type: 'group', key: 'grp-org', label: t('nav.groupOrganization') },
        ...(['COMPANY_ADMIN', 'HOLDING_ADMIN', 'SYSTEM_DEV'].includes(role) ? [
          { key: 'branches', icon: <MapPin size="1rem" />, label: t('nav.branches'), path: '/admin/company/branches' },
        ] : []),
        { key: 'pin', icon: <KeyRound size="1rem" />, label: t('nav.branchPin'), path: '/admin/company/pin' },
        ...(['COMPANY_ADMIN', 'HOLDING_ADMIN', 'SYSTEM_DEV'].includes(role) ? [
          { key: 'lessors', icon: <Stamp size="1rem" />, label: t('nav.lessors'), path: '/admin/company/lessors' },
        ] : []),
        { key: 'signers', icon: <PenLine size="1rem" />, label: t('nav.branchSigners'), path: '/admin/company/signers' },
        // Partner reviewer pools (NOTICE 1208): manage = COMPANY_ADMIN/HOLDING_ADMIN;
        // COMPANY_ACCOUNTANT/COMPANY_CREDIT get the page read-only.
        ...(['COMPANY_ADMIN', 'HOLDING_ADMIN', 'SYSTEM_DEV', 'COMPANY_ACCOUNTANT', 'COMPANY_CREDIT'].includes(role) ? [
          { key: 'partner-reviewers', icon: <ShieldCheck size="1rem" />, label: t('nav.partnerReviewers'), path: '/admin/company/partner-reviewers' },
        ] : []),
        { type: 'group', key: 'grp-finance', label: t('nav.groupFinance') },
        { key: 'bank-accounts', icon: <Landmark size="1rem" />, label: t('nav.bankAccounts'), path: '/admin/company/bank-accounts' },
        // Bank SMS phones (UI_SUMMARY/154) — by permission, COMPANY_ADMIN today.
        ...(hasPermission('SMS.VIEW') || hasPermission('SMS.MANAGE') ? [
          { key: 'sms-relay', icon: <MessageSquareText size="1rem" />, label: t('nav.smsRelay'), path: '/admin/company/sms-relay' },
        ] : []),
        ...(['COMPANY_ADMIN', 'HOLDING_ADMIN', 'SYSTEM_DEV'].includes(role) ? [
          { key: 'finance-models', icon: <Wallet size="1rem" />, label: t('nav.financeModels'), path: '/admin/company/finance-models' },
        ] : []),
        { key: 'company-config', icon: <Building2 size="1rem" />, label: t('nav.companyConfig'), path: '/admin/company/config' },
        ...(['COMPANY_ADMIN', 'HOLDING_ADMIN', 'SYSTEM_DEV'].includes(role) ? [
          { key: 'owner-config', icon: <Boxes size="1rem" />, label: t('nav.ownerConfig'), path: '/admin/company/owner-config' },
          { key: 'repair-charge-owner', icon: <Wrench size="1rem" />, label: t('nav.repairChargeOwner'), path: '/admin/company/repair-charge-owner' },
        ] : []),
        { type: 'group', key: 'grp-policy', label: t('nav.groupPolicy') },
        { key: 'holidays', icon: <CalendarDays size="1rem" />, label: t('nav.holidays'), path: '/admin/company/holidays' },
        { key: 'blacklist', icon: <ShieldBan size="1rem" />, label: t('nav.blacklist'), path: '/admin/company/blacklist' },
        { key: 'icloud', icon: <Cloud size="1rem" />, label: t('nav.icloud'), path: '/admin/company/icloud' },
        // No role restriction: View OTP is open to branch staff too, and the
        // views return 0 rows to anyone out of scope.
        ...(mdmEnabled ? [
          { key: 'abm-otp', icon: <Smartphone size="1rem" />, label: t('nav.abmOtp'), path: '/admin/company/abm-otp' },
        ] : []),
        { type: 'group', key: 'grp-staff', label: t('nav.groupStaff') },
        { key: 'staff-commission', icon: <UserCheck size="1rem" />, label: t('nav.staffCommission'), path: '/admin/company/staff-commission' },
      ],
    },
    {
      key: 'users', icon: <Users size="1rem" />, label: t('nav.users'), path: '/admin/users',
      // Grants used to be a holding-admin job alone. Since mig 1305 a company
      // admin hands them out too, within their own company and only for the
      // permissions marked company-level — so they get the overview as well.
      children: ['COMPANY_ADMIN', 'HOLDING_ADMIN', 'SYSTEM_DEV'].includes(role) ? [
        { key: 'users-list', icon: <Users size="1rem" />, label: t('nav.users'), path: '/admin/users' },
        { key: 'permission-grants', icon: <KeySquare size="1rem" />, label: t('nav.permissionGrants'), path: '/admin/users/permission-grants' },
      ] : undefined,
    },
    {
      type: 'custom',
      key: 'notifications',
      render: ({ collapsed, isMobile: m }) => (
        <NotificationMenuItem collapsed={collapsed} isMobile={m} unreadCount={unreadNotifCount} />
      ),
    },
    ...(isLocalDev() ? [{
      key: 'dev', icon: <FlaskConical size="1rem" />, label: 'Dev',
      path: '/dev/signature',
      children: [
        { key: 'dev-energy-bar', icon: <Zap size="1rem" />, label: 'หลอดพลัง (อธิบาย)', path: '/dev/energy-bar' },
        { key: 'dev-signature', icon: <PenLine size="1rem" />, label: 'Signature Pad', path: '/dev/signature' },
        { key: 'dev-media', icon: <ImageIcon size="1rem" />, label: 'Media Viewer', path: '/dev/media' },
        { key: 'dev-tokens', icon: <KeyRound size="1rem" />, label: 'Token Debug', path: '/dev/tokens' },
      ],
    }] : []),
  ];

  // Deal-partner shops get the narrow shop menu set (NOTICE 1193) — the
  // whitelist lives in src/lib/shopMenu.ts, shared with the section layouts.
  const visibleItems = isDealPartner ? filterSideNavForShop(menuItems) : menuItems;

  const handleSelect = (_key: string, path?: string) => {
    // A shop stage reopens on the row that was open in it (no-op for any other path).
    const to = path ? stageDestination(path) : undefined;
    if (to) navGuard ? navGuard.guardedNavigate(to) : navigate(to);
  };

  const handleCloseMobile = () => {
    setMenuCollapsed(true);
  };

  return (
    <div className={clsx('h-dvh flex-shrink-0', menuCollapsed ? 'md:w-side-menu-min' : 'md:w-side-menu')}>
      <SideMenu
        isCollapsed={menuCollapsed}
        onToggleCollapse={(collapsed) => { setMenuCollapsed(collapsed); localStorage.setItem('sidebar-collapsed', String(collapsed)); }}
        linkFn={(to) => { const dest = stageDestination(to); return navGuard ? navGuard.guardedNavigate(dest) : navigate(dest); }}
        autoCloseMobileOnClick={false}
        mobileToggleRenderer={(handleToggle) => (
          <button
            className="hover:bg-surface-hover w-8 h-8 shrink-0 cursor-pointer rounded-lg transition-all flex justify-center items-center"
            aria-label="Expand menu"
            onClick={() => handleToggle()}
          >
            <ArrowRightFromLine size={18} />
          </button>
        )}
        titleRenderer={(collapsed, handleToggle, mobile) => {
          if (mobile !== isMobile) setTimeout(() => setIsMobile(mobile), 0);
          return (
            <div key="title" className="flex items-center pointer-events-auto w-side-menu p-2 transition-all" style={{ transform: collapsed && !mobile ? 'translateX(calc(-1 * var(--spacing-side-menu) + var(--spacing-side-menu-min)))' : 'translateX(0)' }}>
              <div className="flex items-center gap-2 flex-1 cursor-pointer pl-2"
                   style={{ opacity: collapsed ? 0 : 1, transition: 'opacity 0.3s ease' }}
                   onClick={() => handleToggle()}>
                <img src="/nnf-favicon.svg" alt="" className="w-6 h-6 rounded shrink-0" />
                <div className="flex flex-col min-w-0" style={{ transform: 'translateY(var(--text-shift-y, 0px))' }}>
                  <span className="font-semibold leading-tight">{t('nav.userArea')}</span>
                  <span className="text-[10px] text-subtler leading-none tabular-nums">{__BUILD_VERSION__}</span>
                </div>
              </div>
              <button
                className="hover:bg-surface w-8 h-8 shrink-0 cursor-pointer rounded-lg transition-all flex justify-center items-center"
                aria-label={collapsed ? "Expand menu" : "Collapse menu"}
                onClick={() => handleToggle()}
              >
                {collapsed ? <ArrowRightFromLine size={18} /> : <ArrowLeftFromLine size={18} />}
              </button>
            </div>
          );
        }}
        items={(
          <div className="flex flex-col w-full h-full min-h-0 pointer-events-auto">
            <div className="side-menu-content better-scroll">
              <SideMenuItems
                items={visibleItems}
                activePath={sideMenuActivePath(visibleItems, contractMenuActivePath(location.pathname, location.search))}
                collapsed={menuCollapsed}
                isMobile={isMobile}
                onSelect={handleSelect}
                onCloseMobile={handleCloseMobile}
                disableFlyoutOnActive={isLg}
              />
            </div>
            <div className="border-t border-line pointer-events-auto">
              <UserMenu collapsed={menuCollapsed} />
            </div>
          </div>
        )}
      />
    </div>
  );
};
