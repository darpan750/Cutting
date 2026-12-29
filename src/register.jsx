import { useCallback, useEffect, useState } from 'react';
import { checked, client, rpc, useResource } from './api.js';
import { useLiveFilters } from './live-filters.js';
import { JobCard } from './job-card.jsx';
import { CuttingSheet } from './worksheet.jsx';
import { LotEditor } from './editor.jsx';
import { GroupTable, BalancePieces, Controls, Cutting, Fabric, LotOverview, customFacts, statusLabel } from './lot-view.jsx';
import { dateLabel, fieldLabel, fieldVisible, money, number, reconcile, timeLabel, visibleFacts } from './model.js';
import { DataTable, Dialog, Empty, ErrorNotice, Facts, Field, Panel } from './ui.jsx';

const lotHref = lot => `#/lots/${encodeURIComponent(lot)}/record`;

function LotList({ rows, settings }) {
  if (!rows.length) return <Empty>No lots match this view.</Empty>;
  return <div className="lot-list">{rows.map(lot => <a href={lotHref(lot.lot_no)} key={lot.lot_no} className="lot-row">
    <div><strong>Lot {lot.lot_no}</strong><span>{[dateLabel(lot.cutting_date),lot.fabrics,fieldVisible(settings,'lot','fit') && lot.fit,fieldVisible(settings,'lot','belt_type') && lot.belt_type].filter(Boolean).join(' · ')}{lot.repeat_lot_no && ` · Repeat of ${lot.repeat_lot_no}`}{fieldVisible(settings,'lot','style_no') && lot.style_no && ` · ${fieldLabel(settings,'lot','style_no','Style')} ${lot.style_no}`}{fieldVisible(settings,'lot','order_no') && lot.order_no && ` · ${fieldLabel(settings,'lot','order_no','Order')} ${lot.order_no}`}</span></div>
    <div><strong>{number(lot.pieces)} pcs</strong><span className={`badge ${statusLabel(lot).toLowerCase()}`}>{statusLabel(lot)}</span></div>
  </a>)}</div>;
}

export function Dashboard({ signal, canWrite, settings }) {
  const load = useCallback(() => rpc('book_dashboard'), []);
  const { data, loading, error, refresh } = useResource(load,'dashboard',signal);
  return <>
    <div className="page-heading"><div><p className="eyebrow">GARMENT PRODUCTION</p><h1>Production overview</h1><p>Follow cutting progress across the lot register.</p></div>
      {canWrite && <a className="button primary" href="#/new">New Cutting</a>}</div>
    <ErrorNotice error={error} retry={refresh} />
    {!data && loading && <Empty>Loading production…</Empty>}
    {data && <>
      <div className="metrics">{[['Pieces today',data.today],['Total pieces',data.pieces],['Active lots',data.lots],['Cutting entries',data.entries],['Open lots',data.pending]].map(([label,value], index) =>
        <div className={`metric ${index === 0 ? 'featured' : ''}`} key={label}><span>{label}</span><strong>{number(value)}</strong></div>)}</div>
      <div className="dashboard-grid">
        <Panel title="Recently updated lots" actions={<a className="button small" href="#/lots">All lots</a>}><LotList rows={data.recent.slice(0,8)} settings={settings} /></Panel>
        <Panel title="Quick actions" className="quick"><div className="quick-links">
          {canWrite && <a className="button" href="#/new-lot">Create empty lot</a>}
          <a className="button" href="#/lots">Search the register</a>
          <a className="button" href="#/lots/open">Review open lots</a>
          <a className="button" href="#/reports">Production reports</a>
        </div></Panel>
      </div>
    </>}
  </>;
}

const emptySearch = { term:'', start_on:'', end_on:'', style:'', colour:'', state:'' };

