import { draftGroups, mixRows, sum } from './production.js';
import { number, roundMetres } from './model.js';
import { metres } from './ui.jsx';
import './planning.css';

const decimal={type:'number',inputMode:'decimal',step:0.001,min:0,max:100000000};

export function Planning({sheet,data,prior,settings,change,update}) {
  const mixes=mixRows(data);
  const {groups,counts}=draftGroups(sheet,data,prior,settings);
  const unallocated=roundMetres(data.inward-sum(groups.map(g=>g.metres)));
  const sizes=[...new Set([...counts.keys(),...groups.flatMap(g=>g.sizes)])].filter(Boolean)
    .sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
  const patch=(i,values)=>update({groups:sheet.groups.map((g,j)=>i===j?{...g,...values}:g)});
  return <>
    {mixes.length>0 && <section className="sheet-card planning">
      <h2>MIX fabric by bale</h2>
      <p>Enter metres from at least two bales for each MIX row. Include any waste in the split.</p>
      {mixes.map(({row,list,label,needed,remaining})=><div key={row.id} className="plan-line">
        <strong>{label} · {metres(needed)} needed</strong>
        {sheet.rolls.map((r,i)=><label key={r.id}>{r.bale || 'Roll '+(i+1)} (m)
          <input {...decimal} aria-label={label+' bale '+(i+1)+' metres'} placeholder="0.00" value={row.mix?.[r.id] ?? ''}
            onChange={e=>change(list,row.id,{mix:{...row.mix,[r.id]:e.target.value}})}/>
        </label>)}
        <strong className={remaining<0?'over':''}>{remaining===0?'Matched':metres(Math.abs(remaining))+(remaining<0?' over':' left to split')}</strong>
      </div>)}
    </section>}
    <section className="sheet-card planning">
      <div className="sheet-line"><h2>Size-group averages</h2>
        <button type="button" className="button" onClick={()=>update({groups:[...sheet.groups,{name:'',sizes:[],metres:''}]})}>＋ Add group</button>
      </div>
      {groups.length>0 && <>
        <p>Choose sizes once each. Allocate inward fabric across groups. Each average includes regular and balance pieces.</p>
        {groups.map((g,i)=><div className="plan-line" key={i}>
          <label>Group {i+1}<input maxLength={60} placeholder="Name (optional)" value={g.name || ''} onChange={e=>patch(i,{name:e.target.value})}/></label>
          <div className="group-sizes" role="group" aria-label={'Group '+(i+1)+' sizes'}>
            {sizes.map(s=>{
              const active=g.sizes.includes(s);
              return <button type="button" key={s} aria-pressed={active} disabled={!active && groups.some(other=>other.sizes.includes(s))}
                onClick={()=>patch(i,{sizes:sizes.filter(v=>v===s?!active:g.sizes.includes(v))})}>{s}</button>;
            })}
          </div>
          <label>Allocated (m)<input {...decimal} aria-label={'Group '+(i+1)+' metres'} required min={0.001} placeholder="0.00" value={g.metres}
            onChange={e=>patch(i,{metres:e.target.value})}/></label>
          <div>{number(g.main)} + {number(g.balance)} = {number(g.pieces)} pcs<br/><strong>{g.avg?.toFixed(3) ?? '—'} m/pc</strong></div>
          <button type="button" className="button small" aria-label={'Remove group '+(i+1)} onClick={()=>update({groups:sheet.groups.filter((_,j)=>j!==i)})}>Remove</button>
        </div>)}
        <strong className={unallocated<0?'over':''}>{metres(Math.abs(unallocated))} {unallocated<0?'over inward':'unallocated'} · {number(sum([...counts.values()].map(v=>v.main+v.balance))-sum(groups.map(g=>g.pieces)))} ungrouped pcs</strong>
      </>}
    </section>
  </>;
}
