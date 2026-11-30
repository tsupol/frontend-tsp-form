// Run: node src/lib/ocr/thaiName.test.ts   (Node 23+ strips the types itself)
// Cases from nnf UI_FEEDBACK/2026-11-30_BUG_id_card_scan_splits_sara_am.md §4 + §6.
// \u escapes only — the split and joined sara am look identical on screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixSaraAm, parseScannedThaiName, splitScannedName } from './thaiName.ts';

const cases: [string, string, string][] = [
  ['join',               '\u0E01\u0E4D\u0E32\u0E1E\u0E25', '\u0E01\u0E33\u0E1E\u0E25'],
  ['join twice',         '\u0E01\u0E4D\u0E32 \u0E2D\u0E4D\u0E32', '\u0E01\u0E33 \u0E2D\u0E33'],
  ['tone before',        '\u0E19\u0E49\u0E4D\u0E32', '\u0E19\u0E49\u0E33'],
  ['tone between',       '\u0E19\u0E4D\u0E49\u0E32', '\u0E19\u0E49\u0E33'],
  ['plain sara aa',      '\u0E04\u0E32', '\u0E04\u0E32'],
  ['tone + sara aa',     '\u0E04\u0E49\u0E32', '\u0E04\u0E49\u0E32'],
  ['correct sara am',    '\u0E04\u0E33', '\u0E04\u0E33'],
  ['correct tone + am',  '\u0E19\u0E49\u0E33', '\u0E19\u0E49\u0E33'],
  ['nikhahit alone',     '\u0E18\u0E4D', '\u0E18\u0E4D'],
];

for (const [name, input, want] of cases) {
  test(`fixSaraAm: ${name}`, () => assert.equal(fixSaraAm(input), want));
}

test('scanned line: full name, first and last all get U+0E33', () => {
  // "นาย ก(ํา)พล อ(ํา)นวย" as the scan returns it
  const r = parseScannedThaiName('\u0E19\u0E32\u0E22 \u0E01\u0E4D\u0E32\u0E1E\u0E25 \u0E2D\u0E4D\u0E32\u0E19\u0E27\u0E22');
  assert.ok(r);
  for (const v of [r.fullNameTh, r.first, r.last]) {
    assert.ok(v && v.includes('\u0E33'), `missing U+0E33 in ${JSON.stringify(v)}`);
    assert.ok(!v.includes('\u0E4D\u0E32'), `split sara am left in ${JSON.stringify(v)}`);
  }
  assert.equal(r.prefix, '\u0E19\u0E32\u0E22');
  assert.equal(r.first, '\u0E01\u0E33\u0E1E\u0E25');
  assert.equal(r.last, '\u0E2D\u0E33\u0E19\u0E27\u0E22');
});

test('scanned line: a dropped nikhahit is not guessed back', () => {
  // "ค้าคูณ" — the scan lost U+0E4D; must stay as read (staff fix it by eye)
  const r = parseScannedThaiName('\u0E04\u0E49\u0E32\u0E04\u0E39\u0E13');
  assert.equal(r?.fullNameTh, '\u0E04\u0E49\u0E32\u0E04\u0E39\u0E13');
});

test('prefix \u0E19\u0E32\u0E07\u0E2A\u0E32\u0E27 is not cut as \u0E19\u0E32\u0E07', () => {
  const r = parseScannedThaiName('\u0E19\u0E32\u0E07\u0E2A\u0E32\u0E27 \u0E2A\u0E21\u0E2B\u0E0D\u0E34\u0E07 \u0E43\u0E08\u0E14\u0E35');
  assert.equal(r?.prefix, '\u0E19\u0E32\u0E07\u0E2A\u0E32\u0E27');
  assert.equal(r?.first, '\u0E2A\u0E21\u0E2B\u0E0D\u0E34\u0E07');
});

// splitScannedName: card-printed prefixes, compared by consonant skeleton.
const NAI = '\u0E19\u0E32\u0E22', NANG = '\u0E19\u0E32\u0E07', NANGSAO = '\u0E19\u0E32\u0E07\u0E2A\u0E32\u0E27';
const SOMCHAI = '\u0E2A\u0E21\u0E0A\u0E32\u0E22', JAIDEE = '\u0E43\u0E08\u0E14\u0E35';
const prefixCases: [string, string, string | null, string | null, string | null][] = [
  ['nai',                         `${NAI} ${SOMCHAI} ${JAIDEE}`, NAI, SOMCHAI, JAIDEE],
  ['nang',                        `${NANG} ${SOMCHAI} ${JAIDEE}`, NANG, SOMCHAI, JAIDEE],
  ['n.s. with dots',              `\u0E19.\u0E2A. ${SOMCHAI} ${JAIDEE}`, NANGSAO, SOMCHAI, JAIDEE],
  ['n.s. dots lost',              `\u0E19\u0E2A ${SOMCHAI} ${JAIDEE}`, NANGSAO, SOMCHAI, JAIDEE],
  ['nai split by a space',        `\u0E19\u0E32 \u0E22 ${SOMCHAI} ${JAIDEE}`, NAI, SOMCHAI, JAIDEE],
  ['nangsao spelled out',         `${NANGSAO} ${SOMCHAI} ${JAIDEE}`, NANGSAO, SOMCHAI, JAIDEE],
  ['d.ch.',                       `\u0E14.\u0E0A. ${SOMCHAI} ${JAIDEE}`, '\u0E40\u0E14\u0E47\u0E01\u0E0A\u0E32\u0E22', SOMCHAI, JAIDEE],
  ['leading sara a is noise',     `\u0E30 ${NAI} ${SOMCHAI} ${JAIDEE}`, NAI, SOMCHAI, JAIDEE],
  // a first name whose skeleton is นส must not be eaten when only first + last are there
  ['no prefix, 2 tokens kept',    `\u0E19\u0E34\u0E2A\u0E32 ${JAIDEE}`, null, '\u0E19\u0E34\u0E2A\u0E32', JAIDEE],
  // shipped rule kept as fallback: prefix split by a space that runs into the name
  ['nai split into the name',     `\u0E19\u0E32 \u0E22${SOMCHAI} ${JAIDEE}`, NAI, SOMCHAI, JAIDEE],
  ['unknown head kept as name',   `${SOMCHAI} ${JAIDEE}`, null, SOMCHAI, JAIDEE],
];
for (const [name, line, prefix, first, last] of prefixCases) {
  test(`splitScannedName: ${name}`, () => assert.deepEqual(splitScannedName(line), { prefix, first, last }));
}
