import { allocateMix, draftGroups, savedGroups, quantities, apportion, readGroups, hasMix, baleCuts, rateSet, isMix, validatePlan } from './production.js';
import { averageMetres, reconcile, roundMetres, today } from './model.js';
import { belts, fabrics, fits, photoKeys, standardFit } from './design-options.js';

export const newRoll = () => ({ id:crypto.randomUUID(), sort_no:'', bale:'', metres:'', width_inches:'', p:'1', sample:'', other:'' });
export const newRow = roll => ({ id:crypto.randomUUID(), roll, counts:{}, layers:'', main:'' });
export const newBalance = roll => ({ id:crypto.randomUUID(), roll, counts:{}, metres:'', details:'' });
export const layerWidth = ['width_inches','Layer width','in',0.01,9999];
export const shrinkages = [
  ['shrink_length','Length shrinkage','%',0,100],
  ['shrink_width','Width shrinkage','%',0,100],
];
export const measurements = [layerWidth,...shrinkages];

export function blankSheet(settings) {
  const roll = newRoll();
  return {
    lot_no:'', remarks:'',washing_program:'', cutting_master:'',jobber:'',repeat_lot_no:'', cutting_date:today(), sort_no:'', colour:'', fit:'', belt_type:'', lay:'', multiplier:'2',
    shrink_length:'', shrink_width:'', balance_sizes:[],groups:[],
    sizes:settings.sizes.filter(s => s.active).map(s => s.label),
    rolls:[roll], rows:[newRow(roll.id)], balances:[newBalance(roll.id)],
  };
}

export function includeSizes(selected, input, catalogue, isAdmin) {
  const labels = (Array.isArray(input) ? input : input.split(',')).map(s => s.trim());
  const next = [...selected];
  for (const name of labels) {
    if (!name || name.length > 24) throw new Error('Use 1 to 24 characters per size.');
    const match = label => label.toLowerCase() === name.toLowerCase();
    if (next.some(match)) throw new Error('Size ' + name + ' is already selected.');
    const known = catalogue.find(size => match(size.label));
    if (known && !known.active) throw new Error('Size ' + name + ' is inactive. Reactivate it in Settings first.');
    if (!known && !isAdmin) throw new Error('An admin must create new sizes.');
    next.push(known?.label ?? name);
    if (next.length > 250) throw new Error('Select up to 250 sizes.');
  }
  return next;
}

// Earlier device drafts had one size and quantity per balance row.
export function upgradeDraft(sheet) {
  const columns = new Set(sheet.balance_sizes || []);
  const balances = sheet.balances.map(({ size,pieces,counts,...row }) => {
    if (size) columns.add(size);
    return { ...row,counts:counts ?? (size ? { [size]:pieces } : {}),
      ...(!size && pieces ? { unassigned:pieces } : {}) };
  });
  // Preserve the shared width from older drafts on their original rolls only.
  const { width_inches = '', ...draft } = sheet;
  const rolls = draft.rolls.map(roll => ({ width_inches,...roll }));
  return { groups:[],cutting_master:'',jobber:'',belt_type:'',...draft,fit:standardFit(draft.fit)||'',rolls,balances,balance_sizes:[...columns] };
}

export const balanceStarted = item => !!(item.size || item.pieces || item.unassigned || rateSet(item) || item.metres ||
  item.details.trim() || Object.values(item.counts || {}).some(v => Number(v) !== 0));
// Balance pieces can use any active catalogue size, plus new labels on this draft.
export function balanceSizes(selected,catalogue) {
  return [...new Set([...catalogue.filter(s => s.active).map(s => s.label),...selected])];
}
const rowStarted = row => !!(row.layers || row.main || Object.values(row.counts).some(v => v !== ''));
export const maxParts = 250;

export function addRoll(sheet) {
  const roll = newRoll();
  return { rolls:[...sheet.rolls,roll], rows:[...sheet.rows,newRow(roll.id)] };
}

