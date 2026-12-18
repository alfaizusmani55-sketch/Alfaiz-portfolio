import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Download, Mail, Pencil, Trash2, CheckCircle2, Undo2, Receipt, MoreHorizontal } from 'lucide-react';
import { useApi } from '../lib/hooks.js';
import { useAuth, useFilters, useRefresh, useToast } from '../lib/app-context.jsx';
import { download, post, del } from '../lib/api.js';
import { useActions, ClientSelect } from '../components/Actions.jsx';
import { Loading, ErrorBox, Empty, Segmented, StatusBadge, Menu, Confirm, Modal, Field, Callout, Kpi } from '../components/ui.jsx';
import { fmtMoney, fmtCost, fmtDate, fmtRange } from '@shared/format.js';

export default function Billing() {
  const f = useFilters();
  const actions = useActions();
  return (
    <>
      <div className="page-head">
        <div><h1>Billing</h1><div className="sub">Agency fees, GST invoices and payments</div></div>
        <div className="page-actions">
          <ClientSelect className="select select-sm" value={f.clientId} onChange={f.setClientId} allowAll />
          <button className="btn btn-primary" onClick={() => actions.newInvoice({ clientId: f.clientId })} data-testid="new-invoice"><Plus />New invoice</button>
        </div>
      </div>
      {!f.clientId && <FeeOverview />}
      <InvoicesList clientId={f.clientId || undefined} />
    </>
  );
}

