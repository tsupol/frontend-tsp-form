// ============================================================================
// AssetMdmTab — the MDM tab shell. Hosts the sub-tab strip (131 §0).
//
//   sub-tab 1 นำเครื่องเข้าระบบ   (SubTabEnroll — the original tab, moved in)
//   sub-tab 2 สถานะ & คิวงาน       (SubTabStatus)
//   sub-tab 3 การทวงถาม ⭐          (SubTabDunning)
//   sub-tab 4–7 + branch wallpaper  → phase 2 (not yet shown)
//
// Central rules the shell owns so sub-tabs don't each re-implement them:
//   - in_mdm === false → show ONLY sub-tab 1 + a "enrol first" hint (§12).
//   - is_enforcement_paused → warning bar up top; dunning buttons self-disable.
//   - visibility of 2–7 from the per-device may_* flags (DONE 2026-07-26), NOT
//     role_code. sub-tab 2 is visible to everyone once enrolled.
//   - a deal-partner shop gets sub-tab 1 and nothing else, whatever in_mdm or
//     may_* say: about MDM a shop knows only enrolment (IMPLEMENT 2026-12-28).
// ============================================================================

import { useState, useMemo, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2, RefreshCw, Info } from 'lucide-react';
import { Button, useSnackbarContext } from 'tsp-form';
import { OverflowTabs } from '../../components/OverflowTabs';
import { useMdmStatus } from './mdm/useMdmStatus';
import { EnforcementPausedBar } from './mdm/MdmSharedBits';
import { SubTabEnroll } from './mdm/SubTabEnroll';
import { SubTabStatus } from './mdm/SubTabStatus';
import { MdmReliefBar, useMdmRelief } from './mdm/MdmReliefPanel';
import { SubTabDunning } from './mdm/SubTabDunning';
import { SubTabWallpaper } from './mdm/SubTabWallpaper';
import { SubTabAppControl } from './mdm/SubTabAppControl';
import { SubTabLostMode } from './mdm/SubTabLostMode';
import { SubTabPause } from './mdm/SubTabPause';
import { MdmDangerZone } from './mdm/MdmDangerZone';
import { MdmAbmLine } from './mdm/MdmAbmLine';
import { MdmPasscodeCard } from './mdm/MdmPasscodeCard';
import { SubTabLifeEnd } from './mdm/SubTabLifeEnd';
import { useMdmLifeEnd } from './mdm/useMdmLifeEnd';
import { useAuth } from '../../contexts/AuthContext';
import { canOpenWallpaperPage } from '../settings/settingsNavItems';
import { useMyPermissions } from '../../hooks/useMyPermissions';
import { DeviceLocationButton } from '../../components/deviceLocation/DeviceLocationDialog';
import type { AssetMdmStatus } from './mdm/mdmApi';

type MdmSubTab = 'enroll' | 'status' | 'dunning' | 'wallpaper' | 'appControl' | 'lostMode' | 'pause' | 'lifeEnd' | 'danger';

/** Which sub-tabs to show, given enrollment + per-device permissions (§12). */
function visibleSubTabs(
  status: AssetMdmStatus | null,
  isDealPartner: boolean,
  mayRelief: boolean,
  mayFieldFind: boolean,
  danger: { reveal: boolean },
  lifeEnd: boolean,
): MdmSubTab[] {
  if (!status || isDealPartner) return ['enroll'];
  // Pause (§9) is DB-only and allowed even before enrollment (§12 exception).
  // Remove / erase / unlock codes have their own sub-tab, shown on the user's
  // own permissions alone (NOTICE 1626: the unlock-code right is now given to
  // single people, any role, and most needed on a device that LEFT the MDM —
  // it can't hide behind may_pause or in_mdm). Remove/erase are device
  // commands, so off the MDM only the codes count.
  if (!status.in_mdm) {
    const tabs: MdmSubTab[] = status.may_pause ? ['enroll', 'pause'] : ['enroll'];
    if (lifeEnd) tabs.push('lifeEnd');
    if (danger.reveal) tabs.push('danger');
    return tabs;
  }
  const tabs: MdmSubTab[] = ['enroll', 'status'];
  // The 24-hour relief lives with dunning, and more roles may press it than
  // may enforce. Whoever holds the permission gets the sub-tab even before the
  // device reaches hard — the button is there, greyed with the reason
  // (IMPLEMENT 2026-11-12 relief_24h_for_collectors §2: gating on can_grant hid it).
  if (status.may_dunning || mayRelief) tabs.push('dunning');
  if (status.may_wallpaper) tabs.push('wallpaper');
  if (status.may_app_control) tabs.push('appControl');
  if (status.may_lost_mode || status.may_location || mayFieldFind) tabs.push('lostMode');
  if (status.may_pause) tabs.push('pause');
  // "ปลด/ล้าง MDM" (IMPLEMENT 2026-11-25 mdm_life_end_tab): only while
  // fn_asset_mdm_life_end returns a direction — never decided from in_mdm/role.
  if (lifeEnd) tabs.push('lifeEnd');
  // On the MDM the sub-tab is always there: its passcode card (check passcode,
  // IMPLEMENT 2026-12-16 577) is for everyone who sees the phone's MDM tab.
  tabs.push('danger');
  return tabs;
}

