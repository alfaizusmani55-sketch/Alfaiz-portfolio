import { useEffect, useState } from 'react';
import { Save, Send, Mail, Plug, CheckCircle2, XCircle } from 'lucide-react';
import { useApi } from '../lib/hooks.js';
import { useAuth, useToast } from '../lib/app-context.jsx';
import { patch, post, put, del } from '../lib/api.js';
import { Loading, ErrorBox, Field, Tabs, Callout } from '../components/ui.jsx';
import { fmtDateTime, fmtInt } from '@shared/format.js';

export default function SettingsPage() {
  const [tab, setTab] = useState('agency');
  const { data, error, loading, reload } = useApi('/settings');
  return (
    <>
      <div className="page-head"><div><h1>Settings</h1><div className="sub">Agency details, GST, alert rules, automation, email and Meta</div></div></div>
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'agency', label: 'Agency & GST' }, { id: 'alerts', label: 'Alerts & automation' }, { id: 'email', label: 'Email' }, { id: 'meta', label: 'Meta API' }]} />
      <ErrorBox error={error} onRetry={reload} />
      {loading && !data && <Loading />}
      {data && tab === 'agency' && <SettingsForm settings={data.settings} fields={AGENCY_FIELDS} onSaved={reload} />}
      {data && tab === 'alerts' && <SettingsForm settings={data.settings} fields={ALERT_FIELDS} onSaved={reload} />}
      {data && tab === 'email' && <EmailTab system={data.system} />}
      {data && tab === 'meta' && <MetaTab system={data.system} />}
    </>
  );
}

const AGENCY_FIELDS = [
  { k: 'agency_name', label: 'Agency name', required: true },
  { k: 'agency_email', label: 'Agency email', type: 'email', help: 'Shown on reports and invoices' },
  { k: 'agency_phone', label: 'Agency phone' },
  { k: 'agency_gstin', label: 'Agency GSTIN', help: 'Printed on invoices' },
  { k: 'agency_state', label: 'Agency state', help: 'Clients in the same state get CGST + SGST, others IGST' },
  { k: 'agency_address', label: 'Agency address', full: true },
  { k: 'gst_rate', label: 'GST rate (%)', type: 'number', step: '0.01' },
  { k: 'invoice_prefix', label: 'Invoice number prefix', help: 'e.g. ALF → ALF-2026-0001' },
  { k: 'invoice_due_days', label: 'Invoice due after (days)', type: 'number' },
  { k: 'timezone', label: 'Time zone', help: 'e.g. Asia/Kolkata' },
  { k: 'country_code', label: 'Phone country code', help: 'Added to 10-digit numbers for Call and WhatsApp' },
];
const ALERT_FIELDS = [
  { k: 'budget_alert_threshold', label: 'Budget alert at (% of monthly budget)', type: 'number', help: 'Warning at this %, critical at 100%' },
  { k: 'cpl_alert_window_days', label: 'CPL check window (days)', type: 'number', help: 'CPL over the last N days is compared with the target' },
  { k: 'no_leads_hours', label: 'No-leads alert after (hours)', type: 'number', help: 'Only for clients that are spending' },
  { k: 'email_alerts', label: 'Email new alerts to admins', type: 'bool' },
  { k: 'auto_reports', label: 'Create weekly and monthly reports automatically', type: 'bool', help: 'Weekly every Monday, monthly on the 1st' },
  { k: 'auto_email_reports', label: 'Email automatic reports to clients', type: 'bool', help: 'Uses the client’s email address' },
];

