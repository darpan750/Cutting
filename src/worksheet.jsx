import { moveWorksheetFocus } from './worksheet-keys.js';
import { Planning } from './planning.jsx';
import { rateSet, mixLabel } from './production.js';
import { useEffect, useRef, useState, useId } from 'react';
import { rpc } from './api.js';
import { fieldLabel, fieldVisible, number } from './model.js';
import { DataTable, Dialog, ErrorNotice, FabricDifference, Field, metres as m } from './ui.jsx';
import { SizePicker } from './size-picker.jsx';
import { DesignFields } from './design.jsx';
import { EditDetails } from './edit-details.jsx';
import { editSheet,editPayload } from './edit-sheet.js';
import { belts, previousDesign, choices, fabrics, fits, photoKeys } from './design-options.js';
import { editDraft, repeatDetails } from './repeat.js';
import { additionSheet, projectedTotals, addRoll, blankSheet, layerWidth, maxParts, measure, shrinkages, newBalance, newRow, removeRoll, setParts, productionPayload, upgradeDraft } from './worksheet.js';

const masters=['DAULAT MASTER'];
const jobbers=['FIROZ BHAI','VISHAL BHAI','SHARAD BHAI','NARESH BHAI','SANJAY BHAI','RANJAN BEN','AYODHYA'];

function WorksheetList({label,value='',names,options:items,change,required=false}) {
  const id=useId();
  const [open,show]=useState(false);
  const [active,highlight]=useState(-1);
  const entries=items || choices(names,'Select name',value);
  const options=entries.slice(1).map(([key])=>key);
  const display=key=>entries.find(([k])=>k===key)?.[1] || key;
  const list=useRef(null);
  useEffect(()=>{
    if(open && active>=0)list.current?.children[active]?.scrollIntoView({block:'nearest',inline:'nearest'});
  },[active,open]);
  const start=()=>{highlight(options.indexOf(value));show(true)};
  const pick=name=>{change(name);show(false)};
  function keydown(e){
    const {key}=e;
    if(key==='ArrowDown'||key==='ArrowUp'){
      e.preventDefault();
      const i=active<0?(key==='ArrowDown'?0:options.length-1):(active+(key==='ArrowDown'?1:-1)+options.length)%options.length;
      show(true);highlight(i);
    }else if(key==='Enter'||key===' '){
      e.preventDefault();
      if(!open)start();else if(options.length)pick(options[active<0?0:active]);
    }else if(key==='Escape'||key==='ArrowRight'||key==='ArrowLeft'||key==='Tab'){
      if(open && key==='Tab' && active>=0)pick(options[active]);
      show(false);
    }else if(key==='Backspace'||key==='Delete'){e.preventDefault();pick('');highlight(-1)}
    else if(/^[a-z]$/i.test(key)&&!e.ctrlKey&&!e.metaKey){
      const i=options.findIndex(n=>display(n).toUpperCase().startsWith(key.toUpperCase()));
      if(i>=0){show(true);highlight(i)}
    }
  }
  return <div className="field crew-list">
    <label htmlFor={id}>{label}{required&&<span aria-hidden="true" className="required"> *</span>}</label>
    <input id={id} role="combobox" aria-controls={id+'-list'} aria-expanded={open}
      aria-activedescendant={open&&active>=0?id+'-'+active:undefined} inputMode="none"
      value={value?display(value):''} required={required} onChange={()=>{}} placeholder={entries[0][1]} autoComplete="off"
      onFocus={start} onClick={start} onBlur={()=>show(false)} onKeyDown={keydown}/>
    {open&&<div ref={list} role="listbox" id={id+'-list'} aria-label={label+' choices'}>
      {options.map((name,i)=><div role="option" aria-selected={i===active} key={name} id={id+'-'+i}
        onMouseDown={e=>e.preventDefault()} onClick={()=>pick(name)}>{display(name)}</div>)}
      <button type="button" tabIndex={-1} onMouseDown={e=>e.preventDefault()} onClick={()=>pick('')}>Clear selection</button>
    </div>}
  </div>;
}
const decimal = { type:'number', inputMode:'decimal', min:0, step:0.001, max:100000000 };
const integer = { ...decimal, inputMode:'numeric', step:1 };
const baleLabel = (roll,i) => roll.bale.trim() || 'Roll ' + (i+1);
const qty = value => number(value) + ' pcs';

function Cell({ label, value, change, ...props }) {
  return <input aria-label={label} value={value ?? ''} onChange={e => change(e.target.value)} {...props}/>;
}

function PartsCell({ label, value, change, warn }) {
  // Keep incomplete edits local so typing e.g. 12 over two filled parts is safe.
  const [pending,setPending] = useState(null);
  return <Cell label={label} {...integer} min={1} max={maxParts}
    title="One cutting row per part" value={pending?.text ?? value}
    onFocus={e => e.target.select()}
    change={text => {
      try { change(text); setPending(null); }
      catch (error) { setPending({ text,error }); }
    }}
    onBlur={() => {
      if (pending?.text) warn(pending.error);
      setPending(null);
    }}/>;
}

