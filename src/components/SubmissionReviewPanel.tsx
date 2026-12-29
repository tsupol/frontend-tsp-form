import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppDeviceMark } from './appDevice/AppDeviceMark';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Badge, Button, IconText,
} from 'tsp-form';
import { XCircle, AlertTriangle, ImageOff, ExternalLink, CheckCircle, Loader2, Copy, Columns2, PencilLine, History, Info, ChevronDown, ChevronUp, Split } from 'lucide-react';
import { SlipDupCompareModal } from './SlipDupCompareModal';
import { apiClient, ApiError } from '../lib/api';
import { wsClient } from '../lib/api/ws';
import { DateTime } from './DateTime';
import { fmtCurrency, formatDateTime } from '../lib/format';
import { useAuth } from '../contexts/AuthContext';
import { useMyPermissions } from '../hooks/useMyPermissions';
import { MediaLightbox, MediaThumbButton } from './MediaLightbox';
import { normalizeKey } from '../lib/mediaPath';
import { translateApiError } from '../lib/apiErrors';
import { BillDayBlockedNotice } from './BillDayPreview';
import { useBillDatePreview, useBillDayConfirm } from '../hooks/useBillDay';
import { isQuietDuplicate, slipReviewerName } from './slipReviewHelpers';
import { billDayShiftedText, type BillDay } from '../lib/billDay';
import {
  SlipPayoffStatusBox, SlipPayoffConfirmModal, SlipPayoffWithdrawModal,
  payoffBlockedText, FiguresLit, PayoffOfferedLines, type PayoffPhase, type PayoffPreview,
} from './SlipPayoff';
import { SlipReopenModal } from './SlipReopenModal';
import { SlipRejectModal } from './SlipRejectModal';
import { SlipApproveGateModal } from './SlipApproveGateModal';
import { BankAccountSelect } from './BankAccountSelect';
import { SlipSentDayBand } from './SlipSentDay';
import { ErrorWayOutLink } from './ApiErrorAlert';
import { useSlipStaffNote } from './SlipStaffNote';
import { SlipAmountAdjustModal } from './SlipAmountAdjustModal';
import { useSlipAmountConfirm } from './SlipApproveAmountConfirm';
import { SlipHistoryModal } from './SlipHistoryModal';
import { useJumpFlash, type JumpRequest } from '../hooks/useJumpFlash';
import { InstallmentTargetBox } from './InstallmentTargetBox';
import { shortLabel, type InstallmentTarget } from '../lib/installmentTarget';
import type { TFunction } from 'i18next';
import { SlipSplitModal, splitPartLabel, splitPartsShort } from './SlipSplitModal';
import { PanelHeaderCode } from './PanelHeaderCode';
import { SlipMoneyBadge, SlipMoneySection, type SlipMoneyAction } from './SlipMoneySection';
import { SlipMoneyModal } from './SlipMoneyModal';
import { useSlipMoneyCheck, type SlipMoneyRow } from '../lib/slipMoney';

export type SubmissionStatus = 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED' | 'CANCELLED';

export type SubmitterRole = 'PRIMARY' | 'CO_LESSEE';

export interface SubmissionRow {
  id: number;
  contract_id: number;
  contract_code: string;
  contract_code_display: string;
  branch_id: number;
  branch_name: string | null;
  customer_id: number;
  customer_name: string | null;
  customer_tel: string | null;
  amount: number;
  note: string | null;
  status: SubmissionStatus;
  reviewed_by: number | null;
  reviewer_name: string | null;
  reviewed_at: string | null;
  reject_reason: string | null;
  payment_id: number | null;
  submitted_at: string;
  submit_channel: string | null;
  /** WO 2053: which phone an APP slip came from (null = draw nothing). */
  app_device_result?: string | null;
  app_device_asset?: string | null;
  /** mig 2058: for the link to the asset; null = the code is plain text. */
  app_device_asset_id?: number | null;
  transfer_at: string | null;
  sender_account_name: string | null;
  sender_bank: string | null;
  sender_account_no: string | null;
  receiver_account_name: string | null;
  receiver_bank: string | null;
  receiver_account_no: string | null;
  transaction_ref: string | null;
  ocr_source: string | null;
  // mig 1779–1781 (work order 2026-11-27 slip_merchant_ref_account_match): which
  // account of the branch the slip paid into, decided by the database from the
  // merchant number / account number the reader saw. Advisory — never blocks
  // approve. All null unless the slip is PENDING_REVIEW. The screen never compares
  // numbers itself.
  ocr_receiver_match?: 'MATCHED' | 'AMBIGUOUS' | 'NO_MATCH' | 'NOT_READ' | null;
  ocr_receiver_account_id?: number | null;
  ocr_receiver_match_via?: 'MERCHANT_REF' | 'ACCOUNT_NUMBER' | null;
  allowed_actions: string[];
  submitted_by: number | null;
  submitter_username: string | null;
  is_staff_submitted: boolean;
  // mig 311 (2026-06-23): slip code + actual-submitter attribution.
  code: string | null;
  code_display: string | null;
  // 'CO_LESSEE' when a co-lessee submitted; null/'PRIMARY' for the primary lessee.
  submitter_role: SubmitterRole | null;
  // mig 535/620 (2026-07-14): the bill this slip's payment landed in, and whether
  // that money is still standing. bill_* are nullable (null = no bill yet — pending/
  // rejected slips, or the rare APPROVED-with-null-payment). The 3 void flags are
  // never null (false when there's no bill). Decide "is this money void?" off
  // `is_voided` alone; bill_is_voided / payment_is_voided only explain which kind.
  bill_id: number | null;
  bill_code_display: string | null;
  bill_status: string | null;
  bill_is_voided: boolean;
  payment_is_voided: boolean;
  is_voided: boolean;
  void_reason_code: string | null;
  // OCR advisory (mig 958) — the system reads the slip after submit and compares
  // it to what was entered. ALL advisory: never bind approve/reject to these.
  // match fields are 3-state — null = "not known yet", never render as mismatch.
  ocr_status: 'DONE' | 'PENDING' | 'ERROR' | 'NON_SLIP' | null;
  ocr_amount: number | null;
  ocr_amount_match: boolean | null;
  ocr_transfer_at: string | null;
  ocr_date_match: boolean | null;
  ocr_review_needed: boolean | null;
  // Duplicate-slip advisory (doc 64 §5.1) — same slip file/txref seen on another
  // submission in this holding. Advisory only; the common case is a re-send after
  // REJECT (dup_first_status='REJECTED' — nothing alarming).
  is_duplicate_slip: boolean;
  dup_count: number | null;
  dup_match_via: 'HASH' | 'TXREF' | 'HASH+TXREF' | null;
  dup_first_submission_id: number | null;
  dup_first_code_display: string | null;
  dup_first_status: SubmissionStatus | null;
  dup_first_submitted_at: string | null;
  dup_cross_customer: boolean | null;
  // Contract facts carried on the same row (mig 1186) — no per-row v_contract_detail
  // fetch needed. All are the contract's state AT READ TIME, not at submit time, so
  // an APPROVED slip's installment number moves on as the contract progresses.
  // device_external_ref = the funder's own customer code for the bound device.
  device_external_ref: string | null;
  contract_activated_at: string | null;
  paid_installment_count: number | null;
  total_installments: number | null;
  // First not-yet-settled installment = the one this slip pays down. Always within
  // [1, total_installments]; null until the contract has a schedule. Never derive it
  // from paid_installment_count + 1 — the DB owns the formula.
  current_installment_no: number | null;
  // mig 1452 — early payoff from this slip (ปิดจบ). All null when the slip is not
  // being used for a payoff. payoff_phase drives the label; allowed_actions then
  // carries PAYOFF / PAYOFF_WITHDRAW instead of APPROVE / REJECT.
  payoff_bill_id?: number | null;
  payoff_bill_code_display?: string | null;
  payoff_bill_status?: string | null;
  payoff_bill_total?: number | null;
  payoff_discount_amount?: number | null;
  payoff_discount_status?: string | null;
  payoff_phase?: PayoffPhase | null;
  /** mig 1929: the insurance way of this slip's payoff — true หัก · false ไม่หัก ·
   *  null = no payoff pressed, no insurance, or a payoff from before 1929. */
  payoff_use_insurance?: boolean | null;
  // mig 1867: the sender's name as read off the slip picture — a search aid,
  // shown apart from the name the customer typed and never compared with it.
  ocr_sender_name?: string | null;
  // Search results only (mig 1867): why this row matched the keyword —
  // SENDER_TYPED · SENDER_SLIP · STAFF_NOTE; null = no keyword or an older way.
  matched_via?: string | null;
  // mig 1868–1869: one staff note per slip, overwritten (fn_payment_submission_set_note).
  staff_last_note?: string | null;
  staff_last_note_at?: string | null;
  staff_last_note_by?: number | null;
  staff_last_note_by_name?: string | null;
  // mig 1868: ticked against the bank statement on ตรวจสลิปชนบัญชี (null = not ticked).
  recon_checked_at?: string | null;
  recon_checked_by?: number | null;
  recon_checked_by_name?: string | null;
  // mig 1914 (UI 178): the amount the sender typed, frozen; `amount` is the one
  // approved and may have been changed by a reviewer. can_adjust_amount is the
  // database's verdict for the แก้ยอด button — the screen never works it out.
  customer_amount?: number | null;
  amount_adjusted?: boolean | null;
  can_adjust_amount?: boolean | null;
  /** mig 1957–1959: which installment(s) this slip pays (PREVIEW while pending,
   *  ACTUAL once approved), PAYOFF for a payoff slip, null otherwise. Read every
   *  number off it — src/lib/installmentTarget.ts. */
  installment_target?: InstallmentTarget | null;
  /** mig 2002 (slip split): what this pending slip may be taken as. NONE = as today ·
   *  OPTIONAL = SPLIT offered beside อนุมัติ · REQUIRED = a damage bill is open, only
   *  SPLIT / REJECT · null = the slip is done or being paid off. */
  allocation_mode?: 'NONE' | 'OPTIONAL' | 'REQUIRED' | null;
  /** mig 2002: the parts of a slip taken by รับแบบแบ่งยอด; null on an ordinary slip.
   *  `payment_id` is then only one part's — never stands for the whole slip. */
  split_parts?: {
    kind: 'INSTALLMENT' | 'LATE_FEE' | 'BILL';
    amount: number;
    bill_id: number;
    bill_code: string;
    bill_status: string;
    bill_payment_id: number | null;
    /** mig 2024a: the part's bill was cancelled by a credit note. Its status stays
     *  PAID (a credit note is another document pointing at it), so the screen keeps
     *  "ชำระแล้ว" and adds "ยกเลิกโดย <cancelled_by_code>". */
    is_cancelled?: boolean;
    cancelled_by_code?: string | null;
  }[] | null;
}

