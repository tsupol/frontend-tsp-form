// หนังสือบอกเลิกสัญญา on the contract page (UI_SUMMARY/170): the issued
// notices with their evidence trail — chat sent / read, EMS tracking, voided —
// plus the button that opens the issue window.
//
// · The issue button follows `can_issue` from the list only (company admin and
//   the repo/legal team; never shop staff; false once the contract isn't ACTIVE).
// · A deal-partner shop can't call any of these RPCs (403 by design): the whole
//   box stays hidden for it, and also when the list is refused.
// · A user who can't issue and has nothing to look at gets no box at all.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Input, Modal, TextArea } from 'tsp-form';
import { FileWarning, Printer, Mail, Ban, Loader2, Download, X } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { beMediaTerminationPdf, openPdfInNewTab, BeMediaError } from '../../lib/beMedia';
import { useAuth } from '../../contexts/AuthContext';
import { DateTime } from '../../components/DateTime';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { PdfCanvasViewer } from '../../components/PdfCanvasViewer';
import { ActionDoneView } from './ActionDoneView';
import { IssueTerminationNoticeModal, NOTE_MAX } from './IssueTerminationNoticeModal';
import { middleClick } from '../../lib/middleClick';

interface TerminationNotice {
  notice_id: number;
  code_display: string;
  issued_at: string;
  issued_by_name: string | null;
  reasons: string[];
  return_by_chat: string | null;
  chat_sent_at: string | null;
  chat_read_at: string | null;
  ems_tracking: string | null;
  ems_set_at: string | null;
  voided_at: string | null;
  void_reason: string | null;
  can_set_ems: boolean;
  can_void: boolean;
}

interface NoticeList { contract_id: number; can_issue: boolean; items: TerminationNotice[] }

export const terminationNoticesKey = (contractId: number) => ['contract-termination-notices', contractId];

export function TerminationNotices({ contractId, contractCode }: { contractId: number; contractCode: string | null }) {
  const { t } = useTranslation();
  const { isDealPartner } = useAuth();
  const [issueOpen, setIssueOpen] = useState(false);
  const [printTarget, setPrintTarget] = useState<TerminationNotice | null>(null);
  const [emsTarget, setEmsTarget] = useState<TerminationNotice | null>(null);
  const [voidTarget, setVoidTarget] = useState<TerminationNotice | null>(null);

  const listQuery = useQuery({
    queryKey: terminationNoticesKey(contractId),
    queryFn: () => apiClient.rpc<NoticeList>('fn_contract_termination_notice_list', { p_contract_id: contractId }),
    enabled: !isDealPartner,
    retry: false,
  });

  const data = listQuery.data;
  if (isDealPartner || !data) return null;
  if (!data.can_issue && data.items.length === 0) return null;

  // In place by default; ctrl/cmd or middle click → a new tab.
  const print = async (n: TerminationNotice, newTab: boolean) => {
    if (newTab && await openPdfInNewTab(() => beMediaTerminationPdf(n.notice_id))) return;
    setPrintTarget(n);
  };

  return (
    <div className="border border-line rounded-md px-4 py-3 flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold text-fg">{t('termination.title')}</h3>
          <p className="text-xs text-subtle mt-0.5">{t('termination.boxHint')}</p>
        </div>
        {data.can_issue && (
          <Button size="sm" variant="outline" startIcon={<FileWarning size={14} />} onClick={() => setIssueOpen(true)}>
            {t('termination.issueButton')}
          </Button>
        )}
      </div>

      {data.items.length > 0 && (
        <div className="flex flex-col divide-y divide-line border-t border-line">
          {data.items.map(n => (
            <NoticeRow
              key={n.notice_id}
              notice={n}
              onPrint={(newTab) => print(n, newTab)}
              onEms={() => setEmsTarget(n)}
              onVoid={() => setVoidTarget(n)}
            />
          ))}
        </div>
      )}

      <IssueTerminationNoticeModal
        open={issueOpen}
        onClose={() => setIssueOpen(false)}
        contractId={contractId}
        contractCode={contractCode}
      />
      <NoticePdfModal notice={printTarget} onClose={() => setPrintTarget(null)} />
      <EmsModal notice={emsTarget} contractId={contractId} onClose={() => setEmsTarget(null)} />
      <VoidModal notice={voidTarget} contractId={contractId} onClose={() => setVoidTarget(null)} />
    </div>
  );
}

