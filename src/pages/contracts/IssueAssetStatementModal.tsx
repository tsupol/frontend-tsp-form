// ออกบันทึกยืนยันข้อเท็จจริงเกี่ยวกับทรัพย์สินที่เช่า (UI_SUMMARY/182 §3.2–3.4).
//
// Three steps in one window:
//   form — the one field the work order allows: when the device was asked to
//          be shown (`p_inspected_at`). Defaults to now, may be earlier, never
//          later. No place, note, witness or "refused to sign" (owner's order).
//   sign — the statement's PDF (the issuer must see it before handing it over)
//          beside the QR the customer scans to read and sign it. The QR is
//          minted with the `mint` block of the start answer. While open the
//          list is read again every 5 s; SEALED → done. Closing early is fine:
//          the statement keeps waiting in the box.
//   done — signed: number, time, complaint deadline, print.
//
// `reopen` (the row's "show QR again") skips the form and calls start without
// a date-time — that returns the waiting statement (`reused`). Sending another
// date-time would void it and issue a new one.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Modal, Button, Input, MaskedInput } from 'tsp-form';
import { QRCodeSVG } from 'qrcode.react';
import { Loader2, FileSignature, Copy, Check, Smartphone, XCircle, Printer } from 'lucide-react';
import { apiClient } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { beMediaContractPdf, openPdfInNewTab } from '../../lib/beMedia';
import { DatePicker } from '../../components/DatePicker';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { PdfCanvasViewer } from '../../components/PdfCanvasViewer';
import { ActionDoneView } from './ActionDoneView';
import { useMobileCaptureSession } from './workspace/useMobileCaptureSession';
import { assetStatementsKey, assetStatementErrText, type AssetStatementList, type AssetStatement } from './AssetStatements';

interface StartResult {
  signing_id: number;
  code_display: string;
  contract_id: number;
  inspected_at: string;
  expires_at: string;
  reused: boolean;
  mint: { p_entity_type: string; p_entity_id: number; p_meta: Record<string, unknown> };
  next_action: string;
}

const pad = (n: number) => String(n).padStart(2, '0');
const hhmm = (d: Date) => `${pad(d.getHours())}${pad(d.getMinutes())}`; // MaskedInput raw = digits only

/** Date (local day) + "HHMM" digits → a Date, or null when the time is not a real time. */
function combine(day: Date | null, raw: string): Date | null {
  if (!day || raw.length !== 4) return null;
  const h = Number(raw.slice(0, 2));
  const m = Number(raw.slice(2, 4));
  if (h > 23 || m > 59) return null;
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m, 0, 0);
}

