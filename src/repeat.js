import { fieldVisible } from './model.js';
import { measurements } from './worksheet.js';

export const lotKey = value => (value || '').trim().toUpperCase();

// Search only lot numbers, independently of the register's date and bale search.
// Prefix matches come first. A matching shorter number sorts before longer ones.
export async function findRepeatLots(client,input,current,signal) {
  const key = lotKey(input);
  if (!key) return [];
  const limit = 6;
  const exclude = lotKey(current);
  // PostgREST also treats * as a LIKE wildcard. Match that one position and
  // check the literal text below before offering anything for selection.
  const literal = key.replace(/[\\%_]/g,'\\$&').replaceAll('*','_');
  async function matches(prefix) {
    const query = client.from('lots').select('lot_no,sort_no,fit,cutting_date,design_photo_id')
      .eq('archived',false);
    if (exclude) query.neq('lot_no',exclude);
    const { data,error } = await query.like('lot_no',(prefix ? '' : '%') + literal + '%')
      .order('lot_no').limit(limit).abortSignal(signal);
    if (error) throw error;
    return data.filter(row => row.lot_no !== exclude && row.lot_no.includes(key));
  }
  const rows = await matches(true);
  if (rows.length < limit && !signal.aborted) {
    const extra = await matches(false);
    rows.push(...extra.filter(row => !row.lot_no.startsWith(key)));
  }
  return rows.slice(0,limit);
}

// A thumbnail and a selected design share the same protected, versioned image.
// Keep a bounded cache for the lifetime of this form only.
export function photoLoader(rpc) {
  const cache = new Map();
  return (lot,id) => {
    if (cache.has(id)) return cache.get(id);
    const request = rpc('design_photo',{ lot,photo_id:id });
    cache.set(id,request);
    if (cache.size > 12) cache.delete(cache.keys().next().value);
    const discard = () => { if (cache.get(id) === request) cache.delete(id); };
    request.then(photo => { if (!photo) discard(); },discard);
    return request;
  };
}

const fields = {
  ...Object.fromEntries(measurements.map(([key,label])=>[key,label.toLowerCase()])),
  sort_no:'sort number', fit:'fit', style_no:'style', item:'item', colour:'colour',
  lay:'lay length', multiplier:'lay multiplier', sizes:'sizes', design_photo:'photo',
};
const sameSizes = (a,b) => a.length === b.length && a.every((v,i) => v === b[i]);
const regularStarted = draft => draft.rows?.some(r => r.layers || r.main || Object.values(r.counts).some(Number));

// Keep a record of which fields can be undone if the reference changes.
// Manual edits detach the field from the lookup, including after a draft reload.
export function editDraft(draft,changes) {
  const next = { ...draft,...changes };
  if (draft.repeat_auto && !Object.hasOwn(changes,'repeat_auto')) {
    next.repeat_auto = { ...draft.repeat_auto };
    for (const key of Object.keys(changes)) delete next.repeat_auto[key];
    if (changes.rows && regularStarted(next)) delete next.repeat_auto.sizes;
  }
  return next;
}

export function changeReference(draft,value) {
  const patch = { repeat_lot_no:value,repeat_auto:{} };
  for (const [key,prior] of Object.entries(draft.repeat_auto || {})) {
    if (Object.hasOwn(fields,key) && !(key === 'sizes' && regularStarted(draft))) patch[key] = prior.value;
  }
  return patch;
}

// Never carry over production activity, dates, order numbers or lot identities.
export function repeatDetails(record,photo,settings,worksheet) {
  const { lot, colours, cuts } = record;
  const values = {};
  const notes = [];
  const add = (key,value) => {
    if (value != null && String(value).trim()) values[key] = String(value);
  };
  for (const key of worksheet ? ['sort_no','fit'] : ['sort_no','fit','style_no','item']) {
    if (fieldVisible(settings,'lot',key)) add(key,lot[key]);
  }
  if (photo) values.design_photo = photo;
  else if (!lot.design_photo_id) notes.push('No photo on this lot.');
  if (worksheet) {
    if (colours.length === 1) add('colour',colours[0].name);
    else if (colours.length > 1) notes.push('Multiple colours. Choose one for this cutting.');
    if (fieldVisible(settings,'cut','marker_metres')) {
      const lengths = [...new Set(cuts.map(c => Number(c.marker_metres)).filter(n => n > 0))];
      if (lengths.length === 1) add('lay',lengths[0]);
      else if (lengths.length > 1) notes.push('Multiple lay lengths. Enter the length for this cutting.');
    }
    add('multiplier',lot.lay_multiplier);
    for (const [key] of measurements) {
      const values = new Set(record.batches?.map(b=>b[key]));
      if (fieldVisible(settings,'batch',key) && values.size===1) add(key,record.batches[0][key]);
    }
    const main = new Set(), balance = new Set();
    for (const cut of cuts) for (const q of cut.quantities) {
      if (q.pieces > 0) main.add(q.size_id);
      if (q.balance_pieces > 0) balance.add(q.size_id);
    }
    const active = new Map(settings.sizes.filter(s => s.active).map(s => [s.id,s.label]));
    const ids = [...new Set([...(lot.sheet_size_ids || []),...main])];
    const sizes = ids.filter(id => main.has(id) || !balance.has(id)).map(id => active.get(id)).filter(Boolean);
    if (sizes.length && main.size) values.sizes = sizes;
  }
  return { values,notes };
}

export function applyRepeat(draft,details,settings,replace = false) {
  const repeat_auto = { ...draft.repeat_auto };
  const patch = { repeat_auto };
  const filled = [], kept = [];
  for (const [key,value] of Object.entries(details.values)) {
    const current = draft[key];
    if (key === 'sizes' ? sameSizes(current,value) : current === value) continue;
    if (key === 'sizes' && regularStarted(draft)) continue;
    let occupied = !!current;
    if (key === 'sizes') occupied = !sameSizes(current,settings.sizes.filter(s => s.active).map(s => s.label));
    if (key === 'multiplier') occupied = current !== '2' || regularStarted(draft);
    if (key === 'design_photo') occupied = !!current || !!draft.design_photo_id || current === null;
    if (occupied && !replace) { kept.push(fields[key]); continue; }
    if (!Object.hasOwn(repeat_auto,key)) repeat_auto[key] = { value:current };
    patch[key] = value;
    filled.push(fields[key]);
  }
  return { patch,filled,kept };
}
