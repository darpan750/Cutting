import { averageMetres, reconcile, roundMetres } from './model.js';

export const isMix = row => row.roll==='MIX';
export const rateSet = row => row.rateMetres!=null && row.rateMetres!=='';
export const sum = list=>list.reduce((n,v)=>n+Number(v||0),0);
export const splitMetres = row=>roundMetres(sum(Object.values(row.mix || {})));
export const hasMix = cut => !!Object.keys(cut.mix || {}).length;

export function mixRows(data) {
  const rows=[];
  for(const [list,items] of [['rows',data.regular],['balances',data.balanceRows]]) {
    items.forEach((r,i)=>{
      if(!isMix(r) || r.paired) return;
      const balance=list==='balances' ? r : data.balanceRows.find(b=>b.id===r.id);
      const needed=roundMetres(sum([r.main,balance?.metres,r.waste_metres]));
      rows.push({list,row:r,needed,remaining:roundMetres(needed-splitMetres(r)),label:(list==='rows'?'Cutting':'Balance')+' row '+(i+1)});
    });
  }
  return rows;
}

// Distribute at the precision of the stored metre fields. The largest
// fractional shares get the spare millimetres, so totals reconcile exactly.
function distribute(metres,weights) {
  const total=sum(weights);
  if(!(total>0 && metres>0)) return weights.map(()=>0);
  const mm=Math.round(metres*1000);
  const raw=weights.map(w=>mm*(w/total));
  const parts=raw.map(Math.floor);
  const order=parts.map((v,i)=>({i,remainder:raw[i]-v})).sort((a,b)=>b.remainder-a.remainder);
  const spare=mm-sum(parts);
  for(const {i} of order.slice(0,spare)) parts[i]++;
  return parts.map(n=>n/1000);
}

// Charge dedicated rows first. Then share each MIX row across all remaining
// bales, reducing the pool before the next row (including balance cutting).
export function allocateMix(rolls,regular,balanceRows) {
  // Resolve equal rounding remainders consistently after the database reorders bales.
  if(!regular.some(isMix) && !balanceRows.some(isMix)) return;
  const ordered=[...rolls].sort((a,b)=>String(a.bale).localeCompare(String(b.bale),'en',{numeric:true}));
  const available=ordered.map(r=>Math.max(0,roundMetres(Number(r.metres)-sum([
    r.sample,r.other,r.prior?.used,r.prior?.waste,
    ...regular.filter(c=>c.roll===r.id).flatMap(c=>[c.main,c.waste_metres]),
    ...balanceRows.filter(c=>c.roll===r.id).flatMap(c=>[c.metres,c.paired?0:c.waste_metres])
  ]))));
  for(const {row,needed} of mixRows({regular,balanceRows})) {
    const shares=distribute(Math.min(needed,roundMetres(sum(available))),available);
    row.mix={};
    shares.forEach((share,i)=>{
      if(share>0) row.mix[ordered[i].id]=share;
      available[i]=roundMetres(available[i]-share);
    });
    const paired=balanceRows.find(b=>b.paired && b.id===row.id);
    if(paired) paired.mix=row.mix;
  }
}

// A legacy entry can contain regular and balance quantities together.
// Split the saved consumption without duplicating the piece counts.
export function apportion(mix,main,balance,waste) {
  const ids=Object.keys(mix).sort();
  const weights=ids.map(id=>Number(mix[id]));
  const available=roundMetres(sum(weights));
  const mainParts=distribute(Math.min(available,main),weights);
  const remaining=weights.map((v,i)=>roundMetres(v-mainParts[i]));
  const balanceParts=distribute(Math.min(roundMetres(sum(remaining)),balance),remaining);
  return ids.map((id,i)=>({id,main:mainParts[i],balance:balanceParts[i],waste:roundMetres(remaining[i]-balanceParts[i])}));
}

