import { useState } from 'react';
import { client, useResource } from './api.js';
import { Dialog, ErrorNotice, Field } from './ui.jsx';

async function invoke(body) {
  const { data,error } = await client.functions.invoke('create-book-login',{ body });
  if (error) {
    const response = await error.context?.json?.().catch(() => null);
    throw new Error(response?.message || (body.check ? 'Unable to connect to login creation.' : 'Could not confirm creation. Refresh Members before retrying.'));
  }
  return data;
}
const checkAccess = () => invoke({ check:true });

export function CreateLogin({ close, saved }) {
  const access = useResource(checkAccess,'create-login');
  const [name,setName] = useState('');
  const [login,setLogin] = useState('');
  const [role,setRole] = useState('staff');
  const [password,setPassword] = useState('');
  const [confirm,setConfirm] = useState('');
  const [visible,setVisible] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState(null);
  async function submit(event) {
    event.preventDefault();
    if (busy || !access.data?.ready) return;
    setBusy(true);
    setError(null);
    try {
      if (!name.trim()) throw new Error('Enter the employee’s name.');
      if (!/^[a-z0-9][a-z0-9_-]{2,31}$/.test(login)) throw new Error('Enter a valid login ID using the format below.');
      if (password !== confirm) throw new Error('Passwords do not match.');
      if (password.trim().length < 10 || new TextEncoder().encode(password).length > 72)
        throw new Error('Use at least 10 characters and up to 72 bytes for the password.');
      const data = await invoke({ login_id:login,display_name:name.trim(),role,password });
      if (data?.login_id !== login || data?.role !== role) throw new Error('Refresh Members to verify the new login.');
      saved((role === 'staff' ? 'Staff' : 'Viewer') + ' login created for ' + login + '.');
    } catch (problem) { setError(problem); }
    finally { setBusy(false); }
  }
  return <Dialog title="Create login" busy={busy} close={close}>
    <form onSubmit={submit}>
      <div className="dialog-body">
        {access.loading && <p className="notice" role="status">Checking admin access…</p>}
        <ErrorNotice error={access.error} retry={access.refresh}/>
        <fieldset disabled={busy || !access.data?.ready}>
          <div className="form-grid">
            <Field label="Display name" required maxLength={120} value={name} change={setName} autoComplete="off"/>
            <Field label="Login ID" required maxLength={32} value={login} change={value => setLogin(value.toLowerCase().trim())}
              autoComplete="off" spellCheck={false} autoCapitalize="none" placeholder="e.g. cutting01"/>
          </div>
          <p className="login-note">Use 3–32 letters, numbers, underscores or hyphens. Start with a letter or number.</p>
          <div className="login-options">
            <Field label="Role" value={role} change={setRole} options={[['staff','Staff'],['viewer','Viewer']]}/>
            <p>{role === 'staff' ? 'Can add entries and edit open lots. Closed lots are read-only.' : 'Can only search and view closed lots.'}</p>
          </div>
          <div className="form-grid">
            <Field label="Password" type={visible ? 'text':'password'} required minLength={10} autoComplete="new-password" value={password} change={setPassword}/>
            <Field label="Confirm password" type={visible ? 'text':'password'} required minLength={10} autoComplete="new-password" value={confirm} change={setConfirm}/>
          </div>
          <label className="show-password"><input type="checkbox" checked={visible} onChange={e=>setVisible(e.target.checked)}/>Show passwords</label>
          <p className="login-note">Use at least 10 characters. Share the login ID and password privately. You cannot view the password later.</p>
        </fieldset>
        <ErrorNotice error={error}/>
      </div>
      <div className="dialog-footer"><button className="button" type="button" disabled={busy} onClick={close}>Cancel</button>
        <button className="button primary" disabled={busy || !access.data?.ready}>{busy ? 'Creating…' : 'Create login'}</button></div>
    </form>
  </Dialog>;
}
