// The shop's two stock windows (IMPLEMENT 2026-12-28 partner_stock_exit_buttons §4–5):
//   PartnerExitModal    นำออกจากสต๊อก: reasons and the lock warning come from the backend
//   PartnerReturnModal  นำกลับเข้าสต๊อก: a short confirm
//
// Not the generic AssetActionModal: that one always sends p_branch_id, which
// these RPCs don't take (404 PGRST202).
//
// p_dedupe_key is made once when the window opens and reused on every press, so
// a double press or a retry after a lost answer stays one record.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Modal, Skeleton, TextArea } from 'tsp-form';
import { AlertTriangle, Info, Lock } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { DeviceIdentity } from '../../components/DeviceIdentity';
import { EntityCodeLink } from '../../components/EntityCodeLink';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { ModalSubjectTitle } from '../../components/ModalSubjectTitle';
import { PickList, PickRow } from '../../components/PickRow';
import { ActionDoneView } from '../contracts/ActionDoneView';
import { codeDisplay, getBucketColor, getBucketLabel } from './inventoryUtils';
import {
  PARTNER_EXIT, PARTNER_RETURN, isExplainedBlock, partnerExitBlockOf, partnerExitBlockParts,
  partnerStockCodeText, partnerStockErrorText,
} from './partnerStock';

export interface PartnerStockAsset {
  asset_id: number;
  asset_code: string;
  asset_code_display: string | null;
  product_display_name: string | null;
  variant_name: string;
  manufacturer_color: string | null;
  master_color_hex: string | null;
  serial_no: string | null;
  imei: string | null;
}

interface ExitReason {
  code: string;
  name_th: string;
  name_en: string | null;
  requires_note: boolean;
  /** false = the lock stays on (a lost device). */
  opens_mdm_release: boolean;
}

interface ExitOptions {
  asset_id: number;
  can_exit: boolean;
  exit_block: { code: string; reason: string; params?: Record<string, unknown> } | null;
  mdm: { warning_code: 'ORG_LOCK_ON' | 'STILL_MANAGED' | null } | null;
  reasons: ExitReason[];
}

/** A repeated key answers with the short form: no buckets, no release_ticket. */
interface MoveResult {
  asset_id: number;
  code_display: string;
  dedupe: boolean;
  bucket_from?: string;
  bucket_to?: string;
  release_ticket?: { why: 'NOT_NEEDED' | 'OPENED' | 'ALREADY_HAS_TICKET' | 'KEEP_LOCKED' } | null;
  release_cancelled?: boolean;
}

interface WindowProps {
  open: boolean;
  asset: PartnerStockAsset;
  onClose: () => void;
  /** Re-read the list, the device, its history and its buttons. */
  onSaved: () => void;
}

/** What both windows share: one key per opening, the done step, and closing. */
function useStockWindow({ open, asset, onClose, onSaved, dirty, send }: WindowProps & {
  dirty: boolean;
  send: (dedupeKey: string) => Promise<MoveResult>;
}) {
  const queryClient = useQueryClient();
  const [result, setResult] = useState<MoveResult | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const keyRef = useRef('');

  const mutation = useMutation({
    mutationFn: () => send(keyRef.current),
    onSuccess: (res) => { setResult(res); onSaved(); },
    onError: (err) => {
      // Refused for the device's state: the button on the page is stale too.
      if (err instanceof ApiError) queryClient.invalidateQueries({ queryKey: ['asset-actions', asset.asset_id] });
    },
  });
  const { reset } = mutation;
  // A double click lands before `isPending` disables the button; the second answer
  // is the short form and would replace the full one on the done step.
  const sending = useRef(false);
  const submit = () => {
    if (sending.current) return;
    sending.current = true;
    mutation.mutate(undefined, { onSettled: () => { sending.current = false; } });
  };

  useEffect(() => {
    if (!open) return;
    keyRef.current = crypto.randomUUID();
    setResult(null);
    setConfirmClose(false);
    reset();
  }, [open, reset]);

  const forceClose = () => { setConfirmClose(false); onClose(); };
  const handleClose = () => {
    if (mutation.isPending) return;
    if (dirty && !result) setConfirmClose(true);
    else forceClose();
  };
  return { mutation, submit, result, confirmClose, setConfirmClose, forceClose, handleClose };
}

function StockWindow({ open, asset, title, w, children }: {
  open: boolean;
  asset: PartnerStockAsset;
  title: string;
  w: ReturnType<typeof useStockWindow>;
  /** The form step (body, error band, footer) or the done step. */
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <>
      <Modal open={open} onClose={w.handleClose} maxWidth="30rem" width="100%" ariaLabel={title}>
        <div className="modal-header items-start">
          <ModalSubjectTitle
            title={title}
            code={codeDisplay(asset.asset_code_display, asset.asset_code)}
            to={`/admin/inventory/assets/${asset.asset_id}`}
          />
          <button type="button" className="modal-close-btn shrink-0" onClick={w.handleClose} aria-label={t('common.close')}>×</button>
        </div>
        {children}
      </Modal>
      <Modal open={w.confirmClose} onClose={() => w.setConfirmClose(false)} maxWidth="24rem" width="100%">
        <div className="modal-header"><h2 className="modal-title">{t('common.unsavedChanges')}</h2></div>
        <div className="modal-content"><p>{t('common.unsavedChangesMessage')}</p></div>
        <div className="modal-footer">
          <Button variant="ghost" onClick={() => w.setConfirmClose(false)}>{t('common.cancel')}</Button>
          <Button color="danger" onClick={w.forceClose}>{t('common.discard')}</Button>
        </div>
      </Modal>
    </>
  );
}

