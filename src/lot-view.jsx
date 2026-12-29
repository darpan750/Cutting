import { GroupBreakdown, GroupSummary } from './group-breakdown.jsx';
import { baleStats, hasMix, mixLabel, groupStats, readGroups, quantities } from './production.js';
import { useState } from 'react';
import { SavedPhoto } from './design.jsx';
import { photoKeys, previousDesign } from './design-options.js';
import { lotSizes, shrinkages } from './worksheet.js';
import { roundMetres, dateLabel, fieldLabel, fieldVisible, number, reconcile, sizeTotals, timeLabel, visibleFacts } from './model.js';
import { DataTable, Dialog, Empty, FabricDifference, Facts, Panel, metres } from './ui.jsx';

const paths = {
  back:'M20 12H4m7-7-7 7 7 7',
  edit:'M14 5l5 5m-16 11 5-1L21 7l-5-5L3 15z',
  delete:'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
  expand:'M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6',
  add:'M12 5v14M5 12h14',
  info:'M12 11v5m0-9v.3M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',
  photo:'M3 4h18v16H3zM3 17l5-5 4 4 4-4 5 5M15 9a2 2 0 1 1-4 0 2 2 0 1 1 4 0'
};
function Icon({ name }) {
  return <svg className="book-icon" aria-hidden="true" viewBox="0 0 24 24"><path d={paths[name]}/></svg>;
}

export const statusLabel = lot => lot.archived ? 'Archived' : lot.status === 'complete' ? 'Closed' : 'Open';
export const customFacts = (settings,scope,row) => settings.field_definitions
  .filter(field => field.scope === scope && field.active && row.extra?.[field.id])
  .map(field => [field.label,row.extra[field.id]]);

export function Controls({ entity, row, open, canWrite, isAdmin }) {
  if (!canWrite) return null;
  const label = entity + ' ' + (row.name || row.batch_no || row.reference || row.work_type || '');
  return <span className="record-actions no-print">
    <button type="button" aria-label={'Edit '+label} title="Edit" onClick={() => open({ entity,row })}><Icon name="edit"/></button>
    {isAdmin && <button type="button" className="remove" aria-label={'Delete '+label} title="Delete" onClick={() => open({ entity,row,operation:'delete' })}><Icon name="delete"/></button>}
  </span>;
}

