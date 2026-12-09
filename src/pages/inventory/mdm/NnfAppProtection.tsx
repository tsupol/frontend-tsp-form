// ============================================================================
// "Can the customer delete the NNF app?" — one line, read from the same
// v_asset_mdm_status row the tab already has (IMPLEMENT 2026-12-09 mdm 555,
// nnf-mdm migs 555a–d).
//
// One component, two places: MDM tab 1 and the contract's device tab. They must
// say the same thing, so both draw it from here.
//
// Rules this file keeps:
//   - The state is nnf_app_protection, printed as given. Never is_protected of
//     v_mdm_device_apps_current (that says staff can't remove it, not whether
//     the customer can) and never worked out from other columns.
//   - null = the device isn't in MDM → draw nothing.
//   - A code this file doesn't know is shown as the raw code, grey — never hidden.
//   - The time is when the device acknowledged the last setting; no time → none shown.
// ============================================================================

import { useTranslation } from 'react-i18next';
import { Badge, IconText } from 'tsp-form';
import { ShieldCheck } from 'lucide-react';
import { DateTime } from '../../../components/DateTime';
import { DetailLine, DetailSection } from '../../../components/DetailLine';
import type { AssetMdmStatus } from './mdmApi';
import { useMdmStatus } from './useMdmStatus';

export type NnfAppProtectionFields = Pick<AssetMdmStatus,
  'nnf_app_protection' | 'nnf_app_removable' | 'nnf_app_protection_at'>;

type Tone = 'success' | 'warning' | 'danger' | 'default';

// In-flight = warning, as the iCloud box above does (APPLYING/RELEASING) · the
// customer can delete it without anyone having decided so = warning · no app = danger.
const TONE: Record<string, Tone> = {
  PROTECTED: 'success',
  REMOVABLE: 'default',
  PROTECTING: 'warning',
  UNPROTECTING: 'warning',
  NEVER_SET: 'warning',
  NOT_MANAGED: 'warning',
  NOT_INSTALLED: 'danger',
  UNKNOWN: 'default',
};

/** The badge + time, or null when the device isn't in MDM. */
function NnfAppProtectionValue({ s }: { s: NnfAppProtectionFields }) {
  const { t } = useTranslation();
  const code = s.nnf_app_protection;
  if (!code) return null;
  const tone = TONE[code];
  return (
    <>
      <Badge size="xs" color={tone ?? 'default'} data-testid="nnf-app-protection-badge">
        {tone ? t(`nnfAppProtection.code_${code}`) : code}
      </Badge>
      {s.nnf_app_protection_at && (
        <span className="text-xs text-subtle">
          {t('nnfAppProtection.at')} <DateTime value={s.nnf_app_protection_at} showTime />
        </span>
      )}
    </>
  );
}

/** MDM tab 1's box, under the iCloud menu box. Nothing for a device outside MDM. */
export function NnfAppProtectionBox({ status }: { status: NnfAppProtectionFields }) {
  const { t } = useTranslation();
  if (!status.nnf_app_protection) return null;
  return (
    <div className="border border-line rounded-md px-4 py-3 flex items-center gap-2 flex-wrap" data-testid="nnf-app-protection">
      <IconText startIcon={<ShieldCheck className="text-subtle" />} className="text-sm font-semibold">
        {t('nnfAppProtection.title')}
      </IconText>
      <NnfAppProtectionValue s={status} />
    </div>
  );
}

/** The contract device tab: its own box beside "เครื่อง & แอป" and "เมนู iCloud",
 *  one row per device the tab shows (contract + loaner). Nothing when no device is in MDM. */
export function NnfAppProtectionLines({ deviceId, loanerId, className = '' }: {
  deviceId: number | null;
  loanerId: number | null;
  className?: string;
}) {
  const { t } = useTranslation();
  // Same query key as the iCloud box on this tab, so it is one request, not two.
  const device = useMdmStatus(deviceId ?? 0, deviceId != null).data;
  const loaner = useMdmStatus(loanerId ?? 0, loanerId != null).data;
  const rows = [
    { key: 'device', s: deviceId != null ? device : null, label: t('mdmStory.contractDevice') },
    { key: 'loaner', s: loanerId != null ? loaner : null, label: t('mdmStory.loanerDevice') },
  ].filter((r): r is { key: string; s: AssetMdmStatus; label: string } => !!r.s?.nnf_app_protection);
  if (rows.length === 0) return null;
  const named = deviceId != null && loanerId != null;
  return (
    <DetailSection icon={<ShieldCheck size={16} />} title={t('nnfAppProtection.title')} className={className}>
      <div className="flex flex-col gap-1.5" data-testid="nnf-app-protection">
        {rows.map(r => named ? (
          <DetailLine key={r.key} label={r.label}><NnfAppProtectionValue s={r.s} /></DetailLine>
        ) : (
          <div key={r.key} className="flex items-center gap-1.5 flex-wrap text-sm"><NnfAppProtectionValue s={r.s} /></div>
        ))}
      </div>
    </DetailSection>
  );
}
