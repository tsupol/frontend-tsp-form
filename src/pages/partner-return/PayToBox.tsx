// "โอนเข้าบัญชี" — the fund account the shop pays the buyback into (mig 2020).
// The account number has a copy button: the shop types it into its bank app.
// Drawn the shared way (BankAccountLine): logo, account name, number in mono.

import { useTranslation } from 'react-i18next';
import { CopyButton } from '../../components/CopyButton';
import { BankAccountLine } from '../../components/BankAccountLine';
import type { ShopBuyback } from './useShopBuybacks';

export function PayToBox({ row, className }: { row: ShopBuyback; className?: string }) {
  const { t } = useTranslation();
  if (!row.pay_to_account_number) return null;
  return (
    <div className={`rounded-md border border-line px-3 py-2 text-sm ${className ?? ''}`} data-box="pay-to">
      <div className="text-xs text-subtle">{t('shopBuyback.payTo')}</div>
      <div className="flex items-center gap-2 mt-1">
        <BankAccountLine
          className="flex-1"
          account={{ bank_code: row.pay_to_bank_code, bank_name: row.pay_to_bank_name, account_name: row.pay_to_account_name, account_number: row.pay_to_account_number }}
          showWhere={false}
        />
        <CopyButton value={row.pay_to_account_number} size={14} />
      </div>
    </div>
  );
}
