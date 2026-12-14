// Where one fee's figure came from (UI_SUMMARY/172 §3.2): contracts opened in
// the month × the rate, and/or the collected base × the percent — each as the
// backend counted it, with the contracts and the day-by-day collection behind
// them. Read only.

import { useRef } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Button, Modal } from 'tsp-form';
import { DateTime } from '../../components/DateTime';
import { fmtCurrency, formatEntityCode } from '../../lib/format';
import { formatFeeMonth, RETURN_SPREAD_KIND, type FeeAccruingRow, type FeeOpenRow } from './fundFeesTypes';
import { fmtAdjustment } from '../partner-returns/ReturnBuybackIssueModal';

interface FundFeeDetailModalProps {
  open: boolean;
  row: FeeOpenRow | FeeAccruingRow | null;
  onClose: () => void;
}

export function FundFeeDetailModal({ open, row: rowProp, onClose }: FundFeeDetailModalProps) {
  const { t, i18n } = useTranslation();
  const lastRow = useRef(rowProp);
  if (rowProp) lastRow.current = rowProp;
  const row = rowProp ?? lastRow.current;
  const detail = row && 'detail' in row ? row.detail ?? null : null;
  const isSpread = row?.fee_kind === RETURN_SPREAD_KIND;
  const returns = detail?.returns ?? [];

  return (
    <Modal open={open} onClose={onClose} maxWidth="34rem" width="100%" ariaLabel={t('fundFees.detailTitle')}>
      <div className="modal-header">
        <h2 className="modal-title">{t('fundFees.detailTitle')}</h2>
        <button type="button" className="modal-close-btn" onClick={onClose}>&times;</button>
      </div>
      <div className="modal-content min-w-0">
        {row && (
          <div className="flex flex-col gap-3">
            <div className="px-3 py-2.5 rounded-md bg-surface border border-line">
              <div className="font-medium text-sm">{row.name_th} · {formatFeeMonth(row.fee_month, i18n.language)}</div>
              <div className="text-xs text-subtle mt-0.5">{fmtCurrency(row.amount)}</div>
            </div>

            <div className="rounded-md border border-line overflow-hidden">
              {row.units_open > 0 || row.rate_per_open > 0 ? (
                <div className="px-3 py-2 flex items-center gap-2 border-b border-line-subtle">
                  <span className="text-sm flex-1">
                    {t('fundFees.partContracts', { count: row.units_open, rate: fmtCurrency(row.rate_per_open) })}
                  </span>
                  <span className="text-sm tabular-nums">{fmtCurrency(row.amount_open)}</span>
                </div>
              ) : null}
              {row.rate_percent > 0 ? (
                <div className="px-3 py-2 flex items-center gap-2 border-b border-line-subtle">
                  <span className="text-sm flex-1">
                    {/* The spread is taken whole — "× 100%" says nothing (2013). */}
                    {isSpread
                      ? t('fundFees.partSpread', { base: fmtCurrency(row.collection_base) })
                      : t('fundFees.partCollection', { base: fmtCurrency(row.collection_base), pct: row.rate_percent })}
                  </span>
                  <span className="text-sm tabular-nums">{fmtCurrency(row.amount_collection)}</span>
                </div>
              ) : null}
              {row.carry_in !== 0 && (
                <div className="px-3 py-2 flex items-center gap-2 border-b border-line-subtle">
                  <span className="text-sm flex-1">{t('fundFees.carryIn')}</span>
                  <span className="text-sm tabular-nums">{fmtCurrency(row.carry_in)}</span>
                </div>
              )}
              <div className="px-3 py-2 flex items-center gap-2">
                <span className="text-sm font-medium flex-1">{t('fundFees.amountDue')}</span>
                <span className="text-sm font-semibold tabular-nums">{fmtCurrency(row.amount)}</span>
              </div>
            </div>

            {detail && detail.contracts.length > 0 && (
              <div className="rounded-md border border-line overflow-hidden">
                <div className="px-3 py-2 bg-surface-shallow text-sm font-medium">
                  {t('fundFees.detailContracts', { count: detail.contracts.length })}
                </div>
                {detail.contracts.map(c => (
                  <div key={c.contract_id} className="px-3 py-1.5 border-t border-line-subtle flex items-center gap-2">
                    <Link
                      to={`/admin/contracts/search/${c.contract_id}`}
                      className="text-sm text-primary-fg hover:underline flex-1 min-w-0 truncate"
                    >
                      {formatEntityCode(c.contract_code)}
                    </Link>
                    <span className="text-xs text-subtle"><DateTime value={c.activated_on} showTime={false} /></span>
                  </div>
                ))}
              </div>
            )}

            {returns.length > 0 && (
              <div className="rounded-md border border-line overflow-hidden" data-box="spread-returns">
                <div className="px-3 py-2 bg-surface-shallow text-sm font-medium">
                  {t('fundFees.spreadReturns', { count: returns.length })}
                </div>
                {returns.map(r => (
                  <div key={r.return_id} className="px-3 py-2 border-t border-line-subtle">
                    <div className="flex items-center gap-2">
                      <Link
                        to={`/admin/partner-returns/${r.return_id}`}
                        className="text-sm text-primary-fg hover:underline min-w-0 truncate"
                      >
                        {formatEntityCode(r.return_code)}
                      </Link>
                      <span className="flex-1" />
                      <span className="text-sm font-semibold tabular-nums">{fmtCurrency(r.amount)}</span>
                    </div>
                    <div className="text-xs text-subtle flex flex-wrap gap-x-2">
                      <Link to={`/admin/contracts/search/${r.contract_id}`} className="text-primary-fg hover:underline">
                        {formatEntityCode(r.contract_code)}
                      </Link>
                      {r.device_code && <span>{formatEntityCode(r.device_code)}</span>}
                      {r.confirmed_at && <DateTime value={r.confirmed_at} showTime={false} />}
                    </div>
                    {/* The backend's parts, side by side — the spread itself is its own field. */}
                    <div className="text-xs text-subtler tabular-nums mt-0.5">
                      {t('fundFees.spreadParts', {
                        down: fmtCurrency(r.down_payment),
                        commission: fmtCurrency(r.commission),
                        insurance: fmtCurrency(r.insurance_fee),
                      })}
                      {r.adjustment !== 0 && <> · {t('fundFees.spreadAdjustment', { amount: fmtAdjustment(r.adjustment) })}</>}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {!isSpread && detail && detail.collection_by_day.length > 0 && (
              <div className="rounded-md border border-line overflow-hidden">
                <div className="px-3 py-2 bg-surface-shallow text-sm font-medium">{t('fundFees.detailByDay')}</div>
                {detail.collection_by_day.map(d => (
                  <div key={d.date} className="px-3 py-1.5 border-t border-line-subtle flex items-center gap-2">
                    <span className="text-sm flex-1"><DateTime value={d.date} showTime={false} /></span>
                    <span className="text-xs text-subtle">{t('fundFees.entries', { count: d.entries })}</span>
                    <span className="text-sm tabular-nums">{fmtCurrency(d.amount)}</span>
                  </div>
                ))}
              </div>
            )}

            {!detail && (
              <div className="text-xs text-subtle">{t('fundFees.accruingNoDetail')}</div>
            )}
          </div>
        )}
      </div>
      <div className="modal-footer">
        <Button variant="ghost" onClick={onClose}>{t('common.close')}</Button>
      </div>
    </Modal>
  );
}
