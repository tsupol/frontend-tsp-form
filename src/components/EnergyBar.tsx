// หลอดพลัง — how many of the customers in hand were dealt with today, drawn like a game's
// HP blocks (IMPLEMENT 2026-11-20 dunning_energy_bar_1728 / simulation_dunning_energy_1729).
// Used by the dunning queue (counter sign, the "พลังวันนี้" board) and the simulation
// (team card, branch list). The caller passes the backend's figures as they come.
//
// Not tsp-form's ProgressBar: that is one smooth fill; this one is blocks whose number follows
// how many customers are in hand, so 32 people look bigger than 5 (Ton 11-20, design F).
//   - The bar is as wide as its slot (1729: same start, same width in every row).
//   - 1 block = 1 customer up to 25; more customers → always 25 equal blocks, each holding
//     total/25 of them. So the block count only grows with the total (a round 5-per-block made
//     52 people look like 11), and up to 25 the lit blocks can be counted as people (Ton 11-20:
//     a block shared with the list's biggest row made 6 of 11 unreadable).
//   - Inside a block (when it holds several customers), counted in parts (Ton 11-20):
//     solid = the parts already done, faded = the part being worked on, grey = not started.
//     Halves on a thin block, quarters once it is 8 px or wider (a quarter is then 2 px or more;
//     thinner, the screen blends it into a faded block). 3 of 10 → faded half / solid quarter
//     + faded quarter · 5 of 10 → solid half.
//   - Colour = how full: red under ⅓, orange under ⅔, then green (Ohm 11-20). Never purple
//     (= relief). Full = green + a light sweeping across now and then, not a constant pulse.
//   - Paid is a coin count beside the bar, so the colour inside the bar means one thing.

import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { Coins, Zap } from 'lucide-react';
import './energy-bar.css';

const MAX_BLOCKS = 25;
const pct = (x: number) => `${x * 100}%`;

export function EnergyBar({ done, paid, total, dark = false, hideCount = false, className = '' }: {
  done: number;
  paid: number;
  total: number;
  /** On a dark sign (the queue's counter sign). */
  dark?: boolean;
  /** The figures (done/total, paid) are already shown beside the bar (the simulation's team card). */
  hideCount?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const d = Math.max(0, Math.min(done, total));
  const p = Math.max(0, Math.min(paid, d));
  const r = total > 0 ? d / total : 0;
  const full = total > 0 && d >= total;
  const level = full ? 'full' : r < 1 / 3 ? 'low' : r < 2 / 3 ? 'mid' : 'high';
  const n = Math.min(total, MAX_BLOCKS);
  const u = n > 0 ? total / n : 1; // customers per block (1, or more than 1 above 25)
  const label = t('energy.aria', { done: d, total, paid: p });

  return (
    <span className={`eb eb--${level}${dark ? ' eb--dark' : ''} ${className}`} role="meter" aria-valuemin={0} aria-valuemax={total} aria-valuenow={d} aria-label={label}>
      <Zap className="eb-icon" size={12} strokeWidth={2.4} />
      <span className={`eb-track${n > 15 ? ' eb-track--dense' : ''}`}>
        {Array.from({ length: n }, (_, i) => {
          const f = Math.max(0, Math.min(u, d - i * u)) / u;
          // Both steps go down; the CSS uses quarters when the block is wide enough to show them.
          const vars = {
            '--eb-solid2': pct(Math.floor(f * 2) / 2), '--eb-reach2': pct(Math.ceil(f * 2) / 2),
            '--eb-solid4': pct(Math.floor(f * 4) / 4), '--eb-reach4': pct(Math.ceil(f * 4) / 4),
          } as CSSProperties;
          return <i key={i} className="eb-b" style={vars}><b /></i>;
        })}
      </span>
      {!hideCount && (
        <>
          <span className="eb-num"><b>{d}</b>/{total}</span>
          {/* Kept in place at 0 (hidden), so bars in a list end at the same x. */}
          <span className={`eb-coin${p ? '' : ' eb-coin--none'}`}><Coins size={12} />{p}</span>
        </>
      )}
    </span>
  );
}
