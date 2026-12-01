import { useMemo, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Badge } from 'tsp-form';
import {
  CalendarCheck, Scale, Receipt, ShieldAlert, Banknote, FileSpreadsheet,
  ClipboardList, Coins, ArrowUpRight, TrendingUp, ListChecks, Package, Wallet,
  ShoppingBag, PieChart, Trophy, Store, Wrench, PackagePlus, Boxes,
  Medal, CalendarRange,
} from 'lucide-react';
import { useNavGuard } from '../../contexts/NavGuardContext';
import { useAuth } from '../../contexts/AuthContext';
import { useNavCounts } from '../../hooks/useNavCounts';
import { filterSubNavForShop } from '../../lib/shopMenu';
import { useCanSeeCollectionDaily } from '../../hooks/useCanSeeCollectionDaily';

type NavItem =
  | { type: 'link'; path: string; labelKey: string; icon: typeof CalendarCheck; badge?: number }
  | { type: 'group'; labelKey: string };

export function AccountingLayout({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const navGuard = useNavGuard();
  const { user, isDealPartner } = useAuth();
  const canSeeAudit = ['COMPANY_ADMIN', 'HOLDING_ADMIN', 'SYSTEM_DEV'].includes(user?.role_code ?? '');
  // ETL daily reports — REPORT.DAILY.READ audience: BM + company office roles
  // (admin / accountant / inventory) + holding + sysdev.
  const canSeeReports = [
    'BRANCH_MANAGER', 'COMPANY_ADMIN', 'COMPANY_ACCOUNTANT', 'COMPANY_INVENTORY',
    'HOLDING_ADMIN', 'SYSTEM_DEV',
  ].includes(user?.role_code ?? '');
  // Financier form filling is a branch/company chore — hide from holding-scope
  // users (HOLDING_ADMIN / HOLDING_VIEWER), who never fill a branch's form.
  const canSeeFinancier = [
    'BRANCH_MANAGER', 'BRANCH_COLLECTOR', 'COMPANY_ADMIN', 'COMPANY_ACCOUNTANT',
    'COMPANY_INVENTORY', 'SYSTEM_DEV',
  ].includes(user?.role_code ?? '');
  const { unclosedCount } = useNavCounts();
  // บัญชี → เก็บค่างวด(รายวัน) — its own audience (work order 1857 §2).
  const canSeeCollectionDaily = useCanSeeCollectionDaily();

  const allItems: NavItem[] = useMemo(() => [
    { type: 'group', labelKey: 'nav.groupDaily' },
    { type: 'link', path: '/admin/accounting/bills', labelKey: 'nav.bills', icon: Receipt },
    { type: 'link', path: '/admin/accounting/payment-list', labelKey: 'nav.paymentList', icon: ArrowUpRight },
    { type: 'group', labelKey: 'nav.groupCheckItems' },
    { type: 'link', path: '/admin/accounting/payments', labelKey: 'nav.payments', icon: Banknote },
    { type: 'link', path: '/admin/accounting/installment-check', labelKey: 'nav.installmentCheck', icon: ListChecks },
    { type: 'group', labelKey: 'nav.groupRemitDayClose' },
    { type: 'link', path: '/admin/accounting/reconcile-item', labelKey: 'nav.reconcileByItem', icon: ClipboardList },
    { type: 'link', path: '/admin/accounting/reconcile-channel', labelKey: 'nav.reconcileByChannel', icon: Coins },
    { type: 'link', path: '/admin/accounting/day-close', labelKey: 'nav.dayClose', icon: CalendarCheck, badge: unclosedCount },
    { type: 'group', labelKey: 'nav.groupReports' },
    { type: 'link', path: '/admin/accounting/balance', labelKey: 'nav.branchBalance', icon: Scale },
    ...(canSeeCollectionDaily ? [
      { type: 'link' as const, path: '/admin/accounting/collection-daily', labelKey: 'nav.collectionDaily', icon: CalendarRange },
    ] : []),
    ...(canSeeReports ? [
      { type: 'link' as const, path: '/admin/accounting/contracts-opened', labelKey: 'nav.contractsOpened', icon: TrendingUp },
      { type: 'link' as const, path: '/admin/accounting/opened-by-model', labelKey: 'nav.openedByModel', icon: Package },
      { type: 'link' as const, path: '/admin/accounting/retail-sales', labelKey: 'nav.retailSales', icon: ShoppingBag },
      { type: 'link' as const, path: '/admin/accounting/retail-sales-by-type', labelKey: 'nav.retailSalesByType', icon: PieChart },
      { type: 'link' as const, path: '/admin/accounting/service-fee', labelKey: 'nav.serviceFee', icon: Wrench },
      { type: 'link' as const, path: '/admin/accounting/service-fee-by-type', labelKey: 'nav.serviceFeeByType', icon: PieChart },
      { type: 'link' as const, path: '/admin/accounting/lot-intake', labelKey: 'nav.lotIntake', icon: PackagePlus },
      { type: 'link' as const, path: '/admin/accounting/lot-intake-by-model', labelKey: 'nav.lotIntakeByModel', icon: Boxes },
      { type: 'link' as const, path: '/admin/accounting/collection-monthly', labelKey: 'nav.collectionMonthly', icon: Wallet },
      { type: 'link' as const, path: '/admin/accounting/branch-ranking', labelKey: 'nav.branchRanking', icon: Medal },
      { type: 'link' as const, path: '/admin/accounting/reports', labelKey: 'nav.dailyReports', icon: FileSpreadsheet },
    ] : []),
    // Open to every role — a branch caller sees their own row + real rank.
    { type: 'link', path: '/admin/accounting/commission-sales', labelKey: 'nav.commissionSales', icon: Trophy },
    { type: 'link', path: '/admin/accounting/commission-branch', labelKey: 'nav.commissionBranch', icon: Store },
    ...(canSeeFinancier ? [
      { type: 'link' as const, path: '/admin/accounting/financier-form', labelKey: 'nav.financierForm', icon: ClipboardList },
    ] : []),
    ...(canSeeAudit ? [
      { type: 'group' as const, labelKey: 'nav.groupAudit' },
      { type: 'link' as const, path: '/admin/accounting/audit-flags', labelKey: 'nav.auditFlags', icon: ShieldAlert },
    ] : []),
  ], [canSeeAudit, canSeeReports, canSeeFinancier, canSeeCollectionDaily, unclosedCount]);

  // Deal-partner shops: bills only — no day close, remit, or holding reports
  // (dual-nav rule — mirrors AppSideNav, where this fan-out collapses to บิล).
  const navItems = isDealPartner ? filterSubNavForShop(allItems) : allItems;

  return (
    <div className="flex h-dvh overflow-hidden">
      <nav className="hidden lg:flex flex-col gap-0.5 shrink-0 w-48 border-r border-line p-2 pt-7.5 h-full min-h-0 overflow-y-auto better-scroll">
        {navItems.map((item, i) => {
          if (item.type === 'group') {
            return (
              <span key={item.labelKey} className={`subnav-group-label ${i > 0 ? 'mt-3 mb-1' : 'mb-1'}`}>
                {t(item.labelKey)}
              </span>
            );
          }
          const { path, labelKey, icon: Icon, badge } = item;
          // Exact match, or a real sub-path (path + '/…') — NOT a bare prefix,
          // else '/retail-sales' would also light up on '/retail-sales-by-type'.
          const isActive = pathname === path || pathname.startsWith(`${path}/`);
          const badgeLabel = badge && badge > 0 ? (badge > 99 ? '99+' : String(badge)) : null;
          return (
            <a
              key={path}
              href={path}
              onClick={(e) => {
                e.preventDefault();
                if (!isActive) navGuard?.guardedNavigate(path);
              }}
              className={`flex items-center gap-2 px-2 py-2 rounded-md text-sm transition-colors ${
                isActive
                  ? 'bg-item-active-bg text-item-active-fg font-medium'
                  : 'text-item-fg hover:bg-item-hover-bg hover:text-item-hover-fg'
              }`}
            >
              <Icon size={15} />
              <span className="flex-1">{t(labelKey)}</span>
              {badgeLabel && <Badge color="warning" size="xs">{badgeLabel}</Badge>}
            </a>
          );
        })}
      </nav>
      <div className="flex-1 min-w-0 min-h-0 overflow-y-auto better-scroll">
        {children}
      </div>
    </div>
  );
}