function Remove({ label, click, disabled }) {
  return <button className="remove-line" type="button" aria-label={label} title={label} onClick={click} disabled={disabled}>
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7"/>
    </svg>
  </button>;
}

function FillSizes({ sheet, close, apply, balance = false }) {
  const [row, setRow] = useState(sheet.rows[0].id);
  const [value, setValue] = useState('');
  return <Dialog title="Fill All Sizes" close={close}>
    <form onSubmit={e => { e.preventDefault(); apply(row,value); close(); }}>
      <div className="dialog-body form-grid">
        <Field label={balance ? 'Balance row' : 'Cutting row'} value={row} change={setRow} options={sheet.rows.map((r,i) =>
          [r.id, 'Row ' + (i+1) + ' · ' + (sheet.rolls.find(b => b.id === r.roll)?.bale || 'Unnumbered bale')])}/>
        <Field label="Pieces per size" {...integer} required value={value} change={setValue}/>
        <p className="muted">Replaces all {sheet.sizes.length} {balance ? 'balance' : 'regular'} quantities on this row.</p>
      </div>
      <div className="dialog-footer"><button className="button" type="button" onClick={close}>Cancel</button>
        <button className="button primary">Fill row</button></div>
    </form>
  </Dialog>;
}

function BaleDifferences({ data }) {
  return <section className="bale-differences" aria-label="Fabric difference by bale">
    <h3>Fabric difference by bale</h3>
    <div className="bale-line bale-head"><span>Bale No.</span><span>Inward − used</span><span>Difference</span></div>
    {data.rolls.map((r,i) => <div className="bale-line" key={r.id}>
      <b>{baleLabel(r,i)}</b>
      <span>{r.metres ? m(r.metres) + ' − ' + m(r.used) + ((r.waste || r.prior?.waste) ? ' − '+m(r.waste || r.prior.waste)+' waste' : '') : 'Enter metres'}</span>
      {r.metres ? <FabricDifference value={r.remaining}/> : <span>—</span>}
    </div>)}
    <div className="bale-line bale-net"><b>Lot net</b>
      <span>{m(data.inward)} − {m(data.consumed)}{data.waste ? ' − '+m(data.waste)+' waste' : ''}</span>
      {data.rolls.every(r => r.metres) ? <strong>{m(data.remaining)}</strong> : <span>—</span>}
    </div>
  </section>;
}

function Summary({ sheet, data, update, append }) {
  const totals = append ? projectedTotals(data) : data;
  const automatic = sheet.rows.every(r => r.main === '' && r.lay==null);
  return <div className="sheet-summary">
    <section className="sheet-card">
      <h2>{append ? 'Lot fabric consumption' : 'Fabric Consumption'}</h2>
      <div><span>Main cutting</span>
        <label className="factor">{append ? 'Lay multiplier' : automatic ? number(sheet.lay) + ' × ' + number(data.layers) + ' ×' : 'Auto rows ×'}
          <Cell label="Lay multiplier" {...integer} min={1} max={100} required readOnly={!!append?.lot.lay_multiplier} value={sheet.multiplier} change={v => update({ multiplier:v })}/></label>
        <span>{m(totals.main)}</span></div>
      <div><span>Sample used</span><span>{m(data.sample)}</span></div>
      <div><span>Balance cutting</span><span>{m(totals.balance)}</span></div>
      <div><span>Other</span><span>{m(data.other)}</span></div>
      <div className="result"><span>Total consumed</span><strong>{m(data.consumed)}</strong></div>
    </section>
    <section className="sheet-card">
      <h2>{append ? 'Lot after saving' : 'Cutting Summary'}</h2>
      {append && <div><span>New pieces</span><strong>+{number(data.pieces)}</strong></div>}
      {totals.waste>0 && <div><span>Waste</span><span>{m(totals.waste)}</span></div>}
      <div><span>Regular pieces</span><span>{number(totals.mainPieces)}</span></div>
      <div><span>Balance pieces</span><span>{number(totals.balancePieces)}</span></div>
      <BaleDifferences data={data}/>
      <div><span>Average</span><small>{m(totals.inward)} ÷ {qty(totals.pieces)}</small>
        <strong>{totals.average === null ? '—' : totals.average.toFixed(3) + ' m/pc'}</strong></div>
      <div className="result grand" aria-live="polite"><span>Total cutting</span><strong>{qty(totals.pieces)}</strong></div>
    </section>
  </div>;
}