export function LotOverview({ record, settings, summary, permissions, role }) {
  const { lot, colours, cuts } = record;
  const { canWrite,isAdmin,open } = permissions;
  const closed = lot.status === 'complete';
  const photos = photoKeys.filter(key=>lot[key+'_id']);
  const markers = [...new Set(cuts.map(c => c.marker_metres).filter(Boolean))];
  const dimensions = shrinkages.filter(([key])=>fieldVisible(settings,'batch',key)).map(([key,label,unit])=>{
    const rows = record.batches.filter(b=>b[key]!=null);
    const format = value => number(value)+unit;
    const common = rows.length===record.batches.length && new Set(rows.map(b=>b[key])).size===1;
    return [fieldLabel(settings,'batch',key,label),common ? format(rows[0][key]) :
      rows.map(b=>b.batch_no+' · '+format(b[key])).join('\n')];
  });
  const edit = () => open({ entity:'lot',row:lot });
  const previous = previousDesign(lot);
  const facts = [
    ...visibleFacts(settings,'lot',[['sort_no','Sort no.',lot.sort_no],['style_no','Style',lot.style_no]]),
    [fieldLabel(settings,'colour','name','Fabric'),colours.map(c=>c.name).join(', ') || 'Not set'],
    ...visibleFacts(settings,'lot',[['fit','Fit',previous?.fit || lot.fit || 'Not set'],['belt_type','Belt Type',lot.belt_type || (previous ? previous.belt_type+' (suggested)' : 'Not set')]]),
    ...visibleFacts(settings,'lot',[['fit','Previous fit',previous && lot.fit]]),
    ['Repeat lot',lot.repeat_lot_no],
    ...(fieldVisible(settings,'cut','marker_metres') && markers.length ? [[fieldLabel(settings,'cut','marker_metres','Lay length'),markers.map(number).join(' / ')+' m']] : []),
    ...dimensions,['Lay multiplier','× '+lot.lay_multiplier],
    ['Average',summary.average==null?'—':summary.average.toFixed(3)+' m/pc'],
    ...visibleFacts(settings,'lot',[['register_no','Register no.',lot.register_no],['order_no','Order / soft no.',lot.order_no],
      ['item','Item',lot.item],['party','Party',lot.party],['cutting_master','Cutting Master',lot.cutting_master]]),
    ['Jobber',lot.jobber],
    ...customFacts(settings,'lot',lot)
  ];
  const metrics = [['Total pieces',number(summary.pieces)],['Regular',number(summary.mainPieces)],['Balance pcs',number(summary.balancePieces)],
    ['Fabric inward',metres(summary.inward)],['Total used',metres(summary.used)],['Net difference',metres(summary.remaining)]];
  return <>
    <div className="lot-bar no-print"><a href={lot.archived?'#/lots/archived':'#/lots'}><Icon name="back"/>{lot.archived?'Archived lots':'Cutting Book'}</a>
      <span>Updated {timeLabel(lot.updated_at)}</span></div>
    <section className="lot-overview">
      <div className="lot-identity">
        {photos.length ? <div className={'lot-gallery'+(photos.length===2?' pair':'')}>
          {photoKeys.map((key,index)=>lot[key+'_id'] && <div className="lot-photo" key={key}>
            <SavedPhoto lot={lot} index={index}/><span className="zoom-cue no-print"><Icon name="expand"/></span>
          </div>)}
          {canWrite && photos.length===1 && <button type="button" className="add-second no-print" onClick={edit}><Icon name="add"/>Add second photo</button>}</div>
          : canWrite && <button type="button" className="attach-design no-print" onClick={edit}><Icon name="photo"/>Add photo</button>}
        <div className="lot-data">
          <div className="lot-title">
            <div><div className="lot-name"><h1>Lot {lot.lot_no}</h1>
              <span className={'badge '+statusLabel(lot).toLowerCase()}>{statusLabel(lot)}</span></div>
              <p>{dateLabel(lot.cutting_date)} · {record.batches.length} {record.batches.length===1?'roll':'rolls'} · {record.cuts.length} {record.cuts.length===1?'entry':'entries'}</p></div>
            {role !== 'viewer' && <div className="actions no-print">
              {canWrite && <button type="button" className="button" onClick={edit}><Icon name="edit"/>Edit lot</button>}
              {isAdmin && !lot.archived && <button type="button" className="button" disabled={permissions.jobEditing}
                title={permissions.jobEditing?'Save or cancel the job card first':undefined}
                onClick={()=>open({entity:'lot',operation:'rename'})}>Change lot number</button>}
              {isAdmin && lot.archived && <>
                <button type="button" className="button primary" onClick={()=>open({entity:'lot',row:lot,operation:'restore'})}>Restore lot</button>
                <button type="button" className="button delete" onClick={()=>open({entity:'lot',row:lot,operation:'purge'})}><Icon name="delete"/>Permanently delete</button>
              </>}
              {isAdmin && !lot.archived && <button type="button" className="button primary" onClick={()=>open({entity:'lot',row:lot,operation:closed?'reopen':'close'})}>{closed?'Reopen lot':'Close lot'}</button>}
              <details className="lot-more" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open=false;}}
                onKeyDown={e=>{ if(e.key==='Escape') e.currentTarget.open=false; }}>
                <summary className="button" aria-label="More lot actions">•••</summary>
                <div onClick={e=>{e.currentTarget.parentElement.open=false;}}>
                  <button type="button" onClick={()=>window.print()}>Print lot</button>
                  <a href={'#/reports/'+encodeURIComponent(lot.lot_no)}>Lot report</a>
                  {isAdmin && !lot.archived && <button type="button" className="remove" onClick={()=>open({entity:'lot',row:lot,operation:'delete'})}>Archive lot</button>}
                </div>
              </details>
            </div>}
          </div>
          <Facts rows={facts}/>
        </div>
      </div>
      <div className="lot-stats">{metrics.map(([label,value])=><div key={label}><span>{label}</span>
        <strong className={label==='Net difference' && summary.remaining<0?'negative':''}>{value}</strong></div>)}</div>
    </section>
    {closed && role === 'staff' && <p className="notice no-print" role="status">This lot is closed. Ask an admin to reopen it before making changes.</p>}
  </>;
}

function ExtraInfo({ title, rows, children }) {
  const [show,setShow] = useState(false);
  if (!rows.some(([,value])=>value!=='' && value!=null)) return children??null;
  return <>
    <button type="button" className={children?'cut-bale':'entry-info no-print'} aria-label={title} title={title} onClick={()=>setShow(true)}>{children??<Icon name="info"/>}</button>
    {show && <Dialog title={title} close={()=>setShow(false)}><Facts rows={rows}/></Dialog>}
  </>;
}

