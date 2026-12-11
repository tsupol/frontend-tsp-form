// The one box for a Thai sub-district (work order 2026-12-11
// address_postcode_free_tambon_search, option A chosen by Ton): type the
// sub-district, district, province or postal code — or several, separated by
// spaces — and pick a row; the row fills sub-district, district and province.
//
// - With nothing typed and a 5-digit postal code in the form, it lists that
//   code's sub-districts (the old code → pick path, unchanged).
// - Searching runs in the browser over every row (useThaiAddressRows), so it
//   answers on every keystroke; a name a letter or two off is offered as "near".
// - A sub-district saved before that is not in the list (an older address) is
//   shown as saved and never cleared.
// - REPLY 2026-12-11 (§3, §5; mig 1952a): one row per (sub-district, postal code)
//   pair, its postal_detail (which villages the code serves) under the names. The
//   way to type the names by hand sits outside this box (AddressLocationFields),
//   so a long result list never hides it.

import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Select, type SelectItem } from 'tsp-form';
import { Search } from 'lucide-react';
import { searchThaiAddress, isWholeMatch, matchRanges, shownPostalDetail, type ThaiAddressRow } from '../lib/thaiAddressSearch';

const SHOW = 50;
const MORE = '__more';
const SAVED = '__saved';
const keyOf = (r: ThaiAddressRow) => `${r.subdistrict_code}-${r.postal_code}`;
// Header colour = how well the rows match: green the whole name or code, blue part of
// it, orange only a close name, grey the value held now.
const HEAD_TONE = {
  whole: 'text-success-fg',
  part: 'text-primary-fg',
  near: 'text-warning-fg',
  current: 'text-subtle',
} as const;
type HeadKind = keyof typeof HEAD_TONE;

/** Rows whose code is the form's first, each side keeping its order. */
const codeFirst = (list: ThaiAddressRow[], code: string) =>
  [...list.filter(r => r.postal_code === code), ...list.filter(r => r.postal_code !== code)];

// What matches the input is green (the typed words in a name, the digits that equal the
// postal code in the form), in a muted green (app.css .thai-address-hit); the rest,
// a differing digit included, keeps the row's own colour.
const HIT = 'thai-address-hit';
const MISS = '';

/** A name with the typed words marked. */
function Marked({ text, term }: { text: string; term: string }) {
  const ranges = matchRanges(text, term);
  if (!ranges.length) return <>{text}</>;
  const parts: ReactNode[] = [];
  let at = 0;
  ranges.forEach(([s, e], i) => {
    if (s > at) parts.push(text.slice(at, s));
    parts.push(<span key={i} className={HIT}>{text.slice(s, e)}</span>);
    at = e;
  });
  if (at < text.length) parts.push(text.slice(at));
  return <>{parts}</>;
}

/**
 * A row's postal code, digit by digit, like a diff: against the form's code when it
 * has 5 digits, else against digits typed in the box (a prefix). A code that
 * shares fewer than half its digits with the form's is left plain: scattered green
 * digits on an unrelated code only make it harder to read (Ton).
 */
function CodeDiff({ code, against, term }: { code: string; against: string; term: string }) {
  const typedDigits = term.split(/\s+/).find(w => /^\d+$/.test(w)) ?? '';
  const ref = /^\d{5}$/.test(against) ? against : typedDigits;
  const same = [...code].filter((d, i) => d === ref[i]).length;
  const plain = !ref || (ref === against && same * 2 < code.length);
  if (plain) return <span className="text-sm font-mono shrink-0">{code}</span>;
  return (
    <span className="text-sm font-mono shrink-0">
      {[...code].map((d, i) => (
        <span key={i} className={i < ref.length && d === ref[i] ? HIT : MISS}>{d}</span>
      ))}
    </span>
  );
}

export interface ThaiPlace { sub_district: string; district: string; province: string }

