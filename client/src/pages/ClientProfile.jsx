import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft, Pencil, PenLine, Upload, MoreHorizontal, Archive, ArchiveRestore, Trash2, LayoutDashboard, BarChart3, Inbox, FileText, Receipt,
  Wallet, Users, Target, Megaphone, Plug, RefreshCw, Unplug, Phone, MessageCircle, UserPlus, FilePlus2, Plus,
} from 'lucide-react';
import { useApi } from '../lib/hooks.js';
import { useAuth, useFilters, useRefresh, useToast } from '../lib/app-context.jsx';
import { get, post, put, del } from '../lib/api.js';
import { useActions } from '../components/Actions.jsx';
import { Loading, ErrorBox, Tabs, Kpi, Menu, Confirm, StatusBadge, Avatar, Modal, Field, Callout, DateRangePicker, DemoNote } from '../components/ui.jsx';
import { ChartCard, DailySpendLeads } from '../components/Charts.jsx';
import { BudgetMeter } from './Clients.jsx';
import { CampaignAnalytics } from './Campaigns.jsx';
import { LeadsView } from './Leads.jsx';
import { ReportsList } from './Reports.jsx';
import { InvoicesList } from './Billing.jsx';
import { fmtMoney, fmtInt, fmtCost, fmtPct, fmtDateTime, telLink, whatsappLink } from '@shared/format.js';

export default function ClientProfile() {
  const { id } = useParams();
  const auth = useAuth();
  const actions = useActions();
  const navigate = useNavigate();
  const toast = useToast();
  const { bump } = useRefresh();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'overview';
  const setTab = (t) => setParams(t === 'overview' ? {} : { tab: t });
  const { data, error, loading, reload } = useApi(`/clients/${id}`);
  const [confirm, setConfirm] = useState(null);
  const c = data?.client;

  if (error) return <><BackLink /><ErrorBox error={error} onRetry={reload} /></>;
  if (loading && !data) return <Loading />;
  if (!c) return null;

  const tabs = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'campaigns', label: 'Campaigns', icon: BarChart3 },
    { id: 'leads', label: 'Leads', icon: Inbox },
    { id: 'reports', label: 'Reports', icon: FileText },
    ...(auth.isAdmin ? [{ id: 'billing', label: 'Billing', icon: Receipt }] : []),
  ];

  async function archive(restore) {
    try { await post(`/clients/${c.id}/${restore ? 'restore' : 'archive'}`); toast(restore ? 'Client restored' : 'Client archived'); bump(); } catch (e) { toast(e.message, 'error'); }
  }

  return (
    <>
      <BackLink />
      <div className="page-head">
        <div>
          <div className="row-wrap" style={{ gap: 10 }}><h1>{c.business_name}</h1><StatusBadge status={c.status} /></div>
          <div className="sub">{[c.industry, c.city, c.contact_person].filter(Boolean).join(' · ') || 'No details yet'}</div>
        </div>
        <div className="page-actions">
          {tab !== 'reports' && tab !== 'billing' && <DateRangePicker />}
          {c.status === 'active' && <button className="btn" onClick={() => actions.importCsv('performance', c.id)}><Upload />Import CSV</button>}
          {c.status === 'active' && <button className="btn btn-primary" onClick={() => actions.addRecord({ clientId: c.id })}><PenLine />Add ad results</button>}
          <Menu button={({ toggle }) => <button className="btn icon-btn" onClick={toggle} aria-label="More client actions" data-testid="client-menu"><MoreHorizontal /></button>}>
            {(close) => (
              <>
                <button className="menu-item" onClick={() => { close(); actions.editClient(c); }}><Pencil />Edit client details</button>
                <button className="menu-item" onClick={() => { close(); actions.newLead({ clientId: c.id }); }}><UserPlus />New lead</button>
                <button className="menu-item" onClick={() => { close(); actions.newReport({ clientId: c.id }); }}><FilePlus2 />Generate report</button>
                {auth.isAdmin && <button className="menu-item" onClick={() => { close(); actions.newInvoice({ clientId: String(c.id) }); }}><Receipt />New invoice</button>}
                {auth.isAdmin && (
                  <>
                    <div className="menu-sep" />
                    {c.status === 'active'
                      ? <button className="menu-item" onClick={() => { close(); setConfirm('archive'); }} data-testid="archive-client"><Archive />Archive client<span className="desc">Hidden from lists and alerts; data is kept</span></button>
                      : <button className="menu-item" onClick={() => { close(); archive(true); }}><ArchiveRestore />Restore client</button>}
                    {c.status === 'archived' && <button className="menu-item" onClick={() => { close(); setConfirm('delete'); }}><Trash2 />Delete permanently</button>}
                  </>
                )}
              </>
            )}
          </Menu>
        </div>
      </div>
      {c.status === 'archived' && <div className="mb"><Callout type="warn">This client is archived. Its data is kept, but it is hidden from the dashboard, alerts and automatic reports.</Callout></div>}
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === 'overview' && <Overview client={c} onChanged={reload} />}
      {tab === 'campaigns' && <CampaignAnalytics clientId={c.id} />}
      {tab === 'leads' && (
        <>
          {auth.isStaff && <div className="row" style={{ justifyContent: 'flex-end', marginBottom: 8 }}><button className="btn btn-sm" onClick={() => actions.importCsv('leads', c.id)}><Upload />Import leads CSV</button><button className="btn btn-sm btn-primary" onClick={() => actions.newLead({ clientId: c.id })}><Plus />New lead</button></div>}
          <LeadsView clientId={c.id} embedded />
        </>
      )}
      {tab === 'reports' && (
        <>
          <div className="row" style={{ justifyContent: 'flex-end', marginBottom: 8 }}><button className="btn btn-sm btn-primary" onClick={() => actions.newReport({ clientId: c.id })}><FilePlus2 />Generate report</button></div>
          <ReportsList clientId={c.id} />
        </>
      )}
      {tab === 'billing' && auth.isAdmin && <InvoicesList clientId={c.id} />}

      {confirm === 'archive' && <Confirm title={`Archive ${c.business_name}?`} confirmLabel="Archive" danger={false} message="The client is hidden from lists, the dashboard, alerts and automatic reports. All data is kept and you can restore it any time." onClose={() => setConfirm(null)} onConfirm={() => archive(false)} />}
      {confirm === 'delete' && (
        <Confirm title={`Delete ${c.business_name} permanently?`} message="This deletes the client and ALL its campaigns, ad results, leads, reports, invoices and logins. This cannot be undone." onClose={() => setConfirm(null)}
          onConfirm={async () => { try { await del(`/clients/${c.id}`); toast('Client deleted'); bump(); navigate('/clients'); } catch (e) { toast(e.message, 'error'); } }} />
      )}
    </>
  );
}

