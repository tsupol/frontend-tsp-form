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

import { useTranslation } from 'react-i18next';
import { Badge } from 'tsp-form';
import { Smartphone } from 'lucide-react';

export type AppDeviceResult =
  | 'CONTRACT_DEVICE'
  | 'OTHER_CONTRACT_DEVICE'
  | 'OUR_DEVICE_NO_CONTRACT'
  | 'NOT_CONTRACT_DEVICE'
  | 'NOT_PROVEN';

/** The two columns every row that can carry the badge has. */
export interface AppDeviceFields {
  app_device_result?: AppDeviceResult | string | null;
  app_device_asset?: string | null;
}

const TONE: Record<AppDeviceResult, { color: 'success' | 'warning' | 'default'; variant: 'solid' | 'outline' }> = {
  CONTRACT_DEVICE: { color: 'success', variant: 'solid' },
  OTHER_CONTRACT_DEVICE: { color: 'warning', variant: 'solid' },
  OUR_DEVICE_NO_CONTRACT: { color: 'warning', variant: 'solid' },
  NOT_CONTRACT_DEVICE: { color: 'default', variant: 'solid' },
  NOT_PROVEN: { color: 'default', variant: 'outline' },
};

export function isKnownAppDevice(result: string | null | undefined): result is AppDeviceResult {
  return result != null && Object.prototype.hasOwnProperty.call(TONE, result);
}

export function AppDeviceBadge({ result, asset, className }: {
  result: string | null | undefined;
  asset: string | null | undefined;
  className?: string;
}) {
  const { t } = useTranslation();
  if (!isKnownAppDevice(result)) return null;
  const tone = TONE[result];
  return (
    <Badge
      size="xs"
      color={tone.color}
      variant={tone.variant}
      startIcon={<Smartphone />}
      className={className}
      data-testid="app-device-badge"
      data-result={result}
    >
      {t(`appDevice.result.${result}`, { asset: asset ?? '' })}
    </Badge>
  );
}
