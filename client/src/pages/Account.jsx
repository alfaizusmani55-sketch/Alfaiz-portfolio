import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { useAuth, useToast } from '../lib/app-context.jsx';
import { post } from '../lib/api.js';
import { ErrorBox, Field, Avatar } from '../components/ui.jsx';

export default function Account() {
  const auth = useAuth();
  const toast = useToast();
  const [f, setF] = useState({ current: '', next: '', confirm: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));

  async function save(e) {
    e.preventDefault();
    if (f.next !== f.confirm) { setError(new Error('The new passwords do not match.')); return; }
    setBusy(true);
    setError(null);
    try {
      await post('/auth/change-password', { current: f.current, next: f.next });
      toast('Password changed. Other devices have been signed out.');
      setF({ current: '', next: '', confirm: '' });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  const roleLabel = { admin: 'Agency admin', team: 'Team member', client: 'Client' }[auth.user.role];
  return (
    <>
      <div className="page-head"><div><h1>My account</h1></div></div>
      <div className="grid-2" style={{ maxWidth: 980 }}>
        <div className="card card-pad">
          <div className="row" style={{ gap: 14 }}>
            <Avatar name={auth.user.name} size="lg" dark />
            <div>
              <div style={{ fontWeight: 750, fontSize: 16 }}>{auth.user.name}</div>
              <div className="muted">{auth.user.email}</div>
              <div className="small" style={{ marginTop: 4 }}><span className="badge badge-gray">{roleLabel}</span>{auth.client && <span className="small muted"> · {auth.client.business_name}</span>}</div>
            </div>
          </div>
        </div>
        <form className="card card-pad stack" onSubmit={save}>
          <h3><KeyRound style={{ width: 16, height: 16, verticalAlign: -3 }} /> Change password</h3>
          <ErrorBox error={error} />
          <Field label="Current password" htmlFor="ac-cur"><input id="ac-cur" className="input" type="password" autoComplete="current-password" required value={f.current} onChange={set('current')} /></Field>
          <Field label="New password" htmlFor="ac-new" help="At least 8 characters with a letter and a number"><input id="ac-new" className="input" type="password" autoComplete="new-password" required value={f.next} onChange={set('next')} /></Field>
          <Field label="Repeat new password" htmlFor="ac-rep"><input id="ac-rep" className="input" type="password" autoComplete="new-password" required value={f.confirm} onChange={set('confirm')} /></Field>
          <div><button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</button></div>
        </form>
      </div>
    </>
  );
}
