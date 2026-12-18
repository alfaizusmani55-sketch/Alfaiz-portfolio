import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Modal, Field, ErrorBox } from './ui.jsx';
import { ClientSelect } from './Actions.jsx';
import { post } from '../lib/api.js';
import { useApi } from '../lib/hooks.js';
import { useFilters, useRefresh, useToast } from '../lib/app-context.jsx';
import { STAGES } from '@shared/format.js';

function nowLocalInput() {
  const d = new Date();
  d.setSeconds(0, 0);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export default function LeadForm({ clientId: initialClient, onClose }) {
  const filters = useFilters();
  const { bump } = useRefresh();
  const toast = useToast();
  const [f, setF] = useState({
    client_id: String(initialClient || filters.clientId || ''), name: '', phone: '', email: '', campaign_id: '', ad_id: '',
    stage: 'new', assigned_to: '', follow_up_at: '', deal_value: '', created_at: nowLocalInput(), note: '',
  });
  const [answers, setAnswers] = useState([{ q: '', a: '' }]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const enabled = Boolean(f.client_id);
  const options = useApi(enabled ? '/campaigns/options' : null, { client_id: f.client_id }, { enabled });
  const people = useApi(enabled ? '/leads/assignees' : null, { client_id: f.client_id }, { enabled });
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const camp = options.data?.campaigns.find((c) => String(c.id) === f.campaign_id);
  const ads = camp?.adsets.flatMap((s) => s.ads.map((a) => ({ ...a, label: s.name && s.name !== '(No ad set)' ? `${a.name} (${s.name})` : a.name }))) || [];

  async function save(e) {
    e.preventDefault();
    if (!f.name.trim() && !f.phone.trim() && !f.email.trim()) { setError(new Error('Enter at least a name, phone or email.')); return; }
    setBusy(true);
    setError(null);
    const form_answers = Object.fromEntries(answers.filter((x) => x.q.trim() && x.a.trim()).map((x) => [x.q.trim(), x.a.trim()]));
    const body = {
      client_id: Number(f.client_id), name: f.name, phone: f.phone, email: f.email,
      campaign_id: f.campaign_id ? Number(f.campaign_id) : null, ad_id: f.ad_id ? Number(f.ad_id) : null,
      stage: f.stage, assigned_to: f.assigned_to ? Number(f.assigned_to) : null,
      follow_up_at: f.follow_up_at ? new Date(f.follow_up_at).toISOString() : null,
      deal_value: f.deal_value === '' ? null : Number(f.deal_value),
      created_at: f.created_at ? new Date(f.created_at).toISOString() : undefined,
      form_answers, note: f.note || undefined,
    };
    try {
      await post('/leads', body);
      toast('Lead added');
      bump();
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="New lead" onClose={onClose} size="wide" footer={(
      <>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" type="submit" form="lead-form" disabled={busy} data-testid="save-lead">{busy ? 'Saving…' : 'Add lead'}</button>
      </>
    )}>
      <form id="lead-form" onSubmit={save} className="stack">
        <ErrorBox error={error} />
        <div className="form-grid">
          <Field label="Client *" className="full" htmlFor="lf-client"><ClientSelect id="lf-client" value={f.client_id} onChange={(v) => setF((s) => ({ ...s, client_id: v, campaign_id: '', ad_id: '', assigned_to: '' }))} /></Field>
          <Field label="Full name" htmlFor="lf-name"><input id="lf-name" className="input" value={f.name} onChange={set('name')} autoComplete="off" /></Field>
          <Field label="Phone" htmlFor="lf-phone" help="10-digit Indian numbers get +91 automatically"><input id="lf-phone" className="input" type="tel" value={f.phone} onChange={set('phone')} autoComplete="off" /></Field>
          <Field label="Email" htmlFor="lf-email"><input id="lf-email" className="input" type="email" value={f.email} onChange={set('email')} autoComplete="off" /></Field>
          <Field label="Date & time received" htmlFor="lf-created"><input id="lf-created" className="input" type="datetime-local" value={f.created_at} onChange={set('created_at')} /></Field>
          <Field label="Campaign" htmlFor="lf-camp">
            <select id="lf-camp" className="select" value={f.campaign_id} onChange={(e) => setF((s) => ({ ...s, campaign_id: e.target.value, ad_id: '' }))} disabled={!enabled}>
              <option value="">(not linked)</option>
              {options.data?.campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label="Ad" htmlFor="lf-ad">
            <select id="lf-ad" className="select" value={f.ad_id} onChange={set('ad_id')} disabled={!camp}>
              <option value="">(not linked)</option>
              {ads.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </select>
          </Field>
          <Field label="Stage" htmlFor="lf-stage">
            <select id="lf-stage" className="select" value={f.stage} onChange={set('stage')}>
              {STAGES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </Field>
          <Field label="Assigned to" htmlFor="lf-assign">
            <select id="lf-assign" className="select" value={f.assigned_to} onChange={set('assigned_to')} disabled={!enabled}>
              <option value="">Unassigned</option>
              {people.data?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </Field>
          <Field label="Follow-up" htmlFor="lf-fu"><input id="lf-fu" className="input" type="datetime-local" value={f.follow_up_at} onChange={set('follow_up_at')} /></Field>
          <Field label="Deal value (₹)" htmlFor="lf-deal" help="Optional, when converted"><input id="lf-deal" className="input" type="number" min="0" step="1" value={f.deal_value} onChange={set('deal_value')} /></Field>
        </div>
        <div>
          <div className="form-section">Form answers</div>
          <div className="stack" style={{ gap: 8 }}>
            {answers.map((x, i) => (
              <div key={i} className="row">
                <input className="input" placeholder="Question (e.g. Budget)" value={x.q} aria-label="Question" onChange={(e) => setAnswers((a) => a.map((y, j) => (j === i ? { ...y, q: e.target.value } : y)))} />
                <input className="input" placeholder="Answer" value={x.a} aria-label="Answer" onChange={(e) => setAnswers((a) => a.map((y, j) => (j === i ? { ...y, a: e.target.value } : y)))} />
                <button type="button" className="btn btn-ghost icon-btn" aria-label="Remove answer" onClick={() => setAnswers((a) => (a.length === 1 ? [{ q: '', a: '' }] : a.filter((_, j) => j !== i)))}><Trash2 /></button>
              </div>
            ))}
            <div><button type="button" className="btn btn-sm" onClick={() => setAnswers((a) => [...a, { q: '', a: '' }])}><Plus />Add answer</button></div>
          </div>
        </div>
        <Field label="First note" htmlFor="lf-note"><textarea id="lf-note" className="textarea" value={f.note} onChange={set('note')} placeholder="Optional" /></Field>
      </form>
    </Modal>
  );
}
