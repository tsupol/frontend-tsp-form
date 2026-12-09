// "ฐานะเงินสด" — how much the fund has in its own bank accounts, against its target.
//
// The first screen of the fund's money (doc 155 §2, owner 10-30): one figure —
// the total across the fund's company accounts — then whether that is above or
// below the target, then each account, each opening its passbook. The figures
// people act on sit beside it: top up when below, take the surplus out when
// above, both from the backend's own over/under figure.
//
// ⛔ This total is only what went through a bank. The money book ("สมุดเงิน")
// counts every movement, including the company's commission recorded without a
// transfer, so the two never match and must never be added together.
//
// A shop's instalment account that is not one of the fund's own accounts is
// shown apart and is not part of the target. Money that went through a bank with
// no account named is not in any account at all — the screen says how much.

import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageNav, PageNavPanel, MobileHeader, Badge, Button } from 'tsp-form';
import {
  ArrowDownCircle, ArrowRightFromLine, ArrowRightLeft, ArrowUpCircle, ChevronRight, Landmark, Receipt, Target,
} from 'lucide-react';
import { DateTime } from '../../components/DateTime';
import { BankAccountLine } from '../../components/BankAccountLine';
import { useBankNames } from '../../hooks/useBankNames';
import { useAuth } from '../../contexts/AuthContext';
import { useMyPermissions } from '../../hooks/useMyPermissions';
import { fmtCurrency } from '../../lib/format';
import { useFundBookOverview } from '../fund-book/useFundBook';
import { FundMovementModal } from '../fund-book/FundMovementModal';
import type { FundMovementPurpose } from '../fund-book/fundBookTypes';
import { FundCashTargetModal } from './FundCashTargetModal';
import { useFundPosition } from '../fund-fees/useFundFees';
import { FundCashOwedSummary } from '../fund-fees/FundCashOwedSummary';
import { FundSmsBalanceCard } from './FundSmsBalanceCard';
import { useCashTargetLog, useFundCashPosition, type FundCashPosition } from './useFundCash';
import { FundTransferModal } from './FundTransferModal';
import { FundBankItemModal } from './FundBankItemModal';
import { roleName, useFundAccountRoleRefs, useFundAccountRoles, type FundAccountRole } from './fundTransfer';

type CashRow = FundCashPosition['accounts'][number];
interface CashSection {
  key: string;
  header: { role: FundAccountRole | null; title: string; total: number | null; branchCount: number } | null;
  rows: CashRow[];
}

