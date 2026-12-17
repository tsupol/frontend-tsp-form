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

import { Fragment, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageNav, PageNavPanel, MobileHeader, Badge, Button, IconText, Select } from 'tsp-form';
import { AlertTriangle, ArrowRightFromLine, ExternalLink, Loader2 } from 'lucide-react';
import { apiClient } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { DateTime } from '../../components/DateTime';
import { useAuth } from '../../contexts/AuthContext';
import { BankAccountInline } from '../../components/BankAccountLine';
import { fmtCurrency } from '../../lib/format';
import { useFundBalanceSheet, useFundFeesInvalidate } from './useFundFees';
import { WhoseCashBar } from './FundCashOwedSummary';
import { formatFeeMonth, monthOf, type FundCashAccount, type FundMonthFlow, type FundTopup, type MonthAvailable } from './fundFeesTypes';
import { roleName, useFundAccountRoleRefs } from '../fund-cash/fundTransfer';

const NOW = 'now';
/** The rows of one group in a box: a faint line under each. */
const GROUP = 'flex flex-col divide-y divide-line-subtle';
/** One item of a box — its line and everything under it — framed so the band between
 *  items shows. With only a row line between them, the line after a list of parts read
 *  as the total of that list (Ton 12-17: ลูกหนี้ค่างวด under the cash accounts). */
const ITEM = `${GROUP} bg-bg border-y border-line first:border-t-0 last:border-b-0`;
/** The items of a box, a band of the header's colour between them. */
const ITEMS = 'flex flex-col gap-1.5 bg-surface';
/** Two stacks side by side when the page's own width fits two 25rem columns (816px: a
 *  1280 screen with both menus open), one under the other below that — the page's width,
 *  not the screen's, so opening or folding a side menu moves them the same way. Each
 *  stack runs its boxes down by their own heights: a grid of rows left a hole beside
 *  every short box (Ton 12-17). The longest line (a fee row with its state) needs ~335px. */
const COLUMNS = 'grid gap-4 items-start grid-cols-[repeat(auto-fit,minmax(min(25rem,100%),1fr))]';
const STACK = 'flex flex-col gap-4 min-w-0';

/** One line of a box: label, figure, optional note under it and a way in.
 *  Every way in opens another page, so it carries the ↗ of a link, never a chevron
 *  (a chevron promises the detail opens here). */
function Line({ label, value, sub, to, badge, note, indent, part, strong, negativeRed, signed }: {
  label: ReactNode;
  value?: number | null;
  sub?: ReactNode;
  to?: string;
  /** A state the line is in, one of several: a Badge. */
  badge?: ReactNode;
  /** Words where a figure will be, saying why it is not there yet: plain text, not a Badge. */
  note?: ReactNode;
  indent?: boolean;
  /** A line inside <Parts>: small like an indented one, the bracket gives the indent. */
  part?: boolean;
  strong?: boolean;
  negativeRed?: boolean;
  /** Show a + on a positive figure (a signed bank movement). */
  signed?: boolean;
}) {
  const small = indent || part;
  // The figure sits on the baseline of the block's LAST line: with a sub under the label
  // it lines up with the sub's last line, next to the parts below it, not up by the label
  // (Ton 12-17). Without a sub that is the label's own line.
  const body = (
    <div className="flex items-baseline-last gap-2 min-w-0">
      <div className="flex-1 min-w-0">
        {/* Baseline, not centre: label and note come in different sizes. */}
        <div className="flex items-baseline gap-2 min-w-0">
          <span className={`flex-1 min-w-0 truncate ${strong ? 'text-sm font-medium' : small ? 'text-xs text-subtle' : 'text-sm'}`}>
            {/* align-baseline: IconText is vertical-align middle, 1.2px off the figure's baseline. */}
            {to ? <IconText truncate className="align-baseline" endIcon={<ExternalLink />}>{label}</IconText> : label}
          </span>
          {badge}
          {note && <span className="text-xs text-warning-fg shrink-0">{note}</span>}
        </div>
        {sub && <div className="text-xs text-subtle mt-0.5">{sub}</div>}
      </div>
      {value != null && (
        <span className={`tabular-nums shrink-0 ${small ? 'text-xs' : strong ? 'text-sm font-semibold' : 'text-sm'} ${negativeRed && value < 0 ? 'text-danger-fg' : small ? 'text-subtle' : ''}`}>
          {signed && value > 0 ? '+' : ''}{fmtCurrency(value)}
        </span>
      )}
    </div>
  );
  const cls = `block px-3 py-1.5 ${indent ? 'pl-6' : ''}`;
  return to
    ? <Link to={to} className={`${cls} hover:bg-surface-hover transition-colors`}>{body}</Link>
    : <div className={cls}>{body}</div>;
}

