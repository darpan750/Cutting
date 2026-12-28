import { WorksheetList } from './worksheet-list.jsx';
import { useState } from 'react';
import { rpc } from './api.js';
import { fieldLabel, fieldVisible, number, quantitiesForSave, roundMetres, today } from './model.js';
import { DataTable, Dialog, ErrorNotice, Field } from './ui.jsx';
import { SizePicker } from './size-picker.jsx';
import { DesignFields } from './design.jsx';
import { worksheetLists, choices, previousDesign } from './design-options.js';
import { editDraft } from './repeat.js';
import { designPayload, measurements } from './worksheet.js';

export const entityName = { lot: 'Lot', colour: 'Fabric', batch: 'Fabric batch', cut: 'Cutting entry', jobwork: 'Jobwork entry' };

const lotFields = [
  ['lot_no','Lot number',{ required:true, maxLength:60 }], ['cutting_date','Cutting date',{ type:'date', required:true }],
  ['order_no','Order / soft number'], ['style_no','Style / design number'], ['fit','Fit'], ['belt_type','Belt Type'], ['item','Item'],
  ['party','Party / supplier'], ['sort_no','Sort number'], ['register_no','Register number'], ['cutting_master','Cutting master'],
  ['remarks','Accessories / remarks',{ type:'textarea' }],
];
const decimal = { type:'number', inputMode:'decimal', step:'0.001', min:0, max:100000000 };
const integer = { type:'number', inputMode:'numeric', step:1, min:0, max:100000000 };
const percent = { ...decimal, step:'0.01', max:100 };
const batchFields = [
  ['batch_no','Fabric batch number',{ required:true, maxLength:120 }], ['barcode','Barcode'], ['supplier','Mill / fabric supplier'],
  ['bill_no','Challan / bill number'], ['fabric','Fabric quality / details'], ['received_on','Inward date',{ type:'date' }],
  ['width_inches','Layer width (in)',{ ...decimal, step:'0.01', min:0.01, max:9999 }], ['roll_count','Roll count',{ ...integer, max:1000000 }],
  ['shrink_length','Length shrinkage (%)',percent], ['shrink_width','Width shrinkage (%)',percent],
  ['metres','Inward metres',{ ...decimal, required:true }], ['remarks','Batch remarks',{ type:'textarea' }],
];
const cutFields = [
  ['cut_on','Cut date',{ type:'date', required:true }], ['reference','Roll / cutting reference'],
  ['roll_metres','Roll metres',decimal], ['marker_metres','Marker metres',decimal],
  ['layers','Layers',{ ...integer, max:100000 }], ['main_used','Main fabric used (m)',{ ...decimal, required:true }],
  ['balance_used','Balance fabric used (m)',{ ...decimal, required:true }], ['waste_metres','Wastage (m)',{ ...decimal, required:true }],
  ['remarks','Cutting remarks / details',{ type:'textarea' }],
];
const jobFields = [
  ['issued_on','Issue date',{ type:'date', required:true }], ['work_type','Work type',{ required:true, maxLength:120 }],
  ['worker','Karigar name',{ required:true, maxLength:120 }], ['bundle','Bundle / size'],
  ['issued','Issued pieces',{ ...integer, min:1, required:true }], ['received_on','Received date',{ type:'date' }],
  ['received','Received good pieces',{ ...integer, required:true }], ['damaged','Damaged pieces',{ ...integer, required:true }],
  ['rate','Rate per issued piece (₹)',{ ...decimal, step:'0.01', required:true }], ['signed_by','Signed by'],
  ['remarks','Jobwork remarks',{ type:'textarea' }],
];

export const entryFields = { lot:lotFields, batch:batchFields, cut:cutFields, jobwork:jobFields,
  colour:[['name','Fabric',{ required:true }]] };

const supplementalFields = {
  lot:[['status','Status']], batch:[['colour_id','Fabric']],
  cut:[['batch_id','Fabric batch'],['method','Entry method'],['size_quantities','Size quantities'],
    ['pieces','Main pieces'],['balance_pieces','Balance pieces']],
};

