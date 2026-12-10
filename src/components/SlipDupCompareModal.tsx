import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Badge, Button, Modal } from 'tsp-form';
import { EqualNot, ImageOff, XCircle } from 'lucide-react';
import { apiClient } from '../lib/api';
import { translateApiError } from '../lib/apiErrors';
import { fmtCurrency } from '../lib/format';
import { normalizeKey } from '../lib/mediaPath';
import { useMediaUrl } from '../hooks/useMediaUrl';
import { DateTime } from './DateTime';
import { EntityCodeLink } from './EntityCodeLink';
import { MediaLightbox } from './MediaLightbox';
import { PickRow } from './PickRow';
import { submissionStatusColor, type SubmissionStatus } from './SubmissionReviewPanel';

/* ───────────────────────────────────────────────────────────
   "ตรวจเทียบสลิปที่ซ้ำ" — nnf mig 1890,
   UI_FEEDBACK/2026-12-04_IMPLEMENT_slip_dup_compare_1890.md.
   The slip being reviewed (current) on the left, the one picked from the
   system's list of duplicates on the right, so the eye can compare them.
   Read only: approve/reject stay in the review panel. The screen never says
   the slips are or aren't the same transfer — both slips' values sit side by
   side in one table, and fields whose values differ are marked (FactsTable).
   One RPC call when the button is pressed; two images at a time (current +
   picked), the picked one loaded when the pick changes.
   ─────────────────────────────────────────────────────────── */

interface DupSlipImage { media_id: number; storage_path: string; mime_type: string | null }

interface DupSlip {
  submission_id: number;
  code_display: string;
  status: SubmissionStatus;
  amount: number | null;
  submitted_at: string;
  submit_channel: string | null;
  transfer_at: string | null;
  contract_id: number;
  contract_code_display: string | null;
  branch_name: string | null;
  customer_id: number | null;
  customer_name: string | null;
  reviewed_at: string | null;
  reject_reason: string | null;
  bill_id: number | null;
  bill_code_display: string | null;
  bill_status: string | null;
  transaction_ref: string | null;
  ocr_amount: number | null;
  ocr_transfer_at: string | null;
  ocr_sender_name: string | null;
  image: DupSlipImage | null;
  // mig 1938: whether this slip's money was cancelled — the bill voided or the
  // payment reversed by a credit note (the bill then stays PAID, so bill_status
  // cannot tell). Decide on is_voided alone; the other two only say which way.
  is_voided: boolean;
  bill_is_voided: boolean;
  payment_is_voided: boolean;
  void_reason_code: string | null;
}

interface DupMatch extends DupSlip {
  match_via: 'HASH' | 'TXREF' | 'HASH+TXREF';
  detected_at: string;
}

interface DupCompare {
  current: DupSlip;
  matches: DupMatch[];
  match_count: number;
  list_limit: number;
}