/** The parts of the line above it, inside a bracket: a split (บัญชีรับ / บัญชีจ่าย) or
 *  the steps that give it (หัก …). A figure about the line that is not one of its parts
 *  (an estimate, an overdue share) goes in that line's `sub`, never in the figure column
 *  under the parts, where it reads as their total. Renders nothing without children. */
function Parts({ children, testId, className = '' }: {
  children: ReactNode;
  testId?: string;
  className?: string;
}) {
  if (Array.isArray(children) ? children.length === 0 : !children) return null;
  return (
    <div
      className={`ml-6 border-l-2 border-line-subtle flex flex-col divide-y divide-line-subtle ${className}`}
      data-testid={testId}
    >
      {children}
    </div>
  );
}

/** One item of a box: its line and all its parts, a band before the next item. */
function Item({ children, testId }: { children: ReactNode; testId?: string }) {
  return <div className={ITEM} data-testid={testId}>{children}</div>;
}

/** A box: heading with its total, then items, each an <Item>. */
function Box({ title, total, delta, children }: {
  title: string;
  total: number;
  delta?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="rounded-lg border border-line overflow-hidden flex flex-col">
      <div className="px-3 py-2 bg-surface border-b border-line">
        <div className="flex items-baseline gap-2">
          <span className="text-sm font-medium flex-1">{title}</span>
          <span className="text-base font-semibold tabular-nums">{fmtCurrency(total)}</span>
        </div>
        {delta}
      </div>
      {/* A line under every row: the eye crosses a wide box from label to figure. */}
      <div className={ITEMS}>{children}</div>
    </div>
  );
}

/** "ต้องเติมอีก" — three states, and what is not counted yet. */
export function TopupCard({ topup }: { topup: FundTopup }) {
  const { t } = useTranslation();
  return (
    <div className="rounded-lg border border-line overflow-hidden">
      <div className="px-3 py-2 bg-surface border-b border-line flex items-baseline gap-2">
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
        <div className="flex flex-col divide-y divide-line-subtle">
          <Line label={t('fundFees.target')} value={topup.target} />
          <Line label={t('fundFees.allAccounts')} value={topup.all_accounts_total} negativeRed />
          <Line label={t('fundFees.lessOwed')} value={topup.payables_total} />
          <Line label={t('fundFees.usableCash')} value={topup.usable_cash} strong negativeRed />
        </div>
      )}
      {topup.pending_items.length > 0 && (
        // A note on the figure above, not a state: words, warning-coloured, since
        // withdrawing by that figure would leave this fee unpaid.
        <div className="px-3 py-2 border-t border-line-subtle flex flex-col gap-1 text-xs text-warning-fg">
          {topup.pending_items.map(p => (
            <IconText key={p.fee_kind} startIcon={<AlertTriangle />}>{t('fundFees.notIncludedYet', { name: p.name_th })}</IconText>
          ))}
        </div>
      )}
    </div>
  );
}

/** "เงินเข้าออกของเดือน" — a top-up from outside against money moved from a
 *  receiving account, so the owner can tell the two apart. Every figure is the
 *  backend's. No red here: money that came in or went out (a withdrawal, a bank fee)
 *  is an event, not a problem; red on the page is kept for a state to fix (Ton 12-17). */
