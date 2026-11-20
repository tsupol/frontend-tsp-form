// กระดาน "พลังวันนี้" of the dunning queue (IMPLEMENT 2026-11-20 dunning_energy_bar_1728 §0.2, §4):
// one energy bar per collector (most done first), tap one = that collector's counter;
// pick a day to see that day's board (bars standing still); 30 days of the counter's
// scope (team or the picked collector) as bars, a day without a row = "no data", never 0.

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, DataTable, InputDatePicker, Tooltip } from 'tsp-form';
import { Keyboard } from 'lucide-react';
import { EnergyBar } from '../../../components/EnergyBar';
import { formatDateTime, makeDatePickerFormat, parseLocalDate, toLocalDateStr } from '../../../lib/format';
import {
  ENERGY_FIRST_DAY, addDays, useDunningEnergy,
  type EnergyCollector, type EnergyCount, type EnergyData,
} from './energyApi';

const pct = (c: EnergyCount) => (c.in_hand > 0 ? c.done / c.in_hand : 0);
const levelOf = (c: EnergyCount) => {
  const r = pct(c);
  return c.in_hand > 0 && c.done >= c.in_hand ? 'full' : r < 1 / 3 ? 'low' : r < 2 / 3 ? 'mid' : 'high';
};

function parseTyped(raw: string): Date | null {
  if (raw.length !== 8) return null;
  const day = parseInt(raw.slice(0, 2), 10);
  const month = parseInt(raw.slice(2, 4), 10);
  let year = parseInt(raw.slice(4, 8), 10);
  if (year > 2400) year -= 543;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(year, month - 1, day);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
  return d;
}

export function EnergyBoard({ range, today, day, onDay, branchId, isOverseer, collectorId, onPickCollector, isMobile }: {
  /** The last 30 days, today included (the same answer the counter sign reads). */
  range: EnergyData | undefined;
  today: string;
  day: string;
  onDay: (day: string) => void;
  branchId: number | null;
  isOverseer: boolean;
  collectorId: number | null;
  onPickCollector: (id: number) => void;
  isMobile: boolean;
}) {
  const { t, i18n } = useTranslation();
  const [typing, setTyping] = useState(false);
  const from30 = addDays(today, -29);
  // A day older than the 30 kept for the chart: asked on its own.
  const older = day < from30;
  const { data: olderData, isFetching: olderLoading } = useDunningEnergy(branchId, day, day, null, older);
  const src = older ? olderData : range;
  const row = src?.days.find(d => d.day === day) ?? null;
  const loading = older ? olderLoading && !olderData : !range;

  const rows = [...(row?.collectors ?? [])].sort((a, b) => pct(b) - pct(a) || b.in_hand - a.in_hand);

  // 30 days oldest → newest, of the counter's scope.
  const chart = Array.from({ length: 30 }, (_, i) => {
    const d = addDays(from30, i);
    const r = range?.days.find(x => x.day === d);
    const c = r ? (collectorId != null ? r.collectors.find(x => x.collector_id === collectorId) ?? null : r.total) : null;
    return { day: d, c: c && c.in_hand > 0 ? c : null };
  });
  const scopeName = collectorId != null
    ? (range?.days[0]?.collectors.find(x => x.collector_id === collectorId)?.name ?? '')
    : t('energy.team');

  return (
    <div className="dq-energy-body">
      <div className="flex items-center gap-2">
        <div className="flex-1 min-w-0">
          <InputDatePicker
            size="sm"
            dateFormat={makeDatePickerFormat(i18n.language)}
            locale={i18n.language}
            calendar="gregorian"
            value={parseLocalDate(day)}
            onChange={(d) => { const s = toLocalDateStr(d); onDay(!s || s > today ? today : s); }}
            endIcon={<Keyboard size={16} />}
            onEndIconClick={() => setTyping(v => !v)}
            typingMode={typing}
            onTypingModeChange={setTyping}
            typingMask="##/##/####"
            typingPlaceholder="DD/MM/YYYY"
            parseTypedDate={parseTyped}
          />
        </div>
        {day !== today && <Button size="sm" variant="outline" onClick={() => onDay(today)}>{t('energy.backToToday')}</Button>}
      </div>

      <div className="dq-energy-chart">
        <div className="text-xs font-medium">{t('energy.chartTitle', { name: scopeName })}</div>
        <div className="dq-energy-bars">
          {chart.map(b => (
            <Tooltip key={b.day} content={(
              <div className="flex flex-col gap-0.5">
                <div className="font-medium">{formatDateTime(b.day, i18n.language, false)}</div>
                <div className="text-xs">{b.c ? t('energy.barTip', { done: b.c.done, total: b.c.in_hand, paid: b.c.paid }) : t('energy.noData')}</div>
              </div>
            )}>
              <button type="button" aria-label={formatDateTime(b.day, i18n.language, false)}
                className={`dq-energy-col${b.day === day ? ' dq-energy-col--on' : ''}${b.c ? '' : ' dq-energy-col--none'}`}
                onClick={() => onDay(b.day)}>
                {b.c && <i className={`dq-energy-fill dq-energy-fill--${levelOf(b.c)}`} style={{ height: `${Math.max(4, pct(b.c) * 100)}%` }} />}
              </button>
            </Tooltip>
          ))}
        </div>
        <div className="dq-energy-axis">
          <span>{formatDateTime(from30, i18n.language, false)}</span>
          <span>{formatDateTime(today, i18n.language, false)}</span>
        </div>
      </div>
      {loading ? (
        <div className="text-sm text-subtle py-4 text-center">{t('common.loading')}</div>
      ) : !row ? (
        <div className="text-sm text-subtle py-4 text-center">
          {day < ENERGY_FIRST_DAY
            ? t('energy.noDataBefore', { date: formatDateTime(ENERGY_FIRST_DAY, i18n.language, false) })
            : t('energy.noData')}
        </div>
      ) : (
        <>
          {/* Everyone together — only when the board holds more than one collector. */}
          {rows.length > 1 && (
            <div className="dq-energy-team">
              <span className="dq-energy-name">{t('energy.team')}</span>
              <EnergyBar done={row.total.done} paid={row.total.paid} total={row.total.in_hand} />
              <small>{t('energy.countLine', { contacted: row.total.contacted, paid: row.total.paid })}</small>
            </div>
          )}
          <DataTable<EnergyCollector>
            data={rows}
            enablePagination={false}
            getRowProps={r => ({ 'data-state': r.original.collector_id === collectorId ? 'selected' : undefined })}
            enableKeyboardNav={isOverseer && !isMobile}
            onRowActivate={r => { if (isOverseer) onPickCollector(r.original.collector_id); }}
            className="panel-datatable dq-energy-table"
            renderRow={r => {
              const c = r.original;
              const body = (
                <>
                  <span className="dq-energy-name">{c.name}</span>
                  <EnergyBar done={c.done} paid={c.paid} total={c.in_hand} />
                  <small>{t('energy.countLine', { contacted: c.contacted, paid: c.paid })}</small>
                </>
              );
              return isOverseer
                ? <button type="button" className="dq-energy-row cursor-pointer" onClick={() => onPickCollector(c.collector_id)}>{body}</button>
                : <div className="dq-energy-row">{body}</div>;
            }}
          />
        </>
      )}

    </div>
  );
}
