// Edit one fee item's setting from a chosen month (UI_SUMMARY/172 §4.2).
//
// The fields are the item's own flags: per contract, % of the named base, a
// formula, a payee (outside payees only — the company items are paid to the
// fund company itself). Every field the item uses is sent every time; the ones
// it doesn't use go as null. The month starts no earlier than
// `earliest_editable_month`; months already counted never change.

import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, MaskedInput, Modal, Select, TextArea } from 'tsp-form';
import { apiClient, ApiError } from '../../lib/api';
import { translateApiError } from '../../lib/apiErrors';
import { ModalErrorBand } from '../../components/ModalErrorBand';
import { ActionDoneView } from '../contracts/ActionDoneView';
import { useFundFeesInvalidate } from './useFundFees';
import { formatFeeMonth, type FeeFormula, type FeeSettingItem, type FundFeeSettings, type FundPayeeRow } from './fundFeesTypes';

/** The next 12 months from `from` (`YYYY-MM-01`). */
function monthsFrom(from: string): string[] {
  const [y, m] = from.split('-').map(Number);
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 + i, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
  });
}

const numOrNull = (v: string) => (v.trim() === '' ? null : Number(v));

interface FundFeeSettingModalProps {
  open: boolean;
  companyId: number | null;
  item: FeeSettingItem | null;
  payees: FundPayeeRow[];
  formulas: FeeFormula[];
  onClose: () => void;
}