function BackLink() {
  return <div style={{ marginBottom: 8 }}><Link to="/clients" className="btn btn-ghost btn-sm"><ArrowLeft />All clients</Link></div>;
}

function Overview({ client: c, onChanged }) {
  const auth = useAuth();
  const f = useFilters();
  const { data, error, reload } = useApi('/dashboard', { from: f.range.from, to: f.range.to, client_id: c.id });
  const t = data?.totals;
  const cc = auth.app?.country_code || '91';
  return (
    <div className="stack">
      <ErrorBox error={error} onRetry={reload} />
      {t && (
        <div className="kpi-row kpi-row-4" style={{ marginBottom: 0 }}>
          <Kpi label="Ad spend" icon={Wallet} value={fmtMoney(t.spend)} delta={data.changes.spend} metric="spend" />
          <Kpi label="Leads" icon={Users} value={fmtInt(t.leads)} delta={data.changes.leads} metric="leads" />
          <Kpi label="Cost per lead" icon={Target} value={fmtCost(t.cpl)} delta={data.changes.cpl} metric="cpl" />
          <Kpi label="Active campaigns" icon={Megaphone} value={fmtInt(t.activeCampaigns)} hint={`CTR ${fmtPct(t.ctr)} · ROAS ${t.roas === null ? '-' : `${t.roas.toFixed(2)}x`}`} />
        </div>
      )}
      <div className="dash-grid">
        {data ? (
          <ChartCard title="Daily spend vs leads">{(view) => <DailySpendLeads data={data.daily} view={view} />}</ChartCard>
        ) : <div className="card"><Loading /></div>}
        <div className="stack">
          <div className="card card-pad stack-sm">
            <h3>This month</h3>
            <div className="spread small"><span className="muted">Spend vs budget</span><span><b>{fmtMoney(c.mtd.spend)}</b> <span className="muted">of {fmtMoney(c.monthly_budget)}</span></span></div>
            <BudgetMeter pct={c.mtd.budget_used_pct} />
            <div className="spread small"><span className="muted">Budget used</span><b>{c.mtd.budget_used_pct === null ? '-' : fmtPct(c.mtd.budget_used_pct, 0)}</b></div>
            <div className="spread small"><span className="muted">Cost per lead (month)</span><b className={c.target_cpl && c.mtd.cpl > c.target_cpl ? 'text-crit' : ''}>{fmtCost(c.mtd.cpl)}</b></div>
            <div className="spread small"><span className="muted">Target CPL</span><b>{c.target_cpl ? fmtCost(c.target_cpl) : 'Not set'}</b></div>
            {auth.isStaff && c.open_alerts > 0 && <Link to="/alerts" className="small text-crit" style={{ fontWeight: 650 }}>{c.open_alerts} open alert{c.open_alerts === 1 ? '' : 's'} →</Link>}
          </div>
          <div className="card card-pad stack-sm">
            <h3>Contact</h3>
            <dl className="dl">
              <dt>Contact person</dt><dd>{c.contact_person || '-'}</dd>
              <dt>Phone</dt><dd>{c.phone ? <span className="row-wrap" style={{ gap: 6 }}>{c.phone}<a className="btn btn-xs btn-call" href={telLink(c.phone, cc)}><Phone />Call</a><a className="btn btn-xs btn-wa" href={whatsappLink(c.phone, '', cc)} target="_blank" rel="noopener noreferrer"><MessageCircle />WhatsApp</a></span> : '-'}</dd>
              <dt>Email</dt><dd>{c.email ? <a href={`mailto:${c.email}`}>{c.email}</a> : '-'}</dd>
              <dt>Location</dt><dd>{[c.city, c.state].filter(Boolean).join(', ') || '-'}</dd>
              {c.gstin && <><dt>GSTIN</dt><dd>{c.gstin}</dd></>}
              {auth.isStaff && <><dt>Agency fee</dt><dd>{c.fee_type === 'percent' ? `${c.agency_fee}% of ad spend` : `${fmtMoney(c.agency_fee)} per month`}</dd></>}
              {auth.isStaff && c.notes && <><dt>Notes</dt><dd style={{ whiteSpace: 'pre-wrap', fontWeight: 500 }}>{c.notes}</dd></>}
            </dl>
          </div>
        </div>
      </div>
      <div className="grid-3">
        <TeamCard client={c} onChanged={onChanged} />
        {auth.isAdmin && <LoginsCard client={c} />}
        {auth.isStaff && <MetaCard client={c} onChanged={onChanged} />}
      </div>
    </div>
  );
}

