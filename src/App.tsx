import { Route, Routes, Navigate, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Eye } from 'lucide-react';
import { AppSideNav } from './AppSideNav';
import { useAuth } from './contexts/AuthContext';
import type { ReactNode } from 'react';
import { lazy, Suspense, useEffect } from 'react';
import { wsClient } from './lib/api/ws';
import { setupStaffPush } from './lib/api/push';
import { useChatRealtimeSnackbars } from './hooks/useChatRealtimeSnackbars';
import { LoginPage } from './pages/LoginPage';
import { LoginPageLegacy } from './pages/LoginPageLegacy';
import { HomePage } from './pages/HomePage';
import { DashboardPage } from './pages/DashboardPage';
import { PartnerDashboardPage } from './pages/PartnerDashboardPage';
import { SimulationPage } from './pages/simulation/SimulationPage';
import { FundDayBalancePage } from './pages/fund-day-balance/FundDayBalancePage';
import { UserPage } from './pages/UserPage';
import { HoldingSelectModal } from './components/HoldingSelectModal';
import { ChatDockProvider } from './contexts/ChatDockContext';
import { ChatDock } from './components/ChatDock';
import { ApprovalNotices } from './components/ApprovalNotices';
import { CallProvider } from './voice-call/CallProvider';
import { CallIncoming, CallStrip } from './voice-call/CallOverlay';
import { CALL_SETTINGS_PATH, CALL_TEAM_PATH } from './voice-call/voiceCall';
import { MY_REMINDERS_PATH } from './pages/staff-reminder/staffReminderApi';
import { UsersPage } from './pages/UsersPage';
import { PermissionGrantsPage } from './pages/users/PermissionGrantsPage';
import { UsersLayout } from './pages/users/UsersLayout';
import { BrandsPage } from './pages/products/BrandsPage';
import { FamiliesPage } from './pages/products/FamiliesPage';
import { AttributesPage } from './pages/products/AttributesPage';
import { ModelsPage } from './pages/products/ModelsPage';
import { ProductsLayout } from './pages/products/ProductsLayout';
import { CallCenterPage } from './pages/call-center/CallCenterPage';
import { PricingLayout } from './pages/pricing/PricingLayout';
import { PricebookPage } from './pages/pricing/PricebookPage';
import { Fin2RatesPage } from './pages/pricing/Fin2RatesPage';
import { DiscountPoliciesPage } from './pages/pricing/DiscountPoliciesPage';
import { DealPartnerRatesPage } from './pages/pricing/DealPartnerRatesPage';
import { Fin1RateConfigPage } from './pages/pricing/Fin1RateConfigPage';
import { Fin1CommissionRatePage } from './pages/pricing/Fin1CommissionRatePage';
import { InventoryLayout } from './pages/inventory/InventoryLayout';
import { StockDashboardPage } from './pages/inventory/StockDashboardPage';
import { BranchStockPage } from './pages/inventory/BranchStockPage';
import { InternalUseStockPage } from './pages/inventory/InternalUseStockPage';
import { ReceivingPage } from './pages/inventory/ReceivingPage';
import { LotsPage } from './pages/inventory/LotsPage';
import { AssetsPage } from './pages/inventory/AssetsPage';
import { AssetSalesPage } from './pages/inventory/AssetSalesPage';
import { PurchaseOrdersPage } from './pages/inventory/PurchaseOrdersPage';
import { TransfersPage } from './pages/inventory/TransfersPage';
import { RepairsPage } from './pages/inventory/RepairsPage';
import { BuybackPage } from './pages/inventory/BuybackPage';
import { BuybackWizardPage } from './pages/inventory/BuybackWizardPage';
import { BarcodesPage } from './pages/inventory/BarcodesPage';
import { PriceCheckLayout, PriceCheckIndexRedirect } from './pages/price-check/PriceCheckLayout';
import { PriceCheckPage } from './pages/price-check/PriceCheckPage';
import { Fin1CalculatorPage } from './pages/price-check/Fin1CalculatorPage';
import { FinanceRatesPage } from './pages/price-check/FinanceRatesPage';
import { Fin1PriceTablePage } from './pages/price-check/Fin1PriceTablePage';
import { DunningTargetsPage } from './pages/legal/DunningTargetsPage';
import { StaffCommissionPage } from './pages/commission/StaffCommissionPage';
import { ApprovalsPage } from './pages/approvals/ApprovalsPage';
import { PartnerCaseQueuePage } from './pages/partner-cases/PartnerCaseQueuePage';
import { FundBillsPage } from './pages/fund-bills/FundBillsPage';
import { FundBillBuildPage } from './pages/fund-bills/FundBillBuildPage';
import { DealPartnerLayout } from './pages/fund-bills/DealPartnerLayout';
import { PartnerSettlementQueuePage } from './pages/partner-settlements/PartnerSettlementQueuePage';
import { PartnerBalancePage } from './pages/partner-settlements/PartnerBalancePage';
import { FundDayMoneyPage } from './pages/fund-day/FundDayMoneyPage';
import { FundDayReconPage } from './pages/fund-day/FundDayReconPage';
import { FundBookPage } from './pages/fund-book/FundBookPage';
import { FundBalanceSheetPage } from './pages/fund-fees/FundBalanceSheetPage';
import { FundFeesPage } from './pages/fund-fees/FundFeesPage';
import { FundFeeSettingsPage } from './pages/fund-fees/FundFeeSettingsPage';
import { FundMoneyLayout } from './pages/fund-cash/FundMoneyLayout';
import { FundCashPositionPage } from './pages/fund-cash/FundCashPositionPage';
import { FundPassbookPage } from './pages/fund-cash/FundPassbookPage';
import { FundClawbackPage } from './pages/fund-clawback/FundClawbackPage';
import { PartnerReturnsPage } from './pages/partner-returns/PartnerReturnsPage';
import { PartnerReturnsSectionLayout } from './pages/partner-returns/PartnerReturnsSectionLayout';
import { PartnerReturnWarehousePage } from './pages/partner-returns/PartnerReturnWarehousePage';
import { ChatPage } from './pages/chat/ChatPage';
import { NnfAppPage } from './pages/nnf-app/NnfAppPage';
import { NnfMdmPage } from './pages/nnf-mdm/NnfMdmPage';
import { MdmDevicesPage } from './pages/nnf-extra/MdmDevicesPage';
import { NnfExtraLayout } from './pages/nnf-extra/NnfExtraLayout';
import { LocationAccessPage } from './pages/nnf-extra/LocationAccessPage';
import { CustomerMapPage } from './pages/nnf-extra/CustomerMapPage';
import { SilentWatchPage } from './pages/nnf-extra/silentWatch/SilentWatchPage';
import { PartsTaskPage } from './pages/nnf-extra/partsTask/PartsTaskPage';
import { LostModeStuckPage } from './pages/nnf-extra/LostModeStuckPage';
import { FieldFindListPage } from './pages/nnf-extra/FieldFindListPage';
import { DeviceWatchPage } from './pages/nnf-extra/deviceWatch/DeviceWatchPage';
import { OverdueCallPage } from './pages/nnf-extra/overdueCall/OverdueCallPage';
import { SlipAssistPage } from './pages/nnf-extra/slipAssist/SlipAssistPage';
import { PaymentSubmissionsPage } from './pages/PaymentSubmissionsPage';
import { SlipReconcilePage } from './pages/SlipReconcilePage';
import { ContractsLayout } from './pages/contracts/ContractsLayout';
import { ContractSearchPage } from './pages/contracts/ContractSearchPage';
import { SavingContractsPage } from './pages/contracts/SavingContractsPage';
import { DraftContractsPage } from './pages/contracts/DraftContractsPage';
import { PendingApprovalPage } from './pages/contracts/PendingApprovalPage';
import { SettlementMenuPage } from './pages/partner-settlement/SettlementMenuPage';
import { ShopPayoutsPage } from './pages/partner-settlement/ShopPayoutsPage';
import { PartnerCommissionPage } from './pages/partner-settlement/PartnerCommissionPage';
import { FinanceShopCommissionPage, MyShopCommissionPage } from './pages/shop-commission/ShopCommissionPage';
import { ShopReturnsPage } from './pages/partner-return/ShopReturnsPage';
import { ShopBuybacksPage } from './pages/partner-return/ShopBuybacksPage';
import { PendingPairingPage } from './pages/contracts/PendingPairingPage';
import { ShopTodoPage } from './pages/contracts/ShopTodoPage';
import { DepositedDevicesPage } from './pages/contracts/DepositedDevicesPage';
import { LoanersOutPage } from './pages/contracts/LoanersOutPage';
import { PausedContractsPage } from './pages/contracts/PausedContractsPage';
import { ReadyToClosePage } from './pages/contracts/ReadyToClosePage';
import { DeviceUnboundPage } from './pages/contracts/DeviceUnboundPage';
import { PendingPaymentPage } from './pages/contracts/PendingPaymentPage';
import { ContractWizardPage } from './pages/contracts/ContractWizardPage';
import { CompanyLayout } from './pages/company/CompanyLayout';
import { CompanyConfigPage } from './pages/company/CompanyConfigPage';
import { BankAccountsPage } from './pages/company/BankAccountsPage';
import { HolidaysPage } from './pages/company/HolidaysPage';
import { DunningSystemPage } from './pages/dunning/DunningSystemPage';
import { CollectionsLayout } from './pages/collections/CollectionsLayout';
import { BranchOverviewPage } from './pages/collections/BranchOverviewPage';
import { TeamLoadPage } from './pages/collections/TeamLoadPage';
import { UnassignedContractsPage } from './pages/collections/UnassignedContractsPage';
import { UnassignableContractsPage } from './pages/collections/UnassignableContractsPage';
import { CollectionPoolsPage } from './pages/collections/CollectionPoolsPage';
import { RepoLayout } from './pages/repo/RepoLayout';
import { RepoPoolPage } from './pages/repo/RepoPoolPage';
import { RepoRecoveredPage } from './pages/repo/RepoRecoveredPage';
import { RepoRecoveredReportPage } from './pages/repo/RepoRecoveredReportPage';
import { RepoYardPage } from './pages/repo/yard/RepoYardPage';
import { RepoGrantsPage } from './pages/repo/RepoGrantsPage';
import { RepoAuthorityPage } from './pages/repo/RepoAuthorityPage';
import { TimelineOverviewPage } from './pages/collections/TimelineOverviewPage';
import { OverdueAgingReportPage } from './pages/collections/OverdueAgingReportPage';
import { BlacklistPage } from './pages/company/BlacklistPage';
import { ICloudPoolPage } from './pages/company/ICloudPoolPage';
import { AbmOtpPage } from './pages/company/AbmOtpPage';
import { SmsRelayPage } from './pages/company/SmsRelayPage';
import { PartnerReviewPoolsPage } from './pages/company/PartnerReviewPoolsPage';
import { BranchPinPage } from './pages/company/BranchPinPage';
import { BranchFinanceModelsPage } from './pages/company/BranchFinanceModelsPage';
import { OwnerConfigPage } from './pages/company/OwnerConfigPage';
import { RepairChargeOwnerPage } from './pages/company/RepairChargeOwnerPage';
import { LessorsPage } from './pages/company/LessorsPage';
import { BranchSignersPage } from './pages/company/BranchSignersPage';
import { BranchesPage } from './pages/BranchesPage';
import { SettingsLayout } from './pages/settings/SettingsLayout';
import { UserSwitchBanner } from './components/userLinks/UserSwitchBanner';
import { PushForOtherAccount } from './components/userLinks/PushForOtherAccount';
import { AccountChangedModal } from './components/userLinks/AccountChangedModal';
import { LinkedAccountsPage } from './pages/settings/LinkedAccountsPage';
import { MySignaturePage } from './pages/settings/MySignaturePage';
import { HoldingsPage } from './pages/settings/HoldingsPage';
import { CompaniesPage } from './pages/settings/CompaniesPage';
import { PrinterSetupPage } from './pages/help/PrinterSetupPage';
import { NotificationPrefsPage } from './pages/settings/NotificationPrefsPage';
import { AppearancePage } from './pages/settings/AppearancePage';
import { SlipAutoReplyPage } from './pages/settings/SlipAutoReplyPage';
import { MyAssetsPage } from './pages/settings/MyAssetsPage';
import { BranchWallpaperPage } from './pages/settings/BranchWallpaperPage';
import { HelpLayout } from './pages/help/HelpLayout';
import { UserGuidePage } from './pages/help/UserGuidePage';
import { CustomersPage } from './pages/customers/CustomersPage';
import { AccountingLayout } from './pages/accounting/AccountingLayout';
import { DayClosePage } from './pages/accounting/DayClosePage';
import { BranchBalancePage } from './pages/accounting/BranchBalancePage';
import { BillsPage } from './pages/accounting/BillsPage';
import { PaymentsPage } from './pages/accounting/PaymentsPage';
import { PaymentListPage } from './pages/accounting/PaymentListPage';
import { ReconcileItemPage } from './pages/accounting/ReconcileItemPage';
import { ReconcileChannelPage } from './pages/accounting/ReconcileChannelPage';
import { InstallmentCheckPage } from './pages/accounting/InstallmentCheckPage';
import { AuditFlagsPage } from './pages/accounting/AuditFlagsPage';
import { ReportsPage } from './pages/accounting/ReportsPage';
import { ContractsOpenedReportPage } from './pages/accounting/ContractsOpenedReportPage';
import { BranchRankingReportPage } from './pages/accounting/BranchRankingReportPage';
import { OpenedByModelReportPage } from './pages/accounting/OpenedByModelReportPage';
import { RetailSalesMonthlyReportPage } from './pages/accounting/RetailSalesMonthlyReportPage';
import { RetailSalesByTypeReportPage } from './pages/accounting/RetailSalesByTypeReportPage';
import { ServiceFeeMonthlyReportPage } from './pages/accounting/ServiceFeeMonthlyReportPage';
import { ServiceFeeByTypeReportPage } from './pages/accounting/ServiceFeeByTypeReportPage';
import { LotIntakeMonthlyReportPage } from './pages/accounting/LotIntakeMonthlyReportPage';
import { LotIntakeByModelReportPage } from './pages/accounting/LotIntakeByModelReportPage';
import { CollectionMonthlyReportPage } from './pages/accounting/CollectionMonthlyReportPage';
import { CollectionDailyPage } from './pages/accounting/CollectionDailyPage';
import { CommissionMonthlyReportPage } from './pages/accounting/CommissionMonthlyReportPage';
import { FinancierFormFeedPage } from './pages/accounting/FinancierFormFeedPage';
import { BranchExpenseLayout } from './pages/branch-expense/BranchExpenseLayout';
import { ExpenseEntriesPage } from './pages/branch-expense/ExpenseEntriesPage';
import { CategoriesPage as BranchExpenseCategoriesPage } from './pages/branch-expense/CategoriesPage';
import { ExpenseSummaryPage } from './pages/branch-expense/ExpenseSummaryPage';
import { ExpenseByCategoryPage } from './pages/branch-expense/ExpenseByCategoryPage';
import { RetailBillsPage } from './pages/retail/RetailBillsPage';
import { DevLayout } from './pages/dev/DevLayout';
import { DevSignaturePage } from './pages/dev/DevSignaturePage';
import { DevMediaPage } from './pages/dev/DevMediaPage';
import { DevCropPage } from './pages/dev/DevCropPage';
import { DevWatermarkPage } from './pages/dev/DevWatermarkPage';
import { DevBillPrintPage } from './pages/dev/DevBillPrintPage';
import { DevTokensPage } from './pages/dev/DevTokensPage';
import { DevEnergyBarPage } from './pages/dev/DevEnergyBarPage';
import { DevRemoveButtonsPage } from './pages/dev/DevRemoveButtonsPage';
import { DevModalBackdropPage } from './pages/dev/DevModalBackdropPage';
import { DevLoginPage } from './pages/dev/DevLoginPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { isLocalDev } from './lib/devEnv';
import { useMdmEnabled } from './hooks/useMdmEnabled';