function NoticeRow({ notice: n, onPrint, onEms, onVoid }: {
  notice: TerminationNotice;
  onPrint: (newTab: boolean) => void;
  onEms: () => void;
  onVoid: () => void;
}) {
  const { t } = useTranslation();
  const voided = !!n.voided_at;
  return (
    <div className="py-3 flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className={`font-semibold ${voided ? 'text-subtle line-through' : 'text-fg'}`}>{n.code_display}</span>
        {voided && <Badge size="xs" color="danger">{t('termination.voided')}</Badge>}
        <span className="text-xs text-subtle">
          <DateTime value={n.issued_at} />{n.issued_by_name ? ` · ${n.issued_by_name}` : ''}
        </span>
      </div>
      <div className="text-sm text-fg">
        {n.reasons.map(r => t(`termination.reason.${r}`, { defaultValue: r })).join(' · ')}
      </div>
      {!voided && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          {n.return_by_chat && (
            <span className="text-subtle">{t('termination.returnBy')} <DateTime value={n.return_by_chat} showTime={false} /></span>
          )}
          {n.chat_read_at ? (
            <Badge size="xs" color="success">{t('termination.chatRead')} <DateTime value={n.chat_read_at} /></Badge>
          ) : n.chat_sent_at ? (
            <span className="inline-flex items-center gap-1.5">
              <span className="text-subtle">{t('termination.chatSentAt')} <DateTime value={n.chat_sent_at} /></span>
              <Badge size="xs" color="secondary" variant="outline">{t('termination.chatUnread')}</Badge>
            </span>
          ) : (
            <Badge size="xs" color="warning">{t('termination.chatNotSent')}</Badge>
          )}
          {n.ems_tracking ? (
            <span className="text-subtle">EMS <span className="font-medium text-fg">{n.ems_tracking}</span></span>
          ) : (
            <Badge size="xs" color="warning">{t('termination.emsMissing')}</Badge>
          )}
        </div>
      )}
      {voided && n.void_reason && (
        <div className="text-xs text-subtle">{t('termination.voidReasonShown')}: {n.void_reason} · <DateTime value={n.voided_at} /></div>
      )}
      <div className="flex flex-wrap items-center gap-2 mt-0.5">
        <Button
          size="sm"
          variant="outline"
          startIcon={<Printer size={14} />}
          {...middleClick(() => onPrint(true))}
          onClick={(e) => onPrint(e.ctrlKey || e.metaKey)}
        >
          {t('termination.print')}
        </Button>
        {n.can_set_ems && (
          <Button size="sm" variant="outline" startIcon={<Mail size={14} />} onClick={onEms}>
            {n.ems_tracking ? t('termination.emsEdit') : t('termination.emsAdd')}
          </Button>
        )}
        {n.can_void && (
          <Button size="sm" variant="ghost" color="danger" startIcon={<Ban size={14} />} onClick={onVoid}>
            {t('termination.void')}
          </Button>
        )}
      </div>
    </div>
  );
}

