// Run: node src/lib/thaiAddressSearch.test.ts   (Node 23+ strips the types itself)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchThaiAddress, checkAddressFit, knownPostalCodes, normalizeThai, isWholeMatch, matchRanges, type ThaiAddressRow } from './thaiAddressSearch.ts';

let code = 1;
const row = (postal_code: string, sub_district: string, district: string, province: string): ThaiAddressRow =>
  ({ postal_code, sub_district, district, province, subdistrict_code: code++ });

const rows: ThaiAddressRow[] = [
  row('10200', 'วัดราชบพิธ', 'พระนคร', 'กรุงเทพมหานคร'),
  row('10200', 'พระบรมมหาราชวัง', 'พระนคร', 'กรุงเทพมหานคร'),
  row('82120', 'ท้ายเหมือง', 'ท้ายเหมือง', 'พังงา'),
  row('82210', 'ลำแก่น', 'ท้ายเหมือง', 'พังงา'),
  row('82000', 'ตากแดด', 'เมืองพังงา', 'พังงา'),
  row('90180', 'กำแพงเพชร', 'รัตภูมิ', 'สงขลา'),
  row('15140', 'หนองบัว', 'พัฒนานิคม', 'ลพบุรี'),
  row('41000', 'หนองบัว', 'เมืองอุดรธานี', 'อุดรธานี'),
  row('41000', 'หนองบัวบาน', 'เมืองอุดรธานี', 'อุดรธานี'),
];

const names = (q: string) => searchThaiAddress(rows, q).rows.map(r => r.sub_district);

test('postal code lists its sub-districts', () => {
  assert.deepEqual(names('10200'), ['วัดราชบพิธ', 'พระบรมมหาราชวัง']);
  assert.deepEqual(names('822'), ['ลำแก่น']);
});

test('name, with or without a prefix', () => {
  assert.deepEqual(names('ลำแก่น'), ['ลำแก่น']);
  assert.deepEqual(names('ต.ลำแก่น'), ['ลำแก่น']);
});

test('exact sub-district first, then a second word narrows', () => {
  assert.equal(names('หนองบัว')[0], 'หนองบัว');
  assert.deepEqual(names('หนองบัว อุดร'), ['หนองบัว', 'หนองบัวบาน']);
});

test('district name brings its sub-districts; เมือง prefix optional', () => {
  assert.deepEqual(names('ท้ายเหมือง'), ['ท้ายเหมือง', 'ลำแก่น']);
  assert.equal(names('พังงา')[0], 'ตากแดด');
});

test('name and code together', () => {
  assert.deepEqual(names('ลำแก่น 822'), ['ลำแก่น']);
  assert.deepEqual(names('ลำแก่น 10'), []);
});

test('เ+เ typed for แ still finds it', () => {
  assert.deepEqual(names('กำเเพงเพชร'), ['กำแพงเพชร']);
  assert.equal(normalizeThai('สำนักเเต้ว'), 'สำนักแต้ว');
});

test('a name one letter off is offered as near', () => {
  const hits = searchThaiAddress(rows, 'ท้ายเมือง');
  assert.equal(hits.near, true);
  assert.ok(hits.rows.some(r => r.district === 'ท้ายเหมือง'));
});

test('one Thai letter waits', () => {
  assert.deepEqual(names('ล'), []);
});

test('known codes of a sub-district', () => {
  assert.deepEqual(knownPostalCodes(rows, { sub_district: 'ลำแก่น', district: 'ท้ายเหมือง', province: 'พังงา' }), ['82210']);
});

test('whole match: every word is a whole name, every number the whole code', () => {
  const lamkaen = rows.find(r => r.sub_district === 'ลำแก่น')!;
  assert.equal(isWholeMatch(lamkaen, 'ลำแก่น'), true);
  assert.equal(isWholeMatch(lamkaen, 'ต.ลำแก่น'), true);
  assert.equal(isWholeMatch(lamkaen, 'ท้ายเหมือง'), true);
  assert.equal(isWholeMatch(lamkaen, 'ลำแก่น 82210'), true);
  assert.equal(isWholeMatch(lamkaen, 'ลำ'), false);
  assert.equal(isWholeMatch(lamkaen, 'ลำแก่น 822'), false);
});

test('match ranges mark every typed word in a name', () => {
  assert.deepEqual(matchRanges('ลำแก่น', 'ลำแก่น'), [[0, 6]]);
  assert.deepEqual(matchRanges('ลำแก่น', 'ลำ'), [[0, 2]]);
  assert.deepEqual(matchRanges('หนองบัว', 'หนองบัว อุดร'), [[0, 7]]);
  assert.deepEqual(matchRanges('อุดรธานี', 'หนองบัว อุดร'), [[0, 4]]);
  assert.deepEqual(matchRanges('ลำแก่น', 'ลำแก่น 82210'), [[0, 6]]);
  assert.deepEqual(matchRanges('กำแพงเพชร', 'กำเเพง'), [[0, 5]]);
  assert.deepEqual(matchRanges('พังงา', ''), []);
});

