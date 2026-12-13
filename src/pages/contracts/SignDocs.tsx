// One-page documents the customer signs on their phone by QR, issued from the
// contract page: the fact statement (UI_SUMMARY/182) and the store handover
// sheet (183). Both come in the same shape — a list RPC (`can_start`, items
// with COLLECTING / SEALED / VOIDED), a start RPC that answers the `mint`
// block for the QR, a void RPC — so the box rows, the PDF window, the void
// window and the issue window (form → PDF + QR → signed) live here once.
// Each document passes a `SignDocKind` (RPC names, query key, i18n prefix)
// and fills the slots that differ: what a row says, the form, the done rows.
//
// · Buttons follow `can_start` / `can_void` only — the screen never decides
//   rights from the user's role.
// · COLLECTING = waiting for the customer (view · show QR again · void) ·
//   SEALED = signed (print · when/where signed) · VOIDED = greyed, reason only.
// · Errors are translated from `error.code`, never the database's message.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, IconText, Input, Modal, TextArea } from 'tsp-form';
import { QRCodeSVG } from 'qrcode.react';
import { Printer, QrCode, Ban, Loader2, Download, X, MapPin, ExternalLink, Eye, FileSignature, Copy, Check, Smartphone, XCircle } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { formatDateTime } from '../../lib/format';
import { beMediaContractPdf, openPdfInNewTab, BeMediaError } from '../../lib/beMedia';
import { DateTime } from '../../components/DateTime';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { PdfCanvasViewer } from '../../components/PdfCanvasViewer';
import { ActionDoneView, type ActionDoneSecondaryAction } from './ActionDoneView';
import { useMobileCaptureSession } from './workspace/useMobileCaptureSession';
import { middleClick } from '../../lib/middleClick';

type TFn = ReturnType<typeof useTranslation>['t'];

export type SignDocStatus = 'COLLECTING' | 'SEALED' | 'VOIDED';

/** The fields every list item carries; each document adds its own. */
export interface SignDocItem {
  signing_id: number;
  code_display: string;
  status: SignDocStatus;
  created_at: string;
  created_by_name: string | null;
  expires_at: string | null;
  is_expired: boolean;
  lessee_signed_at: string | null;
  lessee_gps: { lat: string; lng: string } | null;
  sealed_at: string | null;
  voided_at: string | null;
  /** Why it was voided — REISSUED · STAFF · EXPIRED · OTHER; null when not voided. */
  void_code: string | null;
  /** Only the text the issuer typed when voiding; null otherwise. */
  void_reason: string | null;
  can_void: boolean;
}

export interface SignDocList<T extends SignDocItem = SignDocItem> {
  contract_id: number;
  can_start: boolean;
  items: T[];
}

/** The start RPC's answer, common part. */
export interface SignDocStart {
  signing_id: number;
  code_display: string;
  contract_id: number;
  expires_at: string;
  reused: boolean;
  mint: { p_entity_type: string; p_entity_id: number; p_meta: Record<string, unknown> };
  next_action: string;
}

export interface SignDocKind {
  /** i18n key prefix: `${i18n}.status.SEALED`, `${i18n}.voidTitle`, … */
  i18n: string;
  listRpc: string;
  startRpc: string;
  voidRpc: string;
  queryKey: (contractId: number) => unknown[];
  /** data-testid prefix for the box and its rows. */
  testId: string;
  /** i18n key shown when the QR mint answers CORE.AUTH.PERMISSION_DENIED. */
  qrDeniedKey: string;
}

export const VOID_REASON_MAX = 200;

export function signDocErrText(err: unknown, t: TFn, i18n: string): string {
  if (err instanceof BeMediaError) return t(err.code, { ns: 'apiErrors', defaultValue: t(`${i18n}.failed`) });
  if (err instanceof ApiError) {
    const viaCode = err.code ? t(err.code, { ns: 'apiErrors', defaultValue: '' }) : '';
    return viaCode || translateApiError(err, t) || err.message;
  }
  return err instanceof Error ? err.message : String(err);
}

