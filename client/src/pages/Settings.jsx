import { useEffect, useState } from 'react';
import { Save, Send, Mail, Plug, CheckCircle2, XCircle } from 'lucide-react';
import { useApi } from '../lib/hooks.js';
import { useAuth, useToast } from '../lib/app-context.jsx';
import { patch, post } from '../lib/api.js';
import { Loading, ErrorBox, Field, Tabs, Callout } from '../components/ui.jsx';
import { fmtDateTime } from '@shared/format.js';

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
  const [copied, setCopied] = useState(false);
  useEffect(() => { if (copied) { const t = setTimeout(() => setCopied(false), 2000); return () => clearTimeout(t); } return undefined; }, [copied]);
  return (
    <div className="stack" style={{ maxWidth: 860 }}>
      <Callout type="info">The Meta API is <b>optional</b>. Everything in Alfaiz CRM works with manual entry and CSV import. Connecting the API only saves time by syncing ad results every 6 hours and receiving Lead Ads instantly.</Callout>
      <div className="card card-pad stack-sm">
        <div className="row"><Plug />{system.meta_enabled ? <b className="text-good">Meta app connected (Graph API {system.meta_graph_version})</b> : <b>Meta app not configured</b>}</div>
        {system.meta_enabled ? (
          <div className="small">Open a client’s profile → Overview → <b>Connect Meta</b> to link their ad account. Access tokens are stored encrypted on the server and are never sent to the browser.</div>
        ) : (
          <ol className="small" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
            <li>Create an app at developers.facebook.com (type: Business) and add <b>Facebook Login</b> and <b>Marketing API</b>.</li>
            <li>Request the permissions <b>ads_read</b>, and for Lead Ads <b>leads_retrieval</b>, <b>pages_show_list</b>, <b>pages_read_engagement</b>, <b>pages_manage_metadata</b>.</li>
            <li>Set the OAuth redirect URL to <code>{system.app_url}/api/meta/callback</code>.</li>
            <li>On the server set META_APP_ID, META_APP_SECRET and META_WEBHOOK_VERIFY_TOKEN, then restart.</li>
          </ol>
        )}
        <div className="small" style={{ marginTop: 6 }}>Lead Ads webhook URL (Webhooks → Page → leadgen):</div>
        <div className="row"><code className="code-box grow">{system.webhook_url}</code><button className="btn btn-sm" onClick={async () => { await navigator.clipboard?.writeText(system.webhook_url); setCopied(true); }}>{copied ? 'Copied' : 'Copy'}</button></div>
      </div>
    </div>
  );
}
