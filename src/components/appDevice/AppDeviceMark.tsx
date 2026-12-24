// Which phone a customer's NNF App message, slip or photo came from, as a small shield read from
// `app_device_result` + `app_device_asset` on the row (v_branch_chat_messages ·
// v_payment_submissions · v_contract_photo_points). WO 2026-12-24 app_device_shield; the data is
// WO 2053 / 2058.
//
// Rules of the work order, all on purpose:
//   - staff only need "verified" at a glance; the words are in the hint, or beside the shield
//     where the caller asks for them (`showLabel`).
//   - NOT_PROVEN (old app, contract phone not stamped yet) draws NOTHING, like null and a code
//     this screen doesn't know. It is never "another phone".
//   - NOT_CONTRACT_DEVICE is grey, never red or "suspicious": a co-lessee on their own phone is
//     normal.
//   - only the two "one of our phones, but not this contract's" results warn, and name the phone.
//     The code is a link to the asset (mig 2058); without `assetId` it is plain text.

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PopOver, Tooltip } from 'tsp-form';
import { ShieldAlert, ShieldCheck, ShieldMinus, type LucideIcon } from 'lucide-react';
import { formatEntityCode } from '../../lib/format';
import { EntityCodeLink } from '../EntityCodeLink';

type DrawnResult = 'CONTRACT_DEVICE' | 'OTHER_CONTRACT_DEVICE' | 'OUR_DEVICE_NO_CONTRACT' | 'NOT_CONTRACT_DEVICE';

interface Look {
  Icon: LucideIcon;
  /** Lucide draws the shield first and the sign on top: fill the first path, contrast the rest. */
  shield: string;
  label: string;
  namesAsset: boolean;
}

const OUR_OTHER_PHONE: Look = {
  Icon: ShieldAlert,
  shield: 'text-warning [&>path:first-child]:fill-current [&>path:not(:first-child)]:stroke-warning-contrast',
  label: 'text-warning-fg',
  namesAsset: true,
};

const LOOK: Record<DrawnResult, Look> = {
  CONTRACT_DEVICE: {
    Icon: ShieldCheck,
    shield: 'text-success [&>path:first-child]:fill-current [&>path:not(:first-child)]:stroke-success-contrast',
    label: 'text-success-fg',
    namesAsset: false,
  },
  OTHER_CONTRACT_DEVICE: OUR_OTHER_PHONE,
  OUR_DEVICE_NO_CONTRACT: OUR_OTHER_PHONE,
  NOT_CONTRACT_DEVICE: { Icon: ShieldMinus, shield: 'text-subtle', label: 'text-subtle', namesAsset: false },
};

/** Whether this result draws anything at all. */
export function hasAppDeviceMark(result: string | null | undefined): result is DrawnResult {
  return result != null && Object.prototype.hasOwnProperty.call(LOOK, result);
}

interface AppDeviceMarkProps {
  result: string | null | undefined;
  asset: string | null | undefined;
  /** Opens the asset from its code. null/undefined = plain text. */
  assetId: number | null | undefined;
  /** Shield size in px: 14 in a line of text, 16 on a photo, 18 on a slip. */
  size?: number;
  /** Also write the result (and the phone's code) after the shield. */
  showLabel?: boolean;
  /** On a picture: a disc behind the shield keeps it readable on any photo. */
  onImage?: boolean;
  className?: string;
}

export function AppDeviceMark({ result, asset, assetId, size = 14, showLabel = false, onImage = false, className }: AppDeviceMarkProps) {
  const { t } = useTranslation();
  // A tooltip needs a mouse; a tap opens the same words and they stay until a tap elsewhere.
  const [open, setOpen] = useState(false);
  if (!hasAppDeviceMark(result)) return null;
  const { Icon, shield } = LOOK[result];
  const label = t(`appDevice.result.${result}`);
  const hint = asset ? `${label} · ${formatEntityCode(asset)}` : label;

  const mark = (
    <PopOver
      isOpen={open}
      onClose={() => setOpen(false)}
      placement="top"
      align="center"
      triggerClassName="inline-flex"
      trigger={
        <Tooltip content={hint} disabled={open}>
          <button
            type="button"
            aria-label={hint}
            className={`flex shrink-0 rounded-full border-none cursor-help focus-visible:outline-2 focus-visible:outline-primary ${onImage ? 'bg-bg p-0.5' : 'bg-transparent p-0'}`}
            // It sits inside clickable rows and draggable photos: neither may react to it.
            onClick={(e) => { e.stopPropagation(); setOpen(o => !o); }}
            onPointerDown={onImage ? (e) => e.stopPropagation() : undefined}
            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); }}
            data-testid="app-device-mark"
            data-result={result}
          >
            <Icon size={size} className={shield} aria-hidden />
          </button>
        </Tooltip>
      }
    >
      <div className="px-3 py-2 text-xs" onClick={(e) => e.stopPropagation()}>{hint}</div>
    </PopOver>
  );

  if (!showLabel) return className ? <span className={`inline-flex ${className}`}>{mark}</span> : mark;
  return (
    <span className={`inline-flex items-center gap-1.5 ${className ?? ''}`}>
      {mark}
      <AppDeviceLabel result={result} asset={asset} assetId={assetId} />
    </span>
  );
}

/** The result in words, in the shield's colour, with the phone's code when it is one of ours elsewhere. */
export function AppDeviceLabel({ result, asset, assetId }: Pick<AppDeviceMarkProps, 'result' | 'asset' | 'assetId'>) {
  const { t } = useTranslation();
  if (!hasAppDeviceMark(result)) return null;
  const look = LOOK[result];
  return (
    <span className="inline-flex items-baseline flex-wrap gap-x-1.5 text-xs" data-testid="app-device-label" data-result={result}>
      <span className={look.label}>{t(`appDevice.result.${result}`)}</span>
      {look.namesAsset && asset && (
        <EntityCodeLink
          to={assetId != null ? `/admin/inventory/assets/${assetId}` : null}
          code={asset}
          stopPropagation
        />
      )}
    </span>
  );
}