export function ThaiAddressSearch({ rows, loading, failed, postalCode, value, onPick, size, error }: {
  rows: ThaiAddressRow[];
  loading: boolean;
  failed: boolean;
  /** The form's postal code: with nothing typed, its sub-districts are listed. */
  postalCode: string;
  value: ThaiPlace;
  onPick: (row: ThaiAddressRow) => void;
  size?: 'sm';
  error?: boolean;
}) {
  const { t } = useTranslation();
  const [term, setTerm] = useState('');
  const codeReady = /^\d{5}$/.test(postalCode);
  const byKey = useMemo(() => new Map(rows.map(r => [keyOf(r), r])), [rows]);

  const { hits, near } = useMemo(() => {
    if (term.trim() === '') {
      return { hits: codeReady ? rows.filter(r => r.postal_code === postalCode) : [], near: false };
    }
    const h = searchThaiAddress(rows, term);
    return { hits: h.rows, near: h.near };
  }, [rows, term, postalCode, codeReady]);

  // The row the form holds now: same names, the form's code if that row exists.
  const current = useMemo(() => {
    if (!value.sub_district) return null;
    const same = rows.filter(r => r.sub_district === value.sub_district && r.district === value.district && r.province === value.province);
    return same.find(r => r.postal_code === postalCode) ?? same[0] ?? null;
  }, [rows, value, postalCode]);
  const selected = value.sub_district ? (current ? keyOf(current) : SAVED) : null;

  const options = useMemo(() => {
    const opts: SelectItem[] = [];
    const typed = term.trim() !== '';
    // TRIAL until tsp-form's OptionGroup takes a ReactNode label: the label is a node
    // here so each kind can carry its colour; .thai-address-popover gives the band.
    const head = (kind: HeadKind, text: string) =>
      opts.push({ type: 'group', label: <span className={HEAD_TONE[kind]}>{text}</span> as unknown as string });
    // Groups in order, each with its header; the form's code goes first inside each.
    const groups: { kind: HeadKind; text: string; rows: ThaiAddressRow[] }[] = !typed
      ? [{ kind: 'whole', text: t('customer.addressSearchOfCode', { code: postalCode }), rows: hits }]
      : near
        ? [{ kind: 'near', text: t('customer.addressSearchNear'), rows: codeFirst(hits, postalCode) }]
        : [
            { kind: 'whole', text: t('customer.addressSearchTyped'), rows: codeFirst(hits.filter(r => isWholeMatch(r, term)), postalCode) },
            { kind: 'part', text: t('customer.addressSearchPartial'), rows: codeFirst(hits.filter(r => !isWholeMatch(r, term)), postalCode) },
          ];
    let left = SHOW;
    const shown: ThaiAddressRow[] = [];
    for (const g of groups) {
      const take = g.rows.slice(0, left);
      if (take.length) { g.rows = take; shown.push(...take); left -= take.length; } else g.rows = [];
    }
    // The Select shows its value through an option, so the held one is there whenever
    // nothing is typed (the field closed, or the postal code's list); typing hides it.
    const held = typed ? null
      : selected === SAVED ? { value: SAVED, label: value.sub_district }
      : current && !shown.includes(current) ? { value: keyOf(current), label: current.sub_district }
      : null;
    if (held) { head('current', t('customer.addressSearchCurrent')); opts.push(held); }
    for (const g of groups) {
      if (!g.rows.length) continue;
      head(g.kind, g.text);
      g.rows.forEach(r => opts.push({ value: keyOf(r), label: r.sub_district }));
    }
    if (hits.length > SHOW) opts.push({ value: MORE, label: t('customer.addressSearchMore', { count: hits.length - SHOW }), disabled: true });
    return opts;
  }, [hits, near, selected, current, value.sub_district, term, postalCode, t]);

  // Nothing to pick: one line in the dropdown (Select's loading slot) instead of the
  // library's English "No options found." The held option stays in `options` so the
  // field still shows its value.
  const picks = hits.length > 0;
  let message: string | null = null;
  if (failed) message = t('customer.addressSearchFailed');
  else if (loading) message = null; // skeleton
  else if (picks) message = null;
  else if (term.trim() !== '') message = t('customer.addressSearchEmpty');
  else if (codeReady) message = t('customer.addressSearchNoneForCode', { code: postalCode });
  else message = t('customer.addressSearchHint');

  return (
    <Select
      size={size}
      options={options}
      value={selected}
      onChange={(v) => {
        const r = byKey.get(v as string);
        if (r) onPick(r);
      }}
      onSearchChange={setTerm}
      filterOptions={false}
      loading={!picks}
      loadingContent={message !== null ? <div className="select-empty">{message}</div> : undefined}
      startIcon={<Search size={14} />}
      placeholder={codeReady ? t('customer.addressSearchPlaceholderCode', { code: postalCode }) : t('customer.addressSearchPlaceholder')}
      showChevron={false}
      error={error}
      popoverProps={{ maxWidth: '40rem', className: 'thai-address-popover' }}
      renderOption={(o) => {
        if (o.value === MORE) return <span className="text-xs text-subtle">{o.label}</span>;
        const r = byKey.get(o.value);
        if (!r) return <span>{value.sub_district} · {value.district} · {value.province}</span>;
        const detail = shownPostalDetail(r.postal_detail);
        return (
          <span className="flex flex-col w-full min-w-0">
            <span className="flex w-full items-baseline gap-2">
              <span className="flex-1 min-w-0">
                <Marked text={r.sub_district} term={term} /> · <Marked text={r.district} term={term} /> · <Marked text={r.province} term={term} />
              </span>
              <CodeDiff code={r.postal_code} against={postalCode} term={term} />
            </span>
            {/* One line here; the whole text shows under the field once picked. */}
            {detail && <span className="block text-xs text-subtle truncate">{detail}</span>}
          </span>
        );
      }}
    />
  );
}
