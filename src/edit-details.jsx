import { entryFields } from './editor.jsx';
import { fieldVisible, fieldLabel, today } from './model.js';
import { Field } from './ui.jsx';

const omitted = {
  lot:['lot_no','cutting_date','sort_no','fit','belt_type','cutting_master'],
  batch:['batch_no','width_inches','metres'],
  cut:['layers','main_used','balance_used','marker_metres'],
  jobwork:[]
};

function MoreFields({ entity,settings,row,patch,sheet,balance }) {
  const skip = key=>omitted[entity].includes(key) ||
    (entity==='batch' && key.startsWith('shrink_') && !sheet[key+'_varies']) ||
    (entity==='cut' && key==='remarks' && (balance || sheet.balances.some(b=>b.id===row.id)));
  return <div className="form-grid">
    {entryFields[entity].filter(([key])=>!skip(key) && fieldVisible(settings,entity,key)).map(([key,label,props])=>
      <Field key={key} label={fieldLabel(settings,entity,key,label)} {...props}
        maxLength={key==='remarks'?4000:250} value={row[key] ?? (key==='cut_on'?sheet.cutting_date:key==='waste_metres'?0:'')}
        change={v=>patch({[key]:v})}/>)}
    {settings.field_definitions.filter(f=>f.scope===entity && f.active).map(f=>
      <Field key={f.id} label={f.label} maxLength={2000} value={row.extra?.[f.id]}
        change={v=>patch({extra:{...row.extra,[f.id]:v}})}/>)}
  </div>;
}

export function EditDetails({ settings,sheet,update,change,remove,isAdmin }) {
  const fields = (list,entity,row,balance=false)=><MoreFields {...{sheet,entity,settings,row,balance}}
    patch={values=>change(list,row.id,values)}/>;
  const bale = row=>row.roll==='MIX'?'MIX':sheet.rolls.find(r=>r.id===row.roll)?.bale || 'New bale';
  return <>
    <details className="sheet-card">
      <summary>Lot details &amp; remarks</summary>
      <MoreFields settings={settings} entity="lot" sheet={sheet} row={sheet} patch={update}/>
    </details>
    <details className="sheet-card">
      <summary>Roll &amp; cutting details</summary>
      {sheet.rolls.map((r,i)=><details className="entry-more" key={r.id}>
        <summary>Roll {i+1} · {r.bale || 'New bale'}</summary>
        {fields('rolls','batch',r)}
      </details>)}
      {['rows','balances'].map(list=>sheet[list].map((r,i)=>r.paired ? null :
        <details key={r.id} className="entry-more">
          <summary>{list==='rows'?'Cutting':'Balance'} row {i+1} · {bale(r)}</summary>
          {fields(list,'cut',r,list==='balances')}
          {r.method==='ratio' && <>
            <p>Saved ratios multiply by the layer count. Change a ratio to recalculate that size.</p>
            <div className="form-grid">{sheet.sizes.map(size=><Field key={size} label={'Ratio for size '+size}
              type="number" step="1" min="0" max="1000" value={r.ratios[size] || ''}
              change={v=>change('rows',r.id,{ratios:{...r.ratios,[size]:v},counts:{...r.counts,[size]:Number(v)*Number(r.layers) || ''}})}/>)}</div>
          </>}
        </details>))}
    </details>
    {isAdmin && <details className="sheet-card">
      <summary>Karigar issue &amp; receive · {sheet.jobwork.length}</summary>
      {sheet.jobwork.map((j,i)=><details key={j.id} className="entry-more" open={!j.saved}>
        <summary>{j.worker || 'New jobwork'} · {j.work_type || 'Entry '+(i+1)}</summary>
        {fields('jobwork','jobwork',j)}
        {(isAdmin || !j.saved) && <button className="button delete" type="button" onClick={()=>remove('jobwork',j.id)}>Remove jobwork</button>}
      </details>)}
      <button className="button" type="button" onClick={()=>update({jobwork:[...sheet.jobwork,
        {id:crypto.randomUUID(),issued_on:today(),issued:'',received:0,damaged:0,rate:0}]})}>＋ Add jobwork</button>
    </details>}
  </>;
}
