// "งบดุลกองทุน" — what the fund has, what it owes others, what is the owners',
// as of now or at the end of a month (UI_SUMMARY/172 §5, work order 2026-11-26
// fund_fees_balance_sheet §3 จอ 1).
//
// Three boxes and the line that ties them: has = owed + owners. Then whose the
// cash in the accounts is, and (as of now only) how much has to be put in.
//
// ⛔ Every figure is `fn_fund_balance_sheet`'s own. The only arithmetic on this
// page is the change against last month on a closed sheet — a difference of
// two figures the backend sent, for display (spec §5.5).
//
// ⛔ The words กำไร · ทรัพย์สิน · หนี้สิน never appear (owner: a management
// statement, not an accounting one).

import { useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageNav, PageNavPanel, MobileHeader, Badge, Button, Select } from 'tsp-form';
import { ArrowRightFromLine, ChevronRight, Loader2 } from 'lucide-react';
import { apiClient } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { DateTime } from '../../components/DateTime';
import { useAuth } from '../../contexts/AuthContext';
import { useBankNames } from '../../hooks/useBankNames';
import { fmtCurrency } from '../../lib/format';
import { useFundBalanceSheet, useFundFeesInvalidate } from './useFundFees';
import { WhoseCashBar } from './FundCashOwedSummary';
import { formatFeeMonth, monthOf, type FundCashAccount, type FundMonthFlow, type FundTopup, type MonthAvailable } from './fundFeesTypes';
import { roleName, useFundAccountRoleRefs } from '../fund-cash/fundTransfer';

const NOW = 'now';

/** One line of a box: label, figure, optional note under it and a way in. */
function Line({ label, value, sub, to, badge, indent, strong, negativeRed, signed }: {
  label: ReactNode;
  value?: number | null;
  sub?: ReactNode;
  to?: string;
  badge?: ReactNode;
  indent?: boolean;
  strong?: boolean;
  negativeRed?: boolean;
  /** Show a + on a positive figure (a signed bank movement). */
  signed?: boolean;
}) {
  const body = (
    <>
      <div className="flex items-center gap-2 min-w-0">
        <span className={`flex-1 min-w-0 truncate ${strong ? 'text-sm font-medium' : indent ? 'text-xs text-subtle' : 'text-sm'}`}>
          {label}
        </span>
        {badge}
        {value != null && (
          <span className={`tabular-nums shrink-0 ${indent ? 'text-xs text-subtle' : strong ? 'text-sm font-semibold' : 'text-sm'} ${negativeRed && value < 0 ? 'text-danger-fg' : ''}`}>
            {signed && value > 0 ? '+' : ''}{fmtCurrency(value)}
          </span>
        )}
        {to && <ChevronRight size={14} className="text-subtler shrink-0" />}
      </div>
      {sub && <div className="text-xs text-subtle mt-0.5">{sub}</div>}
    </>
  );
  const cls = `block px-3 py-1.5 ${indent ? 'pl-6' : ''}`;
  return to
    ? <Link to={to} className={`${cls} hover:bg-surface-hover transition-colors`}>{body}</Link>
    : <div className={cls}>{body}</div>;
}

/** A box: heading with its total, then lines. */
function Box({ title, total, delta, children }: {
  title: string;
  total: number;
  delta?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="rounded-lg border border-line overflow-hidden flex flex-col">
      <div className="px-3 py-2 bg-surface border-b border-line">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium flex-1">{title}</span>
          <span className="text-base font-semibold tabular-nums">{fmtCurrency(total)}</span>
        </div>
        {delta}
      </div>
      <div className="py-1 flex flex-col">{children}</div>
    </div>
  );
}

