// Find a Thai sub-district row by anything the staff types: the sub-district,
// district or province name, the postal code, or several of them separated by
// spaces ("หนองบัว อุดร", "ลำแก่น 82120"). Runs in the browser over the whole
// v_postal_lookup list (≈7.4k rows, loaded once), so every keystroke answers at
// once without a request.
//
// Work order 2026-12-11 address_postcode_free_tambon_search, option A (Ton):
//   - one box instead of a code list plus a separate name search;
//   - typing mistakes still find the row: เ+เ is read as แ, a split sara am is
//     joined, and a name one or two letters off is offered as "near" when
//     nothing matches exactly (ท้ายเมือง → ท้ายเหมือง).

import { fixSaraAm } from './ocr/thaiName.ts';

export interface ThaiAddressRow {
  postal_code: string;
  sub_district: string;
  district: string;
  province: string;
  subdistrict_code: number;
  /** mig 1952a: one row per (sub-district, postal code) pair; true = the
   *  sub-district's main code (one per sub-district). */
  is_primary?: boolean;
  /** The part of the sub-district this code serves, as the post office puts it
   *  ("ม.1 - 3, 5 - 6", "ทั้งตำบล"); null = no word on it. Up to ~230 letters. */
  postal_detail?: string | null;
}

export interface ThaiAddressHits {
  rows: ThaiAddressRow[];
  /** No row matched exactly; these are names one or two letters off. */
  near: boolean;
}

const PREFIX = /^(ต\.|ตำบล|แขวง|อ\.|อำเภอ|เขต|จ\.|จังหวัด)/;

export function normalizeThai(s: string): string {
  return fixSaraAm(s.normalize('NFC'))
    .replace(/[​-‍﻿]/g, '')
    .replace(/เเ/g, 'แ') // เ+เ typed for แ
    .replace(/\s+/g, ' ')
    .trim();
}

export function searchTokens(q: string): string[] {
  return normalizeThai(q).split(' ').map(w => w.replace(PREFIX, '')).filter(Boolean);
}

/** postal_detail worth showing: "ทั้งตำบล" says nothing a staff member needs. */
export const shownPostalDetail = (d: string | null | undefined) => (d && d !== 'ทั้งตำบล' ? d : null);

/** A sub-district's main postal code before its other ones (the BE's order). */
const primaryFirst = (a: ThaiAddressRow, b: ThaiAddressRow) => Number(b.is_primary ?? false) - Number(a.is_primary ?? false);

const isDigits = (s: string) => /^\d+$/.test(s);
const hay = (r: ThaiAddressRow) => `${r.sub_district} ${r.district} ${r.province}`;
const tokenHits = (r: ThaiAddressRow, tok: string) => (isDigits(tok) ? r.postal_code.startsWith(tok) : hay(r).includes(tok));

/** Edit distance, cut short: anything more than 2 apart comes back as 3. */
function editDistance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      rowMin = Math.min(rowMin, cur[j]);
    }
    if (rowMin > 2) return 3;
    prev = cur;
  }
  return prev[b.length];
}

/** The district name without its "เมือง" prefix, so "พังงา" ranks อ.เมืองพังงา like an exact district. */
const bareDistrict = (d: string) => d.replace(/^เมือง/, '');

function rank(r: ThaiAddressRow, word: string | undefined): number {
  if (!word) return 0;
  if (r.sub_district === word) return 0;
  if (r.sub_district.startsWith(word)) return 1;
  if (r.district === word || bareDistrict(r.district) === word) return 2;
  if (r.district.startsWith(word)) return 3;
  if (r.sub_district.includes(word)) return 4;
  if (r.district.includes(word)) return 5;
  return 6;
}

export function searchThaiAddress(rows: ThaiAddressRow[], q: string): ThaiAddressHits {
  const toks = searchTokens(q);
  if (toks.length === 0) return { rows: [], near: false };
  const word = toks.find(t => !isDigits(t));
  // One Thai letter matches half the country; wait for the second.
  if (word && word.length < 2 && !toks.some(isDigits)) return { rows: [], near: false };

  const exact = rows
    .filter(r => toks.every(t => tokenHits(r, t)))
    .sort((a, b) => rank(a, word) - rank(b, word) || a.subdistrict_code - b.subdistrict_code || primaryFirst(a, b) || a.postal_code.localeCompare(b.postal_code));
  if (exact.length > 0 || !word || word.length < 3) return { rows: exact, near: false };

  const max = word.length >= 5 ? 2 : 1;
  const others = toks.filter(t => t !== word);
  const near = rows
    .map(r => ({ r, d: Math.min(editDistance(word, r.sub_district), editDistance(word, r.district), editDistance(word, r.province)) }))
    .filter(x => x.d <= max && others.every(t => tokenHits(x.r, t)))
    .sort((a, b) => a.d - b.d || a.r.subdistrict_code - b.r.subdistrict_code || primaryFirst(a.r, b.r))
    .map(x => x.r);
  return { rows: near, near: near.length > 0 };
}

/**
 * Every typed word is a whole name of the row (sub-district, district with or
 * without "เมือง", province) and every typed number is its whole postal code:
 * "ลำแก่น" is whole for ลำแก่น, "ลำ" is only part of it.
 */
export function isWholeMatch(r: ThaiAddressRow, q: string): boolean {
  const toks = searchTokens(q);
  return toks.length > 0 && toks.every(t => (isDigits(t)
    ? r.postal_code === t
    : t === r.sub_district || t === r.district || t === bareDistrict(r.district) || t === r.province));
}

/**
 * A word typed a letter or two off a whole name (the "near" search): the letters of
 * the name that line up with what was typed, by edit-distance alignment, so
 * "หนอบัว" marks หนอ and บัว in หนองบัว and leaves ง out.
 */