export function Fabric({ record, settings, permissions, summary }) {
  const { batches,colours,cuts } = record;
  const showSort = fieldVisible(settings,'lot','sort_no');
  const { canWrite,open } = permissions;
  const [managing,setManaging] = useState(false);
  const column = (key,label) => fieldLabel(settings,'batch',key,label);
  const showWidth = fieldVisible(settings,'batch','width_inches');
  const details = batch => [
    ...visibleFacts(settings,'batch',[
      ['barcode','Barcode',batch.barcode],['roll_count','Rolls',batch.roll_count],['supplier','Mill / supplier',batch.supplier],
      ['bill_no','Challan / bill',batch.bill_no],['received_on','Inward date',batch.received_on && dateLabel(batch.received_on)],['fabric','Fabric quality',batch.fabric],
      ['shrink_length','Length shrinkage',batch.shrink_length != null ? number(batch.shrink_length)+'%' : null],
      ['shrink_width','Width shrinkage',batch.shrink_width != null ? number(batch.shrink_width)+'%' : null],
      ['remarks','Remarks',batch.remarks],
    ]), ...customFacts(settings,'batch',batch)
  ];
  const total = key => batches.reduce((n,b)=>n+Number(b[key]||0),0);
  const usage = (stats,net=false) => <>
    <td>{number(stats.main)}</td><td>{number(stats.balance)}</td><td>{number(stats.waste)}</td>
    <td>{number(stats.used)}</td><td>{net ? metres(stats.remaining) : <FabricDifference value={stats.remaining}/>}</td>
    <td>{stats.average?.toFixed(3) ?? '—'}</td>
  </>;
  return <Panel title="Fabric rolls" actions={canWrite && <>
    {colours.length ? <button type="button" className="button small" onClick={()=>setManaging(true)}>Fabrics</button> :
      <button type="button" className="button small" onClick={()=>open({entity:'colour'})}>Add fabric</button>}
    <button type="button" className="button small secondary" disabled={!colours.length} onClick={()=>open({entity:'batch'})}><Icon name="add"/>Add roll</button>
  </>}>
    {managing && canWrite && <Dialog title="Fabrics" close={()=>setManaging(false)}>
      <div className="dialog-body">{colours.map(row=><div className="colour-edit" key={row.id}><strong>{row.name}</strong>
        <Controls {...permissions} entity="colour" row={row} open={change=>{setManaging(false);open(change);}}/></div>)}</div>
      <div className="dialog-footer"><button type="button" className="button primary" onClick={()=>{setManaging(false);open({entity:'colour'});}}>Add fabric</button></div>
    </Dialog>}
    {!batches.length ? <Empty>No fabric rolls recorded.</Empty> :
      <DataTable label="Fabric difference by bale" className="numeric bale-table" headings={[...(showSort?['Sort No.']:[]),column('batch_no','Bale no.'),fieldLabel(settings,'colour','name','Fabric'),'Parts',
        ...(showWidth?[column('width_inches','Layer width (in)')]:[]),
        column('metres','Inward m'),'Sample m','Other m','Main m','Balance m','Waste m','Used m','Difference','Avg m/pc',...(canWrite?['Actions']:[])]}>
        <tbody>{batches.map(batch=><tr key={batch.id}>
          {showSort && <td>{batch.sort_no || record.lot.sort_no || '—'}</td>}
          <th scope="row">{batch.batch_no}<ExtraInfo title={'Bale '+batch.batch_no} rows={details(batch)}/></th>
          <td>{fabricDescription(colours.find(c=>c.id===batch.colour_id)?.name)}</td><td>{batch.p_count??'—'}</td>
          {showWidth && <td>{batch.width_inches==null?'—':number(batch.width_inches)}</td>}
          <td>{number(batch.metres)}</td><td>{number(batch.sample_metres)}</td><td>{number(batch.other_metres)}</td>
          {usage(baleStats(cuts,batch))}
          {canWrite && <td><Controls entity="batch" row={batch} {...permissions}/></td>}
        </tr>)}</tbody>
        <tfoot><tr><th colSpan={showSort?3:2}>Lot total</th><td>{total('p_count')||'—'}</td>{showWidth && <td/>}<td>{number(summary.inward)}</td>
          <td>{number(total('sample_metres'))}</td><td>{number(total('other_metres'))}</td>{usage(summary,true)}{canWrite && <td/>}</tr></tfoot>
      </DataTable>}
    {batches.map(batch=>{
      const fields=details(batch).filter(([,value])=>value!=='' && value!=null);
      return fields.length>0 && <div className="print-only print-entry" key={batch.id}>
        <strong>{batch.batch_no}</strong> · {fields.map(([name,value])=>name+' '+value).join(' · ')}</div>;
    })}
  </Panel>;
}