function TeamCard({ client: c, onChanged }) {
  const auth = useAuth();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [users, setUsers] = useState([]);
  const [sel, setSel] = useState(c.team.map((u) => u.id));
  useEffect(() => { if (editing) get('/users').then((r) => setUsers(r.users.filter((u) => u.role === 'team' && u.active))).catch(() => {}); }, [editing]);
  async function save() {
    try { await put(`/clients/${c.id}/team`, { user_ids: sel }); toast('Team updated'); setEditing(false); onChanged(); } catch (e) { toast(e.message, 'error'); }
  }
  return (
    <div className="card card-pad stack-sm">
      <div className="spread"><h3>Team</h3>{auth.isAdmin && !editing && <button className="btn btn-sm" onClick={() => { setSel(c.team.map((u) => u.id)); setEditing(true); }}><Pencil />Assign</button>}</div>
      {!editing && (c.team.length ? c.team.map((u) => <div key={u.id} className="row small"><Avatar name={u.name} size="sm" />{u.name}<span className="muted">{u.email}</span></div>) : <div className="small muted">No team member assigned. Admins can always see this client.</div>)}
      {editing && (
        <>
          {users.map((u) => (
            <label key={u.id} className="check small"><input type="checkbox" checked={sel.includes(u.id)} onChange={(e) => setSel((s) => (e.target.checked ? [...s, u.id] : s.filter((x) => x !== u.id)))} />{u.name}</label>
          ))}
          {!users.length && <div className="small muted">No team members yet. Add them in Team &amp; logins.</div>}
          <div className="row"><button className="btn btn-sm btn-primary" onClick={save}>Save</button><button className="btn btn-sm" onClick={() => setEditing(false)}>Cancel</button></div>
        </>
      )}
    </div>
  );
}

