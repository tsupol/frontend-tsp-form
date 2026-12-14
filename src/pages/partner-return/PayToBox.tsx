// "โอนเข้าบัญชี" — the fund account the shop pays the buyback into (mig 2020).
// The account number has a copy button: the shop types it into its bank app.

import { useTranslation } from 'react-i18next';
import { Landmark } from 'lucide-react';
import { CopyButton } from '../../components/CopyButton';
import type { ShopBuyback } from './useShopBuybacks';

export function PayToBox({ row, className }: { row: ShopBuyback; className?: string }) {
  const { t } = useTranslation();
  if (!row.pay_to_account_number) return null;
  return (
    <div className={`rounded-md border border-line px-3 py-2 text-sm ${className ?? ''}`} data-box="pay-to">
      <div className="text-xs text-subtle">{t('shopBuyback.payTo')}</div>
      <div className="flex items-center gap-2 mt-1">
        <Landmark size={16} className="shrink-0 text-subtle" />
        <div className="min-w-0 flex-1">
          <div className="font-medium truncate">{row.pay_to_bank_name || row.pay_to_bank_code}</div>
          <div className="flex items-center gap-1">
            <span className="tabular-nums">{row.pay_to_account_number}</span>
            <CopyButton value={row.pay_to_account_number} size={14} />
          </div>
          {row.pay_to_account_name && <div className="text-xs text-subtle truncate">{row.pay_to_account_name}</div>}
        </div>
      </div>
    </div>
  );
}
