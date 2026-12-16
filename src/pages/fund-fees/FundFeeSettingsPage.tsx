// "ตั้งค่าค่าธรรมเนียม" — each fee item's rate and payee, and the fund's payee
// register (UI_SUMMARY/172 §4, work order 2026-11-26 fund_fees_balance_sheet จอ 3).
//
// Items are data (`items[]`, six today): which fields an item shows follows its
// own flags, and the % field is labelled with the base the backend names.
// `can_edit = false` is a read-only screen — no edit or add buttons at all.

import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageNav, PageNavPanel, MobileHeader, Badge, Button, DataTable } from 'tsp-form';
import { ArrowRightFromLine, Loader2, Pencil, Plus } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { BankAccountLine } from '../../components/BankAccountLine';
import { translateApiError } from '../../lib/apiErrors';
import { fmtCurrency } from '../../lib/format';
import { useFundFeeSettings } from './useFundFees';
import { FundFeeSettingModal } from './FundFeeSettingModal';
import { FundPayeeModal } from './FundPayeeModal';
import { formatFeeMonth, RETURN_SPREAD_KIND, type FeeSettingItem, type FeeSettingValue, type FundPayeeRow } from './fundFeesTypes';

export function FundFeeSettingsPage() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const companyId = user?.company_id ?? null;
  const { settings, isLoading, error } = useFundFeeSettings(companyId);

  const [editItem, setEditItem] = useState<FeeSettingItem | null>(null);
  const [payeeOpen, setPayeeOpen] = useState(false);
  const [editPayee, setEditPayee] = useState<FundPayeeRow | null>(null);

  const canEdit = settings?.can_edit ?? false;
  const formulaName = (code: string | null) =>
    settings?.formulas.find(f => f.code === code)?.name_th ?? code ?? '—';

  /** The values an item uses, as a line of text. */
  const valueLine = (item: FeeSettingItem, v: FeeSettingValue) => {
    const parts: string[] = [];
    if (item.uses_per_contract) parts.push(t('fundFees.perContractValue', { amount: fmtCurrency(v.per_contract_open ?? 0) }));
    if (item.uses_collection_percent) {
      parts.push(t('fundFees.percentValue', { pct: v.collection_percent ?? 0, base: item.collection_base_name_th ?? '' }));
    }
    if (item.uses_formula) parts.push(formulaName(v.formula_code));
    return parts.join(' · ');
  };

  const payeeLine = (item: FeeSettingItem, v: FeeSettingValue | null) => {
    if (item.payee_party_type === 'COMPANY') return <span>{t('fundFees.payeeIsCompany')}</span>;
    if (!v?.payee_id) return <Badge size="xs" color="danger">{t('fundFees.payeeMissing')}</Badge>;
    return (
      <span>
        {v.payee_name}
        {v.payee_is_active === false && <> · <Badge size="xs" color="danger">{t('fundFees.payeeInactive')}</Badge></>}
      </span>
    );
  };

  const renderItem = (item: FeeSettingItem) => (
    <div className="px-3 py-2.5 flex items-start gap-3">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm font-medium">{item.name_th}</span>
          {!item.is_computed && <Badge size="xs" color="warning">{t('fundFees.notComputedYet')}</Badge>}
          {item.fee_kind === RETURN_SPREAD_KIND && <Badge size="xs" color="default">{t('fundFees.spreadFixed')}</Badge>}
        </div>
        {item.current ? (
          <>
            <div className="text-sm mt-0.5">{valueLine(item, item.current)}</div>
            <div className="text-xs text-subtle mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
              {payeeLine(item, item.current)}
              <span>{t('fundFees.since', { month: formatFeeMonth(item.current.effective_month, i18n.language) })}</span>
            </div>
          </>
        ) : (
          <div className="text-xs text-subtle mt-0.5">{t('fundFees.itemNotSet')}</div>
        )}
        {item.upcoming.map(u => (
          <div key={u.effective_month} className="text-xs text-subtle mt-1 flex flex-wrap items-center gap-x-2">
            <Badge size="xs" color="info">{t('fundFees.fromMonth', { month: formatFeeMonth(u.effective_month, i18n.language) })}</Badge>
            <span>{valueLine(item, u)}</span>
            {item.payee_party_type === 'VENDOR' && <span>{u.payee_name ?? t('fundFees.payeeNotSet')}</span>}
          </div>
        ))}
      </div>
      {/* The return spread is a formula (down − commission − insurance ± adjustment),
       *  not a rate anyone sets: read-only until BE locks it (2013). */}
      {canEdit && item.fee_kind !== RETURN_SPREAD_KIND && (
        <Button size="sm" variant="outline" startIcon={<Pencil />} onClick={() => setEditItem(item)}>
          {t('common.edit')}
        </Button>
      )}
    </div>
  );

  const payeeBadges = (p: FundPayeeRow) => (
    <>
      {p.in_use && <Badge size="xs" color="primary">{t('fundFees.payeeInUse')}</Badge>}
      {!p.is_active && <Badge size="xs" color="default">{t('common.inactive')}</Badge>}
    </>
  );

  const renderPayee = (p: FundPayeeRow) => (
    <div className="px-3 py-2.5 flex items-start gap-3">
      <div className="flex-1 min-w-0">
        {p.bank_name || p.account_no ? (
          // The payee's name heads the line; the bank account's own holder name
          // follows the number on line 2.
          <BankAccountLine
            account={{ bank_code: p.bank_code, bank_name: p.bank_name, account_name: p.name, account_number: p.account_no ?? undefined }}
            showWhere={false}
            badges={payeeBadges(p)}
            detail={p.account_name || undefined}
          />
        ) : (
          <>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-sm font-medium">{p.name}</span>
              {payeeBadges(p)}
            </div>
            <div className="text-xs text-subtle mt-0.5">{t('fundFees.noAccount')}</div>
          </>
        )}
        {p.note && <div className="text-xs text-subtler mt-0.5">{p.note}</div>}
      </div>
      {canEdit && (
        <Button size="sm" variant="outline" startIcon={<Pencil />} onClick={() => { setEditPayee(p); setPayeeOpen(true); }}>
          {t('common.edit')}
        </Button>
      )}
    </div>
  );

  return (
    <PageNav panels={['list']} className="h-dvh overflow-hidden">
      {({ isMobile }) => (
        <>
          {isMobile && (
            <MobileHeader className="mobile-header-bordered">
              <div className="mobile-header-start">
                <button
                  className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current"
                  aria-label={t('nav.openMenu', { defaultValue: 'Open menu' })}
                  onClick={() => window.dispatchEvent(new CustomEvent('sidemenu:open'))}
                >
                  <ArrowRightFromLine size={18} />
                </button>
              </div>
              <div className="mobile-header-title mobile-header-title-truncate">{t('fundFees.settingsTitle')}</div>
              <div className="mobile-header-end w-nav" />
            </MobileHeader>
          )}

          {!isMobile && (
            <div className="flex-none px-4 py-2.5 border-b border-line flex items-center gap-3">
              <h1 className="heading-2 shrink-0">{t('fundFees.settingsTitle')}</h1>
              {settings && !canEdit && <Badge size="sm" color="default">{t('fundFees.readOnly')}</Badge>}
              <span className="flex-1" />
              <Link to="/admin/fund-fees" className="text-sm text-primary-fg hover:underline">{t('fundFees.feesTitle')}</Link>
            </div>
          )}

          <div className={isMobile ? 'pagenav-panels' : 'flex flex-1 min-h-0'}>
            <PageNavPanel id="list" className="flex-1 min-w-0 min-h-0 overflow-auto better-scroll">
              <div className="max-w-4xl mx-auto p-4 flex flex-col gap-4">
                {isLoading && !settings && (
                  <div className="py-8 flex items-center justify-center text-subtler">
                    <Loader2 size={18} className="animate-spin mr-2" />{t('common.loading')}
                  </div>
                )}
                {error && !settings && (
                  <div className="alert alert-danger"><span>{translateApiError(error, t)}</span></div>
                )}

                {settings && (
                  <>
                    <section className="flex flex-col gap-2">
                      <div className="text-sm font-medium">{t('fundFees.itemsTitle')}</div>
                      <DataTable<FeeSettingItem>
                        outlined
                        data={settings.items}
                        renderRow={r => renderItem(r.original)}
                        noResults={<div className="p-6 text-center text-sm text-subtler">{t('fundFees.noItems')}</div>}
                      />
                    </section>

                    <section className="flex flex-col gap-2">
                      <div className="flex items-center gap-2 min-h-8">
                        <span className="text-sm font-medium flex-1">{t('fundFees.payeesTitle')}</span>
                        {canEdit && (
                          <Button size="sm" variant="outline" startIcon={<Plus />} onClick={() => { setEditPayee(null); setPayeeOpen(true); }}>
                            {t('fundFees.addPayee')}
                          </Button>
                        )}
                      </div>
                      <DataTable<FundPayeeRow>
                        outlined
                        data={settings.payees}
                        renderRow={r => renderPayee(r.original)}
                        noResults={<div className="p-6 text-center text-sm text-subtler">{t('fundFees.noPayees')}</div>}
                      />
                    </section>
                  </>
                )}
              </div>
            </PageNavPanel>
          </div>

          <FundFeeSettingModal
            open={editItem != null}
            companyId={companyId}
            item={editItem}
            payees={settings?.payees ?? []}
            formulas={settings?.formulas ?? []}
            onClose={() => setEditItem(null)}
          />
          <FundPayeeModal
            open={payeeOpen}
            companyId={companyId}
            payee={editPayee}
            onClose={() => setPayeeOpen(false)}
          />
        </>
      )}
    </PageNav>
  );
}
