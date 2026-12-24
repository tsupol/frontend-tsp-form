// Where a contract photo was taken (v_contract_photo_points, mig 1963), shown
// under the photo in the viewer. Work order §5: the screen never judges — no
// red/green by distance; it shows the numbers and place names and staff decide.
import { useTranslation } from 'react-i18next';
import { Badge, IconText } from 'tsp-form';
import { ExternalLink, MapPin } from 'lucide-react';
import { DateTime } from '../../components/DateTime';
import type { PhotoPoint } from './captureEvidence';
import { AppDeviceMark } from '../../components/appDevice/AppDeviceMark';
import { lesseeRoleLabel } from '../chat/chatStatus';

const place = (...parts: (string | null)[]) => parts.filter(Boolean).join(', ');

export function PhotoPointPanel({ point }: { point: PhotoPoint }) {
  const { t, i18n } = useTranslation();
  const num = (n: number, digits: number) =>
    n.toLocaleString(i18n.language === 'th' ? 'th-TH' : 'en-US', { maximumFractionDigits: digits });
  const km = (v: number | null) => (v == null ? '—' : t('photoPoint.km', { value: num(v, 1) }));

  const homePlace = place(point.home_subdistrict, point.home_district, point.home_province);
  const workPlace = place(point.work_subdistrict, point.work_district, point.work_province);
  const role = point.link_requested_by_role
    ? t(`role.${point.link_requested_by_role}`, { defaultValue: point.link_requested_by_role })
    : null;

  return (
    <div className="px-4 py-3 text-sm space-y-2" data-testid="photo-point">
      <div className="flex items-start justify-between gap-3">
        <IconText className="font-medium min-w-0" truncate startIcon={<MapPin />}>
          {place(point.point_subdistrict, point.point_district, point.point_province) || t('photoPoint.unknownPlace')}
        </IconText>
        <span className="text-xs text-subtle shrink-0 tabular-nums"><DateTime value={point.uploaded_at} /></span>
      </div>
      {/* WO 2053: which phone took it, for a photo from the customer's app only. */}
      {point.channel === 'APP' && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs empty:hidden">
          <AppDeviceMark result={point.app_device_result} asset={point.app_device_asset} assetId={point.app_device_asset_id} showLabel />
          {/* iOS's own word on the location (WO 2026-12-16 §5): shown, never judged. */}
          {point.location_simulated === true && (
            <Badge size="xs" color="warning" startIcon={<MapPin />} data-testid="photo-point-simulated">
              {t('photoPoint.simulated')}
            </Badge>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span className="text-subtle tabular-nums">
          {point.gps_lat.toFixed(5)}, {point.gps_lng.toFixed(5)}
          {point.gps_accuracy_m != null && ` ± ${t('photoPoint.m', { value: num(point.gps_accuracy_m, 0) })}`}
        </span>
        <a
          href={`https://www.google.com/maps?q=${encodeURIComponent(point.gps_lat)},${encodeURIComponent(point.gps_lng)}`}
          target="_blank"
          rel="noopener noreferrer"
          className="text-primary-fg hover:underline"
        >
          <IconText endIcon={<ExternalLink />}>{t('photoPoint.openMaps')}</IconText>
        </a>
      </div>

      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="text-subtle">{t('photoPoint.fromHome')}</dt>
        <dd className="min-w-0">
          <span className="font-medium tabular-nums">{km(point.home_distance_km)}</span>
          {homePlace && <span className="text-subtle"> · {homePlace}</span>}
        </dd>
        {/* Shown even when empty: "—" says there is nothing to compare with (§5). */}
        <dt className="text-subtle">{t('photoPoint.fromWork')}</dt>
        <dd className="min-w-0">
          <span className="font-medium tabular-nums">{km(point.work_distance_km)}</span>
          {workPlace && <span className="text-subtle"> · {workPlace}</span>}
        </dd>
        <dt className="text-subtle">{t('photoPoint.fromBranch')}</dt>
        <dd className="font-medium tabular-nums">
          {point.branch_distance_m == null ? '—' : t('photoPoint.m', { value: num(point.branch_distance_m, 0) })}
        </dd>
      </dl>
      <div className="text-xs text-subtle">{t('photoPoint.approxNote')}</div>

      {/* An app photo has no link or session behind it: the line names who took it, and the
          name is not grey, because who took it is what staff look for. */}
      {point.channel === 'APP' && (
        <div className="text-xs text-subtle" data-testid="photo-point-taken-by">
          {t('photoPoint.viaApp')}
          {point.taken_by_name && (
            <>
              {' · '}
              <span className="text-fg">
                {point.taken_by_name}
                {point.taken_by_role && ` (${lesseeRoleLabel(point.taken_by_role, t)})`}
              </span>
            </>
          )}
          {point.camera && ` · ${t(`photoPoint.camera.${point.camera}`, { defaultValue: point.camera })}`}
        </div>
      )}
      {point.session_id != null && (
        <div className="text-xs text-subtle">
          {point.customer_link ? t('photoPoint.viaCustomerLink') : t('photoPoint.viaStaffQr')}
          {point.link_requested_by_username && ` · ${t('photoPoint.issuedBy', { name: point.link_requested_by_username })}`}
          {role && ` (${role})`}
        </div>
      )}
    </div>
  );
}
