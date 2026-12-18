import { useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { BarChart3, Inbox, FileText, BellRing, Eye, EyeOff, LogIn } from 'lucide-react';
import { useAuth } from '../lib/app-context.jsx';
import { api } from '../lib/api.js';
import { ErrorBox, Field } from '../components/ui.jsx';

const ROLE_LABEL = { admin: 'Agency admin', team: 'Team member', client: 'Client' };

export default function Login() {
  const auth = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [cfg, setCfg] = useState(null);

  useEffect(() => { api('/auth/config').then(setCfg).catch(() => {}); }, []);
  useEffect(() => { document.title = 'Log in · Alfaiz CRM'; return () => { document.title = 'Alfaiz CRM'; }; }, []);

  if (!auth.loading && auth.user) return <Navigate to={location.state?.from || '/'} replace />;

  async function submit(e, override) {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await auth.login(override?.email ?? email, override?.password ?? password);
      navigate(location.state?.from || '/', { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-page">
      <aside className="login-side">
        <img src="/logo-dark.svg" alt="Alfaiz" style={{ height: 42, width: 'auto', alignSelf: 'flex-start' }} />
        <div>
          <h2>Every client’s Meta ads and leads, in one place.</h2>
          <ul>
            <li><BarChart3 />Spend, leads and cost per lead for every client</li>
            <li><Inbox />Lead pipeline with Call and WhatsApp in one tap</li>
            <li><FileText />Weekly and monthly reports as PDF or a link</li>
            <li><BellRing />Alerts when cost per lead or budget goes off track</li>
          </ul>
        </div>
        <div className="small" style={{ color: '#8fb3a7' }}>Works with manual entry and CSV import. Connecting the Meta API is optional.</div>
      </aside>
      <main className="login-main">
        <div className="login-box">
          <img src="/logo-light.svg" alt="Alfaiz" className="login-logo" />
          <h1 style={{ marginTop: 22 }}>Log in to Alfaiz CRM</h1>
          <p className="muted" style={{ marginTop: 6 }}>Agency staff and clients use the same login page.</p>
          <form onSubmit={submit} className="stack" style={{ marginTop: 20 }}>
            <ErrorBox error={error} />
            <Field label="Email" htmlFor="login-email">
              <input id="login-email" className="input" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
            </Field>
            <Field label="Password" htmlFor="login-password">
              <div style={{ position: 'relative' }}>
                <input id="login-password" className="input" type={show ? 'text' : 'password'} autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} style={{ paddingRight: 44 }} />
                <button type="button" className="btn btn-ghost btn-sm icon-btn" style={{ position: 'absolute', right: 4, top: 4 }} onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'}>{show ? <EyeOff /> : <Eye />}</button>
              </div>
            </Field>
            <button className="btn btn-primary" style={{ height: 44 }} disabled={busy} data-testid="login-submit"><LogIn />{busy ? 'Logging in…' : 'Log in'}</button>
          </form>

          {cfg?.demo && (
            <div className="demo-accounts" data-testid="demo-accounts">
              <div style={{ fontWeight: 700, marginBottom: 6 }}>Demo accounts <span className="muted" style={{ fontWeight: 500 }}>· password {cfg.demo.password}</span></div>
              {cfg.demo.users.map((u) => (
                <button key={u.email} type="button" onClick={() => { setEmail(u.email); setPassword(cfg.demo.password); submit(null, { email: u.email, password: cfg.demo.password }); }} disabled={busy}>
                  <span><b>{ROLE_LABEL[u.role]}</b> · {u.client_name || u.name}</span>
                  <span className="muted">{u.email}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
