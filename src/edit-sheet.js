import { savedGroups, hasMix, readGroups, validatePlan, rateSet } from './production.js';
import { roundMetres } from './model.js';
import { blankSheet, designPayload, includeSizes, measure, newBalance, newRow } from './worksheet.js';

const text = value => String(value ?? '');
const optional = value => value == null || value === '' ? null : Number(value);
const select = (row,names) => Object.fromEntries(names.map(key=>[key,row[key] ?? '']));
const extra = row => ({extra:row.extra || {}});
const persistent = row => row.saved ? {id:row.id} : {};
const common = values => new Set(values).size===1 ? values[0] : undefined;
const lotKeys = ['cutting_date','sort_no','fit','belt_type','order_no','style_no','item','party','register_no','cutting_master','jobber','remarks','washing_program'];

export function editSheet(record,settings) {
  const { lot,colours,batches,cuts,jobwork } = record;
  const sheet = blankSheet(settings);
  sheet.groups=readGroups(lot,settings);
  const catalogue = new Map(settings.sizes.map(s=>[s.id,s.label]));
  const main = new Set(), balance = new Set();
  for (const cut of cuts) for (const q of cut.quantities) {
    if (q.pieces || q.ratio) main.add(q.size_id);
    if (q.balance_pieces) balance.add(q.size_id);
  }
  const ids = [...new Set([...(lot.sheet_size_ids || []),...main,...balance])];
  const labels = keys => keys.map(id=>catalogue.get(id)).filter(Boolean);
  const sizes = labels(ids.filter(id=>main.has(id) || !balance.has(id)));
  if (sizes.length) sheet.sizes=sizes;
  sheet.balance_sizes=labels(ids.filter(id=>balance.has(id)));
  Object.assign(sheet, lot, { multiplier:text(lot.lay_multiplier || 2), fabrics:colours, jobwork:jobwork.map(j=>({...j,saved:true})) });
  if (colours.length<2) sheet.colour=colours[0]?.name || '';
  else delete sheet.colour;
  if (batches.length) sheet.rolls=batches.map(b=>({
    ...b, saved:true, bale:b.batch_no, metres:text(b.metres), width_inches:text(b.width_inches),
    p:text(b.p_count),sample:text(b.sample_metres),other:text(b.other_metres)
  }));
  for (const key of ['shrink_length','shrink_width']) {
    const value = common(batches.map(b=>b[key]));
    sheet[key]=text(value);
    if (value===undefined && batches.length) sheet[key+'_varies']=true;
  }
  const rows=[], balances=[];
  for (const cut of cuts) {
    const values = key => Object.fromEntries(cut.quantities.filter(q=>q[key]).map(q=>[catalogue.get(q.size_id),text(q[key])]));
    const counts=values('pieces'), leftovers=values('balance_pieces');
    const hasBalance=Object.keys(leftovers).length || cut.balance_used>0;
    const hasMain=Object.keys(counts).length || cut.main_used>0 || cut.method==='ratio' || !hasBalance;
    const base = {id:cut.id,saved:true,roll:hasMix(cut)?'MIX':cut.batch_id,mix:cut.mix || {},cut_on:cut.cut_on,reference:cut.reference,
      roll_metres:cut.roll_metres,waste_metres:cut.waste_metres,extra:cut.extra,remarks:cut.remarks};
    if (hasMain) {
      const autoLayers = cut.method!=='ratio' && cut.layers && sheet.sizes.every(s=>Number(counts[s])===cut.layers);
      const autoMain = cut.marker_metres>0 && cut.layers && roundMetres(cut.marker_metres*cut.layers*Number(sheet.multiplier))===cut.main_used;
      rows.push({...base,counts,lay:text(cut.marker_metres),layers:autoLayers?'':text(cut.layers),
        main:autoMain?'':text(cut.main_used),method:cut.method,ratios:values('ratio'),originalLayers:cut.layers});
    }
    if (hasBalance) balances.push({...base,paired:!!hasMain,marker_metres:cut.marker_metres,layers:cut.layers,counts:leftovers,rateMetres:text(cut.balance_rate),metres:text(cut.balance_used),details:cut.remarks});
  }
  const lay = common(rows.map(row=>row.lay));
  sheet.lay=lay ?? '';
  sheet.mixedLay=rows.length>0 && lay===undefined;
  if (!sheet.mixedLay) for(const row of rows) delete row.lay;
  sheet.rows=rows.length ? rows : [newRow(sheet.rolls[0].id)];
  sheet.balances=balances.length ? balances : [newBalance(sheet.rolls[0].id)];
  return sheet;
}

