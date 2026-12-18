import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Modal, Field, ErrorBox } from './ui.jsx';
import { post, patch } from '../lib/api.js';
import { useAuth, useRefresh, useToast } from '../lib/app-context.jsx';

const INDUSTRIES = ['Real Estate', 'Healthcare', 'Education', 'Food & Beverage', 'Fitness', 'Retail / E-commerce', 'Beauty & Salon', 'Automobile', 'Travel', 'Finance', 'Other'];

export default function ClientForm({ client, onClose }) {
  const auth = useAuth();
  const { bump } = useRefresh();
  const toast = useToast();
  const navigate = useNavigate();
  const editing = Boolean(client);
  const [f, setF] = useState({
    business_name: client?.business_name || '', contact_person: client?.contact_person || '', phone: client?.phone || '', email: client?.email || '',
    city: client?.city || '', state: client?.state || '', industry: client?.industry || '', gstin: client?.gstin || '', address: client?.address || '',
    monthly_budget: client?.monthly_budget ?? '', target_cpl: client?.target_cpl ?? '', fee_type: client?.fee_type || 'fixed', agency_fee: client?.agency_fee ?? '', notes: client?.notes || '',
  });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const body = { ...f, monthly_budget: Number(f.monthly_budget || 0), target_cpl: Number(f.target_cpl || 0), agency_fee: Number(f.agency_fee || 0) };
    if (!auth.isAdmin) { delete body.agency_fee; delete body.fee_type; }
    try {
      const res = editing ? await patch(`/clients/${client.id}`, body) : await post('/clients', body);
      toast(editing ? 'Client updated' : 'Client added');
      bump();
      onClose();
      if (!editing) navigate(`/clients/${res.client.id}`);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={editing ? `Edit ${client.business_name}` : 'New client'} onClose={onClose} size="wide" footer={(
      <>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" form="client-form" type="submit" disabled={busy}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Add client'}</button>
      </>
    )}>
      <form id="client-form" onSubmit={save} className="stack">
        <ErrorBox error={error} />
        <div className="form-section">Business</div>
        <div className="form-grid">
          <Field label="Business name *" className="full" htmlFor="cf-name"><input id="cf-name" className="input" required value={f.business_name} onChange={set('business_name')} /></Field>
          <Field label="Contact person" htmlFor="cf-contact"><input id="cf-contact" className="input" value={f.contact_person} onChange={set('contact_person')} /></Field>
          <Field label="Industry" htmlFor="cf-ind">
            <select id="cf-ind" className="select" value={f.industry} onChange={set('industry')}>
              <option value="">Choose…</option>
              {[...new Set([...INDUSTRIES, f.industry].filter(Boolean))].map((i) => <option key={i}>{i}</option>)}
            </select>
          </Field>
          <Field label="Phone" htmlFor="cf-phone"><input id="cf-phone" className="input" type="tel" value={f.phone} onChange={set('phone')} placeholder="+91 98xxx xxxxx" /></Field>
          <Field label="Email" htmlFor="cf-email" help="Reports are emailed here"><input id="cf-email" className="input" type="email" value={f.email} onChange={set('email')} /></Field>
          <Field label="City" htmlFor="cf-city"><input id="cf-city" className="input" value={f.city} onChange={set('city')} /></Field>
          <Field label="State" htmlFor="cf-state" help="Used to choose CGST+SGST or IGST"><input id="cf-state" className="input" value={f.state} onChange={set('state')} /></Field>
          <Field label="Address" htmlFor="cf-addr"><input id="cf-addr" className="input" value={f.address} onChange={set('address')} /></Field>
          <Field label="GSTIN" htmlFor="cf-gst"><input id="cf-gst" className="input" value={f.gstin} onChange={set('gstin')} placeholder="Optional" /></Field>
        </div>
        <div className="form-section">Ads & fees</div>
        <div className="form-grid-3">
          <Field label="Monthly ad budget (₹)" htmlFor="cf-budget"><input id="cf-budget" className="input" type="number" min="0" step="1" value={f.monthly_budget} onChange={set('monthly_budget')} /></Field>
          <Field label="Target CPL (₹)" htmlFor="cf-cpl" help="Alert when cost per lead goes above this"><input id="cf-cpl" className="input" type="number" min="0" step="0.01" value={f.target_cpl} onChange={set('target_cpl')} /></Field>
          {auth.isAdmin && (
            <Field label="Agency fee" htmlFor="cf-fee">
              <div className="row">
                <select className="select" style={{ width: 130 }} value={f.fee_type} onChange={set('fee_type')} aria-label="Fee type">
                  <option value="fixed">Fixed ₹</option>
                  <option value="percent">% of spend</option>
                </select>
                <input id="cf-fee" className="input" type="number" min="0" step="0.01" value={f.agency_fee} onChange={set('agency_fee')} />
              </div>
            </Field>
          )}
        </div>
        <Field label="Internal notes" htmlFor="cf-notes"><textarea id="cf-notes" className="textarea" value={f.notes} onChange={set('notes')} /></Field>
      </form>
    </Modal>
  );
}
