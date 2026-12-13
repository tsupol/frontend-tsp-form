// บันทึกยืนยันข้อเท็จจริงเกี่ยวกับทรัพย์สินที่เช่า (UI_SUMMARY/182): the renter
// cannot present the leased device. The statements on the contract, each with
// its state, plus the button that opens the issue window. Sits after the
// termination-notice box (170): same moment, same people.
//
// The box rows, PDF / void windows and the issue window's sign + done steps
// are shared with the store handover sheet (183) — `SignDocs.tsx`.
//
// · The issue button follows `can_start` only, void follows `can_void` only —
//   the screen never decides rights from the user's role.
// · A deal-partner shop can't call these RPCs (403 by design): no request, no
//   box. Also no box when the list is refused, or when the user can't issue
//   and there is nothing to look at.
// · SEALED adds the complaint deadline (red under 14 days).
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from 'tsp-form';
import { FileSignature } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { DateTime } from '../../components/DateTime';
import { IssueAssetStatementModal } from './IssueAssetStatementModal';
import {
  SignDocRow, SignDocPdfModal, SignDocVoidModal, useSignDocList, openPdf, signingPdf, signDocErrText,
  type SignDocItem, type SignDocList, type SignDocKind, type PdfTarget,
} from './SignDocs';

export type AssetStatementStatus = SignDocItem['status'];

export interface AssetStatement extends SignDocItem {
  inspected_at: string;
  complaint_deadline: string | null;
}

export type AssetStatementList = SignDocList<AssetStatement>;

export const assetStatementsKey = (contractId: number) => ['contract-asset-statements', contractId];

export const ASSET_STATEMENT_KIND: SignDocKind = {
  i18n: 'assetStatement',
  listRpc: 'fn_contract_asset_statement_list',
  startRpc: 'ops_asset_statement_start',
  voidRpc: 'ops_asset_statement_void',
  queryKey: assetStatementsKey,
  testId: 'asset-statement',
  // Asking for a QR with no statement waiting is refused with this generic code (§4).
  qrDeniedKey: 'assetStatement.qrNeedsIssue',
};

/** The owner asked for a red deadline once fewer than 14 days are left. */
const DEADLINE_WARN_DAYS = 14;
function daysUntil(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  const end = new Date(y, m - 1, d);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((end.getTime() - today.getTime()) / 86_400_000);
}

/** Errors are translated from `error.code` (§4), never the database's message. */
export function assetStatementErrText(err: unknown, t: ReturnType<typeof useTranslation>['t']): string {
  return signDocErrText(err, t, ASSET_STATEMENT_KIND.i18n);
}

export function AssetStatements({ contractId, contractCode }: { contractId: number; contractCode: string | null }) {
  const { t } = useTranslation();
  const { isDealPartner } = useAuth();
  // `reopen` = show the QR of the waiting statement again (no new date-time).
  const [issue, setIssue] = useState<{ open: boolean; reopen: boolean }>({ open: false, reopen: false });
  const [pdfTarget, setPdfTarget] = useState<PdfTarget | null>(null);
  const [voidTarget, setVoidTarget] = useState<AssetStatement | null>(null);

  const listQuery = useSignDocList<AssetStatementList>(ASSET_STATEMENT_KIND, contractId, { enabled: !isDealPartner });

  const data = listQuery.data;
  if (isDealPartner || !data) return null;
  if (!data.can_start && data.items.length === 0) return null;

  const pdfOf = (s: AssetStatement): PdfTarget => ({
    title: t('assetStatement.title'),
    code: s.code_display,
    fileName: `${s.code_display || 'asset-statement'}.pdf`,
    fetchPdf: signingPdf(contractId, s.signing_id),
  });

  return (
    <div className="border border-line rounded-md px-4 py-3 flex flex-col gap-3" data-testid="asset-statements">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold text-fg">{t('assetStatement.title')}</h3>
          <p className="text-xs text-subtle mt-0.5">{t('assetStatement.boxHint')}</p>
        </div>
        {data.can_start && (
          <Button size="sm" variant="outline" startIcon={<FileSignature size={14} />} onClick={() => setIssue({ open: true, reopen: false })}>
            {t('assetStatement.issueButton')}
          </Button>
        )}
      </div>

      {data.items.length > 0 && (
        <div className="flex flex-col divide-y divide-line border-t border-line">
          {data.items.map(s => (
            <SignDocRow
              key={s.signing_id}
              kind={ASSET_STATEMENT_KIND}
              s={s}
              canShowQr={data.can_start}
              detail={<StatementDetail s={s} />}
              sealedExtra={<ComplaintDeadline s={s} />}
              onPdf={(newTab) => { void openPdf(pdfOf(s), newTab, setPdfTarget); }}
              onQr={() => setIssue({ open: true, reopen: true })}
              onVoid={() => setVoidTarget(s)}
            />
          ))}
        </div>
      )}

      <IssueAssetStatementModal
        open={issue.open}
        reopen={issue.reopen}
        onClose={() => setIssue(prev => ({ ...prev, open: false }))}
        contractId={contractId}
        contractCode={contractCode}
      />
      <SignDocPdfModal kind={ASSET_STATEMENT_KIND} target={pdfTarget} onClose={() => setPdfTarget(null)} />
      <SignDocVoidModal kind={ASSET_STATEMENT_KIND} item={voidTarget} contractId={contractId} onClose={() => setVoidTarget(null)} />
    </div>
  );
}

function StatementDetail({ s }: { s: AssetStatement }) {
  const { t } = useTranslation();
  return (
    <div className={`text-sm ${s.status === 'VOIDED' ? 'text-subtle' : 'text-fg'}`}>
      <span className="text-subtle">{t('assetStatement.inspectedAt')}: </span>
      <DateTime value={s.inspected_at} />
    </div>
  );
}

function ComplaintDeadline({ s }: { s: AssetStatement }) {
  const { t } = useTranslation();
  if (!s.complaint_deadline) return null;
  const deadlineNear = daysUntil(s.complaint_deadline) < DEADLINE_WARN_DAYS;
  return (
    <div className={`text-sm font-medium ${deadlineNear ? 'text-danger-fg' : 'text-fg'}`} data-testid="complaint-deadline">
      {t('assetStatement.complaintBy')} <DateTime value={s.complaint_deadline} showTime={false} />
    </div>
  );
}
