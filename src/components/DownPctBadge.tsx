// Down payment as a % of (device price + uplift) — the fund's credit desk reads it at a
// glance (NOTICE 2026-11-09 down_pct_financier_1646). The database works the % out and
// rounds it to 1 decimal; this only formats and draws it. One colour for every value:
// the owner has set no good/bad threshold, so the colour must not suggest one.
// null (an OPERATING contract, a draft not priced yet) draws nothing — no other check.

import { useTranslation } from 'react-i18next';
import { Badge } from 'tsp-form';

/** 23 → "23%" · 20.3 → "20.3%" · null → null (the notice's formatter, verbatim). */
export function formatDownPct(v: number | null | undefined): string | null {
  if (v == null) return null;
  return Number.isInteger(v) ? `${v}%` : `${v.toFixed(1)}%`;
}

/** `chip` = "ดาวน์ 23%" for a list row with no down label of its own; else just "23%".
 *  Always md: lg (as large as the baht, the notice's suggested size §3.2) looked too big
 *  beside the money fields (Ton 2026-12-14). The notice only requires that the % stands
 *  out (③), which the filled info badge does at md too. */
export function DownPctBadge({ value, chip, className }: {
  value: number | null | undefined;
  chip?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const pct = formatDownPct(value);
  if (!pct) return null;
  return (
    <Badge color="info" className={`font-semibold tabular-nums shrink-0 ${className ?? ''}`} data-testid="down-pct">
      {chip ? t('downPct.chip', { pct }) : pct}
    </Badge>
  );
}
