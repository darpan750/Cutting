import { editSheet, editPayload } from '../src/edit-sheet.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyRepeat, changeReference, editDraft, repeatDetails } from '../src/repeat.js';
import { previousDesign } from '../src/design-options.js';
import { additionSheet, balanceSizes, upgradeDraft } from '../src/worksheet.js';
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
  return { ...sheet,lot_no:' lot-4640 ',colour:'LYCRA',sort_no:'7113',fit:'WIDE LEG',lay:'3.65',sizes,
    rolls:[a,b],rows:[row(a,9),row(a,5),row(b,17)],
    balances:[{ ...newBalance(a.id), size:'24',pieces:'10',metres:'7',details:'Offcut bundle' }] };
}

test('empty balance columns, legacy draft conversion, custom balance columns and totals',()=>{
  assert.deepEqual(blankSheet(settings).balance_sizes,[]);
  const old = reference();
  delete old.balances[0].counts;
  const sheet = upgradeDraft(old);
  assert.deepEqual(sheet.balance_sizes,['24']);
  assert.equal(sheet.balances[0].counts['24'],'10');
  sheet.balance_sizes.push('XL','42');
  Object.assign(sheet.balances[0].counts,{XL:'2',42:'5'});
  sheet.balances.push({...newBalance(sheet.rolls[1].id),counts:{XL:1},metres:'1'});
  const data = measure(sheet);
  assert.deepEqual(data.balanceBySize,[10,3,5]);
  assert.equal(data.balancePieces,18);
  assert.equal(data.balance,8);
  assert.equal(data.main,226.3);
  const payload=sheetPayload(sheet,settings,true);
  assert.equal(payload.cuts.at(-2).quantities.length,3);
  assert.equal(payload.cuts.at(-2).balance_used,7);
  assert.equal(payload.cuts.at(-1).balance_used,1);
  assert.throws(()=>sheetPayload(sheet,settings,false),/admin/);
  sheet.balances[0].counts.XL='1.2';
  assert.throws(()=>sheetPayload(sheet,settings,true),/whole numbers/);
});

test('layer measurements validate precision, ranges, explicit zero and blank values',()=>{
  const sheet=reference();
  assert.equal(sheetPayload(sheet,settings,true).width_inches,undefined);
  Object.assign(sheet,{shrink_width:'0',shrink_length:'5.25'});
  sheet.rolls[0].width_inches='60.5';
  assert.deepEqual(sheetPayload(sheet,settings,true).rolls.map(r=>r.width_inches),[60.5,undefined]);
  assert.equal(sheetPayload(sheet,settings,true).shrink_width,0);
  for (const patch of [{shrink_width:'100.1'},{shrink_length:'3.555'},{shrink_length:'-2'}])
    assert.throws(()=>sheetPayload({...sheet,...patch},settings,true),/must be between/);
  for (const width of ['0','-1','60.125','10000','invalid']) {
    sheet.rolls[1].width_inches=width;
    assert.throws(()=>sheetPayload(sheet,settings,true),/width for bale 486/);
  }
});

test('old drafts retain the shared width until each bale is edited independently',()=>{
  const old=reference();
  old.width_inches='62';
  for (const roll of old.rolls) delete roll.width_inches;
  const draft=upgradeDraft(old);
  assert.deepEqual(draft.rolls.map(r=>r.width_inches),['62','62']);
  assert.ok(!Object.hasOwn(draft,'width_inches'));
  draft.rolls[1].width_inches='';
  Object.assign(draft,addRoll(draft));
  assert.deepEqual(upgradeDraft(draft).rolls.map(r=>r.width_inches),['62','','']);
});

test('average uses all inward metres and all cut pieces even for balance-only lots',()=>{
  const sheet=blankSheet(settings);
  Object.assign(sheet,addRoll(sheet));
  sheet.rolls[0].metres='80.75';
  sheet.rolls[1].metres='19.25';
  assert.equal(measure(sheet).average,null);
  sheet.balances[0].counts={28:'4',30:'6'};
  assert.equal(measure(sheet).average,10);
  sheet.rows[1].counts={28:'30'};
  sheet.rolls[1].sample='4';
  assert.equal(measure(sheet).average,2.5);
});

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
  assert.equal(data.average,238/289);
  assert.equal(data.average.toFixed(3),'0.824');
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