function nearRanges(text: string, tok: string): [number, number][] {
  if (tok.length < 3) return [];
  const max = tok.length >= 5 ? 2 : 1;
  const n = tok.length, m = text.length;
  if (Math.abs(n - m) > max) return [];
  const d = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (tok[i - 1] === text[j - 1] ? 0 : 1));
    }
  }
  if (d[n][m] > max) return [];
  const hit: boolean[] = new Array(m).fill(false);
  let i = n, j = m;
  while (i > 0 && j > 0) {
    if (tok[i - 1] === text[j - 1] && d[i][j] === d[i - 1][j - 1]) { hit[j - 1] = true; i--; j--; }
    else if (d[i][j] === d[i - 1][j - 1] + 1) { i--; j--; }
    else if (d[i][j] === d[i][j - 1] + 1) j--;
    else i--;
  }
  const out: [number, number][] = [];
  hit.forEach((h, k) => {
    if (!h) return;
    const last = out[out.length - 1];
    if (last && last[1] === k) last[1] = k + 1; else out.push([k, k + 1]);
  });
  return out;
}

/**
 * Where the typed words sit in a name, as [start, end) ranges merged and sorted,
 * so the screen can mark the part that matched. Numbers are left out: a postal
 * code is compared digit by digit instead.
 */
export function matchRanges(text: string, q: string): [number, number][] {
  const found: [number, number][] = [];
  for (const tok of searchTokens(q)) {
    if (isDigits(tok)) continue;
    let at = text.indexOf(tok);
    if (at < 0) { found.push(...nearRanges(text, tok)); continue; }
    while (at >= 0) { found.push([at, at + tok.length]); at = text.indexOf(tok, at + tok.length); }
  }
  found.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const r of found) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  return merged;
}

export type PlaceField = 'sub_district' | 'district' | 'province' | 'postal_code';
export type PlaceValues = Record<PlaceField, string>;
/** ok: the field agrees with the closest real address. suggest: that address's value
 *  for the field, when it can be told (one address, or one name a letter or two off). */
export interface PlaceFit { ok: boolean; suggest: string | null }
/** null = an empty field, not checked (the form's required rule covers it). */
export type AddressFit = Record<PlaceField, PlaceFit | null>;

const PLACE_FIELDS: PlaceField[] = ['sub_district', 'district', 'province', 'postal_code'];

/**
 * The list's name closest to what was typed: the same name once a prefix (จ. อำเภอ …)
 * and typing slips (เ+เ, split sara am) are taken out, a district without its
 * "เมือง", or a name one letter off (two for 5+ letters). null = nothing near.
 */
function nearestName(names: Iterable<string>, typed: string, district = false): string | null {
  const t = searchTokens(typed).join(' ');
  if (!t) return null;
  const max = t.length >= 5 ? 2 : t.length >= 3 ? 1 : 0;
  let best: string | null = null;
  let bestD = max + 1;
  for (const n of names) {
    if (n === t || (district && bareDistrict(n) === t)) return n;
    if (max === 0) continue;
    const d = editDistance(t, n);
    if (d < bestD) { best = n; bestD = d; }
  }
  return best;
}

/**
 * The four address fields checked together against the list (Ton 12-12). The closest
 * real address is the row that agrees with the most filled fields; a field is ok when
 * every such row has its exact value. So the field that is off is the one marked:
 * changing only the province leaves the other three ok and points the province back,
 * and changing district + province to another real place (ไทรน้อย / นนทบุรี) marks
 * the postal code that no longer fits. When several rows tie and disagree on a field,
 * no value is guessed for it, except a name a letter or two off one of theirs.
 * A typed name counts as agreeing for the search when it differs only by a prefix,
 * a typing slip or a missing "เมือง", but is ok only when exact (so it gets a fix).
 */
export function checkAddressFit(rows: ThaiAddressRow[], typed: PlaceValues): AddressFit {
  const v = Object.fromEntries(PLACE_FIELDS.map(k => [k, (typed[k] ?? '').trim()])) as PlaceValues;
  const filled = PLACE_FIELDS.filter(k => v[k] !== '');
  const out = { sub_district: null, district: null, province: null, postal_code: null } as AddressFit;
  if (filled.length === 0 || rows.length === 0) return out;
  const norm = Object.fromEntries(filled.map(k => [k, k === 'postal_code' ? v[k] : searchTokens(v[k]).join(' ')])) as PlaceValues;
  const agrees = (r: ThaiAddressRow, k: PlaceField) =>
    r[k] === v[k] || r[k] === norm[k] || (k === 'district' && bareDistrict(r.district) === norm[k]);

  let bestScore = -1;
  let best: ThaiAddressRow[] = [];
  for (const r of rows) {
    let score = 0;
    for (const k of filled) if (agrees(r, k)) score++;
    if (score > bestScore) { bestScore = score; best = [r]; } else if (score === bestScore) best.push(r);
  }
  for (const k of filled) {
    const values = new Set(best.map(r => r[k]));
    if (values.size === 1 && values.has(v[k])) { out[k] = { ok: true, suggest: null }; continue; }
    const suggest = values.size === 1
      ? [...values][0]
      : k === 'postal_code' ? null : nearestName([...values].filter(x => x !== v[k]), v[k], k === 'district');
    out[k] = { ok: false, suggest };
  }
  return out;
}

/** Every postal code the list knows for this sub-district (one row per code). */
export function knownPostalCodes(rows: ThaiAddressRow[], a: { sub_district: string; district: string; province: string }): string[] {
  return rows
    .filter(r => r.sub_district === a.sub_district && r.district === a.district && r.province === a.province)
    .map(r => r.postal_code);
}