/**
 * The short "what this slip pays" label of a list row / chat card (mig 1957–1959),
 * with the split order's two cases on top (2026-12-14 §A2): a slip already split
 * names its parts instead of an installment; a REQUIRED slip cannot go in as an
 * installment, so its installment preview is not shown — it says it must be split.
 */
export function slipShortLabel(
  t: TFunction,
  row: Pick<SubmissionRow, 'installment_target' | 'total_installments' | 'is_voided' | 'allocation_mode' | 'split_parts'>,
): { text: string; tone: 'good' | 'bad' | 'muted' } | null {
  if (row.split_parts && row.split_parts.length > 0) {
    return { text: t('slipSplit.shortLabel', { parts: splitPartsShort(row.split_parts, t) }), tone: 'good' };
  }
  if (row.allocation_mode === 'REQUIRED') return { text: t('slipSplit.requiredShort'), tone: 'bad' };
  return shortLabel(t, row.installment_target, row.total_installments, row.is_voided);
}

/**
 * Funder ref · activation date · installment — the contract facts a reviewer
 * needs while looking at a slip. Each piece is dropped when its value is null
 * (a pre-activation down-payment slip has no date and no installment), and the
 * whole line disappears when nothing is left.
 *
 * The third piece differs by place (work order 2026-12-12 §8.1):
 *   - `queue` (a list row): the slip's own installment, "No. 1–2/12 · 119 days
 *     late" (red when late); "Contract at x/y" only when the slip has none.
 *   - `card` (the detail card, chat drawer included): always "Contract at x/y" —
 *     the installment box under the amount says what the slip pays.
 * `current_installment_no` is where the contract stands now, never the slip's.
 */
export function SubmissionContractInfoLine({ row, variant, className }: {
  row: SubmissionRow;
  variant: 'queue' | 'card';
  className?: string;
}) {
  const { t, i18n } = useTranslation();
  const parts: React.ReactNode[] = [];
  if (row.device_external_ref) {
    parts.push(t('paymentSubmissions.externalRefShort', { ref: row.device_external_ref }));
  }
  if (row.contract_activated_at) {
    parts.push(t('paymentSubmissions.activatedAtShort', {
      date: formatDateTime(row.contract_activated_at, i18n.language, false),
    }));
  }
  const label = variant === 'queue' ? slipShortLabel(t, row) : null;
  if (!label && row.current_installment_no != null && row.total_installments != null) {
    parts.push(t('paymentSubmissions.installmentNoShort', {
      current: row.current_installment_no,
      total: row.total_installments,
    }));
  }
  if (parts.length === 0 && !label) return null;
  if (!label) return <div className={className}>{parts.join(' · ')}</div>;
  // The slip's installment is the piece the reviewer scans for, so on a narrow
  // list the funder ref / opened date give way (…) and the label keeps its width.
  return (
    <div className={`${className ?? ''} flex min-w-0`}>
      {parts.length > 0 && <span className="truncate min-w-0">{parts.join(' · ')}</span>}
      <span className="shrink-0 whitespace-nowrap">
        {/* nbsp: a flex item drops a leading plain space. */}
        {parts.length > 0 && ' · '}
        <span className={label.tone === 'bad' ? 'text-danger-fg' : undefined} data-testid="slip-target-short">
          {label.text}
        </span>
      </span>
    </div>
  );
}

interface EntityMedia {
  entity_media_id: number;
  entity_type: string;
  entity_id: number;
  usage_type: string;
  storage_path: string;
  variants_json: Record<string, string> | null;
  created_at: string;
}

interface BankAccount {
  id: number;
  branch_id: number;
  bank_code: string | null;
  bank_name: string;
  bank_name_en?: string | null;
  account_number: string;
  account_name: string;
  is_active: boolean;
  is_default: boolean;
  is_promptpay: boolean;
  /** v_slip_review_accounts: the branch's installment account today (the one the
   *  customer app shows). */
  is_installment_account: boolean;
  /** 1 installment account · 2 is_default · 3 any other active account. */
  slip_review_rank: number;
}

export const submissionStatusColor = (s: SubmissionStatus): 'warning' | 'success' | 'danger' | 'default' => {
  switch (s) {
    case 'PENDING_REVIEW': return 'warning';
    case 'APPROVED': return 'success';
    case 'REJECTED': return 'danger';
    case 'CANCELLED': return 'default';
  }
};

// Pill color for the submitter-role badge (mig 311). Only rendered for co-lessees.
export const submitterRoleColor = (r: SubmitterRole): 'info' | 'default' =>
  r === 'CO_LESSEE' ? 'info' : 'default';

type ReviewAction = 'approve' | 'reject' | 'reopen';

export interface SubmissionReviewProps {
  row: SubmissionRow | null;
  /** False while the host hides the panel (a closed drawer). Stops the live
   *  listeners and the per-slip lookups, and resets the form on the next show. */
  active?: boolean;
  /** `billDayNote` — set when approving put the bill on a later day (fund day close §D2). */
  onSuccess: (action: ReviewAction, extra?: { billDayNote: string | null }) => void;
  /** A payoff press or withdrawal finished and its own done view was dismissed —
   *  refresh and clear the selection; no snackbar needed, the done view already
   *  said what happened. */
  onChanged: () => void;
  /** Someone else already reviewed this slip. It is leaving the host's list, which
   *  closes this panel, so the host has to say why (and refresh). */
  onStale: (message: string) => void;
  /** A link inside the panel leads to another page — a drawer host closes here. */
  onNavigate?: () => void;
  /** Right end of the panel header (a drawer's close button). */
  headerEnd?: React.ReactNode;
  /** The slip code in the header links to the slip on the slip page — for hosts
   *  other than that page (the chat drawer). */
  linkCode?: boolean;
  /** Go to the staff note of this slip and flash it (the มีโน้ต badge). */
  jumpToNote?: JumpRequest | null;
  /** Filled by the panel: run an action that leaves this slip through it, and it
   *  asks first when a staff note has been typed and not saved. */
  noteGuardRef?: React.MutableRefObject<((go: () => void) => void) | null>;
  /** Filled by the panel: a typed staff note is not saved yet. */
  noteDirtyRef?: React.MutableRefObject<boolean>;
  /** The money-in notice the system found for this slip (2110). A host that asked for its
   *  whole list passes the slip's answer, null when there is none; left out, the panel asks
   *  for this one slip itself. */
  moneyCheck?: SlipMoneyRow | null;
}

/**
 * The slip review panel — advisories, slip image, details, and the review
 * actions (approve / reject / reopen, ปิดจบ and its withdrawal). One component
 * for every place a slip is reviewed: the slip page renders it in its detail
 * panel, the contract chat inside a drawer.
 *
 * Returns the panel and its overlays (confirm boxes, bill-day dialog, image
 * zoom) separately, so a host whose container unmounts on close (Drawer) can
 * keep the overlays outside it — a Modal unmounted mid-exit strands its backdrop.
 * `panel` is null when no slip is given; `overlays` are always rendered.
 */
