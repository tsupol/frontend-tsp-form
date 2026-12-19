// The yard header's filter chips (companies, shops), sized by how many there are and how wide
// the pane is (Ton 2026-12-19: 16 shops took three rows of tall buttons):
//   all fit on one row  → roomy chips;
//   they don't          → tight chips, over at most `maxRows` rows;
//   still too many      → the rest fold behind "more ▾", and the picked one always stays in view.
// "More" unfolds them in place, not in a popover, and stays that way on the next visit: some
// people want every shop in sight all the time (Ton 2026-12-19).
// Worked out from measured widths (two hidden rails, one per size), not from breakpoints: the
// pane is 604px on an upright iPad and 864px on a 1280 screen, and names differ by company.

import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from 'tsp-form';
import { ChevronDown, ChevronUp } from 'lucide-react';

export interface YardChip {
  id: number | null;
  name: string;
  count?: number;
  /** A dot before the name: the shop's colour in the scene. */
  color?: string;
}

type Size = 'roomy' | 'tight';
const GAP: Record<Size, number> = { roomy: 6, tight: 4 }; // = the column gaps in yard.css

const readOpen = (key: string) => { try { return localStorage.getItem(key) === '1'; } catch { return false; } };
const saveOpen = (key: string, open: boolean) => { try { localStorage.setItem(key, open ? '1' : '0'); } catch { /* private mode */ } };

/** Rows that boxes of these widths wrap onto. */
function rowsOf(widths: number[], inner: number, gap: number) {
  let rows = 1;
  let x = 0;
  for (const w of widths) {
    if (x > 0 && x + gap + w > inner) { rows++; x = 0; }
    x += (x > 0 ? gap : 0) + w;
  }
  return rows;
}

export function YardChips({ chips, value, onPick, label, lead, moreLabel, storeKey, maxRows = 2 }: {
  /** In the order to keep them: the last ones fold first. */
  chips: YardChip[];
  value: number | null;
  onPick: (id: number | null) => void;
  label: string;
  /** Words before the first chip. */
  lead?: string;
  moreLabel: (n: number) => string;
  /** Where this browser remembers that the row is unfolded. */
  storeKey: string;
  maxRows?: number;
}) {
  const { t } = useTranslation();
  const box = useRef<HTMLDivElement>(null);
  const rails = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<{ size: Size; n: number }>({ size: 'roomy', n: chips.length });
  const [open, setOpen] = useState(() => readOpen(storeKey));
  const picked = chips.findIndex(c => c.id === value);
  const total = chips.length;

  useLayoutEffect(() => {
    const el = box.current;
    const hidden = rails.current;
    if (!el || !hidden) return;
    const check = () => {
      const inner = el.clientWidth;
      if (!inner) return;
      // Each rail holds: [lead] chips… more.
      const widths = (i: number) => Array.from(hidden.children[i].children).map(c => c.getBoundingClientRect().width);
      const head = lead ? 1 : 0;
      const decide = (): { size: Size; n: number } => {
        if (rowsOf(widths(0).slice(0, -1), inner, GAP.roomy) <= 1) return { size: 'roomy', n: total };
        const w = widths(1);
        const more = w[w.length - 1];
        if (rowsOf(w.slice(0, -1), inner, GAP.tight) <= maxRows) return { size: 'tight', n: total };
        for (let n = total - 1; n > 0; n--) {
          const shown = w.slice(0, head + n);
          if (picked >= n) shown.push(w[head + picked]);
          if (rowsOf([...shown, more], inner, GAP.tight) <= maxRows) return { size: 'tight', n };
        }
        return { size: 'tight', n: 0 };
      };
      const next = decide();
      setFit(cur => (cur.size === next.size && cur.n === next.n ? cur : next));
    };
    check();
    // The pane's width, and the rails' own: a font arriving, a longer name or a new shop.
    const ro = new ResizeObserver(check);
    ro.observe(el);
    for (const rail of Array.from(hidden.children)) ro.observe(rail);
    return () => ro.disconnect();
  }, [total, picked, lead, maxRows]);

  const dot = (c: YardChip) => (c.color ? <i className="yd-dot" style={{ background: c.color }} /> : undefined);
  // `probe` = the copies in the hidden rails, there only to be measured.
  const chip = (c: YardChip, probe = false) => {
    const on = !probe && c.id === value;
    return (
      <Button key={c.id ?? 'all'} size="xs" className="yd-chip" tabIndex={probe ? -1 : undefined}
        variant={on ? 'solid' : 'outline'} color={on ? 'primary' : 'default'} aria-pressed={probe ? undefined : on}
        startIcon={dot(c)} onClick={() => onPick(c.id)}>
        {c.name}{c.count != null && <b>{c.count}</b>}
      </Button>
    );
  };
  const more = (n: number, probe = false) => (
    <Button size="xs" variant="ghost" className="yd-chip" endIcon={open && !probe ? <ChevronUp /> : <ChevronDown />} tabIndex={probe ? -1 : undefined}
      aria-expanded={probe ? undefined : open} onClick={() => { saveOpen(storeKey, !open); setOpen(!open); }}>
      {open && !probe ? t('repoYard.fewer') : moreLabel(n)}
    </Button>
  );

  const folded = chips.filter((_, i) => i >= fit.n && i !== picked).length;

  return (
    <div ref={box} className={`yd-chips yd-chips--${fit.size}`} role="group" aria-label={label}>
      {lead && <span className="yd-chips-lead">{lead}</span>}
      {chips.filter((_, i) => open || i < fit.n || i === picked).map(c => chip(c))}
      {folded > 0 && more(folded)}
      <div ref={rails} className="yd-rails" aria-hidden>
        {(['roomy', 'tight'] as const).map(size => (
          <div key={size} className={`yd-rail yd-chips--${size}`}>
            {lead && <span className="yd-chips-lead">{lead}</span>}
            {chips.map(c => chip(c, true))}
            {more(total, true)}
          </div>
        ))}
      </div>
    </div>
  );
}