function SettingsForm({ settings, fields, onSaved }) {
  const toast = useToast();
  const auth = useAuth();
  const [f, setF] = useState(() => Object.fromEntries(fields.map((x) => [x.k, settings[x.k] ?? (x.type === 'bool' ? false : '')])));
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await patch('/settings', f);
      toast('Settings saved');
      onSaved();
      auth.reload();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="card card-pad stack" onSubmit={save} style={{ maxWidth: 860 }}>
      <ErrorBox error={error} />
      <div className="form-grid">
        {fields.map((x) => (x.type === 'bool' ? (
          <div key={x.k} className="full">
            <label className="check"><input type="checkbox" checked={!!f[x.k]} onChange={(e) => setF((s) => ({ ...s, [x.k]: e.target.checked }))} />{x.label}</label>
            {x.help && <div className="small muted" style={{ marginLeft: 24 }}>{x.help}</div>}
          </div>
        ) : (
          <Field key={x.k} label={x.label} help={x.help} className={x.full ? 'full' : ''} htmlFor={`st-${x.k}`}>
            <input id={`st-${x.k}`} className="input" type={x.type || 'text'} step={x.step} required={x.required} value={f[x.k]} onChange={(e) => setF((s) => ({ ...s, [x.k]: x.type === 'number' ? e.target.value : e.target.value }))} />
          </Field>
        )))}
      </div>
      <div><button className="btn btn-primary" disabled={busy}><Save />{busy ? 'Saving…' : 'Save settings'}</button></div>
    </form>
  );
}

