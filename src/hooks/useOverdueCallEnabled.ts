// Does this session see "โทรแจ้งค้างชำระ" (nnf-extra/overdue-call)? The switches come with the login's
// `features` like MDM's, but the other way round: these two are off by default, so a missing key
// hides (UI 189 §2). Nothing to do with MDM: a company without MDM still sees it. A deal-partner
// shop never does. Menu visibility only; the page itself asks the backend.

import { useAuth } from '../contexts/AuthContext';

export function useOverdueCallEnabled(): boolean {
  const { user, isDealPartner } = useAuth();
  return !isDealPartner && user?.features?.OVERDUE_CALL === true && user.features.VOICE_CALL === true;
}
