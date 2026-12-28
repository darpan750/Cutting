import {useState} from 'react';
import {rpc} from './api.js';
import {fabrics,fits,belts,masters,jobbers} from './design-options.js';
import {DataTable,Dialog,ErrorNotice,Field,Panel} from './ui.jsx';

const groups=[
  ['name','Fabric',fabrics],['fit','Fit',fits],['belt_type','Belt Type',belts],
  ['cutting_master','Cutting Master',masters],['jobber','Jobber',jobbers]
];

export function DropdownSettings({settings,onSaved}){
  const [filter,setFilter]=useState('');
  const [editor,open]=useState(null);
  const [draft,setDraft]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState(null);
  const rows=groups.flatMap(([category,title,defaults])=>
    (settings.suggestions?.[category]||[]).filter(value=>!defaults.includes(value)&&(!filter||category===filter))
      .map(value=>({category,title,value,defaults})));
  function start(row,remove){
    setError(null);
    setDraft(row.value);
    open({...row,remove});
  }
  const normalized=draft.trim().replace(/\s+/g,' ').toUpperCase();
  const duplicate=editor&&!editor.remove&&normalized!==editor.value&&
    (editor.defaults.includes(normalized)||settings.suggestions?.[editor.category]?.includes(normalized));
  const invalid=editor&&!editor.remove&&(!normalized||normalized===editor.value||duplicate);
  async function submit(event){
    event.preventDefault();
    if(busy||invalid)return;
    setBusy(true);
    setError(null);
    try{
      await rpc('manage_worksheet_choice',{category:editor.category,original:editor.value,replacement:editor.remove?null:normalized});
      open(null);
      onSaved(editor.title+' suggestion '+(editor.remove?'deleted.':'updated.'));
    }catch(e){setError(e)}
    finally{setBusy(false)}
  }
  return <Panel title="Dropdown values" secondary="Manage custom suggestions across devices. Saved lots and built-in options stay unchanged."
    actions={<Field label="Dropdown" value={filter} change={setFilter} options={[['','All dropdowns'],...groups.map(([key,title])=>[key,title])]}/>}>
    <DataTable label="Custom dropdown values" headings={['Dropdown','Saved value','Actions']}>
      <tbody>{rows.map(row=><tr key={row.category+':'+row.value}>
        <td>{row.title}</td><th scope="row" style={{whiteSpace:'normal',overflowWrap:'anywhere'}}>{row.value}</th>
        <td><div className="actions">
          <button className="button small" onClick={()=>start(row,false)}>Edit<span className="sr-only"> {row.value}</span></button>
          <button className="button small delete" onClick={()=>start(row,true)}>Delete<span className="sr-only"> {row.value}</span></button>
        </div></td>
      </tr>)}
      {!rows.length&&<tr><td colSpan={3}>No custom values saved yet.</td></tr>}</tbody>
    </DataTable>
    {editor&&<Dialog title={(editor.remove?'Delete':'Edit')+' '+editor.title+' suggestion'} busy={busy} close={()=>open(null)}>
      <form onSubmit={submit}>
        <div className="dialog-body">
          <p style={{overflowWrap:'anywhere'}}>{editor.remove?'Remove':'Current value'} <strong>{editor.value}</strong>{editor.remove?' from the dropdown?':''}</p>
          {!editor.remove&&<Field label="New value" required maxLength={editor.category==='name'?100:250} value={draft} change={v=>setDraft(v.toUpperCase())}/>}
          {duplicate&&<p role="alert" className="notice error">This value already exists. Delete the incorrect suggestion instead.</p>}
          <p className="muted">Existing lots will keep their saved values.</p>
          <ErrorNotice error={error}/>
        </div>
        <div className="dialog-footer">
          <button type="button" className="button" disabled={busy} onClick={()=>open(null)}>Cancel</button>
          <button className={'button '+(editor.remove?'delete':'primary')} disabled={busy||invalid}>{busy?'Saving…':editor.remove?'Delete suggestion':'Save changes'}</button>
        </div>
      </form>
    </Dialog>}
  </Panel>;
}