// Parts set the number of input rows, never a multiplier for fabric or pieces.
export function setParts(sheet,id,value) {
  const target = Number(value);
  if (!Number.isInteger(target) || target < 1 || target > maxParts)
    throw new Error('Enter a whole number of parts from 1 to ' + maxParts + '.');
  const linked = sheet.rows.filter(row => row.roll === id);
  let rows = sheet.rows;
  if (target > linked.length) {
    // Keep later bales in place even when the user changes an earlier roll.
    const after = linked.length ? rows.indexOf(linked.at(-1)) + 1 : rows.length;
    const added = Array.from({ length:target - linked.length },() => newRow(id));
    rows = [...rows.slice(0,after),...added,...rows.slice(after)];
  } else if (target < linked.length) {
    const excess = linked.length - target;
    const empty = linked.filter(row => !row.saved && !rowStarted(row));
    if (empty.length < excess)
      throw new Error('This bale has ' + (linked.length - empty.length) + ' filled rows. Clear or move the extra rows before reducing Parts.');
    const remove = new Set(empty.slice(-excess));
    rows = rows.filter(row => !remove.has(row));
  }
  return { rolls:sheet.rolls.map(r => r.id === id ? { ...r,p:String(target) } : r), rows };
}

export function removeRoll(sheet,id) {
  if (sheet.rolls.length === 1) throw new Error('Keep at least one fabric roll.');
  if (sheet.rows.some(r => r.roll === id && (r.saved || rowStarted(r))) ||
      sheet.balances.some(b => b.roll === id && (b.saved || balanceStarted(b))))
    throw new Error('Change the bale on its cutting or balance rows before removing this roll.');
  const rolls = sheet.rolls.filter(r => r.id !== id);
  const rows = sheet.rows.filter(r => r.roll !== id);
  const balances = sheet.balances.map(b => b.roll === id ? { ...b,roll:rolls[0].id } : b);
  return { rolls, rows:rows.length ? rows : [newRow(rolls[0].id)], balances };
}

const sum = numbers => numbers.reduce((a,b) => a + Number(b || 0),0);
const count = (row,label) => Number(Object.hasOwn(row.counts,label) ? row.counts[label] : 0);

// Use the common count only for a uniform lay. For mixed quantities the operator
// enters the actual layer count or overwrites the calculated main metres.
export function measure(sheet) {
  const regular = sheet.rows.map(row => {
    const counts = sheet.sizes.map(label => count(row,label));
    const uniform = counts.length && counts.every(n => n === counts[0]) ? counts[0] : 0;
    const layers = Number(row.layers || (row.saved ? (row.originalLayers && uniform) || row.originalLayers || 0 : uniform));
    const main = row.main === '' ? roundMetres(Number(row.lay ?? sheet.lay) * layers * Number(sheet.multiplier)) : Number(row.main);
    return { ...row, layers, main, total:sum(counts) };
  });
  const balanceRows = sheet.balances.map(row => {
    const counts = row.size ? { [row.size]:row.pieces } : row.counts;
    const total=sum(Object.values(counts));
    return { ...row,counts,total,metres:rateSet(row) ? roundMetres(total*Number(row.rateMetres)) : row.metres };
  });
  allocateMix(sheet.rolls,regular,balanceRows);
  const balances = balanceRows.filter(balanceStarted);
  const mainPieces = sum(regular.map(r => r.total));
  const balancePieces = sum(balances.map(b => b.total));
  const shares=[...regular,...balances.filter(b=>!b.paired)].filter(isMix).flatMap(r=>{
    const pair=balances.find(b=>b.id===r.id);
    return apportion(r.mix || {},Number(r.main||0),Number(pair?.metres||0),Number(r.waste_metres||0));
  });
  const rolls = sheet.rolls.map(roll => {
    const fromMix=key=>sum(shares.filter(s=>s.id===roll.id).map(s=>s[key]));
    const main = roundMetres(fromMix('main')+sum(regular.filter(row => row.roll === roll.id).map(row => row.main)));
    const balance = roundMetres(fromMix('balance')+sum(balances.filter(b => b.roll === roll.id).map(b => b.metres)));
    const waste = roundMetres(fromMix('waste')+sum([...regular,...balances.filter(b=>!b.paired)].filter(r=>r.roll===roll.id).map(r=>r.waste_metres)));
    const { used, remaining } = reconcile([{ metres:roll.metres, sample_metres:roll.sample, other_metres:roll.other }],
      [{ main_used:main, balance_used:balance, waste_metres:waste, quantities:[] }]);
    return { ...roll, main, balance,waste,
      used:roundMetres(used + (roll.prior?.used || 0)),
      remaining:roundMetres(remaining - (roll.prior?.used || 0) - (roll.prior?.waste || 0)) };
  });
  const metres = key => roundMetres(sum(rolls.map(r => r[key])));
  const pieces = mainPieces + balancePieces;
  const inward = metres('metres');
  const main=roundMetres(sum(regular.map(r=>r.main))), balance=roundMetres(sum(balances.map(b=>b.metres)));
  const prior=key=>sum(rolls.map(r=>r.prior?.[key]));
  const consumed=roundMetres(main+balance+metres('sample')+metres('other')+prior('used'));
  const waste=roundMetres(sum([...regular,...balances.filter(b=>!b.paired)].map(r=>r.waste_metres)));
  const data={ regular, rolls, balances, balanceRows, mainPieces, balancePieces, pieces, inward, consumed,
    balanceBySize:(sheet.balance_sizes || []).map(label => sum(balances.map(r => count(r,label)))),
    bySize:sheet.sizes.map(label => sum(regular.map(r => count(r,label)))),
    layers:sum(regular.map(r => r.layers)), average:averageMetres(inward,pieces),
    main, balance, sample:metres('sample'), other:metres('other'),
    waste,remaining:roundMetres(inward-consumed-waste-prior('waste')) };
  data.plan=draftGroups(sheet,data);
  return data;
}

