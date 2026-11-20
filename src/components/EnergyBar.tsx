// หลอดพลัง — how many of the customers in hand were dealt with today, drawn like a game's
// energy bar (IMPLEMENT 2026-11-20 dunning_energy_bar_1728 / simulation_dunning_energy_1729).
// Used by the dunning queue (counter sign, the "พลังวันนี้" board) and the simulation
// (team card, branch list). The caller passes the backend's figures as they come.
//
// Not tsp-form's ProgressBar: that is one fill of one colour; this one shows the paid part
// apart (gold), one cell per customer when there are few, and glows when full. It belongs to
// the game screens' own look, like their lane signs and counter sign.
//
// Fills from little to a lot during the day (Ohm 11-20): red under ⅓, orange under ⅔,
// then green; full = gold glow + "ครบ!". Never purple (= relief).

import { useTranslation } from 'react-i18next';
import { Zap } from 'lucide-react';
import './energy-bar.css';

/** At most this many customers get one cell each; more → one smooth bar. */
const MAX_CELLS = 24;

export function EnergyBar({ done, paid, total, dark = false, hideCount = false, className = '' }: {
  done: number;
  paid: number;
  total: number;
  /** On a dark sign (the queue's counter sign). */
  dark?: boolean;
  /** The "done/total" figure is already shown beside the bar (the simulation's team card). */
  hideCount?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const d = Math.max(0, Math.min(done, total));
  const p = Math.max(0, Math.min(paid, d));
  const r = total > 0 ? d / total : 0;
  const full = total > 0 && d >= total;
  const level = full ? 'full' : r < 1 / 3 ? 'low' : r < 2 / 3 ? 'mid' : 'high';
  const label = t('energy.aria', { done: d, total, paid: p });

  return (
    <span className={`eb eb--${level}${dark ? ' eb--dark' : ''} ${className}`} role="meter" aria-valuemin={0} aria-valuemax={total} aria-valuenow={d} aria-label={label}>
      <Zap className="eb-icon" size={14} strokeWidth={2.4} />
      <span className={`eb-track${total <= MAX_CELLS ? ' eb-track--cells' : ''}`}>
        {total <= MAX_CELLS
          ? Array.from({ length: total }, (_, i) => (
            <i key={i} className={i < p ? 'eb-paid' : i < d ? 'eb-done' : undefined} />
          ))
          : (
            <>
              <i className="eb-paid" style={{ width: `${(p / total) * 100}%` }} />
              <i className="eb-done" style={{ left: `${(p / total) * 100}%`, width: `${((d - p) / total) * 100}%` }} />
            </>
          )}
        {/* Inside the bar, so a full row is as long as the others in a list. */}
        {full && <b className="eb-full">{t('energy.full')}</b>}
      </span>
      {!hideCount && <span className="eb-num"><b>{d}</b>/{total}</span>}
    </span>
  );
}