function fabricDescription(value) {
  return value || 'Not set';
}

function cutLabel(record,cut) {
  if(hasMix(cut)) return mixLabel(cut,record.batches);
  const batch = record.batches.find(b=>b.id===cut.batch_id);
  return [batch?.batch_no,fabricDescription(record.colours.find(c=>c.id===batch?.colour_id)?.name)].filter(Boolean).join(' · ');
}

function cutFacts(cut,settings) {
  const roll = cut.roll_metres == null ? null : reconcile([{ metres:cut.roll_metres }],[cut]);
  return [
    ...visibleFacts(settings,'cut',[
      ['cut_on','Date',dateLabel(cut.cut_on)],['reference','Reference',cut.reference],
      ['roll_metres','Roll length',roll && metres(cut.roll_metres)],['marker_metres','Lay length',cut.marker_metres!=null && metres(cut.marker_metres) || null],
      ['layers','Layers',cut.layers],['main_used','Main used',metres(cut.main_used)],['balance_used','Balance used',metres(cut.balance_used)],
      ['waste_metres','Waste',metres(cut.waste_metres)],['remarks','Remarks',cut.remarks]
    ]),
    ...(roll && fieldVisible(settings,'cut','roll_metres') ? [['Roll remaining',metres(roll.remaining)]] : []),
    ...customFacts(settings,'cut',cut)
  ];
}

function CutInfo({ cut,settings }) {
  return <ExtraInfo title={'Cutting entry · '+dateLabel(cut.cut_on)} rows={cutFacts(cut,settings)}/>;
}

export function Cutting({ record,settings,permissions,summary }) {
  const { canWrite,open } = permissions;
  const main = record.cuts.filter(c=>c.main_used>0 || c.quantities.some(q=>q.pieces>0) ||
    !(c.balance_used>0 || c.quantities.some(q=>q.balance_pieces>0)));
  const totals = sizeTotals(main.map(c=>({quantities:c.quantities.map(q=>({...q,balance_pieces:0}))})));
  const sizes = lotSizes(settings.sizes,record.lot.sheet_size_ids,totals).filter(s=>totals.get(s.id)>0);
  const label = (key,name)=>fieldLabel(settings,'cut',key,name);
  const layers = fieldVisible(settings,'cut','layers');
  const grid = columns => <DataTable label="Size-wise cutting register" className="numeric size-book"
    headings={['Bale No.',...columns.map(s=>s.label),'Lay (m)',...(layers?[label('layers','Layers')]:[]),label('main_used','Main m'),label('pieces','Pieces'),...(canWrite?['Actions']:[])]}>
    <tbody>{main.map(cut=>{
      const bySize = new Map(cut.quantities.map(q=>[q.size_id,q]));
      const bale=hasMix(cut)?'MIX':record.batches.find(b=>b.id===cut.batch_id)?.batch_no||'—';
      return <tr key={cut.id}><th scope="row">
        <ExtraInfo title={bale+' · Cutting details'} rows={[['Bale / fabric',cutLabel(record,cut)],...cutFacts(cut,settings)]}>{bale}</ExtraInfo>
      </th>
        {columns.map(s=>{
          const q=bySize.get(s.id);
          return <td key={s.id}>{q?.pieces?number(q.pieces):'—'}
            {cut.method==='ratio' && q?.ratio>0 && <small className="cell-note">Ratio {q.ratio}</small>}</td>;
        })}
        <td>{cut.marker_metres ?? '—'}</td>
        {layers && <td>{cut.layers ?? '—'}</td>}
        <td>{number(cut.main_used)}</td><td><strong>{number(reconcile([],[cut]).mainPieces)}</strong></td>
        {canWrite && <td><Controls entity="cut" row={cut} {...permissions}/></td>}
      </tr>;
    })}</tbody>
    <tfoot><tr><th>Regular pieces</th>{columns.map(s=><td key={s.id}>{number(totals.get(s.id))}</td>)}
      <td/>{layers && <td>{number(main.reduce((n,c)=>n+Number(c.layers||0),0))}</td>}
      <td>{number(summary.main)}</td><td>{number(summary.mainPieces)}</td>{canWrite && <td/>}</tr></tfoot>
  </DataTable>;
  return <Panel title="Size-wise cutting" actions={canWrite &&
    <><button type="button" className="button small" disabled={!record.batches.length} onClick={()=>open({entity:'cut',advanced:true})}>Advanced entry</button>
    <button type="button" className="button small secondary" disabled={!record.batches.length} onClick={()=>open({entity:'cut'})}><Icon name="add"/>Add cutting entry</button></>}>
    {!main.length ? <Empty>No regular cutting entries.</Empty> : <>
      <div className={sizes.length>10?'no-print':''}>{grid(sizes)}</div>
      {sizes.length>10 && <div className="print-only">{Array.from({length:Math.ceil(sizes.length/10)},(_,i)=>
        <div key={i}>{grid(sizes.slice(i*10,i*10+10))}</div>)}</div>}
    </>}
    {record.cuts.map(cut=><div className="print-only print-entry" key={cut.id}><strong>{cutLabel(record,cut)}</strong> · {cutFacts(cut,settings)
      .filter(([,value])=>value!=='' && value!=null).map(([name,value])=>name+' '+value).join(' · ')}</div>)}
  </Panel>;
}

