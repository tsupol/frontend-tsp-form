// One device as one block the eye takes in at once: colour dot + product name,
// then its serial and IMEI, each behind a small type label (the asset panel's
// identifier look: grey xs Badge + mono value). Bordered, so a modal header's sub
// line reads "this device" instead of a run of words and numbers (Ton 2026-12-16).
//
// Sits at the top of a modal's body; the header keeps only the record's code
// (ModalSubjectTitle).
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import { Badge, IconText } from 'tsp-form';
import { ColorSwatch } from './ColorAutocomplete';
import { modalLinkTargetRef } from '../lib/modalLinkTarget';

export function DeviceIdentity({ name, to, colorHex, colorName, serial, imei, size = 'sm', children }: {
  name: string | null | undefined;
  /** The device's own page (its asset); the name becomes a link, as in the repair panel. */
  to?: string | null;
  colorHex?: string | null;
  colorName?: string | null;
  serial?: string | null;
  imei?: string | null;
  /** Text size of the name and the numbers. `xs` in a detail panel, where the
   *  long product name and IMEI must not outweigh the record's key values. */
  size?: 'sm' | 'xs';
  /** The device's state badges (stock bucket, owner) — a last line inside the
   *  border, so the block still reads as one device (Ton 2026-12-16). */
  children?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const ids = [
    serial ? { type: 'SERIAL_NO', value: serial } : null,
    imei ? { type: 'IMEI', value: imei } : null,
  ].filter((x): x is { type: string; value: string } => x != null);
  if (!name && ids.length === 0) return null;
  const hasColor = !!(colorHex || colorName);

  // Name on its own line, the serial and IMEI on the next: on one line they ran out
  // of room in a 30rem modal and the IMEI wrapped alone under the name.
  return (
    // Full width with room around and between the lines (Ton 2026-12-16: the tight,
    // shrink-to-fit box read as cramped).
    <div className={`flex w-full flex-col gap-2 px-3 py-2.5 rounded-md border border-line ${size === 'xs' ? 'text-xs' : 'text-sm'} text-fg font-normal min-w-0`}>
      {name && (
        // The dot inside the text, on its baseline: it covers the capital letter
        // exactly (ColorSwatch `cap`), where an IconText start icon centred it on the line.
        <IconText truncate className="min-w-0 max-w-full">
          {hasColor && <ColorSwatch size="cap" hex={colorHex ?? null} title={colorName ?? undefined} />}
          {to ? (
            <Link to={to} ref={modalLinkTargetRef} className="text-primary-fg no-underline hover:underline">
              <IconText endIcon={<ExternalLink />} className="align-baseline">{name}</IconText>
            </Link>
          ) : name}
        </IconText>
      )}
      {ids.length > 0 && (
        <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1.5">
          {ids.map(id => (
            // Centred, not baseline: on the baseline the badge's box hung 1.4px below the
            // value's capitals; centred it is 0.35px off (measured 2026-12-16).
            <span key={id.type} className="inline-flex items-center gap-2 whitespace-nowrap">
              <Badge size="xs" color="default">{t(`asset.idType.${id.type}`, { defaultValue: id.type })}</Badge>
              <span className="font-mono">{id.value}</span>
            </span>
          ))}
        </div>
      )}
      {children && <div className="flex flex-wrap items-center gap-1.5">{children}</div>}
    </div>
  );
}
