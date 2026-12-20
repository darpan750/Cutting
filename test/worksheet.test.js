import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addRoll, blankSheet, includeSizes, lotSizes, measure, newBalance, newRoll, newRow, removeRoll, setParts, sheetPayload } from '../src/worksheet.js';

const sizes = ['24','26','28','30','32','34','36','38','40'];
const settings = { sizes:sizes.slice(2).map(label => ({ label, active:true })) };

test('rolls start with one part each and changing Parts inserts only rows for that bale', () => {
  const sheet = blankSheet(settings);
  const first = sheet.rows[0];
  assert.equal(sheet.rolls[0].p,'1');
  assert.equal(first.roll,sheet.rolls[0].id);
  Object.assign(sheet,addRoll(sheet));
  const [a,b] = sheet.rolls;
  const second = sheet.rows[1];
  assert.equal(b.p,'1');
  assert.deepEqual(sheet.rows.map(row => row.roll),[a.id,b.id]);
  Object.assign(sheet,setParts(sheet,a.id,'2'));
  assert.deepEqual(sheet.rows.map(row => row.roll),[a.id,a.id,b.id]);
  assert.deepEqual(sheet.rolls.map(r => r.p),['2','1']);
  assert.equal(sheet.rows[0],first);
  assert.equal(sheet.rows[2],second);
  assert.notEqual(sheet.rows[1].id,first.id);
  sheet.rows[1].counts['28'] = '5';
  Object.assign(sheet,setParts(sheet,a.id,'2'));
  assert.equal(sheet.rows.length,3);
  assert.equal(measure(sheet).pieces,5);
  Object.assign(sheet,setParts(sheet,a.id,'1'));
  assert.equal(sheet.rows[0].counts['28'],'5');
  assert.equal(sheet.rows[1],second);
  Object.assign(sheet,setParts(sheet,b.id,'3'));
  Object.assign(sheet,removeRoll(sheet,b.id));
  assert.deepEqual(sheet.rows.map(row => row.roll),[a.id]);
  assert.equal(measure(sheet).pieces,5);
});

test('part edits never discard entered quantities, layers, metres or balance details', () => {
  const sheet = reference();
  const [a,b] = sheet.rolls;
  const before = structuredClone(sheet);
  for (const invalid of ['','0','-1','1.5','1e8','abc']) assert.throws(() => setParts(sheet,a.id,invalid),/whole/);
  assert.throws(() => setParts(sheet,a.id,'1'),/2 filled rows/);
  assert.deepEqual(sheet,before);
  sheet.rows[1].counts = {};
  for (const field of ['layers','main']) {
    sheet.rows[1][field] = '5';
    assert.throws(() => setParts(sheet,a.id,'1'),/filled/);
    sheet.rows[1][field] = '';
  }
  sheet.rows[0].counts = {};
  assert.throws(() => removeRoll(sheet,a.id),/balance/);
  sheet.balances = [newBalance(a.id)];
  Object.assign(sheet,removeRoll(sheet,a.id));
  assert.deepEqual(sheet.rows.map(r => r.roll),[b.id]);
  assert.equal(sheet.balances[0].roll,b.id);
});

function reference() {
  const sheet = blankSheet(settings);
  const a = { ...newRoll(), bale:'513',metres:'113',p:'2',sample:'2.34' };
  const b = { ...newRoll(), bale:'486',metres:'125',p:'1',other:'2' };
  const row = (r,n) => ({ ...newRow(r.id), counts:Object.fromEntries(sizes.map(s => [s,String(n)])) });
  return { ...sheet,lot_no:' lot-4640 ',colour:'Black',sort_no:'7113',fit:'Wide Leg',lay:'3.65',sizes,
    rolls:[a,b],rows:[row(a,9),row(a,5),row(b,17)],
    balances:[{ ...newBalance(a.id), size:'24',pieces:'10',metres:'7',details:'Offcut bundle' }] };
}

