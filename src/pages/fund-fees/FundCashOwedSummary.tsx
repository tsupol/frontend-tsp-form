// "เงินสด (ในบัญชี) · ค่าใช้จ่ายค้างจ่าย · เงินสด (ใช้ได้จริง)" + "เงินสด (ในบัญชี) เป็นของใคร".
//
// One piece, three pages (fund-cash, fund-book, the balance sheet), one source
// (`fn_fund_position` / the sheet's own `whose_cash`). The owner's worry was
// people reading the cash as the fund's to spend; the answer was to always show
// it next to what is owed and what is actually usable (work order 2026-11-26
// fund_cash_and_fund_book_align §1).
//
// ⛔ Nothing is subtracted here. "ใช้ได้จริง" is `topup.usable_cash`, and the four
// groups of the bar are the backend's `whose_cash.items[]`, which always add up
// to the cash total. A negative usable figure is shown as it is.

import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { IconText } from 'tsp-form';
import { ExternalLink } from 'lucide-react';
import { fmtCurrency } from '../../lib/format';
import { SegmentBar } from '../../components/SegmentBar';
import type { WhoseCash, WhoseCashCode } from './fundFeesTypes';

/** Where "what is owed to them" is worked: shops on the fund documents, fees on the fee screen. */
const WHOSE_CASH_LINK: Partial<Record<WhoseCashCode, string>> = {
  SHOP: '/admin/fund-bills',
  OUTSIDE_PAYEE: '/admin/fund-fees',
  COMPANY: '/admin/fund-fees',
};

const BAR_COLOR: Record<WhoseCashCode, string> = {
  SHOP: 'bg-warning',
  OUTSIDE_PAYEE: 'bg-info',
  COMPANY: 'bg-primary',
  FUND: 'bg-success',
};

/** The four groups as a proportion bar plus one line each. */
export function WhoseCashBar({ whose }: { whose: WhoseCash }) {
  const { t } = useTranslation();
  // A negative group (the fund's usable share can go below zero) has no width.
  const drawn = whose.items.filter(i => i.amount > 0);
  const drawnTotal = drawn.reduce((s, i) => s + i.amount, 0);

  return (
    <div className="flex flex-col gap-2">
      <div className="text-sm font-medium">{t('fundFees.whoseTitle')}</div>
      {drawnTotal > 0 && (
        <SegmentBar segments={drawn.map(i => ({ value: i.amount, className: BAR_COLOR[i.code] }))} />
      )}
      <div className="flex flex-col">
        {whose.items.map(i => {
          const link = WHOSE_CASH_LINK[i.code];
          // Baseline, not centre: the label and the note are two text sizes. The dot
          // centres on the label's line by itself.
          const label = (
            <span className="flex items-baseline gap-2 min-w-0 flex-1">
              <span className={`size-2.5 rounded-full shrink-0 self-center ${BAR_COLOR[i.code]}`} />
              {/* A link opens another page: the ↗ says so. */}
              {link
                ? <IconText truncate className="text-sm align-baseline" endIcon={<ExternalLink />}>{t(`fundFees.whose_${i.code}`, { defaultValue: i.code })}</IconText>
                : <span className="text-sm truncate">{t(`fundFees.whose_${i.code}`, { defaultValue: i.code })}</span>}
              {/* A note on the figure, not a state it can change between: words, not a Badge. */}
              {(i.pending?.length ?? 0) > 0 && (
                <span className="text-xs text-warning-fg shrink-0">{t('fundFees.notComputedYet')}</span>
              )}
            </span>
          );
          return (
            <div key={i.code} className="flex items-baseline gap-2 py-1">
              {link ? (
                <Link to={link} className="flex items-baseline gap-2 min-w-0 flex-1 hover:[&_.icon-text-label]:underline">
                  {label}
                </Link>
              ) : label}
              <span className={`text-sm tabular-nums shrink-0 ${i.amount < 0 ? 'text-danger-fg font-medium' : ''}`}>
                {fmtCurrency(i.amount)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface FundCashOwedSummaryProps {
  cashTotal: number;
  owedTotal: number;
  usableCash: number;
  whose?: WhoseCash | null;
  /** Shown under the cash line when ≠ 0: paid today, not in the per-account balances yet. */
  notInAccountsYet?: number | null;
  /** Leave the bar out (fund-book shows the three lines only). */
  hideBar?: boolean;
}

export function FundCashOwedSummary({
  cashTotal, owedTotal, usableCash, whose, notInAccountsYet, hideBar,
}: FundCashOwedSummaryProps) {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col">
        <div className="flex items-center gap-2 py-1">
          <span className="text-sm flex-1">{t('fundFees.cashInAccounts')}</span>
          <span className="text-sm tabular-nums">{fmtCurrency(cashTotal)}</span>
        </div>
        {notInAccountsYet != null && notInAccountsYet !== 0 && (
          <div className="flex items-center gap-2 pb-1 pl-3 text-xs text-subtle">
            <span className="flex-1">{t('fundFees.notInAccountsYet')}</span>
            <span className="tabular-nums">{fmtCurrency(notInAccountsYet)}</span>
          </div>
        )}
        <Link to="/admin/fund-fees" className="flex items-center gap-2 py-1 hover:[&_.icon-text-label]:underline">
          <span className="text-sm flex-1">
            <IconText className="align-baseline" endIcon={<ExternalLink />}>{t('fundFees.owedToOthers')}</IconText>
          </span>
          <span className="text-sm tabular-nums">−{fmtCurrency(owedTotal)}</span>
        </Link>
        <div className="flex items-baseline gap-2 py-1.5 mt-1 border-t border-line">
          <span className="text-sm font-medium flex-1">{t('fundFees.usableCash')}</span>
          <span className={`text-base font-semibold tabular-nums ${usableCash < 0 ? 'text-danger-fg' : ''}`}>
            {fmtCurrency(usableCash)}
          </span>
        </div>
      </div>
      {!hideBar && whose && <WhoseCashBar whose={whose} />}
    </div>
  );
}
