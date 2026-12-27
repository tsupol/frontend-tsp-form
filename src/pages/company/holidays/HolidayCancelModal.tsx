// Cancel a holiday. One already running only ends: the days gone by stay holidays (UI 190).

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Modal } from 'tsp-form';
import { apiClient } from '../../../lib/api';
import { translateApiErrorNoRaw } from '../../../lib/apiErrors';
import { ModalErrorBand } from '../../../components/ModalErrorBand';
import { ActionDoneView } from '../../contracts/ActionDoneView';
import { formatHolidayRange, type HolidayCancelResult, type HolidayPeriod } from './holidayPeriods';

export function HolidayCancelModal({ open, onClose, period, companyId, sendCompany }: {
  open: boolean;
  onClose: () => void;
  period: HolidayPeriod | null;
  companyId: number;
  /** A user of several companies names the company in every call. */
  sendCompany: boolean;
}) {
  const { t, i18n } = useTranslation();
  const queryClient = useQueryClient();
  const [result, setResult] = useState<HolidayCancelResult | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) { setResult(null); setError(''); }
  }

  const confirm = async () => {
    if (!period) return;
    setSaving(true);
    setError('');
    try {
      const done = await apiClient.rpc<HolidayCancelResult>('fn_company_holiday_cancel', {
        ...(sendCompany ? { p_company_id: companyId } : {}),
        // One entered on the old screen has no id: its days name it.
        ...(period.period_id != null
          ? { p_period_id: period.period_id }
          : { p_start_date: period.start_date, p_end_date: period.end_date }),
      });
      queryClient.invalidateQueries({ queryKey: ['company-holiday-periods'] });
      queryClient.invalidateQueries({ queryKey: ['company-holidays'] });
      setResult(done);
    } catch (err) {
      setError(translateApiErrorNoRaw(err, t));
    } finally {
      setSaving(false);
    }
  };

  const title = t('settings.holidays.cancelHoliday');
  const range = period ? formatHolidayRange(period.start_date, period.end_date, i18n.language) : '';

  return (
    <Modal open={open} onClose={onClose} maxWidth="28rem" width="100%" ariaLabel={title}>
      <div className="modal-header">
        <h2 className="modal-title">{title}</h2>
        <button type="button" className="modal-close-btn" aria-label={t('common.close')} onClick={onClose}>&times;</button>
      </div>
      {result ? (
        <ActionDoneView
          headline={result.result === 'SHORTENED' ? t('settings.holidays.shortened') : t('settings.holidays.cancelled')}
          contractCode={period?.name ?? ''}
          detailRows={[{
            label: t('settings.holidays.removedDays'),
            value: t('settings.holidays.days', { count: result.removed_day_count }),
            emphasis: true,
          }]}
          onClose={onClose}
        />
      ) : (
        <>
          <div className="modal-content flex flex-col gap-3 min-w-0">
            <div className="text-sm">
              <div className="font-semibold break-words">{period?.name}</div>
              <div>{range}</div>
            </div>
            <p className="text-sm">
              {t(period?.status === 'ACTIVE' ? 'settings.holidays.cancelActive' : 'settings.holidays.cancelUpcoming')}
            </p>
          </div>
          <ModalErrorBand message={error} onDismiss={() => setError('')} />
          <div className="modal-footer">
            <Button onClick={onClose}>{t('settings.holidays.keepHoliday')}</Button>
            <Button color="danger" disabled={saving} onClick={confirm}>
              {saving ? t('common.saving') : title}
            </Button>
          </div>
        </>
      )}
    </Modal>
  );
}
