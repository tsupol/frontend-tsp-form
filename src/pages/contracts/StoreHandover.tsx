// ใบคืนเครื่องที่ร้าน (UI_SUMMARY/183): the customer walks in to give the device
// back; staff issue a one-page "บันทึกการส่งมอบเครื่องคืนและยินยอมเลิกสัญญา",
// the customer signs it on their phone by QR. Built from the same parts as the
// fact statement (182) — `SignDocs.tsx`. What is this document's own:
//   · the box on the device tab (after the primary device card, so the sheets
//     still show after the device is unbound), with a second button for the
//     blank paper sheet (no internet / no phone — §3.8);
//   · one optional field, `p_note` (accessories returned / device condition,
//     ≤ 500), printed on the sheet and fixed once signed;
//   · the yellow banner on every tab while a signed sheet waits for the
//     contract to be cancelled (`pending_close`, §3.7).
//
// ⛔ The sheet neither unbinds the device nor cancels the contract, and the
// screen never does either for the staff: the done step and the banner only
// say what to do next. Both buttons work the same with or without a sheet.
// Rights come from `can_start` / `can_void` / `pending_close` only. A deal
// partner shop uses its own return sheet (146): no request, no box.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Button, TextArea } from 'tsp-form';
import { AlertTriangle, FileSignature, FileText, Link2Off, Plus } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { beMediaStoreHandoverBlankPdf } from '../../lib/beMedia';
import { formatDateTime } from '../../lib/format';
import {
  IssueSignDocModal, SignDocRow, SignDocPdfModal, SignDocVoidModal, useSignDocList, openPdf, signingPdf,
  type SignDocItem, type SignDocList, type SignDocKind, type SignDocStart, type PdfTarget,
} from './SignDocs';
import { middleClick } from '../../lib/middleClick';

export interface StoreHandoverItem extends SignDocItem {
  /** Accessories / condition typed at issue; null = left empty. */
  note: string | null;
  /** The device (AT-…) printed on that sheet. */
  asset_code_display: string | null;
}

export interface StoreHandoverList extends SignDocList<StoreHandoverItem> {
  is_partner_contract: boolean;
  /** A signed sheet, and the contract is not cancelled yet → banner. */
  pending_close: boolean;
  /** Picks the banner's wording. */
  device_still_bound: boolean;
}

interface StoreHandoverStart extends SignDocStart {
  note: string | null;
}

export const storeHandoverKey = (contractId: number) => ['contract-store-handover', contractId];

export const STORE_HANDOVER_KIND: SignDocKind = {
  i18n: 'storeHandover',
  listRpc: 'fn_contract_store_handover_list',
  startRpc: 'fn_contract_store_handover_start',
  voidRpc: 'fn_contract_store_handover_void',
  queryKey: storeHandoverKey,
  testId: 'store-handover',
  // From fn_mobile_capture_request_session: the user can't collect a signature.
  qrDeniedKey: 'storeHandover.qrNoPermission',
};

export const STORE_HANDOVER_NOTE_MAX = 500;
// The label follows the UI language; the text put in the field is always
// Thai, because it is printed on a Thai sheet.
const NOTE_CHIPS = ['chipBox', 'chipCable', 'chipCharger'] as const;

/** Box + banner + the issue window's poll all read this one query. */
export function useStoreHandoverList(contractId: number) {
  const { isDealPartner } = useAuth();
  return useSignDocList<StoreHandoverList>(STORE_HANDOVER_KIND, contractId, { enabled: !isDealPartner });
}

/** Where the banner's button lands: the unbind button on the device tab. */
const UNBIND_SELECTOR = '[data-action="UNBIND_DEVICE"]';
const BOX_SELECTOR = '[data-testid="store-handover"]';

// The device tab mounts only once it is picked, so look for a few frames.
function scrollToWhenReady(selectors: string[], framesLeft = 60) {
  for (const sel of selectors) {
    const el = document.querySelector<HTMLElement>(sel);
    if (el) {
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      el.focus({ preventScroll: true });
      return;
    }
  }
  if (framesLeft > 0) requestAnimationFrame(() => scrollToWhenReady(selectors, framesLeft - 1));
}

