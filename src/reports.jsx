import {useState,useCallback,useEffect} from 'react';
import {rpc,useResource} from './api.js';
import {Reports as Detailed} from './detailed-reports.jsx';
import {SavedPhoto} from './design.jsx';
import {photoKeys} from './design-options.js';
import {baleStats} from './production.js';
import {sizeTotals,reconcile,number,dateLabel,fieldVisible} from './model.js';
import {Field,DataTable,Panel,ErrorNotice,Empty} from './ui.jsx';
import {downloadExcel,downloadPdf} from './exports.js';
import './reports.css';
import {jobQuantities} from './job-quantities.js';

const tabs=['Lot-wise','Fabric','Size-wise','Jobber','Cutting Master','Payment','Designs','Monthly'];
const titles=['Lot-wise cutting','Fabric by bale','Size-wise cutting','Jobber summary','Cutting master summary','Jobwork payments','Design catalogue','Monthly production'];
const sum=(a,key)=>a.reduce((s,r)=>s+Number(r[key]||0),0);
const recorded=(g,key)=>g.some(r=>r[key]!=null)?sum(g,key):'—';
const returnHeaders=['Outward pcs','Inward pcs','Short pcs'];
const cash=x=>'₹'+(x/100).toLocaleString('en-IN',{maximumFractionDigits:2});
const url=r=>'#/lots/'+encodeURIComponent(r.lot_no)+'/record';
const label=(r,key)=>r[key]||'—';
const blank={lot:'',from:'',to:'',worker:'',status:'',washer:'',inwardDate:''};
const options=(all,list)=>[['',all],...list.map(k=>[k,k])];

async function readLots(){
  const search=page_number=>rpc('lot_search',{term:'',start_on:null,end_on:null,style:'',colour:'',state:'',page_number});
  const [first,report]=await Promise.all([search(0),rpc('fabric_report',{group_by:'lot',start_on:null,end_on:null,lot_filter:'',colour_filter:''})]);
  const rows=[...first.rows];
  for(let i=1;i*25<first.count;i++)rows.push(...(await search(i)).rows);
  const details=new Map(report.details.map(d=>[d.lot_no,d]));
  const mixed=rows.filter(r=>r.fabrics?.includes(',')&&details.has(r.lot_no));
  for(let i=0;i<mixed.length;i+=5){
    await Promise.all(mixed.slice(i,i+5).map(async r=>{
      const record=await rpc('lot_record',{lot:r.lot_no});
      if(record?.lot) details.get(r.lot_no).batches=record.batches.map(b=>({
        ...b,name:record.colours.find(c=>c.id===b.colour_id)?.name
      }));
    }));
  }
  return rows.filter(r=>details.has(r.lot_no)).map(r=>{
    const {cuts,batches}=details.get(r.lot_no);
    return {...r,cuts,batches,counts:sizeTotals(cuts),...reconcile(batches,cuts)};
  });
}

