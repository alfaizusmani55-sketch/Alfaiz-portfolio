import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, Search, MapPin, AlertTriangle, Building2 } from 'lucide-react';
import { useApi, useDebounce } from '../lib/hooks.js';
import { useAuth } from '../lib/app-context.jsx';
import { useActions } from '../components/Actions.jsx';
import { Loading, ErrorBox, Empty, Segmented, Avatar, StatusBadge } from '../components/ui.jsx';
import { fmtMoney, fmtInt, fmtCost, fmtPct } from '@shared/format.js';

export function BudgetMeter({ pct }) {
  if (pct === null || pct === undefined) return <div className="small muted">No monthly budget set</div>;
  const cls = pct >= 100 ? 'crit' : pct >= 80 ? 'warn' : '';
  return <div className={`meter ${cls}`} title={`${fmtPct(pct, 0)} of monthly budget used`}><div style={{ width: `${Math.min(100, pct)}%` }} /></div>;
}

export function CplVsTarget({ cpl, target }) {
  if (cpl === null || cpl === undefined) return <span>-</span>;
  const over = target > 0 && cpl > target;
  return <span className={over ? 'text-crit' : ''} title={target ? `Target ${fmtCost(target)}` : 'No target set'}>{fmtCost(cpl)}</span>;
}

export default function Clients() {
  const auth = useAuth();
  const actions = useActions();
  const [status, setStatus] = useState('active');
  const [q, setQ] = useState('');
  const dq = useDebounce(q);
  const { data, error, loading, reload } = useApi('/clients', { status, q: dq || undefined });

  return (
    <>
      <div className="page-head">
        <div><h1>Clients</h1><div className="sub">Businesses you run Meta ads for. Spend and leads are for this month so far.</div></div>
        <div className="page-actions">{auth.isAdmin && <button className="btn btn-primary" onClick={actions.newClient} data-testid="add-client"><Plus />New client</button>}</div>
      </div>
      <div className="filters">
        <div className="search" style={{ maxWidth: 320 }}>
          <Search className="icon" />
          <input placeholder="Search name, city, industry…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search clients" />
        </div>
        <Segmented label="Status" value={status} onChange={setStatus} options={[{ id: 'active', label: 'Active' }, { id: 'archived', label: 'Archived' }, { id: 'all', label: 'All' }]} />
      </div>
      <ErrorBox error={error} onRetry={reload} />
      {loading && !data && <Loading />}
      {data && !data.clients.length && (
        <div className="card"><Empty icon={Building2} title={status === 'archived' ? 'No archived clients' : 'No clients yet'} action={auth.isAdmin && status !== 'archived' && <button className="btn btn-primary" onClick={actions.newClient}><Plus />Add your first client</button>}>
          {auth.isAdmin ? 'Add a client to start tracking their ads and leads.' : 'No clients are assigned to you yet. Ask an admin to assign you.'}
        </Empty></div>
      )}
      <div className="client-grid" data-testid="client-list">
        {data?.clients.map((c) => (
          <Link key={c.id} to={`/clients/${c.id}`} className="card client-card">
            <div className="spread" style={{ alignItems: 'flex-start' }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 750, fontSize: 15.5 }} className="ellipsis">{c.business_name}</div>
                <div className="small muted row" style={{ gap: 4 }}>{c.industry || 'No industry'}{c.city && <><span>·</span><MapPin style={{ width: 12, height: 12 }} />{c.city}</>}</div>
              </div>
              <div className="row">
                {c.status === 'archived' && <StatusBadge status="archived" />}
                {c.open_alerts > 0 && <span className="badge badge-red" title="Open alerts"><AlertTriangle />{c.open_alerts}</span>}
              </div>
            </div>
            <div className="stat-mini">
              <div><div className="l">Spend (MTD)</div><div className="v">{fmtMoney(c.mtd.spend)}</div></div>
              <div><div className="l">Leads</div><div className="v">{fmtInt(c.mtd.leads)}</div></div>
              <div><div className="l">CPL</div><div className="v"><CplVsTarget cpl={c.mtd.cpl} target={c.target_cpl} /></div><div className="small muted">target {c.target_cpl ? fmtCost(c.target_cpl) : '-'}</div></div>
            </div>
            <div>
              <div className="spread small" style={{ marginBottom: 5 }}>
                <span className="muted">Budget used</span>
                <span><b>{c.mtd.budget_used_pct === null ? '-' : fmtPct(c.mtd.budget_used_pct, 0)}</b> <span className="muted">of {fmtMoney(c.monthly_budget)}</span></span>
              </div>
              <BudgetMeter pct={c.mtd.budget_used_pct} />
            </div>
            <div className="spread small">
              <span className="muted">{c.contact_person || '-'}</span>
              <span className="row" style={{ gap: 3 }}>{c.team.slice(0, 3).map((u) => <Avatar key={u.id} name={u.name} size="sm" />)}{!c.team.length && <span className="muted">No team assigned</span>}</span>
            </div>
          </Link>
        ))}
      </div>
    </>
  );
}