/** The list, one query per document kind and contract. Every reader (box,
 *  banner, the issue window's 5 s poll) shares this key. */
export function useSignDocList<L extends SignDocList>(
  kind: SignDocKind,
  contractId: number,
  opts: { enabled: boolean; refetchInterval?: number | false },
) {
  return useQuery({
    queryKey: kind.queryKey(contractId),
    queryFn: () => apiClient.rpc<L>(kind.listRpc, { p_contract_id: contractId }),
    enabled: opts.enabled,
    refetchInterval: opts.refetchInterval,
    retry: false,
  });
}

export function SignDocStatusBadge({ kind, s }: { kind: SignDocKind; s: SignDocItem }) {
  const { t } = useTranslation();
  const p = kind.i18n;
  if (s.status === 'SEALED') return <Badge size="xs" color="success">{t(`${p}.status.SEALED`)}</Badge>;
  if (s.status === 'VOIDED') return <Badge size="xs" color="default">{t(`${p}.status.VOIDED`)}</Badge>;
  // Expired: the customer can no longer sign — a new one has to be issued.
  if (s.is_expired) return <Badge size="xs" color="danger" variant="outline">{t(`${p}.expired`)}</Badge>;
  return <Badge size="xs" color="warning">{t(`${p}.status.COLLECTING`)}</Badge>;
}

/** One document in the box. `detail` = the document's own lines under the
 *  code; `sealedExtra` = lines only a signed one has (above when/where). */
