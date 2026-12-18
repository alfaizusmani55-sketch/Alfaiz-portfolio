import { useState } from 'react';
import { Plus, Pencil, Trash2, ShieldCheck, Users, Building2 } from 'lucide-react';
import { useApi } from '../lib/hooks.js';
import { useAuth, useRefresh, useToast } from '../lib/app-context.jsx';
import { post, patch, del } from '../lib/api.js';
import { useClients } from '../components/Actions.jsx';
import { Loading, ErrorBox, Modal, Field, Confirm, Avatar, Segmented, Callout } from '../components/ui.jsx';
import { fmtDateTime } from '@shared/format.js';

const ROLE = { admin: { label: 'Agency admin', icon: ShieldCheck, cls: 'badge-violet' }, team: { label: 'Team member', icon: Users, cls: 'badge-blue' }, client: { label: 'Client', icon: Building2, cls: 'badge-gray' } };

export default function Team() {
  const auth = useAuth();
  const toast = useToast();
  const { bump } = useRefresh();
  const { data, error, loading, reload } = useApi('/users');
  const clients = useClients({ includeArchived: true });
  const [edit, setEdit] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [filter, setFilter] = useState('all');
  const users = data?.users.filter((u) => filter === 'all' || u.role === filter) || [];
  const clientName = (id) => clients.find((c) => c.id === id)?.business_name || `Client ${id}`;

  return (
    <>
      <div className="page-head">
        <div><h1>Team &amp; logins</h1><div className="sub">Admins see everything. Team members see only the clients assigned to them. Client logins see only their own business, read-only.</div></div>
        <div className="page-actions"><button className="btn btn-primary" onClick={() => setEdit({})} data-testid="add-user"><Plus />Add login</button></div>
      </div>
      <div className="filters">
        <Segmented label="Role" value={filter} onChange={setFilter} options={[{ id: 'all', label: 'All' }, { id: 'admin', label: 'Admins' }, { id: 'team', label: 'Team' }, { id: 'client', label: 'Clients' }]} />
      </div>
      <ErrorBox error={error} onRetry={reload} />
      {loading && !data && <Loading />}
      {data && (
        <div className="card">
          <div className="table-wrap">
            <table className="table stack-mobile" data-testid="users-table">
              <thead><tr><th>Name</th><th>Role</th><th>Access</th><th>Last login</th><th>Status</th><th /></tr></thead>
              <tbody>
                {users.map((u) => {
                  const R = ROLE[u.role];
                  return (
                    <tr key={u.id}>
                      <td className="primary" data-label="Name"><div className="row"><Avatar name={u.name} /><div><div>{u.name}{u.id === auth.user.id && <span className="muted small"> (you)</span>}</div><div className="small muted" style={{ fontWeight: 500 }}>{u.email}</div></div></div></td>
                      <td data-label="Role"><span className={`badge ${R.cls}`}><R.icon />{R.label}</span></td>
                      <td data-label="Access" className="small">
                        {u.role === 'admin' && 'All clients'}
                        {u.role === 'client' && (u.client_name || '-')}
                        {u.role === 'team' && (u.client_ids.length ? u.client_ids.map(clientName).join(', ') : <span className="text-crit">No clients assigned</span>)}
                      </td>
                      <td data-label="Last login" className="small nowrap">{u.last_login_at ? fmtDateTime(u.last_login_at) : 'Never'}</td>
                      <td data-label="Status">{u.active ? <span className="badge badge-green">Active</span> : <span className="badge badge-gray">Deactivated</span>}</td>
                      <td className="actions nowrap">
                        <button className="btn btn-ghost btn-sm icon-btn" onClick={() => setEdit(u)} aria-label={`Edit ${u.name}`}><Pencil /></button>
                        {u.id !== auth.user.id && <button className="btn btn-ghost btn-sm icon-btn" onClick={() => setConfirm(u)} aria-label={`Delete ${u.name}`}><Trash2 /></button>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {edit && <UserForm user={edit.id ? edit : null} clients={clients} onClose={() => setEdit(null)} />}
      {confirm && (
        <Confirm title={`Delete ${confirm.name}?`} message="They will no longer be able to log in. Their notes and history stay. You can also deactivate instead (Edit → Active)." onClose={() => setConfirm(null)}
          onConfirm={async () => { try { await del(`/users/${confirm.id}`); toast('Login deleted'); bump(); } catch (e) { toast(e.message, 'error'); } }} />
      )}
    </>
  );
}

function UserForm({ user, clients, onClose }) {
  const auth = useAuth();
  const toast = useToast();
  const { bump } = useRefresh();
  const editing = Boolean(user);
  const [f, setF] = useState({
    name: user?.name || '', email: user?.email || '', phone: user?.phone || '', role: user?.role || 'team', password: '',
    client_id: user?.client_id ? String(user.client_id) : '', client_ids: user?.client_ids || [], active: user ? user.active : true,
  });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const self = user?.id === auth.user.id;

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const body = { name: f.name, email: f.email, phone: f.phone || null, role: f.role, active: f.active };
    if (f.password) body.password = f.password;
    if (f.role === 'client') body.client_id = Number(f.client_id) || null;
    if (f.role === 'team') body.client_ids = f.client_ids;
    try {
      if (editing) await patch(`/users/${user.id}`, body);
      else await post('/users', body);
      toast(editing ? 'Login updated' : 'Login created');
      bump();
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={editing ? `Edit ${user.name}` : 'Add login'} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" form="user-form" disabled={busy} data-testid="save-user">{busy ? 'Saving…' : editing ? 'Save' : 'Create login'}</button></>}>
      <form id="user-form" onSubmit={save} className="stack">
        <ErrorBox error={error} />
        <Field label="Role">
          <Segmented label="Role" value={f.role} onChange={(role) => !self && setF((s) => ({ ...s, role }))} options={[{ id: 'admin', label: 'Admin' }, { id: 'team', label: 'Team member' }, { id: 'client', label: 'Client' }]} />
        </Field>
        <div className="form-grid">
          <Field label="Name *" htmlFor="uf-name"><input id="uf-name" className="input" required value={f.name} onChange={set('name')} /></Field>
          <Field label="Email (login) *" htmlFor="uf-email"><input id="uf-email" className="input" type="email" required value={f.email} onChange={set('email')} autoComplete="off" /></Field>
          <Field label="Phone" htmlFor="uf-phone"><input id="uf-phone" className="input" value={f.phone} onChange={set('phone')} /></Field>
          <Field label={editing ? 'New password' : 'Password *'} htmlFor="uf-pw" help={editing ? 'Leave empty to keep the current password' : 'At least 8 characters with a letter and a number'}>
            <input id="uf-pw" className="input" type="password" autoComplete="new-password" required={!editing} value={f.password} onChange={set('password')} />
          </Field>
        </div>
        {f.role === 'client' && (
          <Field label="Which client is this login for? *" htmlFor="uf-client" help="They will only ever see this client’s dashboard, leads and reports.">
            <select id="uf-client" className="select" required value={f.client_id} onChange={set('client_id')}>
              <option value="">Choose…</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.business_name}</option>)}
            </select>
          </Field>
        )}
        {f.role === 'team' && (
          <Field label="Clients this team member manages">
            <div className="check-grid">
              {clients.map((c) => (
                <label key={c.id} className="check small">
                  <input type="checkbox" checked={f.client_ids.includes(c.id)} onChange={(e) => setF((s) => ({ ...s, client_ids: e.target.checked ? [...s.client_ids, c.id] : s.client_ids.filter((x) => x !== c.id) }))} />
                  {c.business_name}
                </label>
              ))}
            </div>
          </Field>
        )}
        {f.role === 'admin' && <Callout type="warn">Admins can see and change everything, including billing and other logins.</Callout>}
        {editing && !self && <label className="check"><input type="checkbox" checked={f.active} onChange={(e) => setF((s) => ({ ...s, active: e.target.checked }))} />Active (can log in)</label>}
      </form>
    </Modal>
  );
}
