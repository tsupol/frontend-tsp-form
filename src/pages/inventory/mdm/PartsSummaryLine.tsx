// One line on the MDM "สถานะ & คิวงาน" sub-tab (work order 2026-12-06 §3.2):
// the parts summary from fn_asset_parts_health — the same query (and cache) as
// the อะไหล่ tab — linking to that tab. Parts data is not part of
// v_asset_mdm_status on purpose: it outlives the device's time in the MDM.
//
// Shop sessions see this sub-tab too, and the RPC refuses them
// (PARTS_NOT_FOR_PARTNER) — so for a shop the line is not drawn at all.

import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChevronRight, Cpu } from 'lucide-react';
import { useAuth } from '../../../contexts/AuthContext';
import { useAssetPartsHealth } from '../../nnf-extra/partsTask/partsApi';
import { usePartsText } from '../../nnf-extra/partsTask/partsBits';

export function PartsSummaryLine({ assetId }: { assetId: number }) {
  const { t } = useTranslation();
  const { isDealPartner } = useAuth();
  const location = useLocation();
  const { component, value } = usePartsText();
  const { data, isError } = useAssetPartsHealth(assetId, !isDealPartner);

  if (isDealPartner || isError || !data) return null;

  const s = data.summary;
  let text: string;
  let tone = 'text-fg';
  if (!s.has_data) {
    text = t('partsTask.summary.noData');
    tone = 'text-subtle';
  } else if (s.abnormal_count === 0) {
    text = t('partsTask.summary.allOk');
  } else {
    text = s.abnormal.map((a) => `${component(a.component)}: ${value(a.component, a.value)}`).join(' · ');
    tone = 'text-danger-fg';
  }

  const params = new URLSearchParams(location.search);
  params.set('tab', 'parts');

  return (
    <Link
      to={{ pathname: location.pathname, search: `?${params.toString()}` }}
      className="border border-line rounded-md px-4 py-2.5 flex items-center gap-2 text-sm no-underline hover:bg-surface-hover transition-colors"
      data-testid="mdm-parts-summary"
    >
      <Cpu size={14} className="text-subtle shrink-0" />
      <span className="text-subtle shrink-0">{t('partsTask.summary.label')}</span>
      <span className={`min-w-0 truncate ${tone}`}>{text}</span>
      {s.open_task_count > 0 && (
        <span className="text-warning-fg font-medium shrink-0">· {t('partsTask.summary.openTasks', { n: s.open_task_count })}</span>
      )}
      <ChevronRight size={14} className="ml-auto text-subtle shrink-0" />
    </Link>
  );
}
