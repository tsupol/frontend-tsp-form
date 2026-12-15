// Which section's sub-nav frames the shop device returns page.
//
// The page has two doors (NOTICE 2026-12-15 2026/2027): the deal-partner group
// (fund finance, PARTNER.PAYOUT_APPROVE) and the repo/legal menu (the fund's
// repo team, `inFundRepoPool`). Someone who only came through the repo menu
// stays inside that section's rail; anyone with the deal-partner door keeps the
// deal-partner rail, as before. While permissions load, the deal-partner layout
// stands in (its rail hides itself until it has items).

import { type ReactNode } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useMyPermissions } from '../../hooks/useMyPermissions';
import { DealPartnerLayout } from '../fund-bills/DealPartnerLayout';
import { RepoLayout } from '../repo/RepoLayout';

export function PartnerReturnsSectionLayout({ children }: { children: ReactNode }) {
  const { isFundCompany, inFundRepoPool } = useAuth();
  const { hasPermission, isLoading } = useMyPermissions();
  const dealPartnerDoor = isFundCompany && hasPermission('PARTNER.PAYOUT_APPROVE');
  if (!isLoading && !dealPartnerDoor && inFundRepoPool) {
    return <RepoLayout>{children}</RepoLayout>;
  }
  return <DealPartnerLayout>{children}</DealPartnerLayout>;
}