function MonthFlowBox({ flow }: { flow: FundMonthFlow }) {
  const { t, i18n } = useTranslation();
  const tr = flow.transfers;
  const bank = flow.bank_items;
  return (
    <div className="rounded-lg border border-line overflow-hidden">
      <div className="px-3 py-2 bg-surface border-b border-line">
        <span className="text-sm font-medium">{t('fundTransfer.monthFlowTitle', { month: formatFeeMonth(flow.month, i18n.language) })}</span>
      </div>
      {/* Four kinds of money that never add up to one figure (the box has no total), so
          each sits in its own group: a band of the header's colour between groups, a faint
          line between rows. A row line alone between groups would look like any other row. */}
      <div className={ITEMS}>
        <div className={ITEM}>
        <Line label={t('fundTransfer.capitalInFromOutside', { count: flow.capital_in_docs })} value={flow.capital_in} />
        <Line label={t('fundTransfer.capitalOut', { count: flow.capital_out_docs })} value={flow.capital_out} />
        <Line label={t('fundTransfer.capitalNet')} value={flow.capital_net} strong />
        </div>
        <div className={ITEM}>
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
        </div>
        {/* A shop buying a device back, a customer paying for damage (mig 2048): already in
            the cash, so only where it came from. No total of its own, never added to one. */}
        {flow.recoveries?.has_items && <div className={ITEM}>{flow.recoveries.kinds.map(k => (
          <Fragment key={k.kind}>
            <Line
              label={i18n.language === 'th' ? k.name_th : t(`fundRecovery.kind.${k.kind}`, { defaultValue: k.name_th })}
              value={k.signed_amount}
              signed
              sub={k.reversed_docs > 0
                ? t('fundBankItem.sheetCountsReversed', { docs: k.docs, reversed: k.reversed_docs })
                : t('fundBankItem.sheetCounts', { docs: k.docs })}
            />
            {k.parts.length > 0 && <Parts>{k.parts.map(p => (
              <Line
                key={p.part}
                part
                label={i18n.language === 'th' ? p.name_th : t(`fundRecovery.part.${p.part}`, { defaultValue: p.name_th })}
                value={p.signed_amount}
                signed
              />
            ))}</Parts>}
          </Fragment>
        ))}</div>}
        {/* What the bank itself took or put in this month — only a month that has some
            (owner 11-28). Signed as the account sees it; apart from top-ups and transfers. */}
        {bank?.has_items && (
          <div className={ITEM}>
            <Line label={t('fundBankItem.sheetTitle')} strong />
            {bank.kinds.map(k => (
              <Line
                key={k.kind}
                indent
                label={i18n.language === 'th' ? k.name_th : t(`fundBankItem.kind.${k.kind}`, { defaultValue: k.name_th })}
                value={k.signed_amount}
                signed
                sub={k.reversed_docs > 0
                  ? t('fundBankItem.sheetCountsReversed', { docs: k.docs, reversed: k.reversed_docs })
                  : t('fundBankItem.sheetCounts', { docs: k.docs })}
              />
            ))}
            {bank.kinds.length > 1 && (
              <Line label={t('fundBankItem.sheetNet')} value={bank.net} signed />
            )}
          </div>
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
  /** Change against last month — two figures the backend sent, subtracted for display.
   *  Green when it moved the way the owner wants, red when not: more the fund has or the
   *  owners' share is good, more owed to others is not (`upIsGood={false}`). */
  const delta = (now: number, before: number | undefined, upIsGood = true) => {
    if (!prev || before == null) return undefined;
    const d = now - before;
    const good = upIsGood ? d > 0 : d < 0;
    return (
      <div className="text-xs text-subtle mt-0.5 text-right tabular-nums">
        {t('fundFees.vsPrevious', { month: formatFeeMonth(prev.month, i18n.language) })}{' '}
        <span className={d === 0 ? '' : good ? 'text-success-fg' : 'text-danger-fg'}>
          {d > 0 ? '+' : ''}{fmtCurrency(d)}
        </span>
      </div>
    );
  };

  // The key is "BANK:number" — its number part stands in when an account has no number of its own.
  const accountText = (a: FundCashAccount) => (
    <>
      <BankAccountInline account={{ bank_code: a.bank_code, account_number: a.account_number ?? a.account_key.split(':')[1] ?? a.account_key }} size={14} />
      {!a.is_company_account && <> · {t('fundFees.shopInstalmentAccount')}</>}
      {/* The name always shows, last on the line so it is what gets cut (…) when the
          column is narrow — never on hover only: a phone or iPad has no hover (Ton 12-17). */}
      {a.account_name && <> · {a.account_name}</>}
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
              {/* Title and fund name on one baseline: two text sizes. */}
              <div className="flex items-baseline gap-3 min-w-0">
                <h1 className="heading-2 shrink-0">{t('fundFees.balanceSheetTitle')}</h1>
                <span className="text-sm text-subtle truncate">{sheet?.company_name}</span>
              </div>
              <span className="flex-1" />
              {monthPicker}
            </div>
          )}

          <div className={isMobile ? 'pagenav-panels' : 'flex flex-1 min-h-0'}>
            <PageNavPanel id="list" className="flex-1 min-w-0 min-h-0 overflow-auto better-scroll">
              <div className="max-w-7xl mx-auto p-4 flex flex-col gap-4">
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
                    <div className="rounded-lg border border-line bg-surface px-4 py-3 flex flex-wrap items-baseline-last gap-x-4 gap-y-2">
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

                    <div className={COLUMNS}>
                    {/* The cash: whose it is, what can be taken out, what moved this month. */}
                    <div className={STACK} data-testid="stack-cash">
                      <div className="rounded-lg border border-line px-3 py-3">
                        <WhoseCashBar whose={sheet.whose_cash} />
                      </div>
                      {sheet.topup && <TopupCard topup={sheet.topup} />}
                      {sheet.month_flow && <MonthFlowBox flow={sheet.month_flow} />}
                    </div>

                    {/* The sheet itself: has = owed + owners. */}
                    <div className={STACK} data-testid="stack-sheet">
                      {/* What the fund has. */}
                      <Box title={t('fundFees.hasTitle')} total={sheet.has.total} delta={delta(sheet.has.total, prev?.has_total)}>
                        <Item testId="item-cash">
                          <Line label={t('fundFees.cashInAccounts')} value={sheet.has.cash.total} to="/admin/fund-passbook" negativeRed />
                          <Parts testId="cash-split">
                            {[
                              ...(sheet.has.cash.groups
                                // As of now: the accounts under their type (บัญชีรับ / บัญชีจ่าย), each type's total the backend's.
                                ? sheet.has.cash.groups.map(g => {
                                    const role = (
                                      <span className="font-medium text-fg">
                                        {g.fund_account_role
                                          ? roleName(roleRefs, g.fund_account_role, i18n.language) ?? g.name_th
                                          : t('fundTransfer.noType')}
                                      </span>
                                    );
                                    const accounts = (sheet.has.cash.accounts ?? [])
                                      .filter(a => (a.fund_account_role ?? null) === g.fund_account_role);
                                    // One account under its type: one line, not the same figure twice.
                                    if (accounts.length === 1) {
                                      return <Line key={g.fund_account_role ?? 'none'} part label={<>{role} · {accountText(accounts[0])}</>} value={g.total} negativeRed />;
                                    }
                                    return (
                                      <div key={g.fund_account_role ?? 'none'} className="flex flex-col divide-y divide-line-subtle">
                                        <Line part label={role} value={g.total} negativeRed />
                                        {accounts.map(a => <Line key={a.account_key} part label={<span className="pl-3">{accountText(a)}</span>} value={a.balance} negativeRed />)}
                                      </div>
                                    );
                                  })
                                : (sheet.has.cash.accounts ?? []).map(a => (
                                    <Line key={a.account_key} part label={accountText(a)} value={a.balance} negativeRed />
                                  ))),
                              // Paid today, not in an account's balance yet: the last part of the cash total.
                              ...((sheet.has.cash.not_in_accounts_yet ?? 0) !== 0
                                ? [<Line key="not-in-accounts" part label={t('fundFees.notInAccountsYet')} value={sheet.has.cash.not_in_accounts_yet} />]
                                : []),
                            ]}
                          </Parts>
                        </Item>
                        <Item testId="item-receivables">
                          <Line
                            label={t('fundFees.receivables')}
                            value={sheet.has.receivables.face}
                            sub={<>
                              <div>{t('fundFees.receivablesSub', { count: sheet.has.receivables.contracts })}</div>
                              {/* Figures about the receivable that are not its parts: here, not in the figure column. */}
                              <div>
                                {t('fundFees.expectedAt', { pct: sheet.has.receivables.expected_percent })}{' '}
                                <span className="tabular-nums text-fg">{fmtCurrency(sheet.has.receivables.expected)}</span>
                                {' · '}{t('fundFees.overdue')}{' '}
                                {/* Late money is the one figure here that costs the owner if left: warning, when there is any. */}
                                <span className={`tabular-nums ${sheet.has.receivables.overdue > 0 ? 'text-warning-fg' : 'text-fg'}`}>{fmtCurrency(sheet.has.receivables.overdue)}</span>
                              </div>
                            </>}
                          />
                          {/* The receivable's two parts (mig 1836), both the RPC's own
                              figures — hidden together when the month predates them. */}
                          {sheet.has.receivables.to_collect != null && sheet.has.receivables.slip_pending != null && (
                            <Parts testId="receivables-split">
                              <Line part label={t('fundFees.toCollect')} value={sheet.has.receivables.to_collect} />
                              <Line part label={t('fundFees.slipPending')} value={sheet.has.receivables.slip_pending} />
                            </Parts>
                          )}
                          {/* A closed month: the same receivable split again, by due month — its own
                              bracket, a gap from the first so the two never read as one list. */}
                          <Parts testId="receivables-by-month" className="mt-2">
                            {(sheet.has.receivables.by_due_month ?? []).map(d => (
                              <Line
                                key={d.month}
                                part
                                label={t('fundFees.dueMonth', { month: formatFeeMonth(d.month, i18n.language), count: d.installments })}
                                value={d.amount}
                              />
                            ))}
                          </Parts>
                        </Item>
                      </Box>

                      {/* What the fund owes others. */}
                      <Box title={t('fundFees.owedTitle')} total={sheet.owed.total} delta={delta(sheet.owed.total, prev?.owed_total, false)}>
                        <Item testId="item-shop">
                          <Line
                            label={t('fundFees.owedShop', { count: sheet.owed.shop.docs })}
                            value={sheet.owed.shop.amount}
                            to="/admin/fund-bills"
                            sub={sheet.owed.shop.not_submitted_docs > 0 && <>
                              {t('fundFees.shopNotSubmitted', { count: sheet.owed.shop.not_submitted_docs })}{' '}
                              <span className="tabular-nums text-fg">{fmtCurrency(sheet.owed.shop.not_submitted_amount)}</span>
                            </>}
                          />
                        </Item>
                        <Item testId="item-fees">
                          <Line label={t('fundFees.owedFees')} value={sheet.owed.fees.amount} to="/admin/fund-fees" />
                          <Parts testId="fees-split">{sheet.owed.fees.items.map((f, i) => (
                            <Line
                              key={`${f.fee_kind}-${f.fee_month}-${i}`}
                              part
                              label={`${f.name_th} · ${formatFeeMonth(f.fee_month, i18n.language)}`}
                              badge={feeStateBadge(f.state)}
                              value={f.amount}
                            />
                          ))}</Parts>
                        </Item>
                        {sheet.owed.company_book.amount > 0 && (
                          <Item testId="item-company-book">
                            <Line label={t('fundFees.owedCompanyBook')} value={sheet.owed.company_book.amount} to="/admin/fund-book" />
                          </Item>
                        )}
                        {sheet.owed.other_docs.amount > 0 && (
                          <Item testId="item-other-docs">
                            <Line label={t('fundFees.owedOtherDocs', { count: sheet.owed.other_docs.docs })} value={sheet.owed.other_docs.amount} to="/admin/fund-bills" />
                          </Item>
                        )}
                        {sheet.owed.pending.map(p => (
                          <Item key={p.fee_kind}>
                            <Line label={p.name_th} note={t('fundFees.notComputedYet')} />
                          </Item>
                        ))}
                      </Box>

                      {/* The owners' share. */}
                      <Box title={t('fundFees.ownersTitle')} total={sheet.owners.total} delta={delta(sheet.owners.total, prev?.owners_total)}>
                        <Item testId="item-capital">
                          <Line label={t('fundFees.capitalIn')} value={sheet.owners.capital_in} to="/admin/fund-book" />
                        </Item>
                        <Item testId="item-remainder">
                          <Line
                            label={t('fundFees.remainder')}
                            value={sheet.owners.remainder}
                            sub={<>
                              {t('fundFees.remainderNotCash')}{' · '}
                              {t('fundFees.ifCollectedAt', { pct: sheet.has.receivables.expected_percent })}{' '}
                              <span className="tabular-nums text-fg">{fmtCurrency(sheet.owners.remainder_expected)}</span>
                            </>}
                            negativeRed
                          />
                          {/* receivables − sunk − owed = remainder: its steps (หัก …), in the same
                              bracket as every other line's parts (Ton 12-17: without it the steps
                              looked out of place). The estimate at the collect rate is in the sub. */}
                          <Parts testId="remainder-split">
                            <Line part label={t('fundFees.ladderReceivables')} value={sheet.owners.remainder_ladder.receivables} />
                            <Line part label={t('fundFees.ladderSunk')} value={sheet.owners.remainder_ladder.sunk_cash} />
                            <Line part label={t('fundFees.ladderOwed')} value={sheet.owners.remainder_ladder.owed} />
                          </Parts>
                        </Item>
                      </Box>
                    </div>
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
