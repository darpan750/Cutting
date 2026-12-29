import { SavedPhoto } from './design.jsx';
import { photoKeys } from './design-options.js';
import { exportCard } from './job-export.js';
import { jobQuantities } from './job-quantities.js';
import { useEffect, useState } from 'react';
import { rpc } from './api.js';
import { dateLabel, fieldVisible, money, number, sizeTotals, today } from './model.js';
import { DataTable, ErrorNotice, Field, Panel } from './ui.jsx';
import { lotSizes } from './worksheet.js';
import { moveWorksheetFocus } from './worksheet-keys.js';
import {PrintDetails,blankPrint} from './print-details.jsx';
import './job-card.css';

const notes=[['thread','Thread'],['interlock','Interlock'],['bartek','Bartek'],
  ['zipper','Zipper'],['size_label','Size label'],['inner_kaj','Inner kaj'],['elastic','Elastic']];
const options=[['Pending','Pending'],['Paid','Paid']];

export function JobCard({printing=false,record,settings,summary,permissions,onSaved,onEditing}) {
  const {cuts}=record;
  const lot={...record.lot,job_payment:'Pending',...(printing?record.printing:record.stitching)};
  if(printing)lot.sort_no=[...new Set(record.batches.map(b=>b.sort_no||lot.sort_no).filter(Boolean))].join(' / ')||lot.sort_no;
  const title=printing?'Printing Job Card':'Stitching Job Card';
  const [expanded,expand]=useState(false);
  const [notice,inform]=useState('');
  const show=open=>{expand(open);inform('');window.scrollTo(0,0);};
  const {canWrite,isAdmin}=permissions;
  const canPay=canWrite && isAdmin;
  const [draft,setDraft]=useState(null);
  const editing=!!draft;
  useEffect(()=>{onEditing?.(editing);return ()=>onEditing?.(false)},[editing,onEditing]);
  const [error,setError]=useState(null);
  const [busy,setBusy]=useState(false);
  const saved=lot.job_card;
  const details=draft?.mode==='details';
  const stale=!!draft && (draft.revision!==lot.revision || !canWrite || (!details && !canPay));
  const payment=draft?.payment ?? lot.job_payment;
  const card=details ? draft.card : saved;
  const counts=jobQuantities(card,summary.pieces);
  const quantity={type:'number',min:0,max:999999999,step:1,inputMode:'numeric'};
  const calculated=(label,n)=><div className="job-value"><span>{label}</span><b>{n==null?'—':number(n)}</b></div>;
  const editable=details && canWrite;
  const rows=cuts.filter(c=>c.quantities.some(q=>q.pieces>0));
  const totals=sizeTotals(cuts);
  const sizes=lotSizes(settings.sizes,lot.sheet_size_ids,totals).filter(s=>totals.get(s.id)>0)
    .sort((a,b)=>String(a.label).localeCompare(String(b.label),'en',{numeric:true}));
  const sum=(list,size,key)=>list.reduce((n,c)=>n+c.quantities.reduce((p,q)=>
    p+(size==null || size===q.size_id?Number(q[key]||0):0),0),0);
  const shown=(key)=>fieldVisible(settings,'lot',key) && lot[key];

  function begin(mode) {
    show(true);setError(null);
    const values=printing?{worker:'',issued_on:today(),prints:[blankPrint()],...saved}:{worker:lot.jobber||'',issued_on:today(),rate:'',...saved};
    if(!printing)rows.forEach((row,i)=>{values['no_'+row.id]??=String(i+1);});
    setDraft({mode,revision:lot.revision,payment:lot.job_payment,card:values});
  }
  const cancel=()=>{setDraft(null);setError(null);};
  const patch=(key,value)=>setDraft(d=>({...d,card:{...d.card,[key]:value}}));
  async function submit(event) {
    event.preventDefault();
    if(!draft || busy || stale) return;
    setBusy(true);setError(null);
    try {
      const payload=details?{...card,worker:card.worker.trim(),...(printing?{
        prints:card.prints.map(p=>({...p,placement:p.placement.trim(),type:p.type.trim(),rate:Number(p.rate).toFixed(2)}))
      }:{rate:card.rate===''?'':Number(card.rate).toFixed(2)})}:null;
      if(details && !payload.worker) throw Error(printing?'Enter the printer name.':'Enter the jobber name.');
      if(details && printing && payload.prints.some(p=>!p.placement||!p.type))throw Error('Enter a placement and print type for every row.');
      if(details)for(const key of ['inward_pieces','samples']){
        if(payload[key])payload[key]=String(Number(payload[key]));
      }
      await rpc(printing?'save_printing_card':'save_job_card',{lot:lot.lot_no,expected:draft.revision,card:payload,
        payment:canPay && payment!==lot.job_payment ? payment : null});
      cancel();show(true);
      onSaved(details?title+' saved.':'Lot '+lot.lot_no+' payment updated to '+payment+'.');
    } catch(e) {setError(e);} finally {setBusy(false);}
  }

  const value=(key,label,props={})=>editable
    ? <Field label={label} value={card[key]??''} maxLength={250} change={v=>patch(key,v)} {...props}/>
    : <div className="job-value"><span>{label}</span><b>{props.type==='date'?dateLabel(card[key]):
      key==='rate' && card[key]!=='' ? money(card[key]) : card[key] || '—'}</b></div>;
  const cell=(key,label,fallback)=>editable
    ? <input aria-label={label} maxLength={32} value={card[key]??''} onChange={e=>patch(key,e.target.value)}/>
    : card[key]||fallback||'—';
  const status=canPay && draft
    ? <Field label="Lot payment" options={options} value={payment} change={v=>setDraft(d=>({...d,payment:v}))}/>
    : <div className="job-value"><span>Lot payment</span><b className={'job-state '+payment}>{payment}</b></div>;
  async function output(action){
    setBusy(true);setError(null);inform('');
    try{
      const message=await exportCard(action,lot,card,payment,photoKeys.filter(k=>lot[k+'_id']).length,counts,printing);
      inform(message||'');
    }catch(e){if(e.name!=='AbortError')setError(e);}
    finally{setBusy(false);}
  }
  if(!expanded || !card) return !saved && !canWrite ? null :
    <Panel className="job-card no-print" title={title}
      secondary={saved?[saved.worker,payment].join(' · '):printing?'':lot.jobber}
      actions={<>
        {saved && canPay && <button className="button" onClick={()=>begin('payment')}>Change payment</button>}
        <button className="button primary" onClick={()=>saved?show(true):begin('details')}>{printing?(saved?'View printing card':'Add printing card'):(saved?'View job card':'Add jobwork')}</button>
      </>}/>;
  const visible=notes.filter(([k])=>!card[k+'_removed']);
  return <Panel className="job-card expanded" title={title} secondary={lot.status==='complete'?'Closed lot':'Open lot'}
    actions={!draft && <>
      <button className="button" disabled={busy} onClick={()=>show(false)}>Back to lot</button>
      {canPay && <button className="button" disabled={busy} onClick={()=>begin('payment')}>Change payment</button>}
      {canWrite && <button className="button primary" disabled={busy} onClick={()=>begin('details')}>Edit job card</button>}
    </>}>
    <div className="job-hero">
      {photoKeys.map((key,i)=>lot[key+'_id'] && <div key={key} className="lot-photo"><SavedPhoto lot={lot} index={i}/></div>)}
      <h2>{[lot.lot_no,shown('fit')].filter(Boolean).join(' / ')}</h2>
      {printing && lot.sort_no && <span>Sort no. {lot.sort_no}</span>}
      <strong>{shown('belt_type')}</strong>
    </div>
    <form onSubmit={submit} onKeyDown={moveWorksheetFocus}>
      <fieldset disabled={busy || stale}>
        <div className={printing?'job-fields print-fields':'job-fields'}>
          {card ? <>{value('worker',printing?'Printer name':'Jobber',{required:true})}
            {value('issued_on','Outward Date',{type:'date',required:true})}
            {value('inward_on','Inward Date',{type:'date',min:card.issued_on || undefined})}
            {calculated('Number of days',counts.days)}
            {!printing && <>{value('washer','Washer Name',{placeholder:'Washer name'})}
            {value('rate','Lot rate (₹/pc)',{type:'number',min:0,max:99999999.99,step:0.01,inputMode:'decimal'})}</>}</>
            : <div className="job-value"><span>Jobber</span><b>{lot.jobber || '—'}</b></div>}
          {status}
        </div>
        {card && <>
          <div className="job-fields job-returns">
            {calculated('Outward pieces',counts.outward)}
            {editable?value('inward_pieces','Inward pieces',quantity):calculated('Inward pieces',counts.inward)}
            {editable?value('samples','Samples',{...quantity,placeholder:'0'}):calculated('Samples',counts.samples)}
            {calculated('Short',counts.short)}
          </div>
          {printing?<PrintDetails prints={card.prints} outward={counts.outward} editable={editable}
            change={prints=>patch('prints',prints)}/>:<>
          <DataTable label="Job card sizes and thread" className="job-table"
            headings={['No.',...sizes.map(s=>s.label),'Total','Thread no.','Colour']}>
            <tbody>
              {rows.map((row,i)=><tr key={row.id}>
                <td>{cell('no_'+row.id,'Row '+(i+1)+' number',i+1)}</td>
                {sizes.map(s=><td key={s.id}>{sum([row],s.id,'pieces')||''}</td>)}
                <td>{number(sum([row],null,'pieces'))}</td>
                <td>{cell('thread_'+row.id,'Row '+(i+1)+' thread')}</td><td>{cell('colour_'+row.id,'Row '+(i+1)+' colour')}</td>
              </tr>)}
              <tr className="job-regular"><th scope="row">Regular</th>
                {sizes.map(s=><td key={s.id}>{sum(rows,s.id,'pieces')||'—'}</td>)}
                <td>{number(summary.mainPieces)}</td><td/><td/></tr>
              <tr><th scope="row">Balance pieces</th>
                {sizes.map(s=><td key={s.id}>{sum(cuts,s.id,'balance_pieces')||''}</td>)}
                <td>{number(summary.balancePieces)}</td><td>{cell('balance_thread','Balance thread')}</td><td>{cell('balance_colour','Balance colour')}</td></tr>
            </tbody>
            <tfoot><tr><th scope="row">Total</th>{sizes.map(s=><td key={s.id}>{number(totals.get(s.id))}</td>)}
              <td>{number(summary.pieces)}</td><td/><td/></tr></tfoot>
          </DataTable>
          <div className="job-counts"><span>Regular <b>{number(summary.mainPieces)}</b></span>
            <span>Balance pieces <b>{number(summary.balancePieces)}</b></span><span>Total <b>{number(summary.pieces)} pcs</b></span>
          </div>
          {editable && <p className="job-help">Quantities follow the cutting sheet. Use Edit lot to correct piece counts.</p>}
          <h3>Stitching Instructions &amp; Accessories</h3>
          <DataTable label="Accessories" className="accessories" headings={['Item','Details','Status','Date given',...(editable?['']:[])]}>
            <tbody>{visible.map(([k,label])=><tr key={k}>
              <th scope="row">{label}</th>
              <td>{editable?<input aria-label={label+' details'} maxLength={250} value={card[k]||''} onChange={e=>patch(k,e.target.value)}/>:card[k]||'—'}</td>
              <td>{editable?<div className="job-toggle">{['OK','Not OK'].map(v=><button type="button" key={v}
                aria-pressed={card[k+'_status']===v} onClick={()=>patch(k+'_status',card[k+'_status']===v?'':v)}>{v}</button>)}</div>:card[k+'_status']||'—'}</td>
              <td>{editable?<input type="date" aria-label={label+' date given'} value={card[k+'_date']||''} onChange={e=>patch(k+'_date',e.target.value)}/>:card[k+'_date']?dateLabel(card[k+'_date']):'—'}</td>
              {editable && <td><button type="button" className="job-trash" aria-label={'Delete '+label} onClick={()=>patch(k+'_removed','yes')}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/></svg>
              </button></td>}
            </tr>)}</tbody>
          </DataTable>
          </>}
          <div className="job-narration">
            {!printing && editable && notes.map(([k,label])=>card[k+'_removed'] && <button type="button" className="button small" key={k} onClick={()=>patch(k+'_removed','')}>Restore {label}</button>)}
            {value('narration','Narration',{type:'textarea',rows:3,maxLength:3000})}
          </div>
        </>}
      </fieldset>
      {stale && <p className="notice error" role="alert">This lot or your access changed. Cancel and reopen the job card.</p>}
      <ErrorNotice error={error}/>
      {notice && <p role="status" className="job-help">{notice}</p>}
      {!draft && <div className="job-buttons no-print">
        <button type="button" className="button" disabled={busy} onClick={()=>output('print')}>Print job card</button>
        <button type="button" className="button" disabled={busy} onClick={()=>output('download')}>Download PDF</button>
        <button type="button" className="button primary" disabled={busy} onClick={()=>output('share')}>Share PDF</button>
      </div>}
      {draft && <div className="job-buttons no-print">
        <button type="button" className="button" disabled={busy} onClick={()=>{cancel();if(!saved)show(false);}}>Cancel</button>
        <button className="button primary" disabled={busy||stale||(!details && payment===lot.job_payment)}>
          {busy?'Saving…':details?'Save job card':'Save payment'}</button>
      </div>}
    </form>
  </Panel>;
}
