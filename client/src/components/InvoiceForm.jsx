import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Modal, Field, ErrorBox, Loading } from './ui.jsx';
import { ClientSelect } from './Actions.jsx';
import { get, post, patch } from '../lib/api.js';
import { useFilters, useRefresh, useToast } from '../lib/app-context.jsx';
import { computeInvoiceTotals } from '@shared/billing.js';
import { fmtCost } from '@shared/format.js';

export default function InvoiceForm({ clientId: initialClient, invoice, onClose }) {
  const filters = useFilters();
  const { bump } = useRefresh();
  const toast = useToast();
  const editing = Boolean(invoice);
  const [clientId, setClientId] = useState(String(invoice?.client_id || initialClient || filters.clientId || ''));
  const [f, setF] = useState(() => (invoice ? {
    issue_date: invoice.issue_date, due_date: invoice.due_date, period_start: invoice.period_start || '', period_end: invoice.period_end || '',
    items: invoice.items.map((i) => ({ ...i })), gst_rate: invoice.gst_rate, gst_type: invoice.gst_type, notes: invoice.notes || '', status: invoice.status,
  } : null));
  const [suggestion, setSuggestion] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  // For a new invoice, fill in the suggested fee for this month whenever the client changes
  useEffect(() => {
    if (editing || !clientId) return;
    let off = false;
    setLoading(true);
    get('/invoices/suggest', { client_id: clientId })
      .then((s) => {
        if (off) return;
        setSuggestion(s);
        setF({ issue_date: s.issue_date, due_date: s.due_date, period_start: s.period_start, period_end: s.period_end, items: s.items, gst_rate: s.gst_rate, gst_type: s.gst_type, notes: '', status: 'unpaid' });
      })
      .catch((e) => !off && setError(e))
      .finally(() => !off && setLoading(false));
    return () => { off = true; };
  }, [clientId, editing]);

  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));
  const setItem = (i, k, v) => setF((s) => ({ ...s, items: s.items.map((it, j) => (j === i ? { ...it, [k]: v } : it)) }));
  const totals = f ? computeInvoiceTotals(f.items, f.gst_rate, f.gst_type) : null;

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const body = { ...f, client_id: Number(clientId), gst_rate: Number(f.gst_rate), items: f.items.map((i) => ({ description: i.description, amount: Number(i.amount) || 0 })), period_start: f.period_start || null, period_end: f.period_end || null };
    try {
      if (editing) await patch(`/invoices/${invoice.id}`, body);
      else await post('/invoices', body);
      toast(editing ? 'Invoice updated' : 'Invoice created');
      bump();
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={editing ? `Edit invoice ${invoice.number}` : 'New invoice'} onClose={onClose} size="wide" footer={(
      <>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" type="submit" form="invoice-form" disabled={busy || !f} data-testid="save-invoice">{busy ? 'Saving…' : editing ? 'Save changes' : 'Create invoice'}</button>
      </>
    )}>
      <form id="invoice-form" onSubmit={save} className="stack">
        <ErrorBox error={error} />
        <Field label="Client *" htmlFor="if-client"><ClientSelect id="if-client" value={clientId} onChange={setClientId} disabled={editing} /></Field>
        {loading && <Loading />}
        {f && !loading && (
          <>
            {suggestion?.fee && !editing && <div className="small muted">Suggested from the client’s fee settings: {suggestion.fee.description}. You can change anything below.</div>}
            <div className="form-grid">
              <Field label="Invoice date" htmlFor="if-issue"><input id="if-issue" className="input" type="date" required value={f.issue_date} onChange={set('issue_date')} /></Field>
              <Field label="Due date" htmlFor="if-due"><input id="if-due" className="input" type="date" required value={f.due_date} min={f.issue_date} onChange={set('due_date')} /></Field>
              <Field label="Service period from" htmlFor="if-ps"><input id="if-ps" className="input" type="date" value={f.period_start} onChange={set('period_start')} /></Field>
              <Field label="Service period to" htmlFor="if-pe"><input id="if-pe" className="input" type="date" value={f.period_end} min={f.period_start} onChange={set('period_end')} /></Field>
            </div>
            <div>
              <div className="form-section">Items</div>
              <div className="stack" style={{ gap: 8 }}>
                {f.items.map((it, i) => (
                  <div key={i} className="row invoice-item">
                    <input className="input grow" placeholder="Description" required value={it.description} aria-label="Item description" onChange={(e) => setItem(i, 'description', e.target.value)} />
                    <input className="input num" style={{ width: 140 }} type="number" min="0" step="0.01" required value={it.amount} aria-label="Item amount" onChange={(e) => setItem(i, 'amount', e.target.value)} />
                    <button type="button" className="btn btn-ghost icon-btn" aria-label="Remove item" disabled={f.items.length === 1} onClick={() => setF((s) => ({ ...s, items: s.items.filter((_, j) => j !== i) }))}><Trash2 /></button>
                  </div>
                ))}
                <div><button type="button" className="btn btn-sm" onClick={() => setF((s) => ({ ...s, items: [...s.items, { description: '', amount: '' }] }))}><Plus />Add item</button></div>
              </div>
            </div>
            <div className="form-grid">
              <Field label="GST type" htmlFor="if-gtype" help="Same state as the agency: CGST + SGST. Other state: IGST.">
                <select id="if-gtype" className="select" value={f.gst_type} onChange={set('gst_type')}>
                  <option value="cgst_sgst">CGST + SGST (same state)</option>
                  <option value="igst">IGST (other state)</option>
                  <option value="none">No GST</option>
                </select>
              </Field>
              <Field label="GST rate (%)" htmlFor="if-grate"><input id="if-grate" className="input" type="number" min="0" max="28" step="0.01" value={f.gst_rate} disabled={f.gst_type === 'none'} onChange={set('gst_rate')} /></Field>
            </div>
            <div className="totals-box">
              <div><span>Subtotal</span><b>{fmtCost(totals.subtotal)}</b></div>
              {f.gst_type === 'cgst_sgst' && <><div><span>CGST {totals.gst_rate / 2}%</span><b>{fmtCost(totals.cgst)}</b></div><div><span>SGST {totals.gst_rate / 2}%</span><b>{fmtCost(totals.sgst)}</b></div></>}
              {f.gst_type === 'igst' && <div><span>IGST {totals.gst_rate}%</span><b>{fmtCost(totals.igst)}</b></div>}
              <div className="total"><span>Total</span><b data-testid="invoice-total">{fmtCost(totals.total)}</b></div>
            </div>
            <div className="form-grid">
              <Field label="Status" htmlFor="if-status">
                <select id="if-status" className="select" value={f.status} onChange={set('status')}>
                  <option value="unpaid">Unpaid</option>
                  <option value="paid">Paid</option>
                </select>
              </Field>
              <Field label="Notes on invoice" htmlFor="if-notes"><input id="if-notes" className="input" value={f.notes} onChange={set('notes')} placeholder="Optional, e.g. bank details" /></Field>
            </div>
          </>
        )}
      </form>
    </Modal>
  );
}
