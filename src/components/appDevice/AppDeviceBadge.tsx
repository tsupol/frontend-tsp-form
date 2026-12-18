// WO 2053 (UI_FEEDBACK/2026-12-17_IMPLEMENT_app_device_badge_2053.md): which phone a customer's
// NNF App message, slip or photo came from, read from `app_device_result` + `app_device_asset`
// on the row (v_branch_chat_messages · v_payment_submissions · v_contract_photo_points).
//
// Rules of the work order, all on purpose:
//   - only the 5 known codes draw. null, or a code this screen doesn't know yet, draws nothing.
//   - NOT_PROVEN (old app, contract phone not stamped yet) is never "another phone": faint grey.
//   - NOT_CONTRACT_DEVICE is grey, never red or "suspicious": a co-lessee on their own phone is
//     normal. Callers show the sender's name and role beside it.
//   - only the two "one of our phones, but not this contract's" codes warn, with the asset code.
//
// The asset code stands beside the badge, not inside it (Ton 2026-12-19): the badge is the
// status, the code is a link like any other code, and "not in a contract · AT-…" in one badge
// read as a contract code. WO 2026-12-18 (mig 2058): it opens the asset's page with
// `app_device_asset_id`; without one it is plain text.

import { useTranslation } from 'react-i18next';
import { Badge } from 'tsp-form';
import { Smartphone } from 'lucide-react';
import { EntityCodeLink } from '../EntityCodeLink';

export type AppDeviceResult =
  | 'CONTRACT_DEVICE'
  | 'OTHER_CONTRACT_DEVICE'
  | 'OUR_DEVICE_NO_CONTRACT'
  | 'NOT_CONTRACT_DEVICE'
  | 'NOT_PROVEN';

/** The columns every row that can carry the badge has. */
export interface AppDeviceFields {
  app_device_result?: AppDeviceResult | string | null;
  app_device_asset?: string | null;
  app_device_asset_id?: number | null;
}

const TONE: Record<AppDeviceResult, { color: 'success' | 'warning' | 'default'; variant: 'solid' | 'outline' }> = {
  CONTRACT_DEVICE: { color: 'success', variant: 'solid' },
  OTHER_CONTRACT_DEVICE: { color: 'warning', variant: 'solid' },
  OUR_DEVICE_NO_CONTRACT: { color: 'warning', variant: 'solid' },
  NOT_CONTRACT_DEVICE: { color: 'default', variant: 'solid' },
  NOT_PROVEN: { color: 'default', variant: 'outline' },
};

/** The codes that name the phone beside the badge: one of ours that isn't this contract's. */
const SHOWS_ASSET: ReadonlySet<string> = new Set(['OTHER_CONTRACT_DEVICE', 'OUR_DEVICE_NO_CONTRACT']);

export function isKnownAppDevice(result: string | null | undefined): result is AppDeviceResult {
  return result != null && Object.prototype.hasOwnProperty.call(TONE, result);
}

export function AppDeviceBadge({ result, asset, assetId, className }: {
  result: string | null | undefined;
  asset: string | null | undefined;
  /** Opens the asset from its code. null/undefined = plain text. */
  assetId: number | null | undefined;
  className?: string;
}) {
  const { t } = useTranslation();
  if (!isKnownAppDevice(result)) return null;
  const tone = TONE[result];
  const code = SHOWS_ASSET.has(result) ? asset : null;
  return (
    <span className={`inline-flex items-baseline flex-wrap gap-x-1.5 gap-y-0.5 ${className ?? ''}`}>
      <Badge
        size="xs"
        color={tone.color}
        variant={tone.variant}
        startIcon={<Smartphone />}
        data-testid="app-device-badge"
        data-result={result}
      >
        {t(`appDevice.result.${result}`)}
      </Badge>
      {code && (
        <span className="text-xs" data-testid="app-device-asset">
          <EntityCodeLink
            to={assetId != null ? `/admin/inventory/assets/${assetId}` : null}
            code={code}
            stopPropagation
          />
        </span>
      )}
    </span>
  );
}
