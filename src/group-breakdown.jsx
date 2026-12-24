import { number, roundMetres } from './model.js';
import { metres } from './ui.jsx';
import { fabricPerPiece } from './production.js';
import './group-breakdown.css';

function SizeBreakdown({ group }) {
  if(!group.sizes.length) return null;
  return <details className="size-detail">
    <summary>Size breakdown</summary>
    <div className="size-detail-grid">
      <div><span>Size</span><span>Regular</span><span>Balance</span><span>Total</span></div>
      {group.breakdown.map(s=><div key={s.size}>
        <b>{s.size}</b>
        <span>{number(s.main)} pcs<small>{metres(s.mainMetres)}</small></span>
        <span>{number(s.balance)} pcs<small>{metres(s.balanceMetres)}</small></span>
        <span>{number(s.main+s.balance)} pcs<small>{metres(roundMetres(s.mainMetres+s.balanceMetres))}</small></span>
      </div>)}
    </div>
  </details>;
}

function GroupFigures({group:g,index}) {
  return <div className="group-figures" aria-live="polite">
    <div><span>Regular</span><strong>{number(g.main)} pcs</strong><small>{metres(g.mainMetres)}</small></div>
    <div><span>Balance</span><strong>{number(g.balance)} pcs</strong><small>{metres(g.balanceMetres)}</small></div>
    <div className="group-combined"><span>Measured</span><strong>{number(g.pieces)} pcs</strong>
      <output aria-label={'Group '+(index+1)+' metres'}>{metres(g.metres)}</output></div>
    <div className="group-average"><span>Average</span><strong>{g.avg==null?'—':g.avg.toFixed(3)} <small>m/pc</small></strong>
      <small>{g.pieces ? metres(g.allocated)+' ÷ '+number(g.pieces) : 'Choose sizes'}</small></div>
    <div className="group-share">
      <span>Cut <b>{metres(g.metres)}</b></span>
      <span>+ Share <b>{metres(g.share)}</b></span>
      <span>= Allocated <b>{metres(g.allocated)}</b></span>
    </div>
  </div>;
}

function SizeChip({size,counts,edit,active,locked,toggle}) {
  const {main=0,balance=0}=counts.get(size) || {};
  const note=balance ? main ? '+'+number(balance)+' bal' : 'Balance only' : '';
  const info='Size '+size+' · '+number(main)+' regular · '+number(balance)+' balance';
  const content=<>{size}{note && <small>{note}</small>}</>;
  if(!edit) return <span title={info}>{content}</span>;
  return <button type="button" aria-label={size} aria-pressed={active} disabled={locked}
    title={locked?'Already selected in another group':info} onClick={toggle}>{content}</button>;
}

export function GroupBreakdown({groups,counts,update}) {
  const edit=!!update;
  const options=[...new Set([...counts.keys(),...groups.flatMap(g=>g.sizes)])].filter(Boolean)
    .sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
  const selected=new Set(groups.flatMap(g=>g.sizes));
  const missing=options.filter(s=>!selected.has(s) && (counts.get(s)?.main || counts.get(s)?.balance));
  return <div className="group-breakdown">
    {groups.map((g,i)=>{
      const title='Group '+(i+1);
      return <section key={i} className="group-entry" aria-label={title+' breakdown'}>
        <div className="group-columns">
          <div className="group-setup">
            {edit ? <div className="group-name">
              <label>{title}<input maxLength={60} placeholder="Name (optional)" value={g.name || ''}
                onChange={e=>update(i,{name:e.target.value})}/></label>
              <button type="button" className="group-remove" aria-label={'Remove group '+(i+1)} onClick={()=>update(i,null)}>Remove</button>
            </div> : <h3>{g.name || title}</h3>}
            <div className="group-sizes" role="group" aria-label={title+' sizes'}>
              {(edit?options:g.sizes).map(size=>{
                const active=g.sizes.includes(size);
                return <SizeChip key={size} {...{size,counts,edit,active}} locked={!active && selected.has(size)}
                  toggle={()=>update(i,{sizes:options.filter(v=>v===size?!active:g.sizes.includes(v))})}/>;
              })}
            </div>
          </div>
          <GroupFigures group={g} index={i}/>
        </div>
        <SizeBreakdown group={g}/>
      </section>;
    })}
    {!!missing.length && <p className="missing-sizes">Ungrouped sizes · {missing.join(', ')}</p>}
  </div>;
}

export function GroupSummary({groups,measured,pieces,inward,sample,other,waste,remaining}) {
  const outside=roundMetres(inward-measured);
  const ungrouped=roundMetres(measured-groups.reduce((n,g)=>n+g.metres,0));
  const unassigned=pieces-groups.reduce((n,g)=>n+g.pieces,0);
  return <div className="group-summary">
    <div className="allocation-summary">
      <div>Measured cutting <strong>{metres(measured)} · {number(pieces)} pcs</strong></div>
      <div>Ungrouped <strong>{metres(ungrouped)} · {number(unassigned)} pcs</strong></div>
      <div>Outside cutting <strong className={outside<0?'over':''}>{metres(outside)}</strong></div>
    </div>
    {outside>0 && pieces>0 && <p><strong>Share per piece</strong> · {metres(outside)} ÷ {number(pieces)} = {fabricPerPiece(outside,pieces).toFixed(5)} m/pc.
      Each group gets this share for every regular and balance piece. Ungrouped pieces keep their share.</p>}
    {outside<0 && <p className="over">Cutting exceeds inward fabric. No extra metres are shared.</p>}
    <p>Outside cutting includes sample {metres(sample)}, other {metres(other)}, waste {metres(waste)} and fabric difference {metres(remaining)}.</p>
  </div>;
}
