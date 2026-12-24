import { GroupBreakdown, GroupSummary } from './group-breakdown.jsx';
import { mixRows, sum } from './production.js';
import { number } from './model.js';
import { metres } from './ui.jsx';
import './planning.css';

export function Planning({sheet,data,update}) {
  const mixes=mixRows(data);
  const {groups,counts,measured,waste}=data.plan;
  const patch=(i,values)=>update({groups:values===null
    ? sheet.groups.filter((_,j)=>j!==i)
    : sheet.groups.map((g,j)=>i===j?{...g,...values}:g)});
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
    <section className="sheet-card planning group-planner" tabIndex={-1}>
      <div className="sheet-line"><h2>Size-group averages</h2>
        <button type="button" className="button" onClick={()=>update({groups:[...sheet.groups,{name:'',sizes:[]}]})}>＋ Add group</button>
      </div>
      {groups.length>0 && <>
        <p>Select a size once to include its regular and balance pieces. Shared rows split metres by piece count.</p>
        <GroupBreakdown groups={groups} counts={counts} update={patch}/>
        <GroupSummary {...{groups,measured,waste}} pieces={sum([...counts.values()].map(v=>v.main+v.balance))}
          inward={data.inward} sample={data.sample} other={data.other} remaining={data.remaining}/>
      </>}
    </section>
  </>;
}