function PrintSheet({ sheet, data, showWidth, showNarration, showSort }) {
  const source=r=>r.roll==='MIX'?mixLabel(r,sheet.rolls.map(b=>({...b,batch_no:b.bale}))):bale(r.roll);
  const bale = id => sheet.rolls.find(r => r.id === id)?.bale;
  return <section className="print-only print-sheet">
    <h1>Jeans Cutting Book · {sheet.lot_no || 'Draft'}</h1>
    <p>Cutting Master · {sheet.cutting_master || '—'} &nbsp; Jobber · {sheet.jobber || '—'}</p>
    {sheet.repeat_lot_no && <p>Repeat Lot No. {sheet.repeat_lot_no}</p>}
    {photoKeys.map((key,i)=>sheet[key] && <img key={key} className="print-design" src={'data:image/jpeg;base64,' + sheet[key]} alt={'Design photo '+(i+1)}/>)}
    <p>{[sheet.cutting_date,sheet.sort_no && 'Sort ' + sheet.sort_no,sheet.colour && 'Fabric '+sheet.colour,sheet.fit,sheet.belt_type && 'Belt '+sheet.belt_type,sheet.lay && 'Lay ' + m(sheet.lay)].filter(Boolean).join(' · ')}</p>
    <p>{shrinkages.filter(([key])=>sheet[key] !== '' && sheet[key] != null).map(([key,label,unit])=>label+' '+sheet[key]+' '+unit).join(' · ')}</p>
    <h2>Fabric difference by bale</h2>
    <DataTable label="Print rolls" headings={[...(showSort?['Sort No.']:[]),'Bale No.','Parts',...(showWidth?['Layer width (in)']:[]),'Inward','Main cutting','Sample','Balance cutting','Other','Total used','Difference']}>
      <tbody>{data.rolls.map((r,i) => <tr key={r.id}>{showSort&&<td>{r.sort_no || sheet.sort_no || '—'}</td>}<th>{baleLabel(r,i)}</th><td>{r.p}</td>
        {showWidth && <td>{r.width_inches || '—'}</td>}
        <td>{r.metres ? m(r.metres) : '—'}</td><td>{m(r.main)}</td><td>{m(r.sample)}</td>
        <td>{m(r.balance)}</td><td>{m(r.other)}</td><td>{m(r.used)}</td>
        <td>{r.metres ? <FabricDifference value={r.remaining}/> : '—'}</td></tr>)}</tbody>
      <tfoot><tr><th colSpan={2+Number(showWidth)+Number(showSort)}>Lot net</th><td>{m(data.inward)}</td><td>{m(data.main)}</td>
        <td>{m(data.sample)}</td><td>{m(data.balance)}</td><td>{m(data.other)}</td>
        <td>{m(data.consumed)}</td><td>{data.rolls.every(r => r.metres) ? m(data.remaining) : '—'}</td></tr></tfoot>
    </DataTable>
    {showNarration && sheet.remarks && <p className="remarks"><strong>Narration</strong><br/>{sheet.remarks}</p>}
    {sheet.washing_program && <p className="remarks"><strong>Washing Program</strong><br/>{sheet.washing_program}</p>}
    <h2>Size-wise Cutting</h2>
    {data.regular.map(row => <p key={row.id}><b>Bale {source(row)}</b> · {sheet.sizes.map(s =>
      s + ' × ' + (Object.hasOwn(row.counts,s) && row.counts[s] || 0)).join(' / ')} · {qty(row.total)} · Lay {m(row.lay ?? sheet.lay)} × {number(row.layers)} layers · {m(row.main)}</p>)}
    <h2>Balance Pieces</h2>
    {data.balances.map(b => <p key={b.id}><b>Bale {source(b)}</b> · {sheet.balance_sizes.filter(s => Number(b.counts[s])>0).map(s => s+' × '+b.counts[s]).join(', ')} · {qty(b.total)} {rateSet(b) && '× '+b.rateMetres+' m/pc'} · {m(b.metres)} · {b.details}</p>)}
    <p>{qty(data.balancePieces)} · {m(data.balance)}</p>
    {data.plan.groups.map((g,i)=><p key={i}>{g.name || 'Group '+(i+1)} · Sizes {g.sizes.join(', ')} · Regular {qty(g.main)} ({m(g.mainMetres)}) · Balance {qty(g.balance)} ({m(g.balanceMetres)}) · Cut {m(g.metres)} + Share {m(g.share)} = {m(g.allocated)} / {qty(g.pieces)} = {g.avg?.toFixed(3) ?? '—'} m/pc</p>)}
    <p>Outside cutting {m(data.plan.outside)} · Fabric difference {m(data.remaining)}</p>
    <p>Consumption {m(data.main)} main + {m(data.sample)} sample + {m(data.balance)} balance + {m(data.other)} other = {m(data.consumed)}</p>
    <p>Average {data.pieces ? m(data.inward)+' ÷ '+qty(data.pieces)+' = '+data.average.toFixed(3)+' m/pc' : '—'}</p>
    <h2>Total cutting {qty(data.mainPieces)} regular + {qty(data.balancePieces)} balance = {qty(data.pieces)}</h2>
  </section>;
}

function readDraft(key,settings) {
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const sheet = JSON.parse(raw);
      if (!sheet.rolls?.length || !sheet.rows?.length || !Array.isArray(sheet.balances) || !Array.isArray(sheet.sizes)) throw new Error();
      return { sheet:upgradeDraft(sheet), saved:true };
    }
  } catch { return { sheet:blankSheet(settings), error:new Error('The saved draft could not be read on this device.') }; }
  return { sheet:blankSheet(settings) };
}

