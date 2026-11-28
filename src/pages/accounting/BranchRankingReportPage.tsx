// รายงาน "อันดับสาขา" (IMPLEMENT 2026-11-28 report_branch_ranking_1801) — the same two
// rankings as the Simulation's [อันดับ] window, as a report page.
//
// A holding user picks a company first: without p_company_id the RPC mixes every company
// of the holding and numbers the ranks across all of them (§3.2). Company users see their
// own company; a branch user gets one row with no rank (the RPC decides, never role_code).

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { MobileHeader, Select } from 'tsp-form';
import { ArrowRightFromLine, Building2 } from 'lucide-react';
import { apiClient } from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { BranchRanking } from '../../components/BranchRanking';

interface Company { id: number; name: string }

export function BranchRankingReportPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const isHoldingScope = !user?.company_id && !user?.branch_id;

  const [companyId, setCompanyId] = useState<string>('');

  const { data: companies = [] } = useQuery({
    queryKey: ['companies-active'],
    queryFn: () => apiClient.get<Company[]>('/v_companies?select=id,name&order=name'),
    enabled: isHoldingScope,
  });

  const picked = companies.find(c => String(c.id) === companyId) ?? null;
  // The total row's name: the picked company, or the user's own.
  const companyName = isHoldingScope ? picked?.name ?? '' : user?.company_name ?? '';

  // Not clearable: the ranking needs a company (a holding answer without one mixes them all).
  const companyPicker = isHoldingScope && (
    <div className="w-64 max-w-full">
      <Select
        options={companies.map(c => ({ value: String(c.id), label: c.name }))}
        value={companyId || null}
        onChange={(v) => setCompanyId((v as string) ?? '')}
        placeholder={t('branchRanking.pickCompany')}
        size="sm"
        showChevron
      />
    </div>
  );

  return (
    <div className="flex flex-col h-dvh">
      <MobileHeader className="mobile-header-bordered md:hidden">
        <div className="mobile-header-start">
          <button
            className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current"
            aria-label="Open menu"
            onClick={() => window.dispatchEvent(new CustomEvent('sidemenu:open'))}
          >
            <ArrowRightFromLine size={18} />
          </button>
        </div>
        <div className="mobile-header-title mobile-header-title-truncate">{t('branchRanking.title')}</div>
        <div className="mobile-header-end w-nav" />
      </MobileHeader>

      {/* Desktop: title + the holding's company picker. Mobile: the picker only (title is in the header). */}
      <div className={`flex-none px-4 py-2.5 border-b border-line flex flex-wrap items-center gap-3 ${companyPicker ? '' : 'max-md:hidden'}`}>
        <h1 className="heading-2 whitespace-nowrap max-md:hidden">{t('branchRanking.title')}</h1>
        {companyPicker}
      </div>

      <div className="flex-1 min-h-0 overflow-auto better-scroll p-4">
        <div className="max-w-4xl mx-auto">
          {isHoldingScope && !companyId ? (
            <div className="flex flex-col items-center justify-center gap-2 py-16 text-subtler">
              <Building2 size={28} strokeWidth={1.5} />
              <span className="text-sm">{t('branchRanking.pickCompanyFirst')}</span>
            </div>
          ) : (
            <BranchRanking companyId={isHoldingScope ? Number(companyId) : null} companyName={companyName} />
          )}
        </div>
      </div>
    </div>
  );
}
