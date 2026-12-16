/* ───────────────────────────────────────────────────────────────────────────
 * One slip on the ตรวจสลิปชนบัญชี page (work order 1868): what a bank statement
 * line is compared against, with a small picture that opens full screen, then
 * the staff note, whose payment it is, and the tick.
 * ─────────────────────────────────────────────────────────────────────────── */
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Badge, Button, IconText } from 'tsp-form';
import { Check, CheckCircle, ExternalLink, ImageOff, Info, XCircle } from 'lucide-react';
import { apiClient } from '../lib/api';
import { translateApiError } from '../lib/apiErrors';
import { fmtCurrency } from '../lib/format';
import { normalizeKey } from '../lib/mediaPath';
import type { ReconRow } from '../pages/SlipReconcilePage';
import { DateTime } from './DateTime';
import { MediaLightboxKeyGallery, MediaThumbButton } from './MediaLightbox';
import { submissionStatusColor } from './SubmissionReviewPanel';
import { PanelHeaderCode } from './PanelHeaderCode';
import { BankAccountLine } from './BankAccountLine';

interface SlipMedia {
  storage_path: string;
  variants_json: Record<string, string> | null;
}

/** The name read off the slip, when it is not the typed one. */
export function slipOnlyName(row: ReconRow): string | null {
  return row.ocr_sender_name && row.ocr_sender_name !== row.sender_account_name ? row.ocr_sender_name : null;
}