function build(index,a,settings,admin){
  const total=['mainPieces','balancePieces','pieces'].map(k=>sum(a,k));
  const pieces=r=>[r.mainPieces,r.balancePieces,r.pieces];
  const head=['Regular','Balance','Total pcs'];
  const result=(headers,rows,foot)=>({title:titles[index],headers,rows,foot});
  const master=r=>fieldVisible(settings,'lot','cutting_master')?label(r,'cutting_master'):'—';
  const fit=r=>fieldVisible(settings,'lot','fit')?label(r,'fit'):'—';
  const sort=r=>fieldVisible(settings,'lot','sort_no')?label(r,'sort_no'):'—';
  if(index===0){
    const quantities=admin?r=>[r.pieces,r.receivedPieces??'—',r.shortPieces??'—']:pieces;
    const totals=admin?[total[2],recorded(a,'receivedPieces'),recorded(a,'shortPieces')]:total;
    return result(['Lot no.','Date','Sort / Fit','Jobber',...(admin?returnHeaders:head),'Status'],
      a.map(r=>[r.lot_no,dateLabel(r.cutting_date),sort(r)+' / '+fit(r),label(r,'worker'),...quantities(r),r.status==='complete'?'Closed':'Open']),
      ['Total','','','',...totals,'']);
  }
  if(index===1){
    const rolls=a.flatMap(r=>r.batches.map(b=>{
      const x=baleStats(r.cuts,b);
      return [r.lot_no,b.batch_no,b.name||r.fabrics||'—',+x.used.toFixed(3),+x.waste.toFixed(3),+x.remaining.toFixed(3)];
    }));
    return result(['Lot','Bale no.','Fabric','Used m','Waste m','Difference m'],rolls,['Total','','',...[3,4,5].map(i=>+sum(rolls,i).toFixed(3))]);
  }
  if(index===2){
    const sizes=settings.sizes.filter(s=>a.some(r=>r.counts.get(s.id)>0)).sort((x,y)=>String(x.label).localeCompare(String(y.label),'en',{numeric:true}));
    const rows=a.map(r=>[r.lot_no,...sizes.map(s=>r.counts.get(s.id)||0),...pieces(r)]);
    return result(['Lot',...sizes.map(s=>s.label),...head],rows,['Total',...sizes.map((_,i)=>sum(rows,i+1)),...total]);
  }
  if(index===5&&admin)return result(['Lot','Jobber','Total pcs','Rate / pc','Amount','Payment'],
    a.map(r=>[r.lot_no,label(r,'worker'),r.pieces,r.rate==null?'—':cash(r.rate),r.amount==null?'—':cash(r.amount),r.payment||'No card']),
    ['Total','',total[2],'',cash(sum(a,'amount')),'']);
  if(index===6)return result(['Lot','Sort no.','Fit','Belt','Repeat of','Total pcs'],a.map(r=>[r.lot_no,sort(r),fit(r),fieldVisible(settings,'lot','belt_type')?label(r,'belt_type'):'—',label(r,'repeat_lot_no'),r.pieces]),['Total','','','','',total[2]]);
  const groups=new Map();
  for(const r of a){
    const key=index===3?label(r,'worker'):index===4?master(r):r.cutting_date.slice(0,7);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(r);
  }
  if(index===3&&admin){
    const totals=g=>[sum(g,'mainPieces'),sum(g,'balancePieces'),sum(g,'pieces'),recorded(g,'receivedPieces'),sum(g,'samplePieces'),recorded(g,'shortPieces'),cash(sum(g,'pending'))];
    const rows=[...groups].map(([name,g])=>({
      name,subtotal:totals(g),
      lots:g.map(r=>[r.lot_no,dateLabel(r.outward),dateLabel(r.returned),r.days??'—',r.washer||'—',...pieces(r),r.receivedPieces??'—',r.samplePieces,r.shortPieces??'—',cash(r.pending)])
    }));
    return {title:'Jobber Report',headers:['Lot No.','Outward Date','Inward Date','Days','Washer Name','Regular','Balance','Outward pcs','Inward pcs','Samples','Short','Pending (₹)'],rows,foot:totals(a)};
  }
  return result([index===3?'Jobber':index===4?'Master':'Month','Lots',...head],
    [...groups].map(([k,g])=>[k,g.map(r=>r.lot_no).join(', '),...head.map((_,i)=>g.reduce((v,r)=>v+pieces(r)[i],0))]),
    ['Total',a.length,...total]);
}

function JobberTable({report,groups,count}){
  const cells=values=>values.map((v,i)=><td key={i}>{typeof v==='number'?number(v):v}</td>);
  return <DataTable headings={report.headers} label={report.title} className="rep-jobber">
    {groups.map(({name,subtotal,lots})=><tbody key={name}>
      <tr className="rep-group"><th scope="rowgroup" colSpan={5}>{name} · {lots.length} {lots.length===1?'lot':'lots'}</th>{cells(subtotal)}</tr>
      {lots.map(([id,...values])=><tr key={id}><th scope="row"><a href={url({lot_no:id})}>{id}</a></th>{cells(values)}</tr>)}
    </tbody>)}
    <tfoot><tr><th colSpan={5}>Grand total · {count} {count===1?'lot':'lots'}</th>{cells(report.foot)}</tr></tfoot>
  </DataTable>;
}

function Photos({lot,both=false}){
  const ids=photoKeys.map((key,i)=>lot[key+'_id']?i:null).filter(i=>i!==null);
  return ids.slice(0,both?2:1).map(i=><SavedPhoto key={i} lot={lot} index={i}/>);
}

