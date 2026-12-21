// The repo / legal mark of a contract (WO 1988): WAIT_FOR_REPO = the running person (violet),
// WAIT_FOR_LEGAL = the court scales (blue). Drawn INSTEAD of the pay signal wherever a contract
// shows one, and beside the contract code on screens without a pay signal (chat, silent watch).
// The value is the backend's `dunning_status` only; every other value draws nothing.
// Staff only: a shop session never sees it (1988 §7).

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, PopOver, Tooltip } from 'tsp-form';
import { useAuth } from '../../contexts/AuthContext';
import { formatDateTime } from '../../lib/format';
import { DunningZoneIcon, isDunningZone } from './DunningZoneIcon';
import type { IconSize } from '../paySignal/iconGrid';

/** The three keys every endpoint with the mark sends (1988 §3); `_at` / `_reason` only on some. */
export interface DunningZoneFields {
  dunning_status?: string | null;
  dunning_status_at?: string | null;
  dunning_status_reason?: string | null;
}

/** "รอทีมยึด ตั้งแต่ … — reason" (1988 §3) — or just the status name when the row has no date. */
export function useDunningZoneText() {
  const { t, i18n } = useTranslation();
  return (f: DunningZoneFields): string => {
    const status = t(`dunningZone.${f.dunning_status}`, { defaultValue: f.dunning_status ?? '' });
    if (!f.dunning_status_at) return status;
    const at = formatDateTime(f.dunning_status_at, i18n.language, false);
    return f.dunning_status_reason
      ? t('dunningZone.sinceReason', { status, at, reason: f.dunning_status_reason })
      : t('dunningZone.since', { status, at });
  };
}

export function DunningZoneMark({ row, size = 16, interactive = false, padded = false, nameShown = false }: {
  row: DunningZoneFields;
  size?: IconSize;
  /** In the pay signal's slot (PaySignal): a plain icon as wide as that ghost button, so the
   *  text after it stays put. Not a button: the card it opened only said the
   *  status name again (Ton 2026-12-22). */
  padded?: boolean;
  /** The screen already shows the status name (a badge in the same row): no tooltip unless it
   *  says more than the name (the date / reason), so the name isn't repeated on hover. */
  nameShown?: boolean;
  /** In the pay signal's slot where that one is a button: the same ghost Button (icon as a child,
   *  as PaySignal does: startIcon would be resized to 12px by the xs button's CSS), so the slot is
   *  as wide and the text after it doesn't move (Ton 2026-12-13). A tap shows the sentence (iPad). */
  interactive?: boolean;
}) {
  const { t } = useTranslation();
  const { isDealPartner } = useAuth();
  const text = useDunningZoneText();
  const [open, setOpen] = useState(false);
  if (isDealPartner || !isDunningZone(row.dunning_status)) return null;
  const sentence = text(row);
  if (interactive) {
    return (
      <span className="inline-flex shrink-0" onClick={(e) => e.stopPropagation()}>
        <PopOver
          isOpen={open}
          onClose={() => setOpen(false)}
          placement="bottom"
          align="start"
          maxWidth="22rem"
          // flex on both wrappers: as blocks they held the button on a text line, which put
          // this icon 0.6px lower than the home pin beside it (measured).
          triggerClassName="flex [&>.tooltip-trigger]:flex"
          trigger={
            <Tooltip content={sentence} disabled={open}>
              <Button
                variant="ghost"
                size="xs"
                className="px-1"
                aria-label={sentence}
                data-testid="dunning-zone"
                data-zone={row.dunning_status}
                onClick={() => setOpen(o => !o)}
              >
                <DunningZoneIcon status={row.dunning_status} size={size} />
              </Button>
            </Tooltip>
          }
        >
          {/* The pay signal card's shape (PaySignal.tsx): icon 24 + name, then the sentence. */}
          <div className="p-3 flex flex-col gap-2 text-sm" data-testid="dunning-zone-card">
            <div className="flex items-center gap-2">
              <DunningZoneIcon status={row.dunning_status} size={24} />
              <span className="font-semibold">{t(`dunningZone.${row.dunning_status}`)}</span>
            </div>
            <div>{sentence}</div>
          </div>
        </PopOver>
      </span>
    );
  }
  const mark = (
    <span
      // padded: the xs ghost button's own box (4px padding, its 1px clear border, its min height),
      // so a line holding this mark is as tall as one holding a pay signal (measured equal).
      className={`inline-flex shrink-0${padded ? ' items-center px-1 border border-transparent min-h-[var(--height-control-xs,1.375rem)]' : ''}`}
      role="img"
      aria-label={sentence}
      data-testid="dunning-zone"
      data-zone={row.dunning_status}
    >
      <DunningZoneIcon status={row.dunning_status} size={size} />
    </span>
  );
  if (nameShown && !row.dunning_status_at) return mark;
  // padded: flex around the Tooltip's trigger too. In a flex row that trigger turns block and
  // put the icon on a text line, 2.9px above the badges beside it (contract header, measured).
  if (padded) {
    return <span className="inline-flex shrink-0 [&>.tooltip-trigger]:flex"><Tooltip content={sentence}>{mark}</Tooltip></span>;
  }
  return <Tooltip content={sentence}>{mark}</Tooltip>;
}