export function Register({ signal, canWrite, isAdmin, view, settings }) {
  const initial = { ...emptySearch, state:view };
  const {draft,applied:filters,page,setPage,change,submit,clear,invalid,pending}=useLiveFilters(initial);
  const load = useCallback(() => rpc('lot_search', { ...filters, start_on:filters.start_on || null, end_on:filters.end_on || null, page_number:page }), [filters,page]);
  const { data, loading, error, refresh } = useResource(load,JSON.stringify([filters,page]),signal);
  return <>
    <div className="page-heading"><div><p className="eyebrow">CUTTING REGISTER</p><h1>{!canWrite ? 'Closed lots' : view === 'archived' ? 'Archived lots' : 'Lots'}</h1></div>
      <div className="actions">{isAdmin && <a className="button" href={view === 'archived' ? '#/lots' : '#/lots/archived'}>{view === 'archived' ? 'Active lots' : 'Archived'}</a>}
        {canWrite && view !== 'archived' && <><a className="button" href="#/new-lot">Create empty lot</a><a className="button primary" href="#/new">New Cutting</a></>}</div></div>
    <Panel title="Find a lot" className="no-print">
      <form className="filters" onSubmit={submit}>
        <div className="form-grid">
          {[
            ['term','Search lot records',{ type:'search', placeholder:'Lot, fabric, fit, belt or date' }],
            ['start_on','Lot date from',{ type:'date', max:draft.end_on || undefined }], ['end_on','Lot date to',{ type:'date', min:draft.start_on || undefined }],
            ...(fieldVisible(settings,'lot','style_no') ? [['style',fieldLabel(settings,'lot','style_no','Style')]] : []),
            ['colour',fieldLabel(settings,'colour','name','Fabric')],
            ...(canWrite ? [['state',fieldLabel(settings,'lot','status','Status'),{ options:[['','All active'],['open','Open'],['complete','Closed'],...(isAdmin ? [['archived','Archived']] : [])] }]] : []),
          ].map(([key,label,props]) => <Field key={key} {...props} label={label} value={draft[key]} change={value => change(key,value,props?.type==='date'||props?.options)} />)}
        </div>
        <div className="actions"><button className="button primary">Search lots</button><button type="button" className="button" onClick={clear}>Clear filters</button></div>
      </form>
    </Panel>
    {invalid?<Empty>End date must be on or after start date.</Empty>:<Panel title={data ? `${number(data.count)} ${data.count === 1 ? 'lot' : 'lots'}` : 'Search results'} secondary={pending?'Searching…':'Lot number · Ascending'}>
      <ErrorNotice error={error} retry={refresh} />
      {!data && loading && <Empty>Loading lots…</Empty>}
      {data && <><LotList rows={data.rows} settings={settings} />{(page > 0 || data.count > 25) && <div className="pagination">
        <button type="button" className="button small" disabled={page === 0 || loading || pending} onClick={() => setPage(page - 1)}>Previous</button>
        <span>Page {page + 1} of {Math.max(1,Math.ceil(data.count / 25))}</span>
        <button type="button" className="button small" disabled={(page + 1) * 25 >= data.count || loading || pending} onClick={() => setPage(page + 1)}>Next</button>
      </div>}</>}
    </Panel>}
  </>;
}