export function baleCuts(cuts,id) {
  return cuts.flatMap(c=>{
    if(!hasMix(c)) return c.batch_id===id ? [c] : [];
    const share=apportion(c.mix,Number(c.main_used),Number(c.balance_used),Number(c.waste_metres)).find(v=>v.id===id);
    return share ? [{...c,main_used:share.main,balance_used:share.balance,waste_metres:share.waste,quantities:c.batch_id===id ? c.quantities : []}] : [];
  });
}
export function baleStats(cuts,batch) {
  const lines=baleCuts(cuts,batch.id);
  const stats=reconcile([batch],lines);
  if(lines.some(hasMix)) stats.average=null;
  return stats;
}
export function mixLabel(cut,batches) {
  return 'MIX · '+Object.entries(cut.mix || {}).filter(([,v])=>Number(v)>0).map(([id,v])=>(batches.find(b=>b.id===id)?.batch_no || '?')+' '+v+' m').join(' + ');
}
export function readGroups(lot,settings) {
  return (lot.size_groups || []).map(g=>({...g,sizes:g.sizes.map(id=>settings.sizes.find(s=>s.id===id)?.label).filter(Boolean)}));
}
// Each run has one measured length. Within a run split by actual pieces,
// keeping main and balance metres separate even for combined legacy entries.
function addUsage(counts,items,key,metres) {
  const total=sum(items.map(([,pieces])=>pieces));
  for(const [size,pieces] of items) {
    const prev=counts.get(size) || {main:0,balance:0,mainMetres:0,balanceMetres:0};
    const used=total ? Number(metres||0)*Number(pieces||0)/total : 0;
    const fabric=key+'Metres';
    counts.set(size,{...prev,[key]:prev[key]+Number(pieces||0),[fabric]:prev[fabric]+used});
  }
}

export function quantities(cuts,settings) {
  const sizes=new Map(settings?.sizes.map(s=>[s.id,s.label]));
  const counts=new Map();
  for(const c of cuts) {
    const items=key=>c.quantities.map(q=>[sizes.get(q.size_id),q[key]]);
    addUsage(counts,items('pieces'),'main',c.main_used);
    addUsage(counts,items('balance_pieces'),'balance',c.balance_used);
  }
  return counts;
}

// Share only positive fabric outside measured cuts. Every piece, including
// ungrouped and balance pieces, has the same share. Round only for display.
export function fabricPerPiece(outside,pieces) {
  return pieces>0 ? Math.max(0,outside)/pieces : 0;
}

export function groupStats(groups,counts,outside=0) {
  const perPiece=fabricPerPiece(outside,sum([...counts.values()].map(v=>v.main+v.balance)));
  const grouped=new Set(groups.flatMap(g=>g.sizes));
  // Keep each column reconciled with its own measured total. Include
  // unassigned sizes in rounding so an incomplete group never takes their share.
  const allocate=key=>{
    const weights=groups.map(g=>sum(g.sizes.map(s=>counts.get(s)?.[key])));
    weights.push(sum([...counts].filter(([s])=>!grouped.has(s)).map(([,v])=>v[key])));
    return distribute(roundMetres(sum(weights)),weights);
  };
  const regular=allocate('mainMetres'),balances=allocate('balanceMetres');
  return groups.map((g,i)=>{
    const mainMetres=regular[i],balanceMetres=balances[i];
    const mainSplit=distribute(mainMetres,g.sizes.map(s=>counts.get(s)?.mainMetres || 0));
    const balanceSplit=distribute(balanceMetres,g.sizes.map(s=>counts.get(s)?.balanceMetres || 0));
    const breakdown=g.sizes.map((size,j)=>({
      size,main:counts.get(size)?.main || 0,balance:counts.get(size)?.balance || 0,
      mainMetres:mainSplit[j],balanceMetres:balanceSplit[j]
    }));
    const main=sum(breakdown.map(s=>s.main)),balance=sum(breakdown.map(s=>s.balance));
    const metres=roundMetres(mainMetres+balanceMetres);
    const pieces=main+balance;
    const share=perPiece*pieces;
    const allocated=metres+share;
    return {...g,metres,main,balance,mainMetres,balanceMetres,breakdown,
      pieces,share,allocated,avg:averageMetres(allocated,pieces)};
  });
}