const CallSettingsPage = lazy(() => import('./voice-call/CallSettingsPage'));
const CallTeamPage = lazy(() => import('./voice-call/CallTeamPage'));
const MyRemindersPage = lazy(() => import('./pages/staff-reminder/MyRemindersPage'));

function ProtectedRoute({ children }: { children: ReactNode }) {
  const { isAuthenticated } = useAuth();
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

/** A page that is only about MDM. Its menu entry is already gone for a company without
 *  MDM; this catches the address itself (a bookmark, an old notification). */
function MdmRoute({ children }: { children: ReactNode }) {
  if (!useMdmEnabled()) return <Navigate to="/admin" replace />;
  return <ProtectedRoute>{children}</ProtectedRoute>;
}

/** The strips above an admin page take room from it: pages are one screen tall
 *  (`h-dvh`), so their height is told to app.css, which takes it off them. */
function measureAdminStrips(el: HTMLDivElement | null) {
  if (!el) return;
  const tell = () => el.parentElement?.style.setProperty('--admin-strips-h', `${el.getBoundingClientRect().height}px`);
  tell();
  const ro = new ResizeObserver(tell);
  ro.observe(el);
  return () => ro.disconnect();
}

function AdminLayout({ children }: { children: ReactNode }) {
  const { needsHoldingSelect, isReadOnlyViewer } = useAuth();
  const { t } = useTranslation();
  if (needsHoldingSelect) return null;
  return (
    <div className="flex h-dvh">
      <AppSideNav />
      <div className="admin-pane flex-grow w-full min-w-0 flex flex-col">
        <div ref={measureAdminStrips} className="shrink-0">
          {/* A read-only viewer (COMPANY_VIEWER / HOLDING_VIEWER) sees the
              admin's screens; this strip is what tells them nothing will save. */}
          {isReadOnlyViewer && (
            <div className="flex items-center gap-2 px-4 py-1.5 text-xs bg-info-soft border-b border-info-border text-info-fg">
              <Eye size={14} className="shrink-0" />
              <span>{t('auth.readOnlyBanner')}</span>
            </div>
          )}
          {/* After a user-account switch: who this is now, and the way back. */}
          <UserSwitchBanner />
          {/* The call being made or talked in: stays while pages change under it. */}
          <CallStrip />
        </div>
        <div className="flex-1 min-h-0 better-scroll">{children}</div>
      </div>
      {/* Floating chat — fixed-position, so it sits outside the scroll pane and
          renders on every admin route without affecting page layout. */}
      <ChatDock />
      {/* Approval notices stay on screen until opened or closed — same
          fixed-position, every-admin-route reasoning as the dock. */}
      <ApprovalNotices />
      {/* Another tab changed this browser's user account (other_tabs work order). */}
      <AccountChangedModal />
      {/* A chat notification meant for another account was clicked here (mig 1921). */}
      <PushForOtherAccount />
    </div>
  );
}

function RealtimeBridge() {
  const { isAuthenticated } = useAuth();
  const navigate = useNavigate();

  // WebSocket: connect on auth, disconnect on logout.
  useEffect(() => {
    if (isAuthenticated) wsClient.connect();
    else wsClient.disconnect();
  }, [isAuthenticated]);

  // Web Push: defer 1.5s after auth so the permission prompt does not race
  // with login UX. Re-running is safe (backend upserts; permission API short-
  // circuits once granted).
  useEffect(() => {
    if (!isAuthenticated) return;
    const t = setTimeout(() => {
      setupStaffPush({ onNavigate: (path) => navigate(path) }).catch(() => {});
    }, 1500);
    return () => clearTimeout(t);
  }, [isAuthenticated, navigate]);

  // In-app chat notifier. Fires snackbar anywhere except inside the open
  // thread.
  useChatRealtimeSnackbars();

  return null;
}

// /admin lands on the dashboard — the branch one, or the deal-partner shop's
// own (mig 1539: shop endpoints only; the branch dashboard's views are 403 for
// a shop).
function DashboardOrShopHome() {
  const { isDealPartner } = useAuth();
  if (isDealPartner) return <PartnerDashboardPage />;
  return <DashboardPage />;
}

/** After a user-account switch, index.html shows the boot splash through the
 *  reload; it fades once the new account has loaded (min 400 ms on screen, so it
 *  does not blink). */
function useDismissSwitchSplash(ready: boolean) {
  useEffect(() => {
    if (!ready) return;
    const root = document.documentElement;
    const boot = document.getElementById('enroll-boot');
    if (!root.classList.contains('switch-booting') || !boot) return;
    const started = (window as unknown as { __enrollBootAt?: number }).__enrollBootAt ?? Date.now();
    const id = setTimeout(() => {
      boot.classList.add('is-done');
      const done = () => { boot.remove(); root.classList.remove('enroll-booting', 'switch-booting'); };
      boot.addEventListener('transitionend', done, { once: true });
      setTimeout(done, 500); // reduced motion / background tab
    }, Math.max(0, 400 - (Date.now() - started)));
    return () => clearTimeout(id);
  }, [ready]);
}

function App() {
  const { t } = useTranslation();
  const { isLoading, needsHoldingSelect, isAuthenticated } = useAuth();
  useDismissSwitchSplash(!isLoading);
  // index.html painted the theme background on <html> before the stylesheet
  // existed; from here the theme's own CSS owns it (a later theme change must win).
  useEffect(() => { document.documentElement.style.backgroundColor = ''; }, []);

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-screen bg-bg">
        <div className="text-fg opacity-50">{t('common.loading')}</div>
      </div>
    );
  }

  return (
    <ChatDockProvider>
    <CallProvider>
    <RealtimeBridge />
    <HoldingSelectModal open={isAuthenticated && needsHoldingSelect} />
    <CallIncoming />
    <Routes>
      {/* Public routes */}
      <Route path="/" element={<HomePage />} />
      <Route path="/login" element={<LoginPage />} />
      {/* One-URL login for automation — localhost only, unauthenticated by design */}
      {isLocalDev() && <Route path="/dev-login" element={<DevLoginPage />} />}
      {isLocalDev() && <Route path="/login-legacy" element={<LoginPageLegacy />} />}
      {/* /mdm-enroll is deliberately NOT a route here. Delegated enrollment is
          its own Vite entry (enroll.html → src/enroll/), because it is opened
          cold by someone outside the company on a phone, and this bundle is
          ~1.3MB gzipped. Dev serves it via the rewrite in vite.config.ts;
          production needs the matching nginx rule. */}

      {/* Dashboard */}
      <Route
        path="/admin"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <DashboardOrShopHome />
            </AdminLayout>
          </ProtectedRoute>
        }
      />

      {/* Simulation / ภาพจำลอง — opened from the dashboard button; the page guards its own permission */}
      <Route
        path="/admin/simulation"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <SimulationPage />
            </AdminLayout>
          </ProtectedRoute>
        }
      />

      {/* งบรายวัน / Daily Balance (UI_SUMMARY/174) — opened from the dashboard button; the page guards its own permission */}
      <Route
        path="/admin/fund-day-balance"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <FundDayBalancePage />
            </AdminLayout>
          </ProtectedRoute>
        }
      />

      {/* My own reminders on contracts (WO 2026-12-13 staff_personal_reminder_1992), from the account menu. */}
      <Route
        path={MY_REMINDERS_PATH}
        element={
          <ProtectedRoute>
            <AdminLayout><Suspense fallback={null}><MyRemindersPage /></Suspense></AdminLayout>
          </ProtectedRoute>
        }
      />

      {/* Settings — profile, holdings, companies */}
      <Route
        path="/admin/settings/profile"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <SettingsLayout><UserPage /></SettingsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/settings/signature"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <SettingsLayout><MySignaturePage /></SettingsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/settings/linked-accounts"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <SettingsLayout><LinkedAccountsPage /></SettingsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/settings/holdings"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <SettingsLayout><HoldingsPage /></SettingsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/settings/companies"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <SettingsLayout><CompaniesPage /></SettingsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route path="/admin/settings/printer" element={<Navigate to="/admin/help/printer" replace />} />
      <Route
        path="/admin/settings/notifications"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <SettingsLayout><NotificationPrefsPage /></SettingsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/settings/appearance"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <SettingsLayout><AppearancePage /></SettingsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path={CALL_SETTINGS_PATH}
        element={
          <ProtectedRoute>
            <AdminLayout>
              <SettingsLayout><Suspense fallback={null}><CallSettingsPage /></Suspense></SettingsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path={CALL_TEAM_PATH}
        element={
          <ProtectedRoute>
            <AdminLayout><Suspense fallback={null}><CallTeamPage /></Suspense></AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/settings/slip-autoreply"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <SettingsLayout><SlipAutoReplyPage /></SettingsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/settings/my-assets"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <SettingsLayout><MyAssetsPage /></SettingsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/settings/branch-wallpaper"
        element={
          <MdmRoute>
            <AdminLayout>
              <SettingsLayout><BranchWallpaperPage /></SettingsLayout>
            </AdminLayout>
          </MdmRoute>
        }
      />

      {/* Help */}
      <Route path="/admin/help" element={<Navigate to="/admin/help/user-guide" replace />} />
      <Route
        path="/admin/help/user-guide"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <HelpLayout><UserGuidePage /></HelpLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/help/printer"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <HelpLayout><PrinterSetupPage /></HelpLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      {/* Redirect old profile path */}
      <Route path="/admin/profile" element={<Navigate to="/admin/settings/profile" replace />} />

      {/* Users */}
      <Route
        path="/admin/users"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <UsersLayout><UsersPage /></UsersLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/users/permission-grants"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <UsersLayout><PermissionGrantsPage /></UsersLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />

      {/* Products */}
      <Route
        path="/admin/products/brands"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <ProductsLayout><BrandsPage /></ProductsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/products/families"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <ProductsLayout><FamiliesPage /></ProductsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/products/attributes"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <ProductsLayout><AttributesPage /></ProductsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/products/models"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <ProductsLayout><ModelsPage /></ProductsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/products/models/:modelId"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <ProductsLayout><ModelsPage /></ProductsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />

      {/* Call Center (legacy path — redirect to Collections section) */}
      <Route path="/admin/call-center" element={<Navigate to="/admin/collections/calls" replace />} />

      {/* Pricing */}
      <Route
        path="/admin/pricing/pricebook"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <PricingLayout><PricebookPage /></PricingLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      {/* Legacy FIN1 rate cards retired (mig 1172) — เรทผ่อน FIN1 is the FIN1 config now */}
      <Route path="/admin/pricing/fin1-rates" element={<Navigate to="/admin/pricing/fin1-rate-config" replace />} />
      <Route
        path="/admin/pricing/fin1-rate-config"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <PricingLayout><Fin1RateConfigPage /></PricingLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/pricing/fin1-commission-rates"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <PricingLayout><Fin1CommissionRatePage /></PricingLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      {/* Merged into price-check (one เช็คราคา page for everyone) — keep old links working */}
      <Route path="/admin/installment-calculator" element={<Navigate to="/admin/price-check" replace />} />
      <Route
        path="/admin/pricing/fin2-rates"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <PricingLayout><Fin2RatesPage /></PricingLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/pricing/discount-policies"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <PricingLayout><DiscountPoliciesPage /></PricingLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/pricing/discount-approvals"
        element={<Navigate to="/admin/approvals" replace />}
      />
      <Route
        path="/admin/commission/approvals"
        element={<Navigate to="/admin/approvals" replace />}
      />
      <Route
        path="/admin/pricing/deal-partner-rates"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <PricingLayout><DealPartnerRatesPage /></PricingLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />

      {/* Inventory */}
      <Route
        path="/admin/inventory/stock/:selection?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <InventoryLayout><StockDashboardPage /></InventoryLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/inventory/branch-stock"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <InventoryLayout><BranchStockPage /></InventoryLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/inventory/internal-use"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <InventoryLayout><InternalUseStockPage /></InventoryLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/inventory/assets/:assetId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <InventoryLayout><AssetsPage /></InventoryLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/inventory/po/:poId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <InventoryLayout><PurchaseOrdersPage /></InventoryLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/inventory/receiving/:receiptId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <InventoryLayout><ReceivingPage /></InventoryLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/inventory/lots/:lotId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <InventoryLayout><LotsPage /></InventoryLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/inventory/transfers/:transferId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <InventoryLayout><TransfersPage /></InventoryLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/inventory/repairs/:repairId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <InventoryLayout><RepairsPage /></InventoryLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/inventory/buyback/new/:poId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <InventoryLayout><BuybackWizardPage /></InventoryLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/inventory/buyback/:poId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <InventoryLayout><BuybackPage /></InventoryLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/inventory/barcodes"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <InventoryLayout><BarcodesPage /></InventoryLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/inventory/asset-sales/:saleId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <InventoryLayout><AssetSalesPage /></InventoryLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route path="/admin/inventory/ready-to-sell" element={<Navigate to="/admin/inventory/assets?bucket=ON_HAND_AVAILABLE" replace />} />
      <Route path="/admin/inventory/ready-to-sell/:assetId" element={<Navigate to="/admin/inventory/assets" replace />} />
      <Route path="/admin/inventory/sale" element={<Navigate to="/admin/inventory/assets?bucket=ON_HAND_AVAILABLE" replace />} />
      <Route path="/admin/inventory/assets/sale" element={<Navigate to="/admin/inventory/assets?bucket=ON_HAND_AVAILABLE" replace />} />

      {/* เช็คราคา — parent with 3 children (owner-final 09-07):
          FIN2 calculator (the original page), FIN1 calculator, FIN1 finance rates. */}
      <Route
        path="/admin/price-check"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <PriceCheckIndexRedirect />
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/price-check/fin2"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <PriceCheckLayout><PriceCheckPage /></PriceCheckLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/price-check/fin1"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <PriceCheckLayout><Fin1CalculatorPage /></PriceCheckLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/price-check/finance-rates"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <PriceCheckLayout><FinanceRatesPage /></PriceCheckLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/price-check/fin1-price-table"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <PriceCheckLayout><Fin1PriceTablePage /></PriceCheckLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />

      {/* Contracts */}
      <Route path="/admin/contracts" element={<Navigate to="/admin/contracts/search" replace />} />
      <Route
        path="/admin/contracts/search/:contractId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <ContractsLayout><ContractSearchPage /></ContractsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/contracts/saving"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <ContractsLayout><SavingContractsPage /></ContractsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/contracts/draft"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <ContractsLayout><DraftContractsPage /></ContractsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      {/* The shop's own credit-approval requests. The optional id keeps a
          contract linkable straight from the list. */}
      <Route
        path="/admin/contracts/pending-approval/:contractId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <ContractsLayout><PendingApprovalPage view="waiting" /></ContractsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      {/* The same requests, the ones the shop has to act on again: sent back
          to fix, or approved and left to lapse. */}
      <Route
        path="/admin/contracts/approval-returned/:contractId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <ContractsLayout><PendingApprovalPage view="returned" /></ContractsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      {/* The shop's money: contracts it still has to close out, ones waiting on
          the fund, the transfers it has received, and the commission report.
          Shop-only — every one of these reads a `v_partner_my_*` view. */}
      <Route
        path="/admin/contracts/settlement-close/:contractId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <ContractsLayout>
                <SettlementMenuPage
                  menu="AWAITING_CLOSE"
                  basePath="/admin/contracts/settlement-close"
                  titleKey="nav.settlementClose"
                />
              </ContractsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/contracts/settlement-payment/:contractId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <ContractsLayout>
                <SettlementMenuPage
                  menu="AWAITING_PAYMENT"
                  basePath="/admin/contracts/settlement-payment"
                  titleKey="nav.settlementPayment"
                />
              </ContractsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/contracts/partner-payouts"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <ContractsLayout><ShopPayoutsPage /></ContractsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/contracts/partner-commission"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <ContractsLayout><PartnerCommissionPage /></ContractsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      {/* The shop's commission by plan, tranche by tranche (work order 10-10 §D). */}
      <Route
        path="/admin/contracts/my-commission/:contractId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <ContractsLayout><MyShopCommissionPage /></ContractsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      {/* The shop's device-return documents (146). The optional id keeps one
          document linkable straight from the contract page. */}
      <Route
        path="/admin/contracts/returns/:returnId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <ContractsLayout><ShopReturnsPage /></ContractsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      {/* The shop buys a returned device back from the fund (mig 2017). */}
      <Route
        path="/admin/contracts/buybacks/:returnId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <ContractsLayout><ShopBuybacksPage /></ContractsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/contracts/todo/:contractId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <ContractsLayout><ShopTodoPage /></ContractsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/contracts/pending-pairing/:contractId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <ContractsLayout><PendingPairingPage /></ContractsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/contracts/deposited/:contractId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <ContractsLayout><DepositedDevicesPage /></ContractsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/contracts/loaners/:contractId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <ContractsLayout><LoanersOutPage /></ContractsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/contracts/paused/:contractId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <ContractsLayout><PausedContractsPage /></ContractsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/contracts/ready-to-close/:contractId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <ContractsLayout><ReadyToClosePage /></ContractsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/contracts/device-unbound/:contractId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <ContractsLayout><DeviceUnboundPage /></ContractsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/contracts/pending-payment/:contractId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <ContractsLayout><PendingPaymentPage /></ContractsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/contracts/new/:contractId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <ContractsLayout><ContractWizardPage /></ContractsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />

      {/* Dev sandbox — localhost only */}
      {isLocalDev() && (
        <>
          <Route path="/dev" element={<Navigate to="/dev/signature" replace />} />
          <Route
            path="/dev/signature"
            element={
              <ProtectedRoute>
                <AdminLayout>
                  <DevLayout><DevSignaturePage /></DevLayout>
                </AdminLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/dev/media"
            element={
              <ProtectedRoute>
                <AdminLayout>
                  <DevLayout><DevMediaPage /></DevLayout>
                </AdminLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/dev/crop"
            element={
              <ProtectedRoute>
                <AdminLayout>
                  <DevLayout><DevCropPage /></DevLayout>
                </AdminLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/dev/watermark"
            element={
              <ProtectedRoute>
                <AdminLayout>
                  <DevLayout><DevWatermarkPage /></DevLayout>
                </AdminLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/dev/bill-print"
            element={
              <ProtectedRoute>
                <AdminLayout>
                  <DevLayout><DevBillPrintPage /></DevLayout>
                </AdminLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/dev/tokens"
            element={
              <ProtectedRoute>
                <AdminLayout>
                  <DevLayout><DevTokensPage /></DevLayout>
                </AdminLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/dev/remove-buttons"
            element={
              <ProtectedRoute>
                <AdminLayout>
                  <DevLayout><DevRemoveButtonsPage /></DevLayout>
                </AdminLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/dev/modal-backdrop"
            element={
              <ProtectedRoute>
                <AdminLayout>
                  <DevLayout><DevModalBackdropPage /></DevLayout>
                </AdminLayout>
              </ProtectedRoute>
            }
          />
          <Route
            path="/dev/energy-bar"
            element={
              <ProtectedRoute>
                <AdminLayout>
                  <DevLayout><DevEnergyBarPage /></DevLayout>
                </AdminLayout>
              </ProtectedRoute>
            }
          />
        </>
      )}

      {/* Customers */}
      <Route
        path="/admin/customers/:customerId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <CustomersPage />
            </AdminLayout>
          </ProtectedRoute>
        }
      />

      {/* Staff Commission — moved under Company */}
      <Route
        path="/admin/commission/staff"
        element={<Navigate to="/admin/company/staff-commission" replace />}
      />
      <Route
        path="/admin/company/staff-commission"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <CompanyLayout><StaffCommissionPage /></CompanyLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/approvals/:approvalType?/:approvalId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <ApprovalsPage />
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      {/* Deal-partner credit review — company credit staff. The optional id
          keeps a request linkable from the combined approvals inbox. */}
      <Route
        path="/admin/partner-cases/:caseId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <DealPartnerLayout>
                <PartnerCaseQueuePage />
              </DealPartnerLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      {/* Shop commission by plan — fund finance's side (work order 10-10 §C). */}
      <Route
        path="/admin/shop-commission/:contractId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <DealPartnerLayout>
                <FinanceShopCommissionPage />
              </DealPartnerLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      {/* Fund-money documents — fund finance. The build route is per shop;
          the detail route is the document itself. */}
      <Route
        path="/admin/fund-bills"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <DealPartnerLayout>
                <FundBillsPage />
              </DealPartnerLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/fund-bills/new/:branchId"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <DealPartnerLayout>
                <FundBillBuildPage />
              </DealPartnerLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      {/* Same page as the list: the document opens in its right-hand panel, so
          the rail stays on screen and the URL still addresses one document. */}
      <Route
        path="/admin/fund-bills/:billId"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <DealPartnerLayout>
                <FundBillsPage />
              </DealPartnerLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      {/* Shop device returns — the only way an ACTIVE shop contract ends.
          The warehouse route is declared first so "warehouse" is never read as
          a document id by the optional-param route below it. */}
      <Route
        path="/admin/partner-returns/warehouse"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <DealPartnerLayout>
                <PartnerReturnWarehousePage />
              </DealPartnerLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/partner-returns/:returnId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <PartnerReturnsSectionLayout>
                <PartnerReturnsPage />
              </PartnerReturnsSectionLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      {/* Fund finance's shop payment requests. The optional id makes one
          settlement linkable from anywhere (a payout document, a contract). */}
      <Route
        path="/admin/partner-settlements/:settlementId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <DealPartnerLayout>
                <PartnerSettlementQueuePage />
              </DealPartnerLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/partner-balance"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <DealPartnerLayout>
                <PartnerBalancePage />
              </DealPartnerLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      {/* A fund company's bank money (UI_SUMMARY/155): the position against its
          target, and one passbook per account. The account is a query param so
          the position page can open a passbook straight from its row. */}
      <Route
        path="/admin/fund-cash"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <FundMoneyLayout><FundCashPositionPage /></FundMoneyLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/fund-passbook"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <FundMoneyLayout><FundPassbookPage /></FundMoneyLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      {/* A fund company's own money, one day at a time (UI_SUMMARY/148): what the
          system knows was received and paid, and the counted figures the finance
          desk writes back after matching the bank statement by hand. The day is
          a query param so the history page can link to one particular day. */}
      <Route
        path="/admin/fund-day-money"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <FundMoneyLayout><FundDayMoneyPage /></FundMoneyLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/fund-day-recon"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <FundMoneyLayout><FundDayReconPage /></FundMoneyLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      {/* The fund's two money books (UI_SUMMARY/149 §5-§6): whose money is where,
          how much has to be put in, and the movements behind both figures. */}
      <Route
        path="/admin/fund-book"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <FundMoneyLayout><FundBookPage /></FundMoneyLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      {/* The fund's balance sheet, its monthly fees and their settings
          (UI_SUMMARY/172). Every figure is the RPC's own. */}
      <Route
        path="/admin/fund-balance-sheet"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <FundMoneyLayout><FundBalanceSheetPage /></FundMoneyLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/fund-fees"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <FundMoneyLayout><FundFeesPage /></FundMoneyLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/fund-fee-settings"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <FundMoneyLayout><FundFeeSettingsPage /></FundMoneyLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      {/* Commission owed back when a customer stops paying early (149 §9d). The
          amounts are the queue's own — the screen never works one out. */}
      <Route
        path="/admin/fund-clawback"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <DealPartnerLayout>
                <FundClawbackPage />
              </DealPartnerLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/payment-submissions/:submissionId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <PaymentSubmissionsPage />
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      {/* ตรวจสลิปชนบัญชี (work order 1868) */}
      <Route
        path="/admin/slip-reconcile"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <SlipReconcilePage />
            </AdminLayout>
          </ProtectedRoute>
        }
      />

      {/* Chat */}
      <Route
        path="/admin/chat"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <ChatPage />
            </AdminLayout>
          </ProtectedRoute>
        }
      />

      {/* NNF Extra — NNF App (customer app-access console) + NNF MDM (device
          anomaly report) */}
      <Route
        path="/admin/nnf-extra/app"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <NnfExtraLayout><NnfAppPage /></NnfExtraLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/nnf-extra/mdm"
        element={
          <MdmRoute>
            <AdminLayout>
              <NnfExtraLayout><NnfMdmPage /></NnfExtraLayout>
            </AdminLayout>
          </MdmRoute>
        }
      />
      <Route
        path="/admin/nnf-extra/mdm-devices"
        element={
          <MdmRoute>
            <AdminLayout>
              <NnfExtraLayout><MdmDevicesPage /></NnfExtraLayout>
            </AdminLayout>
          </MdmRoute>
        }
      />
      <Route
        path="/admin/nnf-extra/overdue-call"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <NnfExtraLayout><OverdueCallPage /></NnfExtraLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/nnf-extra/slip-assist"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <NnfExtraLayout><SlipAssistPage /></NnfExtraLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/nnf-extra/customer-map"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <NnfExtraLayout><CustomerMapPage /></NnfExtraLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/nnf-extra/silent-watch/:episodeId?"
        element={
          <MdmRoute>
            <AdminLayout>
              <NnfExtraLayout><SilentWatchPage /></NnfExtraLayout>
            </AdminLayout>
          </MdmRoute>
        }
      />
      <Route
        path="/admin/nnf-extra/parts-task/:taskId?"
        element={
          <MdmRoute>
            <AdminLayout>
              <NnfExtraLayout><PartsTaskPage /></NnfExtraLayout>
            </AdminLayout>
          </MdmRoute>
        }
      />
      <Route
        path="/admin/nnf-extra/field-find"
        element={
          <MdmRoute>
            <AdminLayout>
              <NnfExtraLayout><FieldFindListPage /></NnfExtraLayout>
            </AdminLayout>
          </MdmRoute>
        }
      />
      <Route
        path="/admin/nnf-extra/lost-mode-stuck"
        element={
          <MdmRoute>
            <AdminLayout>
              <NnfExtraLayout><LostModeStuckPage /></NnfExtraLayout>
            </AdminLayout>
          </MdmRoute>
        }
      />
      <Route
        path="/admin/nnf-extra/device-watch"
        element={
          <MdmRoute>
            <AdminLayout>
              <NnfExtraLayout><DeviceWatchPage /></NnfExtraLayout>
            </AdminLayout>
          </MdmRoute>
        }
      />
      <Route
        path="/admin/nnf-extra/location-access"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <NnfExtraLayout><LocationAccessPage /></NnfExtraLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      {/* Legacy path — NNF App lived at /admin/nnf-app before the NNF Extra group */}
      <Route path="/admin/nnf-app" element={<Navigate to="/admin/nnf-extra/app" replace />} />

      {/* Legal (legacy paths — the old legal-case model was dropped BE-side
          (migs 845/846); legal work now lives in the Repo/Legal section) */}
      <Route path="/admin/legal/dunning" element={<Navigate to="/admin/collections/worklist" replace />} />
      <Route path="/admin/legal/cases/:caseId?" element={<Navigate to="/admin/repo/pool" replace />} />
      <Route path="/admin/collections/cases/:caseId?" element={<Navigate to="/admin/repo/pool" replace />} />

      {/* Collections — unified section (worklist / calls / cases / timeline / config) */}
      <Route
        path="/admin/collections/worklist"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <CollectionsLayout><DunningTargetsPage /></CollectionsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/collections/calls"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <CollectionsLayout><CallCenterPage /></CollectionsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/collections/branch-overview"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <CollectionsLayout><BranchOverviewPage /></CollectionsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/collections/team-load"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <CollectionsLayout><TeamLoadPage /></CollectionsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/collections/unassigned"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <CollectionsLayout><UnassignedContractsPage /></CollectionsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/collections/unassignable"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <CollectionsLayout><UnassignableContractsPage /></CollectionsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/collections/pools/:poolId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <CollectionsLayout><CollectionPoolsPage /></CollectionsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/collections/timeline"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <CollectionsLayout><TimelineOverviewPage /></CollectionsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/collections/overdue-aging"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <CollectionsLayout><OverdueAgingReportPage /></CollectionsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/collections/config"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <CollectionsLayout><DunningSystemPage /></CollectionsLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />

      {/* Repo / Legal (ยึดเครื่อง / กฎหมาย) */}
      <Route path="/admin/repo" element={<Navigate to="/admin/repo/pool" replace />} />
      <Route
        path="/admin/repo/pool/:contractId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <RepoLayout><RepoPoolPage /></RepoLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/repo/recovered/:contractId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <RepoLayout><RepoRecoveredPage /></RepoLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/repo/recovery-report/:contractId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <RepoLayout><RepoRecoveredReportPage /></RepoLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/repo/yard"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <RepoLayout><RepoYardPage /></RepoLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/repo/grants"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <RepoLayout><RepoGrantsPage /></RepoLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/repo/authority"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <RepoLayout><RepoAuthorityPage /></RepoLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />

      {/* Company */}
      <Route
        path="/admin/company/branches"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <CompanyLayout><BranchesPage /></CompanyLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      {/* Two-panel: company rail + that company's settings. The :companyId form
          is the same page with a row preselected, so older links still work. */}
      <Route
        path="/admin/company/config"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <CompanyLayout><CompanyConfigPage /></CompanyLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/company/config/:companyId"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <CompanyLayout><CompanyConfigPage /></CompanyLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/company/bank-accounts"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <CompanyLayout><BankAccountsPage /></CompanyLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/company/holidays"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <CompanyLayout><HolidaysPage /></CompanyLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      {/* Legacy dunning paths — redirect to unified Collections config */}
      <Route path="/admin/company/dunning" element={<Navigate to="/admin/collections/config" replace />} />
      <Route path="/admin/dunning" element={<Navigate to="/admin/collections/config" replace />} />
      <Route
        path="/admin/company/blacklist"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <CompanyLayout><BlacklistPage /></CompanyLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/company/icloud"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <CompanyLayout><ICloudPoolPage /></CompanyLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/company/abm-otp"
        element={
          <MdmRoute>
            <AdminLayout>
              <CompanyLayout><AbmOtpPage /></CompanyLayout>
            </AdminLayout>
          </MdmRoute>
        }
      />
      <Route
        path="/admin/company/sms-relay"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <CompanyLayout><SmsRelayPage /></CompanyLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/company/partner-reviewers/:poolId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <CompanyLayout><PartnerReviewPoolsPage /></CompanyLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/company/pin"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <CompanyLayout><BranchPinPage /></CompanyLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/company/lessors"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <CompanyLayout><LessorsPage /></CompanyLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/company/finance-models"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <CompanyLayout><BranchFinanceModelsPage /></CompanyLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/company/owner-config"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <CompanyLayout><OwnerConfigPage /></CompanyLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/company/repair-charge-owner"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <CompanyLayout><RepairChargeOwnerPage /></CompanyLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/company/signers"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <CompanyLayout><BranchSignersPage /></CompanyLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      {/* Back-compat: old route → redirect to branch signers */}
      <Route path="/admin/company/signatories" element={<Navigate to="/admin/company/signers" replace />} />



      {/* Retail */}
      <Route path="/admin/retail" element={<Navigate to="/admin/retail/bills" replace />} />
      <Route
        path="/admin/retail/bills"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <RetailBillsPage />
            </AdminLayout>
          </ProtectedRoute>
        }
      />

      {/* Accounting */}
      <Route
        path="/admin/accounting/day-close"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <AccountingLayout><DayClosePage /></AccountingLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/accounting/day-close/:branchId/:date"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <AccountingLayout><DayClosePage /></AccountingLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/accounting/bills/:billId?"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <AccountingLayout><BillsPage /></AccountingLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/accounting/balance"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <AccountingLayout><BranchBalancePage /></AccountingLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/accounting/reports"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <AccountingLayout><ReportsPage /></AccountingLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/accounting/contracts-opened"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <AccountingLayout><ContractsOpenedReportPage /></AccountingLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/accounting/opened-by-model"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <AccountingLayout><OpenedByModelReportPage /></AccountingLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/accounting/retail-sales"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <AccountingLayout><RetailSalesMonthlyReportPage /></AccountingLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/accounting/retail-sales-by-type"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <AccountingLayout><RetailSalesByTypeReportPage /></AccountingLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/accounting/service-fee"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <AccountingLayout><ServiceFeeMonthlyReportPage /></AccountingLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/accounting/service-fee-by-type"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <AccountingLayout><ServiceFeeByTypeReportPage /></AccountingLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/accounting/lot-intake"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <AccountingLayout><LotIntakeMonthlyReportPage /></AccountingLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/accounting/lot-intake-by-model"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <AccountingLayout><LotIntakeByModelReportPage /></AccountingLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/accounting/branch-ranking"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <AccountingLayout><BranchRankingReportPage /></AccountingLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/accounting/collection-daily"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <AccountingLayout><CollectionDailyPage /></AccountingLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/accounting/collection-monthly"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <AccountingLayout><CollectionMonthlyReportPage /></AccountingLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/accounting/commission-sales"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <AccountingLayout><CommissionMonthlyReportPage kind="sales" /></AccountingLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      {/* The per-person staff ranking was replaced by the branch ranking
          (2026-08-09) — keep the old path pointing at the new screen. */}
      <Route
        path="/admin/accounting/commission-staff"
        element={<Navigate to="/admin/accounting/commission-branch" replace />}
      />
      <Route
        path="/admin/accounting/commission-branch"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <AccountingLayout><CommissionMonthlyReportPage kind="branch" /></AccountingLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/accounting/financier-form"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <AccountingLayout><FinancierFormFeedPage /></AccountingLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/accounting/reconcile-item"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <AccountingLayout><ReconcileItemPage /></AccountingLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/accounting/reconcile-channel"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <AccountingLayout><ReconcileChannelPage /></AccountingLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/accounting/installment-check"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <AccountingLayout><InstallmentCheckPage /></AccountingLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/accounting/payments"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <AccountingLayout><PaymentsPage /></AccountingLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/accounting/payment-list"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <AccountingLayout><PaymentListPage /></AccountingLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/accounting/audit-flags"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <AccountingLayout><AuditFlagsPage /></AccountingLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />

      {/* Branch expense (BM records, accountant rolls up) */}
      <Route
        path="/admin/branch-expense"
        element={<Navigate to="/admin/branch-expense/entries" replace />}
      />
      <Route
        path="/admin/branch-expense/entries"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <BranchExpenseLayout><ExpenseEntriesPage /></BranchExpenseLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/branch-expense/categories"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <BranchExpenseLayout><BranchExpenseCategoriesPage /></BranchExpenseLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/branch-expense/summary"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <BranchExpenseLayout><ExpenseSummaryPage /></BranchExpenseLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/branch-expense/by-category"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <BranchExpenseLayout><ExpenseByCategoryPage /></BranchExpenseLayout>
            </AdminLayout>
          </ProtectedRoute>
        }
      />

      {/* No route matches: say so and show the address (NotFoundPage). A silent
          redirect to "/" made broken links look like being logged out. */}
      <Route
        path="/admin/*"
        element={
          <ProtectedRoute>
            <AdminLayout>
              <NotFoundPage inAdmin />
            </AdminLayout>
          </ProtectedRoute>
        }
      />
      <Route path="*" element={<NotFoundPage inAdmin={false} />} />
    </Routes>
    </CallProvider>
    </ChatDockProvider>
  );
}

export default App;
