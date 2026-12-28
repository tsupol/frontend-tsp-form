// Sub-nav for the NNF Extra section (NNF App + NNF MDM). Mirrors RepoLayout.
// Labels are NNF brand names — intentionally English in every language
// (owner: the name signals "NNF designed this"); content inside is Thai.
// Same items, order and badges as the section in AppSideNav.

import { type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Badge } from 'tsp-form';
import { Smartphone, MonitorSmartphone, ListChecks, MapPinned, Map as MapIcon, MonitorX, LockKeyhole, ScanEye, Replace, Radar, PhoneCall, ScanText } from 'lucide-react';
import { useNavGuard } from '../../contexts/NavGuardContext';
import { useAuth } from '../../contexts/AuthContext';
import { useLocationViewCan } from '../../components/deviceLocation/deviceLocationApi';
import { useSilentWatchCan } from './silentWatch/silentWatchApi';
import { usePartsTaskCan } from './partsTask/partsApi';
import { useNavCounts, NAV_COUNT_CAP } from '../../hooks/useNavCounts';
import { useMdmEnabled } from '../../hooks/useMdmEnabled';
import { useOverdueCallEnabled } from '../../hooks/useOverdueCallEnabled';

type Item = { path: string; labelKey: string; icon: typeof ListChecks; count?: number; prefix?: boolean };

const NAV_ITEMS: Item[] = [
  { path: '/admin/nnf-extra/mdm-devices', labelKey: 'nav.mdmDevices', icon: ListChecks },
];
const MDM_DETECTION_ITEM: Item = { path: '/admin/nnf-extra/mdm', labelKey: 'nav.mdmDetection', icon: MonitorSmartphone };
const OVERDUE_CALL_ITEM: Item = { path: '/admin/nnf-extra/overdue-call', labelKey: 'nav.overdueCall', icon: PhoneCall };
const SLIP_ASSIST_ITEM: Item = { path: '/admin/nnf-extra/slip-assist', labelKey: 'nav.slipAssist', icon: ScanText };
const APP_DETECTION_ITEM: Item = { path: '/admin/nnf-extra/app', labelKey: 'nav.appDetection', icon: Smartphone };
const CUSTOMER_MAP_ITEM: Item = { path: '/admin/nnf-extra/customer-map', labelKey: 'nav.customerMap', icon: MapIcon };
const LOCATION_ACCESS_ITEM: Item = { path: '/admin/nnf-extra/location-access', labelKey: 'nav.locationAccess', icon: MapPinned };

export function NnfExtraLayout({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const navGuard = useNavGuard();
  const { isDealPartner } = useAuth();
  const locationCan = useLocationViewCan().data;
  const canViewSilent = useSilentWatchCan().data?.can_view === true;
  const canViewParts = usePartsTaskCan().data?.can_view === true;
  const { silentWatchCount, lostModeStuckCount, partsTaskCount, fieldFindCount } = useNavCounts();
  // A company without MDM keeps only the pages that are not about MDM.
  const mdmEnabled = useMdmEnabled();
  const overdueCallEnabled = useOverdueCallEnabled();
  const items: Item[] = [
    ...(mdmEnabled ? NAV_ITEMS : []),
    ...(mdmEnabled && canViewSilent
      ? [{ path: '/admin/nnf-extra/silent-watch', labelKey: 'nav.silentWatch', icon: MonitorX, count: silentWatchCount, prefix: true }]
      : []),
    // Same people as silent watch (work order 2026-12-06 §2): fn_parts_task_can only.
    ...(mdmEnabled && canViewParts
      ? [{ path: '/admin/nnf-extra/parts-task', labelKey: 'nav.partsTask', icon: Replace, count: partsTaskCount, prefix: true }]
      : []),
    ...(mdmEnabled && !isDealPartner
      ? [{ path: '/admin/nnf-extra/field-find', labelKey: 'nav.fieldFind', icon: Radar, count: fieldFindCount },
         { path: '/admin/nnf-extra/lost-mode-stuck', labelKey: 'nav.lostModeStuck', icon: LockKeyhole, count: lostModeStuckCount },
         { path: '/admin/nnf-extra/device-watch', labelKey: 'nav.deviceWatch', icon: ScanEye }]
      : []),
    ...(mdmEnabled ? [MDM_DETECTION_ITEM] : []),
    ...(overdueCallEnabled ? [OVERDUE_CALL_ITEM] : []),
    ...(!isDealPartner ? [SLIP_ASSIST_ITEM] : []),
    APP_DETECTION_ITEM,
    ...(locationCan?.can_view ? [CUSTOMER_MAP_ITEM] : []),
    ...(locationCan?.can_grant ? [LOCATION_ACCESS_ITEM] : []),
  ];

  return (
    <div className="flex h-dvh overflow-hidden">
      <nav className="hidden lg:flex flex-col gap-0.5 shrink-0 w-50 border-r border-line p-2 pt-7.5 h-full min-h-0 overflow-y-auto better-scroll">
        <span className="subnav-group-label mb-1">{t('nav.nnfExtra')}</span>
        {items.map(({ path, labelKey, icon: Icon, count, prefix }) => {
          // exact match — '/admin/nnf-extra/mdm' is a prefix of '…/mdm-devices',
          // so startsWith would light up both. The console carries the open
          // row in its address, so it alone matches by prefix.
          const isActive = prefix ? pathname.startsWith(path) : pathname === path;
          return (
            <a
              key={path}
              href={path}
              onClick={(e) => { e.preventDefault(); if (!isActive) navGuard?.guardedNavigate(path); }}
              className={`flex items-center gap-2 px-2 py-2 rounded-md text-sm transition-colors ${
                isActive
                  ? 'bg-item-active-bg text-item-active-fg font-medium'
                  : 'text-item-fg hover:bg-item-hover-bg hover:text-item-hover-fg'
              }`}
            >
              <Icon size={15} />
              <span className="flex-1">{t(labelKey)}</span>
              {!!count && count > 0 && (
                <Badge color="warning" size="xs">{count > NAV_COUNT_CAP ? `${NAV_COUNT_CAP}+` : count}</Badge>
              )}
            </a>
          );
        })}
      </nav>
      <div className="flex-1 min-w-0 min-h-0 overflow-y-auto better-scroll">{children}</div>
    </div>
  );
}
