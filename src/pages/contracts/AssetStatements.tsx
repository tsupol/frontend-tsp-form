// บันทึกยืนยันข้อเท็จจริงเกี่ยวกับทรัพย์สินที่เช่า (UI_SUMMARY/182): the renter
// cannot present the leased device. The statements on the contract, each with
// its state, plus the button that opens the issue window. Sits after the
// termination-notice box (170): same moment, same people.
//
// · The issue button follows `can_start` only, void follows `can_void` only —
//   the screen never decides rights from the user's role.
// · A deal-partner shop can't call these RPCs (403 by design): no request, no
//   box. Also no box when the list is refused, or when the user can't issue
//   and there is nothing to look at.
// · COLLECTING = waiting for the customer (view · show QR again · void) ·
//   SEALED = signed (print · when/where signed · complaint deadline) ·
//   VOIDED = greyed, reason only.
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, IconText, Modal, TextArea } from 'tsp-form';
import { FileSignature, Printer, QrCode, Ban, Loader2, Download, X, MapPin, ExternalLink, Eye } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { beMediaContractPdf, openPdfInNewTab, BeMediaError } from '../../lib/beMedia';
import { useAuth } from '../../contexts/AuthContext';
import { DateTime } from '../../components/DateTime';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { PdfCanvasViewer } from '../../components/PdfCanvasViewer';
import { ActionDoneView } from './ActionDoneView';
import { IssueAssetStatementModal } from './IssueAssetStatementModal';

export type AssetStatementStatus = 'COLLECTING' | 'SEALED' | 'VOIDED';

export interface AssetStatement {
  signing_id: number;
  code_display: string;
  status: AssetStatementStatus;
  created_at: string;
  created_by_name: string | null;
  inspected_at: string;
  expires_at: string | null;
  is_expired: boolean;
  lessee_signed_at: string | null;
  lessee_gps: { lat: string; lng: string } | null;
  sealed_at: string | null;
  complaint_deadline: string | null;
  voided_at: string | null;
  /** mig 1951: why it was voided — REISSUED · STAFF · EXPIRED · OTHER; null when not voided. */
  void_code: string | null;
  /** Only the text the issuer typed when voiding; null otherwise. */
  void_reason: string | null;
  can_void: boolean;
}

export interface AssetStatementList { contract_id: number; can_start: boolean; items: AssetStatement[] }

export const assetStatementsKey = (contractId: number) => ['contract-asset-statements', contractId];

export const VOID_REASON_MAX = 200;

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
  if (err instanceof BeMediaError) return t(err.code, { ns: 'apiErrors', defaultValue: t('assetStatement.failed') });
  if (err instanceof ApiError) {
    const viaCode = err.code ? t(err.code, { ns: 'apiErrors', defaultValue: '' }) : '';
    return viaCode || translateApiError(err, t) || err.message;
  }
  return err instanceof Error ? err.message : String(err);
}

export function AssetStatements({ contractId, contractCode }: { contractId: number; contractCode: string | null }) {
  const { t } = useTranslation();
  const { isDealPartner } = useAuth();
  // `reopen` = show the QR of the waiting statement again (no new date-time).
  const [issue, setIssue] = useState<{ open: boolean; reopen: boolean }>({ open: false, reopen: false });
  const [pdfTarget, setPdfTarget] = useState<AssetStatement | null>(null);
  const [voidTarget, setVoidTarget] = useState<AssetStatement | null>(null);

  const listQuery = useQuery({
    queryKey: assetStatementsKey(contractId),
    queryFn: () => apiClient.rpc<AssetStatementList>('fn_contract_asset_statement_list', { p_contract_id: contractId }),
    enabled: !isDealPartner,
    retry: false,
  });

  const data = listQuery.data;
  if (isDealPartner || !data) return null;
  if (!data.can_start && data.items.length === 0) return null;

  // In place by default; ctrl/cmd or middle click → a new tab.
  const openPdf = async (s: AssetStatement, newTab: boolean) => {
    if (newTab && await openPdfInNewTab(() => beMediaContractPdf({ contractId, signingId: s.signing_id }))) return;
    setPdfTarget(s);
  };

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
            <StatementRow
              key={s.signing_id}
              s={s}
              canShowQr={data.can_start}
              onPdf={(newTab) => openPdf(s, newTab)}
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
      <StatementPdfModal contractId={contractId} statement={pdfTarget} onClose={() => setPdfTarget(null)} />
      <VoidModal statement={voidTarget} contractId={contractId} onClose={() => setVoidTarget(null)} />
    </div>
  );
}

function StatusBadge({ s }: { s: AssetStatement }) {
  const { t } = useTranslation();
  if (s.status === 'SEALED') return <Badge size="xs" color="success">{t('assetStatement.status.SEALED')}</Badge>;
  if (s.status === 'VOIDED') return <Badge size="xs" color="default">{t('assetStatement.status.VOIDED')}</Badge>;
  // Expired: the customer can no longer sign — a new one has to be issued.
  if (s.is_expired) return <Badge size="xs" color="danger" variant="outline">{t('assetStatement.expired')}</Badge>;
  return <Badge size="xs" color="warning">{t('assetStatement.status.COLLECTING')}</Badge>;
}