function Jobwork({ record, settings, permissions }) {
  const labelFor = (key,label) => fieldLabel(settings,'jobwork',key,label);
  const showBundle = fieldVisible(settings,'jobwork','bundle');
  const showSign = fieldVisible(settings,'jobwork','signed_by');
  return <Panel title="Karigar issue & receive" secondary="Separate issue and return entries" actions={permissions.canWrite &&
    <button type="button" className="button small secondary" onClick={() => permissions.open({ entity:'jobwork' })}>Add issue / return</button>}>
    {!record.jobwork.length ? <Empty>No jobwork recorded.</Empty> : <>
      <DataTable label="Jobwork issue and receive" headings={[labelFor('work_type','Work type'),labelFor('issued_on','Issued on'),labelFor('worker','Karigar'),
        ...(showBundle ? [labelFor('bundle','Bundle / size')] : []),labelFor('issued','Issued'),labelFor('received_on','Received on'),labelFor('received','Good pcs'),
        labelFor('damaged','Damage'),'Pending',labelFor('rate','Rate'),'Amount',...(showSign ? [labelFor('signed_by','Sign')] : [])]} className="register-table numeric">
        <tbody>{record.jobwork.map(row => <tr key={row.id}>
          <th scope="row">{row.work_type}<Controls entity="jobwork" row={row} {...permissions} /></th><td>{dateLabel(row.issued_on)}</td><td>{row.worker}</td>{showBundle && <td>{row.bundle || '—'}</td>}
          <td>{number(row.issued)}</td><td>{dateLabel(row.received_on)}</td><td>{number(row.received)}</td><td>{number(row.damaged)}</td>
          <td>{number(row.issued - row.received - row.damaged)}</td><td>{money(row.rate)}</td><td>{money(row.rate * row.issued)}</td>{showSign && <td>{row.signed_by || '—'}</td>}
        </tr>)}</tbody>
        <tfoot><tr><th scope="row" colSpan={showBundle ? 4 : 3}>Total</th><td>{number(record.jobwork.reduce((total,row) => total + row.issued,0))}</td><td />
          <td>{number(record.jobwork.reduce((total,row) => total + row.received,0))}</td><td>{number(record.jobwork.reduce((total,row) => total + row.damaged,0))}</td>
          <td>{number(record.jobwork.reduce((total,row) => total + row.issued - row.received - row.damaged,0))}</td><td />
          <td>{money(record.jobwork.reduce((total,row) => total + Math.round(Number(row.rate) * 100) * row.issued,0) / 100)}</td>{showSign && <td />}</tr></tfoot>
      </DataTable>
      {record.jobwork.map(row => {
        const notes = [...visibleFacts(settings,'jobwork',[['remarks','Remarks',row.remarks]]), ...customFacts(settings,'jobwork',row)].filter(([,value]) => value);
        return notes.length > 0 && <div className="subrecord" key={row.id}><h4>{row.work_type} · {row.worker}</h4><Facts rows={notes} /></div>;
      })}
    </>}
  </Panel>;
}

const auditNames = { lots:'Lot', fabric_colours:'Fabric', fabric_batches:'Fabric batch', cuts:'Cut', cut_quantities:'Size quantity', jobwork:'Jobwork', book_settings:'Register settings', sizes:'Size', members:'Membership' };

export function Audit({ lot, signal }) {
  const [cursor, setCursor] = useState(null);
  const [expanded, setExpanded] = useState(false);
  const load = useCallback(() => {
    let request = client.from('audit_history').select('*').order('id',{ ascending:false }).limit(26);
    if (lot) request = request.eq('lot_no',lot);
    if (cursor) request = request.lt('id',cursor);
    return expanded ? checked(request) : Promise.resolve([]);
  }, [lot,cursor,expanded]);
  const { data, loading, error, refresh } = useResource(load,JSON.stringify([lot,cursor,expanded]),signal);
  return <Panel title={lot ? 'Cutting & audit history' : 'Audit history'} className="no-print" actions={
    <button className="button small" type="button" onClick={() => setExpanded(!expanded)}>{expanded ? 'Hide history' : 'Show history'}</button>
  }>{expanded && <>
    <ErrorNotice error={error} retry={refresh} />
    {loading && !data && <Empty>Loading history…</Empty>}
    {data?.length === 0 && <Empty>No changes recorded on this page.</Empty>}
    {data?.slice(0,25).map(change => <details className="audit-row" key={change.id}><summary>
      <strong>{auditNames[change.entity] || change.entity} {change.action === 'INSERT' ? 'created' : change.action === 'DELETE' ? 'deleted' : 'updated'}</strong>
      <span>{change.lot_no && !lot && `Lot ${change.lot_no} · `}{change.actor_name} · {timeLabel(change.changed_at)}</span>
    </summary><div className="audit-values">{[['Before',change.before_data],['After',change.after_data]].map(([label,value]) =>
      value && <div key={label}><h4>{label}</h4><pre>{JSON.stringify(value,null,2)}</pre></div>)}</div></details>)}
    {(cursor || data?.length > 25) && <div className="pagination">
      <button className="button small" type="button" disabled={!cursor || loading} onClick={() => setCursor(null)}>Newest</button>
      <button className="button small" type="button" disabled={!(data?.length > 25) || loading} onClick={() => setCursor(data[24].id)}>Older</button>
    </div>}
  </>}</Panel>;
}