function check(value, label, max = 100000000, whole = false) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > max || (whole ? !Number.isInteger(n) : roundMetres(n) !== n))
    throw new Error('Check ' + label + '. Use ' + (whole ? 'whole numbers' : 'up to three decimal places') + ' from 0 to ' + max + '.');
}

export function designPayload(draft,lot) {
  const ref = (draft.repeat_lot_no ?? '').trim().toUpperCase();
  if (ref && (ref === lot || ref.length > 60))
    throw new Error('Enter a different repeat lot number of up to 60 characters.');
  const result = { repeat_lot_no:ref };
  for (const key of photoKeys) if (draft[key] !== undefined) result[key] = draft[key];
  return result;
}

function measurementValues(source,fields,context = '') {
  const dimensions = {};
  for (const [key,label,unit,min,max] of fields) {
    const value = source[key];
    if (value == null || value === '') continue;
    const n = Number(value);
    if (!Number.isFinite(n) || n < min || n > max || Number(n.toFixed(2)) !== n)
      throw new Error(label + context + ' must be between ' + min + ' and ' + max + ' ' + unit + ' with up to two decimal places.');
    dimensions[key] = n;
  }
  return dimensions;
}

// Saved rolls are references only. Only the new rows in this session are written.
export function additionSheet(record,settings,addingRoll,defaults = {}) {
  const sheet = blankSheet(settings);
  const { lot,batches,cuts,colours } = record;
  const rolls = batches.map(batch => ({
    id:batch.id, sort_no:batch.sort_no || lot.sort_no || '—', bale:batch.batch_no, metres:batch.metres, p:batch.p_count,
    width_inches:batch.width_inches, sample:batch.sample_metres, other:batch.other_metres,
    prior:reconcile([],baleCuts(cuts,batch.id)),
    fabric:colours.find(c=>c.id===batch.colour_id)?.name
  }));
  if (addingRoll || !rolls.length) rolls.push(newRoll());
  // When rolls were saved before cutting, offer the outstanding parts first.
  const rows = addingRoll ? [newRow(rolls.at(-1).id)] : rolls.flatMap(roll => {
    const completed = cuts.filter(c=>!hasMix(c) && c.batch_id===roll.id && c.quantities.some(q=>q.pieces>0)).length;
    const pending = Math.min(maxParts,Number(roll.p) || 1) - completed;
    return Array.from({ length:Math.max(0,pending) },()=>newRow(roll.id));
  });
  if (!rows.length) rows.push(newRow(rolls[0].id));
  return { ...sheet, ...defaults, sort_no:lot.sort_no || '',groups:readGroups(lot,settings),priorSizes:[...quantities(cuts,settings)],
    remarks:lot.remarks || '',washing_program:lot.washing_program || '',cutting_master:lot.cutting_master || '',jobber:lot.jobber || '', lot_no:lot.lot_no, cutting_date:lot.cutting_date,
    multiplier:String(lot.lay_multiplier || 2), fabric_id:colours.length===1 ? colours[0].id : '',
    rolls, rows, balances:[newBalance(rows[0].roll)] };
}

