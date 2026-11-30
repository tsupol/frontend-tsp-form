/*
 * Thai name text from the ID-card scan. Pure string code (no Tesseract / DOM)
 * so it can be unit-tested on its own: `node src/lib/ocr/thaiName.test.ts`.
 * Work order: nnf UI_FEEDBACK/2026-11-30_BUG_id_card_scan_splits_sara_am.md
 *
 * Code points are written as \u escapes on purpose: the split and the joined
 * sara am look identical on screen, so a pasted Thai character can't be checked
 * by eye.
 */

/**
 * The Tesseract `tha` model has no unit for U+0E33 (sara am), so it reads sara
 * am as U+0E4D (nikhahit) + U+0E32 (sara aa). It looks the same, but a search or
 * name comparison treats it as a different name. Join it back, keeping a tone
 * mark (U+0E48-U+0E4B) in front of the vowel whether it came before or between.
 * A plain U+0E32 with no U+0E4D is left alone.
 *
 * Not `normalize()`: NFC does not join these two, and NFKC splits a correct U+0E33.
 * Not a guess either: when the scan drops U+0E4D altogether (a tone mark + sara aa)
 * this leaves it — staff fix that by eye (work order §5).
 */
export function fixSaraAm(s: string): string {
  return s.replace(/([\u0E48-\u0E4B]?)\u0E4D([\u0E48-\u0E4B]?)\u0E32/g, '$1$2\u0E33');
}

/*
 * Prefix matching for the scanned name line.
 *
 * The card prints one of a few prefixes, always first on the line: นาย, นาง,
 * น.ส., ด.ช., ด.ญ. (older cards spell out นางสาว / เด็กชาย / เด็กหญิง). OCR
 * garbles the dotted ones because the dots come back as small marks (or vanish),
 * so compare consonant skeletons instead of exact text: vowels, tone marks and
 * dots are what OCR gets wrong, consonants are what it mostly keeps.
 *
 * Guards against eating a real first name:
 *  - only the first token, or the first two joined (OCR splits "นา ย"), is tried;
 *  - the skeleton must match exactly;
 *  - at least two tokens (first + last name) must remain after the prefix.
 */
const CARD_PREFIXES: { forms: string[]; value: string }[] = [
  { forms: ['\u0E19\u0E32\u0E22'], value: '\u0E19\u0E32\u0E22' },                                  // นาย
  { forms: ['\u0E19\u0E32\u0E07'], value: '\u0E19\u0E32\u0E07' },                                  // นาง
  { forms: ['\u0E19\u0E32\u0E07\u0E2A\u0E32\u0E27', '\u0E19.\u0E2A.'], value: '\u0E19\u0E32\u0E07\u0E2A\u0E32\u0E27' }, // นางสาว / น.ส.
  { forms: ['\u0E40\u0E14\u0E47\u0E01\u0E0A\u0E32\u0E22', '\u0E14.\u0E0A.'], value: '\u0E40\u0E14\u0E47\u0E01\u0E0A\u0E32\u0E22' }, // เด็กชาย / ด.ช.
  { forms: ['\u0E40\u0E14\u0E47\u0E01\u0E2B\u0E0D\u0E34\u0E07', '\u0E14.\u0E0D.'], value: '\u0E40\u0E14\u0E47\u0E01\u0E2B\u0E0D\u0E34\u0E07' }, // เด็กหญิง / ด.ญ.
];

/** Consonants only (ก–ฮ): what OCR keeps when it garbles vowels, marks and dots. */
const skeleton = (s: string) => s.replace(/[^\u0E01-\u0E2E]/g, '');

const SKELETON_TO_PREFIX = new Map<string, string>();
for (const p of CARD_PREFIXES) for (const f of p.forms) SKELETON_TO_PREFIX.set(skeleton(f), p.value);

/** Thai orthography: no syllable starts with a following vowel, a tone mark or
 *  a sign (ะ ั า ำ ิ–ฺ ๅ ๆ ็–๎ ฯ), so such characters at the start of the line
 *  are OCR noise from the card border or the label before the name. */
const stripNonInitial = (s: string) => s.replace(/^[\s\u0E2F\u0E30-\u0E3A\u0E45-\u0E4E]+/, '');

// Longest first: 'นางสาว' starts with 'นาง', so 'นาง' must not be tried first.
const SPELLED_PREFIXES = CARD_PREFIXES.map((p) => p.value).sort((a, b) => b.length - a.length);

/** Spelled-out prefix at the start of the line, tolerating spaces inside it. */
function exactPrefix(line: string): { prefix: string | null; rest: string } {
  for (const p of SPELLED_PREFIXES) {
    if (line.startsWith(p)) return { prefix: p, rest: line.slice(p.length).trim() };
  }
  const compact = line.replace(/\s+/g, '');
  for (const p of SPELLED_PREFIXES) {
    if (!compact.startsWith(p)) continue;
    // Walk the spaced line until all of the prefix's characters are consumed.
    let cut = 0, seen = 0;
    for (let i = 0; i < line.length && seen < p.length; i++) {
      if (line[i] === ' ') { cut = i + 1; continue; }
      if (line[i] !== p[seen]) return { prefix: null, rest: line };
      seen++; cut = i + 1;
    }
    return { prefix: p, rest: line.slice(cut).trim() };
  }
  return { prefix: null, rest: line };
}

export function splitScannedName(line: string): { prefix: string | null; first: string | null; last: string | null } {
  const tokens = stripNonInitial(line.replace(/\s+/g, ' ').trim()).split(' ').filter(Boolean);
  let prefix: string | null = null;
  let rest = tokens;
  // Try two tokens first so "นาง สาว" beats "นาง"; keep ≥2 tokens for the name.
  for (const k of [2, 1]) {
    if (tokens.length - k < 2) continue;
    const hit = SKELETON_TO_PREFIX.get(skeleton(tokens.slice(0, k).join('')));
    if (hit) { prefix = hit; rest = tokens.slice(k); break; }
  }
  // Fallback = the rule that shipped before: the line starts with a spelled-out
  // prefix, possibly with spaces inside it ("นา ยาริ้ น" → นาย + "าริ้ น").
  // Keeping it means the skeleton match can only add prefixes, never lose one
  // the old parser found (measured on 142 DEV cards, 2026-11-30).
  if (!prefix) {
    const old = exactPrefix(tokens.join(' '));
    if (old.prefix) { prefix = old.prefix; rest = old.rest.split(' ').filter(Boolean); }
  }
  if (rest.length === 0) return { prefix, first: null, last: null };
  if (rest.length === 1) return { prefix, first: rest[0], last: null };
  return { prefix, first: rest.slice(0, -1).join(' '), last: rest[rest.length - 1] };
}

/**
 * Raw OCR text of the name line → the full name and its parts. Sara am is joined
 * BEFORE anything else reads the name, so the scan panel, its copy buttons, the
 * "same as the field" check and the form all get the same corrected value.
 */
export function parseScannedThaiName(raw: string): {
  fullNameTh: string; prefix: string | null; first: string | null; last: string | null;
} | null {
  const name = fixSaraAm(raw.replace(/\s+/g, ' ').trim());
  if (!name) return null;
  return { fullNameTh: name, ...splitScannedName(name) };
}
