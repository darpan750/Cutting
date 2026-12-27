import { useCallback, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { checked, client, rpc, useResource, useSync } from './api.js';
import { LotEditor } from './editor.jsx';
import { CuttingSheet } from './worksheet.jsx';
import { Dashboard, LotPage, Register } from './register.jsx';
import { Reports } from './reports.jsx';
import { Settings } from './settings.jsx';
import { loginEmail, recoveryEmail } from './login.js';
import { Empty, ErrorNotice, Field } from './ui.jsx';
import './style.css';
import './worksheet.css';
import './lot-view.css';

const appBase = import.meta.env.BASE_URL;

function useRoute() {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const change = () => setHash(window.location.hash);
    window.addEventListener('hashchange',change);
    return () => window.removeEventListener('hashchange',change);
  }, []);
  const [page, parameter, extra] = hash.startsWith('#/') ? hash.slice(2).split('/') : [];
  try { return [page || 'dashboard', parameter ? decodeURIComponent(parameter) : '', extra]; }
  catch { return ['missing','']; }
}

function AppMark() {
  return <img className="mark" src={`${appBase}icons/book-192.png`} width="44" height="44" alt="" />;
}

function Welcome({ title, children }) {
  return <div className="welcome"><section className="welcome-card"><AppMark /><p className="eyebrow">GARMENT PRODUCTION REGISTER</p>
    <h1>{title}</h1>{children}</section></div>;
}

function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [recover, setRecover] = useState(false);
  const install = useInstall();
  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setMessage('');
    try {
      if (recover) {
        await checked(client.auth.resetPasswordForEmail(recoveryEmail(email),{ redirectTo:new URL(appBase,window.location.origin).href }));
        setMessage('If your account can receive a reset link, check your email.');
      } else await checked(client.auth.signInWithPassword({ email:loginEmail(email),password }));
    } catch (failure) { setError(failure); }
    finally { setBusy(false); }
  }
  return <Welcome title={recover ? 'Reset password' : 'Cutting Book'}>
    {!recover && <p>Sign in to your factory’s shared lot register.</p>}
    <form onSubmit={submit} className="login-form">
      <ErrorNotice error={error} />{message && <p className="notice" role="status">{message}</p>}
      <Field label={recover ? 'Email' : 'Login ID or email'} autoComplete="username" autoCapitalize="none" spellCheck={false} required value={email} change={setEmail} />
      {recover && <p>For a staff or viewer login ID, ask your admin for help. Reset links are for email accounts.</p>}
      {!recover && <Field label="Password" type="password" autoComplete="current-password" required value={password} change={setPassword} />}
      <button className="button primary" disabled={busy}>{busy ? 'Please wait…' : recover ? 'Send reset link' : 'Sign in'}</button>
      <button className="button" type="button" disabled={busy} onClick={() => { setRecover(!recover); setError(null); setMessage(''); }}>
        {recover ? 'Back to sign in' : 'Forgot password?'}</button>
    </form>
    {!recover && !install.installed && <div className="login-form">
      <button className="button" type="button" onClick={install.install}>Install Cutting Book</button>
      {install.showHelp && <p role="status">On iPhone, open this link in Safari and choose Share, then Add to Home Screen. On Android or PC, open your browser menu and choose Install app or Add to Home screen.</p>}
    </div>}
  </Welcome>;
}

function PasswordSetup({ finish }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  return <Welcome title="Set your password"><form className="login-form" onSubmit={async event => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try { await checked(client.auth.updateUser({ password })); finish(); }
    catch (failure) { setError(failure); }
    finally { setBusy(false); }
  }}>
    <ErrorNotice error={error} />
    <Field label="New password" type="password" required minLength={12} autoComplete="new-password" value={password} change={setPassword} />
    <button className="button primary" disabled={busy}>{busy ? 'Saving…' : 'Save password'}</button>
  </form></Welcome>;
}

