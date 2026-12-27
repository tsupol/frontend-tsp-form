// Company holidays: each one a run of days with the two messages customers get while the company is
// closed (UI 190). What a user may do comes from the backend's flags, never from the role.

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Alert, Badge, Button, Chevron, DataTable, MobileHeader, Select, Skeleton } from 'tsp-form';
import { AlertTriangle, ArrowRightFromLine, Check, Eye, Pause, Pencil, Plus, Trash2, XCircle } from 'lucide-react';
import { apiClient } from '../../lib/api';
import { translateApiErrorNoRaw } from '../../lib/apiErrors';
import { useDateCalendar } from '../../lib/datePref';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { HolidayPeriodModal } from './holidays/HolidayPeriodModal';
import { HolidayCancelModal } from './holidays/HolidayCancelModal';
import { formatHolidayDay, formatHolidayRange, type HolidayBook, type HolidayPeriod } from './holidays/holidayPeriods';

interface Company {
  company_id: number;
  company_name: string;
}

export function HolidaysPage() {
  const { t } = useTranslation();
  useDateCalendar();
  const [searchParams, setSearchParams] = useSearchParams();
  const [pastOpen, setPastOpen] = useState(false);
  // The holiday stays after closing, so the window keeps its content while it fades out.
  const [form, setForm] = useState<{ open: boolean; period: HolidayPeriod | null }>({ open: false, period: null });
  const [cancel, setCancel] = useState<{ open: boolean; period: HolidayPeriod | null }>({ open: false, period: null });

  const companiesQuery = useQuery({
    queryKey: ['companies-for-holidays'],
    queryFn: () => apiClient.get<Company[]>('/v_company_config?select=company_id,company_name&order=company_name'),
  });
  const companies = companiesQuery.data ?? [];
  // A user of one company sends none; a user of several picks one first (UI 190 §3).
  const pickCompany = companies.length > 1;
  const picked = companies.find(c => String(c.company_id) === searchParams.get('company'))?.company_id ?? null;

  const { data: book, error } = useQuery({
    queryKey: ['company-holiday-periods', pickCompany ? picked : 'own'],
    queryFn: () => apiClient.rpc<HolidayBook>('fn_company_holiday_get', pickCompany ? { p_company_id: picked } : {}),
    enabled: !companiesQuery.isLoading && (!pickCompany || picked != null),
  });

  const canAdd = !!book?.can_manage_days;
  const add = () => setForm({ open: true, period: null });
  const openPeriod = (period: HolidayPeriod) => setForm({ open: true, period });

  return (
    <>
      <MobileHeader className="mobile-header-bordered md:hidden">
        <div className="mobile-header-start">
          <button
            className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-current"
            aria-label={t('nav.openMenu')}
            onClick={() => window.dispatchEvent(new CustomEvent('sidemenu:open'))}
          >
            <ArrowRightFromLine size={18} />
          </button>
        </div>
        <div className="mobile-header-title mobile-header-title-truncate">
          {t('settings.holidays.title')}
        </div>
        <div className="mobile-header-end w-nav">
          {canAdd && (
            <button
              className="flex items-center justify-center w-nav h-nav cursor-pointer bg-transparent border-none text-primary-fg"
              onClick={add}
              aria-label={t('settings.holidays.addHoliday')}
            >
              <Plus size={20} />
            </button>
          )}
        </div>
      </MobileHeader>

      <div className="page-content responsive-dvh-mobile-header">
        <div className="flex items-start justify-between gap-4 mb-4 flex-none max-md:hidden">
          <div className="min-w-0">
            <h1 className="heading-2">{t('settings.holidays.title')}</h1>
            <p className="text-sm text-subtle mt-1">{t('settings.holidays.description')}</p>
          </div>
          {canAdd && (
            <Button color="primary" className="shrink-0 whitespace-nowrap" startIcon={<Plus />} onClick={add}>
              {t('settings.holidays.addHoliday')}
            </Button>
          )}
        </div>

        {pickCompany && (
          <div className="flex-none pb-4 w-full md:max-w-72">
            <Select
              options={companies.map(c => ({ value: String(c.company_id), label: c.company_name }))}
              value={picked != null ? String(picked) : null}
              onChange={(val) => setSearchParams(val ? { company: String(val) } : {}, { replace: true })}
              placeholder={t('settings.holidays.company')}
              size="sm"
              showChevron
            />
          </div>
        )}

        <div className="flex-1 min-h-0 better-scroll pb-8">
          {error ? (
            <Alert color="danger" icon={<XCircle />} description={translateApiErrorNoRaw(error, t)} />
          ) : pickCompany && picked == null ? (
            <div className="p-8 text-center text-subtle">{t('settings.holidays.pickCompany')}</div>
          ) : !book ? (
            <Skeleton className="h-20 w-full" />
          ) : (
            <div className="flex flex-col gap-4">
              <DataTable<HolidayPeriod>
                outlined
                data={book.upcoming}
                renderRow={(row) => (
                  <HolidayRow
                    period={row.original}
                    onOpen={() => openPeriod(row.original)}
                    onCancel={() => setCancel({ open: true, period: row.original })}
                  />
                )}
                noResults={<div className="p-8 text-center text-subtle">{t('settings.holidays.empty')}</div>}
              />
              {book.past.length > 0 && (
                <div className="flex flex-col gap-2">
                  <div>
                    <Button
                      size="sm"
                      variant="ghost"
                      endIcon={<Chevron direction="down" open={pastOpen} />}
                      aria-expanded={pastOpen}
                      onClick={() => setPastOpen(v => !v)}
                    >
                      {t('settings.holidays.past', { count: book.past.length })}
                    </Button>
                  </div>
                  {pastOpen && (
                    <DataTable<HolidayPeriod>
                      outlined
                      data={book.past}
                      renderRow={(row) => <HolidayRow period={row.original} onOpen={() => openPeriod(row.original)} />}
                    />
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {book && (
        <>
          <HolidayPeriodModal
            open={form.open}
            onClose={() => setForm(f => ({ ...f, open: false }))}
            book={book}
            period={form.period}
            sendCompany={pickCompany}
          />
          <HolidayCancelModal
            open={cancel.open}
            onClose={() => setCancel(c => ({ ...c, open: false }))}
            period={cancel.period}
            companyId={book.company_id}
            sendCompany={pickCompany}
          />
        </>
      )}
    </>
  );
}

function HolidayRow({ period: p, onOpen, onCancel }: {
  period: HolidayPeriod;
  onOpen: () => void;
  onCancel?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const isMobile = useMediaQuery('(max-width: 767px)');
  const past = p.status === 'PAST';
  const canEdit = p.can_edit_days || p.can_edit_texts;
  const openLabel = canEdit ? t('common.edit') : t('common.view');

  return (
    <div className="flex items-start gap-3 px-4 py-3" data-holiday={p.start_date}>
      <div className="flex-1 min-w-0 flex flex-col gap-1">
        <div className="flex items-center gap-x-2 gap-y-1 flex-wrap">
          <span className="font-semibold text-sm break-words min-w-0">{p.name}</span>
          {p.status === 'ACTIVE' && (
            <Badge size="sm" color="info" startIcon={<Pause />}>{t('settings.holidays.activeNow')}</Badge>
          )}
          {!past && (p.is_reply_ready
            ? <Badge size="sm" color="success" startIcon={<Check />}>{t('settings.holidays.replyReady')}</Badge>
            : <Badge size="sm" color="warning" startIcon={<AlertTriangle />}>{t('settings.holidays.replyNotReady')}</Badge>)}
        </div>
        <div className="text-sm flex items-baseline gap-x-2 flex-wrap">
          <span className="whitespace-nowrap">{formatHolidayRange(p.start_date, p.end_date, i18n.language)}</span>
          <span className="whitespace-nowrap">({t('settings.holidays.days', { count: p.day_count })})</span>
        </div>
        {!past && (
          <div className="text-xs">{t('settings.holidays.opensOn', { date: formatHolidayDay(p.next_open_date, i18n.language) })}</div>
        )}
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <Button
          size="sm"
          variant="outline"
          startIcon={canEdit ? <Pencil /> : <Eye />}
          aria-label={openLabel}
          onClick={onOpen}
        >
          {isMobile ? undefined : openLabel}
        </Button>
        {p.can_cancel && onCancel && (
          <Button
            size="sm"
            variant="outline"
            startIcon={<Trash2 className="text-danger-fg" />}
            aria-label={t('settings.holidays.cancelHoliday')}
            onClick={onCancel}
          >
            {isMobile ? undefined : t('settings.holidays.cancelHoliday')}
          </Button>
        )}
      </div>
    </div>
  );
}