test('a word a letter off marks the letters that line up', () => {
  assert.deepEqual(matchRanges('หนองบัว', 'หนอบัว'), [[0, 3], [4, 7]]);
  assert.deepEqual(matchRanges('ท้ายเหมือง', 'ท้ายเมือง'), [[0, 5], [6, 10]]);
  assert.deepEqual(matchRanges('พังงา', 'หนอบัว'), []);
});

test('a sub-district with two codes lists its main code first (mig 1952a pairs)', () => {
  const pairs: ThaiAddressRow[] = [
    { postal_code: '82120', sub_district: 'ลำแก่น', district: 'ท้ายเหมือง', province: 'พังงา', subdistrict_code: 820806, is_primary: false, postal_detail: 'หมู่/พื้นที่ที่เหลือของตำบล' },
    { postal_code: '82210', sub_district: 'ลำแก่น', district: 'ท้ายเหมือง', province: 'พังงา', subdistrict_code: 820806, is_primary: true, postal_detail: 'ม.1 - 3, 5 - 6' },
  ];
  assert.deepEqual(searchThaiAddress(pairs, 'ลำแก่น').rows.map(r => r.postal_code), ['82210', '82120']);
  assert.deepEqual(searchThaiAddress(pairs, 'ลำแก่น 821').rows.map(r => r.postal_code), ['82120']);
});

test('address fit: the field that is off is the one marked (Ton 12-12 cases, real DEV rows)', () => {
  const twv: ThaiAddressRow[] = [
    row('10170', 'ทวีวัฒนา', 'ทวีวัฒนา', 'กรุงเทพมหานคร'),
    row('10170', 'ศาลาธรรมสพน์', 'ทวีวัฒนา', 'กรุงเทพมหานคร'),
    row('11150', 'ทวีวัฒนา', 'ไทรน้อย', 'นนทบุรี'),
    row('10160', 'บางแค', 'บางแค', 'กรุงเทพมหานคร'),
    row('11000', 'บางกระสอ', 'เมืองนนทบุรี', 'นนทบุรี'),
  ];
  const base = { sub_district: 'ทวีวัฒนา', district: 'ทวีวัฒนา', province: 'กรุงเทพมหานคร', postal_code: '10170' };
  const fit = (over: Partial<typeof base>) => checkAddressFit(twv, { ...base, ...over });
  const ok = { ok: true, suggest: null };
  const off = (suggest: string | null) => ({ ok: false, suggest });

  assert.deepEqual(fit({}), { sub_district: ok, district: ok, province: ok, postal_code: ok });
  // 1. sub-district: another real one of the same district → all ok; a typo → its fix; unknown → no guess
  assert.deepEqual(fit({ sub_district: 'ศาลาธรรมสพน์' }), { sub_district: ok, district: ok, province: ok, postal_code: ok });
  assert.deepEqual(fit({ sub_district: 'ทวีวัฒา' }), { sub_district: off('ทวีวัฒนา'), district: ok, province: ok, postal_code: ok });
  assert.deepEqual(fit({ sub_district: 'ตำบลทดสอบไม่มีจริง' }), { sub_district: off(null), district: ok, province: ok, postal_code: ok });
  // 2-4. one other field changed → only it is marked, pointed back
  assert.deepEqual(fit({ district: 'บางแค' }), { sub_district: ok, district: off('ทวีวัฒนา'), province: ok, postal_code: ok });
  assert.deepEqual(fit({ province: 'นนทบุรี' }), { sub_district: ok, district: ok, province: off('กรุงเทพมหานคร'), postal_code: ok });
  assert.deepEqual(fit({ postal_code: '10110' }), { sub_district: ok, district: ok, province: ok, postal_code: off('10170') });
  // 5. two changed: to another real place → the postal code is what no longer fits
  assert.deepEqual(fit({ district: 'ไทรน้อย', province: 'นนทบุรี' }), { sub_district: ok, district: ok, province: ok, postal_code: off('11150') });
  //    to nothing real → two addresses tie; only the sub-district agrees with both; no guesses
  assert.deepEqual(fit({ district: 'บางแค', province: 'นนทบุรี' }), { sub_district: ok, district: off(null), province: off(null), postal_code: off(null) });
  // a prefix or a missing เมือง counts for finding the address, and gets its exact form back
  assert.deepEqual(fit({ province: 'จ.กรุงเทพมหานคร' }).province, off('กรุงเทพมหานคร'));
  assert.deepEqual(checkAddressFit(twv, { sub_district: 'บางกระสอ', district: 'นนทบุรี', province: 'นนทบุรี', postal_code: '11000' }).district, off('เมืองนนทบุรี'));
  // empty fields are not checked
  assert.deepEqual(checkAddressFit(twv, { sub_district: '', district: '', province: '', postal_code: '' }), { sub_district: null, district: null, province: null, postal_code: null });
});
