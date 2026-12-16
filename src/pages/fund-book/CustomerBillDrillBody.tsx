// The insides of a customer's bill (BL-…) reached from a line of the fund's
// money book (NOTICE 2026-11-26 fund_book_customer_bill_row_opens_wrong_view).
//
// The book mixes two families of documents: the fund's own (FB-…) and the
// customer bills whose instalments land in the fund. A customer bill is read
// from `v_bill_detail`, never from the fund-bill views — their ids are counted
// separately, so the wrong view finds nothing, or worse, a different document
// that happens to share the number.
//
// Every figure is the bill's own: the line amounts and the payments as the
// backend sends them, and the bill's `total_amount` as the total.

import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Badge } from 'tsp-form';
import { FileText } from 'lucide-react';
import { apiClient } from '../../lib/api';
import { DateTime } from '../../components/DateTime';
import { fmtCurrency, formatEntityCode } from '../../lib/format';
import { BankAccountInline } from '../../components/BankAccountLine';

interface CustomerBillLine {
  line_id: number;
  description: string;
  charge_type: string;
  extended_amount: number;
}

interface CustomerBillPayment {
  id: number;
  code_display: string | null;
  method: string;
  amount: number;
  bank_name: string | null;
  account_number: string | null;
  reference: string | null;
  is_reversal: boolean;
}

interface CustomerBillDetail {
  bill_id: number;
  bill_code_display: string;
  status: string;
  is_voided: boolean;
  cancel_info: unknown | null;
  bill_date: string;
  branch_name: string | null;
  customer_name: string | null;
  contract_code_display: string | null;
  total_amount: number;
  line_items: CustomerBillLine[];
  payments: CustomerBillPayment[];
}

function useCustomerBillDetail(billId: number | null) {
  return useQuery({
    queryKey: ['bill-detail', billId],
    queryFn: () => apiClient.get<CustomerBillDetail[]>(`/v_bill_detail?bill_id=eq.${billId}`)
      .then(rows => rows[0] ?? null),
    enabled: billId != null,
    staleTime: 30 * 1000,
  });
}

export function CustomerBillDrillBody({ billId }: { billId: number | null }) {
  const { t } = useTranslation();
  const { data: bill, isLoading } = useCustomerBillDetail(billId);

  if (isLoading) {
    return <div className="p-6 text-center text-subtler text-sm">{t('common.loading')}</div>;
  }
  if (!bill) {
    return <div className="p-6 text-center text-subtler text-sm">{t('fundBook.customerBillNotFound')}</div>;
  }

  // A bill cancelled by credit note keeps status PAID; cancel_info is its signal.
  const cancelled = bill.is_voided || bill.status === 'VOIDED' || bill.cancel_info != null;
  const statusKey = cancelled ? 'VOIDED' : bill.status;
  const statusColor = cancelled ? 'default' : bill.status === 'PAID' ? 'success' : bill.status === 'OPEN' ? 'danger' : 'warning';

  return (
    <div className="flex flex-col gap-3">
      <div className="px-3 py-2.5 rounded-md bg-surface border border-line">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-medium text-sm">{bill.bill_code_display}</span>
          <Badge color={statusColor} size="sm">
            {t(`fundBook.customerBillStatus_${statusKey}`, { defaultValue: statusKey })}
          </Badge>
          <Badge color="info" size="sm">{t('fundBook.customerBillBadge')}</Badge>
          <span className="flex-1" />
          <span className="text-xs text-subtle"><DateTime value={bill.bill_date} showTime={false} /></span>
        </div>
        <div className="text-xs text-subtle mt-0.5 flex flex-wrap gap-x-3">
          {bill.customer_name && <span>{bill.customer_name}</span>}
          {bill.contract_code_display && <span>{formatEntityCode(bill.contract_code_display)}</span>}
          {bill.branch_name && <span>{bill.branch_name}</span>}
        </div>
      </div>

      <div className="rounded-md border border-line overflow-hidden">
        <div className="px-3 py-2 bg-surface-shallow flex items-center gap-2">
          <FileText size={14} className="text-subtle shrink-0" />
          <span className="text-sm font-medium">{t('fundBook.customerBillLines')}</span>
        </div>
        {bill.line_items.length === 0 ? (
          <div className="px-3 py-2 border-t border-line-subtle text-xs text-subtler">{t('fundBill.noLinesYet')}</div>
        ) : bill.line_items.map(line => (
          <div key={line.line_id} className="px-3 py-2 border-t border-line-subtle flex items-center gap-2">
            <span className="text-sm truncate flex-1 min-w-0">{line.description}</span>
            <span className="text-sm tabular-nums shrink-0">{fmtCurrency(line.extended_amount)}</span>
          </div>
        ))}
        <div className="px-3 py-2 border-t border-line flex items-center gap-2">
          <span className="text-sm font-medium">{t('fundBill.documentTotal')}</span>
          <span className="flex-1" />
          <span className="text-sm font-semibold tabular-nums">{fmtCurrency(bill.total_amount)}</span>
        </div>
      </div>

      <div className="rounded-md border border-line overflow-hidden">
        <div className="px-3 py-2 bg-surface-shallow text-sm font-medium">{t('fundBook.customerBillPayments')}</div>
        {bill.payments.length === 0 ? (
          <div className="px-3 py-2 border-t border-line-subtle text-xs text-subtler">{t('fundBook.customerBillNoPayments')}</div>
        ) : bill.payments.map(p => (
          <div key={p.id} className="px-3 py-2 border-t border-line-subtle">
            <div className="flex items-center gap-2">
              <span className="text-sm truncate flex-1 min-w-0">
                {t(`fundBook.method_${p.method}`, { defaultValue: p.method })}
                {p.is_reversal && <> · {t('fundBook.reversalRow')}</>}
              </span>
              <span className={`text-sm tabular-nums shrink-0 ${p.amount < 0 ? 'text-danger-fg' : ''}`}>
                {fmtCurrency(p.amount)}
              </span>
            </div>
            <div className="text-xs text-subtle mt-0.5 flex flex-wrap gap-x-3">
              {p.code_display && <span>{p.code_display}</span>}
              {p.bank_name && <BankAccountInline account={{ bank_name: p.bank_name, account_number: p.account_number }} size={14} />}
              {p.reference && <span>{p.reference}</span>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
