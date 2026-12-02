// What a fund transfer is made of — every slip, payment without a slip,
// cancellation, refund and bank fee behind the amount (work order 2026-12-02
// fund_transfer_items). The same rows show before the move (the transfer
// window's `pending_items`) and after it (the document's own items).
//
// ⛔ Nothing is added up or left out here: totals come from the response, and a
// row of 0 or below stays — a fee and its cancellation are both things that
// happened to the account.

import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Badge, Button, IconText } from 'tsp-form';
import { AlertTriangle, Banknote, Landmark, ListChecks, Lock, Receipt, RotateCcw, Undo2, FileText, Loader2 } from 'lucide-react';
import { DateTime } from '../../components/DateTime';
import { EntityCodeLink } from '../../components/EntityCodeLink';
import { MediaLightboxKeyGallery, MediaThumbButton } from '../../components/MediaLightbox';
import { translateApiError } from '../../lib/apiErrors';
import { fmtCurrency } from '../../lib/format';
import { normalizeKey } from '../../lib/mediaPath';
import {
  useFundTransferItems,
  type FundTransferItem, type FundTransferItemKind, type TransferKindTotal,
} from './fundTransfer';

/** Rows shown before "show all" — the rest is already here, no second call. */
const FIRST_ROWS = 50;

const KIND_ICON: Record<FundTransferItemKind, typeof Banknote> = {
  SLIP: Receipt, PAYMENT_NO_SLIP: Banknote, PAYMENT_CANCEL: Undo2,
  CUSTOMER_REFUND: RotateCcw, BANK_ITEM: Landmark, FUND_DOCUMENT: FileText,
};

const signed = (n: number) => `${n > 0 ? '+' : ''}${fmtCurrency(n)}`;
const signedClass = (n: number) => (n < 0 ? 'text-danger-fg' : n > 0 ? 'text-success-fg' : 'text-subtle');

export function useTransferKindName() {
  const { t } = useTranslation();
  return (kind: string) => t(`fundTransfer.kind_${kind}`, { defaultValue: kind });
}

/** "13 รายการ · สลิป 1 ใบ" — the slips are the SLIP kind's own count. */
export function useTransferCountText() {
  const { t } = useTranslation();
  return (count: number, byKind: TransferKindTotal[]) => t('fundTransfer.itemsAndSlips', {
    count, slips: byKind.find(k => k.item_kind === 'SLIP')?.count ?? 0,
  });
}

/** One line per kind: what it is, how many, how much. */
export function FundTransferKinds({ byKind }: { byKind: TransferKindTotal[] }) {
  const { t } = useTranslation();
  const kindName = useTransferKindName();
  return (
    <div className="flex flex-col gap-1" data-testid="transfer-kinds">
      {byKind.map(k => (
        <div key={k.item_kind} className="flex items-baseline gap-2 text-sm">
          <span className="min-w-0">{kindName(k.item_kind)}</span>
          <span className="text-xs text-subtle shrink-0">{t('fundTransfer.itemCount', { count: k.count })}</span>
          <span className="flex-1" />
          <span className="tabular-nums shrink-0">{fmtCurrency(k.total)}</span>
        </div>
      ))}
    </div>
  );
}

