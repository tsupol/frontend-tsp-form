// Which ABM the device came from (IMPLEMENT 2026-12-22, nnf-mdm 606/607), on top
// of the "ถอดออก & รหัสปลดล็อก" sub-tab: staff read it to know which ABM to open
// to turn off Activation Lock and release the device. The name is the point;
// "still on the list" and the check time are extra.
//
// ⛔ LEFT_LIST is not "done": Apple doesn't say whether the device was released or
//    only moved to another server, so staff still have to look in that ABM. No
//    check mark, no green, never "released", and the name stays.
// ⛔ abm_checked_at null = no time shown. Never put another time in its place.

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { DateTime } from '../../../components/DateTime';
import { RelativeDateTime } from './RelativeDateTime';
import type { AssetMdmStatus } from './mdmApi';

type AbmFields = Pick<AssetMdmStatus, 'abm_name' | 'abm_status_code' | 'abm_left_at' | 'abm_checked_at'>;

export function MdmAbmLine({ status }: { status: AbmFields }) {
  const { t } = useTranslation();
  const { abm_name: name, abm_status_code: code, abm_left_at: leftAt, abm_checked_at: checkedAt } = status;

  // The partner shop view doesn't carry the fields.
  if (name === undefined) return null;

  let detail: ReactNode = null;
  switch (code) {
    case null:
    case undefined:
      break;
    // Without a name the line already says "not on any ABM list".
    case 'IN_ABM':
      if (name) detail = t('asset.mdm.abm.inAbm');
      break;
    case 'NOT_SEEN':
      if (name) detail = t('asset.mdm.abm.notSeen');
      break;
    case 'LEFT_LIST':
      if (name) {
        detail = (
          <>
            {t('asset.mdm.abm.leftList')}
            {leftAt && <> (<DateTime value={leftAt} showTime={false} className="text-fg" />)</>}
          </>
        );
      }
      break;
    // A code this file doesn't know is shown as is, never hidden.
    default:
      detail = code;
  }

  return (
    <div className="border border-line rounded-md px-4 py-3 flex flex-col gap-0.5" data-testid="mdm-abm-line">
      <div className="text-sm text-subtle">
        {name
          ? <>{t('asset.mdm.abm.label')} <span className="text-lg font-semibold text-fg">{name}</span></>
          // No status = no serial to look up (2026-12-23 REPLY): "not found" would claim a search was made.
          : <span className="text-fg">{t(code === null ? 'asset.mdm.abm.noSerial' : 'asset.mdm.abm.noName')}</span>}
        {detail && <> · {detail}</>}
      </div>
      {checkedAt && (
        <div className="text-xs text-subtle">
          {t('asset.mdm.abm.checkedAt')} <span className="text-fg"><RelativeDateTime value={checkedAt} relClassName="" /></span>
        </div>
      )}
    </div>
  );
}