export function SlipReconcileDetail({ row, readOnly, ticking, onTick, onPictureClosed, noteAddButton, noteBox }: {
  row: ReconRow;
  readOnly: boolean;
  ticking: boolean;
  onTick: () => void;
  /** The full-screen picture was closed: the arrows go back to the list. */
  onPictureClosed: () => void;
  noteAddButton: ReactNode;
  noteBox: ReactNode;
}) {
  const { t } = useTranslation();
  const slipName = slipOnlyName(row);
  const senderAccount = [row.sender_bank, row.sender_account_no].filter(Boolean).join(' ');

  return (
    <div className="flex-1 min-h-0 flex flex-col @container" data-testid="slip-recon-detail" data-id={row.id}>
      <div className="flex-none px-4 py-1.5 min-h-panel-header-h border-b border-line flex items-center flex-wrap gap-2">
        {row.code_display ? (
          <span data-testid="slip-recon-code" className="contents">
            <PanelHeaderCode
              code={row.code_display}
              to={`/admin/payment-submissions/${row.id}${row.status === 'PENDING_REVIEW' ? '' : `?status=${row.status}`}`}
              truncate
            />
          </span>
        ) : <span className="text-subtle">—</span>}
        <Badge size="xs" color={submissionStatusColor(row.status)}>{t(`paymentSubmissions.status_${row.status}`)}</Badge>
        {row.is_staff_submitted && <Badge size="xs" color="info">{t('slipRecon.staffSubmitted')}</Badge>}
      </div>

      <div className="flex-1 min-h-0 better-scroll p-3">
        <div className="max-w-3xl flex flex-col gap-3">
          {/* What one statement line shows: how much, when, from whom, into which account. */}
          <div className="rounded-lg border border-line bg-surface p-3 grid grid-cols-[auto_minmax(0,1fr)] @min-[28rem]:grid-rows-[auto_1fr] gap-x-4 gap-y-3" data-testid="slip-recon-main">
            <div className="w-20 @min-[28rem]:w-36 @min-[28rem]:row-span-2 flex flex-col">
              <SlipPictures key={row.id} submissionId={row.id} onClosed={onPictureClosed} />
            </div>
            <div className="min-w-0 flex flex-col gap-1">
              <div className="flex items-center flex-wrap gap-x-3">
                <span className="text-2xl font-semibold tabular-nums leading-8" data-testid="slip-recon-amount">{fmtCurrency(row.amount)}</span>
                {row.ocr_amount_match === true && (
                  <IconText className="text-xs text-success-fg" startIcon={<CheckCircle />}>{t('paymentSubmissions.ocrMatch')}</IconText>
                )}
                {row.ocr_amount_match === false && row.ocr_amount != null && (
                  <span className="text-sm text-warning-fg font-medium tabular-nums" data-testid="slip-recon-ocr-amount">
                    {t('slipRecon.onSlip', { amount: fmtCurrency(row.ocr_amount) })}
                  </span>
                )}
              </div>
              <div>
                <div className="text-xs text-subtle">{t('paymentSubmissions.transferAt')}</div>
                <div className="text-sm font-medium"><DateTime value={row.transfer_at} showTime /></div>
              </div>
            </div>
            <div className="col-span-2 @min-[28rem]:col-span-1 min-w-0 border-t border-line pt-3 @min-[28rem]:border-0 @min-[28rem]:pt-0 grid @min-[34rem]:grid-cols-2 content-start gap-x-4 gap-y-3">
              <Fact label={<IconText endIcon={<Info />} endIconLabel={t('slipRecon.accountHint')}>{t('slipRecon.colAccount')}</IconText>}>
                {row.receiving_bank_name || row.receiving_account_name ? (
                  <BankAccountLine
                    account={{ bank_name: row.receiving_bank_name, account_name: row.receiving_account_name, account_number: row.receiving_account_number_display }}
                    showWhere={false}
                    size={20}
                    wrap
                  />
                ) : '—'}
              </Fact>
              <Fact label={t('paymentSubmissions.sender')} sub={senderAccount}>{row.sender_account_name ?? '—'}</Fact>
              {slipName && <Fact label={t('paymentSubmissions.ocrSenderName')}>{slipName}</Fact>}
            </div>
          </div>

          {noteBox}

          <div className="rounded-lg border border-line bg-surface p-3 grid @min-[28rem]:grid-cols-2 @min-[48rem]:grid-cols-3 gap-x-4 gap-y-3" data-testid="slip-recon-rest">
            <Fact label={t('paymentSubmissions.contract')}>
              <Link to={`/admin/contracts/search/${row.contract_id}`} className="text-primary-fg no-underline hover:underline tabular-nums">
                <IconText endIcon={<ExternalLink />}>{row.contract_code_display ?? '—'}</IconText>
              </Link>
            </Fact>
            <Fact label={t('paymentSubmissions.customer')}>{row.customer_name ?? '—'}</Fact>
            <Fact label={t('paymentSubmissions.branch')}>{row.branch_name ?? '—'}</Fact>
            <Fact label={t('paymentSubmissions.submittedAt')}><DateTime value={row.submitted_at} showTime /></Fact>
            {row.transaction_ref && (
              <Fact label={t('paymentSubmissions.transactionRef')}><span className="entity-code break-all">{row.transaction_ref}</span></Fact>
            )}
          </div>
        </div>
      </div>

      <div className="flex-none px-4 py-2.5 border-t border-line flex items-center flex-wrap gap-x-3 gap-y-2">
        {row.recon_checked ? (
          <div className="min-w-0 flex flex-wrap items-center gap-x-2 text-xs" data-testid="slip-recon-checked">
            <IconText className="text-success-fg min-w-0" startIcon={<CheckCircle />} truncate>
              {t('slipRecon.checkedBy', { name: row.recon_checked_by_name ?? '—' })}
            </IconText>
            {row.recon_checked_at && <span className="text-subtle tabular-nums"><DateTime value={row.recon_checked_at} showTime /></span>}
          </div>
        ) : !readOnly && (
          <span className="text-xs text-subtle hidden @min-[34rem]:inline">{t('slipRecon.keysHint')}</span>
        )}
        <div className="ml-auto flex items-center gap-2">
          {noteAddButton}
          {!readOnly && (
            <Button
              size="sm"
              variant={row.recon_checked ? 'outline' : 'solid'}
              color={row.recon_checked ? 'default' : 'primary'}
              startIcon={row.recon_checked ? undefined : <Check />}
              disabled={ticking}
              onClick={onTick}
              data-testid="slip-recon-tick-button"
            >
              {row.recon_checked ? t('slipRecon.untick') : t('slipRecon.tick')}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Narrow: label left, value right, one a line. Roomier: the value sits under its
 *  label, so nothing is read across the panel. */
function Fact({ label, sub, children }: { label: ReactNode; sub?: string | null; children: ReactNode }) {
  return (
    <div className="min-w-0 flex items-baseline justify-between gap-4 @min-[28rem]:block">
      <div className="text-xs text-subtle shrink-0">{label}</div>
      <div className="min-w-0 text-right @min-[28rem]:text-left">
        <div className="text-sm font-medium break-words">{children}</div>
        {sub && <div className="text-xs text-subtle tabular-nums">{sub}</div>}
      </div>
    </div>
  );
}

/** One size for every slip, so nothing moves while the arrows walk the list. */
const PICTURE_BOX = 'w-full h-28 @min-[28rem]:h-48 flex-none rounded-md';

/** The slip's pictures: one in the box; with several, a row of small ones under
 *  it chooses which. */
function SlipPictures({ submissionId, onClosed }: { submissionId: number; onClosed: () => void }) {
  const { t } = useTranslation();
  const [index, setIndex] = useState(0);
  const [open, setOpen] = useState(false);
  const { data: keys, error } = useQuery({
    queryKey: ['payment-submission-slips', submissionId, 'keys'],
    queryFn: () => apiClient.get<SlipMedia[]>(
      `/v_entity_media?entity_type=eq.PAYMENT_SUBMISSION&entity_id=eq.${submissionId}&order=sort_order`,
    ).then(ms => ms.map(m => {
      const v = m.variants_json ?? {};
      return normalizeKey(v.original || v.lg || v.md || m.storage_path);
    })),
  });

  if (error) {
    return (
      <div className="alert alert-danger">
        <XCircle size={16} />
        <span>{translateApiError(error, t)}</span>
      </div>
    );
  }
  if (!keys) return <div className={`${PICTURE_BOX} animate-pulse bg-surface-shallow`} />;
  if (keys.length === 0) {
    return (
      <div className={`${PICTURE_BOX} border border-line flex flex-col items-center justify-center gap-2 px-2 text-center text-subtle text-xs`} data-testid="slip-recon-no-picture">
        <ImageOff size={24} />
        <span>{t('slipRecon.noPicture')}</span>
      </div>
    );
  }
  return (
    <>
      <MediaThumbButton
        key={keys[index]}
        mediaKey={keys[index]}
        alt={t('slipRecon.viewSlip')}
        fit="contain"
        className={`${PICTURE_BOX} border border-line bg-surface-shallow overflow-hidden cursor-zoom-in p-0`}
        onClick={() => setOpen(true)}
      />
      {keys.length > 1 && (
        <div className="flex-none flex flex-wrap gap-1.5 mt-2">
          {keys.map((k, i) => (
            <MediaThumbButton
              key={k}
              mediaKey={k}
              alt={`${t('slipRecon.viewSlip')} ${i + 1}/${keys.length}`}
              className={`w-10 h-10 rounded-md border overflow-hidden cursor-pointer p-0 bg-surface ${i === index ? 'border-primary' : 'border-line'}`}
              onClick={() => setIndex(i)}
            />
          ))}
        </div>
      )}
      <MediaLightboxKeyGallery
        open={open}
        onClose={() => { setOpen(false); setTimeout(onClosed, 0); }}
        mediaKeys={keys}
        index={index}
        onIndexChange={setIndex}
        alt={t('slipRecon.viewSlip')}
      />
    </>
  );
}