export function Reports({signal,settings,lot,admin}){
  const [index,tab]=useState(0),[filters,set]=useState({...blank,lot:lot||''}),[down,reverse]=useState(false);
  const [busy,work]=useState(false),[issue,fail]=useState(null),[notice,note]=useState('');
  const [page,turn]=useState(0),[expanded,expand]=useState(false),[printing,print]=useState(false);
  useEffect(()=>{
    const start=()=>print(true),end=()=>print(false);
    window.addEventListener('beforeprint',start);window.addEventListener('afterprint',end);
    return ()=>{window.removeEventListener('beforeprint',start);window.removeEventListener('afterprint',end)};
  },[]);
  const source=useResource(readLots,'register',signal);
  const financial=admin&&(index===3||index===5);
  const lotReturns=admin&&index===0;
  const needsCards=financial||lotReturns;
  const jobberReport=admin&&index===3;
  const load=useCallback(async()=>{
    const rows=source.data||[];
    if(!needsCards)return new Map();
    const result=new Map();
    for(let i=0;i<rows.length;i+=6){
      const batch=await Promise.all(rows.slice(i,i+6).map(r=>rpc('get_job_card',{lot:r.lot_no})));
      batch.forEach((card,j)=>result.set(rows[i+j].lot_no,card));
    }
    return result;
  },[source.data,needsCards]);
  const cards=useResource(load,needsCards?'private':'public',signal);
  const waiting=source.loading||needsCards&&cards.loading;
  const error=source.error||(needsCards&&cards.error);
  const all=(source.data||[]).map(r=>{
    const entry=needsCards?cards.data?.get(r.lot_no):null;
    const c=entry?.job_card;
    const rate=c?.rate?Math.round(Number(c.rate)*100):null;
    const amount=rate==null?null:rate*r.pieces;
    const q=jobQuantities(c,r.pieces);
    return {...r,days:q.days,receivedPieces:q.inward,samplePieces:q.samples,shortPieces:q.short,
      worker:c?.worker||r.jobber,outward:c?.issued_on,returned:c?.inward_on,washer:c?.washer?.trim()||'',rate,amount,payment:entry?.job_payment,pending:entry?.job_payment==='Pending'?amount:0};
  });
  const {from,to,worker,status}=filters;
  const invalid=from&&to&&from>to;
  const {washer,inwardDate}=filters;
  const matchesCard=r=>(!washer||(washer==='missing'?!r.washer:washer==='name:'+r.washer))&&
    (!inwardDate||Boolean(r.returned)===(inwardDate==='Recorded'));
  const a=all.filter(r=>(!jobberReport||matchesCard(r))&&r.lot_no.toLowerCase().includes(filters.lot.trim().toLowerCase())&&(!from||r.cutting_date>=from)&&(!to||r.cutting_date<=to)&&(!worker||r.worker===worker)&&(!status||r.status===status));
  if(down)a.reverse();
  const t=build(index,a,settings,admin);
  const count=sum(a,'pieces'),paid=sum(a,'amount')-sum(a,'pending');
  const pieceStats=lotReturns?returnHeaders.map((name,i)=>{
    const value=t.foot[4+i];
    return [name,typeof value==='number'?number(value):value];
  }):[['Regular pcs',number(sum(a,'mainPieces'))],['Balance pcs',number(sum(a,'balancePieces'))],['Total cutting',number(count)+' pcs']];
  const stats=index===5?[['Lots',a.length],['Pieces',number(count)],['Total amount',cash(sum(a,'amount'))],['Paid',cash(paid)],['Pending',cash(sum(a,'pending'))]]:
    [['Total lots',a.length],...pieceStats,['Average',count?(sum(a,'inward')/count).toFixed(3)+' m/pc':'—']];
  const missing=financial?a.filter(r=>r.amount==null).length:0;
  const context=[from&&'From '+from,to&&'To '+to,worker,status,filters.lot&&'Lot search '+filters.lot,
    lotReturns&&a.some(r=>r.receivedPieces==null)&&'Inward and short totals include only lots with recorded inward pieces.',
    jobberReport&&washer&&'Washer: '+(washer==='missing'?'Not recorded':washer.slice(5)),
    jobberReport&&inwardDate&&'Inward date: '+inwardDate,
    missing&&missing+' lots without rate excluded from amounts'].filter(Boolean).join(' · ')||'All cutting lots';
  const links=new Map(a.map(r=>[r.lot_no,r]));
  const current=Math.min(page,Math.max(0,Math.ceil(t.rows.length/25)-1));
  const visible=printing?t.rows:t.rows.slice(current*25,current*25+25);
  const reset=()=>{turn(0);note('');fail(null)};
  async function output(kind){
    work(true);fail(null);note('');
    try{
      const tables=[];
      if(jobberReport){
        const rows=t.rows.flatMap(({name,lots,subtotal})=>[
          ...lots.map(row=>[name,...row]),[name,'Subtotal','','','','',...subtotal]
        ]);
        rows.push(['Grand total',a.length+' lots','','','','',...t.foot]);
        tables.push({title:t.title,headers:['Jobber',...t.headers],rows,columns:[60,225,320,488,656,725,891,974,1057,1152,1247,1338,1410]});
      }else for(let i=1;i<t.headers.length;i+=8){
        const pick=row=>[row[0],...row.slice(i,i+8)];
        tables.push({title:t.title+(i>1?' continued '+i:''),headers:pick(t.headers),rows:[...t.rows,t.foot].map(pick)});
      }
      const fn=kind==='Excel'?downloadExcel:downloadPdf;
      note(await fn({rows:[],tables,onlyTables:true},settings.business_name,context,kind==='Share PDF')||'');
    }catch(e){fail(e)}finally{work(false)}
  }
  function cell(row,v,j){
    if(j===0&&links.has(v)&&![3,4,7].includes(index)){
      const r=links.get(v);
      return <div className="rep-link">{index===0&&<Photos lot={r}/>}<a href={url(r)}>{v}</a></div>;
    }
    if(j===1&&[3,4,7].includes(index))return <div className="rep-link">{v.split(', ').map(id=><a key={id} href={'#/lots/'+encodeURIComponent(id)+'/record'}>{id}</a>)}</div>;
    if(['Paid','Pending','Open','Closed'].includes(v))return <span className={'rep-status '+v}>{v}</span>;
    return typeof v==='number'?v.toLocaleString('en-IN'):v;
  }
  return <div className="report-book">
    <div className="page-heading"><h1>Reports</h1><div className="actions no-print">
      <button className="button" onClick={()=>window.print()}>Print</button>
      {['Excel','PDF','Share PDF'].map(k=><button className={'button '+(k==='PDF'?'primary':'')} key={k} disabled={busy||!a.length||waiting||!!error} onClick={()=>output(k)}>{k==='Share PDF'?k:'Download '+k}</button>)}
    </div></div>
    <section className="panel no-print">
      <div className="rep-tabs">{tabs.map((name,i)=>(i!==5||admin)&&<button key={name} aria-pressed={index===i} onClick={()=>{reset();tab(i);set({...filters,worker:'',washer:'',inwardDate:''})}}>{name}</button>)}</div>
      <div className="rep-filter">{[['lot','Lot number',{placeholder:'Search lot no.'}],['from','From',{type:'date'}],['to','To',{type:'date'}],['worker','Jobber',{options:options('All jobbers',[...new Set(all.map(r=>r.worker).filter(Boolean))].sort())}],['status','Lot status',{options:[['','All lots'],['open','Open'],['complete','Closed']]}]].map(([k,name,props])=><Field key={k} label={name} value={filters[k]} change={v=>{reset();set({...filters,[k]:v})}} {...props}/>)}
        {jobberReport&&<>
          <Field label="Washer Name" value={washer} change={v=>{reset();set({...filters,washer:v})}} options={[['','All washers'],['missing','Not recorded'],...[...new Set(all.map(r=>r.washer).filter(Boolean))].sort().map(name=>['name:'+name,name])]}/>
          <Field label="Inward Date" value={inwardDate} change={v=>{reset();set({...filters,inwardDate:v})}} options={options('All lots',['Recorded','Not recorded'])}/>
        </>}
        <button className="button" onClick={()=>{reset();set(blank);reverse(false)}}>Reset</button>
      </div>
    </section>
    <ErrorNotice error={error||issue} retry={error?()=>{source.refresh();cards.refresh()}:undefined}/>
    {notice&&<p role="status">{notice}</p>}
    {invalid?<Empty>End date must be on or after start date.</Empty>:waiting?<Empty>Loading reports…</Empty>:error?null:!a.length?<Empty>No cutting lots match these filters.</Empty>:<>
    <div className="rep-stats panel">{stats.map(([name,v])=><div key={name}>{name}<strong>{v}</strong></div>)}</div>
    <Panel title={t.title} secondary={context} actions={<button className="button small" onClick={()=>{reverse(!down);turn(0)}}>Lot no. {down?'↓':'↑'}</button>}>
      {missing>0&&<p className="remarks">{missing} lots without a job card or rate excluded from amounts.</p>}
      {index===6?<div className="rep-designs">{visible.map(row=><div key={row[0]}><div className="rep-link"><Photos lot={links.get(row[0])} both/></div><a href={url(links.get(row[0]))}>{row[0]} / {row[1]}</a><div>{row[2]} · {row[3]}</div>{row[4]!=='—'&&<div>Repeat of {row[4]}</div>}{row[5]} pcs</div>)}</div>:
      jobberReport?<JobberTable report={t} groups={visible} count={a.length}/>:
      <DataTable headings={t.headers} label={t.title}><tbody>{visible.map((row,i)=><tr key={i}>{row.map((v,j)=><td key={j}>{cell(row,v,j)}</td>)}</tr>)}</tbody>
      <tfoot><tr>{t.foot.map((v,i)=><th key={i}>{v}</th>)}</tr></tfoot></DataTable>}
      {t.rows.length>25&&<div className="pagination no-print"><button className="button" disabled={!current} onClick={()=>turn(current-1)}>Previous</button>{current+1} / {Math.ceil(t.rows.length/25)}<button className="button" disabled={(current+1)*25>=t.rows.length} onClick={()=>turn(current+1)}>Next</button></div>}
    </Panel></>}
    <details className="no-print" onToggle={e=>expand(e.currentTarget.open)}><summary>Detailed reports by cutting date and fabric</summary>{expanded&&<Detailed {...{signal,lot,settings}}/>}</details>
  </div>;
}