function FeeOverview() {
  const actions = useActions();
  const { data } = useApi('/billing/overview');
  if (!data?.clients.length) return null;
  return (
    <div className="card mb">
      <div className="card-head" style={{ paddingBottom: 12 }}><div><h3>Agency fee by client</h3><div className="sub">Set the fee on each client (fixed per month or % of ad spend)</div></div></div>
      <div className="table-wrap">
        <table className="table stack-mobile">
          <thead><tr><th>Client</th><th>Fee</th><th className="num">Billed</th><th className="num">Paid</th><th className="num">Outstanding</th><th>Last billed period</th><th /></tr></thead>
          <tbody>
            {data.clients.map((c) => (
              <tr key={c.id}>
                <td className="primary" data-label="Client"><Link to={`/clients/${c.id}?tab=billing`}>{c.business_name}</Link></td>
                <td data-label="Fee">{c.fee_type === 'percent' ? `${c.agency_fee}% of spend` : `${fmtMoney(c.agency_fee)} / month`}</td>
                <td className="num" data-label="Billed">{fmtMoney(c.billed)}</td>
                <td className="num" data-label="Paid">{fmtMoney(c.paid)}</td>
                <td className="num" data-label="Outstanding">{c.outstanding > 0 ? <b className="text-crit">{fmtMoney(c.outstanding)}</b> : fmtMoney(0)}</td>
                <td data-label="Last billed">{c.last_period ? fmtDate(c.last_period) : '-'}</td>
                <td className="actions"><button className="btn btn-sm" onClick={() => actions.newInvoice({ clientId: String(c.id) })}><Plus />Invoice</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function InvoicesList({ clientId }) {
  const auth = useAuth();
  const toast = useToast();
  const { bump } = useRefresh();
  const actions = useActions();
  const [status, setStatus] = useState('all');
  const [confirm, setConfirm] = useState(null);
  const [emailInv, setEmailInv] = useState(null);
  const { data, error, loading, reload } = useApi('/invoices', { client_id: clientId, status: status === 'all' ? undefined : status });

  async function setPaid(inv, paid) {
    try { await post(`/invoices/${inv.id}/status`, { status: paid ? 'paid' : 'unpaid' }); toast(paid ? `${inv.number} marked as paid` : `${inv.number} marked as unpaid`); bump(); } catch (e) { toast(e.message, 'error'); }
  }
  if (!auth.isAdmin) return null;
  const s = data?.summary;

  return (
    <>
      {s && (
        <div className="kpi-row kpi-row-4">
          <Kpi label="Total billed" value={fmtMoney(s.billed)} hint={`${s.count} invoice${s.count === 1 ? '' : 's'}`} />
          <Kpi label="Paid" value={fmtMoney(s.paid)} />
          <Kpi label="Outstanding" value={fmtMoney(s.outstanding)} />
          <Kpi label="Overdue" value={fmtMoney(s.overdue)} hint="Unpaid after the due date" />
        </div>
      )}
      <div className="filters">
        <Segmented label="Invoice status" value={status} onChange={setStatus} options={[{ id: 'all', label: 'All' }, { id: 'unpaid', label: 'Unpaid' }, { id: 'paid', label: 'Paid' }]} />
      </div>
      <ErrorBox error={error} onRetry={reload} />
      {loading && !data && <Loading />}
      {data && (
        <div className="card">
          {!data.invoices.length ? (
            <Empty icon={Receipt} title="No invoices" action={<button className="btn btn-primary" onClick={() => actions.newInvoice({ clientId })}><Plus />New invoice</button>}>Create an invoice for the agency fee. GST is added automatically.</Empty>
          ) : (
            <div className="table-wrap">
              <table className="table stack-mobile" data-testid="invoice-table">
                <thead><tr><th>Invoice</th>{!clientId && <th>Client</th>}<th>Date</th><th>Service period</th><th className="num">Amount</th><th className="num">GST</th><th className="num">Total</th><th>Status</th><th /></tr></thead>
                <tbody>
                  {data.invoices.map((i) => (
                    <tr key={i.id} data-status={i.status}>
                      <td className="primary nowrap" data-label="Invoice">{i.number}</td>
                      {!clientId && <td data-label="Client">{i.client_name}</td>}
                      <td data-label="Date" className="nowrap">{fmtDate(i.issue_date)}<div className="small muted">Due {fmtDate(i.due_date)}</div></td>
                      <td data-label="Period">{i.period_start ? fmtRange(i.period_start, i.period_end) : '-'}</td>
                      <td className="num" data-label="Amount">{fmtCost(i.subtotal)}</td>
                      <td className="num" data-label="GST">{fmtCost(i.gst_amount)}<div className="small muted">{i.gst_type === 'igst' ? `IGST ${i.gst_rate}%` : i.gst_type === 'none' ? 'No GST' : `CGST+SGST ${i.gst_rate}%`}</div></td>
                      <td className="num" data-label="Total"><b>{fmtCost(i.total)}</b></td>
                      <td data-label="Status" className="nowrap"><StatusBadge status={i.overdue ? 'overdue' : i.status} />{i.paid_at && <div className="small muted">{fmtDate(i.paid_at.slice(0, 10))}</div>}</td>
                      <td className="actions nowrap">
                        {i.status === 'unpaid'
                          ? <button className="btn btn-sm" onClick={() => setPaid(i, true)} data-testid="mark-paid"><CheckCircle2 />Mark paid</button>
                          : <button className="btn btn-sm btn-ghost" onClick={() => setPaid(i, false)}><Undo2 />Unpaid</button>}
                        <Menu button={({ toggle }) => <button className="btn btn-ghost btn-sm icon-btn" onClick={toggle} aria-label={`More actions for ${i.number}`}><MoreHorizontal /></button>}>
                          {(close) => (
                            <>
                              <button className="menu-item" onClick={() => { close(); download(`/invoices/${i.id}/pdf`, `${i.number}.pdf`).catch((e) => toast(e.message, 'error')); }}><Download />Download PDF</button>
                              <button className="menu-item" onClick={() => { close(); setEmailInv(i); }}><Mail />Email to client</button>
                              <button className="menu-item" onClick={() => { close(); actions.editInvoice(i); }}><Pencil />Edit</button>
                              <div className="menu-sep" />
                              <button className="menu-item" onClick={() => { close(); setConfirm(i); }}><Trash2 />Delete</button>
                            </>
                          )}
                        </Menu>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      {confirm && (
        <Confirm title={`Delete invoice ${confirm.number}?`} message="This cannot be undone. Consider marking it unpaid or editing it instead." onClose={() => setConfirm(null)}
          onConfirm={async () => { try { await del(`/invoices/${confirm.id}`); toast('Invoice deleted'); bump(); } catch (e) { toast(e.message, 'error'); } }} />
      )}
      {emailInv && <EmailInvoice invoice={emailInv} onClose={() => setEmailInv(null)} />}
    </>
  );
}

function EmailInvoice({ invoice, onClose }) {
  const auth = useAuth();
  const toast = useToast();
  const { bump } = useRefresh();
  const [to, setTo] = useState(invoice.client_email || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function send(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await post(`/invoices/${invoice.id}/email`, { to });
      toast(r.status === 'outbox' ? 'Saved to the email outbox (SMTP is not set up yet)' : 'Invoice emailed');
      bump();
      onClose();
    } catch (err) { setError(err); } finally { setBusy(false); }
  }
  return (
    <Modal title={`Email invoice ${invoice.number}`} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" form="inv-email" disabled={busy || !to.trim()}><Mail />{busy ? 'Sending…' : 'Send'}</button></>}>
      <form id="inv-email" onSubmit={send} className="stack">
        <ErrorBox error={error} />
        {!auth.app?.features?.smtp && <Callout type="warn">SMTP is not set up, so the email will be saved in Settings → Email outbox.</Callout>}
        <Field label="To" htmlFor="ie-to"><input id="ie-to" className="input" value={to} onChange={(e) => setTo(e.target.value)} required /></Field>
        <div className="small muted">The invoice PDF ({fmtCost(invoice.total)}) is attached.</div>
      </form>
    </Modal>
  );
}
