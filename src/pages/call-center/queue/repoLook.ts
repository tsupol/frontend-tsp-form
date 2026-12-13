import { Scale, Truck, Undo2 } from 'lucide-react';
import type { RepoState } from './queueApi';
import type { DunningZone } from '../../../components/dunningZone/DunningZoneIcon';

/** Where a customer stands with the repo team (mig 1681 `repo_state`), shown over the head
 *  without a click: with the repo team · sent back by them · with legal. NONE draws nothing.
 *  The colours of "with repo" / "with legal" are the repo / legal mark's (violet / blue, WO 1988
 *  §2b), so the tag's end line matches the mark drawn beside it. */
export const REPO_LOOK: Record<Exclude<RepoState, 'NONE'>, { color: string; Icon: typeof Truck }> = {
  WITH_REPO: { color: '#7c3aed', Icon: Truck },
  // The colour of the "ทีมยึดส่งกลับ" lane.
  RETURNED: { color: '#be185d', Icon: Undo2 },
  WITH_LEGAL: { color: '#1d4ed8', Icon: Scale },
};

/** The repo / legal mark each state is drawn with (RETURNED has none: back with the collectors). */
export const REPO_ZONE: Partial<Record<RepoState, DunningZone>> = {
  WITH_REPO: 'WAIT_FOR_REPO',
  WITH_LEGAL: 'WAIT_FOR_LEGAL',
};
