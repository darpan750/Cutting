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
      create table auth.users (id uuid primary key, email text unique, raw_app_meta_data jsonb, raw_user_meta_data jsonb);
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
    await database.exec(await readFile(new URL('../supabase/migrations/202612200001_lot_design.sql',import.meta.url),'utf8'));
    await database.exec(await readFile(new URL('../supabase/migrations/202612200002_lot_roles.sql',import.meta.url),'utf8'));
    await database.exec(await readFile(new URL('../supabase/migrations/202612200003_member_logins.sql',import.meta.url),'utf8'));
    await database.exec(await readFile(new URL('../supabase/migrations/202612210001_lay_measurements.sql',import.meta.url),'utf8'));
    await database.exec(await readFile(new URL('../supabase/migrations/202612210002_bale_width.sql',import.meta.url),'utf8'));
    await database.exec(await readFile(new URL('../supabase/migrations/202612220001_purge_archived_lot.sql',import.meta.url),'utf8'));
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
    assert.equal(await record('A-100'),null);
    assert.equal((await database.query('select * from public.cut_quantities')).rows.length,0);
    assert.equal((await database.query("select public.book_dashboard()->>'lots' as lots")).rows[0].lots,'0');
    assert.equal((await database.query("select public.production_report('size',null,null,'','')->>'total' as total")).rows[0].total,'0');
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
    const extra = blankSheet(settings);
    Object.assign(extra,{ lot_no:'extra-1',sizes:['28','30'],lay:'3',colour:'Blue' });
    Object.assign(extra.rolls[0],{ bale:'A',metres:'50' });
    extra.rows[0].counts = { 28:2,30:2 };
    extra.balance_sizes=['14','42'];
    Object.assign(extra.balances[0],{ counts:{14:'1',42:'3'},metres:'0.7',details:'One bundle' });
    await save({...sheetPayload(extra,settings,false),width_inches:57.5}); // earlier client
    const extraRecord = await record('EXTRA-1');
    assert.equal(extraRecord.batches[0].width_inches,57.5);
    assert.equal(reconcile(extraRecord.batches,extraRecord.cuts).average,50/8);
    const bundle = extraRecord.cuts.find(c => c.balance_used > 0);
    assert.equal(bundle.remarks,'One bundle');
    assert.equal(bundle.quantities.length,2);
    assert.equal(bundle.quantities.find(q=>q.size_id===settings.sizes.find(s=>s.label==='42').id).balance_pieces,3);
    assert.equal(reconcile(extraRecord.batches,extraRecord.cuts).pieces,8);
    assert.equal(reconcile(extraRecord.batches,extraRecord.cuts).balance,0.7);
    assert.deepEqual(parts.sizes,['14','16','18','20','22','24','26','28','30','32','34','36','38','40','42']);
    Object.assign(parts,{ lot_no:'parts-1',colour:'Blue',shrink_length:'3.5',shrink_width:'0' },addRoll(parts));
    Object.assign(parts,setParts(parts,parts.rolls[0].id,'2'));
    parts.rolls.forEach((r,i) => Object.assign(r,{ bale:'B' + i, metres:'100',width_inches:i?'61.75':'59.25' }));
    parts.rows.forEach((r,i) => { r.counts = { 14:String(i+1),42:'1' }; });
    await assert.rejects(save({...sheetPayload(parts,settings,false),shrink_length:101}),/shrinkage/);
    const badWidth = sheetPayload(parts,settings,false);
    badWidth.rolls[1].width_inches = 55.555;
    await assert.rejects(save(badWidth),/width for bale B1/);
    assert.equal(await record('PARTS-1'),null);
    assert.equal(await save(sheetPayload(parts,settings,false)),'PARTS-1');
    const stored = await record('PARTS-1');
    assert.equal(stored.lot.sheet_size_ids.length,15);
    assert.equal(stored.cuts.length,3);
    for (const batch of stored.batches) {
      assert.deepEqual([batch.width_inches,batch.shrink_length,batch.shrink_width],[batch.batch_no==='B0'?59.25:61.75,3.5,0]);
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

    const saveDesign = async payload => database.query('select public.save_cutting_design($1)',[JSON.stringify(payload)]);
    const details = (key,ver,payload) => database.query('select public.save_lot_details($1,$2,$3)',[key,ver,JSON.stringify(payload)]);
    const photo = async (lot,id) => (await database.query('select public.design_photo($1,$2) as jpeg',[lot,id])).rows[0].jpeg;
    const bytes = Buffer.from('ffd8ffe000104a46494600ffd9','hex').toString('base64');
    const design = { ...sheet,lot:'R-01',repeat_lot_no:' paper-85 ',design_photo:bytes };
    await assert.rejects(saveDesign({ ...design,design_photo:'https://untrusted.invalid' }),/JPEG/);
    await assert.rejects(saveDesign({ ...design,repeat_lot_no:'r-01' }),/different repeat/);
    await assert.rejects(saveDesign({ ...design,design_photo:'/9j/' + 'A'.repeat(350000) }),/JPEG/);
    assert.equal(await record('R-01'),null);
    await saveDesign(design);
    const designed = (await record('R-01')).lot;
    const id = designed.design_photo_id;
    assert.equal(designed.repeat_lot_no,'PAPER-85');
    assert.equal(await photo('R-01',id),bytes);
    assert.equal(await photo('R-01',admin),null);
    const matches = (await database.query("select public.lot_search('paper-85',null,null,'','','',0) as result")).rows[0].result;
    assert.equal(matches.rows[0].lot_no,'R-01');
    assert.ok(!JSON.stringify(matches).includes(bytes));
    assert.ok(!JSON.stringify((await database.query("select * from public.audit_history where lot_no='R-01'")).rows).includes(bytes));
    await assert.rejects(database.query("update public.lot_photos set jpeg=null"),{ code:'42501' });
    await login(viewer);
    assert.equal(await photo('R-01',id),null);
    await assert.rejects(saveDesign({ ...design,lot:'R-02' }),{ code:'42501' });
    await assert.rejects(details('R-01',designed.revision,{ design_photo:null }),{ code:'42501' });
    await login(unassigned);
    assert.equal(await photo('R-01',id),null);
    await login(admin);
    const archived = await change('R-01',designed.revision,'lot','delete',{});
    assert.equal(await photo('R-01',id),bytes);
    await login(staff);
    assert.equal(await photo('R-01',id),null);
    await login(admin);
    const rev = await change('R-01',archived,'lot','restore',{});
    await details('R-01',rev,{ repeat_lot_no:'new-2' });
    assert.equal(await photo('R-01',id),bytes);
    await assert.rejects(details('R-01',rev,{ design_photo:null }),{ code:'40001' });
    await details('R-01',rev+1,{ design_photo:bytes });
    assert.equal(await photo('R-01',id),null);
    assert.equal((await record('R-01')).lot.repeat_lot_no,'NEW-2');
    await details('R-01',rev+2,{ design_photo:null,repeat_lot_no:'' });
    assert.equal((await record('R-01')).lot.design_photo_id,null);
    assert.equal((await database.query("select * from public.lot_photos where lot_no='R-01'")).rows.length,0);
    await details('EMPTY-1',null,{ ...input,repeat_lot_no:'A-100',design_photo:bytes });
    assert.equal((await record('EMPTY-1')).lot.repeat_lot_no,'A-100');

    // Exercise the entire lifecycle with a staff-created cutting and photo.
    await login(staff);
    await saveDesign({ ...design,lot:'LOCK' });
    const before = await record('LOCK');
    const measured = (revision,width) => database.query("select public.add_measured_cut('LOCK',$1,$2,$3)",[
      revision,JSON.stringify({...cut,batch_id:before.batches[0].id}),JSON.stringify({width_inches:width})
    ]);
    await assert.rejects(measured(before.lot.revision,-1),/width/);
    assert.equal((await record('LOCK')).cuts.length,before.cuts.length);
    const lockId = before.lot.design_photo_id;
    const setState = (revision,status) => change('LOCK',revision,'lot','update',{ status });
    const signal = async () => (await database.query('select changed_at::text from public.archive_signal')).rows[0].changed_at;
    const initialSignal = await signal();
    await assert.rejects(setState(before.lot.revision,'complete'),{ code:'42501' });
    await assert.rejects(details('LOCK',before.lot.revision,{ status:'complete' }),{ code:'42501' });
    await login(admin);
    const closed = await setState(before.lot.revision,'complete');
    const closedSignal = await signal();
    assert.notEqual(closedSignal,initialSignal);
    await login(staff);
    assert.equal((await record('LOCK')).lot.status,'complete');
    await assert.rejects(details('LOCK',before.lot.revision,{ remarks:'stale' }),{ code:'40001' });
    await assert.rejects(setState(closed,'open'),{ code:'42501' });
    await assert.rejects(measured(closed,58),{ code:'42501' });
    await assert.rejects(details('LOCK',closed,{ design_photo:null,remarks:'forbidden' }),{ code:'42501' });
    await assert.rejects(change('LOCK',closed,'colour','create',{ name:'Red' }),{ code:'42501' });
    await assert.rejects(database.query("select public.edit_roll('LOCK',$1,$2)",[closed,JSON.stringify({ ...before.batches[0],metres:77 })]),{ code:'42501' });
    const after = await record('LOCK');
    assert.equal(after.lot.revision,closed);
    assert.deepEqual(after.colours,before.colours);
    assert.deepEqual(after.batches,before.batches);
    await login(admin);
    await details('LOCK',closed,{ remarks:'admin correction' });
    await login(viewer);
    assert.equal((await record('LOCK')).lot.remarks,'admin correction');
    assert.equal(await photo('LOCK',lockId),bytes);
    assert.deepEqual((await database.query('select lot_no from public.lots')).rows,[{ lot_no:'LOCK' }]);
    assert.deepEqual((await database.query('select distinct lot_no from public.cuts')).rows,[{ lot_no:'LOCK' }]);
    assert.equal((await database.query('select * from public.audit_history')).rows.length,0);
    assert.equal((await database.query("select public.lot_search('',null,null,'','','',0)->>'count' as n")).rows[0].n,'1');
    assert.equal((await database.query("select public.production_report('size',null,null,'','')->>'total' as total")).rows[0].total,'20');
    await assert.rejects(change('LOCK',closed+1,'colour','create',{ name:'Red' }),{ code:'42501' });
    await login(admin);
    await change('LOCK',closed+1,'lot','delete',{});
    await login(viewer);
    assert.equal(await record('LOCK'),null);
    await login(admin);
    await change('LOCK',closed+2,'lot','restore',{});
    const restoredSignal = await signal();
    const reopened = await setState(closed+3,'open');
    assert.notEqual(await signal(),restoredSignal);
    await login(viewer);
    assert.equal(await record('LOCK'),null);
    assert.equal(await photo('LOCK',lockId),null);
    await login(staff);
    assert.equal(await change('LOCK',reopened,'colour','create',{ name:'Red' }),reopened+1);
    await measured(reopened+1,58);
    assert.equal((await record('LOCK')).batches[0].width_inches,58);

    await login(admin);
    const purge = (revision,confirmation='LOCK') => database.query(
      "select public.purge_archived_lot('LOCK',$1,$2) as removed",[revision,confirmation]);
    const withWork = await change('LOCK',reopened+2,'jobwork','create',{
      issued_on:'2026-12-22',work_type:'Stitching',worker:'Demo',bundle:'A',issued:10,
      received:0,damaged:0,rate:0,signed_by:'',remarks:'',extra:{}
    });
    await assert.rejects(purge(withWork),{ code:'P0002' });
    const archivedRev = await change('LOCK',withWork,'lot','delete',{});
    await assert.rejects(saveDesign({...design,lot:'LOCK'}),{code:'23505'});
    for (const user of [staff,viewer,unassigned]) {
      await login(user);
      await assert.rejects(purge(archivedRev),{code:'42501'});
    }
    await database.exec('reset role; set role anon');
    await assert.rejects(purge(archivedRev),{code:'42501'});
    await login(admin);
    await assert.rejects(database.query("delete from public.lots where lot_no='LOCK'"),{code:'42501'});
    await assert.rejects(purge(archivedRev,'OTHER'),{code:'22023'});
    await assert.rejects(purge(archivedRev,null),{code:'22023'});
    await assert.rejects(purge(withWork),{code:'40001'});
    await assert.rejects(purge(null),{code:'40001'});
    const prior = await record('LOCK');
    const other = await record('EMPTY-1');
    assert.equal(prior.jobwork.length,1);
    assert.equal(await photo('LOCK',lockId),bytes);
    const archiveTime = await signal();
    // A late failure must roll back the child deletions, audit cleanup and signal.
    await database.exec(`reset role;
      create table public.extra_link (lot_no text references public.lots);
      insert into public.extra_link values ('LOCK');
      set role authenticated`);
    await assert.rejects(purge(archivedRev),{code:'23503'});
    assert.deepEqual(await record('LOCK'),prior);
    assert.equal(await photo('LOCK',lockId),bytes);
    assert.equal(await signal(),archiveTime);
    await database.exec('reset role; drop table public.extra_link; set role authenticated');
    assert.equal((await purge(archivedRev)).rows[0].removed,'LOCK');
    assert.notEqual(await signal(),archiveTime);
    assert.equal(await record('LOCK'),null);
    assert.equal(await photo('LOCK',lockId),null);
    await assert.rejects(purge(archivedRev),{code:'P0002'});
    await assert.rejects(change('LOCK',archivedRev,'lot','restore',{}),{code:'P0002'});
    for (const table of ['lots','cuts','cut_quantities','fabric_batches','fabric_colours','jobwork','lot_photos','audit_history']) {
      assert.equal((await database.query(`select 1 from public.${table} where lot_no='LOCK'`)).rows.length,0,table);
    }
    const event = (await database.query("select * from public.audit_history where entity='lots' and action='DELETE'")).rows[0];
    assert.deepEqual([event.actor_id,event.lot_no,event.before_data,event.after_data],[admin,null,null,null]);
    assert.deepEqual(await record('EMPTY-1'),other);
    await saveDesign({...sheet,lot:'lock'});
    const replacement = await record('LOCK');
    assert.equal(replacement.lot.archived,false);
    assert.ok(replacement.lot.revision>archivedRev);
    assert.equal(replacement.lot.design_photo_id,null);
    assert.equal(replacement.jobwork.length,0);
    assert.equal(replacement.cuts.length,sheet.cuts.length);
    assert.notEqual(replacement.batches[0].id,prior.batches[0].id);
    await assert.rejects(change('LOCK',withWork,'lot','update',{remarks:'old edit'}),{code:'40001'});
    const again = await change('LOCK',replacement.lot.revision,'lot','delete',{});
    await assert.rejects(purge(archivedRev),{code:'40001'});
    await purge(again);
    await details('LOCK',null,input);
    assert.ok((await record('LOCK')).lot.revision>again);

    await database.exec('reset role');
    await database.query("select set_config('request.jwt.claim.sub','',false)");
    const employee = '00000000-0000-4000-8000-000000000005';
    const info = { login_id:'floor_1',display_name:'Cutting desk',role:'staff',creator:admin };
    const metadata = patch => JSON.stringify({ cutting_member:{ ...info,...patch } });
    const email = 'floor_1@users.cuttingbook.invalid';
    // Untrusted user metadata cannot grant membership. Auth sets server metadata separately.
    await database.query('insert into auth.users(id,email,raw_user_meta_data) values ($1,$2,$3)',[employee,email,metadata({})]);
    const member = async () => (await database.query('select login_id,role,created_by,active from public.members where user_id=$1',[employee])).rows[0];
    assert.equal(await member(),undefined);
    const attach = values => database.query('update auth.users set raw_app_meta_data=$1 where id=$2',[metadata(values),employee]);
    await assert.rejects(attach({ creator:staff }),{ code:'42501' });
    await assert.rejects(attach({ creator:viewer }),{ code:'42501' });
    await assert.rejects(attach({ role:'admin' }),/Invalid cutting membership/);
    await assert.rejects(attach({ login_id:'other' }),/Invalid cutting membership/);
    await attach({});
    await attach({ role:'viewer' });
    assert.deepEqual(await member(),{ login_id:'floor_1',role:'staff',created_by:admin,active:true });
    await database.query('insert into auth.users(id,email,raw_app_meta_data) values (gen_random_uuid(),$1,$2)',
      ['watch1@users.cuttingbook.invalid',metadata({ login_id:'watch1',role:'viewer' })]);
    assert.equal((await database.query("select role from public.members where login_id='watch1'")).rows[0].role,'viewer');
    await login(employee);
    assert.equal((await database.query('select public.my_role() as role')).rows[0].role,'staff');
    await assert.rejects(database.query("update public.members set role='admin'"),{ code:'42501' });
  } finally {
    await database.close();
  }
});