export function IssueAssetStatementModal({
  open, reopen, onClose, contractId, contractCode,
}: {
  open: boolean;
  reopen: boolean;
  onClose: () => void;
  contractId: number;
  contractCode: string | null;
}) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const [view, setView] = useState<'form' | 'sign' | 'done'>('form');
  const [day, setDay] = useState<Date | null>(null);
  const [time, setTime] = useState('');
  const [touched, setTouched] = useState(false);
  const [tried, setTried] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState<StartResult | null>(null);
  const [sealed, setSealed] = useState<AssetStatement | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);

  const start = async (inspectedAt: Date | null) => {
    setStarting(true);
    setError(null);
    try {
      const res = await apiClient.rpc<StartResult>('ops_asset_statement_start', {
        p_contract_id: contractId,
        // toISOString = Gregorian year + zone, whatever calendar the device uses.
        p_inspected_at: inspectedAt ? inspectedAt.toISOString() : null,
        p_client_action_id: null,
      });
      setStarted(res);
      setView('sign');
    } catch (err) {
      setError(assetStatementErrText(err, t));
    } finally {
      setStarting(false);
      qc.invalidateQueries({ queryKey: assetStatementsKey(contractId) });
    }
  };

  useEffect(() => {
    if (!open) return;
    const now = new Date();
    setView('form');
    setDay(now);
    setTime(hhmm(now));
    setTouched(false);
    setTried(false);
    setError(null);
    setStarted(null);
    setSealed(null);
    setConfirmClose(false);
    if (reopen) void start(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const today = useMemo(() => { const d = new Date(); d.setHours(23, 59, 59, 999); return d; }, [open]);
  const inspectedAt = combine(day, time);
  const timeBad = time.length > 0 && time.length === 4 && !inspectedAt && !!day;
  const missing = !day || time.length !== 4;
  // The backend allows 5 minutes for a fast clock; the screen holds to "not later than now".
  const future = !!inspectedAt && inspectedAt.getTime() > Date.now() + 60_000;
  const formValid = !!inspectedAt && !future;

  const submit = () => {
    setTried(true);
    if (!formValid || starting) return;
    void start(inspectedAt);
  };

  // §3.4 — while the QR is up, read the list every 5 s until this one is SEALED.
  const listQuery = useQuery({
    queryKey: assetStatementsKey(contractId),
    queryFn: () => apiClient.rpc<AssetStatementList>('fn_contract_asset_statement_list', { p_contract_id: contractId }),
    enabled: open && view === 'sign',
    refetchInterval: open && view === 'sign' ? 5000 : false,
    retry: false,
  });
  const current = started ? listQuery.data?.items.find(i => i.signing_id === started.signing_id) ?? null : null;
  useEffect(() => {
    if (view === 'sign' && current?.status === 'SEALED') {
      setSealed(current);
      setView('done');
    }
  }, [view, current]);
  const voidedMeanwhile = view === 'sign' && current?.status === 'VOIDED';

  const forceClose = () => { setConfirmClose(false); onClose(); };
  const handleClose = () => {
    if (starting) return;
    if (view === 'form' && touched && !reopen) { setConfirmClose(true); return; }
    forceClose();
  };

  const isSign = view === 'sign' && !!started;
  const fmt = (iso: string | null, withTime = true) => (iso ? formatDateTime(iso, i18n.language, withTime) : '—');

  return (
    <>
      <Modal
        open={open}
        onClose={handleClose}
        width="100%"
        maxWidth={isSign ? '72rem' : '32rem'}
        height={isSign ? '100dvh' : undefined}
        maxHeight={isSign ? '100dvh' : '92dvh'}
        ariaLabel={t('assetStatement.issueTitle')}
      >
        <div className="modal-header">
          <h2 className="modal-title">
            {isSign ? t('assetStatement.signTitle') : t('assetStatement.issueTitle')}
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
              ) : (
                <>
                  <p className="text-sm text-subtle">{t('assetStatement.formHint')}</p>
                  <div className="flex flex-col gap-1">
                    <label className="form-label">{t('assetStatement.inspectedAtLabel')} <span className="text-danger-fg">*</span></label>
                    <div className="flex flex-wrap items-start gap-2">
                      <div className="w-56">
                        <DatePicker
                          value={day}
                          onChange={d => { setDay(d); setTouched(true); }}
                          datePickerProps={{ maxDate: today }}
                          error={tried && (!day || future)}
                        />
                      </div>
                      <div className="w-24">
                        <MaskedInput
                          className="w-full"
                          mask="##:##"
                          value={time}
                          placeholder="--:--"
                          inputMode="numeric"
                          error={tried && (time.length !== 4 || timeBad || future)}
                          onChange={(raw) => { setTime(raw); setTouched(true); }}
                          onKeyDown={(e) => { if (e.key === 'Enter') submit(); }}
                        />
                      </div>
                    </div>
                    {tried && missing && <span className="text-xs text-danger-fg">{t('assetStatement.inspectedAtRequired')}</span>}
                    {tried && timeBad && <span className="text-xs text-danger-fg">{t('assetStatement.timeInvalid')}</span>}
                    {tried && future && <span className="text-xs text-danger-fg">{t('assetStatement.inspectedAtFuture')}</span>}
                    <span className="text-xs text-subtle">{t('assetStatement.inspectedAtHint')}</span>
                  </div>
                </>
              )}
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
                  {starting ? t('assetStatement.issuing') : t('assetStatement.issue')}
                </Button>
              )}
            </div>
          </>
        )}

        {isSign && started && (
          <>
            <div className="modal-content min-w-0 flex flex-col md:flex-row gap-4">
              <div className="flex flex-col gap-2 min-w-0 flex-1 h-[70dvh] md:h-auto md:min-h-0">
                <div className="text-xs text-subtle">{t('assetStatement.pdfHint')}</div>
                <StatementPdf contractId={contractId} signingId={started.signing_id} />
              </div>
              <div className="md:w-80 shrink-0 flex flex-col gap-3">
                <div className="px-3 py-2.5 rounded-md bg-surface border border-line">
                  <div className="font-semibold">{started.code_display}</div>
                  <div className="text-xs text-subtle mt-0.5">
                    {t('assetStatement.inspectedAt')}: {fmt(started.inspected_at)}
                  </div>
                  <div className="text-xs text-subtle">
                    {t('assetStatement.waitingUntil')} {fmt(started.expires_at)}
                  </div>
                  {started.reused && !reopen && (
                    <div className="text-xs text-subtle mt-1">{t('assetStatement.reused')}</div>
                  )}
                </div>
                {voidedMeanwhile ? (
                  <div className="alert alert-warning">
                    <XCircle size={16} />
                    <span>{t('assetStatement.voidedMeanwhile')}</span>
                  </div>
                ) : (
                  <SignQr started={started} contractCode={contractCode} active={open} onUpload={() => { void listQuery.refetch(); }} />
                )}
              </div>
            </div>
            <div className="modal-footer">
              <span className="mr-auto text-xs text-subtle">{t('assetStatement.closeHint')}</span>
              <Button onClick={handleClose}>{t('common.close')}</Button>
            </div>
          </>
        )}

        {view === 'done' && sealed && (
          <ActionDoneView
            headline={t('assetStatement.doneHeadline')}
            contractCode={sealed.code_display}
            detailRows={[
              ...(contractCode ? [{ label: t('assetStatement.contract'), value: contractCode }] : []),
              { label: t('assetStatement.signedAt'), value: fmt(sealed.lessee_signed_at) },
              { label: t('assetStatement.complaintBy'), value: fmt(sealed.complaint_deadline, false), emphasis: true },
            ]}
            secondaryAction={{
              label: t('assetStatement.print'),
              startIcon: <Printer size={16} />,
              isNextStep: true,
              onClick: () => { void openPdfInNewTab(() => beMediaContractPdf({ contractId, signingId: sealed.signing_id })); },
            }}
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

// The waiting statement as a PDF (sample watermark until signed).
function StatementPdf({ contractId, signingId }: { contractId: number; signingId: number }) {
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
      .catch(err => { if (!cancelled) setErrMsg(assetStatementErrText(err, t)); });
    return () => { cancelled = true; if (created) URL.revokeObjectURL(created); };
  }, [contractId, signingId, t]);

  if (errMsg) {
    return (
      <div className="alert alert-danger">
        <XCircle size={16} />
        <span>{errMsg}</span>
      </div>
    );
  }
  return (
    <div className="flex-1 min-h-0 flex rounded-md overflow-hidden border border-line" data-testid="asset-statement-pdf">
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

// Mounted only once the statement exists, so the session is minted from the
// start answer's `mint` block — the customer sees this one page only.
function SignQr({ started, contractCode, active, onUpload }: {
  started: StartResult;
  contractCode: string | null;
  /** false once the window closes: stop polling (the session itself stays valid). */
  active: boolean;
  onUpload: () => void;
}) {
  const { t } = useTranslation();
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
          <span>{t('assetStatement.qrExpired')}</span>
        </div>
        <Button variant="outline" size="sm" startIcon={<Smartphone size={14} />} onClick={start}>
          {t('assetStatement.newQr')}
        </Button>
      </div>
    );
  }

  if (phase === 'error') {
    // Asking for a QR with no statement waiting is refused with this generic code (§4).
    const msg = error === 'CORE.AUTH.PERMISSION_DENIED'
      ? t('assetStatement.qrNeedsIssue')
      : (t(error ?? '', { ns: 'apiErrors', defaultValue: '' }) || error);
    return (
      <div className="flex flex-col items-center gap-3">
        <div className="alert alert-danger w-full">
          <XCircle size={16} />
          <span>{msg}</span>
        </div>
        <Button variant="outline" size="sm" startIcon={<Smartphone size={14} />} onClick={start}>
          {t('assetStatement.newQr')}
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
    <div className="flex flex-col items-center gap-3" data-testid="asset-statement-qr">
      <div className="rounded-lg border border-line bg-white p-4">
        <QRCodeSVG value={session.qr_payload} size={208} />
      </div>
      <p className="text-sm text-subtle text-center">{t('assetStatement.scanHint')}</p>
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
        {t('assetStatement.waiting')}
      </p>
    </div>
  );
}