// ── The box on the device tab ────────────────────────────────────────────
export function StoreHandoverBox({ contractId, contractCode }: { contractId: number; contractCode: string | null }) {
  const { t } = useTranslation();
  const { isDealPartner } = useAuth();
  // `reopenNote` set = show the QR of that waiting sheet again; its own note
  // goes back verbatim (another note would void it and issue a new one).
  const [issue, setIssue] = useState<{ open: boolean; reopen: { note: string | null } | null }>({ open: false, reopen: null });
  const [pdfTarget, setPdfTarget] = useState<PdfTarget | null>(null);
  const [voidTarget, setVoidTarget] = useState<StoreHandoverItem | null>(null);

  const { data } = useStoreHandoverList(contractId);
  if (isDealPartner || !data || data.is_partner_contract) return null;
  if (!data.can_start && data.items.length === 0) return null;

  const pdfOf = (s: StoreHandoverItem): PdfTarget => ({
    title: t('storeHandover.title'),
    code: s.code_display,
    fileName: `${s.code_display || 'store-handover'}.pdf`,
    fetchPdf: signingPdf(contractId, s.signing_id),
  });
  const blankPdf: PdfTarget = {
    title: t('storeHandover.paperTitle'),
    code: contractCode ?? '',
    fileName: `${contractCode ?? contractId}-return-blank.pdf`,
    fetchPdf: () => beMediaStoreHandoverBlankPdf(contractId),
  };

  return (
    <section className="border border-line rounded-md px-4 py-3 flex flex-col gap-3" data-testid="store-handover">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-[16rem] flex-1">
          <h3 className="text-sm font-semibold text-fg">{t('storeHandover.title')}</h3>
          <p className="text-xs text-subtle mt-0.5">{t('storeHandover.boxHint')}</p>
        </div>
        {data.can_start && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              startIcon={<FileText size={14} />}
              data-testid="store-handover-paper"
              {...middleClick(() => { void openPdf(blankPdf, true, setPdfTarget); })}
              onClick={(e) => { void openPdf(blankPdf, e.ctrlKey || e.metaKey, setPdfTarget); }}
            >
              {t('storeHandover.paperButton')}
            </Button>
            <Button
              size="sm"
              color="primary"
              startIcon={<FileSignature size={14} />}
              data-testid="store-handover-issue"
              onClick={() => setIssue({ open: true, reopen: null })}
            >
              {t('storeHandover.issueButton')}
            </Button>
          </div>
        )}
      </div>

      {data.items.length > 0 && (
        <div className="flex flex-col divide-y divide-line border-t border-line">
          {data.items.map(s => (
            <SignDocRow
              key={s.signing_id}
              kind={STORE_HANDOVER_KIND}
              s={s}
              canShowQr={data.can_start}
              detail={<HandoverDetail s={s} />}
              onPdf={(newTab) => { void openPdf(pdfOf(s), newTab, setPdfTarget); }}
              onQr={() => setIssue({ open: true, reopen: { note: s.note } })}
              onVoid={() => setVoidTarget(s)}
            />
          ))}
        </div>
      )}

      <IssueStoreHandoverModal
        open={issue.open}
        reopen={issue.reopen}
        onClose={() => setIssue(prev => ({ ...prev, open: false }))}
        contractId={contractId}
        contractCode={contractCode}
      />
      <SignDocPdfModal kind={STORE_HANDOVER_KIND} target={pdfTarget} onClose={() => setPdfTarget(null)} />
      <SignDocVoidModal kind={STORE_HANDOVER_KIND} item={voidTarget} contractId={contractId} onClose={() => setVoidTarget(null)} />
    </section>
  );
}

function HandoverDetail({ s }: { s: StoreHandoverItem }) {
  const { t } = useTranslation();
  const tone = s.status === 'VOIDED' ? 'text-subtle' : 'text-fg';
  return (
    <>
      {s.asset_code_display && (
        <div className={`text-sm ${tone}`}>
          <span className="text-subtle">{t('storeHandover.device')}: </span>{s.asset_code_display}
        </div>
      )}
      <div className={`text-sm ${tone} whitespace-pre-line break-words`}>
        <span className="text-subtle">{t('storeHandover.noteLabel')}: </span>
        {s.note ?? <span className="text-subtler">{t('storeHandover.noNote')}</span>}
      </div>
    </>
  );
}

