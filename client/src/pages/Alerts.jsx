import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertOctagon, AlertTriangle, CheckCircle2, RefreshCw, BellOff, Bell } from 'lucide-react';
import { useApi } from '../lib/hooks.js';
import { useAuth, useFilters, useRefresh, useToast } from '../lib/app-context.jsx';
import { post } from '../lib/api.js';
import { ClientSelect } from '../components/Actions.jsx';
import { Loading, ErrorBox, Empty, Tabs } from '../components/ui.jsx';
import { fmtDateTime } from '@shared/format.js';

const TYPE_LABEL = { cpl_above_target: 'CPL above target', budget_almost_used: 'Budget almost used', no_leads: 'No new leads' };

export default function Alerts() {
  const auth = useAuth();
  const f = useFilters();
  const toast = useToast();
  const { bump } = useRefresh();
  const [status, setStatus] = useState('open');
  const [checking, setChecking] = useState(false);
  const { data, error, loading, reload } = useApi('/alerts', { status, client_id: f.clientId || undefined });

  async function act(id, action) {
    try { await post(`/alerts/${id}/${action}`); toast(action === 'dismiss' ? 'Alert dismissed' : 'Alert reopened'); bump(); } catch (e) { toast(e.message, 'error'); }
  }
  async function checkNow() {
    setChecking(true);
    try { await post('/alerts/check'); toast('Checked all clients'); bump(); } catch (e) { toast(e.message, 'error'); } finally { setChecking(false); }
  }

  return (
    <>
      <div className="page-head">
        <div><h1>Alerts</h1><div className="sub">Automatic checks every 15 minutes: CPL above the client’s target, monthly budget almost used, and no leads in the last 24 hours</div></div>
        <div className="page-actions">
          <ClientSelect className="select select-sm" value={f.clientId} onChange={f.setClientId} allowAll />
          <button className="btn" onClick={checkNow} disabled={checking} data-testid="check-alerts"><RefreshCw />{checking ? 'Checking…' : 'Check now'}</button>
        </div>
      </div>
      <Tabs value={status} onChange={setStatus} tabs={[
        { id: 'open', label: 'Open', icon: Bell, count: data?.counts.open },
        { id: 'dismissed', label: 'Dismissed', icon: BellOff, count: data?.counts.dismissed },
        { id: 'resolved', label: 'Resolved', icon: CheckCircle2, count: data?.counts.resolved },
      ]} />
      <ErrorBox error={error} onRetry={reload} />
      {loading && !data && <Loading />}
      {data && !data.alerts.length && (
        <div className="card"><Empty icon={CheckCircle2} title={status === 'open' ? 'No open alerts' : `No ${status} alerts`}>{status === 'open' ? 'Every client is within target and budget, and leads are coming in.' : ''}</Empty></div>
      )}
      <div className="stack-sm" data-testid="alert-list">
        {data?.alerts.map((a) => (
          <div key={a.id} className={`alert-item ${a.status === 'resolved' ? 'resolved' : a.severity}`} data-type={a.type}>
            <div className="icon">{a.status === 'resolved' ? <CheckCircle2 /> : a.severity === 'critical' ? <AlertOctagon /> : <AlertTriangle />}</div>
            <div className="grow">
              <div className="row-wrap" style={{ gap: 6 }}>
                <b>{a.title}</b>
                <span className={`badge ${a.severity === 'critical' ? 'badge-red' : 'badge-yellow'}`}>{a.severity === 'critical' ? 'Critical' : 'Warning'}</span>
                <span className="badge badge-gray">{TYPE_LABEL[a.type]}</span>
              </div>
              <div className="small" style={{ marginTop: 2 }}><Link to={`/clients/${a.client_id}`}>{a.client_name}</Link> · {a.message}</div>
              <div className="small muted" style={{ marginTop: 2 }}>First raised {fmtDateTime(a.created_at)}{a.updated_at !== a.created_at ? ` · updated ${fmtDateTime(a.updated_at)}` : ''}{a.status === 'resolved' && a.resolved_at ? ` · resolved ${fmtDateTime(a.resolved_at)}` : ''}</div>
            </div>
            <div className="row" style={{ alignSelf: 'center' }}>
              {a.status === 'open' && <button className="btn btn-sm" onClick={() => act(a.id, 'dismiss')}>Dismiss</button>}
              {a.status === 'dismissed' && <button className="btn btn-sm" onClick={() => act(a.id, 'reopen')}>Reopen</button>}
            </div>
          </div>
        ))}
      </div>
      {auth.isAdmin && <p className="small muted" style={{ marginTop: 14 }}>Change the thresholds (budget %, hours without leads, CPL window) and email alerts in <Link to="/settings">Settings</Link>. A dismissed alert comes back if the problem gets worse.</p>}
    </>
  );
}