export function draftGroups(sheet,data) {
  const counts=new Map(sheet.priorSizes || []);
  for(const [sizes,rows,key] of [[sheet.sizes,data.regular,'main'],[sheet.balance_sizes||[],data.balanceRows,'balance']]) {
    for(const r of rows) addUsage(counts,sizes.map(s=>[s,Object.hasOwn(r.counts,s)?r.counts[s]:0]),key,key==='main'?r.main:r.metres);
  }
  const measured=roundMetres(data.main+data.balance+sum(data.rolls.flatMap(r=>[r.prior?.main,r.prior?.balance])));
  const outside=roundMetres(data.inward-measured);
  const groups=groupStats(sheet.groups||[],counts,outside);
  return {counts,groups,measured,ungrouped:roundMetres(measured-sum(groups.map(g=>g.metres))),
    outside,waste:roundMetres(data.waste+sum(data.rolls.map(r=>r.prior?.waste)))};
}

export function savedGroups(data) {
  return data.plan.groups.map(({name,sizes,metres})=>({name,sizes,metres}));
}

export function validatePlan(sheet,data) {
  for (const row of data.balanceRows) {
    if(rateSet(row) && (!row.total || !(Number(row.rateMetres)>0))) throw Error('Enter balance pieces and a positive rate, or clear metres per piece.');
  }
  const labels=new Set();
  for(const g of data.plan.groups) {
    if(!g.sizes.length || !g.pieces) throw Error('Choose sizes with pieces for each group, or remove the empty group.');
    for(const s of g.sizes) {
      if(labels.has(s)) throw Error('Size '+s+' belongs to more than one group.');
      labels.add(s);
    }
  }
  for(const {row,label,needed,remaining} of mixRows(data)) {
    if(!needed && !row.total && !row.saved) continue;
    if(!(needed>0)) throw Error(label+' needs fabric usage. Enter layers and a lay length, main metres or balance metres per piece.');
    if(remaining>0) throw Error(label+' is short by '+remaining+' m. Check inward fabric and the other cuts before saving.');
  }
}
export function reportTables(details,settings) {
  const lays=[],groups=[],teams=[],outside=[];
  for(const lot of details) {
    for(const c of lot.cuts) {
      const bale=hasMix(c) ? mixLabel(c,lot.batches) : lot.batches.find(b=>b.id===c.batch_id)?.batch_no;
      const balance=sum(c.quantities.map(q=>q.balance_pieces));
      const rate=c.balance_rate==null?'':' × '+c.balance_rate+' m/pc';
      lays.push([bale,lot.lot_no,(c.marker_metres ?? '—')+' / '+(c.layers ?? '—'),c.main_used,
        balance+rate+' / '+c.balance_used+' m']);
    }
    const full=lot.size_groups!==null;
    const stats=reconcile(lot.batches,lot.cuts);
    const measured=roundMetres(stats.main+stats.balance);
    teams.push([lot.lot_no,settings.hidden_fields?.includes('lot.cutting_master')?'—':lot.cutting_master || '—',lot.jobber || '—',
      measured,full?roundMetres(stats.inward-measured):'Partial lot']);
    if(full) outside.push([lot.lot_no,roundMetres(sum(lot.batches.map(b=>b.sample_metres))),
      roundMetres(sum(lot.batches.map(b=>b.other_metres))),stats.waste,stats.remaining]);
    if(!full) {
      groups.push(['Partial lot · allocation omitted',lot.lot_no,'—','—','—','—','—']);
      continue;
    }
    groupStats(readGroups(lot,settings),quantities(lot.cuts,settings),roundMetres(stats.inward-measured)).forEach((g,i)=>{
      groups.push([(g.name || 'Group '+(i+1))+' · '+g.sizes.join(', '),lot.lot_no,
        g.main+' + '+g.balance+' = '+g.pieces,g.metres,roundMetres(g.share),roundMetres(g.allocated),g.avg==null?'—':Number(g.avg.toFixed(3))]);
    });
  }
  return [
    {title:'Cutting team and fabric',headers:['Lot','Cutting Master','Jobber','Cutting m','Outside cut m'],rows:teams},
    {title:'Outside cutting',headers:['Lot','Sample m','Other m','Waste m','Difference m'],rows:outside},
    {title:'Lay lengths and balance fabric',headers:['Bale / MIX split','Lot','Lay m / Layers','Main m','Balance pcs / m'],rows:lays},
    {title:'Size-group averages',headers:['Group / sizes','Lot','Main + balance','Cut m','Share m','Allocated m','Avg m/pc'],rows:groups}
  ].filter(t=>t.rows.length);
}
