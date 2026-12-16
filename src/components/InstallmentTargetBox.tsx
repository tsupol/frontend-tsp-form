import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from 'tsp-form';
import { AlertTriangle, ChevronDown, ChevronUp } from 'lucide-react';
import { fmtCurrency, formatDateTime } from '../lib/format';
import { useDateCalendar } from '../lib/datePref';
import { toTargetView, timingText, type InstallmentTarget, type TargetRow, type TimingCode } from '../lib/installmentTarget';

// "Which installment does this slip pay?" — the box under the amount on the slip
// detail card (the slip page and the chat drawer share that card). Everything is
// read off `installment_target`; see src/lib/installmentTarget.ts for what must
// never be worked out here. Nothing is drawn for a null target or a payoff slip
// (the payoff box above already speaks for it).

/** More rows than this fold to the first three + "N more". The oldest is row 1,
 *  so it is never the one hidden. */
const FOLD_OVER = 4;
const FOLD_TO = 3;

export function InstallmentTargetBox({ target, isVoided }: {
  target: InstallmentTarget | null | undefined;
  isVoided: boolean;
}) {
  const { t, i18n } = useTranslation();
  useDateCalendar(); // re-render when the user switches calendar
  const [expanded, setExpanded] = useState(false);
  const v = toTargetView(target, isVoided);
  if (v.kind === 'HIDDEN') return null;

  // 'YYYY-MM-DD' parses as UTC midnight, but formatDateTime prints in
  // Asia/Bangkok (UTC+7), which is the same calendar day — the sheet's
  // "never new Date('YYYY-MM-DD')" worry is a local-zone one. Same as every
  // `<DateTime value={due_date} showTime={false} />` in the app.
  const ymd = (s: string) => formatDateTime(s, i18n.language, false);
  // A voided slip is history: the whole box goes grey, no red/green/orange.
  const timingCls = (code: TimingCode, inTable: boolean) => {
    if (v.voided) return '';
    if (code === 'LATE') return 'text-danger-fg font-medium';
    return inTable ? '' : 'text-success-fg';
  };
  const partialCls = v.voided ? '' : 'text-warning-fg';
  const box = `rounded-md border border-line bg-surface px-3 py-2 text-sm space-y-2 ${v.voided ? 'text-subtle' : ''}`;

  if (v.kind === 'NO_INSTALLMENT') {
    const msg = v.isPreview
      ? `${t('paymentSubmissions.target.headPreviewShort')} ${v.creditAmount > 0
        ? t('paymentSubmissions.target.noInstallmentPreviewCredit', { amount: fmtCurrency(v.creditAmount) })
        : t('paymentSubmissions.target.noInstallmentPreview')}`
      : v.creditAmount > 0
        ? t('paymentSubmissions.target.noInstallmentActualCredit', { amount: fmtCurrency(v.creditAmount) })
        : t('paymentSubmissions.target.noInstallmentActual');
    return (
      <div className={box} data-testid="slip-installment-target" data-kind="NO_INSTALLMENT">
        <div className={partialCls}>{msg}</div>
        {v.otherPendingSlips > 0 && <OtherPending count={v.otherPendingSlips} />}
      </div>
    );
  }

  const head = (
    <span className="text-subtle">
      {t(v.isPreview ? 'paymentSubmissions.target.headPreview' : 'paymentSubmissions.target.headActual')}
    </span>
  );
  const voidedTag = v.voided ? <span> {t('paymentSubmissions.target.voided')}</span> : null;

  // "partial 120 of 1,403" — PREVIEW knows what was still owed; ACTUAL only the
  // installment's full amount.
  const partialText = (r: TargetRow) => r.outstanding != null
    ? t('paymentSubmissions.target.partialOfOutstanding', { applied: fmtCurrency(r.applied), outstanding: fmtCurrency(r.outstanding) })
    : t('paymentSubmissions.target.partialOfDue', { applied: fmtCurrency(r.applied), due: fmtCurrency(r.due_amount) });
  const appliedText = (r: TargetRow) => {
    if (!r.showPartial) return fmtCurrency(r.applied);
    return r.outstanding != null
      ? t('paymentSubmissions.target.appliedOfOutstanding', { applied: fmtCurrency(r.applied), outstanding: fmtCurrency(r.outstanding) })
      : t('paymentSubmissions.target.appliedOfDue', { applied: fmtCurrency(r.applied), due: fmtCurrency(r.due_amount) });
  };

  let body: React.ReactNode;
  if (v.kind === 'SINGLE') {
    const r = v.rows[0];
    body = (
      <div className="leading-relaxed">
        {head}{' '}
        <span className="font-medium">{t('paymentSubmissions.target.installmentNo', { no: r.pay_no })}</span>
        {' · '}{t('paymentSubmissions.target.dueOn', { date: ymd(r.due_date) })}
        {' · '}<span className={timingCls(r.timing_code, false)}>{timingText(t, r.timing_code, r.days)}</span>
        {r.showPartial && <>{' · '}<span className={partialCls}>{partialText(r)}</span></>}
        {voidedTag}
      </div>
    );
  } else {
    const folded = v.count > FOLD_OVER && !expanded;
    const rows = folded ? v.rows.slice(0, FOLD_TO) : v.rows;
    body = (
      <>
        <div className="leading-relaxed">
          {head}{' '}
          <span className="font-medium">
            {t('paymentSubmissions.target.multiHead', { count: v.count, first: v.firstPayNo, last: v.lastPayNo })}
          </span>
          {' · '}
          <span className={timingCls(v.headTiming, false)}>
            {t(`paymentSubmissions.target.oldest_${v.headTiming}`, { count: v.headDays })}
          </span>
          {voidedTag}
        </div>
        <table className="w-full text-xs tabular-nums">
          <thead>
            <tr className="text-subtle text-left">
              <th className="font-normal pb-1.5 pr-2">{t('paymentSubmissions.target.colInstallment')}</th>
              <th className="font-normal pb-1.5 pr-2">{t('paymentSubmissions.target.colDue')}</th>
              <th className="font-normal pb-1.5 pr-2 text-right">{t('paymentSubmissions.target.colApplied')}</th>
              {!v.voided && <th className="font-normal pb-1.5 pr-2">{t('paymentSubmissions.target.colResult')}</th>}
              <th className="font-normal pb-1.5">{t('paymentSubmissions.target.colTiming')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.pay_no} className="border-t border-line" data-pay-no={r.pay_no}>
                <td className="py-1.5 pr-2">{r.pay_no}</td>
                <td className="py-1.5 pr-2 whitespace-nowrap">{ymd(r.due_date)}</td>
                <td className="py-1.5 pr-2 text-right">{appliedText(r)}</td>
                {!v.voided && (
                  <td className={`py-1.5 pr-2 whitespace-nowrap ${r.showPartial ? partialCls : ''}`}>
                    {t(r.showPartial ? 'paymentSubmissions.target.partial' : 'paymentSubmissions.target.closes')}
                  </td>
                )}
                <td className={`py-1.5 ${timingCls(r.timing_code, true)}`}>{timingText(t, r.timing_code, r.days)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {/* The fold is the table's last row: a line above like every row, the
         *  control centred under the columns it opens. */}
        {v.count > FOLD_OVER && (
          <div className="border-t border-line pt-1 -mt-1 flex justify-center">
            <Button
              variant="ghost"
              size="xs"
              endIcon={expanded ? <ChevronUp /> : <ChevronDown />}
              onClick={() => setExpanded((x) => !x)}
              data-testid="slip-installment-target-more"
            >
              {expanded
                ? t('paymentSubmissions.target.lessRows')
                : t('paymentSubmissions.target.moreRows', { count: v.count - FOLD_TO })}
            </Button>
          </div>
        )}
      </>
    );
  }

  return (
    <div className={box} data-testid="slip-installment-target" data-kind={v.kind}>
      {body}
      {v.creditAmount > 0 && (
        <div className="text-xs">{t('paymentSubmissions.target.credit', { amount: fmtCurrency(v.creditAmount) })}</div>
      )}
      {v.otherPendingSlips > 0 && <OtherPending count={v.otherPendingSlips} />}
      {v.basisNote !== 'NONE' && (
        <div className="text-xs text-subtle">
          {t(`paymentSubmissions.target.basis_${v.basisNote}`, { date: ymd(v.basisDate) })}
        </div>
      )}
    </div>
  );
}

function OtherPending({ count }: { count: number }) {
  const { t } = useTranslation();
  // A sentence, so it must wrap — the alert the card's other warnings use, not
  // IconText (nowrap).
  return (
    <div className="alert alert-warning" data-testid="slip-installment-target-other">
      <AlertTriangle size={16} className="shrink-0" />
      <div className="alert-description text-xs">{t('paymentSubmissions.target.otherPending', { count })}</div>
    </div>
  );
}