export function BalancePieces({ record,settings,permissions,summary }) {
  const { canWrite,open } = permissions;
  const entries = record.cuts.filter(c=>c.balance_used>0 || c.quantities.some(q=>q.balance_pieces>0));
  const totals = new Map();
  for (const cut of entries) for (const q of cut.quantities) {
    if (q.balance_pieces>0) totals.set(q.size_id,(totals.get(q.size_id)||0)+Number(q.balance_pieces));
  }
  const columns = lotSizes(settings.sizes,record.lot.sheet_size_ids,totals).filter(s=>totals.has(s.id));
  if (!canWrite && !entries.length) return null;
  return <Panel title="Balance pieces" actions={canWrite &&
    <button type="button" className="button small secondary" disabled={!record.batches.length} onClick={()=>open({entity:'cut',balanceOnly:true})}><Icon name="add"/>Add balance</button>}>
    {!entries.length ? <Empty>No balance pieces recorded.</Empty> :
      <DataTable label="Balance piece details" className="balance-book size-book" headings={['Bale / fabric',...columns.map(s=>s.label),'Pieces','m/pc','Fabric m','Details',...(canWrite?['Actions']:[])]}>
        <tbody>{entries.map(cut=>{
          const quantities = cut.quantities.filter(q=>q.balance_pieces>0);
          return <tr key={cut.id}>
            <th scope="row">{cutLabel(record,cut)}<CutInfo {...{cut,settings}}/><small className="cell-note">{dateLabel(cut.cut_on)}</small></th>
            {columns.map(size=><td key={size.id}>{quantities.find(q=>q.size_id===size.id)?.balance_pieces ?? '—'}</td>)}
            <td>{number(quantities.reduce((n,q)=>n+Number(q.balance_pieces),0))}</td>
            <td>{cut.balance_rate ?? '—'}</td><td>{number(cut.balance_used)}</td><td className="balance-details">{cut.remarks||'—'}</td>
            {canWrite && <td><Controls entity="cut" row={cut} {...permissions}/></td>}
          </tr>;
        })}</tbody>
        <tfoot><tr><th>Total balance</th>{columns.map(s=><td key={s.id}>{number(totals.get(s.id))}</td>)}<td>{number(summary.balancePieces)}</td><td/><td>{number(summary.balance)}</td><td/>{canWrite && <td/>}</tr></tfoot>
      </DataTable>}
  </Panel>;
}

export function GroupTable({record,settings,summary,permissions}) {
  const counts=quantities(record.cuts,settings);
  const groups=groupStats(readGroups(record.lot,settings),counts,roundMetres(summary.inward-summary.main-summary.balance));
  if(!groups.length && !permissions.canWrite) return null;
  const edit=()=>permissions.open({entity:'lot',row:record.lot,focusGroups:true});
  return <Panel title="Size-group averages" actions={permissions.canWrite &&
    <button type="button" className="button small secondary" onClick={edit}>{groups.length?'Edit groups':'Add groups'}</button>}>
    {groups.length ? <GroupBreakdown groups={groups} counts={counts}/> :
      <Empty>Choose sizes to see each group’s regular and balance pieces, metres and average.</Empty>}
    {!!groups.length && <GroupSummary groups={groups} measured={summary.main+summary.balance} pieces={summary.pieces}
      inward={summary.inward} sample={record.batches.reduce((n,b)=>n+Number(b.sample_metres),0)}
      other={record.batches.reduce((n,b)=>n+Number(b.other_metres),0)} waste={summary.waste} remaining={summary.remaining}/>}
  </Panel>;
}