// Only row IDs explicitly removed from this snapshot are sent for deletion.
// A legacy cutting may hold regular and balance pieces under the same ID.
export function editPayload(sheet,record,settings,isAdmin) {
  const lot=record.lot.lot_no;
  if (sheet.lot_no!==lot || !sheet.cutting_date) throw Error('Check lot and date.');
  const details={...select(sheet,lotKeys),...extra(sheet),...designPayload(sheet,lot)};
  for(const key of ['fit','belt_type','jobber','cutting_master']) details[key]=details[key].trim();
  const multi=record.colours.length>1;
  if (!multi && sheet.colour && sheet.colour!==record.colours[0]?.name) details.fabric_name=sheet.colour.trim();
  const fabrics=multi ? sheet.fabrics.filter(f=>f.name!==record.colours.find(c=>c.id===f.id)?.name).map(({id,name})=>({id,name:name.trim()})) : [];
  const data=measure(sheet);
  validatePlan(sheet,data);
  const known=new Set([...(record.lot.sheet_size_ids || []),...record.cuts.flatMap(c=>c.quantities.map(q=>q.size_id))]);
  const catalogue=settings.sizes.map(s=>known.has(s.id) ? {...s,active:true} : s);
  const sizes=includeSizes([], [...new Set([...sheet.sizes,...sheet.balance_sizes])],catalogue,isAdmin);
  if (!sizes.length) throw Error('Choose at least one size.');
  const bales=new Set();
  const emptyLot=!record.batches.length && sheet.rolls.length===1;
  const rolls=sheet.rolls.filter(r=>!emptyLot || r.bale || r.metres || r.width_inches || r.sample || r.other || r.p!=='1' ||
    r.sort_no || r.supplier || r.barcode || r.fabric || r.received_on || r.roll_count || r.bill_no || r.remarks || r.extra).map(r=>{
    if (!r.bale.trim() || !(Number(r.metres)>0 || (r.saved && r.metres==='0'))) throw Error('Enter each bale number and inward metres.');
    if (bales.has(r.bale.trim().toLowerCase())) throw Error('Duplicate bale '+r.bale+'.');
    bales.add(r.bale.trim().toLowerCase());
    if (multi && !r.colour_id) throw Error('Select a fabric for bale '+r.bale+'.');
    return {...persistent(r),key:r.id,colour_id:r.colour_id || null,batch_no:r.bale.trim(),metres:Number(r.metres),
      width_inches:optional(r.width_inches),p_count:optional(r.p),sample_metres:Number(r.sample),other_metres:Number(r.other),
      shrink_length:optional(sheet.shrink_length_varies ? r.shrink_length : sheet.shrink_length),
      shrink_width:optional(sheet.shrink_width_varies ? r.shrink_width : sheet.shrink_width),
      ...select(r,['sort_no','barcode','supplier','bill_no','fabric','remarks']),received_on:r.received_on || null,roll_count:optional(r.roll_count),...extra(r)};
  });
  const cuts=[];
  function start(row,reference) {
    if (row.roll!=='MIX' && !rolls.some(r=>r.key===row.roll)) throw Error('Enter a bale before saving cutting quantities.');
    const line={...persistent(row),roll:row.roll,mix:row.roll==='MIX'?row.mix:undefined,cut_on:row.cut_on || sheet.cutting_date,reference:row.reference ?? reference,
      roll_metres:optional(row.roll_metres),method:'actual',layers:null,marker_metres:null,main_used:0,balance_used:0,
      waste_metres:Number(row.waste_metres || 0),remarks:row.remarks || '',quantities:[],...extra(row)};
    cuts.push(line);
    return line;
  }
  function add(line,row,labels,key) {
    for(const size of labels) {
      const n=Number(Object.hasOwn(row.counts,size) ? row.counts[size] : 0);
      if (!n) continue;
      if (!Number.isInteger(n) || n<0) throw Error('Check pieces for size '+size+'.');
      let q=line.quantities.find(q=>q.size===size);
      if (!q) {
        q={size,pieces:0,balance_pieces:0,ratio:0};
        line.quantities.push(q);
      }
      q[key]=n;
    }
  }
  let next=record.cuts.length;
  data.regular.forEach((row,i)=>{
    const source=sheet.rows[i];
    if (!row.total && !row.saved && !row.main && !row.layers && !row.waste_metres && !row.remarks && !row.reference && !row.extra && !row.roll_metres && !row.cut_on) return;
    const original=record.cuts.find(c=>c.id===row.id);
    if (!row.total && (!original || original.quantities.some(q=>q.pieces)))
      throw Error('Enter pieces for row '+(i+1)+' or remove the row.');
    const lay=optional(row.lay ?? sheet.lay);
    if (lay && !row.layers && source.main==='') throw Error('Enter layers or main metres for row '+(i+1)+'.');
    const line=start(row,'Cut '+(row.saved ? i+1 : ++next));
    Object.assign(line,{layers:row.layers || (source.layers==='0'?0:null),marker_metres:lay,main_used:row.main});
    add(line,row,sheet.sizes,'pieces');
    if (row.method==='ratio' && row.layers && line.quantities.every(q=>q.pieces===Number(row.ratios[q.size])*row.layers)) {
      line.method='ratio';
      for(const q of line.quantities) q.ratio=Number(row.ratios[q.size]);
    }
  });
  data.balanceRows.forEach((row,i)=>{
    if (!row.saved && !row.total && !row.metres && !row.details.trim() && !row.waste_metres && !row.extra && !row.reference && !row.roll_metres && !row.cut_on) return;
    if (!row.total && (!row.saved || record.cuts.find(c=>c.id===row.id)?.quantities.some(q=>q.balance_pieces)))
      throw Error('Enter balance pieces in row '+(i+1)+' or remove the row.');
    const paired=cuts.find(c=>c.id===row.id);
    const line=paired || start(row,'Balance '+(row.saved ? i+1 : ++next));
    if (!paired && row.saved) {
      line.marker_metres=optional(row.marker_metres);
      line.layers=optional(row.layers);
    }
    if (line.roll!==row.roll) throw Error('Both parts of this entry must use the same bale.');
    line.balance_rate=rateSet(row)?Number(row.rateMetres):null;
    line.balance_used=Number(row.metres);
    line.remarks=row.details;
    add(line,row,sheet.balance_sizes,'balance_pieces');
  });
  const jobwork=sheet.jobwork.map(j=>{
    if ((Number(j.received) || Number(j.damaged)) && !j.received_on) throw Error('Enter the receive date for '+j.worker+'.');
    if (j.received_on && j.received_on<j.issued_on) throw Error('The receive date cannot precede the issue date for '+j.worker+'.');
    if (Number(j.received)+Number(j.damaged)>Number(j.issued)) throw Error('Received and damaged pieces exceed issued pieces.');
    return {...persistent(j),...select(j,['work_type','worker','bundle','issued_on','issued','received','damaged','rate','signed_by','remarks']),
      received_on:j.received_on || null,...extra(j)};
  });
  if (sheet.rows.some(r=>!r.saved && !r.roll) || !Number.isInteger(Number(sheet.multiplier)) || Number(sheet.multiplier)<1) throw Error('Check the lay multiplier and selected bales.');
  const missing=(before,after)=>before.filter(r=>!after.some(a=>a.id===r.id)).map(r=>r.id);
  const removed={batch:missing(record.batches,rolls),cut:missing(record.cuts,cuts),jobwork:missing(record.jobwork,jobwork)};
  if (!isAdmin && Object.values(removed).some(ids=>ids.length)) throw Error('Only admins can remove saved entries.');
  return {lot,details,fabrics,rolls,cuts,jobwork,removed,sizes,groups:savedGroups(data),multiplier:Number(sheet.multiplier)};
}
