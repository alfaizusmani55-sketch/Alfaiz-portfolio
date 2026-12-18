// Opens the "+ New" forms from anywhere in the app.
import { createContext, useContext, useState } from 'react';
import ClientForm from './ClientForm.jsx';
import RecordForm from './RecordForm.jsx';
import ImportWizard from './ImportWizard.jsx';
import LeadForm from './LeadForm.jsx';
import ReportForm from './ReportForm.jsx';
import InvoiceForm from './InvoiceForm.jsx';
import { useApi } from '../lib/hooks.js';
import { useAuth } from '../lib/app-context.jsx';

const ActionsCtx = createContext(null);
export const useActions = () => useContext(ActionsCtx);

export function ActionsProvider({ children }) {
  const [modal, setModal] = useState(null);
  const close = () => setModal(null);
  const value = {
    newClient: () => setModal({ type: 'client' }),
    editClient: (client) => setModal({ type: 'client', client }),
    addRecord: (opts = {}) => setModal({ type: 'record', ...opts }),
    editRecord: (record) => setModal({ type: 'record', record }),
    importCsv: (kind = 'performance', clientId) => setModal({ type: 'import', kind, clientId }),
    newLead: (opts = {}) => setModal({ type: 'lead', ...opts }),
    newReport: (opts = {}) => setModal({ type: 'report', ...opts }),
    newInvoice: (opts = {}) => setModal({ type: 'invoice', ...opts }),
    editInvoice: (invoice) => setModal({ type: 'invoice', invoice }),
  };
  return (
    <ActionsCtx.Provider value={value}>
      {children}
      {modal?.type === 'client' && <ClientForm client={modal.client} onClose={close} />}
      {modal?.type === 'record' && <RecordForm record={modal.record} clientId={modal.clientId} onClose={close} />}
      {modal?.type === 'import' && <ImportWizard kind={modal.kind} clientId={modal.clientId} onClose={close} />}
      {modal?.type === 'lead' && <LeadForm clientId={modal.clientId} onClose={close} />}
      {modal?.type === 'report' && <ReportForm clientId={modal.clientId} onClose={close} />}
      {modal?.type === 'invoice' && <InvoiceForm clientId={modal.clientId} invoice={modal.invoice} onClose={close} />}
    </ActionsCtx.Provider>
  );
}

/** All clients the current user can see (for dropdowns). */
export function useClients({ includeArchived = false } = {}) {
  const auth = useAuth();
  const { data } = useApi(auth?.user ? '/clients' : null, { status: includeArchived ? 'all' : 'active' });
  return data?.clients || [];
}

export function ClientSelect({ value, onChange, allowAll = false, allLabel = 'All clients', className = 'select', includeArchived = false, id, disabled }) {
  const clients = useClients({ includeArchived });
  return (
    <select id={id} className={className} value={value || ''} onChange={(e) => onChange(e.target.value)} aria-label="Client" disabled={disabled} data-testid="client-select">
      {allowAll ? <option value="">{allLabel}</option> : <option value="" disabled>Choose a client…</option>}
      {clients.map((c) => <option key={c.id} value={c.id}>{c.business_name}{c.status === 'archived' ? ' (archived)' : ''}</option>)}
    </select>
  );
}