function ItemRow({ item, links, onOpenSlip }: { item: FundTransferItem; links: boolean; onOpenSlip: () => void }) {
  const { t } = useTranslation();
  const kindName = useTransferKindName();
  const Icon = KIND_ICON[item.item_kind] ?? FileText;
  const slipHidden = !!item.has_slip && !item.slip;

  // A bank fee and interest are told apart by the document's line kinds (§3.5).
  const title = item.line_types?.length
    ? item.line_types.map(l => t(`fundBill.lineType_${l}`, { defaultValue: l })).join(' · ')
    : item.customer_name || kindName(item.item_kind);

  return (
    <div className="px-3 py-2 border-t border-line flex items-start gap-3" data-testid="transfer-item" data-kind={item.item_kind}>
      {item.slip?.storage_path ? (
        <MediaThumbButton
          mediaKey={normalizeKey(item.slip.storage_path)}
          alt={item.slip.code_display}
          className="w-10 h-10 rounded-md border border-line overflow-hidden bg-surface cursor-zoom-in p-0 shrink-0"
          onClick={onOpenSlip}
        />
      ) : (
        <div className="w-10 h-10 rounded-md border border-line bg-surface text-subtle flex items-center justify-center shrink-0">
          {slipHidden ? <Lock size={16} /> : <Icon size={16} />}
        </div>
      )}
      <div className="min-w-0 flex-1 flex flex-col gap-0.5">
        <div className="flex items-start gap-2">
          <span className="text-sm min-w-0 break-words">{title}</span>
          <span className="flex-1" />
          <span className={`text-sm font-medium tabular-nums shrink-0 ${signedClass(item.signed_amount)}`}>{signed(item.signed_amount)}</span>
        </div>
        <div className="text-xs text-subtle flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span>{kindName(item.item_kind)}</span>
          {item.is_reversal && item.item_kind === 'BANK_ITEM' && <Badge size="xs" color="warning">{t('fundTransfer.itemReversal')}</Badge>}
          <span><DateTime value={item.money_date} showTime={false} /></span>
          {item.branch_name && <span>{item.branch_name}</span>}
          {item.reference && <span>{item.reference}</span>}
        </div>
        <div className="text-xs text-subtle flex flex-wrap items-center gap-x-2 gap-y-0.5">
          {item.contract_code && <EntityCodeLink to={links && item.contract_id != null ? `/admin/contracts/search/${item.contract_id}` : null} code={item.contract_code} />}
          {item.bill_code && <EntityCodeLink to={links && item.bill_id != null ? `/admin/accounting/bills/${item.bill_id}` : null} code={item.bill_code} />}
          {item.fund_bill_code && <EntityCodeLink to={links && item.fund_bill_id != null ? `/admin/fund-bills/${item.fund_bill_id}` : null} code={item.fund_bill_code} />}
        </div>
        {item.slip && (
          <div className="text-xs text-subtle">
            {t('installmentPayments.slip')} {item.slip.code_display}
            {item.slip.reviewed_by?.username && item.slip.reviewed_at && (
              <> · {t('fundTransfer.reviewedBy', { name: item.slip.reviewed_by.username })} <DateTime value={item.slip.reviewed_at} /></>
            )}
            {!item.slip.storage_path && <> · {t('installmentPayments.noImage')}</>}
          </div>
        )}
        {slipHidden && <div className="text-xs text-warning-fg" data-testid="transfer-item-slip-hidden">{t('installmentPayments.slipHidden')}</div>}
        {item.cancels_slip_code && <div className="text-xs text-subtle">{t('fundTransfer.cancelsSlip', { code: item.cancels_slip_code })}</div>}
        {item.cancels_payment_transfer && (
          <div className="text-xs text-subtle">
            {t('fundTransfer.cancelsMovedIn')}{' '}
            <EntityCodeLink to={links ? `/admin/fund-bills/${item.cancels_payment_transfer.bill_id}` : null} code={item.cancels_payment_transfer.bill_code} />
          </div>
        )}
        {item.is_released && (
          <div className="text-xs text-subtle flex flex-wrap items-center gap-x-1" data-testid="transfer-item-released">
            <span>{t('fundTransfer.itemReleased')}</span>
            {item.released_by_bill && <EntityCodeLink to={links ? `/admin/fund-bills/${item.released_by_bill.bill_id}` : null} code={item.released_by_bill.bill_code} />}
            {item.next_transfer && (
              <>
                <span>· {t('fundTransfer.itemNext')}</span>
                <EntityCodeLink to={links ? `/admin/fund-bills/${item.next_transfer.bill_id}` : null} code={item.next_transfer.bill_code} />
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** The rows. `links` off inside a form window: a link would leave a half-typed form. */
export function FundTransferItemList({ items, links = true, firstRows = FIRST_ROWS }: {
  items: FundTransferItem[]; links?: boolean; firstRows?: number;
}) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const [lightbox, setLightbox] = useState<number | null>(null);
  const rowKey = (i: FundTransferItem) => `${i.source_table}:${i.source_id}`;
  const slips = useMemo(
    () => items.flatMap(i => (i.slip?.storage_path ? [{ row: rowKey(i), key: normalizeKey(i.slip.storage_path) }] : [])),
    [items],
  );
  const shown = all ? items : items.slice(0, firstRows);
  return (
    <div data-testid="transfer-items">
      {shown.map(i => (
        <ItemRow key={rowKey(i)} item={i} links={links}
          onOpenSlip={() => { const at = slips.findIndex(s => s.row === rowKey(i)); if (at >= 0) setLightbox(at); }} />
      ))}
      {shown.length < items.length && (
        <div className="px-3 py-2 border-t border-line">
          <Button size="sm" variant="ghost" className="w-full" onClick={() => setAll(true)}>
            {t('fundTransfer.showAllItems', { count: items.length })}
          </Button>
        </div>
      )}
      <MediaLightboxKeyGallery open={lightbox !== null} onClose={() => setLightbox(null)} mediaKeys={slips.map(s => s.key)}
        index={lightbox ?? 0} onIndexChange={setLightbox} alt="slip" />
    </div>
  );
}

/** "รายการในใบโยกนี้" on a transfer document (FB-) or its cancellation (FC-). */
export function FundTransferItemsSection({ billId }: { billId: number }) {
  const { t } = useTranslation();
  const countText = useTransferCountText();
  const { data, isLoading, error } = useFundTransferItems(billId);
  return (
    <div className="rounded-md border border-line overflow-hidden" data-testid="transfer-items-section">
      <div className="px-3 py-2 bg-surface flex items-center gap-2">
        <IconText startIcon={<ListChecks />} className="text-sm font-medium">{t('fundTransfer.itemsTitle')}</IconText>
        <span className="flex-1" />
        {data?.items_recorded && <span className="text-xs text-subtle">{countText(data.item_count, data.items_by_kind)}</span>}
      </div>
      {isLoading && (
        <div className="p-6 flex items-center justify-center text-subtler text-sm border-t border-line">
          <Loader2 size={16} className="animate-spin mr-2" />{t('common.loading')}
        </div>
      )}
      {error && <div className="p-3 border-t border-line"><div className="alert alert-danger"><span>{translateApiError(error, t)}</span></div></div>}
      {data && !data.items_recorded && (
        <div className="p-3 border-t border-line">
          <div className="alert alert-info" data-testid="transfer-items-not-recorded"><span>{t('fundTransfer.itemsNotRecorded')}</span></div>
        </div>
      )}
      {data?.items_recorded && (
        <>
          {!data.items_match && (
            <div className="p-3 border-t border-line">
              <div className="alert alert-danger" data-testid="transfer-items-mismatch">
                <AlertTriangle size={16} className="shrink-0" /><span>{t('fundTransfer.itemsMismatch')}</span>
              </div>
            </div>
          )}
          <div className="px-3 py-2.5 border-t border-line flex flex-col gap-2">
            <FundTransferKinds byKind={data.items_by_kind} />
            <div className="pt-2 border-t border-line flex items-baseline gap-2 text-sm font-semibold">
              <span>{t('fundTransfer.itemsTotal')}</span><span className="flex-1" />
              <span className="tabular-nums">{fmtCurrency(data.items_total)}</span>
            </div>
          </div>
          <FundTransferItemList items={data.items} />
        </>
      )}
    </div>
  );
}