function LoginsCard({ client: c }) {
  return (
    <div className="card card-pad stack-sm">
      <div className="spread"><h3>Client logins</h3><Link to="/team" className="btn btn-sm"><UserPlus />Manage</Link></div>
      {c.logins?.length ? c.logins.map((u) => (
        <div key={u.id} className="small"><b>{u.name}</b> <span className="muted">{u.email}</span>{!u.active && <span className="badge badge-gray" style={{ marginLeft: 6 }}>Deactivated</span>}<div className="muted">Last login: {u.last_login_at ? fmtDateTime(u.last_login_at) : 'never'}</div></div>
      )) : <div className="small muted">No login yet. Create one in Team &amp; logins so the client can see their dashboard, leads and reports (view only).</div>}
    </div>
  );
}

function MetaCard({ client: c, onChanged }) {
  const auth = useAuth();
  const toast = useToast();
  const { bump } = useRefresh();
  const [params, setParams] = useSearchParams();
  const [choose, setChoose] = useState(params.get('meta') === 'choose');
  const [busy, setBusy] = useState('');
  const [confirm, setConfirm] = useState(false);
  const f = auth.app?.features || {};
  const enabled = f.meta;
  const mode = f.metaMode; // 'demo' | 'live' | 'off'
  const connectBy = f.metaConnect; // 'demo' | 'token' | 'oauth'
  const m = c.meta;
  const isDemo = m?.mode === 'demo';

  useEffect(() => {
    if (params.get('meta') === 'cancelled') toast('Meta connection was cancelled', 'error');
    if (params.get('meta')) { const next = new URLSearchParams(params); next.delete('meta'); next.delete('reason'); setParams(next, { replace: true }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function run(kind, fn) {
    setBusy(kind);
    try { await fn(); } catch (e) { toast(e.message, 'error'); } finally { setBusy(''); }
  }

  const connect = () => run('connect', async () => {
    const r = await post('/meta/connect', { client_id: c.id });
    if (r.next === 'oauth') { window.location.href = r.url; return; }
    onChanged();
    setChoose(true);
  });

  const sync = () => run('sync', async () => {
    const r = await post('/meta/sync', { client_id: c.id });
    const leads = r.leads ? `, ${r.leads.created} new lead${r.leads.created === 1 ? '' : 's'}` : '';
    toast(`Synced ${r.rows} day${r.rows === 1 ? '' : 's'} of ad results (${r.created} new, ${r.updated} updated)${leads}${r.demo ? ' · demo data' : ''}`);
    if (r.warning) toast(r.warning, 'error');
    bump(); onChanged();
  });

  const simulate = () => run('lead', async () => {
    const r = await post('/meta/demo/lead', { client_id: c.id });
    toast(`New demo lead: ${r.lead.name} (${r.lead.ad_name || 'Lead form'})`);
    bump();
  });

  return (
    <div className="card card-pad stack-sm" data-testid="meta-card">
      <div className="spread">
        <h3><Plug style={{ width: 16, height: 16, verticalAlign: -3 }} /> Meta API <span className="badge badge-gray" style={{ marginLeft: 4 }}>Optional</span></h3>
        {isDemo && <span className="badge src-demo">Demo</span>}
      </div>
      {!enabled && <div className="small muted">Not set up on this server. Manual entry and CSV import work fully without it. An admin can add a Meta access token in Settings → Meta API.</div>}
      {enabled && !m && (
        <>
          {mode === 'demo' ? (
            <div className="small muted">No Meta account yet? Try it with a <b>demo ad account</b>: sample ad results and leads, marked “Demo” everywhere. When a real access token is added in Settings → Meta API, demo data is removed and real data is used.</div>
          ) : (
            <div className="small muted">Connect this client’s ad account to sync ad results automatically (ads_read) and bring in Lead Ads leads.</div>
          )}
          <div>
            <button className="btn btn-primary btn-sm" onClick={connect} disabled={busy === 'connect'} data-testid="meta-connect">
              <Plug />{connectBy === 'demo' ? 'Connect demo account' : connectBy === 'oauth' ? 'Connect with Facebook' : 'Connect ad account'}
            </button>
          </div>
        </>
      )}
      {enabled && m && (
        <>
          <div className="small">
            <div><b>{m.ad_account_name || 'No ad account chosen yet'}</b>{m.ad_account_id && <span className="muted"> · act_{m.ad_account_id}</span>}</div>
            {m.page_name && <div className="muted">Lead Ads Page: {m.page_name}</div>}
            <div className="muted">Status: {m.status}{m.last_synced_at ? ` · last sync ${fmtDateTime(m.last_synced_at)}` : ' · not synced yet'}</div>
            {m.last_error && <div className={m.status === 'error' ? 'text-crit' : 'text-warn'}>{m.last_error}</div>}
            {isDemo && <div className="muted" style={{ marginTop: 4 }}>Demo data: sample numbers, not real results. Reports with demo data can’t be emailed to the client.</div>}
          </div>
          <div className="row-wrap">
            {m.ad_account_id ? <button className="btn btn-sm" onClick={sync} disabled={Boolean(busy)} data-testid="meta-sync"><RefreshCw />{busy === 'sync' ? 'Syncing…' : 'Sync now'}</button> : null}
            {isDemo && m.page_id && <button className="btn btn-sm" onClick={simulate} disabled={Boolean(busy)} data-testid="meta-demo-lead"><UserPlus />{busy === 'lead' ? 'Adding…' : 'Simulate new lead'}</button>}
            <button className="btn btn-sm" onClick={() => setChoose(true)}>{m.ad_account_id ? 'Change account' : 'Choose ad account'}</button>
            <button className="btn btn-sm btn-danger" onClick={() => setConfirm(true)}><Unplug />Disconnect</button>
          </div>
        </>
      )}
      {choose && enabled && m !== null && <ChooseAccount clientId={c.id} demo={isDemo || connectBy === 'demo'} onClose={() => setChoose(false)} onDone={() => { setChoose(false); onChanged(); }} />}
      {confirm && <Confirm title="Disconnect Meta?" confirmLabel="Disconnect"
        message={isDemo ? 'This removes the demo account and all its demo numbers and demo leads for this client. Your real data is not touched.' : 'Automatic sync and Lead Ads stop for this client. Data already synced stays. Any stored token for this client is deleted.'}
        onClose={() => setConfirm(false)}
        onConfirm={async () => { try { await del('/meta/connection', { client_id: c.id }); toast('Meta disconnected'); bump(); onChanged(); } catch (e) { toast(e.message, 'error'); } }} />}
    </div>
  );
}

function ChooseAccount({ clientId, demo, onClose, onDone }) {
  const { bump } = useRefresh();
  const toast = useToast();
  const { data, error, loading } = useApi('/meta/accounts', { client_id: clientId });
  const [account, setAccount] = useState('');
  const [page, setPage] = useState('');
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      const r = await post('/meta/select', { client_id: clientId, ad_account_id: account, page_id: page || null });
      for (const w of r.warnings || []) toast(w, 'error');
      // Fetch the first 30 days straight away
      const s = await post('/meta/sync', { client_id: clientId });
      toast(`Connected. Synced ${s.rows} day${s.rows === 1 ? '' : 's'} of ad results${s.leads ? ` and ${s.leads.created} lead${s.leads.created === 1 ? '' : 's'}` : ''}.`);
      bump();
      onDone();
    } catch (e) { toast(e.message, 'error'); onDone(); } finally { setBusy(false); }
  }
  return (
    <Modal title={demo ? 'Choose a demo ad account' : 'Choose ad account'} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={!account || busy} onClick={save}>{busy ? 'Connecting…' : 'Connect'}</button></>}>
      <div className="stack">
        {demo && <DemoNote>These are sample accounts from the built-in demo. Pick the one closest to this client’s business.</DemoNote>}
        <ErrorBox error={error} />
        {loading && <Loading />}
        {data && (
          <>
            <Field label="Ad account" htmlFor="ma-acc">
              <select id="ma-acc" className="select" value={account} onChange={(e) => setAccount(e.target.value)}>
                <option value="">Choose…</option>
                {data.accounts.map((a) => <option key={a.id} value={a.id} disabled={a.in_use}>{a.name} ({a.id}, {a.currency}){a.in_use ? ' – used by another client' : ''}</option>)}
              </select>
            </Field>
            <Field label="Facebook Page for Lead Ads (optional)" htmlFor="ma-page" help="New leads from this Page’s lead forms are fetched with every sync (and instantly when the webhook is set up).">
              <select id="ma-page" className="select" value={page} onChange={(e) => setPage(e.target.value)}>
                <option value="">None</option>
                {data.pages.map((p) => <option key={p.id} value={p.id} disabled={p.in_use}>{p.name}{p.in_use ? ' – used by another client' : ''}</option>)}
              </select>
            </Field>
          </>
        )}
      </div>
    </Modal>
  );
}