export const registerFields = Object.fromEntries(Object.entries(entryFields).map(([entity,fields]) => [entity,[
  ...fields.map(([key,label,attributes]) => [key,label,!attributes?.required && key !== 'layers' && !(entity === 'jobwork' && key === 'received_on')]),
  ...(supplementalFields[entity] || []),
]]));

function initialDraft(entity, row, record) {
  if (entity==='lot' && row) return record.colours.length>1 ? {...row} : {...row,colour:record.colours[0]?.name || ''};
  if (row) return { ...row, quantities: Object.fromEntries((row.quantities || []).map(quantity => [quantity.size_id,quantity])) };
  const defaults = {
    lot: { cutting_date:today(),colour:'' }, colour: { name:'' }, batch: {},
    cut: { cut_on:record?.lot.cutting_date || today(), method:'actual', main_used:0, balance_used:0, waste_metres:0, quantities:{} },
    jobwork: { issued_on:today(), received:0, damaged:0, rate:0 },
  };
  return { ...defaults[entity], extra:{} };
}

export function LotEditor({ editor, record, settings, isAdmin, baseRevision, currentRevision, locked, close, saved }) {
  const { entity, row, operation = row ? 'update' : 'create' } = editor;
  const [draft, setDraft] = useState(() => initialDraft(entity, row, record));
  const [busy, setBusy] = useState(false);
  const [working,setWorking] = useState(false);
  const [error, setError] = useState(null);
  const [conflict, setConflict] = useState(false);
  const [addingSize,setAddingSize] = useState(false);
  const [updatedBook,setUpdatedBook] = useState(null);
  const book = updatedBook?.revision > settings.revision ? updatedBook : settings;
  const {fabrics,fits,belts,masters,jobbers}=worksheetLists(book);
  const balanceOnly = editor.balanceOnly;
  const [rollEdits,setRollEdits] = useState({});
  const selectedRoll = entity==='cut' && !balanceOnly && operation==='create' && record.batches.find(b=>b.id===draft.batch_id);
  const dimensions = rollEdits[draft.batch_id] || {};
  const action = { create:'Add', update:'Edit', delete:entity==='lot'?'Archive':'Delete', restore:'Restore', close:'Close', reopen:'Reopen' }[operation];
  const statusChange = operation === 'close' || operation === 'reopen';
  const confirmOnly = statusChange || operation === 'delete' || operation === 'restore';
  const stale = conflict || (baseRevision != null && currentRevision !== baseRevision);
  const sizes = book.sizes.filter(size => size.active || draft.quantities?.[size.id]);
  const [balanceLabels,setBalanceLabels] = useState(()=>sizes.filter(s=>draft.quantities?.[s.id]?.balance_pieces>0).map(s=>s.label));
  const balanceColumns = balanceLabels.map(label=>sizes.find(s=>s.label===label)).filter(Boolean);
  const fields = entryFields[entity];
  const isVisible = key => fieldVisible(settings,entity,key);
  const labelFor = (key,label) => fieldLabel(settings,entity,key,label);
  const quantities = entity === 'cut' ? quantitiesForSave(draft,sizes) : [];
  const total = quantities.reduce((sum,quantity) => sum + quantity.pieces + quantity.balance_pieces,0);
  const balances = quantities.reduce((sum,q) => sum + q.balance_pieces,0);
  const split = entity==='lot' && row && draft.fit===row.fit && !draft.belt_type && previousDesign(row);
  const rollExtras = entity === 'batch' && row && 'sample_metres' in row;
  const setValue = (key, value) => setDraft(current => editDraft(current,{ [key]:value }));
  const setQuantity = (id, key, value) => setDraft(current => ({ ...current, quantities: {
    ...current.quantities, [id]:{ ...current.quantities?.[id], [key]:value },
  } }));

  async function submit(event) {
    event.preventDefault();
    if (busy || working || stale || locked) return;
    setBusy(true);
    setError(null);
    const lot = record?.lot.lot_no || draft.lot_no?.trim().toUpperCase();
    let payload = { id:row?.id };
    try {
      if (statusChange) {
        const status = operation === 'close' ? 'complete' : 'open';
        await rpc('change_lot',{ lot,expected:baseRevision,entity:'lot',operation:'update',payload:{ status } });
        saved(lot, operation === 'close' ? 'Lot closed.' : 'Lot reopened.');
        return;
      }
      if (!confirmOnly) {
        for (const [name,label,attributes] of fields) {
          if (name === 'lot_no' || (operation === 'update' && !isVisible(name))) continue;
          const value = isVisible(name) || (balanceOnly && name === 'remarks') ? draft[name] : undefined;
          if (attributes?.required && String(value ?? '').trim() === '') throw new Error(`${labelFor(name,label)} is required.`);
          payload[name] = ['number','date'].includes(attributes?.type) && (value == null || value === '') ? null : value ?? '';
        }
        if (entity === 'batch') payload.colour_id = draft.colour_id;
        if (rollExtras) Object.assign(payload,{ p_count:draft.p_count === '' ? null : draft.p_count,
          sample_metres:draft.sample_metres || 0,other_metres:draft.other_metres || 0 });
        if (entity === 'cut') {
          if (balanceOnly && !balances) throw new Error('Enter balance pieces for at least one size.');
          Object.assign(payload, { batch_id:draft.batch_id, method:draft.method, quantities });
          if (balanceOnly) payload.reference = 'Balance';
        }
        if (entity === 'jobwork' && Number(draft.received) + Number(draft.damaged) > Number(draft.issued)) {
          throw new Error('Received plus damaged pieces cannot exceed the number issued.');
        }
        payload.extra = Object.fromEntries(settings.field_definitions.filter(field => field.scope === entity && field.active && draft.extra?.[field.id] != null)
          .map(field => [field.id,draft.extra[field.id]]));
      }
      if (!lot) throw new Error('Lot number is required.');
      if (entity === 'lot' && !confirmOnly) {
        if (draft.colour && draft.colour !== record?.colours[0]?.name) payload.fabric_name = draft.colour;
        Object.assign(payload,designPayload(draft,lot));
        await rpc('save_lot_details',{ lot,expected:baseRevision ?? null,payload });
      } else if (rollExtras && operation === 'update') await rpc('edit_roll',{ lot,expected:baseRevision,payload });
      else if (selectedRoll && Object.keys(dimensions).length) await rpc('add_measured_cut',{ lot,expected:baseRevision,payload,dimensions });
      else await rpc('change_lot', { lot, expected:baseRevision ?? null, entity, operation, payload });
      saved(lot, `${entityName[entity]} ${confirmOnly ? operation === 'restore' ? 'restored' : entity === 'lot' ? 'archived' : 'deleted' : 'saved'}.`);
    } catch (failure) {
      if (failure.code === '40001') setConflict(true);
      setError(failure);
    } finally {
      setBusy(false);
    }
  }

  return <Dialog title={balanceOnly ? 'Add balance pieces' : `${action} ${entityName[entity].toLowerCase()}`} close={close} busy={busy || working}>
    <form onSubmit={submit}>
      <div className="dialog-body">
        {locked ? <p className="notice error" role="alert">An admin closed this lot. Your draft is still visible, but you can no longer save it.</p> :
          stale && <p className="notice error" role="alert">This lot changed on another device. Your draft is still visible. Review or copy your values, then close and reopen the form using the latest record.</p>}
        <ErrorNotice error={error} />
        {statusChange ? <p><strong>{action} lot {row.lot_no}?</strong> {operation === 'close'
          ? 'Staff will lose edit access and viewers will be able to see this lot. Admins can still edit it.'
          : 'Staff will be able to make changes again and viewers will lose access to this lot.'}</p> :
          confirmOnly ? <p>{entity === 'lot' ? operation === 'restore' ? 'Restore this lot to the active register and production reports?' : 'Move this lot to Archived and remove it from production reports? Its number stays reserved. An admin can restore it or permanently delete it from the archive.' : 'Delete this entry from the lot? The previous values will remain in the audit history.'}</p> : <fieldset disabled={busy || locked}>
          <div className="form-grid">
            {entity === 'lot' && <DesignFields {...{ draft,settings,working,setWorking }}
              update={changes => setDraft(current => editDraft(current,changes))}/>}
            {split && isVisible('fit') && isVisible('belt_type') && <div className="wide">
              <p>Previous fit: {row.fit}</p>
              <button type="button" className="button small" onClick={()=>setDraft(current=>editDraft(current,split))}>Use {split.fit} and {split.belt_type}</button>
            </div>}
            {entity === 'lot' && Object.hasOwn(draft,'colour') && <WorksheetList maxLength={100} label={fieldLabel(book,'colour','name','Fabric')}
              required={!!record?.colours.length} value={draft.colour} change={value=>setValue('colour',value)}
              options={choices(fabrics,'Select fabric',record?.colours[0]?.name)}/>}
            {entity === 'batch' && <Field label={labelFor('colour_id','Fabric')} required value={draft.colour_id} change={value => setValue('colour_id',value)} options={[
              ['', 'Select fabric'], ...record.colours.map(colour => [colour.id,colour.name]),
            ]} />}
            {entity === 'cut' && <>
              <Field label={labelFor('batch_id','Fabric batch')} required value={draft.batch_id} change={value => setValue('batch_id',value)} options={[
                ['', 'Select batch'], ...record.batches.map(batch => [batch.id,`${batch.batch_no} · ${record.colours.find(colour => colour.id === batch.colour_id)?.name || ''}`]),
              ]} />
              {!balanceOnly && <Field label={labelFor('method','Entry method')} value={draft.method} change={value => setValue('method',value)} options={[
                ['actual','Enter actual quantities'], ['ratio','Calculate main pieces from ratio and layers'],
              ]} />}
            </>}
            {selectedRoll && measurements.map(([key,name,unit,min,max])=>fieldVisible(book,'batch',key) &&
              <Field key={key} label={fieldLabel(book,'batch',key,name+' ('+unit+')')} {...decimal} min={min} max={max} step={0.01}
                value={Object.hasOwn(dimensions,key) ? dimensions[key] : selectedRoll[key]}
                change={value=>setRollEdits({ ...rollEdits,[draft.batch_id]:{ ...dimensions,[key]:value===''?null:value } })}/>)}
            {fields.filter(([key]) => (isVisible(key) || (balanceOnly && key === 'remarks')) && (!balanceOnly || ['cut_on','balance_used','remarks'].includes(key))).map(([key,label,attributes]) => {const Control=(entity==='lot'&&['fit','belt_type','cutting_master','jobber'].includes(key))||(entity==='colour'&&key==='name')?WorksheetList:Field;return <Control key={key} label={balanceOnly && key === 'remarks' ? 'Balance details' : labelFor(key,label)} maxLength={key === 'remarks' ? 4000 : entity==='colour'?100:250}
              {...attributes} {...(key === 'layers' && draft.method === 'ratio' ? { required:true, min:1 } : {})}
              options={key==='cutting_master'?choices(masters,'Select name'):key==='jobber'?choices(jobbers,'Select name'):key==='fit' ? choices(fits,'Select fit',row?.fit) : key==='belt_type' ? choices(belts,'Select belt') :
                entity==='colour' && key==='name' ? choices(fabrics,'Select fabric',row?.name) : attributes?.options}
              value={draft[key]} change={value => setValue(key,value)} readOnly={key === 'lot_no' && !!row} />})}
            {rollExtras && [['p_count','P (Parts)',integer],['sample_metres','Sample used (m)',decimal],['other_metres','Other (m)',decimal]]
              .map(([key,label,props]) => <Field key={key} label={label} {...props} value={draft[key]} change={value => setValue(key,value)}/>)}
            {settings.field_definitions.filter(field => field.scope === entity && field.active).map(field =>
              <Field key={field.id} label={field.label} maxLength={2000} value={draft.extra?.[field.id]}
                change={value => setDraft(current => ({ ...current, extra:{ ...current.extra, [field.id]:value } }))} />)}
          </div>
          {entity === 'cut' && <div className="quantity-entry">
            <div className="section-line"><h3>{labelFor('size_quantities','Size quantities')}</h3><strong>{number(total)} pieces</strong>
              {isAdmin && !balanceOnly && <button className="button small" type="button" onClick={() => setAddingSize('regular')}>＋ Add Size</button>}</div>
            {isVisible('marker_metres') && Number(draft.marker_metres) > 0 && Number(draft.layers) > 0 && <button type="button" className="button small" onClick={() =>
              setValue('main_used',roundMetres(Number(draft.marker_metres) * Number(draft.layers)))}>Use marker × layers for main metres</button>}
            {(!balanceOnly ? [draft.method === 'ratio' ? 'ratio' : 'pieces','balance_pieces'] : ['balance_pieces']).map(key => {
              const label = labelFor(key,{ ratio:'Ratio',pieces:'Main pieces',balance_pieces:'Balance pieces' }[key]);
              const columns = key==='balance_pieces' ? balanceColumns : sizes;
              return <div key={key}>
                {key==='balance_pieces' && <div className="section-line"><strong>{label}</strong>
                  <button className="button small" type="button" onClick={()=>setAddingSize('balance')}>＋ Add balance size</button></div>}
                {columns.length>0 && <DataTable label={label} headings={[label,...columns.map(s => s.label + (s.active ? '' : ' (inactive)')),'Total pcs']} className="quantity-inputs">
                <tbody><tr><th scope="row">Size</th>{columns.map(size => <td key={size.id}>
                  <input aria-label={size.label + ' ' + label} {...integer} max={key === 'ratio' ? 1000 : integer.max}
                    value={draft.quantities?.[size.id]?.[key] ?? ''} onChange={event => setQuantity(size.id,key,event.target.value)}/>
                </td>)}<td>{number(key === 'balance_pieces' ? balances : total - balances)}</td></tr></tbody>
              </DataTable>}</div>;
            })}
          </div>}
        </fieldset>}
      </div>
      <div className="dialog-footer"><button type="button" className="button" onClick={close} disabled={busy || working}>Cancel</button>
        <button className={`button ${operation === 'delete' ? 'danger' : 'primary'}`} disabled={busy || working || stale || locked}>
          {busy ? 'Saving…' : statusChange ? action + ' lot' : confirmOnly ? action : 'Save record'}
        </button></div>
    </form>
    {addingSize==='balance' && !locked && <SizePicker balance catalogue={book.sizes} selected={balanceLabels} isAdmin={isAdmin}
      inUse={label=>!!Number(draft.quantities?.[sizes.find(s=>s.label===label)?.id]?.balance_pieces)}
      close={()=>setAddingSize(false)} apply={async labels=>{
        let current=book;
        for (const label of labels) {
          if (current.sizes.some(s=>s.label===label)) continue;
          const position=Math.min(9999,Math.max(0,...current.sizes.map(s=>s.position))+10);
          await rpc('change_settings',{ expected:current.revision,action:'size',payload:{ label,position } });
          current=await rpc('register_settings');
          setUpdatedBook(current);
        }
        setBalanceLabels(labels);
      }}/>}
    {addingSize==='regular' && <SizePicker catalogue={book.sizes} selected={[]} isAdmin={isAdmin} addingToBook close={() => setAddingSize(false)}
      apply={async labels => {
        if (labels.length !== 1) throw new Error('Add one size at a time.');
        const position = Math.min(9999,Math.max(0,...book.sizes.map(s => s.position)) + 10);
        await rpc('change_settings',{ expected:book.revision,action:'size',payload:{ label:labels[0],position } });
        setUpdatedBook(await rpc('register_settings'));
      }}/>}
  </Dialog>;
}
