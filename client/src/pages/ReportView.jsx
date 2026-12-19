import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Download, Link2, Mail, RefreshCw, MoreHorizontal, KeyRound, Trash2, ExternalLink } from 'lucide-react';
import { useApi } from '../lib/hooks.js';
import { useAuth, useRefresh, useToast } from '../lib/app-context.jsx';
import { download, post, del } from '../lib/api.js';
import { Loading, ErrorBox, Modal, Field, Menu, Confirm, Callout } from '../components/ui.jsx';
import ReportBody, { ReportHeader } from '../components/ReportBody.jsx';
import { copyText } from './Reports.jsx';
import { fmtDateTime } from '@shared/format.js';

export default function ReportView() {
  const { id } = useParams();
  const auth = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const { bump } = useRefresh();
  const { data, error, loading, reload, setData } = useApi(`/reports/${id}`);
  const [emailOpen, setEmailOpen] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState(false);
  const rep = data?.report;

  async function run(fn, msg) {
    setBusy(true);
    try { const r = await fn(); if (r?.report) setData({ report: r.report }); if (msg) toast(msg); bump(); } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  }

  return (
    <>
      <div className="page-head no-print">
        <div className="row"><Link to="/reports" className="btn btn-ghost btn-sm"><ArrowLeft />All reports</Link></div>
        {rep && (
          <div className="page-actions">
            <button className="btn" onClick={() => run(() => download(`/reports/${id}/pdf`, 'report.pdf'))} disabled={busy} data-testid="download-pdf"><Download />Download PDF</button>
            <button className="btn" onClick={async () => { if (await copyText(rep.share_url)) toast('Share link copied'); }} data-testid="copy-link"><Link2 />Copy share link</button>
            {auth.isStaff && <button className="btn btn-primary" onClick={() => setEmailOpen(true)} disabled={Boolean(rep?.data?.hasDemoData)} title={rep?.data?.hasDemoData ? 'Reports with Meta demo data cannot be emailed' : undefined} data-testid="email-report"><Mail />Email to client</button>}
            {auth.isStaff && (
              <Menu button={({ toggle }) => <button className="btn icon-btn" onClick={toggle} aria-label="More report actions"><MoreHorizontal /></button>}>
                {(close) => (
                  <>
                    <a className="menu-item" href={rep.share_url} target="_blank" rel="noopener noreferrer" onClick={close}><ExternalLink />Open public link</a>
                    <button className="menu-item" onClick={() => { close(); run(() => post(`/reports/${id}/regenerate`), 'Report refreshed with the latest data'); }}><RefreshCw />Refresh numbers<span className="desc">Rebuild with the latest data</span></button>
                    <button className="menu-item" onClick={() => { close(); setConfirm('rotate'); }}><KeyRound />Change share link<span className="desc">The old link stops working</span></button>
                    <div className="menu-sep" />
                    <button className="menu-item" onClick={() => { close(); setConfirm('delete'); }}><Trash2 />Delete report</button>
                  </>
                )}
              </Menu>
            )}
          </div>
        )}
      </div>
      <ErrorBox error={error} onRetry={reload} />
      {loading && !data && <Loading />}
      {rep && (
        <div className="report-page" style={{ padding: 0, maxWidth: 1100 }}>
          <ReportHeader data={rep.data}>
            <div className="small muted" style={{ textAlign: 'right' }}>
              Generated {fmtDateTime(rep.data.generatedAt)}
              {rep.emailed_at && <div>Emailed {fmtDateTime(rep.emailed_at)} to {rep.emailed_to}</div>}
            </div>
          </ReportHeader>
          <ReportBody data={rep.data} />
        </div>
      )}
      {emailOpen && rep && <EmailReport report={rep} onClose={() => setEmailOpen(false)} onSent={(r) => { setData({ report: { ...rep, ...r } }); bump(); }} />}
      {confirm === 'rotate' && (
        <Confirm title="Change the share link?" danger={false} confirmLabel="Change link" message="Anyone with the old link will no longer be able to open this report." onClose={() => setConfirm(null)}
          onConfirm={() => run(() => post(`/reports/${id}/rotate-link`), 'New share link created')} />
      )}
      {confirm === 'delete' && (
        <Confirm title="Delete this report?" message="The report and its share link will be removed." onClose={() => setConfirm(null)}
          onConfirm={async () => { try { await del(`/reports/${id}`); toast('Report deleted'); bump(); navigate('/reports'); } catch (e) { toast(e.message, 'error'); } }} />
      )}
    </>
  );
}

function EmailReport({ report, onClose, onSent }) {
  const auth = useAuth();
  const toast = useToast();
  const [to, setTo] = useState(report.client_email || '');
  const [message, setMessage] = useState(`Hi,\n\nPlease find your ${report.period_type === 'custom' ? '' : `${report.period_type} `}Meta ads report for ${report.data.period.label} below. The PDF is attached.\n\nRegards,\n${auth.user.name}\n${auth.app?.agency_name || 'Alfaiz'}`);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  async function send(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await post(`/reports/${report.id}/email`, { to, message });
      toast(r.status === 'outbox' ? 'Saved to the email outbox (SMTP is not set up yet)' : 'Report emailed');
      onSent({ emailed_at: new Date().toISOString(), emailed_to: to });
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title="Email report" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" type="submit" form="email-form" disabled={busy || !to.trim()} data-testid="send-email"><Mail />{busy ? 'Sending…' : 'Send'}</button></>}>
      <form id="email-form" onSubmit={send} className="stack">
        <ErrorBox error={error} />
        {!auth.app?.features?.smtp && <Callout type="warn">Email sending (SMTP) is not set up, so the email will be saved in Settings → Email outbox instead of being sent. You can still copy the share link.</Callout>}
        <Field label="To" htmlFor="em-to" help="Separate several addresses with commas"><input id="em-to" className="input" value={to} onChange={(e) => setTo(e.target.value)} placeholder="client@example.com" required /></Field>
        <Field label="Message" htmlFor="em-msg"><textarea id="em-msg" className="textarea" rows={7} value={message} onChange={(e) => setMessage(e.target.value)} /></Field>
        <div className="small muted">The email includes a short summary, a button to view the report online, and the PDF attached.</div>
      </form>
    </Modal>
  );
}