export function FundCashPositionPage() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const { hasPermission } = useMyPermissions();
  const companyId = user?.company_id ?? null;

  const { position, isLoading } = useFundCashPosition(companyId);
  const targetLog = useCashTargetLog(companyId);
  // The movement window needs both books for its withdrawal ceiling.
  const { overview } = useFundBookOverview(companyId);

  const [targetOpen, setTargetOpen] = useState(false);
  const [movement, setMovement] = useState<FundMovementPurpose | null>(null);
  const [transferOpen, setTransferOpen] = useState(false);
  const [bankItemOpen, setBankItemOpen] = useState(false);

  const canSetTarget = hasPermission('FUND.CASH_TARGET_MANAGE');
  const canTopUp = hasPermission('FUND.TOPUP');
  const canWithdraw = hasPermission('FUND.WITHDRAW');
  const canSpend = hasPermission('FUND.EXPENSE');
  // Moving money between accounts and recording a bank fee/interest move the fund's
  // money: FUND.PAYOUT, given per person by the holding (mig 1927).
  const canTransfer = hasPermission('FUND.PAYOUT');

  // The bank by its code, from the bank list. The key is the backend's own and
  // turns into "KBANK:…" once codes are filled in (BE response 10-30), so it is
  // never shown; only an account still without a code falls back to the name
  // the key was built from.
  const bankNames = useBankNames();
  const bankOf = (a: { bank_code: string | null; account_key: string }) => {
    const n = bankNames(a.bank_code);
    return n.bank_name ? n : { bank_name: a.account_key.split(':')[0], bank_name_en: null };
  };

  // "ต้องเติม / เกินเป้า" and the cash total come from fn_fund_position — the
  // same source as the balance sheet, so the two never disagree.
  const { position: fundPos } = useFundPosition(companyId);
  const topup = fundPos?.topup ?? null;

  // Rows grouped by type. The groups and their totals are the backend's; an
  // account's type comes from the account list, since the rows here include
  // the zero-balance accounts that fn_fund_position leaves out.
  const roles = useFundAccountRoles(companyId);
  const roleRefs = useFundAccountRoleRefs();
  const groups = fundPos?.cash.groups ?? null;
  const roleOf = (id: number | null) => roles.find(r => r.id === id)?.fund_account_role ?? null;
  const sections: CashSection[] = (() => {
    const rows = position?.accounts ?? [];
    if (!groups) return [{ key: 'all', header: null, rows }];
    const out: CashSection[] = groups.map(g => ({
      key: g.fund_account_role ?? 'none',
      header: {
        role: g.fund_account_role,
        title: g.fund_account_role
          ? roleName(roleRefs, g.fund_account_role, i18n.language) ?? g.name_th ?? g.fund_account_role
          : t('fundTransfer.noType'),
        total: g.total,
        branchCount: g.branch_account_count,
      },
      rows: rows.filter(a => roleOf(a.bank_account_id) === g.fund_account_role),
    }));
    // An account with no type and no money has no group; it is still listed.
    const placed = new Set(out.flatMap(sec => sec.rows.map(a => a.bank_account_id)));
    const rest = rows.filter(a => !placed.has(a.bank_account_id));
    if (rest.length > 0) {
      const none = out.find(sec => sec.key === 'none');
      if (none) none.rows.push(...rest);
      else out.push({ key: 'none', header: { role: null, title: t('fundTransfer.noType'), total: null, branchCount: 0 }, rows: rest });
    }
    return out;
  })();

  const actions = (
    <>
      {canSetTarget && (
        <Button size="sm" variant="outline" startIcon={<Target size={14} />} onClick={() => setTargetOpen(true)}>
          {t('fundCash.setTarget')}
        </Button>
      )}
      {canTopUp && (
        <Button size="sm" variant="outline" startIcon={<ArrowDownCircle size={14} className="text-success" />} onClick={() => setMovement('CAPITAL_IN')}>
          {t('fundBook.movement_CAPITAL_IN')}
        </Button>
      )}
      {canWithdraw && (
        <Button size="sm" variant="outline" startIcon={<ArrowUpCircle size={14} className="text-warning" />} onClick={() => setMovement('CAPITAL_OUT')}>
          {t('fundBook.movement_CAPITAL_OUT')}
        </Button>
      )}
      {canSpend && (
        <Button size="sm" variant="outline" startIcon={<Receipt size={14} />} onClick={() => setMovement('EXPENSE')}>
          {t('fundBook.movement_EXPENSE')}
        </Button>
      )}
      {/* What the bank itself took or put in — finance's, the same right as โยกเงิน
       *  (work order 2026-11-28 fund_bank_fee_interest §3.1). Page-level: an account
       *  at 0 has no row here. */}
      {canTransfer && (
        <Button size="sm" variant="outline" startIcon={<Landmark size={14} />} onClick={() => setBankItemOpen(true)} data-testid="fund-bank-item-open">
          {t('fundBankItem.open')}
        </Button>
      )}
    </>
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
              <div className="mobile-header-title mobile-header-title-truncate">{t('fundCash.pageTitle')}</div>
              <div className="mobile-header-end w-nav" />
            </MobileHeader>
          )}

          {!isMobile && (
            <div className="flex-none px-4 py-2.5 border-b border-line flex items-center gap-3">
              <h1 className="heading-2 shrink-0">{t('fundCash.pageTitle')}</h1>
              <span className="text-sm text-subtle truncate">{position?.company_name}</span>
              <span className="flex-1" />
              {actions}
            </div>
          )}

          <div className={isMobile ? 'pagenav-panels' : 'flex flex-1 min-h-0'}>
            <PageNavPanel id="list" className="flex-1 min-w-0 min-h-0 overflow-auto better-scroll">
              <div className="max-w-3xl mx-auto p-4 flex flex-col gap-4">
                {isMobile && <div className="flex flex-wrap gap-2">{actions}</div>}

                {isLoading && !position && (
                  <div className="py-8 text-center text-subtler">{t('common.loading')}</div>
                )}
                {!isLoading && !position && (
                  <div className="py-8 text-center text-subtler">{t('fundCash.notAFund')}</div>
                )}

                {position && (
                  <>
                    {/* The one figure — every account added up, a shop's
                     *  instalment account included (it is the fund's money too) —
                     *  then the target, measured the one way the balance sheet
                     *  measures it: cash less what is owed (work order 2026-11-26
                     *  align §2). Both figures are fn_fund_position's own. */}
                    <div className="rounded-lg border border-line bg-surface px-4 py-3">
                      <div className="text-sm text-subtle">{t('fundCash.companyTotal')}</div>
                      <div className="text-3xl font-semibold tabular-nums mt-1">
                        {fundPos ? fmtCurrency(fundPos.cash.total) : '—'}
                      </div>
                      <div className="text-xs text-subtler mt-1">
                        {t('fundCash.accountCount', { count: fundPos?.cash.accounts?.length ?? position.company_account_count })}
                        {fundPos?.as_of && <> · {t('fundCash.asOf')} <DateTime value={fundPos.as_of} showTime /></>}
                      </div>

                      {topup && (
                        <>
                          <div className="mt-3 pt-3 border-t border-line flex flex-wrap items-center gap-x-4 gap-y-2">
                            <div>
                              <div className="text-xs text-subtle">{t('fundCash.target')}</div>
                              <div className="text-base font-medium tabular-nums">
                                {topup.target != null ? fmtCurrency(topup.target) : t('fundCash.noTarget')}
                              </div>
                            </div>
                            {topup.target_status === 'BELOW' && topup.need_topup != null && (
                              <div>
                                <div className="text-xs text-subtle">{t('fundCash.needTopupLabel')}</div>
                                <div className="text-base font-semibold tabular-nums text-warning-fg">
                                  {fmtCurrency(topup.need_topup)}
                                </div>
                              </div>
                            )}
                            {topup.target_status === 'ABOVE' && topup.can_withdraw_over_target != null && (
                              <div>
                                <div className="text-xs text-subtle">{t('fundCash.overTargetLabel')}</div>
                                <div className="text-base font-semibold tabular-nums text-success-fg">
                                  {fmtCurrency(topup.can_withdraw_over_target)}
                                </div>
                              </div>
                            )}
                          </div>
                          {topup.target_status !== 'NO_TARGET' && (
                            <div className="text-xs text-subtle mt-2">{t(`fundCash.topupHint_${topup.target_status}`)}</div>
                          )}
                          {topup.pending_items.length > 0 && (
                            <div className="flex flex-wrap gap-1 mt-2">
                              {topup.pending_items.map(p => (
                                <Badge key={p.fee_kind} size="sm" color="warning">
                                  {t('fundFees.notIncludedYet', { name: p.name_th })}
                                </Badge>
                              ))}
                            </div>
                          )}
                        </>
                      )}
                    </div>

                    {/* Cash shown together with what is owed and what is usable. */}
                    {fundPos && (
                      <div className="rounded-lg border border-line px-4 py-3">
                        <FundCashOwedSummary
                          cashTotal={fundPos.cash.total}
                          owedTotal={fundPos.owed.total}
                          usableCash={fundPos.topup.usable_cash}
                          notInAccountsYet={fundPos.cash.not_in_accounts_yet}
                          whose={fundPos.whose_cash}
                        />
                      </div>
                    )}

                    {/* What the bank's own SMS says the accounts hold, against the figure above. */}
                    <FundSmsBalanceCard companyId={companyId} />

                    {position.unassigned_total !== 0 && (
                      <div className="alert alert-warning">
                        <div className="flex flex-col gap-1">
                          <span>{t('fundCash.unassignedWarning', { amount: fmtCurrency(position.unassigned_total) })}</span>
                          <Link
                            to="/admin/fund-passbook?group=unassigned"
                            className="text-sm font-medium text-primary-fg hover:underline inline-flex items-center gap-1"
                          >
                            {t('fundCash.unassignedOpen')}
                          </Link>
                        </div>
                      </div>
                    )}

                    {/* Each account opens its own passbook, grouped by type —
                     *  บัญชีรับ (where the shop QR money lands) then บัญชีจ่าย
                     *  (work order 2026-11-27 fund_receive_pay_accounts §3.5). The
                     *  group totals are fn_fund_position's own; the rows are every
                     *  account, a zero one included, with its type read from the
                     *  account list. */}
                    <div className="rounded-lg border border-line overflow-hidden">
                      <div className="px-4 py-2 bg-surface text-sm font-medium flex items-center gap-2">
                        <Landmark size={14} className="text-subtle" />
                        {t('fundCash.accountsTitle')}
                      </div>
                      {position.accounts.length === 0 ? (
                        <div className="px-4 py-3 border-t border-line text-sm text-subtle">
                          {t('fundAccount.noneYet')}{' '}
                          {hasPermission('BANK_ACCOUNT.COMPANY_MANAGE') && (
                            <Link to="/admin/company/bank-accounts?tab=company" className="text-primary-fg hover:underline">
                              {t('fundAccount.createLink')}
                            </Link>
                          )}
                        </div>
                      ) : sections.map(sec => (
                        <div key={sec.key}>
                          {sec.header && (
                            <div className="px-4 py-2 border-t border-line bg-surface-soft flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-medium">{sec.header.title}</span>
                              {sec.header.branchCount > 0 && (
                                <span className="text-xs text-subtle">{t('fundTransfer.fromBranches', { count: sec.header.branchCount })}</span>
                              )}
                              <span className="flex-1" />
                              {sec.header.role === 'RECEIVE' && canTransfer && (
                                <Button size="sm" variant="outline" startIcon={<ArrowRightLeft />} onClick={() => setTransferOpen(true)}>
                                  {t('fundTransfer.open')}
                                </Button>
                              )}
                              {sec.header.total != null && (
                                <span className="text-sm font-semibold tabular-nums">{fmtCurrency(sec.header.total)}</span>
                              )}
                            </div>
                          )}
                          {sec.rows.length === 0 && sec.header && (
                            <div className="px-4 py-2.5 border-t border-line text-xs text-subtle">{t('fundTransfer.groupEmpty')}</div>
                          )}
                          {sec.rows.map(a => (
                            <Link
                              key={a.bank_account_id}
                              to={`/admin/fund-passbook?account=${encodeURIComponent(a.account_key)}`}
                              // A closed account is listed only while it still holds money (mig 1540) — faded, flagged.
                              className={`px-4 py-3 border-t border-line flex items-center gap-3 hover:bg-surface-hover transition-colors ${a.is_active === false ? 'opacity-60' : ''}`}
                            >
                              {/* all of them are the fund's own accounts — no "where" */}
                              <BankAccountLine
                                className="flex-1"
                                showWhere={false}
                                account={{ ...a, ...bankOf(a) }}
                                badges={<>
                                  {a.is_default && <Badge color="primary" size="sm">{t('fundAccount.usual')}</Badge>}
                                  {a.is_active === false && <Badge color="danger" size="sm">{t('common.inactive')}</Badge>}
                                </>}
                                detail={<>
                                  {t('fundCash.lineCount', { count: a.line_count })}
                                  {a.last_date && <> · <DateTime value={a.last_date} showTime={false} /></>}
                                </>}
                              />
                              <span className="text-base font-semibold tabular-nums shrink-0">{fmtCurrency(a.balance)}</span>
                              <ChevronRight size={16} className="text-subtler shrink-0" />
                            </Link>
                          ))}
                        </div>
                      ))}
                    </div>

                    {position.branch_accounts_total !== 0 && (
                      <div className="rounded-lg border border-line px-4 py-3 flex items-center gap-3">
                        <div className="flex-1 min-w-0">
                          <div className="text-sm">{t('fundCash.branchAccounts')}</div>
                          <div className="text-xs text-subtle">{t('fundCash.branchAccountsHint')}</div>
                        </div>
                        <span className="text-base font-medium tabular-nums">{fmtCurrency(position.branch_accounts_total)}</span>
                      </div>
                    )}

                    <div className="text-xs text-subtler">{t('fundCash.notTheMoneyBook')}</div>

                    {/* Target history */}
                    <div className="rounded-lg border border-line overflow-hidden">
                      <div className="px-4 py-2 bg-surface text-sm font-medium flex items-center gap-2">
                        <Target size={14} className="text-subtle" />
                        {t('fundCash.targetHistory')}
                      </div>
                      {targetLog.rows.length === 0 ? (
                        <div className="px-4 py-3 border-t border-line text-sm text-subtle">{t('fundCash.targetHistoryEmpty')}</div>
                      ) : targetLog.rows.map(r => {
                        const c = r.changed.fund_cash_target;
                        return (
                          <div key={r.id} className="px-4 py-2.5 border-t border-line">
                            <div className="flex items-center gap-2 text-sm">
                              <span className="tabular-nums">
                                {c?.from != null ? fmtCurrency(c.from) : t('fundCash.noTarget')}
                                {' → '}
                                <span className="font-medium">{c?.to != null ? fmtCurrency(c.to) : t('fundCash.noTarget')}</span>
                              </span>
                              <span className="flex-1" />
                              <span className="text-xs text-subtle"><DateTime value={r.changed_at} showTime /></span>
                            </div>
                            <div className="text-xs text-subtle mt-0.5">
                              {r.changed_by_username}
                              {r.reason && <> · {r.reason}</>}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            </PageNavPanel>
          </div>

          <FundCashTargetModal
            open={targetOpen}
            companyId={companyId}
            companyName={position?.company_name ?? ''}
            current={position?.fund_cash_target ?? null}
            onClose={() => setTargetOpen(false)}
          />
          <FundTransferModal open={transferOpen} companyId={companyId} onClose={() => setTransferOpen(false)} />
          <FundBankItemModal open={bankItemOpen} companyId={companyId} onClose={() => setBankItemOpen(false)} />
          <FundMovementModal
            open={movement != null}
            purpose={movement ?? 'CAPITAL_IN'}
            companyId={companyId}
            books={overview?.books ?? []}
            onClose={() => setMovement(null)}
          />
        </>
      )}
    </PageNav>
  );
}