export function AssetMdmTab({ assetId, onRefresh, onAddSerial }: {
  assetId: number;
  onRefresh: () => void;
  /** Opens the asset page's add-serial window, offered when MDM is blocked on a missing serial. */
  onAddSerial?: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const goToWallpaperSettings = () => navigate('/admin/settings/branch-wallpaper');
  // The link to the pictures page only for those who may open it (WO 528 §2.3/§5).
  const { can, isDealPartner } = useAuth();
  const canOpenWallpaper = canOpenWallpaperPage(can, isDealPartner);
  const { data: status, isLoading, isFetching, refetch } = useMdmStatus(assetId);

  // Manual refresh (§0.25 — every tab must offer one). Refetch the shared status
  // row and drop every other MDM query for this asset so the active sub-tab
  // reloads its own data too.
  const refreshAll = () => {
    refetch();
    queryClient.invalidateQueries({
      predicate: (q) => {
        const k = q.queryKey;
        return Array.isArray(k) && typeof k[0] === 'string'
          && (k[0].startsWith('mdm-') || k[0].startsWith('branch-mdm')
            || k[0] === 'asset-mdm-status' || k[0] === 'asset-mdm-story' || k[0] === 'field-find');
      },
    });
  };

  const { data: relief, refetch: refetchRelief } = useMdmRelief(status?.serial_number ?? null, !!status?.in_mdm && !isDealPartner);
  // v_my_permissions (per-person grants included), never role_code.
  const { hasPermission } = useMyPermissions();
  const mayReveal = hasPermission('MDM.ACTIVATION_LOCK_REVEAL');
  const mayRelief = hasPermission('MDM.RELIEF_24H');
  const mayFieldFind = hasPermission('MDM.FIELD_FIND');
  // Land on status when enrolled, enroll otherwise (§0). Kept in state so the
  // user can move between sub-tabs; clamped to the visible set below.
  const [active, setActive] = useState<MdmSubTab>('enroll');

  // Read once on mount (it decides whether the sub-tab exists); polls only
  // while that sub-tab is open, at the DB's poll_hint pace.
  const lifeEndQuery = useMdmLifeEnd(assetId, active === 'lifeEnd', !isDealPartner);
  const lifeEnd = lifeEndQuery.data ?? null;
  const hasLifeEnd = lifeEnd?.direction != null;

  const tabs = useMemo(
    () => visibleSubTabs(status ?? null, isDealPartner, mayRelief, mayFieldFind, { reveal: mayReveal }, hasLifeEnd),
    [status, isDealPartner, mayRelief, mayFieldFind, mayReveal, hasLifeEnd],
  );
  const effectiveActive = tabs.includes(active)
    ? active
    : (status?.in_mdm ? 'status' : 'enroll');

  // Re-read on opening the sub-tab (poll_hint STOP still refreshes here).
  const refetchLifeEnd = lifeEndQuery.refetch;
  useEffect(() => {
    if (active === 'lifeEnd') refetchLifeEnd();
  }, [active, refetchLifeEnd]);

  // direction turned null while the sub-tab was open (back in MDM, rebound,
  // release voided — never guess which): close it, go to tab 1, say so.
  const { addSnackbar } = useSnackbarContext();
  const hadLifeEnd = useRef(false);
  useEffect(() => {
    if (lifeEndQuery.isFetching) return;
    if (hasLifeEnd) { hadLifeEnd.current = true; return; }
    if (hadLifeEnd.current && active === 'lifeEnd' && lifeEndQuery.data !== undefined) {
      hadLifeEnd.current = false;
      setActive('enroll');
      addSnackbar({
        message: (
          <div className="alert alert-info">
            <Info size={16} />
            <span>{t('asset.mdm.lifeEnd.closed')}</span>
          </div>
        ),
      });
    }
  }, [hasLifeEnd, active, lifeEndQuery.isFetching, lifeEndQuery.data, addSnackbar, t]);

  if (isLoading) {
    return (
      <div className="flex-1 flex items-center justify-center text-subtler">
        <Loader2 size={20} className="animate-spin" />
      </div>
    );
  }

  if (!status) {
    return (
      <div className="flex-1 flex items-center justify-center text-subtler">
        {t('asset.mdm.noStatus')}
      </div>
    );
  }

  const goToEnroll = () => setActive('enroll');

  return (
    <div className="flex-1 min-h-0 min-w-0 flex flex-col">
      {tabs.length > 1 && (
        <OverflowTabs
          tabs={tabs}
          activeTab={effectiveActive}
          onTabChange={setActive}
          renderLabel={(tab) => t(`asset.mdm.subtab.${tab}`)}
        />
      )}

      <div className="flex-1 min-h-0 overflow-auto better-scroll p-4 flex flex-col gap-3">
        {/* Manual refresh — this data goes stale silently (§0.25). Labelled
            "all" so it reads distinctly from the per-section [pull] buttons,
            which fetch fresh data from the device rather than reloading. */}
        <div className="flex-none flex items-center justify-end gap-2 -mb-1">
          {!isDealPartner && (
            <DeviceLocationButton assetId={assetId} allowed={status.may_location} lastFixAt={status.last_location_at} />
          )}
          <Button
            variant="ghost"
            size="sm"
            startIcon={<RefreshCw size={14} className={isFetching ? 'animate-spin' : ''} />}
            onClick={refreshAll}
          >
            {t('asset.mdm.refreshAll')}
          </Button>
        </div>

        {/* Pause bar — visible on every action sub-tab (not on enroll/pause). */}
        {effectiveActive !== 'enroll' && effectiveActive !== 'pause' && (
          <EnforcementPausedBar status={status} onGoToPause={() => setActive('pause')} />
        )}

        {/* 24-hour relief running — on every sub-tab. */}
        {!isDealPartner && <MdmReliefBar relief={relief} />}

        {effectiveActive === 'enroll' && (
          <SubTabEnroll
            status={status}
            isFetching={isFetching}
            onRefetch={() => refetch()}
            onRefresh={onRefresh}
            onAddSerial={onAddSerial}
          />
        )}

        {effectiveActive === 'status' && (
          <SubTabStatus status={status} onNotEnrolled={goToEnroll} onChanged={() => refetch()} />
        )}

        {effectiveActive === 'dunning' && (
          <SubTabDunning
            status={status}
            relief={relief ?? null}
            onReliefChanged={() => { refetchRelief(); refetch(); }}
            onAck={() => refetch()}
            onNotEnrolled={goToEnroll}
            onGoToWallpaperSettings={canOpenWallpaper ? goToWallpaperSettings : undefined}
          />
        )}

        {effectiveActive === 'wallpaper' && (
          <SubTabWallpaper
            status={status}
            onAck={() => refetch()}
            onNotEnrolled={goToEnroll}
            onGoToWallpaperSettings={canOpenWallpaper ? goToWallpaperSettings : undefined}
          />
        )}

        {effectiveActive === 'appControl' && (
          <SubTabAppControl
            status={status}
            onAck={() => refetch()}
            onNotEnrolled={goToEnroll}
            onChanged={() => refetch()}
          />
        )}

        {effectiveActive === 'lostMode' && (
          <SubTabLostMode
            status={status}
            canLostMode={status.may_lost_mode}
            canLocation={status.may_location}
            canFieldFind={mayFieldFind}
            onAck={() => refetch()}
            onNotEnrolled={goToEnroll}
          />
        )}

        {effectiveActive === 'pause' && (
          <SubTabPause
            status={status}
            canIndefinite={status.may_pause_indefinite}
            onChanged={() => refetch()}
          />
        )}

        {effectiveActive === 'lifeEnd' && lifeEnd && (
          <SubTabLifeEnd
            data={lifeEnd}
            loadFailed={lifeEndQuery.isError}
            onChanged={() => { lifeEndQuery.refetch(); refetch(); }}
          />
        )}

        {/* Here, not inside MdmDangerZone: that one is empty for a user with none
            of its three rights, and the ABM line shows whenever the tab does. */}
        {effectiveActive === 'danger' && <MdmAbmLine status={status} />}
        {effectiveActive === 'danger' && status.in_mdm && (
          <MdmPasscodeCard status={status} onChanged={() => refetch()} />
        )}
        {effectiveActive === 'danger' && (
          <MdmDangerZone
            status={status}
            onChanged={() => refetch()}
            atLifeEnd={hasLifeEnd}
            lifeEndLoading={lifeEndQuery.isPending}
            onOpenLifeEnd={() => setActive('lifeEnd')}
          />
        )}
      </div>
    </div>
  );
}