export function FundFeeSettingModal({ open, companyId, item: itemProp, payees, formulas, onClose }: FundFeeSettingModalProps) {
  const { t, i18n } = useTranslation();
  const invalidate = useFundFeesInvalidate();
  const lastItem = useRef(itemProp);
  if (itemProp) lastItem.current = itemProp;
  const item = itemProp ?? lastItem.current;

  const [view, setView] = useState<'form' | 'done'>('form');
  const [month, setMonth] = useState('');
  const [perContract, setPerContract] = useState('');
  const [percent, setPercent] = useState('');
  const [payeeId, setPayeeId] = useState('');
  const [formula, setFormula] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<{ field: string; message: string } | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const initial = useRef('');

  useEffect(() => {
    if (!open || !item) return;
    // Start from the latest value set — the last upcoming one, else current.
    const base = item.upcoming[item.upcoming.length - 1] ?? item.current;
    const vals = {
      month: item.earliest_editable_month,
      perContract: base?.per_contract_open != null ? String(base.per_contract_open) : '',
      percent: base?.collection_percent != null ? String(base.collection_percent) : '',
      payeeId: base?.payee_id != null ? String(base.payee_id) : '',
      formula: base?.formula_code ?? '',
    };
    setView('form');
    setMonth(vals.month);
    setPerContract(vals.perContract);
    setPercent(vals.percent);
    setPayeeId(vals.payeeId);
    setFormula(vals.formula);
    setNote('');
    setSaving(false);
    setError(null);
    setFieldError(null);
    setConfirmClose(false);
    initial.current = JSON.stringify(vals);
    // Reset on open only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const dirty = JSON.stringify({ month, perContract, percent, payeeId, formula }) !== initial.current || !!note.trim();
  const forceClose = () => { setConfirmClose(false); onClose(); };
  const handleClose = () => {
    if (view === 'form' && dirty) { setConfirmClose(true); return; }
    forceClose();
  };

  const isVendor = item?.payee_party_type === 'VENDOR';
  const canSubmit = !!item && !!month
    && (!item.uses_per_contract || perContract.trim() !== '')
    && (!item.uses_collection_percent || percent.trim() !== '')
    && (!item.uses_formula || !!formula);

  const handleSave = async () => {
    if (!item || !canSubmit) return;
    setSaving(true);
    setError(null);
    setFieldError(null);
    try {
      await apiClient.rpc<FundFeeSettings>('fn_fund_fee_setting_set', {
        p_company_id: companyId,
        p_fee_kind: item.fee_kind,
        p_effective_month: month,
        p_per_contract_open: item.uses_per_contract ? numOrNull(perContract) : null,
        p_collection_percent: item.uses_collection_percent ? numOrNull(percent) : null,
        p_payee_id: isVendor && payeeId ? Number(payeeId) : null,
        p_formula_code: item.uses_formula ? formula || null : null,
        p_note: note.trim() || null,
      });
      invalidate();
      setView('done');
    } catch (err) {
      const message = translateApiError(err, t);
      const field = err instanceof ApiError ? (err.messageParams?.field as string | undefined) : undefined;
      if (field) setFieldError({ field, message });
      setError(message);
    } finally {
      setSaving(false);
    }
  };

  // `params.field` may come with or without the `p_` prefix — compare bare.
  const bare = (f: string) => f.replace(/^p_/, '');
  const errFor = (field: string) => (fieldError && bare(fieldError.field) === bare(field)
    ? <span className="text-xs text-danger-fg mt-1">{fieldError.message}</span>
    : null);

  const monthOptions = item ? monthsFrom(item.earliest_editable_month).map(m => ({
    value: m, label: formatFeeMonth(m, i18n.language),
  })) : [];
  const payeeOptions = payees.filter(p => p.is_active).map(p => ({ value: String(p.payee_id), label: p.name }));
  const formulaOptions = formulas.map(f => ({ value: f.code, label: f.name_th }));
  const pickedFormula = formulas.find(f => f.code === formula) ?? null;

  return (
    <>
      <Modal open={open} onClose={handleClose} maxWidth="32rem" width="100%" ariaLabel={t('fundFees.editSetting')}>
        <div className="modal-header">
          <h2 className="modal-title">{t('fundFees.editSetting')}</h2>
          <button type="button" className="modal-close-btn" onClick={handleClose}>&times;</button>
        </div>

        {view === 'form' ? (
          <>
            <div className="modal-content min-w-0">
              <div className="px-3 py-2.5 rounded-md bg-surface border border-line">
                <div className="font-medium text-sm">{item?.name_th}</div>
                {!item?.is_computed && <div className="text-xs text-subtle mt-0.5">{t('fundFees.notComputedItem')}</div>}
              </div>

              <div className="form-grid mt-4">
                <div className="flex flex-col">
                  <label className="form-label">{t('fundFees.effectiveMonth')} *</label>
                  <Select
                    options={monthOptions}
                    value={month || null}
                    onChange={v => setMonth((v as string) ?? '')}
                    searchable={false}
                    showChevron
                    placeholder={t('fundFees.effectiveMonth')}
                  />
                  {errFor('p_effective_month')}
                  <span className="text-xs text-subtle mt-1">{t('fundFees.effectiveMonthHint')}</span>
                </div>

                {item?.uses_per_contract && (
                  <div className="flex flex-col">
                    <label className="form-label">{t('fundFees.perContract')} *</label>
                    <MaskedInput mask="number" decimalScale={2} value={perContract} onChange={raw => setPerContract(raw)} className="w-full" />
                    {errFor('p_per_contract_open')}
                  </div>
                )}

                {item?.uses_collection_percent && (
                  <div className="flex flex-col">
                    <label className="form-label">
                      {t('fundFees.percentOf', { base: item.collection_base_name_th ?? '' })} *
                    </label>
                    <MaskedInput mask="number" decimalScale={4} suffix="%" value={percent} onChange={raw => setPercent(raw)} className="w-full" />
                    {errFor('p_collection_percent')}
                  </div>
                )}

                {item?.uses_formula && (
                  <div className="flex flex-col">
                    <label className="form-label">{t('fundFees.formula')} *</label>
                    <Select
                      options={formulaOptions}
                      value={formula || null}
                      onChange={v => setFormula((v as string) ?? '')}
                      searchable={false}
                      showChevron
                      placeholder={t('fundFees.formula')}
                    />
                    {pickedFormula?.description && <span className="text-xs text-subtle mt-1">{pickedFormula.description}</span>}
                    {errFor('p_formula_code')}
                  </div>
                )}

                {isVendor ? (
                  <div className="flex flex-col">
                    <label className="form-label">{t('fundFees.payee')}</label>
                    <Select
                      options={payeeOptions}
                      value={payeeId || null}
                      onChange={v => setPayeeId((v as string) ?? '')}
                      clearable
                      showChevron
                      placeholder={t('fundFees.payeeNotSet')}
                    />
                    {errFor('p_payee_id')}
                    <span className="text-xs text-subtle mt-1">{t('fundFees.payeeSameToPayTogether')}</span>
                  </div>
                ) : (
                  <div className="flex flex-col">
                    <label className="form-label">{t('fundFees.payee')}</label>
                    <div className="text-sm">{t('fundFees.payeeIsCompany')}</div>
                  </div>
                )}

                <div className="flex flex-col">
                  <label className="form-label">{t('fundFees.note')}</label>
                  <TextArea value={note} onChange={e => setNote(e.target.value)} rows={2} className="w-full" />
                </div>
              </div>
            </div>

            <ModalErrorBand message={error} onDismiss={() => setError(null)} />

            <div className="modal-footer">
              <Button variant="ghost" onClick={handleClose} disabled={saving}>{t('common.cancel')}</Button>
              <Button color="primary" onClick={() => { void handleSave(); }} disabled={saving || !canSubmit}>
                {t('common.save')}
              </Button>
            </div>
          </>
        ) : (
          <ActionDoneView
            headline={t('fundFees.settingSaved')}
            contractCode={item?.name_th ?? ''}
            detailRows={[
              { label: t('fundFees.effectiveMonth'), value: formatFeeMonth(month, i18n.language), emphasis: true },
            ]}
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