/** "ต้องเติมอีก" — three states, and what is not counted yet. */
export function TopupCard({ topup }: { topup: FundTopup }) {
  const { t } = useTranslation();
  return (
    <div className="rounded-lg border border-line overflow-hidden">
      <div className="px-3 py-2 bg-surface border-b border-line flex items-center gap-2">
        <span className="text-sm font-medium flex-1">
          {topup.target_status === 'ABOVE' ? t('fundFees.overTarget') : t('fundFees.needTopup')}
        </span>
        {topup.target_status === 'BELOW' && topup.need_topup != null && (
          <span className="text-lg font-semibold tabular-nums text-warning-fg">{fmtCurrency(topup.need_topup)}</span>
        )}
        {topup.target_status === 'ABOVE' && topup.can_withdraw_over_target != null && (
          <span className="text-lg font-semibold tabular-nums text-success-fg">{fmtCurrency(topup.can_withdraw_over_target)}</span>
        )}
      </div>
      {topup.target_status === 'NO_TARGET' ? (
        <div className="px-3 py-2 text-sm text-subtle">{t('fundFees.noTarget')}</div>
      ) : (
        <div className="py-1 flex flex-col">
          <Line label={t('fundFees.target')} value={topup.target} />
          <Line label={t('fundFees.allAccounts')} value={topup.all_accounts_total} negativeRed />
          <Line label={t('fundFees.lessOwed')} value={topup.payables_total} />
          <Line label={t('fundFees.usableCash')} value={topup.usable_cash} strong negativeRed />
        </div>
      )}
      {topup.pending_items.length > 0 && (
        <div className="px-3 py-2 border-t border-line-subtle flex flex-wrap gap-1">
          {topup.pending_items.map(p => (
            <Badge key={p.fee_kind} size="sm" color="warning">{t('fundFees.notIncludedYet', { name: p.name_th })}</Badge>
          ))}
        </div>
      )}
    </div>
  );
}

/** "เงินเข้าออกของเดือน" — a top-up from outside against money moved from a
 *  receiving account, so the owner can tell the two apart. Every figure is the
 *  backend's. */
function MonthFlowBox({ flow }: { flow: FundMonthFlow }) {
  const { t, i18n } = useTranslation();
  const tr = flow.transfers;
  const bank = flow.bank_items;
  return (
    <div className="rounded-lg border border-line overflow-hidden">
      <div className="px-3 py-2 bg-surface border-b border-line">
        <span className="text-sm font-medium">{t('fundTransfer.monthFlowTitle', { month: formatFeeMonth(flow.month, i18n.language) })}</span>
      </div>
      <div className="py-1 flex flex-col">
        <Line label={t('fundTransfer.capitalInFromOutside', { count: flow.capital_in_docs })} value={flow.capital_in} />
        <Line label={t('fundTransfer.capitalOut', { count: flow.capital_out_docs })} value={flow.capital_out} />
        <Line label={t('fundTransfer.capitalNet')} value={flow.capital_net} strong negativeRed />
        <Line
          label={t('fundTransfer.movedFromReceive')}
          value={tr.amount}
          sub={t('fundTransfer.movedCounts', { docs: tr.docs, reversed: tr.reversed_docs })}
          to="/admin/fund-bills"
        />
        {tr.routes.map(r => (
          <Line
            key={`${r.from_account_id}-${r.to_account_id}`}
            indent
            label={`${r.from_account_name ?? '—'} → ${r.to_account_name ?? '—'}`}
            value={r.amount}
            sub={t('fundTransfer.movedCounts', { docs: r.docs, reversed: r.reversed_docs })}
          />
        ))}
        {/* What the bank itself took or put in this month — only a month that has some
            (owner 11-28). Signed as the account sees it; apart from top-ups and transfers. */}
        {bank?.has_items && (
          <>
            <Line label={t('fundBankItem.sheetTitle')} strong />
            {bank.kinds.map(k => (
              <Line
                key={k.kind}
                indent
                label={i18n.language === 'th' ? k.name_th : t(`fundBankItem.kind.${k.kind}`, { defaultValue: k.name_th })}
                value={k.signed_amount}
                negativeRed
                signed
                sub={k.reversed_docs > 0
                  ? t('fundBankItem.sheetCountsReversed', { docs: k.docs, reversed: k.reversed_docs })
                  : t('fundBankItem.sheetCounts', { docs: k.docs })}
              />
            ))}
            {bank.kinds.length > 1 && (
              <Line label={t('fundBankItem.sheetNet')} value={bank.net} negativeRed signed />
            )}
          </>
        )}
      </div>
    </div>
  );
}

