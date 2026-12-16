// "บันทึกว่าจ่ายแล้ว" / "แก้รายการ" — the shop records that it transferred the
// buyback money to the fund (mig 2016–2017).
//
// A record only: no money moves and the device stays on the contract until the
// fund confirms. Recording again replaces the record. The dialog shows which
// fund account to pay into (mig 2020) with a copy button, and takes optional
// slips (mig 2021) that are attached after the record is saved; a slip that
// fails to upload is reported on the done step, the record stays.

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Button, Input, InputDatePicker, TextArea } from 'tsp-form';
import { Info, Keyboard } from 'lucide-react';
import { apiClient, ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { fmtCurrency, makeDatePickerFormat, parseLocalDate, toLocalDateStr } from '../../lib/format';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { MultiImageUploader } from '../../components/MultiImageUploader';
import { DateTime } from '../../components/DateTime';
import { useAuth } from '../../contexts/AuthContext';
import { ActionDoneView } from '../contracts/ActionDoneView';
import { fmtAdjustment } from '../partner-returns/ReturnBuybackIssueModal';
import { PARTNER_BUYBACK_SLIP_MAX, uploadBuybackSlip } from './BuybackSlips';
import { PayToBox } from './PayToBox';
import { useShopBuybacksInvalidate, type ShopBuyback } from './useShopBuybacks';

/** The typing mask hands over 8 digits, DDMMYYYY; a Buddhist year is accepted. */
function parseTypedDate(raw: string): Date | null {
  if (raw.length !== 8) return null;
  const day = parseInt(raw.slice(0, 2), 10);
  const month = parseInt(raw.slice(2, 4), 10);
  let year = parseInt(raw.slice(4, 8), 10);
  if (year > 2400) year -= 543;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(year, month - 1, day);
  return d.getDate() === day ? d : null;
}

interface Props {
  open: boolean;
  row: ShopBuyback | null;
  onClose: () => void;
}

export function BuybackPaySubmitModal({ open, row, onClose }: Props) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const invalidate = useShopBuybacksInvalidate();
  const today = toLocalDateStr(new Date());

  const [view, setView] = useState<'form' | 'done'>('form');
  const [paidDate, setPaidDate] = useState(today);
  const [typing, setTyping] = useState(false);
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [slipError, setSlipError] = useState<string | null>(null);
  const [slipsAdded, setSlipsAdded] = useState(0);
  const [editing, setEditing] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);

  // An edit starts from what the shop recorded before.
  useEffect(() => {
    if (!open) return;
    setView('form');
    setEditing(row?.pay_state === 'SUBMITTED');
    setPaidDate(row?.shop_paid_date ?? toLocalDateStr(new Date()));
    setTyping(false);
    setReference(row?.shop_paid_reference ?? '');
    setNote(row?.shop_paid_note ?? '');
    setFiles([]);
    setSaving(false);
    setError(null);
    setSlipError(null);
    setSlipsAdded(0);
    setConfirmClose(false);
    // Only on open: a refetch of the row must not overwrite what was typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const startDate = row?.shop_paid_date ?? today;
  const dirty = paidDate !== startDate || reference !== (row?.shop_paid_reference ?? '')
    || note !== (row?.shop_paid_note ?? '') || files.length > 0;
  const futureDate = !!paidDate && paidDate > today;
  const canSubmit = !!row && !!paidDate && !futureDate;
  const room = Math.max(PARTNER_BUYBACK_SLIP_MAX - (row?.slip_count ?? 0), 0);

  const forceClose = () => { setConfirmClose(false); onClose(); };
  const handleClose = () => {
    if (saving) return;
    if (view === 'done') { forceClose(); return; }
    if (dirty) { setConfirmClose(true); return; }
    forceClose();
  };

  const handleSave = async () => {
    if (!row || !canSubmit) return;
    setSaving(true);
    setError(null);
    try {
      await apiClient.rpc('fn_partner_return_buyback_pay_submit', {
        p_return_id: row.return_id,
        p_paid_date: paidDate,
        p_reference: reference.trim() || null,
        p_note: note.trim() || null,
      });
      // Slips are proof only; one that fails leaves the record standing.
      let added = 0;
      if (files.length > 0 && user?.holding_id != null) {
        try {
          for (const file of files) {
            await uploadBuybackSlip(row.return_id, file, user.holding_id);
            added += 1;
          }
        } catch (err) {
          setSlipError(err instanceof ApiError ? translateApiError(err, t) : String(err));
        }
      }
      setSlipsAdded(added);
      setView('done');
      invalidate();
    } catch (err) {
      setError(err instanceof ApiError ? translateApiError(err, t) : String(err));
      invalidate();
    } finally {
      setSaving(false);
    }
  };

  const title = editing ? t('shopBuyback.editRecord') : t('shopBuyback.recordPaid');

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="32rem" width="100%" ariaLabel={title}>
        <div className="modal-header">
          <h2 className="modal-title">{title}</h2>
          <button type="button" className="modal-close-btn" onClick={handleClose}>&times;</button>
        </div>

        {view === 'form' ? (
          <>
            <div className="modal-content min-w-0">
              <div className="px-3 py-2.5 rounded-md bg-surface border border-line">
                <div className="entity-code text-sm">{row?.return_code ?? ''}</div>
                <div className="text-xs text-subtle mt-0.5 truncate">
                  {row?.device_code && <span className="entity-code">{row.device_code}</span>}
                  {row?.product_display_name && <> · {row.product_display_name}</>}
                </div>
              </div>

              <div className="mt-3 rounded-md border border-line px-3 py-2 text-sm flex flex-col gap-1.5">
                {!!row?.buyback_adjustment && (
                  <>
                    <div className="flex items-baseline gap-2">
                      <span className="text-subtle flex-1">{t('shopBuyback.listAmount')}</span>
                      <span className="tabular-nums">{fmtCurrency(row.buyback_list_amount)}</span>
                    </div>
                    <div className="flex items-baseline gap-2">
                      <span className="text-subtle flex-1 min-w-0">
                        {t('shopBuyback.adjustment')}
                        {row.buyback_adjustment_reason && <> · {row.buyback_adjustment_reason}</>}
                      </span>
                      <span className="tabular-nums">{fmtAdjustment(row.buyback_adjustment)}</span>
                    </div>
                  </>
                )}
                <div className={`flex items-baseline gap-2 ${row?.buyback_adjustment ? 'border-t border-line pt-1.5' : ''}`}>
                  <span className="font-medium flex-1">{t('shopBuyback.amountToPay')}</span>
                  <b className="tabular-nums">{fmtCurrency(row?.buyback_amount)}</b>
                </div>
              </div>

              {row && <PayToBox row={row} className="mt-3" />}

              <div className="form-grid pb-0 mt-4">
                <div className="flex flex-col">
                  <label className="form-label">{t('shopBuyback.paidDate')}</label>
                  <InputDatePicker
                    value={parseLocalDate(paidDate)}
                    onChange={v => { setPaidDate(toLocalDateStr(v)); setError(null); }}
                    dateFormat={makeDatePickerFormat(i18n.language)}
                    locale={i18n.language}
                    calendar="gregorian"
                    typingMode={typing}
                    onTypingModeChange={setTyping}
                    typingMask="##/##/####"
                    typingPlaceholder="DD/MM/YYYY"
                    parseTypedDate={parseTypedDate}
                    endIcon={<Keyboard size={16} />}
                    onEndIconClick={() => setTyping(v => !v)}
                    error={futureDate}
                  />
                  {futureDate && (
                    <span className="text-xs text-danger-fg mt-1">{t('shopBuyback.paidDateFuture')}</span>
                  )}
                </div>

                <div className="flex flex-col">
                  <label className="form-label">{t('shopBuyback.reference')}</label>
                  <Input value={reference} onChange={e => setReference(e.target.value)} className="w-full" />
                </div>

                {row?.can_attach_slip && room > 0 && (
                  <div className="flex flex-col min-w-0">
                    <label className="form-label">{t('shopBuyback.slipOptional')}</label>
                    <MultiImageUploader
                      items={files.map((file, i) => ({ kind: 'staged' as const, id: String(i), file }))}
                      onAdd={added => setFiles(prev => [...prev, ...added].slice(0, room))}
                      onRemove={item => setFiles(prev => prev.filter((_, i) => String(i) !== item.id))}
                      max={room}
                      disabled={saving}
                      onError={setError}
                    />
                  </div>
                )}

                <div className="flex flex-col">
                  <label className="form-label">{t('shopBuyback.note')}</label>
                  <TextArea value={note} onChange={e => setNote(e.target.value)} rows={2} className="w-full" />
                </div>
              </div>

              {editing && (
                <div className="alert alert-info mt-3">
                  <Info size={16} className="shrink-0" />
                  <span>{t('shopBuyback.editHint')}</span>
                </div>
              )}
            </div>

            <ModalErrorBand message={error} onDismiss={() => setError(null)} />

            <div className="modal-footer">
              <Button variant="ghost" onClick={handleClose} disabled={saving}>{t('common.cancel')}</Button>
              <Button
                color="primary"
                onClick={() => { void handleSave(); }}
                disabled={saving || !canSubmit}
                data-action="BUYBACK_PAY_SUBMIT"
              >
                {saving ? t('common.loading') : title}
              </Button>
            </div>
          </>
        ) : row && (
          <ActionDoneView
            headline={t('shopBuyback.recordedHeadline')}
            contractCode={row.return_code}
            detailRows={[
              { label: t('shopBuyback.amountToPay'), value: fmtCurrency(row.buyback_amount), emphasis: true },
              { label: t('shopBuyback.paidDate'), value: <DateTime value={paidDate} showTime={false} /> },
              ...(reference.trim() ? [{ label: t('shopBuyback.reference'), value: reference.trim() }] : []),
              ...(slipsAdded > 0 ? [{ label: t('partnerReturn.shopSlips'), value: t('partnerReturn.slipCount', { count: slipsAdded }) }] : []),
            ]}
            extras={(
              <div className="flex flex-col gap-2">
                {slipError && (
                  <div className="alert alert-warning"><span>{t('shopBuyback.slipFailed', { message: slipError })}</span></div>
                )}
                <div className="alert alert-info">
                  <Info size={16} className="shrink-0" />
                  <span>{t('shopBuyback.recordedNext')}</span>
                </div>
              </div>
            )}
            onClose={forceClose}
          />
        )}
      </Modal>

      <Modal
        open={confirmClose}
        onClose={() => setConfirmClose(false)}
        maxWidth="24rem"
        width="100%"
        ariaLabel={t('common.unsavedChanges')}
      >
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
