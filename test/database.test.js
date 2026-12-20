import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { addRoll, blankSheet, setParts, sheetPayload } from '../src/worksheet.js';
import { reconcile } from '../src/model.js';

const admin = '00000000-0000-4000-8000-000000000001';
const staff = '00000000-0000-4000-8000-000000000002';
const viewer = '00000000-0000-4000-8000-000000000003';
const unassigned = '00000000-0000-4000-8000-000000000004';

test('migrations enforce roles, lot linkage, atomic cuts, audit and stale-write rejection', async () => {
  const database = await PGlite.create();
  try {
    await database.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      grant usage on schema auth to authenticated;
      create publication supabase_realtime;
    `);
    for (const file of ['202611210001_cutting_book.sql','202611210002_register_queries.sql','202611210003_field_visibility.sql','202612190001_cutting_sheet.sql']) {
      await database.exec(await readFile(new URL(`../supabase/migrations/${file}`,import.meta.url),'utf8'));
    }
    const defaults = await readFile(new URL('../supabase/migrations/202612190002_default_sizes.sql',import.meta.url),'utf8');
    const existing = (await database.query("insert into public.sizes(label,position) values ('26',90) returning id")).rows[0];
    await database.exec(defaults);
    await database.exec(defaults);
    assert.deepEqual((await database.query("select id,position from public.sizes where label='26'")).rows,[{ ...existing,position:7 }]);
    assert.equal((await database.query('select revision from public.book_settings')).rows[0].revision,2);
    await database.query('insert into auth.users values ($1),($2),($3),($4)',[admin,staff,viewer,unassigned]);
    await database.query("insert into public.members(user_id,display_name,role) values ($1,'Admin','admin'),($2,'Staff','staff'),($3,'Viewer','viewer')",[admin,staff,viewer]);
    const login = async user => {
      await database.exec('reset role');
      await database.query("select set_config('request.jwt.claim.sub',$1,false)",[user]);
      await database.exec('set role authenticated');
    };
    const change = async (lot,revision,entity,operation,payload) => (await database.query(
      'select public.change_lot($1,$2,$3,$4,$5) as revision',[lot,revision,entity,operation,JSON.stringify(payload)]
    )).rows[0].revision;
    const record = async lot => (await database.query('select public.lot_record($1) as record',[lot])).rows[0].record;
    const input = { cutting_date:'2026-11-21',order_no:'SO-10',style_no:'1001',fit:'Straight',item:'Jeans',party:'',sort_no:'',register_no:'',cutting_master:'',remarks:'',extra:{} };

    await database.exec('set role anon');
    await assert.rejects(database.query('select * from public.lots'),{ code:'42501' });
    await login(staff);
    assert.equal(await change('  a-100 ',null,'lot','create',input),1);
    await assert.rejects(change('A-100',null,'lot','create',input),{ code:'23505' });
    await change('B-100',null,'lot','create',input);
    assert.equal(await change('A-100',1,'colour','create',{ name:'Navy' }),2);
    await assert.rejects(change('A-100',1,'lot','update',{ remarks:'stale' }),{ code:'40001' });
    const colour = (await record('A-100')).colours[0].id;
    const batch = { colour_id:colour,batch_no:'ROLL-10',barcode:'BAR-10',supplier:'Mill',bill_no:'',fabric:'Denim',metres:100,remarks:'',extra:{} };
    await assert.rejects(change('B-100',1,'batch','create',batch),{ code:'23503' });
    assert.equal(await change('A-100',2,'batch','create',batch),3);
    const batchId = (await record('A-100')).batches[0].id;
    const cut = { batch_id:batchId,cut_on:'2026-11-21',reference:'R1',method:'ratio',layers:9,main_used:93.42,balance_used:2,waste_metres:1,remarks:'',extra:{},quantities:[{ size_id:1,ratio:2,pieces:99,balance_pieces:3 },{ size_id:2,ratio:1,pieces:0,balance_pieces:0 }] };
    await assert.rejects(change('A-100',3,'cut','create',{ ...cut, quantities:[cut.quantities[0],{ ...cut.quantities[1],size_id:9999 }] }));
    assert.equal((await record('A-100')).cuts.length,0);
    assert.equal(await change('A-100',3,'cut','create',cut),4);
    assert.equal((await record('A-100')).cuts[0].quantities[0].pieces,18);
    const results = (await database.query("select public.production_report('size',null,null,'A-100','Navy') as report")).rows[0].report;
    assert.equal(results.entries,1);
    assert.equal(results.total,30);
    assert.equal(results.rows.length,2);
    const search = (await database.query("select public.lot_search('BAR-10',null,null,'1001','navy','',0) as results")).rows[0].results;
    assert.equal(search.count,1);
    assert.equal(search.rows[0].pieces,30);
    assert.equal((await database.query("select public.book_dashboard()->>'pieces' as pieces")).rows[0].pieces,'30');
    assert.equal((await database.query("select count(*)::int as count from public.audit_history where lot_no='A-100' and actor_id=$1",[staff])).rows[0].count,6);
    await assert.rejects(change('A-100',4,'lot','delete',{}),{ code:'42501' });
    await assert.rejects(database.query("update public.lots set revision=77 where lot_no='A-100'"),{ code:'42501' });

    await login(viewer);
    assert.equal((await record('A-100')).lot.revision,4);
    await assert.rejects(change('A-100',4,'lot','update',{ remarks:'edit' }),{ code:'42501' });
    await assert.rejects(database.query("select public.change_field_layout(2,array['lot.fit'],'{}')"),{ code:'42501' });
    await login(unassigned);
    assert.equal(await record('A-100'),null);
    await login(admin);
    assert.equal(await change('A-100',4,'lot','delete',{}),5);
    await login(viewer);
    assert.equal(await record('A-100'),null);
    await login(admin);
    assert.equal(await change('A-100',5,'lot','restore',{}),6);
    assert.equal((await record('A-100')).lot.archived,false);
    await assert.rejects(database.query("select public.change_field_layout(2,array['lot.lot_no'],'{}')"),{ code:'22023' });
    assert.equal((await database.query(`select public.change_field_layout(2,array['lot.fit'],'{"lot.order_no":"Work order"}') as revision`)).rows[0].revision,3);
    await assert.rejects(database.query("select public.change_field_layout(2,array[]::text[],'{}')"),{ code:'40001' });
    const settings = (await database.query('select public.register_settings() as settings')).rows[0].settings;
    assert.deepEqual(settings.hidden_fields,['lot.fit']);
    assert.deepEqual(settings.field_labels,{ 'lot.order_no':'Work order' });
    assert.equal((await record('A-100')).lot.fit,'Straight');

    const draft = blankSheet(settings);
    Object.assign(draft,{ lot_no:'new-1',colour:'Black',lay:'3.65',sizes:['28','XL'] });
    Object.assign(draft.rolls[0],{ bale:'513',metres:'100',sample:'2.34',other:'2',p:'2' });
    draft.rows[0].counts = { '28':5,XL:5 };
    Object.assign(draft.balances[0],{ size:'XL',pieces:'10',metres:'7',details:'Short length' });
    const sheet = sheetPayload(draft,settings,true);
    const save = async payload => (await database.query('select public.save_cutting_sheet($1) as lot',[JSON.stringify(payload)])).rows[0].lot;
    await login(viewer);
    await assert.rejects(save(sheet),{ code:'42501' });
    await login(staff);
    const parts = blankSheet(settings);
    assert.deepEqual(parts.sizes,['14','16','18','20','22','24','26','28','30','32','34','36','38','40','42']);
    Object.assign(parts,{ lot_no:'parts-1',colour:'Blue' },addRoll(parts));
    Object.assign(parts,setParts(parts,parts.rolls[0].id,'2'));
    parts.rolls.forEach((r,i) => Object.assign(r,{ bale:'B' + i, metres:'100' }));
    parts.rows.forEach((r,i) => { r.counts = { 14:String(i+1),42:'1' }; });
    assert.equal(await save(sheetPayload(parts,settings,false)),'PARTS-1');
    const stored = await record('PARTS-1');
    assert.equal(stored.lot.sheet_size_ids.length,15);
    assert.equal(stored.cuts.length,3);
    for (const batch of stored.batches) {
      assert.equal(batch.p_count,batch.batch_no === 'B0' ? 2 : 1);
      assert.equal(stored.cuts.filter(c => c.batch_id === batch.id).length,batch.p_count);
    }
    assert.equal(reconcile(stored.batches,stored.cuts).pieces,9);
    await assert.rejects(save(sheet),{ code:'42501' });
    assert.equal(await record('NEW-1'),null);
    await login(admin);
    const broken = structuredClone(sheet);
    broken.cuts[1].quantities[0].balance_pieces = -1;
    await assert.rejects(save(broken),/positive/);
    assert.equal(await record('NEW-1'),null);
    assert.equal((await database.query("select * from public.sizes where label = 'XL'")).rows.length,0);
    assert.equal(await save(sheet),'NEW-1');
    await assert.rejects(save(sheet),{ code:'23505' });
    const saved = await record('NEW-1');
    assert.equal(saved.lot.sheet_size_ids.length,2);
    assert.equal(saved.lot.lay_multiplier,2);
    assert.equal(saved.batches[0].p_count,2);
    assert.equal(saved.cuts.find(c => c.balance_used > 0).remarks,'Short length');
    const totals = reconcile(saved.batches,saved.cuts);
    assert.equal(totals.pieces,20);
    assert.equal(totals.balancePieces,10);
    assert.equal(totals.remaining,52.16);
    const report = (await database.query("select public.production_report('size',null,null,'NEW-1','') as report")).rows[0].report;
    assert.deepEqual(report.rows.find(r => r.label === 'XL'),{ label:'XL',main:5,balance:10,total:15,entries:2 });
    await login(staff);
    assert.equal(await save({ ...sheet,lot:'new-2' }),'NEW-2');
    const edit = () => database.query("select public.edit_roll('NEW-1',$1,$2)",[saved.lot.revision,JSON.stringify({ ...saved.batches[0],p_count:4,sample_metres:1 })]);
    await edit();
    await assert.rejects(edit(),{ code:'40001' });
    assert.equal((await record('NEW-1')).batches[0].p_count,4);
  } finally {
    await database.close();
  }
});