test('reference sheet reconciles samples, regular and balance pieces once, across repeated bales', () => {
  const sheet = reference();
  const data = measure(sheet);
  assert.equal(data.main,226.3);
  assert.equal(data.inward,238);
  assert.equal(data.sample,2.34);
  assert.equal(data.other,2);
  assert.equal(data.balance,7);
  assert.equal(data.mainPieces,279);
  assert.equal(data.balancePieces,10);
  assert.equal(data.pieces,289);
  assert.equal(data.consumed,237.64);
  assert.equal(data.average.toFixed(3),'0.822');
  assert.equal(data.remaining,0.36);
  assert.deepEqual(data.rolls.map(r => [r.used,r.remaining]),[[111.54,1.46],[126.1,-1.1]]);
  assert.deepEqual(data.bySize,Array(9).fill(31));
  const payload = sheetPayload(sheet,settings,true);
  assert.equal(payload.lot,'LOT-4640');
  assert.equal(payload.cuts.length,4);
  assert.equal(payload.cuts.at(-1).remarks,'Offcut bundle');
  assert.deepEqual(payload.cuts.at(-1).quantities,[{ size:'24',pieces:0,balance_pieces:10 }]);
});

test('repeat references allow older paper lots and preserve an optional design photo', () => {
  const draft = reference();
  const old = sheetPayload(draft,settings,true);
  assert.equal(old.repeat_lot_no,'');
  assert.ok(!('design_photo' in old));
  draft.repeat_lot_no = ' ab-124 ';
  draft.design_photo = '/9j/test';
  const next = sheetPayload(draft,settings,true);
  assert.equal(next.repeat_lot_no,'AB-124');
  assert.equal(next.design_photo,draft.design_photo);
  assert.equal(next.lot,'LOT-4640');
  draft.repeat_lot_no = 'lot-4640';
  assert.throws(() => sheetPayload(draft,settings,true),/different repeat/);
});

test('a positive lot net keeps each individual bale shortage and sample deduction visible', () => {
  const sheet = blankSheet(settings);
  const a = { ...newRoll(), bale:'A',metres:'102.4',p:'1' };
  const b = { ...newRoll(), bale:'B',metres:'99.70',sample:'1.41',p:'1' };
  const row = (roll,n) => ({ ...newRow(roll.id),counts:Object.fromEntries(sheet.sizes.map(s => [s,String(n)])) });
  Object.assign(sheet,{ rolls:[a,b],lay:'3.70',rows:[row(a,14),row(b,13)] });
  const result = measure(sheet);
  assert.deepEqual(result.rolls.map(r => [r.main,r.used,r.remaining]),[[103.6,103.6,-1.2],[96.2,97.61,2.09]]);
  assert.equal(result.consumed,201.21);
  assert.equal(result.remaining,0.89);
  sheet.rows[0].main = '102.4';
  sheet.balances = [{ ...newBalance(b.id),size:sheet.sizes[0],pieces:'2',metres:'2.09' }];
  assert.deepEqual(measure(sheet).rolls.map(r => r.remaining),[0,0]);
});

test('custom columns reject duplicates, blanks and inactive sizes and retain catalogue labels', () => {
  const catalogue = [1,2,3,4].map(id => ({id,active:true}));
  assert.deepEqual(lotSizes(catalogue,[3,1],new Map([[1,5],[4,1]])).map(s => s.id),[3,1,4]);
  assert.deepEqual(includeSizes(['28'],' xs, 41 ',[{ label:'XS',active:true }],true),['28','XS','41']);
  assert.throws(() => includeSizes(['XS'],'xs',[],true),/already/);
  assert.throws(() => includeSizes([],'x, ',[],true),/characters/);
  assert.throws(() => includeSizes([],'XS',[{ label:'XS',active:false }],true),/inactive/);
  assert.throws(() => sheetPayload(reference(),settings,false),/admin/);
});

test('unequal quantities need explicit layers or measured metres, and invalid balances cannot save', () => {
  const sheet = reference();
  sheet.rows[0].counts['24'] = '7';
  assert.throws(() => sheetPayload(sheet,settings,true),/layers/);
  sheet.rows[0].layers = '8';
  assert.equal(sheetPayload(sheet,settings,true).cuts[0].main_used,58.4);
  sheet.rows[0].main = '55.555';
  assert.equal(sheetPayload(sheet,settings,true).cuts[0].main_used,55.555);
  sheet.balances[0].pieces = '1.6';
  assert.throws(() => sheetPayload(sheet,settings,true),/whole/);
  sheet.balances[0].pieces = '1';
  sheet.balances[0].size = '';
  assert.throws(() => sheetPayload(sheet,settings,true),/Choose a size/);
  sheet.balances = [];
  sheet.rolls[1].bale = '513';
  assert.throws(() => sheetPayload(sheet,settings,true),/once/);
});
