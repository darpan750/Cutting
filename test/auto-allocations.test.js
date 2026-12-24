import test from 'node:test';
import assert from 'node:assert/strict';
import { addRoll, blankSheet, measure, newRow, productionPayload, setParts } from '../src/worksheet.js';
import { groupStats, reportTables, quantities, mixRows, splitMetres, validatePlan } from '../src/production.js';
import { roundMetres } from '../src/model.js';

const sizes=['26','28','30','32','34','36','38','40'];
const settings={sizes:sizes.map((label,id)=>({label,id,active:true}))};

test('4621 shares outside fabric across 56 and 195 pieces without changing measured usage',()=>{
  const sheet=blankSheet(settings);
  Object.assign(sheet,{lot_no:'4621',lay:'4.34',colour:'LYCRA',balance_sizes:['26','28','30']});
  for(let i=1;i<=3;i++) Object.assign(sheet,addRoll(sheet));
  sheet.rolls.forEach((r,i)=>Object.assign(r,{bale:['75447','75446','75442','75451'][i],
    metres:i===3?'80':'110',sample:i===2?'1.70':''}));
  Object.assign(sheet,setParts(sheet,sheet.rolls[1].id,2));
  sheet.rows.push(newRow(sheet.rolls[3].id),newRow('MIX'));
  const big=sizes.slice(3),small=sizes.slice(0,3);
  sheet.rows.forEach((r,i)=>{
    r.layers=[12,7,5,12,2,15,1][i];
    r.counts=Object.fromEntries((i===5?small:big).map(k=>[k,r.layers]));
    if(i===5) r.lay='1.99';
  });
  Object.assign(sheet.balances[0],{roll:'MIX',counts:{26:4,28:3,30:4},rateMetres:'0.70'});
  sheet.groups=[{name:'Small',sizes:small,metres:70},{name:'Big',sizes:big,metres:340}];
  const data=measure(sheet);
  assert.deepEqual(data.plan.groups.map(g=>[g.pieces,g.metres,g.avg.toFixed(3)]),[[56,67.4,'1.220'],[195,338.52,'1.752']]);
  const [smallGroup,largeGroup]=data.plan.groups;
  assert.equal(smallGroup.share,4.08/251*56);
  assert.equal(largeGroup.share,4.08/251*195);
  assert.equal(roundMetres(smallGroup.allocated+largeGroup.allocated),410);
  assert.equal(smallGroup.avg,(67.4+4.08/251*56)/56);
  assert.deepEqual([data.plan.outside,data.sample,data.remaining,data.plan.ungrouped],[4.08,1.7,2.38,0]);
  assert.equal(data.average,410/251);
  assert.deepEqual(data.plan.groups.map(g=>[g.mainMetres,g.balanceMetres]),[[59.7,7.7],[338.52,0]]);
  assert.deepEqual(data.plan.groups[0].breakdown.map(s=>[s.main,s.balance,s.mainMetres,s.balanceMetres]),
    [[15,4,19.9,2.8],[15,3,19.9,2.1],[15,4,19.9,2.8]]);
  const mixes=mixRows(data);
  assert.deepEqual(mixes.map(({row})=>splitMetres(row)),[8.68,7.7]);
  assert.ok(mixes.every(({row})=>Object.keys(row.mix).length===4));
  for(const [i,r] of data.rolls.entries()) {
    assert.ok(r.remaining>=0);
    assert.ok(Math.abs(r.remaining-[5.84,5.84,4.14,2.94][i]*2.38/18.76)<0.002);
  }
  const payload=productionPayload(sheet,settings,true);
  assert.deepEqual(payload.groups.map(g=>g.metres),[67.4,338.52]);
  assert.equal(payload.cuts.filter(c=>c.roll==='MIX').length,2);
  sheet.balances[0].rateMetres='1';
  assert.throws(()=>productionPayload(sheet,settings,true),/short by 0.92 m/);
  assert.ok(measure(sheet).rolls.every(r=>r.remaining===0));
});