// ── Issue window ─────────────────────────────────────────────────────────
function IssueStoreHandoverModal({ open, reopen, onClose, contractId, contractCode }: {
  open: boolean;
  /** Non-null = show the QR of that waiting sheet again, with its own note. */
  reopen: { note: string | null } | null;
  onClose: () => void;
  contractId: number;
  contractCode: string | null;
}) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const [note, setNote] = useState('');

  useEffect(() => {
    if (open) setNote('');
  }, [open]);

  const addChip = (text: string) => {
    setNote(prev => {
      if (prev.includes(text)) return prev;
      const next = prev.trim() ? `${prev.trim()} ${text}` : text;
      return next.slice(0, STORE_HANDOVER_NOTE_MAX);
    });
  };

  // A seal may move the dunning state (repo / legal pool → *_COMPLETED) and
  // writes a contract log line.
  const onSealed = () => {
    qc.invalidateQueries({ queryKey: ['contract-detail', contractId] });
    qc.invalidateQueries({ queryKey: ['contract-actions', contractId] });
    qc.invalidateQueries({ queryKey: ['contract-signings', contractId] });
    qc.invalidateQueries({ queryKey: ['contract-notes', contractId] });
    qc.invalidateQueries({ queryKey: ['repo'] });
    qc.invalidateQueries({ queryKey: ['cc'] });
  };

  return (
    <IssueSignDocModal<StoreHandoverStart, StoreHandoverItem>
      kind={STORE_HANDOVER_KIND}
      open={open}
      // The row's note exactly as the list gave it — null stays null.
      reopenParams={reopen ? { p_note: reopen.note } : null}
      onClose={onClose}
      contractId={contractId}
      contractCode={contractCode}
      formParams={() => ({ p_note: note.trim() || null })}
      formDirty={note.length > 0}
      renderForm={() => (
        <>
          <p className="text-sm text-subtle">{t('storeHandover.formHint')}</p>
          <div className="flex flex-col">
            <label className="form-label">
              {t('storeHandover.noteLabel')}
              <span className="text-subtler font-normal"> ({t('common.optional')})</span>
            </label>
            <TextArea
              value={note}
              onChange={e => setNote(e.target.value)}
              maxLength={STORE_HANDOVER_NOTE_MAX}
              rows={3}
              className="w-full"
              placeholder={t('storeHandover.notePlaceholder')}
              data-testid="store-handover-note"
            />
            <div className="flex flex-wrap items-center gap-1 mt-1.5">
              {NOTE_CHIPS.map(k => (
                <Button key={k} size="sm" variant="outline" startIcon={<Plus size={14} />} onClick={() => addChip(t(`storeHandover.${k}`, { lng: 'th' }))}>
                  {t(`storeHandover.${k}`)}
                </Button>
              ))}
              <span className="ml-auto text-xs text-subtle">{note.length} / {STORE_HANDOVER_NOTE_MAX}</span>
            </div>
            <span className="text-xs text-subtle mt-1">{t('storeHandover.noteHint')}</span>
          </div>
        </>
      )}
      infoLines={(started) => (
        <div className="text-xs text-subtle mt-0.5 whitespace-pre-line break-words">
          {t('storeHandover.noteLabel')}: {started.note ?? t('storeHandover.noNote')}
        </div>
      )}
      doneRows={(sealed) => [
        ...(contractCode ? [{ label: t('storeHandover.contract'), value: contractCode }] : []),
        { label: t('storeHandover.signedAt'), value: formatDateTime(sealed.lessee_signed_at, i18n.language) },
        ...(sealed.asset_code_display ? [{ label: t('storeHandover.device'), value: sealed.asset_code_display }] : []),
        ...(sealed.note ? [{ label: t('storeHandover.noteLabel'), value: sealed.note }] : []),
      ]}
      doneExtras={() => (
        <div className="alert alert-warning">
          <AlertTriangle size={16} className="shrink-0" />
          <div className="min-w-0">
            <div className="alert-title">{t('storeHandover.nextTitle')}</div>
            <div className="alert-description">{t('storeHandover.nextSteps')}</div>
          </div>
        </div>
      )}
      // The next step is the unbind button (on the device tab, right above the
      // box) — the window takes them there; printing stays on the row.
      doneAction={(_sealed, close) => ({
        label: t('storeHandover.bannerGoUnbind'),
        startIcon: <Link2Off size={16} />,
        isNextStep: true,
        onClick: () => { close(); scrollToWhenReady([UNBIND_SELECTOR, BOX_SELECTOR]); },
      })}
      onSealed={onSealed}
    />
  );
}

// ── Banner on every tab of the contract page (§3.7) ──────────────────────
export function StoreHandoverBanner({ contractId, onShowDevice }: { contractId: number; onShowDevice: () => void }) {
  const { t } = useTranslation();
  const { data } = useStoreHandoverList(contractId);
  if (!data || data.is_partner_contract || !data.pending_close) return null;
  const code = data.items.find(i => i.status === 'SEALED')?.code_display ?? '';

  const goToUnbind = () => {
    onShowDevice();
    // No unbind button for this user → land on the box instead.
    scrollToWhenReady([UNBIND_SELECTOR, BOX_SELECTOR]);
  };

  return (
    <div className="flex-none px-4 pt-3" data-testid="store-handover-banner">
      <div className="alert alert-warning">
        <AlertTriangle size={16} className="shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="alert-description">
            {t(data.device_still_bound ? 'storeHandover.bannerBound' : 'storeHandover.bannerUnbound', { code })}
          </div>
        </div>
        {data.device_still_bound && (
          <Button size="sm" variant="outline" startIcon={<Link2Off size={14} />} onClick={goToUnbind}>
            {t('storeHandover.bannerGoUnbind')}
          </Button>
        )}
      </div>
    </div>
  );
}