export function useSubmissionReview({
  row: rowProp, active = true, onSuccess, onChanged, onStale, onNavigate, headerEnd, linkCode = false, jumpToNote,
  noteGuardRef, noteDirtyRef, moneyCheck,
}: SubmissionReviewProps): { panel: React.ReactNode; overlays: React.ReactNode; guardNote: (go: () => void) => void } {
  const { t, i18n } = useTranslation();
  const { user, isReadOnlyViewer, isDealPartner } = useAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { hasPermission } = useMyPermissions();
  const [bankAccountId, setBankAccountId] = useState<string>('');
  // The "ปิดจบยังไม่ได้" line in the details opens to every reason; folds again on another slip.
  const [payoffWhyOpen, setPayoffWhyOpen] = useState(false);
  const [busy, setBusy] = useState<ReviewAction | null>(null);
  // The header's copy icon turns to a tick for a moment after copying.
  const [errorMessage, setErrorMessage] = useState('');
  // The caught approve error — its way out (the open payoff bill) is a link.
  const [errorCause, setErrorCause] = useState<unknown>(null);
  const [zoomedKey, setZoomedKey] = useState<string | null>(null);
  const [compareOpen, setCompareOpen] = useState(false);
  // Set when the customer cancels this slip while it is open — the `row` prop
  // is a snapshot, so we track the live cancel locally to disable any review
  // actions and show a banner (slip:contract WS, mig 313).
  const [liveCancelled, setLiveCancelled] = useState(false);
  // A slip that drops out of the host's list (search, filter, page) stays open
  // while a staff note on it is typed and not saved.
  const [noteTyped, setNoteTyped] = useState(false);
  const lastRow = useRef(rowProp);
  if (rowProp) lastRow.current = rowProp;
  const row = rowProp ?? (active && noteTyped ? lastRow.current : null);
  const noteJump = useJumpFlash(jumpToNote, active ? row?.id ?? null : null);
  const staffNote = useSlipStaffNote({
    submissionId: active ? row?.id ?? null : null,
    note: row?.staff_last_note ?? null,
    noteAt: row?.staff_last_note_at ?? null,
    noteBy: row?.staff_last_note_by_name ?? null,
    readOnly: isReadOnlyViewer,
    onSaved: () => { void queryClient.invalidateQueries({ queryKey: ['payment-submissions'] }); },
  });
  const guardNote = staffNote.guard;
  useEffect(() => { setNoteTyped(staffNote.dirty); }, [staffNote.dirty]);
  if (noteGuardRef) noteGuardRef.current = guardNote;
  if (noteDirtyRef) noteDirtyRef.current = staffNote.dirty;

  useEffect(() => {
    if (active) {
      setBankAccountId('');
      setErrorMessage('');
      setErrorCause(null);
      setLiveCancelled(false);
    }
  }, [active, row?.id]);

  // Listen for a customer cancel on this open slip. The slip:contract channel
  // emits { type: 'slip_status_changed', submission_id, status: 'CANCELLED' }.
  const contractId = row?.contract_id ?? null;
  const submissionId = row?.id ?? null;
  useEffect(() => {
    if (!active || contractId === null || submissionId === null) return;
    const unsub = wsClient.subscribe(`slip:contract:${contractId}`, (raw) => {
      const p = raw as { type?: string; submission_id?: number; status?: string };
      if (p?.type === 'slip_status_changed' && p.submission_id === submissionId && p.status === 'CANCELLED') {
        setLiveCancelled(true);
      }
    });
    return unsub;
  }, [active, contractId, submissionId]);

  const { data: slipMedia = [], isFetching: slipsFetching } = useQuery({
    queryKey: ['payment-submission-slips', row?.id],
    queryFn: () => apiClient.get<EntityMedia[]>(
      `/v_entity_media?entity_type=eq.PAYMENT_SUBMISSION&entity_id=eq.${row!.id}&order=sort_order`,
    ),
    enabled: active && !!row,
  });

  // The accounts to approve into, in the owner's order (work order 2026-11-27
  // slip_merchant_ref_account_match): ① the account the slip points to ② the
  // installment account ③ is_default ④ the other active ones. ②–④ come ranked from
  // v_slip_review_accounts; ① is moved to the top here. The first row is preselected.
  // The key starts with 'bank-accounts' so the bank page's invalidation reaches it.
  const { data: rankedAccounts = [] } = useQuery({
    queryKey: ['bank-accounts', 'slip-review', row?.branch_id],
    queryFn: () => apiClient.get<BankAccount[]>(
      `/v_slip_review_accounts?branch_id=eq.${row!.branch_id}&order=slip_review_rank,bank_name,id`,
    ),
    enabled: active && !!row && row.status === 'PENDING_REVIEW',
  });
  const slipAccountId = row?.ocr_receiver_match === 'MATCHED' ? row.ocr_receiver_account_id ?? null : null;
  // Not in the list (closed while the screen was open) = no account to point at.
  const slipAccount = slipAccountId != null ? rankedAccounts.find(b => b.id === slipAccountId) ?? null : null;
  const bankAccounts = useMemo(
    () => (slipAccount ? [slipAccount, ...rankedAccounts.filter(b => b.id !== slipAccount.id)] : rankedAccounts),
    [rankedAccounts, slipAccount],
  );

  useEffect(() => {
    if (!row || row.status !== 'PENDING_REVIEW' || bankAccounts.length === 0) return;
    if (bankAccountId) return;
    setBankAccountId(String(bankAccounts[0].id));
  }, [row, bankAccounts, bankAccountId]);

  // Fund day close §D1: approving issues the installment bill. Ask which day it
  // lands on while the slip is open for review.
  // mig 2002: a REQUIRED slip has SPLIT and no APPROVE — the same checks apply to it.
  const reviewable = active && !!row && row.status === 'PENDING_REVIEW' && !liveCancelled
    && (row.allowed_actions ?? []).some(a => a === 'APPROVE' || a === 'SPLIT');
  const billDayPreview = useBillDatePreview(row?.branch_id ?? null, 'CONTRACT_PAYMENT', reviewable);
  const billDayConfirm = useBillDayConfirm(billDayPreview);
  const billDayBlocked = reviewable && billDayPreview.data?.state === 'BLOCKED';

  // Early payoff (mig 1452): asked once when the slip opens — never per list row.
  // It decides whether ปิดจบ is pressable and carries every figure of the confirm box.
  const payoffCapable = active && !!row && row.status === 'PENDING_REVIEW' && !liveCancelled
    && (row.allowed_actions ?? []).some(a => a === 'PAYOFF' || a === 'PAYOFF_WITHDRAW');
  const { data: payoffPreview, isFetching: payoffPreviewLoading } = useQuery({
    queryKey: ['slip-payoff-preview', row?.id],
    queryFn: () => apiClient.rpc<PayoffPreview>('fn_payment_submission_payoff_preview', { p_submission_id: row!.id }),
    enabled: payoffCapable,
    staleTime: 0,
  });
  // A slip that can pay its contract off and nothing started yet: the details
  // show the payoff against the installment, with ปิดจบ…. Rare (mig 1930: 0 of
  // 103 pending slips on 12-09) — a routine installment gets one quiet line.
  const payoffOffered = row?.status === 'PENDING_REVIEW' && !row.payoff_phase && !!payoffPreview
    && (payoffPreview.verdict !== 'BLOCKED' || payoffPreview.insurance_choice_required === true
      || payoffPreview.approve_gate?.required === true);
  useEffect(() => { setPayoffWhyOpen(false); }, [submissionId]);
  const [payoffOpen, setPayoffOpen] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [reopenOpen, setReopenOpen] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  // mig 2002: รับแบบแบ่งยอด.
  const [splitOpen, setSplitOpen] = useState(false);
  // 2110: the notice from the shop phone. Evidence only: nothing below reads it to allow
  // or stop a review.
  const ownMoney = useSlipMoneyCheck(row ? [row.id] : [], active && moneyCheck === undefined);
  const money = moneyCheck !== undefined ? moneyCheck : (row ? ownMoney.get(row.id) ?? null : null);
  const [moneyAction, setMoneyAction] = useState<SlipMoneyAction | null>(null);
  // mig 1930: อนุมัติ on a slip that could pay the contract off opens this box first.
  const [gateOpen, setGateOpen] = useState(false);
  useEffect(() => {
    if (!active) { setPayoffOpen(false); setWithdrawOpen(false); setReopenOpen(false); setRejectOpen(false); setAdjustOpen(false); setHistoryOpen(false); setGateOpen(false); setSplitOpen(false); setMoneyAction(null); }
  }, [active]);
  // Typed amount confirm before every approve whose amount the picture does not
  // back (UI 64 §5.1b) — both the plain อนุมัติ and the gate box's installment way.
  // Its "the figure you typed is the picture's" offers แก้ยอด when that button
  // would show in the panel (same rule as canAdjust below).
  const adjustableNow = !!row && row.status === 'PENDING_REVIEW' && !liveCancelled && !isDealPartner
    && (row.allowed_actions ?? []).some(a => a === 'APPROVE' || a === 'SPLIT') && row.can_adjust_amount === true;
  const amountConfirm = useSlipAmountConfirm({
    onAdjust: adjustableNow ? () => { setGateOpen(false); setAdjustOpen(true); } : null,
  });
  /** The checks every approve passes, in order: the typed amount, then the bill day. */
  const guardApprove = (run: () => void) => {
    if (!row) return;
    amountConfirm.guard(row, () => billDayConfirm.guard(run));
  };

  // The approve RPC itself. `notPayoffReason` only from the gate box's
  // รับเป็นค่างวดปกติ (mig 1930 §6.2) — never sent otherwise.
  const approveRpc = async (notPayoffReason?: string) => {
    if (!row || !bankAccountId) throw new Error('no slip or account');
    const res = await apiClient.rpc<{ bill_day?: BillDay | null; approve_gate_passed?: boolean } | null>('fn_payment_submission_review', {
      p_submission_id: row.id,
      p_action: 'APPROVE',
      p_channel: 'TRANSFER',
      p_branch_id: row.branch_id,
      p_bank_account_id: Number(bankAccountId),
      p_reject_reason: null,
      p_reviewed_by: user?.user_id ?? null,
      ...(notPayoffReason ? { p_not_payoff_reason: notPayoffReason } : {}),
    });
    return {
      billDayNote: billDayShiftedText(res?.bill_day, t, i18n.language),
      // true = approved past the gate with the reason; false = the slip was no
      // longer gated when pressed — an ordinary approve (mig 1930 §4.3).
      gatePassed: res?.approve_gate_passed === true,
    };
  };

  // SALE.STATE.SLIP_MUST_SPLIT (§A3): the screen held an old allowed_actions and
  // the slip now has a damage bill to pay first. Read the row again (list + chat
  // drawer — not onChanged, which would close the panel) and open the split box.
  const openSplitForMustSplit = () => {
    void queryClient.invalidateQueries({ queryKey: ['payment-submissions'] });
    if (row) void queryClient.invalidateQueries({ queryKey: ['chat-thread-submissions', row.contract_id] });
    setGateOpen(false);
    setPayoffOpen(false);
    setErrorMessage('');
    setErrorCause(null);
    setSplitOpen(true);
  };

  // The split box takes the account from the same list as อนุมัติ (§A5: every
  // account of v_slip_review_accounts serves every part, mig 2006a).
  const pickedBank = bankAccounts.find(b => String(b.id) === bankAccountId) ?? null;
  const splitPending = !!row && row.status === 'PENDING_REVIEW' && !liveCancelled;
  const splitAccountField = splitPending ? (
    <div>
      <div className="form-label text-xs mb-1">{t('paymentSubmissions.bankAccount')}</div>
      <BankAccountSelect
        accounts={bankAccounts}
        valueOf={b => String(b.id)}
        value={bankAccountId || null}
        onChange={v => setBankAccountId(v || '')}
        badges={b => (
          <>
            {slipAccount?.id === b.id && <Badge color="success" size="xs">{t('paymentSubmissions.slipMatchBadge')}</Badge>}
            {b.is_installment_account && <Badge color="default" size="xs">{t('paymentSubmissions.installmentAccountBadge')}</Badge>}
          </>
        )}
        labelSuffix={b => (b.is_installment_account ? ` · ${t('paymentSubmissions.installmentAccountBadge')}` : '')}
        showWhere={false}
        size="sm"
        placeholder={t('paymentSubmissions.selectBankAccount')}
        searchable={false}
      />
    </div>
  ) : null;
  const splitReceiverWarning = splitPending && row ? (
    <>
      {slipAccount && pickedBank && pickedBank.id !== slipAccount.id && (
        <div className="alert alert-warning">
          <AlertTriangle size={14} />
          <div className="alert-description text-xs">{t('paymentSubmissions.receiverMismatch')}</div>
        </div>
      )}
      {row.ocr_receiver_match === 'NO_MATCH' && (
        <div className="alert alert-warning">
          <AlertTriangle size={14} />
          <div className="alert-description text-xs">{t('paymentSubmissions.receiverNoMatch')}</div>
        </div>
      )}
    </>
  ) : null;
  const splitCanGoPayoff = !!row && (row.allowed_actions ?? []).includes('PAYOFF') && (payoffPreview?.approve_gate?.required === true
    ? payoffPreview?.payoff_allowed_for_me === true
    : hasPermission('PAYMENT.RECORD') && hasPermission('BILL.PAYMENT_CONFIRM'));

  const overlays = (
    <>
      <SlipSplitModal
        open={splitOpen}
        row={row}
        accountField={splitAccountField}
        accountLabel={pickedBank
          // A QR / channel account may have no number: name only what exists.
          ? [[pickedBank.bank_name, pickedBank.account_number].filter(Boolean).join(' '), pickedBank.account_name].filter(Boolean).join(' · ')
          : '—'}
        receiverWarning={splitReceiverWarning}
        bankAccountId={bankAccountId}
        onAccountsStale={() => { void queryClient.invalidateQueries({ queryKey: ['bank-accounts', 'slip-review', row?.branch_id] }); }}
        canGoPayoff={splitCanGoPayoff}
        onGoPayoff={() => { setSplitOpen(false); setPayoffOpen(true); }}
        onClose={() => setSplitOpen(false)}
        onStale={onStale}
        onFinished={onChanged}
      />
      <SlipPayoffConfirmModal
        open={payoffOpen}
        row={row}
        preview={payoffPreview}
        onClose={() => setPayoffOpen(false)}
        onFinished={onChanged}
        onMustSplit={openSplitForMustSplit}
      />
      <SlipPayoffWithdrawModal
        open={withdrawOpen}
        row={row}
        preview={payoffPreview}
        onClose={() => setWithdrawOpen(false)}
        onFinished={onChanged}
      />
      <SlipApproveGateModal
        open={gateOpen}
        row={row}
        preview={payoffPreview}
        onClose={() => setGateOpen(false)}
        onGoPayoff={() => { setGateOpen(false); setPayoffOpen(true); }}
        approve={(reason) => approveRpc(reason)}
        guardDay={guardApprove}
        onStale={onStale}
        onFinished={onChanged}
        onMustSplit={openSplitForMustSplit}
      />
      <SlipRejectModal
        open={rejectOpen}
        row={row}
        onClose={() => setRejectOpen(false)}
        onFinished={onChanged}
      />
      <SlipReopenModal
        open={reopenOpen}
        row={row}
        onClose={() => setReopenOpen(false)}
        onFinished={onChanged}
      />
      <SlipAmountAdjustModal open={adjustOpen} row={row} onClose={() => setAdjustOpen(false)} />
      <SlipHistoryModal open={historyOpen} row={row} onClose={() => setHistoryOpen(false)} />
      <SlipMoneyModal action={moneyAction} slip={row} money={money} onClose={() => setMoneyAction(null)} />
      {billDayConfirm.dialog}
      {amountConfirm.dialog}
      {staffNote.dialog}
      <MediaLightbox
        open={!!zoomedKey}
        onClose={() => setZoomedKey(null)}
        mediaKey={zoomedKey}
        alt="slip"
      />
      <SlipDupCompareModal open={compareOpen} submissionId={compareOpen && row ? row.id : null} onClose={() => setCompareOpen(false)} />
    </>
  );

  if (!row) return { panel: null, overlays, guardNote };

  // A live cancel (or a row that loaded already-cancelled) blocks all actions.
  const effectiveStatus: SubmissionStatus = liveCancelled ? 'CANCELLED' : row.status;
  const isPending = effectiveStatus === 'PENDING_REVIEW';
  const isRejected = effectiveStatus === 'REJECTED';
  const allowed = liveCancelled ? [] : (row.allowed_actions ?? []);
  const canApprove = allowed.includes('APPROVE');
  // mig 2002: รับแบบแบ่งยอด. REQUIRED = the only way to take the slip (no อนุมัติ).
  const canSplit = allowed.includes('SPLIT');
  const splitRequired = canSplit && row.allocation_mode === 'REQUIRED';
  const canTakeMoney = canApprove || canSplit;
  const canReject = allowed.includes('REJECT');
  const canReopen = allowed.includes('REOPEN');
  // แก้ยอด (UI 178 §2): the database's verdict, shown only to someone who sees อนุมัติ.
  const canAdjust = isPending && canTakeMoney && row.can_adjust_amount === true && !isDealPartner;
  // allowed_actions says what the slip allows; the person also needs the payment
  // permissions (DELIVERY §6) — a company admin reviews slips but cannot take money,
  // and withdraws without them (no PIN). UI visibility only; the backend decides.
  // mig 1930: while the approve gate is up the database says who may pay off
  // (payoff_allowed_for_me), so the panel and the gate box agree.
  const gateRequired = payoffPreview?.approve_gate?.required === true;
  const canPayoff = allowed.includes('PAYOFF') && (gateRequired
    ? payoffPreview?.payoff_allowed_for_me === true
    : hasPermission('PAYMENT.RECORD') && hasPermission('BILL.PAYMENT_CONFIRM'));
  const canWithdrawPayoff = allowed.includes('PAYOFF_WITHDRAW')
    && (hasPermission('BILL.CANCEL') || user?.role_code === 'COMPANY_ADMIN');
  // mig 1929: "BLOCKED" while the insurance way is not chosen only means "choose in
  // the window" — ปิดจบ stays pressable, and the hint replaces the raw reason.
  const choosingInsurance = payoffPreview?.insurance_choice_required === true;
  const payoffBlocked = payoffPreview?.verdict === 'BLOCKED' && !choosingInsurance;
  const payoffReason = payoffBlocked ? payoffBlockedText(payoffPreview, t) : '';
  const payoffExcludedByDup = (payoffPreview?.excluded ?? []).filter(e => e.reason === 'CURRENT_IS_DUPLICATE').length;

  const selectedBank = bankAccounts.find(b => String(b.id) === bankAccountId) ?? null;
  // The slip points to one account and the reviewer picked another: a warning, never a block.
  const receiverMismatch = !!(isPending && slipAccount && selectedBank && selectedBank.id !== slipAccount.id);
  const slipPicked = !!(isPending && slipAccount && selectedBank && selectedBank.id === slipAccount.id);
  const receiverNoMatch = isPending && row.ocr_receiver_match === 'NO_MATCH';
  const receiverAmbiguous = isPending && row.ocr_receiver_match === 'AMBIGUOUS';

  // Approve stays in the panel (bank account above, bill-day guard). Reject and
  // reopen each carry their own text, so they open their own windows.
  const handleApprove = async () => {
    if (!bankAccountId) return;
    setBusy('approve');
    setErrorMessage('');
    setErrorCause(null);
    const start = Date.now();
    try {
      const { billDayNote } = await approveRpc();
      onSuccess('approve', { billDayNote });
    } catch (err) {
      if (err instanceof ApiError) {
        const translated = translateApiError(err, t);
        if (err.code === 'CORE.CONFLICT.ALREADY_REVIEWED') onStale(translated || err.message);
        else if (err.code === 'SALE.STATE.SLIP_MUST_SPLIT') openSplitForMustSplit();
        else if (err.code === 'SALE.STATE.SLIP_COVERS_PAYOFF') {
          // The preview had not loaded (or was out of date): read it fresh and open
          // the gate box. Its error params lack payoff_allowed_for_me, so without a
          // fresh preview only the translated message is shown (mig 1930 §4.1).
          try {
            const fresh = await queryClient.fetchQuery({
              queryKey: ['slip-payoff-preview', row.id],
              queryFn: () => apiClient.rpc<PayoffPreview>('fn_payment_submission_payoff_preview', { p_submission_id: row.id }),
              staleTime: 0,
            });
            if (fresh?.approve_gate?.required) setGateOpen(true);
            else { setErrorMessage(translated || err.message); setErrorCause(err); }
          } catch {
            setErrorMessage(translated || err.message); setErrorCause(err);
          }
        }
        else { setErrorMessage(translated || err.message); setErrorCause(err); }
      } else {
        setErrorMessage(t('common.error'));
      }
    } finally {
      const elapsed = Date.now() - start;
      if (elapsed < 300) await new Promise(r => setTimeout(r, 300 - elapsed));
      setBusy(null);
    }
  };

  const headerCode = row.code_display ?? row.contract_code_display;
  // Slips from the customer app rarely carry these: a card shows only the lines it has.
  const senderAccount = [row.sender_bank, row.sender_account_no].filter(Boolean).join(' · ');
  const receiverAccount = [row.receiver_bank, row.receiver_account_no].filter(Boolean).join(' · ');
  const hasSender = !!(row.sender_account_name || row.ocr_sender_name || senderAccount);
  const hasReceiver = !!(row.receiver_account_name || receiverAccount);

  const footerAlerts = (
    <>
      {errorMessage && (
        <div className="alert alert-danger animate-pop-in">
          <XCircle size={16} />
          <div className="flex flex-col gap-1 min-w-0">
            <div className="alert-description text-xs">{errorMessage}</div>
            {/* mig 1736: an open payoff bill blocks a normal approve. This
                slip can pay that bill itself — ปิดจบ is right here. */}
            {errorCause instanceof ApiError && errorCause.code === 'SALE.STATE.PAYOFF_BILL_OPEN' && canPayoff && (
              <div className="alert-description text-xs">{t('paymentSubmissions.payoffBillOpenSlipHint')}</div>
            )}
            <ErrorWayOutLink error={errorCause} onNavigate={() => onNavigate?.()} />
          </div>
        </div>
      )}
      {billDayBlocked && <BillDayBlockedNotice preview={billDayPreview.data} />}
      {isPending && canTakeMoney && receiverMismatch && (
        <div className="alert alert-warning" data-testid="slip-receiver-mismatch">
          <AlertTriangle size={14} />
          <div className="alert-description text-xs">{t('paymentSubmissions.receiverMismatch')}</div>
        </div>
      )}
      {/* The slip's merchant number is none of this branch's: a warning only —
          approve stays pressable (owner: assist, not control). */}
      {isPending && canTakeMoney && receiverNoMatch && (
        <div className="alert alert-warning" data-testid="slip-receiver-nomatch">
          <AlertTriangle size={14} />
          <div className="alert-description text-xs">{t('paymentSubmissions.receiverNoMatch')}</div>
        </div>
      )}
    </>
  );
  // The account's label and what the slip says about it, over the Select.
  const accountLabelRow = isPending && canTakeMoney ? (
    <div className="flex flex-wrap items-center gap-x-3 mb-1">
      <div className="form-label text-xs mb-0">{t('paymentSubmissions.bankAccount')}</div>
      {/* Why this account is picked: the slip itself points to it. */}
      {slipPicked && row.ocr_receiver_match_via && (
        <IconText className="text-xs text-success-fg" startIcon={<CheckCircle />} data-testid="slip-receiver-match">
          {t(`paymentSubmissions.receiverMatch_${row.ocr_receiver_match_via}`)}
        </IconText>
      )}
      {receiverAmbiguous && (
        <span className="text-xs text-subtle" data-testid="slip-receiver-ambiguous">{t('paymentSubmissions.receiverAmbiguous')}</span>
      )}
    </div>
  ) : null;
  // The slip's own branch only — no "where".
  const accountSelect = isPending && canTakeMoney ? (
    <BankAccountSelect
      accounts={bankAccounts}
      valueOf={b => String(b.id)}
      value={bankAccountId || null}
      onChange={v => setBankAccountId(v || '')}
      // No label for is_default — it only orders (owner 11-27).
      badges={b => (
        <>
          {slipAccount?.id === b.id && <Badge color="success" size="xs">{t('paymentSubmissions.slipMatchBadge')}</Badge>}
          {b.is_installment_account && <Badge color="default" size="xs">{t('paymentSubmissions.installmentAccountBadge')}</Badge>}
        </>
      )}
      labelSuffix={b => (b.is_installment_account ? ` · ${t('paymentSubmissions.installmentAccountBadge')}` : '')}
      showWhere={false}
      size="sm"
      placeholder={t('paymentSubmissions.selectBankAccount')}
      searchable={false}
    />
  ) : null;
  const actionButtons = (
    <div className="flex items-center gap-2 ml-auto shrink-0">
      {isPending && canReject && (
        <Button color="danger" size="sm" disabled={!!busy} onClick={() => guardNote(() => setRejectOpen(true))}>
          {t('paymentSubmissions.reject')}
        </Button>
      )}
      {/* OPTIONAL: อนุมัติ stays the main button, split beside it (never opened
          by itself — most slips with a late fee go in as an installment). */}
      {isPending && canSplit && (
        <Button
          color={splitRequired ? 'success' : 'primary'}
          variant={splitRequired ? undefined : 'outline'}
          size="sm"
          startIcon={<Split size={14} />}
          disabled={!!busy}
          data-action="SPLIT"
          onClick={() => guardNote(() => amountConfirm.guard(row, () => setSplitOpen(true), 'split'))}
        >
          {t('slipSplit.button')}
        </Button>
      )}
      {isPending && canApprove && (
        <Button
          color="success" size="sm"
          disabled={!!busy || !bankAccountId || billDayBlocked}
          // Gate up: the box asks first and carries the bill-day question
          // on its installment way. Otherwise approve as before.
          onClick={() => guardNote(() => (gateRequired
            ? setGateOpen(true)
            : guardApprove(() => { void handleApprove(); })))}
        >
          {busy === 'approve' ? t('common.loading') : t('paymentSubmissions.approve')}
        </Button>
      )}
      {isRejected && canReopen && (
        <Button color="primary" size="sm" onClick={() => guardNote(() => setReopenOpen(true))}>
          {t('paymentSubmissions.reopen')}
        </Button>
      )}
    </div>
  );
  // ── ปิดจบ sits with the slip, not in the footer ─────────────────────────
  // The footer keeps the review's own decision (account, ปฏิเสธ, อนุมัติ). Paying
  // the contract off settles the slip another way, so it lives in the details,
  // where the payoff status box already is: started → that box with its buttons;
  // possible → a band with the figures and ปิดจบ…; not possible → one quiet line
  // with the least the customer must transfer (design sheet 12-04: no button,
  // say the minimum), opening to every reason.
  const payoffButton = isPending && canPayoff && payoffPreview && !payoffBlocked ? (
    <Button
      color="primary" size="sm"
      disabled={!!busy || payoffPreviewLoading}
      onClick={() => guardNote(() => setPayoffOpen(true))}
      data-testid="slip-payoff-button"
    >
      {payoffPreview.phase === 'READY_TO_FINISH'
        ? t('paymentSubmissions.payoffFinishButton')
        : t('paymentSubmissions.payoffButton')}
    </Button>
  ) : null;
  const withdrawButton = isPending && canWithdrawPayoff ? (
    <Button variant="outline" color="danger" size="sm" disabled={!!busy} onClick={() => guardNote(() => setWithdrawOpen(true))}>
      {t('paymentSubmissions.payoffWithdraw')}
    </Button>
  ) : null;
  // The least the customer must transfer, when the reason carries it — the
  // figure staff tell the customer; else a short name for the reason.
  const payoffNeed = (() => {
    if (!payoffPreview?.reason_code) return '';
    const rp = payoffPreview.reason_params ?? {};
    const atLeast = [rp.min_slip, rp.min_slip_current].filter((v): v is number => typeof v === 'number');
    if (atLeast.length) return t('paymentSubmissions.payoffNeedAtLeast', { amount: fmtCurrency(Math.min(...atLeast)) });
    return t(`paymentSubmissions.payoffShort_${payoffPreview.reason_code.replace(/\./g, '_')}`, { defaultValue: '' });
  })();
  const payoffBlockedLine = [
    t('paymentSubmissions.payoffBlockedLead'),
    payoffNeed,
    payoffExcludedByDup > 0 ? t('paymentSubmissions.payoffShortDuplicate') : '',
  ].filter(Boolean).join(' · ');
  const payoffSection = row.payoff_phase ? (
    <SlipPayoffStatusBox
      row={row} preview={payoffPreview} onNavigate={() => onNavigate?.()}
      actions={payoffButton || withdrawButton ? <>{withdrawButton}{payoffButton}</> : undefined}
    />
  ) : payoffOffered && payoffPreview ? (
    // Same shape as the duplicate notice under it: title, two short lines, the
    // button on the right. The full rows are the approve box's.
    <div className="alert alert-success items-center py-2" data-testid="slip-payoff-offered">
      <CheckCircle size={16} />
      <div className="min-w-0">
        <div className="alert-title text-sm">{t('paymentSubmissions.gateHeading')}</div>
        <div className="alert-description text-xs"><PayoffOfferedLines preview={payoffPreview} /></div>
      </div>
      {payoffButton && <div className="ml-auto shrink-0">{payoffButton}</div>}
    </div>
  ) : isPending && canPayoff && payoffBlocked && payoffReason ? (
    <div className="min-w-0" data-testid="slip-payoff-blocked">
      <button
        type="button"
        className="max-w-full min-w-0 flex text-left text-xs text-subtle hover:text-fg bg-transparent border-none p-0 cursor-pointer"
        aria-expanded={payoffWhyOpen}
        onClick={() => setPayoffWhyOpen(o => !o)}
      >
        <IconText startIcon={<Info />} endIcon={payoffWhyOpen ? <ChevronUp /> : <ChevronDown />} truncate={!payoffWhyOpen}>
          <FiguresLit text={payoffBlockedLine} />
        </IconText>
      </button>
      {payoffWhyOpen && (
        <ul className="mt-1 pl-5 list-disc text-xs text-subtle flex flex-col gap-0.5">
          <li><FiguresLit text={payoffReason} /></li>
          {payoffExcludedByDup > 0 && (
            <li><FiguresLit text={t('paymentSubmissions.payoffCurrentIsDuplicateHint', { count: payoffExcludedByDup })} /></li>
          )}
        </ul>
      )}
    </div>
  ) : null;

  const panel = (
    <div className="relative flex flex-col h-full min-h-0 min-w-0 overflow-hidden">
      <div className="flex-none flex items-center min-h-panel-header-h px-4 border-b border-line gap-2 min-w-0">
        {/* The slip code: in the chat it opens the slip page and its icon copies
            (CodeLink); on the slip page itself there is nowhere to go, so only copy. */}
        {linkCode ? (
          <PanelHeaderCode
            code={headerCode}
            to={`/admin/payment-submissions/${row.id}${effectiveStatus === 'PENDING_REVIEW' ? '' : `?status=${effectiveStatus}`}`}
            onClick={() => onNavigate?.()}
            truncate
          />
        ) : (
          <PanelHeaderCode code={headerCode} truncate />
        )}
        <Badge size="xs" color={submissionStatusColor(effectiveStatus)} className="shrink-0">
          {t(`paymentSubmissions.status_${effectiveStatus}`)}
        </Badge>
        {/* Where the slip came in, beside its status like in the list. The payoff
            phase is not repeated here: its box below opens with it. */}
        {row.submit_channel && (
          <Badge size="sm" variant="outline" color="default" className="shrink-0">{row.submit_channel}</Badge>
        )}
        {row.ocr_source && (
          <Badge size="sm" color="info" className="shrink-0">{row.ocr_source}</Badge>
        )}
        {headerEnd && <div className="ml-auto shrink-0 flex items-center">{headerEnd}</div>}
      </div>

      <div className="flex-1 min-h-0 overflow-auto better-scroll px-4 py-3">
        <div className="space-y-4">
          <SlipSentDayBand
            submittedAt={row.submitted_at}
            waiting={row.status === 'PENDING_REVIEW'}
            byStaff={row.is_staff_submitted}
            end={isDealPartner ? null : staffNote.addButton}
          />

          {/* The staff's own note (mig 1868–1869: one field, written over), read
              before deciding — not the sender's note further down. A deal-partner
              shop has none. */}
          {!isDealPartner && staffNote.box && (
            <div {...noteJump} data-testid="slip-note-section">{staffNote.box}</div>
          )}

          {/* ปิดจบ, up front: tied to a payoff bill says where it stands (so nobody
              reads the slip as an ordinary one whose อนุมัติ has gone missing);
              otherwise whether this slip can pay the contract off. */}
          {payoffSection}

          {isPending && splitRequired && (
            <div className="alert alert-warning" data-testid="slip-split-required">
              <AlertTriangle size={16} />
              <div className="alert-description text-sm">{t('slipSplit.requiredBanner')}</div>
            </div>
          )}

          {liveCancelled && (
            <div className="alert alert-warning">
              <AlertTriangle size={16} />
              <div><div className="alert-description text-xs">{t('paymentSubmissions.cancelledByCustomer')}</div></div>
            </div>
          )}

          {/* Advisory signals — duplicate slip + OCR read-back. Both are hints for
              the reviewer, never blockers (approve/reject stay driven by allowed_actions). */}
          <div className="space-y-1.5 empty:hidden">
            <DuplicateAdvisory row={row} onCompare={isDealPartner ? undefined : () => setCompareOpen(true)} />
            <OcrAdvisory row={row} />
          </div>

          {/* Money reversed — an APPROVED slip can still have its payment voided
              (whole bill cancelled, or just this payment reversed to a CN). The
              slip status alone reads "approved", so this must be loud. */}
          {row.is_voided && (
            <div className="alert alert-danger">
              <AlertTriangle size={16} />
              <div>
                <div className="alert-description text-xs">
                  {row.bill_is_voided
                    ? t('paymentSubmissions.voidedBill')
                    : t('paymentSubmissions.voidedPayment')}
                  {row.void_reason_code && (
                    <> · {t(`paymentSubmissions.voidReason_${row.void_reason_code}`, { defaultValue: t('paymentSubmissions.voidReasonUnspecified') })}</>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* The slip in cards (Ton 2026-12-14). Each card sizes itself by the
              panel's width, not the screen's: this panel also sits in the chat
              drawer. Wide: what the slip says | whose slip it is, then where the
              money goes across the full width, then sender | receiver. */}
          <div className="@container space-y-3">
            <div className="grid gap-3 @min-[64rem]:grid-cols-2">
              {/* What the slip says, read against its picture. */}
              <div className={`${CARD} flex gap-3`} data-testid="slip-card-main">
                <div className="flex-none flex flex-col gap-2">
                  {slipsFetching && slipMedia.length === 0 ? (
                    <div className="w-36 h-36 border border-line rounded-md flex items-center justify-center text-subtle text-xs">
                      {t('common.loading')}
                    </div>
                  ) : slipMedia.length === 0 ? (
                    <div className="w-36 h-36 border border-line rounded-md flex flex-col items-center justify-center gap-1 text-subtle text-xs text-center px-1">
                      <ImageOff size={20} />
                      <span>{t('paymentSubmissions.noSlip')}</span>
                    </div>
                  ) : (
                    slipMedia.map((m) => {
                      const v = m.variants_json ?? {};
                      const thumbKey = v.sm || v.thumb || v.md || v.medium || v.original || m.storage_path;
                      const fullKey = v.original || v.lg || v.md || v.medium || m.storage_path;
                      return (
                        <div key={m.entity_media_id} className="relative flex">
                          <MediaThumbButton
                            mediaKey={normalizeKey(thumbKey)}
                            alt="slip"
                            className="w-36 h-36 border border-line rounded-md overflow-hidden bg-surface cursor-zoom-in p-0"
                            onClick={() => setZoomedKey(normalizeKey(fullKey))}
                          />
                          {row.submit_channel === 'APP' && (
                            <AppDeviceMark
                              result={row.app_device_result}
                              asset={row.app_device_asset}
                              assetId={row.app_device_asset_id}
                              size={18}
                              onImage
                              className="absolute bottom-1 right-1"
                            />
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
                {/* Wide card: the amount on its own line, when and the reference side
                    by side under it, so the card does not leave its right half empty. */}
                <div className="@container min-w-0 flex-1 text-sm">
                  <div className="grid gap-x-4 gap-y-2.5 @min-[18rem]:grid-cols-2">
                    <div className="col-span-full">
                      <div className="flex items-center justify-between gap-2 flex-wrap text-xs text-subtle">
                        {t('paymentSubmissions.amount')}
                        {/* Who compared the slip, once per panel: a bank's confirmation will be another
                            source, and "matches" must not read as "the money arrived" (2095). */}
                        <span className="inline-flex flex-wrap items-center gap-1.5">
                          {row.ocr_status === 'DONE' && (row.ocr_amount_match != null || row.ocr_date_match != null) && (
                            <Badge size="xs" color="info" data-testid="slip-checked-by">{t('slipAssist.source.NNF')}</Badge>
                          )}
                          {money?.result === 'VERIFIED' && <SlipMoneyBadge money={money} />}
                        </span>
                      </div>
                      {/* Baseline: the mark's small text sits on the amount's line, not centred on it. */}
                      <div className="flex items-baseline gap-x-2 gap-y-1 flex-wrap">
                        <span className="text-2xl font-semibold tabular-nums leading-8" data-testid="slip-amount">{fmtCurrency(row.amount)}</span>
                        {row.ocr_amount_match === true && <OcrMatchMark row={row} />}
                        {row.ocr_amount_match === false && (
                          <OcrMismatchMark row={row} testId="slip-ocr-amount-mismatch">
                            {row.ocr_amount != null ? <span className="tabular-nums">{fmtCurrency(row.ocr_amount)}</span> : '—'}
                          </OcrMismatchMark>
                        )}
                      </div>
                      {/* A reviewer changed the amount: whoever presses อนุมัติ must see that
                          (178 §7), with what the customer typed beside it. */}
                      {row.amount_adjusted && row.customer_amount != null && (
                        <div className="text-xs text-warning-fg tabular-nums" data-testid="slip-amount-adjusted">
                          {t('slipAdjust.adjustedFrom', { amount: fmtCurrency(row.customer_amount) })}
                        </div>
                      )}
                      {canAdjust && (
                        <Button
                          className="mt-1.5"
                          variant="outline" size="sm" startIcon={<PencilLine size={14} />}
                          disabled={!!busy}
                          onClick={() => guardNote(() => setAdjustOpen(true))}
                          data-testid="slip-adjust-button"
                        >
                          {t('slipAdjust.button')}
                        </Button>
                      )}
                    </div>
                    <div>
                      <div className="text-xs text-subtle">{t('paymentSubmissions.transferAt')}</div>
                      <div className="flex items-center gap-2 flex-wrap font-medium">
                        {row.transfer_at ? <DateTime value={row.transfer_at} /> : <span>—</span>}
                        {row.ocr_date_match === true && <OcrMatchMark row={row} />}
                        {row.ocr_date_match === false && (
                          <OcrMismatchMark row={row} testId="slip-ocr-date-mismatch">
                            {row.ocr_transfer_at ? <DateTime value={row.ocr_transfer_at} /> : '—'}
                          </OcrMismatchMark>
                        )}
                      </div>
                    </div>
                    {/* A bank ref runs to 25+ characters: half the card wrapped it onto a
                        second line (Ton 2026-12-16), so it takes the whole row. */}
                    <div className="@min-[18rem]:col-span-2">
                      <div className="text-xs text-subtle">{t('paymentSubmissions.transactionRef')}</div>
                      <div className="entity-code text-sm break-all">{row.transaction_ref ?? '—'}</div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Whose slip it is. */}
              <div className={`${CARD} space-y-2 text-sm`} data-testid="slip-card-contract">
                <DetailRow label={t('paymentSubmissions.contract')}>
                  <Link
                    to={`/admin/contracts/search/${row.contract_id}`}
                    className="entity-code text-primary-fg no-underline hover:underline"
                    onClick={() => onNavigate?.()}
                  >
                    <IconText endIcon={<ExternalLink />}>{row.contract_code_display}</IconText>
                  </Link>
                </DetailRow>
                <DetailRow label={t('paymentSubmissions.customer')}>
                  <span className="text-right inline-flex items-center gap-1.5 flex-wrap justify-end">
                    <span>{row.customer_name ?? '—'}</span>
                    {row.submitter_role === 'CO_LESSEE' && (
                      <Badge size="xs" color={submitterRoleColor('CO_LESSEE')}>
                        {t('paymentSubmissions.submitterRole_CO_LESSEE')}
                      </Badge>
                    )}
                    {/* WO 2053: beside the sender, only for a slip sent from the app. */}
                    {row.submit_channel === 'APP' && (
                      <AppDeviceMark result={row.app_device_result} asset={row.app_device_asset} assetId={row.app_device_asset_id} showLabel />
                    )}
                  </span>
                </DetailRow>
                <SubmissionContractInfoLine row={row} variant="card" className="text-xs text-subtle text-right" />
                <DetailRow label={t('paymentSubmissions.customerTel')} value={row.customer_tel ?? '—'} />
                <DetailRow label={t('paymentSubmissions.branch')} value={row.branch_name ?? '—'} />
              </div>
            </div>

            {/* The other side's evidence: the money-in notice that reached the shop phone (2110). */}
            {money && (
              <SlipMoneySection
                key={`money-${money.submission_id}`}
                money={money}
                onAction={setMoneyAction}
                onOpenSlip={to => guardNote(() => { onNavigate?.(); navigate(to); })}
              />
            )}

            {/* Where the money goes, read before pressing อนุมัติ (work order
                2026-12-12 §5). A REQUIRED slip cannot go in as an installment, so its
                installment preview would mislead (§A2); a split slip lists its parts instead. */}
            {row.allocation_mode !== 'REQUIRED' && !(row.split_parts && row.split_parts.length > 0) && (
              <InstallmentTargetBox key={row.id} target={row.installment_target} isVoided={row.is_voided} />
            )}
            {/* Which bill this slip's payment landed in. bill_id is null for slips
                with no payment yet (pending/rejected/cancelled): no card then. */}
            {row.split_parts && row.split_parts.length > 0 ? (
              // A split slip has a bill per part; bill_id is only one of them (§A8).
              <div className={`${CARD} text-sm`} data-testid="slip-split-parts">
                <div className="text-xs text-subtle mb-1.5">{t('slipSplit.partsLead')}</div>
                <div className="space-y-1.5">
                  {row.split_parts.map(p => (
                    <div key={p.bill_id} className="flex items-center gap-x-2 gap-y-1 flex-wrap">
                      <span>{splitPartLabel(p.kind, t)}</span>
                      <span className="tabular-nums font-medium">{fmtCurrency(p.amount)}</span>
                      <Link
                        to={`/admin/accounting/bills/${p.bill_id}`}
                        className="entity-code text-primary-fg no-underline hover:underline"
                        onClick={() => onNavigate?.()}
                      >
                        <IconText endIcon={<ExternalLink />}>{p.bill_code}</IconText>
                      </Link>
                      <Badge size="xs" color={p.bill_status === 'CANCELLED' ? 'danger' : p.bill_status === 'PAID' ? 'success' : 'default'}>
                        {t(`paymentSubmissions.billStatus_${p.bill_status}`, { defaultValue: p.bill_status })}
                      </Badge>
                      {p.is_cancelled && (
                        <Badge size="xs" color="danger" variant="outline" data-testid="slip-split-part-cancelled">
                          {p.cancelled_by_code ? t('slipSplit.cancelledBy', { code: p.cancelled_by_code }) : t('slipSplit.cancelled')}
                        </Badge>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ) : row.bill_id != null && row.bill_code_display ? (
              <div className={`${CARD} text-sm`}>
                <DetailRow label={t('paymentSubmissions.bill')}>
                  <span className="text-right inline-flex items-center gap-1.5 flex-wrap justify-end">
                    <Link
                      to={`/admin/accounting/bills/${row.bill_id}`}
                      className="entity-code text-primary-fg no-underline hover:underline"
                      onClick={() => onNavigate?.()}
                    >
                      <IconText endIcon={<ExternalLink />}>{row.bill_code_display}</IconText>
                    </Link>
                    {row.bill_status && (
                      <Badge size="xs" color={row.is_voided ? 'danger' : 'default'}>
                        {t(`paymentSubmissions.billStatus_${row.bill_status}`, { defaultValue: row.bill_status })}
                      </Badge>
                    )}
                  </span>
                </DetailRow>
              </div>
            ) : null}

            {/* Sender | receiver, side by side even in the chat drawer: up to three
                short lines each, only the lines the slip has (no rows of dashes).
                Neither known (a staff MANUAL slip): one line says so. */}
            {hasSender || hasReceiver ? (
              <div className={`grid gap-3 ${hasSender && hasReceiver ? 'grid-cols-2' : ''}`}>
                {hasSender && (
                  <div className={`${CARD} min-w-0 text-sm space-y-0.5`} data-testid="slip-card-sender">
                    <div className="text-xs text-subtle">{t('paymentSubmissions.sender')}</div>
                    {row.sender_account_name && <div className="font-medium break-words">{row.sender_account_name}</div>}
                    {/* Read off the picture (mig 1867): its own line, never merged into
                        the typed name and never flagged when the two differ. */}
                    {row.ocr_sender_name && (
                      <div className="break-words" data-testid="slip-ocr-sender-name">
                        <span className="text-xs text-subtle">{t('paymentSubmissions.ocrSenderName')}</span>{' '}
                        <span className="font-medium">{row.ocr_sender_name}</span>
                      </div>
                    )}
                    {senderAccount && <div className="text-xs text-subtle tabular-nums break-words">{senderAccount}</div>}
                  </div>
                )}
                {hasReceiver && (
                  <div className={`${CARD} min-w-0 text-sm space-y-0.5`} data-testid="slip-card-receiver">
                    <div className="text-xs text-subtle">{t('paymentSubmissions.receiver')}</div>
                    {row.receiver_account_name && <div className="font-medium break-words">{row.receiver_account_name}</div>}
                    {receiverAccount && <div className="text-xs text-subtle tabular-nums break-words">{receiverAccount}</div>}
                  </div>
                )}
              </div>
            ) : (
              <div className="text-xs text-subtle" data-testid="slip-no-account-info">{t('paymentSubmissions.noAccountInfo')}</div>
            )}

            {row.note && (
              <div className={`${CARD} text-sm`}>
                <DetailRow label={t('paymentSubmissions.customerNote')} value={row.note} />
              </div>
            )}

            {(row.reviewer_name || row.reviewed_at || row.reviewed_by === 0) && (
              <div className={`${CARD} space-y-2 text-sm`} data-testid="slip-card-review">
                <DetailRow label={t('paymentSubmissions.reviewedBy')} value={slipReviewerName(row, t)} />
                <DetailRow label={t('paymentSubmissions.reviewedAt')}>
                  {row.reviewed_at ? <DateTime value={row.reviewed_at} /> : <span>—</span>}
                </DetailRow>
                {row.reject_reason && (
                  <DetailRow label={t('paymentSubmissions.rejectReason')} value={row.reject_reason} />
                )}
              </div>
            )}

            {!isDealPartner && row.recon_checked_at && (
              <IconText className="text-xs text-success-fg" startIcon={<CheckCircle />} data-testid="slip-recon-checked">
                {t('slipRecon.checkedBy', { name: row.recon_checked_by_name ?? '—' })} · <DateTime value={row.recon_checked_at} showTime />
              </IconText>
            )}

            {/* Every slip, whatever its status: asked only when opened (178 §7). */}
            <div>
              <Button variant="ghost" size="sm" startIcon={<History size={14} />} onClick={() => setHistoryOpen(true)} data-testid="slip-history-button">
                {t('slipHistory.open')}
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* Only with something to decide here: a slip tied to a payoff bill has no
          อนุมัติ/ปฏิเสธ — its buttons are in the payoff box above. */}
      {((isPending && (canTakeMoney || canReject)) || (isRejected && canReopen) || !!errorMessage) && (
        <div className="flex-none border-t border-line px-4 py-3 bg-bg">
          <div className="space-y-2 w-full">
            {footerAlerts}
            {/* The account's label and what the slip says about it share one line, so
                the Select and the buttons stand on one row under it, the buttons on
                the panel's edge. A narrow panel wraps the buttons under the Select.
                Warnings go above: one that comes or goes never moves the buttons. */}
            <div>
              {accountLabelRow}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                {accountSelect ? <div className="flex-1 min-w-[16rem]">{accountSelect}</div> : <span className="flex-1" />}
                {actionButtons}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  return { panel, overlays, guardNote };
}

/** The slip review panel with its overlays, for a host that stays mounted (a
 *  PageNav detail panel). `emptyState` shows while no slip is selected. */
export function SubmissionReviewPanel({ emptyState, ...props }: SubmissionReviewProps & { emptyState?: React.ReactNode }) {
  const { panel, overlays } = useSubmissionReview(props);
  return (
    <>
      {panel ?? emptyState ?? null}
      {overlays}
    </>
  );
}

// OCR advisory — reads slip vs. entered values. Advisory only; the reviewer still
// decides. 3-state matches: only render a mismatch on IS FALSE, never on null.
function OcrAdvisory({ row }: { row: SubmissionRow }) {
  const { t } = useTranslation();
  const s = row.ocr_status;
  // NULL (pre-OCR rows) / ERROR (unreadable — retrying) → show nothing. "Can't read"
  // is not "customer is wrong". PENDING shows a faint "reading…" note only.
  if (s == null || s === 'ERROR') return null;

  if (s === 'PENDING') {
    return (
      <div className="flex items-center gap-1.5 text-xs text-subtle">
        <Loader2 size={13} className="animate-spin" />
        <span>{t('paymentSubmissions.ocrReading')}</span>
      </div>
    );
  }

  if (s === 'NON_SLIP') {
    return (
      <div className="alert alert-danger">
        <AlertTriangle size={16} />
        <div><div className="alert-description text-xs">{t('paymentSubmissions.ocrNonSlip')}</div></div>
      </div>
    );
  }

  // s === 'DONE'. Whether the amount / date agree with the picture is marked
  // on the amount and transfer-date rows (OcrMatchMark / OcrMismatchMark), not
  // here: up here, beside the duplicate notice, a mismatch read as the result
  // of comparing with the other slip.
  if (row.ocr_review_needed !== true) return null;
  return (
    <div className="flex items-center gap-1.5 text-xs text-subtle">
      <AlertTriangle size={13} />
      <span>{t('paymentSubmissions.ocrReviewNeeded')}</span>
    </div>
  );
}

/** "⚠ ไม่ตรงกับที่ระบบอ่าน · บนสลิป 1,780" beside one value the picture disagrees
 *  with — this slip's own picture, never the duplicate's. */
function OcrMismatchMark({ row, testId, children }: { row: SubmissionRow; testId: string; children: React.ReactNode }) {
  const { t } = useTranslation();
  if (row.ocr_status !== 'DONE') return null;
  return (
    // Two pieces so a narrow card (the chat drawer) wraps "on the slip …" to its own
    // line instead of pushing out of the card: IconText itself never wraps.
    <span className="inline-flex flex-wrap items-baseline gap-x-1.5 min-w-0 text-xs text-warning-fg" data-testid={testId}>
      <IconText startIcon={<AlertTriangle />}>{t('paymentSubmissions.ocrMismatch')}</IconText>
      <span>{t('paymentSubmissions.ocrOnSlip')} {children}</span>
    </span>
  );
}

/** "ตรงกับที่ระบบอ่าน" beside one value the picture agrees with. Not said while the
 *  picture could not be read well. */
function OcrMatchMark({ row }: { row: SubmissionRow }) {
  const { t } = useTranslation();
  if (row.ocr_status !== 'DONE' || row.ocr_review_needed === true) return null;
  return (
    <IconText className="text-xs text-success-fg" startIcon={<CheckCircle />} data-testid="slip-ocr-match">
      {t('paymentSubmissions.ocrMatch')}
    </IconText>
  );
}

// Duplicate-slip advisory — same slip file/txref already on another submission.
// Advisory only. Staff see the first duplicate's code + a cross-customer flag.
function DuplicateAdvisory({ row, onCompare }: { row: SubmissionRow; onCompare?: () => void }) {
  const { t } = useTranslation();
  if (!row.is_duplicate_slip) return null;

  // Opens the side-by-side compare with every slip the system matched (mig 1890).
  // None for a deal-partner shop: it cannot call the compare (§4 of the order).
  const compareButton = onCompare && (
    <Button size="sm" variant="outline" startIcon={<Columns2 />} onClick={onCompare} data-testid="slip-dup-compare-open">
      {t('slipCompare.title')}
    </Button>
  );

  const cross = row.dup_cross_customer === true;
  const via = row.dup_match_via;
  // One shape for every case; only the colour says how serious: grey when the
  // earlier slip was rejected (the customer sent it again), orange when it is
  // pending or approved, red when it belongs to another customer.
  const tone = cross ? 'alert-danger' : isQuietDuplicate(row) ? '' : 'alert-warning';
  return (
    <div className={`alert items-center py-2 ${tone}`} data-testid="slip-dup-notice">
      <Copy size={16} />
      {/* What happened in the title (full text colour); the earlier slip on the
          line under it, its code in full colour beside a quiet label. */}
      <div className="min-w-0">
        <div className="alert-title text-sm">
          {cross
            ? t('paymentSubmissions.dupCrossCustomer')
            : t('paymentSubmissions.dupSeenBefore', { count: row.dup_count ?? 1 })}
          {via && <span className="font-normal"> · {t(`paymentSubmissions.dupVia_${via}`, { defaultValue: via })}</span>}
        </div>
        {row.dup_first_code_display && (
          <div className="alert-description text-xs">
            <div className="inline-flex items-center gap-1.5 flex-wrap">
              <span>{t('paymentSubmissions.dupFirstSeen')}</span>
              <span className="entity-code text-fg">{row.dup_first_code_display}</span>
              {row.dup_first_status && (
                <Badge size="xs" color={submissionStatusColor(row.dup_first_status)}>
                  {t(`paymentSubmissions.status_${row.dup_first_status}`)}
                </Badge>
              )}
            </div>
          </div>
        )}
      </div>
      {compareButton && <div className="ml-auto shrink-0">{compareButton}</div>}
    </div>
  );
}

/** One card of the slip panel: the same box as the slip-vs-bank page's cards. */
const CARD = 'rounded-lg border border-line bg-surface p-3';

function DetailRow({ label, value, mono, children }: {
  label: string;
  value?: string;
  mono?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4">
      <span className="text-subtle shrink-0">{label}</span>
      {children ?? <span className={`text-right ${mono ? 'tabular-nums' : ''}`}>{value}</span>}
    </div>
  );
}