test('MIX reserves prior and dedicated use, handles a single remaining bale and does not reuse fabric',()=>{
  const sheet=blankSheet(settings);
  Object.assign(sheet,addRoll(sheet));
  const [a,b]=sheet.rolls;
  Object.assign(a,{metres:12,sample:1,other:1,prior:{used:6,waste:1}});
  Object.assign(b,{metres:6});
  Object.assign(sheet.rows[0],{main:2,waste_metres:1,counts:{26:1}});
  Object.assign(sheet.rows[1],{roll:'MIX',main:3,counts:{26:1},mix:{stale:50}});
  Object.assign(sheet.balances[0],{roll:'MIX',rateMetres:0.5,counts:{28:6}});
  sheet.balance_sizes=['28'];
  const data=measure(sheet);
  validatePlan(sheet,data);
  assert.deepEqual(mixRows(data).map(v=>v.row.mix),[{[b.id]:3},{[b.id]:3}]);
  assert.deepEqual(data.rolls.map(r=>r.remaining),[0,0]);
  sheet.balances[0].counts={28:7};
  assert.throws(()=>validatePlan(sheet,measure(sheet)),/short by 0.5/);
});

test('a row spanning groups splits measured metres by pieces and conserves every millimetre',()=>{
  const sheet=blankSheet(settings);
  sheet.rolls[0].metres=10;
  Object.assign(sheet.rows[0],{main:1,counts:{26:1,28:1,30:1}});
  sheet.groups=[{sizes:['26']},{sizes:['28']}];
  const {plan}=measure(sheet);
  assert.deepEqual(plan.groups.map(g=>g.metres),[0.334,0.333]);
  assert.equal(plan.ungrouped,0.333);
  assert.equal(roundMetres(plan.groups.reduce((n,g)=>n+g.metres,plan.ungrouped)),1);
  assert.equal(plan.outside,9);
  assert.deepEqual(plan.groups.map(g=>g.share),[3,3]);
  sheet.rolls[0].metres=0.5;
  const shortage=measure(sheet).plan;
  assert.equal(shortage.outside,-0.5);
  assert.ok(shortage.groups.every(g=>g.share===0 && g.avg===g.metres));
});

test('size breakdown matches edit, saved and appended balance-only sizes',()=>{
  const sheet=blankSheet(settings);
  sheet.sizes=['26','28'];
  sheet.balance_sizes=['26','30'];
  sheet.groups=[{sizes:['26','30']},{sizes:['28']}];
  Object.assign(sheet.rows[0],{counts:{26:1,28:2},main:1});
  Object.assign(sheet.balances[0],{counts:{26:1,30:2},rateMetres:0.7});
  const draft=measure(sheet).plan.groups;
  const prior=quantities([{main_used:1,balance_used:2.1,quantities:[
    {size_id:0,pieces:1,balance_pieces:1},{size_id:1,pieces:2,balance_pieces:0},
    {size_id:2,pieces:0,balance_pieces:2}
  ]}],settings);
  assert.deepEqual(groupStats(sheet.groups,prior),draft);
  assert.deepEqual(draft[0].breakdown[1],{size:'30',main:0,balance:2,mainMetres:0,balanceMetres:1.4});
  assert.equal(draft[0].metres,2.433);
  sheet.priorSizes=[...prior];
  sheet.rows[0].counts={};
  sheet.rows[0].main='';
  sheet.balances[0].counts={30:1};
  const [updated]=measure(sheet).plan.groups;
  assert.deepEqual([updated.main,updated.balance,updated.mainMetres,updated.balanceMetres,updated.metres],[1,4,0.333,2.8,3.133]);
});

test('reports share outside metres over all pieces, skip partial lots and handle empty groups',()=>{
  const lot={lot_no:'X',batches:[{id:1,metres:12,sample_metres:1,other_metres:0.5}],
    cuts:[{batch_id:1,main_used:6,balance_used:2,waste_metres:0.2,quantities:[
      {size_id:0,pieces:2,balance_pieces:0},{size_id:1,pieces:0,balance_pieces:3}]}],
    size_groups:[{name:'Balance',sizes:[1],metres:2}]};
  const rows=reportTables([lot,{...lot,size_groups:null}],settings).at(-1).rows;
  assert.deepEqual(rows[0],['Balance · 28','X','0 + 3 = 3',2,2.4,4.4,1.467]);
  assert.equal(rows[1].length,rows[0].length);
  assert.equal(rows[1].at(-1),'—');
  const [empty]=groupStats([{sizes:[]}],new Map(),10);
  assert.deepEqual([empty.share,empty.allocated,empty.avg],[0,0,null]);
});