test('balance sizes are independent of regular columns and do not affect automatic layers', () => {
  const labels = Array.from({ length:15 },(_,i) => String(14 + 2*i));
  const book = { sizes:labels.map(label => ({ label,active:true })) };
  const sheet = blankSheet(book);
  Object.assign(sheet,{ lot_no:'B-2',colour:'LINEN',sizes:['28','30'],lay:'3' });
  Object.assign(sheet.rolls[0],{ bale:'B',metres:'40' });
  sheet.rows[0].counts = { 28:'3',30:'3' };
  assert.deepEqual(balanceSizes(sheet.sizes,book.sizes),labels);
  assert.deepEqual(balanceSizes(['XS','28'],book.sizes),[...labels,'XS']);
  sheet.balances = ['14','42','14'].map(size => ({ ...newBalance(sheet.rolls[0].id),size,pieces:'2',metres:'1' }));
  const out = sheetPayload(sheet,book,false);
  assert.deepEqual(sheet.sizes,['28','30']);
  assert.deepEqual(out.sizes,['28','30','14','42']);
  assert.equal(out.cuts[0].layers,3);
  assert.equal(out.cuts[0].main_used,18);
  assert.equal(measure(sheet).pieces,12);
  assert.equal(measure(sheet).consumed,21);
  sheet.balances[0].size = 'Other';
  assert.throws(() => sheetPayload(sheet,book,true),/Choose a size/);
});

test('old colours are not fabrics and a repeated pair can be changed independently',()=>{
  const old={ lot:{fit:'Wide Leg',belt_type:'ROUND ELASTIC'},colours:[{name:'Blue'}],cuts:[] };
  const details=repeatDetails(old,'first',settings,true,'second');
  assert.equal(details.values.fit,'WIDE LEG');
  assert.equal(details.values.colour,undefined);
  assert.ok(details.notes.some(note=>note.includes('Blue')));
  const draft=blankSheet(settings);
  const next=editDraft(draft,applyRepeat(draft,details,settings).patch);
  assert.equal(next.design_photo_2,'second');
  assert.equal(next.belt_type,'ROUND ELASTIC');
  const edited=editDraft(next,{design_photo_2:'manual'});
  const cleared=editDraft(edited,changeReference(edited,''));
  assert.equal(cleared.design_photo,undefined);
  assert.equal(cleared.design_photo_2,'manual');
  assert.equal(cleared.belt_type,'');
  const custom={colour:'DENIM',fit:'SLIM',belt_type:'DRAWSTRING'};
  const saved=sheetPayload({...reference(),...custom},settings,true);
  for(const key of Object.keys(custom))assert.equal(saved[key],custom[key]);
  assert.throws(()=>sheetPayload({...reference(),colour:'  '},settings,true),/fabric/);
  const shared={...settings,suggestions:{name:['DENIM'],fit:['SLIM']}};
  const repeated=repeatDetails({lot:custom,colours:[{name:'DENIM'}],cuts:[]},null,shared,true);
  for(const key of Object.keys(custom))assert.equal(repeated.values[key],custom[key]);
});

