// UI 185 / WO 2034 — the home pin beside a contract (contract header, chat list row, chat room
// header). Drawn only when the row's `home_known` is true; nothing at all when false.
//
// Owner's rules (UI 185 §1, §3), all on purpose:
//   - no words anywhere: no tooltip, no "home is known" line, no criteria. The icon says it by
//     itself, and how the system knows is know-how.
//   - tap → ask fn_contract_home_card. can_view_location true → the contract's location window
//     opens at once. false (or an error) → nothing. (A card with one "ดูตำแหน่ง" button between
//     the two was dropped, Ton 2026-12-22: the tap already says "show me where".)
//   - never call fn_mdm_device_locations to decide: it logs a location view every time. The
//     view is logged only when the location window itself opens.
//   - staff only: partner and customer views don't carry `home_known`, and a deal partner
//     never gets it drawn even if one did.

import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Button, IconText } from 'tsp-form';
import { apiClient } from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { DeviceLocationDialog } from '../deviceLocation/DeviceLocationDialog';
import type { IconSize } from '../paySignal/iconGrid';
import { HomePinIcon } from './HomePinIcon';

interface HomeCard {
  contract_id: number;
  home_known: boolean;
  can_view_location: boolean;
}

/** What stops clicks from the card and the location window (they portal, but React
 *  bubbles through the tree) from reaching a clickable row around the pin, e.g. a chat
 *  list row. Keys are left alone: stopping them kept Escape from the card and the window
 *  (measured); the chat row already ignores keys that aren't its own. */
const stop = (e: React.MouseEvent) => e.stopPropagation();

export function HomePin({ contractId, known, size = 16, children, className }: {
  contractId: number | null | undefined;
  /** The row's `home_known` (v_contract_detail · v_branch_chat_list · v_contracts). */
  known: boolean | null | undefined;
  /** 16 beside 14px text (chat) and in the contract header (Ton 2026-12-17: 20 was too big there) — iconGrid.ts. */
  size?: IconSize;
  /** The customer's name. Given: the pin is the name's end icon (IconText), so it sits
   *  beside the name like any icon beside its text (Ton 2026-12-16: as a separate ghost
   *  button it stood 14px off the name). Not given: the pin is its own slot, the same
   *  button as the pay signal it follows (contract header). */
  children?: ReactNode;
  /** The name's text classes (size, weight), when children is given. */
  className?: string;
}) {
  const { t } = useTranslation();
  const { isDealPartner } = useAuth();
  const queryClient = useQueryClient();
  const [mapOpen, setMapOpen] = useState(false);
  // Mounted from the first open on: a chat list draws a pin on many rows, and each window
  // carries its own reads. Kept mounted after, so it closes with its animation.
  const [mapMounted, setMapMounted] = useState(false);
  const show = known === true && contractId != null && !isDealPartner;
  const withName = children !== undefined;

  if (!show) {
    return withName ? <IconText truncate className={className}>{children}</IconText> : null;
  }

  // Asked on tap only, never per row of a list (UI 185 §2).
  const onTap = async () => {
    try {
      const card = await queryClient.fetchQuery({
        queryKey: ['contractHomeCard', contractId],
        queryFn: () => apiClient.rpc<HomeCard>('fn_contract_home_card', { p_contract_id: contractId }),
        staleTime: 60_000,
      });
      if (card.can_view_location === true) { setMapMounted(true); setMapOpen(true); }
    } catch {
      // NOT_AUTHENTICATED / NOT_FOUND.CONTRACT (outside the user's scope): show nothing (§2).
    }
  };

  const trigger = withName ? (
    // The pin keeps the 16 of the icon grid (not 1em = 14px) and full opacity: IconText dims a
    // clickable icon to 0.6, which turned the green grey.
    <IconText
      truncate
      className={`${className ?? ''} [--icon-text-icon-size:16px] [--icon-text-btn-opacity:1]`}
      endIcon={<HomePinIcon size={size} className="text-success-fg" />}
      onEndIconClick={() => void onTap()}
      endIconLabel={t('homePin.viewLocation')}
      data-testid="home-pin"
    >
      {children}
    </IconText>
  ) : (
    // The glyph is the button's child, not startIcon: the icon slot forces 12px at size xs,
    // and this glyph keeps its own 16/20 — the same button the pay signal beside it uses.
    <span className="inline-flex shrink-0" onClick={stop}>
      <Button
        variant="ghost"
        size="xs"
        className="px-1 text-success-fg"
        aria-label={t('homePin.viewLocation')}
        data-testid="home-pin"
        onClick={onTap}
      >
        <HomePinIcon size={size} />
      </Button>
    </span>
  );

  return (
    <>
      {/* flex: as a block on a text line the trigger sat 4px taller than it, and the chat list row
          grew 2px against its neighbours (measured). min-w-0: the name inside still truncates.
          Button mode never shrinks: as min-w-0 the contract header squeezed the 30px button to
          25px, so the glyph lost its right padding (measured, Ton 2026-12-16). */}
      <div className={children ? 'flex min-w-0' : 'flex shrink-0'}>{trigger}</div>
      {mapMounted && (
        <span className="contents" onClick={stop}>
          <DeviceLocationDialog open={mapOpen} target={{ contractId }} onClose={() => setMapOpen(false)} />
        </span>
      )}
    </>
  );
}