function useInstall() {
  const [prompt, setPrompt] = useState(null);
  const [showHelp, setShowHelp] = useState(false);
  const [installed, setInstalled] = useState(() => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true);
  useEffect(() => {
    const ready = event => { event.preventDefault(); setPrompt(event); };
    const added = () => { setInstalled(true); setShowHelp(false); setPrompt(null); };
    window.addEventListener('beforeinstallprompt',ready);
    window.addEventListener('appinstalled',added);
    return () => {
      window.removeEventListener('beforeinstallprompt',ready);
      window.removeEventListener('appinstalled',added);
    };
  }, []);
  async function install() {
    if (!prompt) { setShowHelp(!showHelp); return; }
    try { await prompt.prompt(); await prompt.userChoice; }
    catch { setShowHelp(true); }
    finally { setPrompt(null); }
  }
  return { installed, showHelp, install };
}

function Workspace({ session, signOut }) {
  const [route, routeParameter, extra] = useRoute();
  const [signal, setSignal] = useState(0);
  const [message, setMessage] = useState('');
  const [signOutError, setSignOutError] = useState(null);
  const install = useInstall();
  const invalidate = useCallback(() => setSignal(value => value + 1), []);
  const status = useSync(session.user.id,invalidate);
  const loadMember = useCallback(() => checked(client.from('members').select('role,active,display_name').eq('user_id',session.user.id).maybeSingle()), [session.user.id]);
  const member = useResource(loadMember,session.user.id,signal);
  const loadBook = useCallback(() => rpc('register_settings'), []);
  const book = useResource(loadBook,'book',signal);
  const role = member.data?.active ? member.data.role : null;
  const canWrite = role === 'staff' || role === 'admin';
  const page = role === 'viewer' ? 'lots' : route;
  const parameter = page === route ? routeParameter : '';
  const settings = book.data;
  const logout = async () => {
    try { await signOut(); }
    catch (failure) { setSignOutError(failure); }
  };
  const saved = text => { setMessage(text); invalidate(); };
  useEffect(() => {
    if (!message) return undefined;
    const timeout = setTimeout(() => setMessage(''),4500);
    return () => clearTimeout(timeout);
  }, [message]);
  useEffect(() => { window.scrollTo(0,0); }, [page,parameter]);

  if (!role || !settings) return <Welcome title="Cutting Book">
    <ErrorNotice error={member.error} retry={member.refresh} /><ErrorNotice error={book.error} retry={book.refresh} /><ErrorNotice error={signOutError} />
    {!member.error && !book.error && <p>{member.loading || book.loading ? 'Opening the shared register…' : 'This account needs an active register membership. Ask your administrator to grant access.'}</p>}
    <button className="button" onClick={logout}>Sign out</button>
  </Welcome>;

  const navigation = canWrite ? [['new','New Cutting'],['lots','Cutting Book'],['reports','Reports']] : [['lots','Closed lots']];
  const initials = member.data.display_name.trim().split(/\s+/).slice(0,2).map(word => word[0]).join('').toUpperCase();
  const savedLot = (lot,text) => {
    window.location.hash = `#/lots/${encodeURIComponent(lot)}/record`;
    saved(text);
  };
  let content;
  if (page === 'dashboard') content = <Dashboard {...{ signal,canWrite,settings }} />;
  if (page === 'lots' && (!parameter || (['open','archived'].includes(parameter) && extra !== 'record'))) {
    const view = !canWrite ? 'complete' : parameter === 'archived' && role !== 'admin' ? '' : parameter;
    content = <Register key={view} {...{ signal,canWrite,settings,view }} isAdmin={role === 'admin'} />;
  }
  else if (page === 'lots' && parameter) content = <LotPage key={parameter} lotNo={parameter} {...{ signal,role,settings }} onSaved={saved} />;
  if (page === 'reports') content = <Reports key={role+':'+parameter} {...{ signal,settings }} lot={parameter} admin={role==='admin'} />;
  if (page === 'settings' && role === 'admin') content = <Settings {...{ signal,settings }} userId={session.user.id} onSaved={saved} />;
  if (page === 'new' && canWrite) content = <CuttingSheet settings={settings} isAdmin={role === 'admin'} userId={session.user.id} saved={savedLot}/>;
  if (page === 'new-lot' && canWrite) content = <>
    <div className="page-heading"><div><p className="eyebrow">CUTTING REGISTER</p><h1>Create lot</h1></div></div>
    <LotEditor editor={{ entity:'lot' }} settings={settings} close={() => { window.location.hash = '#/lots'; }} saved={savedLot}/>
  </>;

  return <div className={page === 'new' ? 'shell sheet-view' : 'shell'}>
    <a className="skip-link" href="#main-content" onClick={event => { event.preventDefault(); document.querySelector('main').focus(); }}>Skip to content</a>
    <header className="topbar no-print">
      <div className="topbar-inner">
        <a className="brand" href={canWrite ? '#/dashboard' : '#/lots'} aria-label="Jeans Cutting Book">
          <svg viewBox="0 0 50 46" width="46" height="43" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
            <path d="M2 2h46l-2 32-21 10L4 34Z"/><path d="M6 6h38l-2 26-17 8-17-8Z" strokeDasharray="2 2" strokeWidth="1"/>
            <path d="M14 17q11 13 22 0" strokeLinecap="round"/>
          </svg>
          <strong>Jeans Cutting Book</strong>
        </a>
        <nav aria-label="Main navigation" className="nav">{navigation.map(([route,label]) =>
          <a key={route} href={`#/${route}`} aria-current={page === route ? 'page' : undefined}>{label}</a>)}</nav>
        <details className="profile" key={page} onKeyDown={e => { if (e.key === 'Escape') e.currentTarget.open = false; }}
          onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false; }}>
          <summary aria-label="Account menu" title={member.data.display_name}>{initials}</summary>
          <div onClick={e => { if (e.target.closest('a,button')) e.currentTarget.parentElement.open = false; }}>
            <strong>{member.data.display_name}</strong><span>{settings.business_name}</span>
            <span className={`connection ${status.toLowerCase()}`} role="status"><span />{status}</span>
            {canWrite && <a href="#/dashboard">Overview</a>}
            {role === 'admin' && <a href="#/settings">Settings</a>}
            {!install.installed && <button type="button" onClick={install.install}>Install</button>}
            <button type="button" onClick={logout}>Sign out</button>
          </div>
        </details>
      </div>
    </header>
    <main key={role} id="main-content" tabIndex="-1">
      {install.showHelp && <p className="notice no-print">On iPhone or iPad, open in Safari and choose Share, then Add to Home Screen. On other devices, look for Install app or Add to Home screen in the browser menu.</p>}
      {status === 'Offline' && <p className="notice error no-print">Reconnect to refresh records or save changes.</p>}
      <ErrorNotice error={signOutError} />
      {content || <Empty>This page is unavailable. <a href="#/dashboard">Return to the overview.</a></Empty>}
      {message && <div className="toast no-print" role="status">{message}</div>}
    </main>
    {page !== 'new' && <footer className="footer no-print"><span>{member.data.display_name}</span><span>{role} · Asia/Kolkata</span></footer>}
  </div>;
}