export function projectedTotals(data) {
  const saved = data.rolls.map(r=>r.prior).filter(Boolean);
  const prior = key => sum(saved.map(r=>r[key]));
  const mainPieces = data.mainPieces + prior('mainPieces');
  const balancePieces = data.balancePieces + prior('balancePieces');
  const pieces = mainPieces + balancePieces;
  return { ...data, mainPieces,balancePieces,pieces,average:averageMetres(data.inward,pieces),
    main:roundMetres(data.main+prior('main')),balance:roundMetres(data.balance+prior('balance')),
    waste:roundMetres(prior('waste')) };
}

export function sheetPayload(sheet, settings, isAdmin, append = false, data = measure(sheet)) {
  const lot = sheet.lot_no.trim().toUpperCase();
  if (!lot || !sheet.cutting_date) throw new Error('Enter the cutting number and date.');
  if (!append && !fabrics.includes(sheet.colour)) throw new Error('Choose a fabric for this lot.');
  if (sheet.fit && !fits.includes(sheet.fit)) throw new Error('Choose a fit from the list.');
  if (sheet.belt_type && !belts.includes(sheet.belt_type)) throw new Error('Choose a belt type from the list.');
  const sizes = includeSizes([],sheet.sizes,settings.sizes,isAdmin);
  if (!sheet.sizes.length || sizes.length !== sheet.sizes.length) throw new Error('Choose your sizes first.');
  check(sheet.lay,'lay length');
  const dimensions = measurementValues(sheet,shrinkages);
  check(sheet.multiplier,'lay multiplier',100,true);
  if (!Number(sheet.multiplier)) throw new Error('The lay multiplier must be at least one.');
  validatePlan(sheet,data);
  const additions = append ? data.rolls.filter(r=>!r.prior) : data.rolls;
  if (append && additions.length && !sheet.fabric_id) throw new Error('Select a fabric for the new rolls.');
  if (!data.pieces && !(append && additions.length)) throw new Error('Enter regular or balance pieces before saving.');
  const bales = new Set(data.rolls.filter(r=>r.prior).map(r=>r.bale.trim().toLowerCase()));
  const rolls = additions.map(roll => {
    const bale = roll.bale.trim();
    if (!bale || !(Number(roll.metres) > 0)) throw new Error('Each roll needs a bale number and positive metres.');
    if (bales.has(bale.toLowerCase())) throw new Error('Enter bale ' + bale + ' once in Fabric Rolls. You can use it on several cutting rows.');
    bales.add(bale.toLowerCase());
    check(roll.metres,'fabric metres');
    check(roll.p,'P',100000000,true);
    check(roll.sample,'sample metres');
    check(roll.other,'other metres');
    return { bale, ...(append ? {key:roll.id} : {}), ...measurementValues(roll,[layerWidth],' for bale ' + bale),
      metres:Number(roll.metres), p:roll.p === '' ? null : Number(roll.p),
      sample:Number(roll.sample), other:Number(roll.other) };
  });
  const baleFor = row => {
    const id=row.roll;
    if (isMix(row)) return {roll:'MIX',mix:row.mix};
    const roll = sheet.rolls.find(item => item.id === id);
    if (!roll) throw new Error('Select a bale for every cutting and balance row.');
    return append ? {roll:id} : {bale:roll.bale.trim()};
  };
  const cuts = [];
  data.regular.forEach((row,i) => {
    check(row.layers,'layers',100000,true);
    check(row.main,'main fabric');
    const quantities = sheet.sizes.map(size => {
      const pieces = count(row,size);
      check(pieces,'size ' + size,100000000,true);
      return { size,pieces,balance_pieces:0 };
    }).filter(q => q.pieces);
    if (!quantities.length) {
      if (row.main || row.layers) throw new Error('Enter pieces for row ' + (i + 1) + ' or clear its fabric usage.');
      return;
    }
    if ((row.lay ?? sheet.lay) > 0 && !row.layers && sheet.rows[i].main === '') throw new Error('Enter layers or main metres for mixed quantities in row ' + (i + 1) + '.');
    cuts.push({ ...baleFor(row), reference:'Cut ' + (i + 1), layers:row.layers || null,
      marker_metres:(row.lay ?? sheet.lay) === '' ? null : Number(row.lay ?? sheet.lay), main_used:row.main, balance_used:0, remarks:'', quantities });
  });
  const columns = includeSizes([],sheet.balance_sizes || [],settings.sizes,isAdmin);
  const available = new Set(balanceSizes(sizes,settings.sizes));
  const balanceOnly = new Set();
  data.balances.forEach((item,i) => {
    if (item.unassigned || (item.size && !available.has(item.size)) || !(item.total > 0))
      throw new Error('Choose a size and enter pieces for each balance row.');
    const labels = item.size ? [item.size] : columns;
    if (Object.keys(item.counts).some(s => Number(item.counts[s]) && !labels.includes(s)))
      throw new Error('Choose a size for every balance quantity.');
    const quantities = [];
    for (const size of labels) {
      const pieces = count(item,size);
      check(pieces,'balance pieces',100000000,true);
      if (!pieces) continue;
      if (!sizes.includes(size)) balanceOnly.add(size);
      quantities.push({ size,pieces:0,balance_pieces:pieces });
    }
    check(item.metres,'balance metres');
    cuts.push({ ...baleFor(item),balance_rate:rateSet(item)?Number(item.rateMetres):null, reference:'Balance ' + (i + 1), main_used:0,
      balance_used:Number(item.metres), remarks:item.details.trim(),
      quantities });
  });
  // The save function resolves every quantity against its size list. Append
  // only the extra sizes used, after the regular layer calculations are done.
  const savedSizes = includeSizes(sizes,[...balanceOnly],settings.sizes,isAdmin);
  if (append) return { lot,...dimensions,cutting_date:sheet.cutting_date,fabric_id:sheet.fabric_id,
    multiplier:Number(sheet.multiplier), sizes:savedSizes,rolls,cuts };
  return { lot, ...dimensions, ...designPayload(sheet,lot), cutting_date:sheet.cutting_date, colour:sheet.colour.trim(), sort_no:sheet.sort_no.trim(),
    fit:sheet.fit.trim(), belt_type:sheet.belt_type || '', multiplier:Number(sheet.multiplier), sizes:savedSizes, rolls, cuts };
}