function DeleteArchivedLot({ record, current, close, deleted }) {
  const { lot, batches, cuts } = record;
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const stale = !current?.archived || current.revision !== lot.revision || error?.code === '40001' || error?.code === 'P0002';
  const ready = !stale && !busy && confirmation === lot.lot_no;
  const { pieces } = reconcile(batches,cuts);
  async function submit(event) {
    event.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      const removed = await rpc('purge_archived_lot', { lot:lot.lot_no, expected:lot.revision, confirmation });
      if (removed !== lot.lot_no) throw new Error('Deletion could not be confirmed. Refresh the archive before retrying.');
      deleted(removed);
    } catch (failure) {
      setError(failure);
      setBusy(false);
    }
  }
  return <Dialog title="Permanently delete lot?" close={close} busy={busy}>
    <form onSubmit={submit} className="purge-lot">
      <div className="dialog-body">
        <div><strong>Lot {lot.lot_no}</strong> · {dateLabel(lot.cutting_date)} · {number(pieces)} pcs</div>
        <p>This removes both design photos, fabric rolls, cutting entries, balance pieces, jobwork and history for this lot. You can reuse the lot number immediately.</p>
        <p className="negative">This cannot be undone.</p>
        {stale ? <p role="alert" className="notice error">This lot changed or is no longer archived. Close this window and check the archive again.</p> : <ErrorNotice error={error}/>}
        <Field label={'Type '+lot.lot_no+' to confirm'} required value={confirmation} change={setConfirmation}
          autoComplete="off" spellCheck={false} maxLength={60} disabled={busy || stale}/>
      </div>
      <div className="dialog-footer">
        <button type="button" className="button" onClick={close} disabled={busy}>Cancel</button>
        <button type="submit" className="button danger" disabled={!ready}>{busy?'Deleting…':'Permanently delete'}</button>
      </div>
    </form>
  </Dialog>;
}

function RenameLot({lot,current,close,saved}){
  const [value,setValue]=useState(lot.lot_no);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(null);
  const next=value.trim().toUpperCase();
  const stale=!current || current.archived || current.revision!==lot.revision;
  const ready=!busy&&!stale&&next&&next!==lot.lot_no&&next.length<=60;
  async function submit(event){
    event.preventDefault();
    if(!ready)return;
    setBusy(true);
    try{
      const result=await rpc('rename_cutting_lot',{original:lot.lot_no,expected:lot.revision,replacement:next});
      window.location.replace(lotHref(result));
      saved('Lot '+lot.lot_no+' changed to '+result+'.');
    }catch(failure){setError(failure);setBusy(false)}
  }
  return <Dialog title="Change lot number" close={close} busy={busy}>
    <form onSubmit={submit}>
      <div className="dialog-body">
        <p style={{overflowWrap:'anywhere'}}>Current lot number <strong>{lot.lot_no}</strong></p>
        <Field label="New lot number" value={value} change={v=>{setValue(v);setError(null)}} required maxLength={60}
          autoComplete="off" onFocus={e=>e.target.select()} disabled={busy||stale}/>
        <p className="notice">All saved entries, photos, the job card and repeat lot references will move to the new number. The old number will be available for reuse.</p>
        {stale&&<p role="alert" className="notice error">This lot has changed. Reopen it before changing the number.</p>}
        <ErrorNotice error={error}/>
      </div>
      <div className="dialog-footer">
        <button type="button" className="button" disabled={busy} onClick={close}>Cancel</button>
        <button className="button primary" disabled={!ready} style={{whiteSpace:'normal',overflowWrap:'anywhere'}}>{busy?'Changing…':ready?'Change to '+next:'Change number'}</button>
      </div>
    </form>
  </Dialog>;
}

