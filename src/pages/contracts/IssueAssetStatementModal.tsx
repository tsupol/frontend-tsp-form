// ออกบันทึกยืนยันข้อเท็จจริงเกี่ยวกับทรัพย์สินที่เช่า (UI_SUMMARY/182 §3.2–3.4).
//
// The window's sign and done steps are shared (`IssueSignDocModal` in
// SignDocs.tsx). What is this document's own:
//   form — the one field the work order allows: when the device was asked to
//          be shown (`p_inspected_at`). Defaults to now, may be earlier, never
//          later. No place, note, witness or "refused to sign" (owner's order).
//   done — signed: number, time, complaint deadline, print.
//
// `reopen` (the row's "show QR again") skips the form and calls start without
// a date-time — that returns the waiting statement (`reused`). Sending another
// date-time would void it and issue a new one.
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { InputTimePicker } from 'tsp-form';
import { formatDateTime } from '../../lib/format';
import { DatePicker } from '../../components/DatePicker';
import { IssueSignDocModal, type SignDocStart } from './SignDocs';
import { ASSET_STATEMENT_KIND, type AssetStatement } from './AssetStatements';

interface StartResult extends SignDocStart {
  inspected_at: string;
}

const pad = (n: number) => String(n).padStart(2, '0');
const hhmm = (d: Date) => `${pad(d.getHours())}${pad(d.getMinutes())}`; // MaskedInput raw = digits only

/** Date (local day) + "HHMM" digits → a Date, or null when the time is not a real time. */
function combine(day: Date | null, raw: string): Date | null {
  if (!day || raw.length !== 4) return null;
  const h = Number(raw.slice(0, 2));
  const m = Number(raw.slice(2, 4));
  if (h > 23 || m > 59) return null;
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m, 0, 0);
}

const REOPEN_PARAMS = { p_inspected_at: null };

export function IssueAssetStatementModal({
  open, reopen, onClose, contractId, contractCode,
}: {
  open: boolean;
  reopen: boolean;
  onClose: () => void;
  contractId: number;
  contractCode: string | null;
}) {
  const { t, i18n } = useTranslation();
  const [day, setDay] = useState<Date | null>(null);
  const [time, setTime] = useState('');
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (!open) return;
    const now = new Date();
    setDay(now);
    setTime(hhmm(now));
    setTouched(false);
  }, [open]);

  const today = useMemo(() => { const d = new Date(); d.setHours(23, 59, 59, 999); return d; }, [open]);
  const now = new Date();
  const isToday = !!day && day.toDateString() === now.toDateString();
  const nowHhmm = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  const inspectedAt = combine(day, time);
  const timeBad = time.length > 0 && time.length === 4 && !inspectedAt && !!day;
  const missing = !day || time.length !== 4;
  // The backend allows 5 minutes for a fast clock; the screen holds to "not later than now".
  const future = !!inspectedAt && inspectedAt.getTime() > Date.now() + 60_000;
  const formValid = !!inspectedAt && !future;

  const fmt = (iso: string | null, withTime = true) => (iso ? formatDateTime(iso, i18n.language, withTime) : '—');

  return (
    <IssueSignDocModal<StartResult, AssetStatement>
      kind={ASSET_STATEMENT_KIND}
      open={open}
      reopenParams={reopen ? REOPEN_PARAMS : null}
      onClose={onClose}
      contractId={contractId}
      contractCode={contractCode}
      // toISOString = Gregorian year + zone, whatever calendar the device uses.
      formParams={() => (formValid && inspectedAt ? { p_inspected_at: inspectedAt.toISOString() } : null)}
      formDirty={touched}
      renderForm={(_submit, tried) => (
        <>
          <p className="text-sm text-subtle">{t('assetStatement.formHint')}</p>
          <div className="flex flex-col gap-1">
            <label className="form-label">{t('assetStatement.inspectedAtLabel')} <span className="text-danger-fg">*</span></label>
            <div className="flex flex-wrap items-start gap-2">
              <div className="w-56">
                <DatePicker
                  value={day}
                  onChange={d => { setDay(d); setTouched(true); }}
                  datePickerProps={{ maxDate: today }}
                  error={tried && (!day || future)}
                />
              </div>
              <div className="w-28">
                {/* Any minute (the moment it happened), so the wheel: a grid of 60 minutes is too
                    big. Today it stops at now. No Enter-to-submit: Enter opens the picker. */}
                <InputTimePicker
                  variant="wheel"
                  value={time.length === 4 ? `${time.slice(0, 2)}:${time.slice(2)}` : null}
                  onChange={(v) => { setTime(v ? v.replace(':', '') : ''); setTouched(true); }}
                  maxTime={isToday ? nowHhmm : undefined}
                  labels={{ hour: t('timePicker.hour'), minute: t('timePicker.minute'), done: t('common.done') }}
                  typingPlaceholder={t('timePicker.typingPlaceholder')}
                  error={tried && (time.length !== 4 || timeBad || future)}
                />
              </div>
            </div>
            {tried && missing && <span className="text-xs text-danger-fg">{t('assetStatement.inspectedAtRequired')}</span>}
            {tried && timeBad && <span className="text-xs text-danger-fg">{t('assetStatement.timeInvalid')}</span>}
            {tried && future && <span className="text-xs text-danger-fg">{t('assetStatement.inspectedAtFuture')}</span>}
            <span className="text-xs text-subtle">{t('assetStatement.inspectedAtHint')}</span>
          </div>
        </>
      )}
      infoLines={(started) => (
        <div className="text-xs text-subtle mt-0.5">
          {t('assetStatement.inspectedAt')}: {fmt(started.inspected_at)}
        </div>
      )}
      doneRows={(sealed) => [
        ...(contractCode ? [{ label: t('assetStatement.contract'), value: contractCode }] : []),
        { label: t('assetStatement.signedAt'), value: fmt(sealed.lessee_signed_at) },
        { label: t('assetStatement.complaintBy'), value: fmt(sealed.complaint_deadline, false), emphasis: true },
      ]}
    />
  );
}
