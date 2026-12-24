// ============================================================================
// useBillPaper — print or download the paper of a bill, on any page that shows one.
//
// Two papers exist. Most bills: the receipt built from v_bill_detail. A PAID damage bill of a fund
// contract: ใบรับเงินค่าชดใช้ความเสียหาย (WO 2026-12-24, mig 2081) — its old receipt lists the fund /
// company split, which the customer must never see. Which one is decided here, at the press, from
// fn_fund_damage_receipt_list alone (never from the bill's type, status or lines), so no page can
// hand out the wrong paper. The list is asked only for a contract in a fund company's branch, and
// never for a deal-partner shop (the backend refuses it).
//
// Render `portal` once in the host: it holds the paper while the print window is open. Download is
// a real PDF: iPad Safari can't isolate the receipt for window.print().
// Every press reads fresh data. Errors show as a danger snackbar.
// ============================================================================

import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSnackbarContext } from 'tsp-form';
import { apiClient, ApiError } from '../lib/api';
import { translateApiErrorNoRaw } from '../lib/apiErrors';
import type { BillDoc } from '../lib/billDoc';
import { buildBillDocFromDetail, type BillDetailBranch, type BillDetailLike } from '../lib/billDetailToDoc';
import { downloadBillDocPdf } from '../lib/billDocPdf';
import { buildDamageReceiptDoc, type DamageReceipt } from '../lib/damageReceiptDoc';
import { printWithMarker } from '../lib/printDoc';
import { BillDocRenderer } from '../components/BillDocRenderer';
import { useAuth } from '../contexts/AuthContext';
import { branchTypeQuery, useBranchIsPartner } from './useAllowedPaymentMethods';

type BillDetailRow = BillDetailLike & { branch_id: number | null; contract_id: number | null };

/** fn_fund_damage_receipt_list: the contract's paid, confirmed, not cancelled damage bills. */
interface DamageReceiptList {
  contract_id: number;
  items: { seq: number; bill_id: number; bill_code: string; amount: number; paid_at: string }[];
}

export type BillPaperKind = 'print' | 'pdf';

export const damageReceiptsKey = (contractId: number) => ['damage-receipts', contractId] as const;

const damageReceiptsQuery = (contractId: number) => ({
  queryKey: damageReceiptsKey(contractId),
  queryFn: () => apiClient.rpc<DamageReceiptList>('fn_fund_damage_receipt_list', { p_contract_id: contractId }),
  staleTime: 0,
  retry: false,
});

const NONE: ReadonlySet<number> = new Set();

/**
 * Which bills of this contract have a damage receipt, to name their buttons. Quiet: while it loads
 * or when it fails the set is empty (a payment that just went through must never look failed).
 * `isFund` when the caller already knows; otherwise the contract's branch answers it.
 */
export function useDamageReceiptBills({ contractId, branchId, isFund, enabled = true }: {
  contractId: number | null | undefined;
  branchId?: number | null;
  isFund?: boolean;
  enabled?: boolean;
}): ReadonlySet<number> {
  const { user } = useAuth();
  const canAsk = enabled && contractId != null && user?.db_role !== 'nnf_partner';
  const { isFundBranch } = useBranchIsPartner(canAsk && isFund === undefined ? branchId : null);
  const { data } = useQuery({
    ...damageReceiptsQuery(contractId ?? 0),
    enabled: canAsk && (isFund ?? isFundBranch) === true,
  });
  return useMemo(() => (data ? new Set(data.items.map(i => i.bill_id)) : NONE), [data]);
}

export function useBillPaper() {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { addSnackbar } = useSnackbarContext();
  const [busy, setBusy] = useState<{ billId: number; kind: BillPaperKind } | null>(null);
  const busyRef = useRef(false);
  const [paper, setPaper] = useState<BillDoc | null>(null);
  const isPartner = user?.db_role === 'nnf_partner';

  const load = useCallback(async (billId: number): Promise<{ doc: BillDoc; fileName: string } | null> => {
    const bill = await queryClient.fetchQuery({
      queryKey: ['bill-detail', billId],
      queryFn: () => apiClient.get<BillDetailRow[]>(`/v_bill_detail?bill_id=eq.${billId}`).then(rows => rows[0] ?? null),
      staleTime: 0,
    });
    if (!bill) return null;

    if (!isPartner && bill.contract_id != null && bill.branch_id != null) {
      const branch = await queryClient.fetchQuery(branchTypeQuery(bill.branch_id));
      if (branch?.company_type === 'FINANCIER') {
        const list = await queryClient.fetchQuery(damageReceiptsQuery(bill.contract_id));
        if (list.items.some(i => i.bill_id === billId)) {
          try {
            // Never cached: the table of receipts has to be the latest one.
            const receipt = await apiClient.rpc<DamageReceipt>('fn_fund_damage_receipt_render', { p_bill_id: billId });
            return { doc: buildDamageReceiptDoc(receipt), fileName: receipt.receipt_no };
          } catch (err) {
            // Cancelled a moment ago: the bill and its button have to be read again.
            if (err instanceof ApiError && err.code === 'SALE.STATE.DAMAGE_RECEIPT_NOT_AVAILABLE') {
              void queryClient.invalidateQueries({ queryKey: damageReceiptsKey(bill.contract_id) });
              void queryClient.invalidateQueries({ queryKey: ['contract-bills', bill.contract_id] });
              void queryClient.invalidateQueries({ queryKey: ['accounting', 'bill-detail', billId] });
            }
            throw err;
          }
        }
      }
    }

    const branch = bill.branch_id == null
      ? null
      : await queryClient.fetchQuery({
          queryKey: ['branch-info', bill.branch_id],
          queryFn: () => apiClient
            .get<BillDetailBranch[]>(`/v_branches?id=eq.${bill.branch_id}&select=id,name,address`)
            .then(b => b[0] ?? null),
          staleTime: 5 * 60 * 1000,
        });
    return { doc: buildBillDocFromDetail(bill, branch ?? null, t, i18n.language), fileName: bill.bill_code_display || `bill-${billId}` };
  }, [queryClient, isPartner, t, i18n.language]);

  const run = useCallback(async (billId: number | null | undefined, kind: BillPaperKind) => {
    if (billId == null || busyRef.current) return;
    busyRef.current = true;
    setBusy({ billId, kind });
    try {
      const out = await load(billId);
      if (!out) return;
      if (kind === 'pdf') {
        await downloadBillDocPdf(out.doc, t, out.fileName);
        return;
      }
      setPaper(out.doc);
      // Two frames: React commits the paper and the browser paints it before the print window opens.
      await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      printWithMarker('bill');
    } catch (err) {
      const message = err instanceof ApiError ? translateApiErrorNoRaw(err, t) : t('damageReceipt.loadFailed');
      addSnackbar({ message: <div className="alert alert-danger">{message}</div> });
    } finally {
      setPaper(null);
      setBusy(null);
      busyRef.current = false;
    }
  }, [load, t, addSnackbar]);

  const print = useCallback((billId: number | null | undefined) => run(billId, 'print'), [run]);
  const download = useCallback((billId: number | null | undefined) => run(billId, 'pdf'), [run]);
  const isBusy = (billId: number, kind: BillPaperKind) => busy?.billId === billId && busy.kind === kind;

  const portal: ReactNode = paper && createPortal(
    <div className="print-only-receipt" aria-hidden>
      <BillDocRenderer doc={paper} hidePrintButton />
    </div>,
    document.body,
  );

  return { print, download, isBusy, busy: busy != null, portal };
}

export type BillPaper = ReturnType<typeof useBillPaper>;
