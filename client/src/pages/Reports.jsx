import { useState } from 'react';
import { Link } from 'react-router-dom';
import { FilePlus2, FileText, Download, Link2, Mail, Bot } from 'lucide-react';
import { useApi } from '../lib/hooks.js';
import { useAuth, useFilters, useToast } from '../lib/app-context.jsx';
import { download } from '../lib/api.js';
import { useActions, ClientSelect } from '../components/Actions.jsx';
import { Loading, ErrorBox, Empty, Segmented, Delta } from '../components/ui.jsx';
import { fmtMoney, fmtInt, fmtCost, fmtRange, fmtDateTime } from '@shared/format.js';

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback for browsers that block the clipboard API
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

export default function Reports() {
  const auth = useAuth();
  const actions = useActions();
  const f = useFilters();
  return (
    <>
      <div className="page-head">
        <div><h1>Reports</h1><div className="sub">{auth.isClient ? 'Your weekly and monthly ad reports' : 'Weekly and monthly client reports with the Alfaiz logo, as PDF or a shareable link'}</div></div>
        <div className="page-actions">
          {auth.isStaff && <ClientSelect className="select select-sm" value={f.clientId} onChange={f.setClientId} allowAll />}
          {auth.isStaff && <button className="btn btn-primary" onClick={() => actions.newReport({ clientId: f.clientId })} data-testid="new-report"><FilePlus2 />Generate report</button>}
        </div>
      </div>
      <ReportsList clientId={f.clientId || undefined} />
    </>
  );
}

export function ReportsList({ clientId }) {
  const auth = useAuth();
  const toast = useToast();
  const actions = useActions();
  const [type, setType] = useState('all');
  const { data, error, loading, reload } = useApi('/reports', { client_id: clientId });
  const rows = data?.reports.filter((r) => type === 'all' || r.period_type === type) || [];

  return (
    <>
      <div className="filters">
        <Segmented label="Report type" value={type} onChange={setType} options={[{ id: 'all', label: 'All' }, { id: 'weekly', label: 'Weekly' }, { id: 'monthly', label: 'Monthly' }, { id: 'custom', label: 'Custom' }]} />
      </div>
      <ErrorBox error={error} onRetry={reload} />
      {loading && !data && <Loading />}
      {data && (
        <div className="card">
          {!rows.length ? (
            <Empty icon={FileText} title="No reports yet" action={auth.isStaff && <button className="btn btn-primary" onClick={() => actions.newReport({ clientId })}><FilePlus2 />Generate report</button>}>
              Weekly and monthly reports are created automatically every Monday and on the 1st of each month.
            </Empty>
          ) : (
            <div className="table-wrap">
              <table className="table stack-mobile" data-testid="reports-table">
                <thead><tr><th>Period</th>{!clientId && auth.isStaff && <th>Client</th>}<th>Type</th><th className="num">Spend</th><th className="num">Leads</th><th className="num">CPL</th><th>vs previous</th><th>Created</th><th /></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td className="primary" data-label="Period"><Link to={`/reports/${r.id}`}>{fmtRange(r.date_start, r.date_end)}</Link></td>
                      {!clientId && auth.isStaff && <td data-label="Client">{r.client_name}</td>}
                      <td data-label="Type"><span className="badge badge-gray" style={{ textTransform: 'capitalize' }}>{r.period_type}</span>{r.auto_generated ? <span className="badge badge-blue" style={{ marginLeft: 4 }} title="Created automatically"><Bot />Auto</span> : null}</td>
                      <td className="num" data-label="Spend">{fmtMoney(r.totals.spend)}</td>
                      <td className="num" data-label="Leads">{fmtInt(r.totals.leads)}</td>
                      <td className="num" data-label="CPL">{fmtCost(r.totals.cpl)}</td>
                      <td data-label="vs previous" className="small"><Delta value={r.changes.cpl} metric="cpl" suffix="CPL" /></td>
                      <td data-label="Created" className="nowrap small">{fmtDateTime(r.created_at)}{r.emailed_at && <div className="muted"><Mail style={{ width: 12, height: 12, verticalAlign: -2 }} /> Emailed</div>}</td>
                      <td className="actions nowrap">
                        <Link className="btn btn-sm" to={`/reports/${r.id}`}>Open</Link>{' '}
                        <button className="btn btn-ghost btn-sm icon-btn" title="Download PDF" aria-label="Download PDF" onClick={() => download(`/reports/${r.id}/pdf`, 'report.pdf').catch((e) => toast(e.message, 'error'))}><Download /></button>
                        <button className="btn btn-ghost btn-sm icon-btn" title="Copy share link" aria-label="Copy share link" onClick={async () => { if (await copyText(r.share_url)) toast('Share link copied'); }}><Link2 /></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </>
  );
}
