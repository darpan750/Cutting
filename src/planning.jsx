import { mixRows, sum } from './production.js';
import { number } from './model.js';
import { metres } from './ui.jsx';
import './planning.css';

export function Planning({sheet,data,update}) {
  const mixes=mixRows(data);
  const {groups,counts,measured,ungrouped,outside,waste}=data.plan;
  const sizes=[...new Set([...counts.keys(),...groups.flatMap(g=>g.sizes)])].filter(Boolean)
    .sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
  const patch=(i,values)=>update({groups:sheet.groups.map((g,j)=>i===j?{...g,...values}:g)});
  return <>
    {mixes.length>0 && <section className="sheet-card planning">
      <h2>MIX fabric by bale</h2>
      <p>Each row draws from the fabric left on each bale after dedicated cuts, samples, other use and waste. MIX cutting draws first, then MIX balance pieces.</p>
      {mixes.some(({row})=>row.saved) && <p>Saving this edit updates existing MIX rows with the splits shown below.</p>}
      {mixes.map(({row,label,needed,remaining})=><div key={row.id} className="plan-line">
        <strong>{label} · {metres(needed)} needed</strong>
        <div className="mix-sources">{sheet.rolls.map((r,i)=>row.mix?.[r.id]>0 &&
          <span key={r.id}>{r.bale || 'Roll '+(i+1)} <b>{metres(row.mix[r.id])}</b></span>)}</div>
        <strong className={remaining>0?'over':''}>{remaining>0?'Short by '+metres(remaining):needed?'Matched':'Enter fabric usage'}</strong>
      </div>)}
    </section>}
    <section className="sheet-card planning">
      <div className="sheet-line"><h2>Size-group averages</h2>
        <button type="button" className="button" onClick={()=>update({groups:[...sheet.groups,{name:'',sizes:[]}]})}>＋ Add group</button>
      </div>
      {groups.length>0 && <>
        <p>Select sizes to calculate main and balance metres automatically. Rows covering several groups are split by piece count.</p>
        {groups.map((g,i)=><div className="plan-line" key={i}>
          <label>Group {i+1}<input maxLength={60} placeholder="Name (optional)" value={g.name || ''} onChange={e=>patch(i,{name:e.target.value})}/></label>
          <div className="group-sizes" role="group" aria-label={'Group '+(i+1)+' sizes'}>
            {sizes.map(s=>{
              const active=g.sizes.includes(s);
              return <button type="button" key={s} aria-pressed={active} disabled={!active && groups.some(other=>other.sizes.includes(s))}
                onClick={()=>patch(i,{sizes:sizes.filter(v=>v===s?!active:g.sizes.includes(v))})}>{s}</button>;
            })}
          </div>
          <div className="plan-result">Allocated (m)<output aria-label={'Group '+(i+1)+' metres'}>{metres(g.metres)}</output></div>
          <div>{number(g.main)} + {number(g.balance)} = {number(g.pieces)} pcs<br/><strong>{g.avg?.toFixed(3) ?? '—'} m/pc</strong></div>
          <button type="button" className="button small" aria-label={'Remove group '+(i+1)} onClick={()=>update({groups:sheet.groups.filter((_,j)=>j!==i)})}>Remove</button>
        </div>)}
        <div className="allocation-summary">
          <div>Measured cutting <strong>{metres(measured)}</strong></div>
          <div>Ungrouped <strong>{metres(ungrouped)} · {number(sum([...counts.values()].map(v=>v.main+v.balance))-sum(groups.map(g=>g.pieces)))} pcs</strong></div>
          <div>Outside cutting <strong className={outside<0?'over':''}>{metres(outside)}</strong></div>
        </div>
        <p>Outside cutting includes sample {metres(data.sample)}, other {metres(data.other)}, waste {metres(waste)} and fabric difference {metres(data.remaining)}.</p>
      </>}
    </section>
  </>;
}