function StatementRow({ s, canShowQr, onPdf, onQr, onVoid }: {
  s: AssetStatement;
  canShowQr: boolean;
  onPdf: (newTab: boolean) => void;
  onQr: () => void;
  onVoid: () => void;
}) {
  const { t } = useTranslation();
  const voided = s.status === 'VOIDED';
  const sealed = s.status === 'SEALED';
  const waiting = s.status === 'COLLECTING' && !s.is_expired;
  const left = s.complaint_deadline ? daysUntil(s.complaint_deadline) : null;
  const deadlineNear = left !== null && left < DEADLINE_WARN_DAYS;

  const pdfButton = (label: string, icon: ReactNode) => (
    <Button
      size="sm"
      variant="outline"
      startIcon={icon}
      onAuxClick={(e) => { if (e.button === 1) { e.preventDefault(); onPdf(true); } }}
      onClick={(e) => onPdf(e.ctrlKey || e.metaKey)}
    >
      {label}
    </Button>
  );

  return (
    <div className="py-3 flex flex-col gap-1.5" data-testid={`asset-statement-${s.signing_id}`}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className={`font-semibold ${voided ? 'text-subtle line-through' : 'text-fg'}`}>{s.code_display}</span>
        <StatusBadge s={s} />
        <span className="text-xs text-subtle">
          <DateTime value={s.created_at} />{s.created_by_name ? ` · ${s.created_by_name}` : ''}
        </span>
      </div>
      <div className={`text-sm ${voided ? 'text-subtle' : 'text-fg'}`}>
        <span className="text-subtle">{t('assetStatement.inspectedAt')}: </span>
        <DateTime value={s.inspected_at} />
      </div>

      {sealed && s.complaint_deadline && (
        <div className={`text-sm font-medium ${deadlineNear ? 'text-danger-fg' : 'text-fg'}`} data-testid="complaint-deadline">
          {t('assetStatement.complaintBy')} <DateTime value={s.complaint_deadline} showTime={false} />
        </div>
      )}
      {sealed && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          {s.lessee_signed_at && (
            <span className="text-subtle">{t('assetStatement.signedAt')} <DateTime value={s.lessee_signed_at} /></span>
          )}
          {s.lessee_gps && (
            <a
              href={`https://www.google.com/maps?q=${encodeURIComponent(s.lessee_gps.lat)},${encodeURIComponent(s.lessee_gps.lng)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary-fg hover:underline"
            >
              <IconText startIcon={<MapPin />} endIcon={<ExternalLink />}>{t('assetStatement.signedWhere')}</IconText>
            </a>
          )}
        </div>
      )}
      {waiting && s.expires_at && (
        <div className="text-xs text-subtle">
          {t('assetStatement.waitingUntil')} <DateTime value={s.expires_at} />
        </div>
      )}
      {s.status === 'COLLECTING' && s.is_expired && (
        <div className="text-xs text-danger-fg">{t('assetStatement.expiredHint')}</div>
      )}
      {voided && (
        <div className="text-xs text-subtle">
          {t('assetStatement.voidedAt')} <DateTime value={s.voided_at} />
          {s.void_code ? ` · ${t(`assetStatement.voidCode.${s.void_code}`, { defaultValue: t('assetStatement.voidCode.OTHER') })}` : ''}
          {s.void_reason ? ` · ${s.void_reason}` : ''}
        </div>
      )}

      {!voided && (sealed || waiting || s.can_void) && (
        <div className="flex flex-wrap items-center gap-2 mt-0.5">
          {sealed && pdfButton(t('assetStatement.print'), <Printer size={14} />)}
          {waiting && pdfButton(t('assetStatement.view'), <Eye size={14} />)}
          {waiting && canShowQr && (
            <Button size="sm" variant="outline" startIcon={<QrCode size={14} />} onClick={onQr}>
              {t('assetStatement.showQr')}
            </Button>
          )}
          {s.can_void && (
            <Button size="sm" variant="ghost" color="danger" startIcon={<Ban size={14} />} onClick={onVoid}>
              {t('assetStatement.void')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

// ── The statement as a PDF, shown in place ───────────────────────────────
function StatementPdfModal({ contractId, statement, onClose }: {
  contractId: number;
  statement: AssetStatement | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const open = !!statement;

  useEffect(() => {
    if (!statement) return;
    let cancelled = false;
    let created: string | null = null;
    setCode(statement.code_display);
    setLoading(true);
    setErrMsg(null);
    setBlobUrl(null);
    beMediaContractPdf({ contractId, signingId: statement.signing_id })
      .then(blob => { if (cancelled) return; created = URL.createObjectURL(blob); setBlobUrl(created); })
      .catch(err => { if (!cancelled) setErrMsg(assetStatementErrText(err, t)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; if (created) URL.revokeObjectURL(created); };
  }, [statement, contractId, t]);

  const download = () => {
    if (!blobUrl) return;
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = `${code || 'asset-statement'}.pdf`;
    a.click();
  };

  return (
    <Modal open={open} onClose={onClose} width="100vw" height="100dvh" maxWidth="100vw" maxHeight="100dvh" ariaLabel={t('assetStatement.title')}>
      <div className="modal-header">
        <h2 className="modal-title">
          {t('assetStatement.title')}
          {code && <span className="ml-2 text-sm font-normal text-subtle">{code}</span>}
        </h2>
        <button type="button" className="modal-close-btn" onClick={onClose} aria-label={t('common.close')}><X size={20} /></button>
      </div>
      <div className="modal-content" style={{ padding: 0, display: 'flex', flexDirection: 'column' }}>
        {loading && (
          <div className="flex items-center justify-center py-10 text-subtle">
            <Loader2 size={20} className="animate-spin mr-2" />
            <span>{t('common.loading')}</span>
          </div>
        )}
        {blobUrl && !loading && (
          <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
            <PdfCanvasViewer src={blobUrl} loadingText={t('common.loading')} />
          </div>
        )}
      </div>
      <ModalErrorBand message={!loading ? errMsg : null} />
      <div className="modal-footer">
        <Button variant="outline" startIcon={<Download size={16} />} onClick={download} disabled={!blobUrl}>
          {t('evidenceDocs.download')}
        </Button>
        <Button onClick={onClose}>{t('common.close')}</Button>
      </div>
    </Modal>
  );
}

// ── Void a statement the customer hasn't signed ──────────────────────────
function VoidModal({ statement, contractId, onClose }: { statement: AssetStatement | null; contractId: number; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [view, setView] = useState<'form' | 'done'>('form');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [confirmClose, setConfirmClose] = useState(false);
  const open = !!statement;

  useEffect(() => {
    if (!statement) return;
    setView('form');
    setReason('');
    setCode(statement.code_display);
    setError(null);
    setConfirmClose(false);
  }, [statement]);

  const trimmed = reason.trim();

  const submit = async () => {
    if (!statement || saving) return;
    setSaving(true);
    setError(null);
    try {
      await apiClient.rpc('ops_asset_statement_void', { p_signing_id: statement.signing_id, p_reason: trimmed || null });
      setView('done');
    } catch (err) {
      setError(assetStatementErrText(err, t));
    } finally {
      setSaving(false);
      // Also on failure: a "not collecting" answer means the list is stale.
      qc.invalidateQueries({ queryKey: assetStatementsKey(contractId) });
    }
  };

  const forceClose = () => { setConfirmClose(false); onClose(); };
  const handleClose = () => {
    if (saving) return;
    if (view === 'form' && reason.length > 0) { setConfirmClose(true); return; }
    forceClose();
  };

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="28rem" width="100%" ariaLabel={t('assetStatement.voidTitle')}>
        <div className="modal-header">
          <h2 className="modal-title">{t('assetStatement.voidTitle')}</h2>
          <button type="button" className="modal-close-btn" onClick={handleClose} aria-label={t('common.close')}>&times;</button>
        </div>
        {view === 'form' ? (
          <>
            <div className="modal-content flex flex-col gap-3">
              <div className="bg-surface border border-line rounded-md px-3 py-2">
                <div className="font-semibold">{code}</div>
              </div>
              <p className="text-sm text-subtle">{t('assetStatement.voidHint')}</p>
              <div className="flex flex-col gap-1">
                <label className="form-label">
                  {t('assetStatement.voidReason')}
                  <span className="text-subtler font-normal"> ({t('common.optional')})</span>
                </label>
                <TextArea value={reason} onChange={e => setReason(e.target.value)} maxLength={VOID_REASON_MAX} rows={3} className="w-full" />
                <span className="ml-auto text-xs text-subtle">{reason.length} / {VOID_REASON_MAX}</span>
              </div>
            </div>
            <ModalErrorBand message={error} onDismiss={() => setError(null)} />
            <div className="modal-footer">
              <Button variant="ghost" onClick={handleClose}>{t('common.cancel')}</Button>
              <Button
                color="danger"
                onClick={submit}
                disabled={saving}
                startIcon={saving ? <Loader2 size={16} className="animate-spin" /> : <Ban size={16} />}
              >
                {t('assetStatement.voidConfirm')}
              </Button>
            </div>
          </>
        ) : (
          <ActionDoneView
            headline={t('assetStatement.voidDone')}
            contractCode={code}
            tone="warning"
            detailRows={trimmed ? [{ label: t('assetStatement.voidReason'), value: trimmed }] : []}
            onClose={forceClose}
          />
        )}
      </Modal>
      <Modal open={confirmClose} onClose={() => setConfirmClose(false)} maxWidth="24rem" width="100%" ariaLabel={t('common.unsavedChanges')}>
        <div className="modal-header"><h2 className="modal-title">{t('common.unsavedChanges')}</h2></div>
        <div className="modal-content"><p>{t('common.unsavedChangesMessage')}</p></div>
        <div className="modal-footer">
          <Button variant="ghost" onClick={() => setConfirmClose(false)}>{t('common.cancel')}</Button>
          <Button color="danger" onClick={forceClose}>{t('common.discard')}</Button>
        </div>
      </Modal>
    </>
  );
}
