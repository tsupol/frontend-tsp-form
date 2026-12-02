/* ───────────────────────────────────────────────────────────────────────────
 * One slip on the ตรวจสลิปชนบัญชี page (work order 1868): the picture large,
 * what a bank statement line is compared against beside it, the staff note and
 * the tick. The picture is the point of this panel, so it is shown at the size
 * the panel gives, not as a thumbnail. A press opens the full-screen viewer.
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
      <div className="flex-none px-4 py-2 min-h-12 border-b border-line flex items-center flex-wrap gap-2">
        <span className="font-medium tabular-nums">{row.code_display ?? '—'}</span>
        <Badge size="sm" color={submissionStatusColor(row.status)}>{t(`paymentSubmissions.status_${row.status}`)}</Badge>
        {row.is_staff_submitted && <Badge size="sm" color="info">{t('slipRecon.staffSubmitted')}</Badge>}
        <span className="ml-auto">{noteAddButton}</span>
      </div>

      {/* Roomy: the picture keeps the height, the facts scroll beside it. Narrow:
          one column, picture first, all of it scrolls. */}
      <div className="flex-1 min-h-0 better-scroll flex flex-col @min-[34rem]:flex-row @min-[34rem]:overflow-hidden">
        <div className="flex-none h-80 p-3 @min-[34rem]:h-auto @min-[34rem]:flex-1 @min-[34rem]:min-w-0 flex flex-col">
          <SlipPictures key={row.id} submissionId={row.id} onClosed={onPictureClosed} />
        </div>

        <div className="flex-none px-4 py-3 @min-[34rem]:w-72 @min-[34rem]:pl-1 better-scroll @max-[34rem]:overflow-visible flex flex-col gap-3">
          <div className="space-y-2 text-sm">
            <Fact label={t('paymentSubmissions.amount')}>
              <span className="text-lg font-semibold tabular-nums leading-6">{fmtCurrency(row.amount)}</span>
            </Fact>
            {row.ocr_amount_match === true && (
              <div className="flex justify-end">
                <IconText className="text-xs text-success-fg" startIcon={<CheckCircle />}>{t('paymentSubmissions.ocrMatch')}</IconText>
              </div>
            )}
            {row.ocr_amount_match === false && row.ocr_amount != null && (
              <div className="text-right text-warning-fg font-medium tabular-nums" data-testid="slip-recon-ocr-amount">
                {t('slipRecon.onSlip', { amount: fmtCurrency(row.ocr_amount) })}
              </div>
            )}
            <Fact label={t('paymentSubmissions.transferAt')}><DateTime value={row.transfer_at} showTime /></Fact>
            <Fact label={t('paymentSubmissions.submittedAt')}><DateTime value={row.submitted_at} showTime /></Fact>
            <Fact label={t('paymentSubmissions.sender')}>
              <span className="flex flex-col items-end">
                <span>{row.sender_account_name ?? '—'}</span>
                {senderAccount && <span className="text-xs text-subtle tabular-nums">{senderAccount}</span>}
              </span>
            </Fact>
            {slipName && <Fact label={t('paymentSubmissions.ocrSenderName')}>{slipName}</Fact>}
            {row.transaction_ref && (
              <Fact label={t('paymentSubmissions.transactionRef')}><span className="break-all">{row.transaction_ref}</span></Fact>
            )}
          </div>
          <hr className="border-line" />
          <div className="space-y-2 text-sm">
            <Fact label={<IconText endIcon={<Info />} endIconLabel={t('slipRecon.accountHint')}>{t('slipRecon.colAccount')}</IconText>}>
              <span className="flex flex-col items-end">
                <span>{row.receiving_bank_name ?? '—'}</span>
                <span className="text-xs text-subtle tabular-nums">
                  {row.receiving_account_number_display ?? row.receiving_account_name ?? ''}
                </span>
              </span>
            </Fact>
            <Fact label={t('paymentSubmissions.branch')}>{row.branch_name ?? '—'}</Fact>
            <Fact label={t('paymentSubmissions.contract')}>
              <Link to={`/admin/contracts/search/${row.contract_id}`} className="text-primary-fg no-underline hover:underline tabular-nums">
                <IconText endIcon={<ExternalLink />}>{row.contract_code_display ?? '—'}</IconText>
              </Link>
            </Fact>
            <Fact label={t('paymentSubmissions.customer')}>{row.customer_name ?? '—'}</Fact>
          </div>
          {noteBox}
        </div>
      </div>

      <div className="flex-none px-4 py-2.5 border-t border-line flex items-center flex-wrap gap-x-3 gap-y-2">
        {row.recon_checked ? (
          <IconText className="text-sm text-success-fg min-w-0" startIcon={<CheckCircle />} truncate data-testid="slip-recon-checked">
            {t('slipRecon.checkedBy', { name: row.recon_checked_by_name ?? '—' })}
            {row.recon_checked_at && <> · <DateTime value={row.recon_checked_at} showTime /></>}
          </IconText>
        ) : !readOnly && (
          <span className="text-xs text-subtle hidden @min-[34rem]:inline">{t('slipRecon.keysHint')}</span>
        )}
        {!readOnly && (
          <Button
            size="sm"
            variant={row.recon_checked ? 'outline' : 'solid'}
            color={row.recon_checked ? 'default' : 'primary'}
            startIcon={row.recon_checked ? undefined : <Check />}
            disabled={ticking}
            onClick={onTick}
            className="ml-auto"
            data-testid="slip-recon-tick-button"
          >
            {row.recon_checked ? t('slipRecon.untick') : t('slipRecon.tick')}
          </Button>
        )}
      </div>
    </div>
  );
}

function Fact({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <span className="text-subtle shrink-0">{label}</span>
      <span className="text-right min-w-0">{children}</span>
    </div>
  );
}

/** The slip's pictures: one fills the pane; with several, a row of small ones under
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
  if (!keys) return <div className="flex-1 rounded-lg animate-pulse bg-surface-shallow" />;
  if (keys.length === 0) {
    return (
      <div className="flex-1 rounded-lg border border-line flex flex-col items-center justify-center gap-2 text-subtle text-sm" data-testid="slip-recon-no-picture">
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
        className="flex-1 min-h-0 w-full rounded-lg border border-line bg-surface-shallow overflow-hidden cursor-zoom-in p-0"
        onClick={() => setOpen(true)}
      />
      {keys.length > 1 && (
        <div className="flex-none flex gap-2 mt-2">
          {keys.map((k, i) => (
            <MediaThumbButton
              key={k}
              mediaKey={k}
              alt={`${t('slipRecon.viewSlip')} ${i + 1}/${keys.length}`}
              className={`w-14 h-14 rounded-md border overflow-hidden cursor-pointer p-0 bg-surface ${i === index ? 'border-primary' : 'border-line'}`}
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
