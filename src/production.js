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

// Distribute metres, never piece counts. Round cumulative amounts so every
// millimetre belongs to one bale even when the row includes waste or balance.
export function apportion(mix,main,balance,waste) {
  const total=roundMetres(main+balance+waste);
  let offset=0;
  return Object.entries(mix).filter(([,v])=>Number(v)>0).map(([id,v])=>{
    const start=offset;
    offset=roundMetres(offset+Number(v));
    const mainPart=total ? roundMetres(main*offset/total)-roundMetres(main*start/total) : 0;
    const usedPart=total ? roundMetres((main+balance)*offset/total)-roundMetres((main+balance)*start/total) : 0;
    return {id,main:roundMetres(mainPart),balance:roundMetres(usedPart-mainPart),waste:roundMetres(Number(v)-usedPart)};
  });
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
export function groupStats(groups,counts) {
  return groups.map(g=>{
    const main=sum(g.sizes.map(s=>counts.get(s)?.main));
    const balance=sum(g.sizes.map(s=>counts.get(s)?.balance));
    return {...g,main,balance,pieces:main+balance,avg:averageMetres(Number(g.metres),main+balance)};
  });
}
export function quantities(cuts,settings) {
  const counts=new Map();
  for(const c of cuts) for(const q of c.quantities) {
    const label=settings.sizes.find(s=>s.id===q.size_id)?.label;
    const row=counts.get(label)||{main:0,balance:0};
    counts.set(label,{main:row.main+Number(q.pieces),balance:row.balance+Number(q.balance_pieces)});
  }
  return counts;
}
export function draftGroups(sheet,data,prior,settings) {
  const counts=quantities(prior||[],settings);
  for(const [list,key,values] of [[sheet.sizes,'main',data.bySize],[sheet.balance_sizes,'balance',data.balanceBySize]]) {
    list.forEach((label,index)=>{
      const row=counts.get(label)||{main:0,balance:0};
      row[key]+=values[index];
      counts.set(label,row);
    });
  }
  return {counts,groups:groupStats(sheet.groups||[],counts)};
}
export function validatePlan(sheet,data) {
  for (const row of data.balanceRows) {
    if(rateSet(row) && (!row.total || !(Number(row.rateMetres)>0))) throw Error('Enter balance pieces and a positive rate, or clear metres per piece.');
  }
  const labels=new Set();
  for(const g of sheet.groups || []) {
    if(!g.sizes.length || !(Number(g.metres)>0)) throw Error('Select sizes and enter allocated metres for each group.');
    for(const s of g.sizes) {
      if(labels.has(s)) throw Error('Size '+s+' belongs to more than one group.');
      labels.add(s);
    }
  }
  if(roundMetres(sum((sheet.groups || []).map(g=>g.metres)))>data.inward) throw Error('Size group allocations exceed total inward fabric.');
  for(const {row,label,remaining} of mixRows(data)) {
    const sources=Object.entries(row.mix||{}).filter(([,v])=>Number(v)>0);
    if(sources.length<2 || sources.some(([id])=>!sheet.rolls.some(r=>r.id===id))) throw Error(label+' needs metres from at least two different bales.');
    if(remaining!==0) throw Error('Check the MIX split for '+label+'. Allocations must match the row fabric.');
  }
}
export function reportTables(details,settings) {
  const lays=[],groups=[];
  for(const lot of details) {
    for(const c of lot.cuts) {
      const bale=hasMix(c) ? mixLabel(c,lot.batches) : lot.batches.find(b=>b.id===c.batch_id)?.batch_no;
      const balance=sum(c.quantities.map(q=>q.balance_pieces));
      const rate=c.balance_rate==null?'':' × '+c.balance_rate+' m/pc';
      lays.push([bale,lot.lot_no,(c.marker_metres ?? '—')+' / '+(c.layers ?? '—'),c.main_used,
        balance+rate+' / '+c.balance_used+' m']);
    }
    if(lot.size_groups===null) {
      groups.push(['Partial lot · allocation omitted',lot.lot_no,'—','—','—']);
      continue;
    }
    groupStats(readGroups(lot,settings),quantities(lot.cuts,settings)).forEach((g,i)=>{
      groups.push([(g.name || 'Group '+(i+1))+' · '+g.sizes.join(', '),lot.lot_no,
        g.main+' + '+g.balance+' = '+g.pieces,Number(g.metres),g.avg==null?'—':Number(g.avg.toFixed(3))]);
    });
  }
  return [
    {title:'Lay lengths and balance fabric',headers:['Bale / MIX split','Lot','Lay m / Layers','Main m','Balance pcs / m'],rows:lays},
    {title:'Size-group averages',headers:['Group / sizes','Lot','Main + balance','Allocated m','Avg m/pc'],rows:groups}
  ].filter(t=>t.rows.length);
}
