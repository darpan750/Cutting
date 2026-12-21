import { useState } from 'react';
import { Dialog, ErrorNotice, Field } from './ui.jsx';
import { includeSizes } from './worksheet.js';

export function SizePicker({ catalogue, selected, inUse, isAdmin, close, apply, addingToBook = false, balance = false }) {
  const [sizes, setSizes] = useState(selected);
  const [input, setInput] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const available = catalogue.filter(s => s.active && !sizes.includes(s.label));
  function add(value) {
    const next = includeSizes(sizes,value,catalogue,isAdmin);
    setSizes(next);
    setInput('');
    setError(null);
    return next;
  }
  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const next = input.trim() ? add(input) : sizes;
      if (!balance && !next.length) throw new Error('Select at least one size.');
      await apply(next);
      close();
    } catch (failure) { setError(failure); }
    finally { setBusy(false); }
  }

  return <Dialog title={balance ? 'Choose balance sizes' : addingToBook ? 'Add size' : 'Choose sizes'} close={close} busy={busy}>
    <form onSubmit={submit}>
      <div className="dialog-body size-picker">
        <ErrorNotice error={error}/>
        {!addingToBook && <>
          <div className="section-line"><h3>{balance ? 'Balance columns' : 'Columns for this cutting'}</h3>
            <button type="button" className="button small" onClick={() => {
              try {
                const next = input.trim() ? add(input) : sizes;
                setSizes([...next].sort((a,b) => a.localeCompare(b,'en',{ numeric:true })));
              } catch (failure) { setError(failure); }
            }}>Sort sizes</button>
          </div>
          <div className="size-list">{sizes.map((size,i) => <div key={size}>
            <button type="button" disabled={!i} aria-label={'Move ' + size + ' left'} onClick={() => {
              const next = [...sizes];
              next.splice(i,1);
              next.splice(i - 1,0,size);
              setSizes(next);
            }}>‹</button>
            <strong>{size}</strong>
            <button type="button" disabled={inUse(size)} title={inUse(size) ? 'Clear the quantities for this size first' : 'Remove column'}
              aria-label={'Remove size ' + size} onClick={() => setSizes(sizes.filter(s => s !== size))}>×</button>
          </div>)}</div>
          <p className="muted">{balance ? 'Choose just the sizes you need for balance pieces. Clear a column before removing it.' : 'Move a size left with ‹. Clear regular quantities before removing a column. Balance pieces can still use any active catalogue size.'}</p>
          {available.length > 0 && <div className="actions">{available.map(s => <button className="button small" type="button"
            key={s.id} onClick={() => setSizes([...sizes,s.label])}>+ {s.label}</button>)}</div>}
        </>}
        {isAdmin ? <>
          <div className="size-input">
            <Field label={addingToBook ? 'New size' : 'Add sizes'} placeholder={addingToBook ? 'e.g. 44' : 'e.g. 24, 26, XL'} value={input}
              required={addingToBook} change={setInput} maxLength={addingToBook ? 24 : 500} />
            {!addingToBook && <button type="button" className="button" onClick={() => {
              try { add(input); } catch (failure) { setError(failure); }
            }}>+ Add</button>}
          </div>
          <p className="muted">{addingToBook ? 'This adds a size to the shared register.' : 'New sizes join the shared register when you save the cutting. Removing a column affects only this sheet.'}</p>
        </> : <p className="muted">An admin can add new sizes to the register.</p>}
      </div>
      <div className="dialog-footer"><button type="button" className="button" disabled={busy} onClick={close}>Cancel</button>
        <button className="button primary" disabled={busy}>{addingToBook ? 'Add size' : 'Apply sizes'}</button></div>
    </form>
  </Dialog>;
}