export function CuttingSheet({ settings, userId, isAdmin, saved, record, editing = false, balanceOnly, focusGroups, addingRoll, stale, closeAddition }) {
  const key = 'cutting-sheet:v1:' + userId;
  const [initial] = useState(() => {
    if (editing) return {sheet:editSheet(record,settings)};
    if (!record) return readDraft(key,settings);
    const { lay,sizes,shrink_length,shrink_width } = repeatDetails(record,null,settings,true).values;
    const defaults = Object.fromEntries(Object.entries({lay,sizes,shrink_length,shrink_width}).filter(([,v])=>v!=null));
    return { sheet:additionSheet(record,settings,addingRoll,defaults) };
  });
  const [sheet, setSheet] = useState(initial.sheet);
  const [baseline,setBaseline] = useState(initial.sheet);
  const [stored, setStored] = useState(initial.saved ? initial.sheet : null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState(initial.error);
  const [modal, setModal] = useState('');
  const [busy, setBusy] = useState(false);
  const [working,setWorking] = useState(false);
  const notice = useRef(null);
  useEffect(()=>{
    if(!balanceOnly && !focusGroups) return;
    const id=requestAnimationFrame(()=>{
      const target=document.querySelector(focusGroups?'.group-planner':'.balance-matrix');
      if(focusGroups) target?.focus({preventScroll:true});
      target?.scrollIntoView({block:focusGroups?'start':'center'});
    });
    return ()=>cancelAnimationFrame(id);
  },[balanceOnly,focusGroups]);
  const data = measure(sheet);
  const split = editing && !sheet.belt_type && previousDesign(sheet);
  const newRolls = sheet.rolls.filter(r=>!r.prior);
  function cancel() {
    if (!dirty || window.confirm('Discard unsaved changes and return to the lot?')) closeAddition();
  }
  const close = () => setModal('');
  const update = changes => { setSheet(prev => editDraft(prev,changes)); setError(null); setMessage(''); };
  const change = (list,id,patch) => {
    const source=sheet[list].find(r=>r.id===id);
    if (source?.method==='ratio' && patch.layers && sheet.sizes.every(s=>Number(source.counts[s] || 0)===Number(source.ratios[s] || 0)*Number(source.layers))) {
      patch.counts=Object.fromEntries(sheet.sizes.map(s=>[s,Number(source.ratios[s] || 0)*Number(patch.layers) || '']));
    }
    const changes = { [list]:sheet[list].map(r => r.id === id ? { ...r,...patch } : r) };
    if (editing && (patch.roll || patch.mix) && ['rows','balances'].includes(list)) {
      const other=list==='rows'?'balances':'rows';
      changes[other]=sheet[other].map(r=>r.id===id ? {...r,...patch} : r);
    }
    update(changes);
  };
  const used = size => sheet.rows.some(r => Object.hasOwn(r.counts,size) && Number(r.counts[size]));
  const balanceUsed = size => sheet.balances.some(b => Object.hasOwn(b.counts,size) && Number(b.counts[size]));
  const selectBale = (list,r,i) => <select aria-label={(list === 'rows' ? 'Cutting' : 'Balance') + ' bale ' + (i+1)}
    value={r.roll} onChange={e => change(list,r.id,{ roll:e.target.value,mix:{} })}>
    {sheet.rolls.map((b,index) => <option key={b.id} value={b.id}>{baleLabel(b,index)}</option>)}
    <option value="MIX">MIX</option>
  </select>;
  const dirty = sheet !== (stored || baseline);
  useEffect(() => {
    if (!dirty && !busy && !working) return;
    function warn(e) { e.preventDefault(); e.returnValue = true; }
    function follow(e) {
      const target = e.target.closest('a[href^="#/"]');
      if (!target || target.hash === location.hash || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (busy || working || !window.confirm('Leave this cutting and discard unsaved changes?')) e.preventDefault();
    }
    window.addEventListener('beforeunload',warn);
    document.addEventListener('click',follow,true);
    return () => {
      window.removeEventListener('beforeunload',warn);
      document.removeEventListener('click',follow,true);
    };
  },[dirty,busy,working]);
  useEffect(() => { if (error) notice.current?.scrollIntoView({ block:'center' }); },[error]);

  function remove(list,id) {
    if (list === 'rolls') {
      try { update(removeRoll(sheet,id)); }
      catch (failure) { setError(failure); }
    } else {
      const rest = sheet[list].filter(r=>r.id!==id);
      const changes = { [list]:rest };
      if (list==='rows') {
        if (!rest.length) changes.rows=[newRow(currentRoll)];
        changes.balances=sheet.balances.map(b=>b.id===id ? {...b,paired:false} : b);
      }
      if (list==='balances' && !rest.length) changes.balances=[newBalance(currentRoll)];
      update(changes);
    }
  }
  function saveDraft() {
    try {
      localStorage.setItem(key,JSON.stringify(sheet));
      setStored(sheet);
      setError(null);
      setMessage('Draft saved on this device.');
    } catch { setError(new Error('Could not save this draft. Check available browser storage.')); }
  }
  function reset() {
    if (!window.confirm('Clear this worksheet and its saved draft on this device?')) return;
    try { localStorage.removeItem(key); }
    catch { setError(new Error('Could not remove the saved draft.')); return; }
    const empty = blankSheet(settings);
    setError(null);
    setMessage('');
    setBaseline(empty);
    setSheet(empty);
    setStored(null);
  }
  async function submit(e) {
    e.preventDefault();
    if (busy || working || stale) return;
    setError(null);
    try {
      const payload = editing ? editPayload(sheet,record,settings,isAdmin) : productionPayload(sheet,settings,isAdmin,!!record);
      if (editing) {
        const removed=Object.values(payload.removed).flat().length + record.cuts.filter(c=>
          c.quantities.some(q=>q.pieces) && c.quantities.some(q=>q.balance_pieces) &&
          (sheet.rows.some(r=>r.id===c.id)!==sheet.balances.some(b=>b.id===c.id))).length;
        if (removed && !window.confirm('Remove '+removed+' saved entries from lot '+payload.lot+' and save the other changes?')) return;
        if (payload.cuts.some(c=>c.method==='actual' && record.cuts.some(old=>old.id===c.id && old.method==='ratio')) &&
          !window.confirm('Your new piece counts differ from the saved ratios. Save those rows as actual quantities?')) return;
      }
      const shortages = data.rolls.filter(r => r.remaining < 0 && (!r.prior || r.main || r.balance));
      if (shortages.length) {
        const details = shortages.map(r => r.bale.trim() + ' — ' + m(r.used) + ' used, ' + m(r.metres) + ' inward, ' + m(-r.remaining) + ' short');
        if (!window.confirm('Check fabric usage by bale.\n\n' + details.join('\n') + '\n\nSave with this shortage?')) return;
      }
      setBusy(true);
      const lot = await rpc('save_fabric_sheet',{sheet:payload,expected:record?.lot.revision ?? null});
      if (editing) {
        saved(payload.lot,'Lot '+payload.lot+' updated. '+qty(data.pieces)+' in total.');
        return;
      }
      if (record) {
        saved(payload.lot,'Lot '+payload.lot+' updated. Added '+newRolls.length+' rolls and '+qty(data.pieces)+'.');
        return;
      }
      let text = 'Cutting saved.';
      try { localStorage.removeItem(key); } catch { text += ' Clear the local draft before starting another cutting.'; }
      saved(lot,text);
    } catch (failure) {
      setError(failure.code === 'PGRST202' ? new Error('The cutting sheet database update is required. Save a draft on this device and contact your admin.') : failure);
    } finally { setBusy(false); }
  }

  const field = (key,label,props = {}) => {
    const Control=props.options?WorksheetList:Field;
    return <Control label={label} value={sheet[key]} change={v => update({ [key]:v })} {...props}/>;
  };
  const label = (scope,key,fallback) => fieldLabel(settings,scope,key,fallback);
  const show = (scope,key) => fieldVisible(settings,scope,key);
  const multi=editing && sheet.fabrics.length>1;
  const currentRoll = sheet.rolls.at(-1).id;
  const [widthKey,widthName,widthUnit,widthMin,widthMax] = layerWidth;
  const showWidth = show('batch',widthKey);
  const widthLabel = label('batch',widthKey,widthName+' ('+widthUnit+')');
  const rollFields = [
    ...(multi ? [['colour_id','Fabric',{},'Fabric']] : []),
    ...shrinkages.filter(([key])=>sheet[key+'_varies'] && show('batch',key)).map(([key,name,unit,min,max])=>[key,name,{...decimal,min,max,step:0.01},name+' (%)']),
    ...(show('lot','sort_no')?[['sort_no','Roll sort number',{maxLength:250,placeholder:sheet.sort_no || ''},'Sort No.']]:[]),
    ['bale','Bale number',{ required:true,maxLength:120 },label('batch','batch_no','Bale No.')],
    ['metres','Metres',{ ...decimal,min:0.001,required:true },label('batch','metres','Metres')],
    ...(showWidth ? [[widthKey,widthLabel,{ ...decimal,min:widthMin,max:widthMax,step:0.01 },widthLabel]] : []),
    ['p','Parts',{},'P (Parts)'],['sample','Sample used',decimal,'Sample used (m)'],['other','Other',decimal,'Other (m)']
  ];
  return <>
    {!record && <PrintSheet sheet={sheet} data={data} showWidth={showWidth} showSort={show('lot','sort_no')} showNarration={show('lot','remarks')}/>}
    <form className="worksheet no-print" onKeyDown={moveWorksheetFocus} onSubmit={submit} onInvalidCapture={e=>{
      for(let node=e.target.parentElement;node;node=node.parentElement) if(node.tagName==='DETAILS') node.open=true;
    }}>
      {record ? <div className="sheet-heading">
        <h1>{editing ? 'Edit Lot' : addingRoll ? 'Add roll' : 'Add cutting entry'}</h1><span className="draft-tag">Lot {record.lot.lot_no}</span>
        <button type="button" className="clear-sheet" disabled={busy || working} onClick={cancel}>Back to lot</button>
      </div> : <div className="sheet-heading"><h1>New Cutting</h1><span className="draft-tag">{sheet === stored ? 'Draft saved' : 'Draft'}</span>
        {(stored || dirty) && <button type="button" className="clear-sheet" onClick={reset} disabled={busy || working}>Clear sheet</button>}</div>}
      <div ref={notice}><ErrorNotice error={error}/></div>
      {stale && <p role="alert" className="notice error">This lot changed or was closed. Copy any new values and reopen it before saving.</p>}
      <fieldset disabled={busy || stale}>
        <div className="sheet-card sheet-fields">
          {record && !editing ? <>
            {field('cutting_date',label('cut','cut_on','Cut date'),{ type:'date',required:true })}
            {newRolls.length>0 && field('fabric_id','Fabric for new rolls',{ required:true,
              options:[['','Select fabric'],...record.colours.map(c=>[c.id,fabrics.includes(c.name)?c.name:c.name+' (previous colour)'])] })}
          </> : <>
          {field('lot_no',label('lot','lot_no','Cutting No.'),{ required:true,maxLength:60,placeholder:'Lot number',readOnly:editing })}
          {field('cutting_date',label('lot','cutting_date','Date'),{ type:'date',required:true })}
          {show('lot','sort_no') && field('sort_no',label('lot','sort_no','Sort No.'),{ maxLength:250 })}
          {multi ? sheet.fabrics.map((f,i)=><WorksheetList key={f.id} label={'Fabric '+(i+1)} required
            value={f.name} options={choices(fabrics,'Select fabric',record.colours[i].name)}
            change={v=>update({fabrics:sheet.fabrics.map(c=>c.id===f.id ? {...c,name:v} : c)})}/>) :
            field('colour',label('colour','name','Fabric'),{ options:choices(fabrics,'Select fabric',editing && record.colours[0]?.name),
              required:!editing || !!record.colours.length || !!sheet.rolls.some(r=>r.bale || r.metres) })}
          {show('lot','fit') && field('fit',label('lot','fit','Fit'),{ options:choices(fits,'Select fit',editing && record.lot.fit) })}
          {show('lot','belt_type') && field('belt_type',label('lot','belt_type','Belt Type'),{ options:choices(belts,'Select belt') })}
          </>}
          {show('cut','marker_metres') && <div className="lay-field">{field('lay',label('cut','marker_metres','Lay Length (m)'),{ ...decimal,name:'lay',placeholder:sheet.mixedLay?'New rows only':'0.00' })}</div>}
          {show('lot','cutting_master') && <WorksheetList label={label('lot','cutting_master','Cutting Master')} names={masters} value={sheet.cutting_master} change={cutting_master=>update({cutting_master})}/>}
          <WorksheetList label="Jobber" names={jobbers} value={sheet.jobber} change={jobber=>update({jobber})}/>
          {newRolls.length>0 && shrinkages.map(([key,name,unit,min,max]) => !sheet[key+'_varies'] && show('batch',key) && <div className="lay-field" key={key}>
            {field(key,label('batch',key,name+' ('+unit+')'),{ ...decimal,min,max,step:0.01,placeholder:'0.00' })}
          </div>)}
          {record && !editing ? <p>Saved rolls are shaded. Enter only new quantities below. {newRolls.length>0 && 'Shrinkage applies to new rolls only. You can save rolls before entering pieces.'}</p>
            : <DesignFields draft={sheet} {...{ settings,update,working,setWorking }}/>}
          {sheet.mixedLay && <p className="repeat-feedback">This lot has different lay lengths. Edit each saved length in Size-wise Cutting. The field above applies to new rows.</p>}
          {sheet.colour && !fabrics.includes(sheet.colour) && <p className="repeat-feedback">Previous colour {sheet.colour}. Choose a fabric for this cutting.</p>}
          {split && show('lot','fit') && show('lot','belt_type') && <p className="repeat-feedback">
            <button type="button" className="button small" onClick={()=>update(split)}>Use {split.fit} and {split.belt_type}</button></p>}
          {!split && sheet.fit && !fits.includes(sheet.fit) && <p className="repeat-feedback">Previous fit {sheet.fit}. Select a fit or <button type="button" className="button small" onClick={()=>update({fit:''})}>Clear fit</button></p>}
        </div>
        <section className="sheet-card">
          <div className="sheet-line"><h2>Fabric Rolls</h2>
            <button className="button" type="button" onClick={() => update(addRoll(sheet))}>＋ Add Roll</button></div>
          <p className="balance-hint key-hint">Use ← ↑ ↓ → to move between boxes. Press Alt + ↓ to open a list.</p>
          <DataTable label="Fabric Rolls" className="roll-grid" headings={['Sr.',...rollFields.map(field=>field[3]),'Difference','']}>
            <tbody>{data.rolls.map((r,i) => r.prior ? <tr className="saved-roll" key={r.id}>
              <td data-label="Roll ">{i+1}</td>
              {rollFields.map(([key,,,heading])=><td key={key} data-label={heading}>{r[key] ?? '—'}
                {key==='bale' && record.colours.length>1 && <small> · {r.fabric}</small>}</td>)}
              <td data-label="Difference"><FabricDifference value={r.remaining}/></td><td/>
            </tr> : <tr key={r.id}>
              <td data-label="Roll ">{i+1}</td>
              {rollFields.map(([key,name,props,heading]) =>
                <td key={key} data-label={heading}>
                  {key==='colour_id' ? <select required aria-label={'Fabric for roll '+(i+1)} value={r.colour_id || ''}
                    onChange={e=>change('rolls',r.id,{colour_id:e.target.value})}>
                    <option value="">Select fabric</option>{sheet.fabrics.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select>
                  : key === 'p'
                    ? <PartsCell label={'Parts ' + (i+1)} value={r.p} change={v => update(setParts(sheet,r.id,v))} warn={setError}/>
                    : <Cell label={name + ' ' + (i+1)} value={r[key]} change={v => change('rolls',r.id,{ [key]:v })} {...props}
                      min={r.saved && (key==='metres' || key===widthKey) ? 0 : props.min}
                      required={editing && !record.batches.length && sheet.rolls.length===1 && !r.bale && !r.metres ? false : props.required}/>}</td>)}
              <td data-label="Difference">{r.metres ? <FabricDifference value={r.remaining}/> : '—'}</td>
              <td><Remove label={'Remove roll ' + (i+1)} click={() => remove('rolls',r.id)} disabled={sheet.rolls.length === 1 || (r.saved && !isAdmin)}/></td>
            </tr>)}</tbody>
            <tfoot><tr><th colSpan={rollFields.findIndex(([key])=>key==='metres')+1}>Total Fabric</th>
              <td>{m(data.inward)}</td><td className="roll-tail" colSpan={rollFields.length+1-rollFields.findIndex(([key])=>key==='metres')}/></tr></tfoot>
          </DataTable>
        </section>
        <div className="sheet-card cutting-narration lot-notes">
          {show('lot','remarks') && field('remarks','Narration',{type:'textarea',rows:3,maxLength:4000,placeholder:'Add cutting notes for this lot'})}
          {field('washing_program','Washing Program',{type:'textarea',rows:3,maxLength:4000,placeholder:'Add washing instructions for this lot'})}
        </div>
        <section className="sheet-card">
          <div className="sheet-line"><h2>Size-wise Cutting</h2>
            <div className="actions">
              <button className="button" type="button" onClick={() => setModal('sizes')}>＋ Add Size</button>
              <button className="button" type="button" disabled={!sheet.sizes.length} onClick={() => setModal('fill')}>Fill All Sizes</button>
              <button className="button" type="button" onClick={() => update({ rows:[...sheet.rows,newRow(currentRoll)] })}>＋ Add Row</button>
            </div>
          </div>
          <p className="balance-hint">Leave Lay (m) blank to use the lot length. For rows using only some sizes, enter Layers or Main (m). MIX automatically draws from leftover fabric.</p>
          <DataTable label="Regular pieces by size" className="size-grid" headings={['Bale No.',...sheet.sizes,'Total','Lay (m)','Layers','Main (m)','']}>
            <tbody>{sheet.rows.map((r,i) => <tr key={r.id}>
              <td>{selectBale('rows',r,i)}{r.method==='ratio' && <small className="cell-note">Ratio</small>}</td>
              {sheet.sizes.map(s => <td key={s}><Cell label={'Row ' + (i+1) + ' size ' + s} {...integer}
                value={Object.hasOwn(r.counts,s) ? r.counts[s] : ''} change={v => change('rows',r.id,{ counts:{ ...r.counts,[s]:v } })}/></td>)}
              <td><b>{number(data.regular[i].total)}</b></td>
              <td className="lay-cell"><Cell label={'Lay length '+(i+1)} {...decimal}
                value={r.lay} placeholder={sheet.lay || '0.00'} change={v=>change('rows',r.id,{lay:v || undefined})}/></td>
              <td><Cell label={'Layers ' + (i+1)} {...integer} max={100000} placeholder={String(data.regular[i].layers || '—')}
                value={r.layers==='' && r.saved && data.regular[i].layers ? data.regular[i].layers : r.layers} change={v => change('rows',r.id,{ layers:v })}/></td>
              <td><Cell label={'Main metres ' + (i+1)} {...decimal} placeholder={String(data.regular[i].main)}
                value={r.main==='' && r.saved ? data.regular[i].main : r.main} change={v => change('rows',r.id,{ main:v })}/></td>
              <td><Remove label={'Remove row ' + (i+1)} disabled={(sheet.rows.length===1 && !r.saved) || (r.saved && !isAdmin)} click={() => remove('rows',r.id)}/></td>
            </tr>)}</tbody>
            <tfoot><tr><th>Total</th>{data.bySize.map((n,i) => <td key={i}>{number(n)}</td>)}<td>{number(data.mainPieces)}</td>
              <td/><td>{number(data.layers)}</td><td colSpan={2}>{m(data.main)}</td></tr></tfoot>
          </DataTable>
        </section>
        <section className="sheet-card">
          <div className="sheet-line"><h2>Balance Pieces</h2>
            <div className="actions">
              <button className="button" type="button" onClick={() => setModal('balanceSizes')}>＋ Add Size</button>
              <button className="button" type="button" disabled={!sheet.balance_sizes.length} onClick={() => setModal('balanceFill')}>Fill All Sizes</button>
              <button className="button" type="button" onClick={() => update({ balances:[...sheet.balances,newBalance(currentRoll)] })}>＋ Add Row</button>
            </div>
          </div>
          {!sheet.balance_sizes.length && <p className="balance-hint">Use Add Size to choose your balance columns. Regular cutting sizes stay unchanged.</p>}
          {sheet.balances.map((b,i)=>b.unassigned && <p className="notice" key={b.id}>
            Row {i+1} has {b.unassigned} pieces from an older draft without a size. Enter them under the right size, then
            {' '}<button type="button" className="button small" onClick={()=>change('balances',b.id,{unassigned:null})}>Mark as entered</button>
          </p>)}
          <DataTable label="Balance Pieces" className="size-grid balance-matrix" headings={['Bale No.',...sheet.balance_sizes,'Total','m/pc','Fabric used (m)','Details','']}>
            <tbody>{sheet.balances.map((b,i) => <tr key={b.id}>
              <td>{selectBale('balances',b,i)}</td>
              {sheet.balance_sizes.map(s => <td key={s}><Cell label={'Balance row '+(i+1)+' size '+s} {...integer}
                value={Object.hasOwn(b.counts,s)?b.counts[s]:''} change={v=>change('balances',b.id,{ counts:{ ...b.counts,[s]:v } })}/></td>)}
              <td><b>{number(data.balanceRows[i].total)}</b></td>
              <td><Cell label={'Balance metres per piece '+(i+1)} {...decimal} min={0.001} placeholder="Manual"
                value={b.rateMetres} change={v=>change('balances',b.id,{rateMetres:v,metres:''})}/></td>
              <td><Cell label={'Balance fabric ' + (i+1)} {...decimal} placeholder="0.00" readOnly={rateSet(b)} value={data.balanceRows[i].metres} change={v => change('balances',b.id,{ metres:v })}/></td>
              <td><Cell label={'Balance details ' + (i+1)} maxLength={4000} placeholder="Bundle, reason or remarks" value={b.details}
                change={v => change('balances',b.id,{ details:v })}/></td>
              <td><Remove label={'Remove balance ' + (i+1)} disabled={b.saved && !isAdmin} click={()=>remove('balances',b.id)}/></td>
            </tr>)}</tbody>
            <tfoot><tr><th>Total</th>{data.balanceBySize.map((n,i)=><td key={i}>{number(n)}</td>)}
              <td>{qty(data.balancePieces)}</td><td/><td>{m(data.balance)}</td><td colSpan={2}/></tr></tfoot>
          </DataTable>
        </section>
        <Planning {...{sheet,data,update}}/>
        {editing && <EditDetails {...{settings,sheet,update,change,remove,isAdmin}}/>}
        <Summary {...{ sheet,data,update }} append={editing ? null : record}/>
      </fieldset>
      <div className="sheet-actions">{record ?
        <button className="button" type="button" disabled={busy || working} onClick={cancel}>Cancel</button> : <>
        <button className="button" type="button" disabled={working} onClick={() => window.print()}>
        <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinejoin="round">
          <path d="M6 9V3h12v6M6 17H2V9h20v8h-4M6 14h12v8H6zM17 12h2"/>
        </svg>Print PDF</button>
        {message && <span role="status">{message}</span>}
        <button className="button" type="button" disabled={busy || working} onClick={saveDraft}>Save Draft</button></>}
        <button className="button primary" disabled={busy || working || stale}>{busy ? 'Saving…' : editing ? 'Save Changes' : record && !data.pieces && newRolls.length ? 'Save Rolls' : 'Save Cutting'}</button>
      </div>
    </form>
    {modal === 'sizes' && <SizePicker catalogue={settings.sizes} selected={sheet.sizes} inUse={used} isAdmin={isAdmin}
      close={close} apply={sizes => update({ sizes })}/>}
    {modal === 'balanceSizes' && <SizePicker balance catalogue={settings.sizes} selected={sheet.balance_sizes} inUse={balanceUsed} isAdmin={isAdmin}
      close={close} apply={balance_sizes => update({ balance_sizes, balances:sheet.balances.map(b => ({
        ...b,counts:Object.fromEntries(balance_sizes.map(s=>[s,Object.hasOwn(b.counts,s)?b.counts[s]:'']))
      })) })}/>}
    {modal === 'balanceFill' && <FillSizes balance sheet={{ rows:sheet.balances,rolls:sheet.rolls,sizes:sheet.balance_sizes }} close={close}
      apply={(id,value) => change('balances',id,{ counts:Object.fromEntries(sheet.balance_sizes.map(s => [s,value])) })}/>}
    {modal === 'fill' && <FillSizes sheet={sheet} close={close}
      apply={(id,value) => change('rows',id,{ counts:Object.fromEntries(sheet.sizes.map(s => [s,value])) })}/>}
  </>;
}