export function SignDocRow({ kind, s, canShowQr, detail, sealedExtra, onPdf, onQr, onVoid }: {
  kind: SignDocKind;
  s: SignDocItem;
  canShowQr: boolean;
  detail?: ReactNode;
  sealedExtra?: ReactNode;
  onPdf: (newTab: boolean) => void;
  onQr: () => void;
  onVoid: () => void;
}) {
  const { t } = useTranslation();
  const p = kind.i18n;
  const voided = s.status === 'VOIDED';
  const sealed = s.status === 'SEALED';
  const waiting = s.status === 'COLLECTING' && !s.is_expired;

  const pdfButton = (label: string, icon: ReactNode) => (
    <Button
      size="sm"
      variant="outline"
      startIcon={icon}
      {...middleClick(() => onPdf(true))}
      onClick={(e) => onPdf(e.ctrlKey || e.metaKey)}
    >
      {label}
    </Button>
  );

  return (
    <div className="py-3 flex flex-col gap-1.5" data-testid={`${kind.testId}-${s.signing_id}`}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className={`font-semibold ${voided ? 'text-subtle line-through' : 'text-fg'}`}>{s.code_display}</span>
        <SignDocStatusBadge kind={kind} s={s} />
        <span className="text-xs text-subtle">
          <DateTime value={s.created_at} />{s.created_by_name ? ` · ${s.created_by_name}` : ''}
        </span>
      </div>
      {detail}

      {sealed && sealedExtra}
      {sealed && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          {s.lessee_signed_at && (
            <span className="text-subtle">{t(`${p}.signedAt`)} <DateTime value={s.lessee_signed_at} /></span>
          )}
          {s.lessee_gps && (
            <a
              href={`https://www.google.com/maps?q=${encodeURIComponent(s.lessee_gps.lat)},${encodeURIComponent(s.lessee_gps.lng)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary-fg hover:underline"
            >
              <IconText startIcon={<MapPin />} endIcon={<ExternalLink />}>{t(`${p}.signedWhere`)}</IconText>
            </a>
          )}
        </div>
      )}
      {waiting && s.expires_at && (
        <div className="text-xs text-subtle">
          {t(`${p}.waitingUntil`)} <DateTime value={s.expires_at} />
        </div>
      )}
      {s.status === 'COLLECTING' && s.is_expired && (
        <div className="text-xs text-danger-fg">{t(`${p}.expiredHint`)}</div>
      )}
      {voided && (
        <div className="text-xs text-subtle">
          {t(`${p}.voidedAt`)} <DateTime value={s.voided_at} />
          {s.void_code ? ` · ${t(`${p}.voidCode.${s.void_code}`, { defaultValue: t(`${p}.voidCode.OTHER`) })}` : ''}
          {s.void_reason ? ` · ${s.void_reason}` : ''}
        </div>
      )}

      {!voided && (sealed || waiting || s.can_void) && (
        <div className="flex flex-wrap items-center gap-2 mt-0.5">
          {sealed && pdfButton(t(`${p}.print`), <Printer size={14} />)}
          {waiting && pdfButton(t(`${p}.view`), <Eye size={14} />)}
          {waiting && canShowQr && (
            <Button size="sm" variant="outline" startIcon={<QrCode size={14} />} onClick={onQr}>
              {t(`${p}.showQr`)}
            </Button>
          )}
          {s.can_void && (
            <Button size="sm" variant="ghost" color="danger" startIcon={<Ban size={14} />} onClick={onVoid}>
              {t(`${p}.void`)}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/** What the PDF window shows: any server-rendered document. */
export interface PdfTarget {
  title: string;
  code: string;
  fileName: string;
  fetchPdf: () => Promise<Blob>;
}

/** A row's PDF fetcher: the signing's own page (SAMPLE watermark until signed). */
export const signingPdf = (contractId: number, signingId: number) =>
  () => beMediaContractPdf({ contractId, signingId });

/** In place by default; ctrl/cmd or middle click → a new tab (falls back to
 *  in place when the browser blocks the tab). */
export async function openPdf(target: PdfTarget, newTab: boolean, showInPlace: (t: PdfTarget) => void) {
  if (newTab && await openPdfInNewTab(target.fetchPdf)) return;
  showInPlace(target);
}

// ── A server-rendered PDF, shown in place ────────────────────────────────
export function SignDocPdfModal({ kind, target, onClose }: { kind: SignDocKind; target: PdfTarget | null; onClose: () => void }) {
  const { t } = useTranslation();
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  // Kept after close so the title doesn't blank out during the exit animation.
  const [shown, setShown] = useState<PdfTarget | null>(null);
  const open = !!target;

  useEffect(() => {
    if (!target) return;
    let cancelled = false;
    let created: string | null = null;
    setShown(target);
    setLoading(true);
    setErrMsg(null);
    setBlobUrl(null);
    target.fetchPdf()
      .then(blob => { if (cancelled) return; created = URL.createObjectURL(blob); setBlobUrl(created); })
      .catch(err => { if (!cancelled) setErrMsg(signDocErrText(err, t, kind.i18n)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; if (created) URL.revokeObjectURL(created); };
  }, [target, t, kind.i18n]);

  const download = () => {
    if (!blobUrl || !shown) return;
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = shown.fileName;
    a.click();
  };

  return (
    <Modal open={open} onClose={onClose} width="100vw" height="100dvh" maxWidth="100vw" maxHeight="100dvh" ariaLabel={shown?.title ?? t(`${kind.i18n}.title`)}>
      <div className="modal-header">
        <h2 className="modal-title">
          {shown?.title}
          {shown?.code && <span className="ml-2 text-sm font-normal text-subtle">{shown.code}</span>}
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

function DiscardConfirm({ open, onCancel, onDiscard }: { open: boolean; onCancel: () => void; onDiscard: () => void }) {
  const { t } = useTranslation();
  return (
    <Modal open={open} onClose={onCancel} maxWidth="24rem" width="100%" ariaLabel={t('common.unsavedChanges')}>
      <div className="modal-header"><h2 className="modal-title">{t('common.unsavedChanges')}</h2></div>
      <div className="modal-content"><p>{t('common.unsavedChangesMessage')}</p></div>
      <div className="modal-footer">
        <Button variant="ghost" onClick={onCancel}>{t('common.cancel')}</Button>
        <Button color="danger" onClick={onDiscard}>{t('common.discard')}</Button>
      </div>
    </Modal>
  );
}

// ── Void a document the customer hasn't signed ──────────────────────────
export function SignDocVoidModal({ kind, item, contractId, onClose }: {
  kind: SignDocKind;
  item: SignDocItem | null;
  contractId: number;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const p = kind.i18n;
  const qc = useQueryClient();
  const [view, setView] = useState<'form' | 'done'>('form');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [confirmClose, setConfirmClose] = useState(false);
  const open = !!item;

  useEffect(() => {
    if (!item) return;
    setView('form');
    setReason('');
    setCode(item.code_display);
    setError(null);
    setConfirmClose(false);
  }, [item]);

  const trimmed = reason.trim();

  const submit = async () => {
    if (!item || saving) return;
    setSaving(true);
    setError(null);
    try {
      await apiClient.rpc(kind.voidRpc, { p_signing_id: item.signing_id, p_reason: trimmed || null });
      setView('done');
    } catch (err) {
      setError(signDocErrText(err, t, p));
    } finally {
      setSaving(false);
      // Also on failure: a "not collecting" answer means the list is stale.
      qc.invalidateQueries({ queryKey: kind.queryKey(contractId) });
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
      <Modal open={open} onClose={handleClose} maxWidth="28rem" width="100%" ariaLabel={t(`${p}.voidTitle`)}>
        <div className="modal-header">
          <h2 className="modal-title">{t(`${p}.voidTitle`)}</h2>
          <button type="button" className="modal-close-btn" onClick={handleClose} aria-label={t('common.close')}>&times;</button>
        </div>
        {view === 'form' ? (
          <>
            <div className="modal-content flex flex-col gap-3">
              <div className="bg-surface border border-line rounded-md px-3 py-2">
                <div className="font-semibold">{code}</div>
              </div>
              <p className="text-sm text-subtle">{t(`${p}.voidHint`)}</p>
              <div className="flex flex-col gap-1">
                <label className="form-label">
                  {t(`${p}.voidReason`)}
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
                {t(`${p}.voidConfirm`)}
              </Button>
            </div>
          </>
        ) : (
          <ActionDoneView
            headline={t(`${p}.voidDone`)}
            contractCode={code}
            tone="warning"
            detailRows={trimmed ? [{ label: t(`${p}.voidReason`), value: trimmed }] : []}
            onClose={forceClose}
          />
        )}
      </Modal>
      <DiscardConfirm open={confirmClose} onCancel={() => setConfirmClose(false)} onDiscard={forceClose} />
    </>
  );
}

// ── Issue window: form → PDF + QR → signed ───────────────────────────────
//
//   form — the document's own field(s), drawn by the caller (`renderForm`).
//   sign — the document's PDF (the issuer must see it before handing it over)
//          beside the QR the customer scans to read and sign it. The QR is
//          minted with the `mint` block of the start answer, verbatim. While
//          open the list is read again every 5 s; SEALED → done. Closing early
//          is fine: the document keeps waiting in the box.
//   done — signed: number, time, the caller's rows, print.
//
// `reopenParams` (a row's "show QR again") skips the form and calls start with
// those params — they must be the row's own values, so the backend answers the
// waiting document (`reused`) rather than voiding it and issuing a new one.
export function IssueSignDocModal<S extends SignDocStart, T extends SignDocItem>({
  kind, open, reopenParams, onClose, contractId, contractCode,
  formParams, formDirty, renderForm, infoLines, doneRows, doneExtras, doneAction, onSealed,
}: {
  kind: SignDocKind;
  open: boolean;
  /** Non-null = reopen a waiting document with these start params. */
  reopenParams: Record<string, unknown> | null;
  onClose: () => void;
  contractId: number;
  contractCode: string | null;
  /** The start params from the form, or null when the form is not valid. */
  formParams: () => Record<string, unknown> | null;
  formDirty: boolean;
  renderForm: (submit: () => void, tried: boolean) => ReactNode;
  /** Lines under the code in the sign step. */
  infoLines?: (started: S) => ReactNode;
  doneRows: (sealed: T) => { label: string; value: string; emphasis?: boolean }[];
  doneExtras?: (sealed: T) => ReactNode;
  /** The done step's next-step button. Default: print the signed document.
   *  `close` closes the window. */
  doneAction?: (sealed: T, close: () => void) => ActionDoneSecondaryAction;
  /** After the customer signed (other screens may need a refresh). */
  onSealed?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const p = kind.i18n;
  const qc = useQueryClient();
  const reopen = reopenParams !== null;
  const [view, setView] = useState<'form' | 'sign' | 'done'>('form');
  const [tried, setTried] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState<S | null>(null);
  const [sealed, setSealed] = useState<T | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);

  const start = async (params: Record<string, unknown>) => {
    setStarting(true);
    setError(null);
    try {
      const res = await apiClient.rpc<S>(kind.startRpc, {
        p_contract_id: contractId,
        ...params,
        p_client_action_id: null,
      });
      setStarted(res);
      setView('sign');
    } catch (err) {
      setError(signDocErrText(err, t, p));
    } finally {
      setStarting(false);
      qc.invalidateQueries({ queryKey: kind.queryKey(contractId) });
    }
  };

  useEffect(() => {
    if (!open) return;
    setView('form');
    setTried(false);
    setError(null);
    setStarted(null);
    setSealed(null);
    setConfirmClose(false);
    if (reopenParams) void start(reopenParams);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const submit = () => {
    setTried(true);
    const params = formParams();
    if (!params || starting) return;
    void start(params);
  };

  // While the QR is up, read the list every 5 s until this one is SEALED.
  const listQuery = useSignDocList<SignDocList<T>>(kind, contractId, {
    enabled: open && view === 'sign',
    refetchInterval: open && view === 'sign' ? 5000 : false,
  });
  const current = started ? listQuery.data?.items.find(i => i.signing_id === started.signing_id) ?? null : null;
  useEffect(() => {
    if (view === 'sign' && current?.status === 'SEALED') {
      setSealed(current);
      setView('done');
      onSealed?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, current]);
  const voidedMeanwhile = view === 'sign' && current?.status === 'VOIDED';

  const forceClose = () => { setConfirmClose(false); onClose(); };
  const handleClose = () => {
    if (starting) return;
    if (view === 'form' && formDirty && !reopen) { setConfirmClose(true); return; }
    forceClose();
  };

  const isSign = view === 'sign' && !!started;
  const fmt = (iso: string | null) => (iso ? formatDateTime(iso, i18n.language, true) : '—');

  return (
    <>
      <Modal
        open={open}
        onClose={handleClose}
        width="100%"
        maxWidth={isSign ? '72rem' : '32rem'}
        height={isSign ? '100dvh' : undefined}
        maxHeight={isSign ? '100dvh' : '92dvh'}
        ariaLabel={t(`${p}.issueTitle`)}
      >
        <div className="modal-header">
          <h2 className="modal-title">
            {isSign ? t(`${p}.signTitle`) : t(`${p}.issueTitle`)}
            {contractCode && <span className="ml-2 text-sm font-normal text-subtle">{contractCode}</span>}
          </h2>
          <button type="button" className="modal-close-btn" onClick={handleClose} aria-label={t('common.close')}>&times;</button>
        </div>

        {view === 'form' && (
          <>
            <div className="modal-content flex flex-col gap-4">
              {reopen ? (
                <div className="flex items-center justify-center py-10 text-subtle">
                  {starting && <Loader2 size={20} className="animate-spin mr-2" />}
                  <span>{starting ? t('common.loading') : ''}</span>
                </div>
              ) : renderForm(submit, tried)}
            </div>
            <ModalErrorBand message={error} onDismiss={reopen ? undefined : () => setError(null)} />
            <div className="modal-footer">
              <Button variant="ghost" onClick={handleClose}>{reopen ? t('common.close') : t('common.cancel')}</Button>
              {!reopen && (
                <Button
                  color="primary"
                  startIcon={starting ? <Loader2 size={16} className="animate-spin" /> : <FileSignature size={16} />}
                  onClick={submit}
                  disabled={starting}
                >
                  {starting ? t(`${p}.issuing`) : t(`${p}.issue`)}
                </Button>
              )}
            </div>
          </>
        )}

        {isSign && started && (
          <>
            <div className="modal-content min-w-0 flex flex-col md:flex-row gap-4">
              <div className="flex flex-col gap-2 min-w-0 flex-1 h-[70dvh] md:h-auto md:min-h-0">
                <div className="text-xs text-subtle">{t(`${p}.pdfHint`)}</div>
                <SignDocPdf kind={kind} contractId={contractId} signingId={started.signing_id} />
              </div>
              <div className="md:w-80 shrink-0 flex flex-col gap-3">
                <div className="px-3 py-2.5 rounded-md bg-surface border border-line">
                  <div className="font-semibold">{started.code_display}</div>
                  {infoLines?.(started)}
                  <div className="text-xs text-subtle">
                    {t(`${p}.waitingUntil`)} {fmt(started.expires_at)}
                  </div>
                  {started.reused && !reopen && (
                    <div className="text-xs text-subtle mt-1">{t(`${p}.reused`)}</div>
                  )}
                </div>
                {voidedMeanwhile ? (
                  <div className="alert alert-warning">
                    <XCircle size={16} />
                    <span>{t(`${p}.voidedMeanwhile`)}</span>
                  </div>
                ) : (
                  <SignDocQr kind={kind} started={started} contractCode={contractCode} active={open} onUpload={() => { void listQuery.refetch(); }} />
                )}
              </div>
            </div>
            <div className="modal-footer">
              <span className="mr-auto text-xs text-subtle">{t(`${p}.closeHint`)}</span>
              <Button onClick={handleClose}>{t('common.close')}</Button>
            </div>
          </>
        )}

        {view === 'done' && sealed && (
          <ActionDoneView
            headline={t(`${p}.doneHeadline`)}
            contractCode={sealed.code_display}
            detailRows={doneRows(sealed)}
            extras={doneExtras?.(sealed)}
            secondaryAction={doneAction ? doneAction(sealed, forceClose) : {
              label: t(`${p}.print`),
              startIcon: <Printer size={16} />,
              isNextStep: true,
              onClick: () => { void openPdfInNewTab(signingPdf(contractId, sealed.signing_id)); },
            }}
            onClose={forceClose}
          />
        )}
      </Modal>

      <DiscardConfirm open={confirmClose} onCancel={() => setConfirmClose(false)} onDiscard={forceClose} />
    </>
  );
}

// The waiting document as a PDF (sample watermark until signed).
function SignDocPdf({ kind, contractId, signingId }: { kind: SignDocKind; contractId: number; signingId: number }) {
  const { t } = useTranslation();
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let created: string | null = null;
    setBlobUrl(null);
    setErrMsg(null);
    beMediaContractPdf({ contractId, signingId })
      .then(blob => { if (cancelled) return; created = URL.createObjectURL(blob); setBlobUrl(created); })
      .catch(err => { if (!cancelled) setErrMsg(signDocErrText(err, t, kind.i18n)); });
    return () => { cancelled = true; if (created) URL.revokeObjectURL(created); };
  }, [contractId, signingId, t, kind.i18n]);

  if (errMsg) {
    return (
      <div className="alert alert-danger">
        <XCircle size={16} />
        <span>{errMsg}</span>
      </div>
    );
  }
  return (
    <div className="flex-1 min-h-0 flex rounded-md overflow-hidden border border-line" data-testid={`${kind.testId}-pdf`}>
      {blobUrl ? (
        <PdfCanvasViewer src={blobUrl} loadingText={t('common.loading')} />
      ) : (
        <div className="flex-1 flex items-center justify-center text-subtle py-10">
          <Loader2 size={20} className="animate-spin mr-2" />
          <span>{t('common.loading')}</span>
        </div>
      )}
    </div>
  );
}

// Mounted only once the document exists, so the session is minted from the
// start answer's `mint` block — the customer sees this one page only.
function SignDocQr({ kind, started, contractCode, active, onUpload }: {
  kind: SignDocKind;
  started: SignDocStart;
  contractCode: string | null;
  /** false once the window closes: stop polling (the session itself stays valid). */
  active: boolean;
  onUpload: () => void;
}) {
  const { t } = useTranslation();
  const p = kind.i18n;
  const [copied, setCopied] = useState(false);
  const { phase, session, error, uploadCount, start, stop } = useMobileCaptureSession(
    started.mint.p_entity_id,
    contractCode,
    { entityType: started.mint.p_entity_type, meta: started.mint.p_meta },
  );

  useEffect(() => {
    start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!active) stop();
  }, [active, stop]);

  // The signature landing is the earliest sign of a seal: read the list now
  // rather than waiting for the next 5-second tick.
  const seenUploads = useRef(0);
  useEffect(() => {
    if (uploadCount > seenUploads.current) {
      seenUploads.current = uploadCount;
      onUpload();
    }
  }, [uploadCount, onUpload]);

  if (phase === 'done' && uploadCount === 0) {
    return (
      <div className="flex flex-col items-center gap-3 py-4">
        <div className="alert alert-warning w-full">
          <XCircle size={16} />
          <span>{t(`${p}.qrExpired`)}</span>
        </div>
        <Button variant="outline" size="sm" startIcon={<Smartphone size={14} />} onClick={start}>
          {t(`${p}.newQr`)}
        </Button>
      </div>
    );
  }

  if (phase === 'error') {
    const msg = error === 'CORE.AUTH.PERMISSION_DENIED'
      ? t(kind.qrDeniedKey)
      : (t(error ?? '', { ns: 'apiErrors', defaultValue: '' }) || error);
    return (
      <div className="flex flex-col items-center gap-3">
        <div className="alert alert-danger w-full">
          <XCircle size={16} />
          <span>{msg}</span>
        </div>
        <Button variant="outline" size="sm" startIcon={<Smartphone size={14} />} onClick={start}>
          {t(`${p}.newQr`)}
        </Button>
      </div>
    );
  }
  if (!session) {
    return (
      <div className="flex flex-col items-center justify-center py-10 text-subtle">
        <Smartphone size={28} className="mb-2 animate-pulse" />
        <span className="text-sm">{t('common.loading')}</span>
      </div>
    );
  }

  const copyLink = () => {
    navigator.clipboard?.writeText(session.qr_payload).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }, () => {});
  };

  return (
    <div className="flex flex-col items-center gap-3" data-testid={`${kind.testId}-qr`}>
      <div className="rounded-lg border border-line bg-white p-4">
        <QRCodeSVG value={session.qr_payload} size={208} />
      </div>
      <p className="text-sm text-subtle text-center">{t(`${p}.scanHint`)}</p>
      <div className="w-full flex items-center gap-2">
        <div className="flex-1 min-w-0">
          <Input
            readOnly
            size="sm"
            value={session.qr_payload}
            onFocus={(e) => e.currentTarget.select()}
            className="w-full text-xs text-subtle"
          />
        </div>
        <Button
          variant="outline"
          size="sm"
          startIcon={copied ? <Check size={14} className="text-success-fg" /> : <Copy size={14} />}
          onClick={copyLink}
        >
          {copied ? t('common.copied') : t('common.copyLink')}
        </Button>
      </div>
      <p className="text-xs text-subtler text-center inline-flex items-center gap-1.5">
        <Loader2 size={12} className="animate-spin" />
        {t(`${p}.waiting`)}
      </p>
    </div>
  );
}