// Keep the worksheet order and include any further sizes used after creation.
export function lotSizes(catalogue, ids, totals) {
  if (!ids?.length) return catalogue.filter(s => s.active || totals.has(s.id));
  const byId = new Map(catalogue.map(s => [s.id,s]));
  return [...new Set([...ids,...totals.keys()])].map(id => byId.get(id)).filter(Boolean);
}

// Use one transactional writer for new lots, additions and full-sheet edits.
export function productionPayload(sheet,settings,isAdmin,append=false) {
  const data=measure(sheet);
  const p=sheetPayload(sheet,settings,isAdmin,append,data);
  const byBale=new Map(sheet.rolls.map(r=>[r.bale.trim(),r]));
  const shared={cutting_master:(sheet.cutting_master||'').trim(),jobber:(sheet.jobber||'').trim(),
    remarks:sheet.remarks || '',washing_program:sheet.washing_program || ''};
  const details=append ? shared : {
    cutting_date:p.cutting_date,sort_no:p.sort_no,fit:p.fit,belt_type:p.belt_type,fabric_name:p.colour,
    order_no:'',style_no:'',item:'',party:'',register_no:'',...shared,extra:{},
    ...designPayload(sheet,p.lot)
  };
  const rolls=p.rolls.map(r=>({key:byBale.get(r.bale).id,colour_id:p.fabric_id || null,
    batch_no:r.bale,sort_no:byBale.get(r.bale).sort_no?.trim() || '',metres:r.metres,p_count:r.p,width_inches:r.width_inches,
    shrink_length:p.shrink_length,shrink_width:p.shrink_width,sample_metres:r.sample,other_metres:r.other}));
  const cuts=p.cuts.map(c=>({...c,roll:c.roll || byBale.get(c.bale).id,method:'actual',cut_on:p.cutting_date,
    waste_metres:0,extra:{},quantities:c.quantities.map(q=>({...q,ratio:0}))}));
  return {append,lot:p.lot,details,rolls,cuts,groups:savedGroups(data),sizes:p.sizes,multiplier:p.multiplier,
    fabrics:[],jobwork:[],removed:{}};
}