export function SlipDupCompareModal({ open, submissionId, onClose }: {
  open: boolean;
  submissionId: number | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  // Keep the last id through the closing animation (the parent clears it).
  const lastId = useRef(submissionId);
  if (submissionId != null) lastId.current = submissionId;
  const id = submissionId ?? lastId.current;

  const q = useQuery({
    queryKey: ['slip-dup-compare', id],
    queryFn: () => apiClient.rpc<DupCompare>('fn_payment_submission_dup_compare', { p_submission_id: id }),
    enabled: open && id != null,
    staleTime: 0,
    // 403 / 404 are final: show them at once, not after the default retries
    // (meanwhile an earlier answer for the same slip would still be on screen).
    retry: false,
  });
  const data = q.data;

  const [pickedId, setPickedId] = useState<number | null>(null);
  const [zoomKey, setZoomKey] = useState<string | null>(null);
  // Start on the first row (newest — the order comes from the backend).
  useEffect(() => {
    if (open) setPickedId(data?.matches[0]?.submission_id ?? null);
  }, [open, data]);
  const picked = data?.matches.find(m => m.submission_id === pickedId) ?? null;

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        // Wide only for the two pictures: an error alone sits in a normal-width box.
        maxWidth={q.isError ? '32rem' : '68rem'}
        width="100%"
        ariaLabel={t('slipCompare.title')}
      >
        <div className="flex flex-col overflow-hidden">
          <div className="modal-header">
            <h2 className="modal-title">{t('slipCompare.title')}</h2>
            <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Close">×</button>
          </div>
          <div className="modal-content min-w-0" data-testid="slip-dup-compare">
            {q.isError ? (
              // An error is an error — never "no duplicates".
              <div className="alert alert-danger" data-testid="slip-dup-error">
                <XCircle size={16} />
                <div><div className="alert-description">{translateApiError(q.error, t)}</div></div>
              </div>
            ) : !data ? (
              <div className="h-64 rounded-md bg-surface-soft animate-pulse" />
            ) : (
              <div className="flex flex-col gap-4">
                <MatchPicker data={data} pickedId={pickedId} onPick={setPickedId} />

                {/* Wide screen: the two pictures next to each other, the values of
                    both in a table on the right, so nothing needs scrolling. The
                    pictures take the room; the table keeps a fixed width.
                    Narrower: the two pictures side by side, the table below.
                    A line under the list, and one between pictures and table. */}
                {/* A voided tag wraps a picker card onto a third line; with one
                    row of cards that adds a line above the pictures, so they give
                    it back (--slip-dup-extra) instead of scrolling the window. */}
                <div
                  className="grid gap-4 border-t border-line pt-4 md:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_30rem] lg:items-start"
                  style={{ '--slip-dup-extra': data.matches.length <= 4 && data.matches.some(m => m.is_voided) ? '1.5rem' : '0rem' } as CSSProperties}
                >
                  <div className="min-w-0">
                    <SlipColumn
                      heading={t('slipCompare.current')}
                      slip={data.current}
                      onZoom={setZoomKey}
                      testId="slip-dup-current"
                    />
                  </div>
                  <div className="min-w-0">
                    {picked ? (
                      <SlipColumn
                        key={picked.submission_id}
                        marked
                        heading={t('slipCompare.picked')}
                        slip={picked}
                        onZoom={setZoomKey}
                        testId="slip-dup-picked"
                      />
                    ) : (
                      <div className="h-full min-h-48 rounded-md border border-dashed border-line flex items-center justify-center text-sm text-subtle px-4 text-center">
                        {t('slipCompare.noMatches')}
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 md:col-span-2 lg:col-span-1 border-t border-line pt-4 lg:border-t-0 lg:pt-0 lg:border-l lg:pl-4 lg:self-stretch">
                    <FactsTable current={data.current} picked={picked} />
                  </div>
                </div>
              </div>
            )}
          </div>
          <div className="modal-footer">
            <Button color="primary" onClick={onClose}>{t('common.close')}</Button>
          </div>
        </div>
      </Modal>
      <MediaLightbox open={!!zoomKey} mediaKey={zoomKey} onClose={() => setZoomKey(null)} alt="slip" />
    </>
  );
}

/** The system's list of duplicates, newest first, every row. */
function MatchPicker({ data, pickedId, onPick }: {
  data: DupCompare;
  pickedId: number | null;
  onPick: (id: number) => void;
}) {
  const { t } = useTranslation();
  if (data.matches.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="text-sm font-medium">
        {t('slipCompare.matchesTitle', { count: data.match_count })}
      </div>
      {data.match_count > data.matches.length && (
        <div className="text-xs text-subtle">
          {t('slipCompare.moreNotShown', { shown: data.matches.length, total: data.match_count })}
        </div>
      )}
      <div role="radiogroup" className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2 max-h-36 overflow-auto better-scroll">
        {data.matches.map(m => (
          <PickRow
            key={m.submission_id}
            selected={m.submission_id === pickedId}
            onPick={() => onPick(m.submission_id)}
            testId={`slip-dup-match-${m.submission_id}`}
          >
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-medium tabular-nums text-sm">{m.code_display}</span>
              <Badge size="xs" color={submissionStatusColor(m.status)}>
                {t(`paymentSubmissions.status_${m.status}`)}
              </Badge>
              <VoidedTag slip={m} />
            </div>
            <div className="text-xs text-subtle">
              {t(`paymentSubmissions.dupVia_${m.match_via}`, { defaultValue: m.match_via })}
              {' · '}
              <DateTime value={m.submitted_at} showTime />
            </div>
          </PickRow>
        ))}
      </div>
    </div>
  );
}

function SlipColumn({ heading, slip, onZoom, testId, marked = false }: {
  heading: string;
  slip: DupSlip;
  onZoom: (key: string) => void;
  testId: string;
  /** The duplicate picked from the list: framed in the same colour as its
   *  picked card above (and its table column), so the two near-identical
   *  pictures are never mixed up. Selection colour, not a verdict: the screen
   *  does not say which slip is wrong. Both columns carry the same border and
   *  padding (transparent when unmarked) so the two pictures stay the same
   *  size and level. */
  marked?: boolean;
}) {
  return (
    <div
      className={`flex flex-col gap-2 min-w-0 rounded-md border-2 p-2 ${marked ? 'border-primary bg-primary-soft' : 'border-transparent'}`}
      data-testid={testId}
    >
      {/* One line on both sides, so the two pictures start level; the status
          is a row of the table beside it. */}
      <div className="flex items-center gap-2 min-w-0" data-testid={`${testId}-head`}>
        <span className="text-xs text-subtle shrink-0">{heading}</span>
        <span className="font-semibold tabular-nums shrink-0">{slip.code_display}</span>
        <VoidedTag slip={slip} withReason />
      </div>
      <SlipImage image={slip.image} alt={slip.code_display} onZoom={onZoom} />
    </div>
  );
}

/** "ถูกยกเลิก" in red when this slip's money was cancelled (mig 1938 is_voided —
 *  never bill_status: a credit note leaves the bill PAID). The same tag and word
 *  as the slip list, with the void reason beside it where there is room. */
function VoidedTag({ slip, withReason = false }: { slip: DupSlip; withReason?: boolean }) {
  const { t } = useTranslation();
  if (!slip.is_voided) return null;
  return (
    <span className="inline-flex items-center gap-1.5 min-w-0" data-testid="slip-dup-voided">
      <Badge size="xs" color="danger" className="shrink-0">{t('paymentSubmissions.voidedShort')}</Badge>
      {withReason && slip.void_reason_code && (
        <span className="text-xs text-danger-fg truncate">
          {t(`paymentSubmissions.voidReason_${slip.void_reason_code}`, { defaultValue: t('paymentSubmissions.voidReasonUnspecified') })}
        </span>
      )}
    </span>
  );
}

/** One slip picture, whole (contain) at a fixed height so the two sit level. */
function SlipImage({ image, alt, onZoom }: {
  image: DupSlipImage | null;
  alt: string;
  onZoom: (key: string) => void;
}) {
  const { t } = useTranslation();
  const key = image ? normalizeKey(image.storage_path) : null;
  const { url, error } = useMediaUrl(key);
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [key]);

  const box = 'h-[calc(90vh-20.25rem-var(--slip-dup-extra,0rem))] min-h-64 w-full rounded-md border border-line bg-surface overflow-hidden';
  if (!image || error || broken) {
    return (
      <div className={`${box} flex flex-col items-center justify-center gap-2 text-sm text-subtle`} data-testid="slip-dup-noimage">
        <ImageOff size={24} />
        <span>{!image ? t('slipCompare.noImage') : t('slipCompare.imageError')}</span>
      </div>
    );
  }
  if (!url) return <div className={`${box} animate-pulse`} />;
  return (
    <button type="button" className={`${box} p-0 cursor-zoom-in`} onClick={() => onZoom(key!)} aria-label={alt}>
      <img src={url} alt={alt} className="w-full h-full object-contain" onError={() => setBroken(true)} />
    </button>
  );
}

/** One row of the table. `a`/`b` are the raw values compared for "differs";
 *  null on a row that is not compared (status, bill… differ by nature). */
interface FactRow { key: string; label: string; cur: ReactNode; pick: ReactNode; a?: unknown; b?: unknown }
interface FactGroup { key: string; title: string; compared: boolean; rows: FactRow[] }

const FACT_COLS = 'grid grid-cols-[7rem_minmax(0,1fr)_minmax(0,1fr)]';

/** Both slips' values side by side, in three groups. In the two groups whose
 *  values should match when it is the same transfer (the transfer itself, and
 *  whose contract it went to), a row whose two raw values are not equal is
 *  marked, and the header counts them — a reading aid (work order §1: colour
 *  to make the comparison easy). It compares field values only: it never says
 *  the slips are or aren't the same transfer. A row with a value on one side
 *  only is not marked. */
function FactsTable({ current, picked }: { current: DupSlip; picked: DupMatch | null }) {
  const { t } = useTranslation();
  const money = (n: number | null) => (n == null ? null : fmtCurrency(n));
  const when = (v: string | null) => (v ? <DateTime value={v} showTime /> : null);
  const contract = (s: DupSlip) => s.contract_code_display
    ? <EntityCodeLink to={`/admin/contracts/search/${s.contract_id}`} code={s.contract_code_display} className="tabular-nums" />
    : null;
  const bill = (s: DupSlip) => s.bill_id && s.bill_code_display
    ? (
      <span className="inline-flex items-center gap-1.5 flex-wrap">
        <EntityCodeLink to={`/admin/accounting/bills/${s.bill_id}`} code={s.bill_code_display} className="tabular-nums" />
        {s.bill_status && (
          // Same tag as the review panel's bill line: red when the money was
          // cancelled (is_voided — a credit note leaves the bill PAID).
          <Badge size="xs" color={s.is_voided ? 'danger' : 'default'}>
            {t(`paymentSubmissions.billStatus_${s.bill_status}`, { defaultValue: s.bill_status })}
          </Badge>
        )}
      </span>
    )
    : null;
  const status = (s: DupSlip) => (
    <span className="inline-flex items-center gap-1.5 flex-wrap">
      <Badge size="xs" color={submissionStatusColor(s.status)}>
        {t(`paymentSubmissions.status_${s.status}`)}
      </Badge>
      <VoidedTag slip={s} withReason />
    </span>
  );
  const p = picked;

  const groups: FactGroup[] = [
    { key: 'transfer', title: t('slipCompare.groupTransfer'), compared: true, rows: [
      { key: 'amount', label: t('slipCompare.amount'), cur: money(current.amount), pick: p && money(p.amount), a: current.amount, b: p?.amount },
      { key: 'transferAt', label: t('paymentSubmissions.transferAt'), cur: when(current.transfer_at), pick: p && when(p.transfer_at), a: current.transfer_at, b: p?.transfer_at },
      { key: 'ocrAmount', label: t('slipCompare.ocrAmount'), cur: money(current.ocr_amount), pick: p && money(p.ocr_amount), a: current.ocr_amount, b: p?.ocr_amount },
      { key: 'ocrTransferAt', label: t('slipCompare.ocrTransferAt'), cur: when(current.ocr_transfer_at), pick: p && when(p.ocr_transfer_at), a: current.ocr_transfer_at, b: p?.ocr_transfer_at },
      { key: 'ocrSender', label: t('paymentSubmissions.ocrSenderName'), cur: current.ocr_sender_name, pick: p?.ocr_sender_name, a: current.ocr_sender_name, b: p?.ocr_sender_name },
      { key: 'txref', label: t('paymentSubmissions.transactionRef'), cur: current.transaction_ref, pick: p?.transaction_ref, a: current.transaction_ref, b: p?.transaction_ref },
    ] },
    { key: 'owner', title: t('slipCompare.groupOwner'), compared: true, rows: [
      { key: 'contract', label: t('slipCompare.contract'), cur: contract(current), pick: p && contract(p), a: current.contract_id, b: p?.contract_id },
      { key: 'customer', label: t('slipCompare.customer'), cur: current.customer_name, pick: p?.customer_name, a: current.customer_id, b: p?.customer_id },
      { key: 'branch', label: t('slipCompare.branch'), cur: current.branch_name, pick: p?.branch_name, a: current.branch_name, b: p?.branch_name },
    ] },
    { key: 'outcome', title: t('slipCompare.groupOutcome'), compared: false, rows: [
      { key: 'status', label: t('common.status'), cur: status(current), pick: p && status(p) },
      { key: 'bill', label: t('slipCompare.bill'), cur: bill(current), pick: p && bill(p) },
      { key: 'rejectReason', label: t('paymentSubmissions.rejectReason'), cur: current.reject_reason, pick: p?.reject_reason },
      { key: 'via', label: t('slipCompare.matchVia'), cur: null, pick: p && t(`paymentSubmissions.dupVia_${p.match_via}`, { defaultValue: p.match_via }) },
      { key: 'submittedAt', label: t('paymentSubmissions.submittedAt'), cur: <Sent s={current} />, pick: p && <Sent s={p} /> },
    ] },
  ];
  const has = (v: ReactNode) => v != null && v !== '';
  const shown = groups
    .map(g => ({ ...g, rows: g.rows.filter(r => has(r.cur) || has(r.pick)) }))
    .filter(g => g.rows.length > 0);
  const differs = (g: FactGroup, r: FactRow) =>
    !!p && g.compared && r.a != null && r.b != null && r.a !== r.b;
  const diffCount = shown.reduce((n, g) => n + g.rows.filter(r => differs(g, r)).length, 0);

  return (
    <div className="rounded-md border border-line overflow-hidden text-sm" data-testid="slip-dup-facts">
      <div className={`${FACT_COLS} bg-surface-hover text-xs text-subtle`}>
        <div className="px-3 py-1" data-testid="slip-dup-diff-count">
          {p && (diffCount > 0
            ? <span className="inline-flex items-center gap-1 font-medium text-warning-fg"><EqualNot size={12} />{t('slipCompare.diffCount', { count: diffCount })}</span>
            : t('slipCompare.noDiff'))}
        </div>
        <div className="px-3 py-1">{t('slipCompare.current')}</div>
        <div className={`px-3 py-1 ${p ? 'bg-primary-soft text-primary-fg font-medium' : ''}`}>{p ? t('slipCompare.picked') : null}</div>
      </div>
      {shown.map(g => (
        <div key={g.key}>
          <div className="border-t border-line px-3 pt-1.5 text-xs font-medium text-subtle">{g.title}</div>
          {g.rows.map(r => {
            const diff = differs(g, r);
            return (
              <div
                key={r.key}
                className={`${FACT_COLS} items-baseline ${diff ? 'bg-warning-soft/50' : ''}`}
                data-testid={`slip-dup-fact-${r.key}`}
                data-differs={diff || undefined}
              >
                <div className={`px-3 py-1 text-xs flex items-center gap-1 ${diff ? 'text-warning-fg font-medium' : 'text-subtle'}`}>
                  {diff && <EqualNot size={12} className="shrink-0" aria-label={t('slipCompare.differs')} />}
                  {r.label}
                </div>
                <div className="px-3 py-1 min-w-0 break-words">{r.cur ?? '—'}</div>
                <div className={`px-3 py-1 min-w-0 break-words ${diff ? 'text-warning-fg font-medium' : ''}`}>{p ? (r.pick ?? '—') : null}</div>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function Sent({ s }: { s: DupSlip }) {
  return (
    <span>
      <DateTime value={s.submitted_at} showTime />
      {s.submit_channel && <span className="text-subtle"> · {s.submit_channel}</span>}
    </span>
  );
}