export function FundBalanceSheetPage() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const companyId = user?.company_id ?? null;
  const invalidate = useFundFeesInvalidate();
  const bankNames = useBankNames();
  const roleRefs = useFundAccountRoleRefs();

  const [monthSel, setMonthSel] = useState<string>(NOW);
  const { sheet, isLoading, error } = useFundBalanceSheet(companyId, monthSel === NOW ? '' : monthSel);
  const [capturing, setCapturing] = useState<string | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);

  // The choices are only the months that have a sheet — never one that would
  // answer FUND.NOT_FOUND.MONTH_CLOSE. Kept from the live sheet so picking a
  // month doesn't empty the list.
  const lastMonths = useRef<MonthAvailable[]>([]);
  if (sheet?.months_available?.length) lastMonths.current = sheet.months_available;
  const months = sheet?.months_available?.length ? sheet.months_available : lastMonths.current;
  const monthOptions = [
    { value: NOW, label: t('fundFees.asOfNow') },
    ...months.map(m => ({ value: m.month, label: t('fundFees.monthEnd', { month: formatFeeMonth(m.month, i18n.language) }) })),
  ];

  const notCaptured = (sheet?.months_not_captured ?? []).map(monthOf);

  const capture = async (month: string) => {
    if (companyId == null) return;
    setCapturing(month);
    setCaptureError(null);
    try {
      await apiClient.rpc('fn_fund_month_close_capture', { p_company_id: companyId, p_month: month });
      invalidate();
    } catch (err) {
      setCaptureError(translateApiError(err, t));
    } finally {
      setCapturing(null);
    }
  };

  const closed = sheet?.mode === 'CLOSED';
  const prev = closed ? sheet?.previous ?? null : null;
  /** Change against last month — two figures the backend sent, subtracted for display. */
  const delta = (now: number, before: number | undefined) => {
    if (!prev || before == null) return undefined;
    const d = now - before;
    return (
      <div className="text-xs text-subtle mt-0.5 text-right tabular-nums">
        {t('fundFees.vsPrevious', { month: formatFeeMonth(prev.month, i18n.language) })}{' '}
        <span className={d < 0 ? 'text-danger-fg' : d > 0 ? 'text-success-fg' : ''}>
          {d > 0 ? '+' : ''}{fmtCurrency(d)}
        </span>
      </div>
    );
  };

  // The key is "BANK:number" — its number part stands in when an account has no number of its own.
  const accountText = (a: FundCashAccount) => (
    <>
      {bankNames(a.bank_code).bank_name ?? a.bank_code ?? ''}{' '}
      {a.account_number ?? a.account_key.split(':')[1] ?? a.account_key}
      {!a.is_company_account && <> · {t('fundFees.shopInstalmentAccount')}</>}
    </>
  );

  const feeStateBadge = (state: string) => (
    <Badge size="xs" color={state === 'OPEN' ? 'warning' : state === 'NOT_CAPTURED' ? 'danger' : 'default'}>
      {t(`fundFees.feeState_${state}`, { defaultValue: state })}
    </Badge>
  );

  const monthPicker = (
    <div className="w-56">
      <Select
        options={monthOptions}
        value={monthSel}
        onChange={v => setMonthSel((v as string) || NOW)}
        size="sm"
        showChevron
        searchable={false}
        placeholder={t('fundFees.asOfNow')}
      />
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
              <div className="mobile-header-title mobile-header-title-truncate">{t('fundFees.balanceSheetTitle')}</div>
              <div className="mobile-header-end w-nav" />
            </MobileHeader>
          )}

          {!isMobile && (
            <div className="flex-none px-4 py-2.5 border-b border-line flex items-center gap-3">
              <h1 className="heading-2 shrink-0">{t('fundFees.balanceSheetTitle')}</h1>
              <span className="text-sm text-subtle truncate">{sheet?.company_name}</span>
              <span className="flex-1" />
              {monthPicker}
            </div>
          )}

          <div className={isMobile ? 'pagenav-panels' : 'flex flex-1 min-h-0'}>
            <PageNavPanel id="list" className="flex-1 min-w-0 min-h-0 overflow-auto better-scroll">
              <div className="@container max-w-6xl mx-auto p-4 flex flex-col gap-4">
                {isMobile && monthPicker}

                {isLoading && !sheet && (
                  <div className="py-8 flex items-center justify-center text-subtler">
                    <Loader2 size={18} className="animate-spin mr-2" />{t('common.loading')}
                  </div>
                )}
                {error && !sheet && (
                  <div className="alert alert-danger"><span>{translateApiError(error, t)}</span></div>
                )}

                {sheet && (
                  <>
                    <div className="text-sm text-subtle">
                      {closed
                        ? <>{t('fundFees.asOfMonthEnd', { month: formatFeeMonth(sheet.month, i18n.language) })}
                            {sheet.captured_at && <> · {t('fundFees.capturedAt')} <DateTime value={sheet.captured_at} showTime /></>}</>
                        : <>{t('fundFees.asOfLive')} <DateTime value={sheet.as_of} showTime /></>}
                    </div>

                    {closed && !sheet.is_exact && (
                      <div className="alert alert-warning"><span>{t('fundFees.inexactMonth')}</span></div>
                    )}
                    {!sheet.check.books_consistent && (
                      <div className="alert alert-danger">
                        <span>{t('fundFees.booksInconsistent', { amount: fmtCurrency(sheet.check.books_difference) })}</span>
                      </div>
                    )}
                    {notCaptured.length > 0 && (
                      <div className="alert alert-warning">
                        <div className="flex flex-col gap-2">
                          {notCaptured.map(m => (
                            <div key={m} className="flex items-center gap-2 flex-wrap">
                              <span className="flex-1">{t('fundFees.monthNotCaptured', { month: formatFeeMonth(m, i18n.language) })}</span>
                              {sheet.can_capture_month && (
                                <Button size="sm" variant="outline" disabled={capturing != null} onClick={() => { void capture(m); }}>
                                  {t('fundFees.captureMonth', { month: formatFeeMonth(m, i18n.language) })}
                                </Button>
                              )}
                            </div>
                          ))}
                          {captureError && <span className="text-sm text-danger-fg">{captureError}</span>}
                        </div>
                      </div>
                    )}

                    {/* has = owed + owners, as the backend sends them. */}
                    <div className="rounded-lg border border-line bg-surface px-4 py-3 flex flex-wrap items-center gap-x-4 gap-y-2">
                      <div>
                        <div className="text-xs text-subtle">{t('fundFees.hasTitle')}</div>
                        <div className="text-xl font-semibold tabular-nums">{fmtCurrency(sheet.has.total)}</div>
                      </div>
                      <span className="text-xl text-subtle">=</span>
                      <div>
                        <div className="text-xs text-subtle">{t('fundFees.owedTitle')}</div>
                        <div className="text-xl font-semibold tabular-nums">{fmtCurrency(sheet.owed.total)}</div>
                      </div>
                      <span className="text-xl text-subtle">+</span>
                      <div>
                        <div className="text-xs text-subtle">{t('fundFees.ownersTitle')}</div>
                        <div className="text-xl font-semibold tabular-nums">{fmtCurrency(sheet.owners.total)}</div>
                      </div>
                      <span className="flex-1" />
                      {sheet.check.books_consistent && <Badge color="success" size="sm">{t('fundFees.balanced')}</Badge>}
                    </div>

                    <div className="grid gap-4 @3xl:grid-cols-2">
                      <div className="rounded-lg border border-line px-3 py-3">
                        <WhoseCashBar whose={sheet.whose_cash} />
                      </div>
                      {sheet.topup && <TopupCard topup={sheet.topup} />}
                      {sheet.month_flow && <MonthFlowBox flow={sheet.month_flow} />}
                    </div>

                    <div className="grid gap-4 @4xl:grid-cols-3 items-start">
                      {/* What the fund has. */}
                      <Box title={t('fundFees.hasTitle')} total={sheet.has.total} delta={delta(sheet.has.total, prev?.has_total)}>
                        <Line label={t('fundFees.cashInAccounts')} value={sheet.has.cash.total} to="/admin/fund-passbook" negativeRed />
                        {sheet.has.cash.groups
                          // As of now: the accounts under their type (บัญชีรับ / บัญชีจ่าย), each type's total the backend's.
                          ? sheet.has.cash.groups.map(g => (
                              <div key={g.fund_account_role ?? 'none'} className="flex flex-col">
                                <Line
                                  indent
                                  label={<span className="font-medium text-fg">
                                    {g.fund_account_role
                                      ? roleName(roleRefs, g.fund_account_role, i18n.language) ?? g.name_th
                                      : t('fundTransfer.noType')}
                                  </span>}
                                  value={g.total}
                                />
                                {(sheet.has.cash.accounts ?? [])
                                  .filter(a => (a.fund_account_role ?? null) === g.fund_account_role)
                                  .map(a => <Line key={a.account_key} indent label={<span className="pl-3">{accountText(a)}</span>} value={a.balance} />)}
                              </div>
                            ))
                          : (sheet.has.cash.accounts ?? []).map(a => (
                              <Line key={a.account_key} indent label={accountText(a)} value={a.balance} />
                            ))}
                        {(sheet.has.cash.not_in_accounts_yet ?? 0) !== 0 && (
                          <Line indent label={t('fundFees.notInAccountsYet')} value={sheet.has.cash.not_in_accounts_yet} />
                        )}
                        <Line
                          label={t('fundFees.receivables')}
                          value={sheet.has.receivables.face}
                          sub={t('fundFees.receivablesSub', { count: sheet.has.receivables.contracts })}
                        />
                        {/* The receivable's two parts (mig 1836), both the RPC's own
                            figures — hidden together when the month predates them. */}
                        {sheet.has.receivables.to_collect != null && sheet.has.receivables.slip_pending != null && (
                          <div className="ml-6 mr-3 border-l-2 border-line" data-testid="receivables-split">
                            <Line label={<span className="text-xs">{t('fundFees.toCollect')}</span>} value={sheet.has.receivables.to_collect} />
                            <Line label={<span className="text-xs">{t('fundFees.slipPending')}</span>} value={sheet.has.receivables.slip_pending} />
                          </div>
                        )}
                        <Line indent label={t('fundFees.expectedAt', { pct: sheet.has.receivables.expected_percent })} value={sheet.has.receivables.expected} />
                        <Line indent label={t('fundFees.overdue')} value={sheet.has.receivables.overdue} />
                        {(sheet.has.receivables.by_due_month ?? []).map(d => (
                          <Line
                            key={d.month}
                            indent
                            label={t('fundFees.dueMonth', { month: formatFeeMonth(d.month, i18n.language), count: d.installments })}
                            value={d.amount}
                          />
                        ))}
                      </Box>

                      {/* What the fund owes others. */}
                      <Box title={t('fundFees.owedTitle')} total={sheet.owed.total} delta={delta(sheet.owed.total, prev?.owed_total)}>
                        <Line
                          label={t('fundFees.owedShop', { count: sheet.owed.shop.docs })}
                          value={sheet.owed.shop.amount}
                          to="/admin/fund-bills"
                        />
                        {sheet.owed.shop.not_submitted_docs > 0 && (
                          <Line
                            indent
                            label={t('fundFees.shopNotSubmitted', { count: sheet.owed.shop.not_submitted_docs })}
                            value={sheet.owed.shop.not_submitted_amount}
                          />
                        )}
                        <Line label={t('fundFees.owedFees')} value={sheet.owed.fees.amount} to="/admin/fund-fees" />
                        {sheet.owed.fees.items.map((f, i) => (
                          <Line
                            key={`${f.fee_kind}-${f.fee_month}-${i}`}
                            indent
                            label={`${f.name_th} · ${formatFeeMonth(f.fee_month, i18n.language)}`}
                            badge={feeStateBadge(f.state)}
                            value={f.amount}
                          />
                        ))}
                        {sheet.owed.company_book.amount > 0 && (
                          <Line label={t('fundFees.owedCompanyBook')} value={sheet.owed.company_book.amount} to="/admin/fund-book" />
                        )}
                        {sheet.owed.other_docs.amount > 0 && (
                          <Line label={t('fundFees.owedOtherDocs', { count: sheet.owed.other_docs.docs })} value={sheet.owed.other_docs.amount} to="/admin/fund-bills" />
                        )}
                        {sheet.owed.pending.map(p => (
                          <Line
                            key={p.fee_kind}
                            label={p.name_th}
                            badge={<Badge size="xs" color="warning">{t('fundFees.notComputedYet')}</Badge>}
                          />
                        ))}
                      </Box>

                      {/* The owners' share. */}
                      <Box title={t('fundFees.ownersTitle')} total={sheet.owners.total} delta={delta(sheet.owners.total, prev?.owners_total)}>
                        <Line label={t('fundFees.capitalIn')} value={sheet.owners.capital_in} to="/admin/fund-book" />
                        <Line
                          label={t('fundFees.remainder')}
                          value={sheet.owners.remainder}
                          sub={t('fundFees.remainderNotCash')}
                          negativeRed
                        />
                        <Line indent label={t('fundFees.ifCollectedAt', { pct: sheet.has.receivables.expected_percent })} value={sheet.owners.remainder_expected} />
                        <Line indent label={t('fundFees.ladderReceivables')} value={sheet.owners.remainder_ladder.receivables} />
                        <Line indent label={t('fundFees.ladderSunk')} value={sheet.owners.remainder_ladder.sunk_cash} />
                        <Line indent label={t('fundFees.ladderOwed')} value={sheet.owners.remainder_ladder.owed} />
                      </Box>
                    </div>
                  </>
                )}
              </div>
            </PageNavPanel>
          </div>
        </>
      )}
    </PageNav>
  );
}