function EmailTab({ system }) {
  const toast = useToast();
  const auth = useAuth();
  const [to, setTo] = useState(auth.user.email);
  const { data, reload } = useApi('/settings/email-log');
  async function test() {
    try { const r = await post('/settings/test-email', { to }); toast(r.status === 'outbox' ? 'Saved to the outbox (SMTP not set up)' : 'Test email sent'); reload(); } catch (e) { toast(e.message, 'error'); }
  }
  return (
    <div className="stack" style={{ maxWidth: 980 }}>
      <div className="card card-pad stack-sm">
        <div className="row">{system.smtp_configured ? <CheckCircle2 className="text-good" /> : <XCircle className="text-crit" />}<b>{system.smtp_configured ? `SMTP is set up · sending as ${system.smtp_from}` : 'SMTP is not set up'}</b></div>
        {!system.smtp_configured && <div className="small muted">Emails (reports, invoices, alerts) are saved in the outbox below instead of being sent. To send real emails, set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and SMTP_FROM on the server (see README) and restart.</div>}
        <div className="row" style={{ marginTop: 6 }}>
          <input className="input" style={{ maxWidth: 320 }} type="email" value={to} onChange={(e) => setTo(e.target.value)} aria-label="Test email address" />
          <button className="btn" onClick={test}><Send />Send test email</button>
        </div>
      </div>
      <div className="card">
        <div className="card-head" style={{ paddingBottom: 12 }}><h3><Mail style={{ width: 16, height: 16, verticalAlign: -3 }} /> Email log &amp; outbox</h3></div>
        <div className="table-wrap">
          <table className="table stack-mobile">
            <thead><tr><th>When</th><th>To</th><th>Subject</th><th>Type</th><th>Status</th></tr></thead>
            <tbody>
              {data?.emails.map((m) => (
                <tr key={m.id}>
                  <td className="nowrap small" data-label="When">{fmtDateTime(m.created_at)}</td>
                  <td data-label="To">{m.to_addr}</td>
                  <td data-label="Subject">{m.subject}{m.error && <div className="small text-crit">{m.error}</div>}</td>
                  <td data-label="Type"><span className="badge badge-gray">{m.kind}</span></td>
                  <td data-label="Status"><span className={`badge ${m.status === 'sent' ? 'badge-green' : m.status === 'failed' ? 'badge-red' : 'badge-yellow'}`}>{m.status === 'outbox' ? 'Outbox (not sent)' : m.status}</span></td>
                </tr>
              ))}
              {data && !data.emails.length && <tr><td colSpan={5} className="muted">No emails yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function MetaTab({ system }) {
  const auth = useAuth();
  const toast = useToast();
  const { data, error, loading, reload } = useApi('/meta/overview');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => { if (copied) { const t = setTimeout(() => setCopied(false), 2000); return () => clearTimeout(t); } return undefined; }, [copied]);

  async function run(kind, fn) {
    setBusy(kind);
    try { await fn(); } catch (e) { toast(e.message, 'error'); } finally { setBusy(''); }
  }
  const after = async () => { await reload(); await auth.reload?.(); };

  const saveToken = (e) => {
    e.preventDefault();
    run('save', async () => {
      const r = await put('/meta/token', { token });
      setToken('');
      setResult(r);
      toast('Token saved. The app now uses real Meta data.');
      await after();
    });
  };
  const removeToken = () => run('remove', async () => {
    if (!window.confirm('Remove the saved Meta access token? Clients connected with it stop syncing until a token is added again. Data already synced stays.')) return;
    await del('/meta/token');
    setResult(null);
    toast('Token removed');
    await after();
  });
  const clearDemo = () => run('clear', async () => {
    if (!window.confirm('Remove all Meta demo data? Demo ad results, demo leads, demo connections and reports that used demo data are deleted. Real data is not touched.')) return;
    const r = await post('/meta/demo/clear', {});
    toast(`Removed ${r.removed.records} demo result rows and ${r.removed.leads} demo leads`);
    await after();
  });

  if (loading && !data) return <Loading />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  const d = data;
  const t = d.token;
  const hasDemo = d.demo.connections || d.demo.records || d.demo.leads || d.demo.reports;
  return (
    <div className="stack" style={{ maxWidth: 860 }} data-testid="meta-settings">
      <Callout type="info">The Meta API is <b>optional</b>. Everything in Alfaiz CRM works with manual entry and CSV import. Connecting Meta saves time: ad results and new Lead Ads leads are fetched every hour.</Callout>

      <div className="card card-pad stack-sm" data-testid="meta-mode">
        <div className="row"><Plug />
          {d.mode === 'demo' && <b>Demo mode <span className="badge src-demo" style={{ marginLeft: 4 }}>Demo</span></b>}
          {d.mode === 'live' && <b className="text-good">Live: real Meta data (Graph API {d.graph_version})</b>}
          {d.mode === 'off' && <b>Meta is switched off</b>}
        </div>
        {d.mode === 'demo' && <div className="small">There is no real Meta access yet, so the app uses a built-in demo Meta with sample ad accounts, ad results and leads. Open a client → Overview → <b>Connect demo account</b> to try it. Everything from the demo is marked “Demo”, and reports with demo data can’t be emailed to clients. <b>When you add your access token below, demo data is removed and real data is used.</b></div>}
        {d.mode === 'live' && <div className="small">Connect each client: open the client → Overview → <b>{d.connect === 'oauth' ? 'Connect with Facebook' : 'Connect ad account'}</b>, then pick their ad account and Facebook Page. Tokens are stored encrypted on the server and never sent to the browser.</div>}
        {d.mode === 'off' && <div className="small">Demo mode is turned off on this server (META_DEMO=false). Add an access token below to connect real ad accounts.</div>}
        <div className="small muted">Connected clients: {d.connections.token + d.connections.oauth} real{d.connections.demo ? `, ${d.connections.demo} demo` : ''}.</div>
      </div>

      <div className="card card-pad stack-sm">
        <h3>Meta access token</h3>
        {t ? (
          <div className="small stack-sm" data-testid="meta-token-status">
            <div className="row"><CheckCircle2 className="text-good" style={{ width: 16, height: 16 }} /><b>Token saved</b><span className="muted">ending in …{t.last4}</span></div>
            {t.source === 'env' && <div className="muted">This token comes from META_ACCESS_TOKEN in the server settings (.env). To change it, edit the server settings and restart, or paste a token here (a token pasted here is used first).</div>}
            {t.meta_user_name && <div>Meta user: <b>{t.meta_user_name}</b></div>}
            <div>Expires: {t.expires_at ? fmtDateTime(t.expires_at) : t.source === 'settings' ? 'never (or unknown)' : 'unknown'}</div>
            {t.scopes && <div className="muted">Permissions: {t.scopes.join(', ')}</div>}
            {t.saved_at && <div className="muted">Saved {fmtDateTime(t.saved_at)}{t.saved_by ? ` by ${t.saved_by}` : ''}</div>}
          </div>
        ) : (
          <div className="small muted">No token yet. Paste one to switch from demo data to real data.</div>
        )}
        {result?.warnings?.length > 0 && <Callout type="warn">{result.warnings.map((w) => <div key={w}>{w}</div>)}</Callout>}
        {result?.removedDemo && (result.removedDemo.records > 0 || result.removedDemo.leads > 0) && <Callout type="info">Demo data removed: {result.removedDemo.records} result rows, {result.removedDemo.leads} leads, {result.removedDemo.connections} demo connections, {result.removedDemo.reports} reports.</Callout>}
        <form onSubmit={saveToken} className="stack-sm">
          <Field label={t ? 'Replace the token' : 'Paste access token'} htmlFor="meta-token" help="The token is checked with Meta, then stored encrypted. It is never shown again or sent to the browser.">
            <input id="meta-token" className="input" type="password" autoComplete="off" spellCheck={false} value={token} onChange={(e) => setToken(e.target.value)} placeholder="EAAG…" />
          </Field>
          <div className="row-wrap">
            <button className="btn btn-primary" type="submit" disabled={!token.trim() || Boolean(busy)} data-testid="meta-token-save"><Save />{busy === 'save' ? 'Checking with Meta…' : 'Save & check'}</button>
            {t?.source === 'settings' && <button className="btn btn-danger" type="button" onClick={removeToken} disabled={Boolean(busy)}><XCircle />Remove token</button>}
          </div>
        </form>
        <details className="small">
          <summary style={{ cursor: 'pointer', fontWeight: 650 }}>How to get a token</summary>
          <ol style={{ margin: '8px 0 0', paddingLeft: 18, lineHeight: 1.7 }}>
            <li>In Meta Business Settings, make sure your agency’s business has access to each client’s ad account and Facebook Page.</li>
            <li>Best: Business Settings → Users → <b>System users</b> → add one, give it the client ad accounts and Pages, then <b>Generate token</b> (choose “Never” for expiry).</li>
            <li>Tick the permissions <b>ads_read</b>, <b>leads_retrieval</b>, <b>pages_show_list</b>, <b>pages_read_engagement</b> and <b>pages_manage_metadata</b>.</li>
            <li>Quick test only: a token from the Graph API Explorer works too, but it expires in 1–2 hours.</li>
          </ol>
        </details>
      </div>

      {(hasDemo || d.mode === 'demo') && (
        <div className="card card-pad stack-sm" data-testid="meta-demo-data">
          <h3>Demo data</h3>
          <div className="small">{d.demo.connections} demo connection{d.demo.connections === 1 ? '' : 's'} · {fmtInt(d.demo.records)} demo result rows · {fmtInt(d.demo.leads)} demo leads · {d.demo.reports} report{d.demo.reports === 1 ? '' : 's'} with demo data</div>
          <div><button className="btn btn-danger btn-sm" onClick={clearDemo} disabled={!hasDemo || Boolean(busy)} data-testid="meta-demo-clear">Remove all demo data</button></div>
        </div>
      )}

      <div className="card card-pad stack-sm">
        <h3>Facebook Login and instant leads (advanced)</h3>
        <div className="small">{d.oauth_available ? <span className="text-good">The Meta app is set up: clients can also be connected with Facebook Login.</span> : 'Optional. With a Meta app you can connect clients with Facebook Login, turn short tokens into 60-day tokens, and receive leads instantly through the webhook (without it, leads arrive with each hourly sync).'}</div>
        {!d.oauth_available && (
          <ol className="small" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
            <li>Create an app at developers.facebook.com (type: Business) and add <b>Facebook Login</b> and <b>Marketing API</b>.</li>
            <li>Set the OAuth redirect URL to <code>{system.app_url}/api/meta/callback</code>.</li>
            <li>On the server set META_APP_ID, META_APP_SECRET and META_WEBHOOK_VERIFY_TOKEN, then restart.</li>
          </ol>
        )}
        <div className="small" style={{ marginTop: 6 }}>Lead Ads webhook URL (Webhooks → Page → leadgen):</div>
        <div className="row"><code className="code-box grow">{d.webhook_url}</code><button className="btn btn-sm" onClick={async () => { await navigator.clipboard?.writeText(d.webhook_url); setCopied(true); }}>{copied ? 'Copied' : 'Copy'}</button></div>
      </div>
    </div>
  );
}