export function LotPage({ lotNo, signal, role, settings, onSaved }) {
  const load = useCallback(async () => {
    const data=await rpc('lot_record',{ lot:lotNo });
    if(role==='admin' && data?.lot){
      [data.stitching,data.printing]=await Promise.all([
        rpc('get_job_card',{lot:lotNo}),
        rpc('get_printing_card',{lot:lotNo}).catch(error=>{data.printError=error;return null;})
      ]);
    }
    return data;
  }, [lotNo,role]);
  const { data:record, loading, error, refresh } = useResource(load,lotNo,signal);
  const [editor, setEditor] = useState(null);
  const lot = record?.lot;
  const open = change => setEditor({ change, revision:lot.revision, record });
  const isAdmin = role === 'admin';
  const closed = lot?.status === 'complete';
  const canWrite = !!lot && !lot.archived && (isAdmin || (role === 'staff' && !closed));
  const [jobEditing,setJobEditing]=useState(false);
  const permissions = { canWrite,isAdmin,open,jobEditing };
  useEffect(() => { window.scrollTo(0,0); }, [lotNo]);
  const adding = editor && !editor.change.row && !editor.change.advanced && ['batch','cut'].includes(editor.change.entity);
  const editing = ['lot','cut','batch'].includes(editor?.change.entity) && editor.change.row && !editor.change.operation;
  useEffect(() => { if (adding || editing) window.scrollTo(0,0); },[adding,editing]);
  if (adding || editing) {
    const close = () => { setEditor(null); window.scrollTo(0,0); };
    return <div className={editing?'sheet-view edit-view':'sheet-view addition-view'}><CuttingSheet editing={!!editing} settings={settings} isAdmin={isAdmin}
      record={editor.record} balanceOnly={editor.change.balanceOnly} focusGroups={editor.change.focusGroups} addingRoll={editor.change.entity==='batch'} closeAddition={close}
      stale={!canWrite || lot.revision!==editor.revision} saved={(_,message)=>{close();onSaved(message);}}/></div>;
  }
  const activeEditor = editor?.change.operation === 'rename'
    ? isAdmin && <RenameLot lot={editor.record.lot} current={lot} close={()=>setEditor(null)} saved={message=>{setEditor(null);onSaved(message)}}/>
    : editor?.change.operation === 'purge'
    ? isAdmin && <DeleteArchivedLot record={editor.record} current={lot} close={()=>setEditor(null)} deleted={number=>{
        setEditor(null);
        window.location.hash = '#/lots/archived';
        onSaved('Lot '+number+' permanently deleted. You can now reuse this number.');
      }}/>
    : editor && <LotEditor editor={editor.change} record={editor.record} currentRevision={lot?.revision ?? -1} locked={closed && !isAdmin}
    settings={settings} isAdmin={isAdmin} baseRevision={editor.revision} close={() => setEditor(null)} saved={(key,message) => { setEditor(null); onSaved(message); }} />;
  if (!lot) return <><a className="button no-print" href="#/lots">All lots</a><ErrorNotice error={error} retry={refresh} />
    <Empty>{loading ? 'Loading lot…' : error ? 'The lot could not be refreshed.' : 'Lot unavailable.'}</Empty>{activeEditor}</>;
  const summary = reconcile(record.batches,record.cuts);
  const view = { record,settings,permissions,summary };
  return <article className="lot-view">
    <div className="print-only"><strong>{settings.business_name}</strong><p>LOT CUTTING & JOBWORK REGISTER</p></div>
    <ErrorNotice error={error} retry={refresh} />
    <LotOverview {...view} role={role}/>
      {isAdmin && <JobCard key={lotNo} {...view} onSaved={onSaved} onEditing={setJobEditing}/>}
    {isAdmin && (record.printError?<ErrorNotice error={record.printError} retry={refresh}/>:
        <JobCard printing key={'print:'+lotNo} {...view} onSaved={onSaved} onEditing={setJobEditing}/>)}
    <Fabric {...view}/>
    {(fieldVisible(settings,'lot','remarks') && lot.remarks || lot.washing_program) && <div className="lot-notes">
      {fieldVisible(settings,'lot','remarks') && lot.remarks && <Panel title="Narration"><p className="remarks">{lot.remarks}</p></Panel>}
      {lot.washing_program && <Panel title="Washing Program"><p className="remarks">{lot.washing_program}</p></Panel>}
    </div>}
    <Cutting {...view}/>
    <BalancePieces {...view}/>
    <GroupTable {...view}/>
    {isAdmin && record.jobwork.length > 0 && <Jobwork {...view}/>}
    <div className="signatures print-only"><span>Cutting master</span><span>Supervisor</span><span>Authorized sign</span></div>
    {role !== 'viewer' && <Audit lot={lotNo} signal={signal} />}
    {activeEditor}
  </article>;
}