function App() {
  const [session, setSession] = useState(undefined);
  const [error, setError] = useState(null);
  const [passwordSetup, setPasswordSetup] = useState(() => ['invite','recovery'].includes(new URLSearchParams(window.location.hash.slice(1)).get('type')));
  useEffect(() => {
    if (!client) return undefined;
    const { data:{ subscription } } = client.auth.onAuthStateChange((event, value) => {
      if (event === 'PASSWORD_RECOVERY') setPasswordSetup(true);
      setSession(value);
    });
    client.auth.getSession().then(({ error:failure }) => { if (failure) setError(failure); });
    return () => subscription.unsubscribe();
  }, []);
  if (!client) return <Welcome title="Connect Cutting Book"><p>Add your Supabase project URL and publishable key, apply the database migrations, then rebuild the app.</p></Welcome>;
  if (session === undefined) return <Welcome title="Cutting Book"><ErrorNotice error={error} /><p>Connecting to the register…</p></Welcome>;
  if (!session) return <Login />;
  if (passwordSetup) return <PasswordSetup finish={() => { setPasswordSetup(false); window.location.hash = '#/dashboard'; }} />;
  return <Workspace key={session.user.id} session={session} signOut={() => checked(client.auth.signOut({ scope:'local' }))} />;
}

createRoot(document.getElementById('root')).render(<App />);
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register(`${appBase}sw.js`).catch(error => console.warn('Install support unavailable',error)));
}