// ── The issued paper, shown in place ─────────────────────────────────────
function NoticePdfModal({ notice, onClose }: { notice: TerminationNotice | null; onClose: () => void }) {
  const { t } = useTranslation();
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const open = !!notice;

  useEffect(() => {
    if (!notice) return;
    let cancelled = false;
    let created: string | null = null;
    setCode(notice.code_display);
    setLoading(true);
    setErrMsg(null);
    setBlobUrl(null);
    beMediaTerminationPdf(notice.notice_id)
      .then(blob => { if (cancelled) return; created = URL.createObjectURL(blob); setBlobUrl(created); })
      .catch(err => {
        if (cancelled) return;
        setErrMsg(err instanceof BeMediaError
          ? t(err.code, { ns: 'apiErrors', defaultValue: t('termination.failed') })
          : (err instanceof Error ? err.message : String(err)));
      })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; if (created) URL.revokeObjectURL(created); };
  }, [notice, t]);

  const download = () => {
    if (!blobUrl) return;
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = `${code || 'termination-notice'}.pdf`;
    a.click();
  };

  return (
    <Modal open={open} onClose={onClose} width="100vw" height="100dvh" maxWidth="100vw" maxHeight="100dvh" ariaLabel={t('termination.title')}>
      <div className="modal-header">
        <h2 className="modal-title">
          {t('termination.title')}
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

function apiErrText(err: unknown, t: ReturnType<typeof useTranslation>['t']): string {
  if (err instanceof ApiError) return translateApiError(err, t) || err.code || err.message;
  return err instanceof Error ? err.message : String(err);
}

// ── EMS tracking number ──────────────────────────────────────────────────
function EmsModal({ notice, contractId, onClose }: { notice: TerminationNotice | null; contractId: number; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [view, setView] = useState<'form' | 'done'>('form');
  const [value, setValue] = useState('');
  const [initial, setInitial] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string>('');
  const [code, setCode] = useState('');
  const [confirmClose, setConfirmClose] = useState(false);
  const open = !!notice;

  useEffect(() => {
    if (!notice) return;
    setView('form');
    setValue(notice.ems_tracking ?? '');
    setInitial(notice.ems_tracking ?? '');
    setCode(notice.code_display);
    setError(null);
    setConfirmClose(false);
  }, [notice]);

  const clean = value.replace(/\s+/g, '').toUpperCase();
  const dirty = value !== initial;

  const save = async () => {
    if (!notice || !clean || saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await apiClient.rpc<{ ems_tracking?: string }>('fn_contract_termination_notice_set_ems', {
        p_notice_id: notice.notice_id, p_tracking: clean,
      });
      setSaved(res?.ems_tracking ?? clean);
      setView('done');
      qc.invalidateQueries({ queryKey: terminationNoticesKey(contractId) });
    } catch (err) {
      setError(apiErrText(err, t));
    } finally {
      setSaving(false);
    }
  };

  const forceClose = () => { setConfirmClose(false); onClose(); };
  const handleClose = () => {
    if (saving) return;
    if (view === 'form' && dirty) { setConfirmClose(true); return; }
    forceClose();
  };

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="28rem" width="100%" ariaLabel={t('termination.emsTitle')}>
        <div className="modal-header">
          <h2 className="modal-title">{t('termination.emsTitle')}</h2>
          <button type="button" className="modal-close-btn" onClick={handleClose} aria-label={t('common.close')}>&times;</button>
        </div>
        {view === 'form' ? (
          <>
            <div className="modal-content flex flex-col gap-3">
              <div className="bg-surface border border-line rounded-md px-3 py-2">
                <div className="font-semibold">{code}</div>
              </div>
              <div className="flex flex-col gap-1">
                <label className="form-label">{t('termination.emsLabel')}</label>
                <Input
                  value={value}
                  onChange={e => setValue(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') save(); }}
                  placeholder="EX123456789TH"
                  className="w-full"
                  autoFocus
                />
                <span className="text-xs text-subtle">{t('termination.emsHint')}</span>
              </div>
            </div>
            <ModalErrorBand message={error} onDismiss={() => setError(null)} />
            <div className="modal-footer">
              <Button variant="ghost" onClick={handleClose}>{t('common.cancel')}</Button>
              <Button
                color="primary"
                onClick={save}
                disabled={!clean || saving || clean === initial}
                startIcon={saving ? <Loader2 size={16} className="animate-spin" /> : undefined}
              >
                {t('common.save')}
              </Button>
            </div>
          </>
        ) : (
          <ActionDoneView
            headline={t('termination.emsSaved')}
            contractCode={code}
            detailRows={[{ label: 'EMS', value: saved, emphasis: true }]}
            onClose={forceClose}
          />
        )}
      </Modal>
      <DiscardModal open={confirmClose} onCancel={() => setConfirmClose(false)} onDiscard={forceClose} />
    </>
  );
}

// ── Void ─────────────────────────────────────────────────────────────────
function VoidModal({ notice, contractId, onClose }: { notice: TerminationNotice | null; contractId: number; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [view, setView] = useState<'form' | 'done'>('form');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [confirmClose, setConfirmClose] = useState(false);
  const open = !!notice;

  useEffect(() => {
    if (!notice) return;
    setView('form');
    setReason('');
    setCode(notice.code_display);
    setError(null);
    setConfirmClose(false);
  }, [notice]);

  const trimmed = reason.trim();

  const submit = async () => {
    if (!notice || !trimmed || saving) return;
    setSaving(true);
    setError(null);
    try {
      await apiClient.rpc('fn_contract_termination_notice_void', { p_notice_id: notice.notice_id, p_reason: trimmed });
      setView('done');
      qc.invalidateQueries({ queryKey: terminationNoticesKey(contractId) });
    } catch (err) {
      setError(apiErrText(err, t));
    } finally {
      setSaving(false);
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
      <Modal open={open} onClose={handleClose} maxWidth="28rem" width="100%" ariaLabel={t('termination.voidTitle')}>
        <div className="modal-header">
          <h2 className="modal-title">{t('termination.voidTitle')}</h2>
          <button type="button" className="modal-close-btn" onClick={handleClose} aria-label={t('common.close')}>&times;</button>
        </div>
        {view === 'form' ? (
          <>
            <div className="modal-content flex flex-col gap-3">
              <div className="bg-surface border border-line rounded-md px-3 py-2">
                <div className="font-semibold">{code}</div>
              </div>
              <p className="text-sm text-subtle">{t('termination.voidHint')}</p>
              <div className="flex flex-col gap-1">
                <label className="form-label">{t('termination.voidReason')} <span className="text-danger-fg">*</span></label>
                <TextArea value={reason} onChange={e => setReason(e.target.value)} maxLength={NOTE_MAX} rows={3} className="w-full" />
                <span className="ml-auto text-xs text-subtle">{reason.length} / {NOTE_MAX}</span>
              </div>
            </div>
            <ModalErrorBand message={error} onDismiss={() => setError(null)} />
            <div className="modal-footer">
              <Button variant="ghost" onClick={handleClose}>{t('common.cancel')}</Button>
              <Button
                color="danger"
                onClick={submit}
                disabled={!trimmed || saving}
                startIcon={saving ? <Loader2 size={16} className="animate-spin" /> : <Ban size={16} />}
              >
                {t('termination.voidConfirm')}
              </Button>
            </div>
          </>
        ) : (
          <ActionDoneView
            headline={t('termination.voidDone')}
            contractCode={code}
            tone="warning"
            detailRows={[{ label: t('termination.voidReason'), value: trimmed }]}
            onClose={forceClose}
          />
        )}
      </Modal>
      <DiscardModal open={confirmClose} onCancel={() => setConfirmClose(false)} onDiscard={forceClose} />
    </>
  );
}

function DiscardModal({ open, onCancel, onDiscard }: { open: boolean; onCancel: () => void; onDiscard: () => void }) {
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