test('repeat lookup fills design fields and regular sizes, preserves edits and undoes stale values', () => {
  const book = { sizes:['14','28','30','42'].map((label,id) => ({ id,active:true,label })) };
  const original = { lot:{ lot_no:'old',sort_no:'23',fit:'Wide Leg',item:'Jeans',style_no:'D-4',
    sheet_size_ids:[1,2,0],lay_multiplier:1,design_photo_id:'a' },colours:[{ name:'NON LYCRA' }],
    cuts:[{ marker_metres:3.5,quantities:[{size_id:1,pieces:7},{size_id:0,balance_pieces:3}] }] };
  original.batches=[{width_inches:59,shrink_width:1}];
  const details = repeatDetails(original,'photo',book,true);
  assert.equal(details.values.width_inches,undefined);
  assert.equal(details.values.shrink_width,'1');
  const draft = { ...blankSheet(book),lot_no:'NEW',fit:'Slim',repeat_lot_no:'old' };
  const result = applyRepeat(draft,details,book);
  assert.deepEqual(result.kept,['fit']);
  const filled = editDraft(draft,result.patch);
  assert.deepEqual(filled.sizes,['28','30']);
  assert.equal(filled.design_photo,'photo');
  assert.equal(filled.sort_no,'23');
  assert.equal(filled.colour,'NON LYCRA');
  assert.equal(filled.fit,'Slim');
  assert.equal(filled.lay,'3.5');
  assert.equal(filled.multiplier,'1');
  assert.equal(filled.lot_no,'NEW');
  assert.equal(filled.cutting_date,draft.cutting_date);
  assert.deepEqual(filled.rows,draft.rows);
  assert.deepEqual(filled.rolls,draft.rolls);
  assert.deepEqual(filled.balances,draft.balances);
  const edited = JSON.parse(JSON.stringify(editDraft(filled,{ colour:'Grey',design_photo:'manual' })));
  const cleared = editDraft(edited,changeReference(edited,''));
  assert.equal(cleared.colour,'Grey');
  assert.equal(cleared.design_photo,'manual');
  assert.equal(cleared.fit,'Slim');
  assert.equal(cleared.lay,'');
  assert.deepEqual(cleared.sizes,draft.sizes);
  const started = editDraft(filled,{ rows:[{ ...draft.rows[0],counts:{ 28:'5' } }] });
  const switched = editDraft(started,changeReference(started,'B'));
  assert.deepEqual(switched.sizes,['28','30']);
  assert.equal(switched.design_photo,undefined);
  assert.equal(switched.rows[0].counts[28],'5');
  assert.equal(repeatDetails(original,null,book,false).values.style_no,'D-4');
  original.colours.push({ name:'Green' });
  original.cuts.push({ marker_metres:4,quantities:[] });
  const mixed = repeatDetails(original,null,book,true);
  assert.equal(mixed.values.lay,undefined);
  assert.equal(mixed.values.colour,undefined);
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

test('legacy fit suggestions leave saved fields intact and never replace an explicit belt',()=>{
  const old = { fit:'STRAIGHT FIT /ROUND',belt_type:'' };
  assert.deepEqual(previousDesign(old),{fit:'STRAIGHT FIT',belt_type:'ROUND ELASTIC'});
  assert.equal(old.belt_type,'');
  assert.equal(previousDesign({...old,belt_type:'FIX BELT'}),null);
  assert.equal(previousDesign({fit:'WIDE LEG/UNKNOWN'}),null);
});

test('saved bales offer outstanding parts without copying old quantities',()=>{
  const record = {lot:{lot_no:'4620'},colours:[],batches:[{id:'a',p_count:2},{id:'b',p_count:2}],
    cuts:[{batch_id:'a',quantities:[{pieces:1,balance_pieces:0}]},{batch_id:'b',quantities:[{pieces:0,balance_pieces:2}]}]};
  const addition = additionSheet(record,settings,false);
  assert.deepEqual(addition.rows.map(r=>r.roll),['a','b','b']);
  assert.equal(measure(addition).pieces,0);
});

test('full edit preserves mixed lays, bale shrinkage, inactive sizes and combined ratio and balance cuts',()=>{
  const book={sizes:[{id:1,label:'26',active:true},{id:2,label:'28',active:false}]};
  const batch={width_inches:55,p_count:1,sample_metres:1,other_metres:0,metres:60};
  const cut={cut_on:'2026-12-22',balance_used:0,waste_metres:0,remarks:'',layers:2,marker_metres:3,main_used:12};
  const record={
    lot:{lot_no:'L-1',cutting_date:'2026-12-22',sheet_size_ids:[1,2],lay_multiplier:2,fit:'STRAIGHT FIT /ROUND'},
    colours:[{id:'c',name:'Black'}],jobwork:[],
    batches:[{...batch,id:'A',batch_no:'1',shrink_width:2},{...batch,id:'B',batch_no:'2',shrink_width:3}],
    cuts:[
      {...cut,id:'x',batch_id:'A',method:'ratio',balance_used:1.1,waste_metres:2,remarks:'mixed',
        quantities:[{size_id:1,pieces:4,ratio:2,balance_pieces:0},{size_id:2,pieces:2,ratio:1,balance_pieces:3}]},
      {...cut,id:'y',batch_id:'B',method:'actual',marker_metres:4,main_used:13,
        quantities:[{size_id:1,pieces:2,ratio:0,balance_pieces:0}]}]};
  const edit=editSheet(record,book);
  assert.equal(edit.mixedLay,true);
  assert.equal(edit.shrink_width_varies,true);
  assert.equal(measure(edit).pieces,11);
  assert.equal(measure(edit).remaining,89.9);
  const payload=editPayload(edit,record,book,false);
  assert.equal(payload.cuts.length,2);
  assert.equal(payload.cuts[0].method,'ratio');
  assert.equal(payload.cuts[0].remarks,'mixed');
  assert.equal(payload.cuts[0].quantities[1].balance_pieces,3);
  assert.equal(payload.cuts[1].main_used,13);
  assert.deepEqual(payload.cuts.map(c=>c.marker_metres),[3,4]);
  assert.deepEqual(payload.rolls.map(r=>r.shrink_width),[2,3]);
  assert.ok(!('fabric_name' in payload.details));
  assert.equal(payload.details.fit,record.lot.fit);
});
