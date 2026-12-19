import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blankSheet, includeSizes, lotSizes, measure, newBalance, newRoll, newRow, sheetPayload } from '../src/worksheet.js';

const sizes = ['24','26','28','30','32','34','36','38','40'];
const settings = { sizes:sizes.slice(2).map(label => ({ label, active:true })) };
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
  assert.deepEqual(data.bySize,Array(9).fill(31));
  const payload = sheetPayload(sheet,settings,true);
  assert.equal(payload.lot,'LOT-4640');
  assert.equal(payload.cuts.length,4);
  assert.equal(payload.cuts.at(-1).remarks,'Offcut bundle');
  assert.deepEqual(payload.cuts.at(-1).quantities,[{ size:'24',pieces:0,balance_pieces:10 }]);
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
