// One bank account, the same two lines on every screen that shows or picks one:
//
//   [logo]  account name  [badges]
//           number · where
//
// The number leads line 2, monospace in the normal text colour (no hue: hues
// already mean link, branch, status) — Ton 2026-12-16; the rest of the
// line stays subtle. The logo already names the bank, so its name is written out
// only when there is no logo (the grey building: no bank_code, or a bank without
// a logo file) — Ton 2026-12-16. "where" is the branch, or "บัญชีกองทุน" for a
// fund account. Screens that are about one branch, or already show the branch in
// its own column, turn it off. A row that carries only `bank_code` gets its bank
// name from the bank list by that code. Printed documents don't use this — no
// logos on paper.
//
// On one line (the picked value of a bank-account Select), the name (and bank,
// when no logo shows it) and the number are the normal colour; only the dots and
// any suffix (· ประจำ) are subtle — Ton 2026-12-16. Subtle, not subtler.

import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { BankLogo } from './BankLogo';
import { useBankNames } from '../hooks/useBankNames';
import {
  accountNumberText, accountWhereText, bankNameText, hasBankLogo, type BankAccountLike,
} from '../lib/bankAccount';

/** Bank name for the screen's language; by code from the bank list when the row has no name. */
function useBankName(account: BankAccountLike): string {
  const { i18n } = useTranslation();
  const bankNames = useBankNames();
  const named = account.bank_name ? account : { ...account, ...bankNames(account.bank_code) };
  return bankNameText(named, i18n.language);
}

/** The account number in mono + normal colour; "QR" (no number) stays plain text. */
function AccountNumber({ account }: { account: BankAccountLike }) {
  const { t } = useTranslation();
  const text = accountNumberText(account, t);
  if (!text) return null;
  const isNumber = !!(account.account_number_display ?? account.account_number);
  return isNumber ? <span className="font-mono text-fg">{text}</span> : <>{text}</>;
}

/** Line-2 pieces after the number, joined with " · ": the bank's name only without a logo. */
function useRestOfLine(account: BankAccountLike, extra: string[]): string[] {
  const bank = useBankName(account);
  return [hasBankLogo(account.bank_code) ? '' : bank, ...extra].filter(Boolean);
}

/** The same account as one inline run — small logo, number — for an account that
 *  is one fact inside another line (a payment's meta line). */
export function BankAccountInline({ account, size = 16 }: { account: BankAccountLike; size?: number }) {
  const { t } = useTranslation();
  const hasNumber = !!accountNumberText(account, t);
  const rest = useRestOfLine(account, []);
  return (
    // wraps inside its parent like plain text did — never widens a narrow panel
    <span className="inline-flex items-center gap-1 max-w-full min-w-0 align-middle">
      <BankLogo code={account.bank_code} size={size} />
      <span className="tabular-nums min-w-0 break-words">
        <AccountNumber account={account} />
        {rest.length > 0 && <>{hasNumber && ' · '}{rest.join(' · ')}</>}
      </span>
    </span>
  );
}

export function BankAccountLine({ account, badges, detail, showWhere = true, wrap = false, size = 28, className = '' }: {
  account: BankAccountLike;
  /** After the account name: ประจำ / สำรอง / ปิดใช้งาน and the like. */
  badges?: ReactNode;
  /** More of the screen's own facts at the end of line 2 (line count, last date …). */
  detail?: ReactNode;
  showWhere?: boolean;
  /** Wrap long text instead of cutting it — for a narrow table column that must not widen the table. */
  wrap?: boolean;
  /** 28 in lists and cards, 20–22 inside a Select. */
  size?: number;
  className?: string;
}) {
  const { t } = useTranslation();
  const bank = useBankName(account);
  const hasNumber = !!accountNumberText(account, t);
  const rest = useRestOfLine(account, [showWhere ? accountWhereText(account, t) : '']);
  return (
    <div className={`flex items-center gap-2.5 min-w-0 ${className}`}>
      <BankLogo code={account.bank_code} size={size} />
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className={`font-medium text-sm min-w-0 ${wrap ? 'break-words' : 'truncate'}`}>{account.account_name || bank}</span>
          {badges}
        </div>
        <div className={`text-xs text-subtle tabular-nums mt-0.5 ${wrap ? 'break-words' : 'truncate'}`}>
          <AccountNumber account={account} />
          {rest.length > 0 && <>{hasNumber && ' · '}{rest.join(' · ')}</>}
          {detail != null && <>{(hasNumber || rest.length > 0) && ' · '}{detail}</>}
        </div>
      </div>
    </div>
  );
}

/** The one-line form, for a Select's picked value: `name · bank` and the number in the normal colour, the dots and the suffix subtle. */
export function BankAccountPicked({ account, suffix }: { account: BankAccountLike; suffix?: string }) {
  const bank = useBankName(account);
  const lead = [account.account_name, hasBankLogo(account.bank_code) ? '' : bank].filter(Boolean).join(' · ');
  return (
    <span className="truncate min-w-0 text-subtle">
      {lead && <><span className="text-fg">{lead}</span> · </>}
      <AccountNumber account={account} />
      {suffix}
    </span>
  );
}
