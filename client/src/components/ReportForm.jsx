import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Modal, Field, ErrorBox, Segmented, Callout } from './ui.jsx';
import { ClientSelect } from './Actions.jsx';
import { post } from '../lib/api.js';
import { useFilters, useRefresh, useToast } from '../lib/app-context.jsx';
import { lastFullWeek, lastFullMonth } from '@shared/dates.js';
import { fmtRange } from '@shared/format.js';

export default function ReportForm({ clientId: initialClient, onClose }) {
  const filters = useFilters();
  const { bump } = useRefresh();
  const toast = useToast();
  const navigate = useNavigate();
  const [clientId, setClientId] = useState(String(initialClient || filters.clientId || ''));
  const [type, setType] = useState('weekly');
  const [from, setFrom] = useState(filters.range.from);
  const [to, setTo] = useState(filters.range.to);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const auto = type === 'weekly' ? lastFullWeek(filters.today) : type === 'monthly' ? lastFullMonth(filters.today) : null;

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = { client_id: Number(clientId), period_type: type };
      if (type === 'custom') Object.assign(body, { from, to });
      const { report } = await post('/reports', body);
      toast('Report generated');
      bump();
      onClose();
      navigate(`/reports/${report.id}`);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Generate report" onClose={onClose} footer={(
      <>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" type="submit" form="report-form" disabled={busy || !clientId} data-testid="generate-report">{busy ? 'Generating…' : 'Generate report'}</button>
      </>
    )}>
      <form id="report-form" onSubmit={save} className="stack">
        <ErrorBox error={error} />
        <Field label="Client *" htmlFor="rp-client"><ClientSelect id="rp-client" value={clientId} onChange={setClientId} /></Field>
        <Field label="Period">
          <Segmented label="Report period" value={type} onChange={setType} options={[{ id: 'weekly', label: 'Weekly' }, { id: 'monthly', label: 'Monthly' }, { id: 'custom', label: 'Custom' }]} />
        </Field>
        {auto && <div className="muted small">Covers <b>{fmtRange(auto.from, auto.to)}</b> and compares it with the period before.</div>}
        {type === 'custom' && (
          <div className="form-grid">
            <Field label="From" htmlFor="rp-from"><input id="rp-from" className="input" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} required /></Field>
            <Field label="To" htmlFor="rp-to"><input id="rp-to" className="input" type="date" value={to} min={from} max={filters.today} onChange={(e) => setTo(e.target.value)} required /></Field>
          </div>
        )}
        <Callout type="info">The report includes spend, leads, cost per lead, the best and worst ads, and a comparison with the previous period. You can download it as a PDF, share a link, or email it to the client.</Callout>
      </form>
    </Modal>
  );
}