function AssetIdentity({ asset }: { asset: PartnerStockAsset }) {
  return (
    <DeviceIdentity
      name={asset.product_display_name ?? asset.variant_name}
      colorHex={asset.master_color_hex}
      colorName={asset.manufacturer_color}
      serial={asset.serial_no}
      imei={asset.imei}
    />
  );
}

function NoteField({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label className="form-label" htmlFor={id}>{label}</label>
      <TextArea id={id} rows={2} className="w-full" value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

/** The done step's from → to badges; none on the short answer to a repeated key. */
function useTransition(result: MoveResult | null) {
  const { t } = useTranslation();
  if (!result?.bucket_from || !result.bucket_to) return undefined;
  // The done view's badges have no `primary`.
  const colour = (bucket: string) => { const c = getBucketColor(bucket); return c === 'primary' ? 'info' as const : c; };
  return {
    from: getBucketLabel(result.bucket_from, t),
    to: getBucketLabel(result.bucket_to, t),
    fromColor: colour(result.bucket_from),
    toColor: colour(result.bucket_to),
  };
}

export function PartnerExitModal(props: WindowProps) {
  const { open, asset } = props;
  const { t, i18n } = useTranslation();
  const tx = (key: string) => t(`partnerStock.${key}`, { ns: 'assetActions' });
  const [reasonCode, setReasonCode] = useState<string | null>(null);
  const [note, setNote] = useState('');

  // Asked when the window opens, never with the device page (§4.1).
  const options = useQuery({
    queryKey: ['partner-exit-options', asset.asset_id],
    queryFn: () => apiClient.rpc<ExitOptions>('fn_partner_asset_exit_options', { p_asset_id: asset.asset_id }),
    enabled: open,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  // A re-opened window must not show its last answer as the current one.
  const opts = options.isFetching ? undefined : options.data;
  const reason = opts?.reasons.find(r => r.code === reasonCode) ?? null;
  const reasonName = (r: ExitReason) => (i18n.language === 'th' ? r.name_th : r.name_en || r.name_th);
  const warning = opts?.mdm?.warning_code ?? null;
  const keepLocked = warning != null && reason?.opens_mdm_release === false;

  const w = useStockWindow({
    ...props,
    dirty: reasonCode != null || note.trim() !== '',
    send: (key) => apiClient.rpc<MoveResult>('fn_partner_asset_exit', {
      p_asset_id: asset.asset_id,
      p_reason_code: reasonCode,
      p_note: note.trim() || null,
      p_dedupe_key: key,
    }),
  });

  useEffect(() => {
    if (!open) return;
    setReasonCode(null);
    setNote('');
  }, [open]);

  const noteMissing = !!reason?.requires_note && !note.trim();
  const canSubmit = !!opts?.can_exit && !!reason && !noteMissing && !w.mutation.isPending;

  // The short answer to a repeated key has no ticket: say what the first one would have.
  const why = w.result?.release_ticket?.why
    ?? (warning == null ? 'NOT_NEEDED' : keepLocked ? 'KEEP_LOCKED' : 'OPENED');
  const transition = useTransition(w.result);

  // Why it can't leave: a refused press, or the device's state found on opening
  // (it changed since the page was read).
  const openBlock = opts && !opts.can_exit ? opts.exit_block : null;
  const docBlock = partnerExitBlockOf(w.mutation.error)
    ?? (openBlock && isExplainedBlock(openBlock.reason) ? openBlock : null);
  const doc = docBlock ? partnerExitBlockParts(docBlock.reason, docBlock.params, t) : null;
  const error = w.mutation.error ?? (options.isFetching ? null : options.error);
  const bandText = doc ? doc.text
    : error ? partnerStockErrorText(error, t)
    : openBlock ? partnerStockCodeText(openBlock.code, t) || t('common.error')
      : null;

  return (
    <StockWindow open={open} asset={asset} title={t(PARTNER_EXIT, { ns: 'assetActions' })} w={w}>
      {w.result ? (
        <ActionDoneView
          headline={tx('exitDone')}
          contractCode={w.result.code_display}
          stateTransition={transition}
          detailRows={reason ? [
            { label: tx('reasonLabel'), value: reasonName(reason) },
            ...(note.trim() ? [{ label: tx('note'), value: note.trim() }] : []),
          ] : undefined}
          extras={why === 'NOT_NEEDED' ? undefined : (
            <Alert
              color={why === 'KEEP_LOCKED' ? 'info' : 'warning'}
              icon={why === 'KEEP_LOCKED' ? <Lock /> : <AlertTriangle />}
              title={tx(why === 'KEEP_LOCKED' ? 'doneKeepLocked' : 'doneWaitUnlock')}
              data-testid="partner-exit-ticket"
            />
          )}
          onClose={w.forceClose}
        />
      ) : (
        <>
          <div className="modal-content min-w-0 flex flex-col gap-4">
            {/* First in the body, so it is read before the confirm without scrolling (§4.2). */}
            {warning && (
              <Alert
                color={keepLocked ? 'info' : 'warning'}
                icon={keepLocked ? <Info /> : <AlertTriangle />}
                title={tx(keepLocked ? 'warn.keepLocked' : `warn.${warning}.title`)}
                description={keepLocked ? undefined : tx(`warn.${warning}.body`)}
                className="shrink-0"
                data-testid="partner-exit-warning"
              />
            )}
            <AssetIdentity asset={asset} />
            <div className="flex flex-col gap-1.5">
              <div className="form-label">{tx('reasonLabel')}</div>
              {opts ? (
                <PickList label={tx('reasonLabel')} testId="partner-exit-reasons">
                  {opts.reasons.map(r => (
                    <PickRow
                      key={r.code}
                      selected={reasonCode === r.code}
                      disabled={!opts.can_exit}
                      onPick={() => setReasonCode(r.code)}
                      testId={`partner-exit-reason-${r.code}`}
                    >
                      <span className="text-sm">{reasonName(r)}</span>
                    </PickRow>
                  ))}
                </PickList>
              ) : options.isFetching ? (
                <div className="flex flex-col gap-1" aria-busy="true">
                  {[0, 1, 2, 3, 4].map(i => <Skeleton key={i} variant="rectangular" width="100%" height="2.625rem" />)}
                </div>
              ) : null}
            </div>
            <NoteField
              id="partner-exit-note"
              label={tx(reason?.requires_note ? 'noteRequired' : 'noteOptional')}
              value={note}
              onChange={setNote}
            />
          </div>
          <ModalErrorBand
            message={bandText}
            action={doc?.to ? <EntityCodeLink to={doc.to} code={doc.code} />
              : options.error && !options.isFetching ? (
                <Button size="sm" variant="outline" onClick={() => options.refetch()}>{t('common.retry')}</Button>
              ) : undefined}
          />
          <div className="modal-footer">
            <Button variant="ghost" onClick={w.handleClose} disabled={w.mutation.isPending}>{t('common.cancel')}</Button>
            <Button color="primary" disabled={!canSubmit} onClick={w.submit} data-testid="partner-exit-confirm">
              {w.mutation.isPending ? t('common.saving') : t(PARTNER_EXIT, { ns: 'assetActions' })}
            </Button>
          </div>
        </>
      )}
    </StockWindow>
  );
}

export function PartnerReturnModal(props: WindowProps) {
  const { open, asset } = props;
  const { t } = useTranslation();
  const tx = (key: string) => t(`partnerStock.${key}`, { ns: 'assetActions' });
  const [note, setNote] = useState('');

  const w = useStockWindow({
    ...props,
    dirty: note.trim() !== '',
    send: (key) => apiClient.rpc<MoveResult>('fn_partner_asset_return', {
      p_asset_id: asset.asset_id,
      p_note: note.trim() || null,
      p_dedupe_key: key,
    }),
  });
  const transition = useTransition(w.result);

  useEffect(() => { if (open) setNote(''); }, [open]);

  return (
    <StockWindow open={open} asset={asset} title={t(PARTNER_RETURN, { ns: 'assetActions' })} w={w}>
      {w.result ? (
        <ActionDoneView
          headline={tx('returnDone')}
          contractCode={w.result.code_display}
          stateTransition={transition}
          extras={w.result.release_cancelled
            ? <Alert color="info" icon={<Info />} title={tx('releaseCancelled')} />
            : undefined}
          onClose={w.forceClose}
        />
      ) : (
        <>
          <div className="modal-content min-w-0 flex flex-col gap-4">
            <AssetIdentity asset={asset} />
            <p className="text-sm">{tx('returnQuestion')}</p>
            <NoteField id="partner-return-note" label={tx('noteOptional')} value={note} onChange={setNote} />
          </div>
          <ModalErrorBand message={w.mutation.error ? partnerStockErrorText(w.mutation.error, t) : null} />
          <div className="modal-footer">
            <Button variant="ghost" onClick={w.handleClose} disabled={w.mutation.isPending}>{t('common.cancel')}</Button>
            <Button color="primary" disabled={w.mutation.isPending} onClick={w.submit} data-testid="partner-return-confirm">
              {w.mutation.isPending ? t('common.saving') : t(PARTNER_RETURN, { ns: 'assetActions' })}
            </Button>
          </div>
        </>
      )}
    </StockWindow>
  );
}
