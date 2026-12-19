import { Link, useNavigate } from 'react-router-dom';
import { Wallet, Users, Target, Megaphone, Building2, AlertTriangle, AlertOctagon, CalendarClock, ArrowRight, PenLine, Upload, Percent } from 'lucide-react';
import { useApi } from '../lib/hooks.js';
import { useAuth, useFilters } from '../lib/app-context.jsx';
import { Kpi, Loading, ErrorBox, DateRangePicker, Empty, StageBadge, SourceBadge, DemoNote } from '../components/ui.jsx';
import { ChartCard, DailySpendLeads, RankedBars, RankedTable } from '../components/Charts.jsx';
import { ClientSelect, useActions } from '../components/Actions.jsx';
import { fmtMoney, fmtInt, fmtCost, fmtRange, fmtDateTime, fmtPct } from '@shared/format.js';
import { safeDiv } from '@shared/metrics.js';

export function PageFilters({ showClient = true }) {
  const auth = useAuth();
  const f = useFilters();
  return (
    <div className="page-actions">
      {showClient && auth.isStaff && <ClientSelect className="select select-sm" value={f.clientId} onChange={f.setClientId} allowAll />}
      <DateRangePicker />
    </div>
  );
}

export default function Dashboard() {
  const auth = useAuth();
  const f = useFilters();
  const actions = useActions();
  const navigate = useNavigate();
  const { data, error, loading, reload } = useApi('/dashboard', { from: f.range.from, to: f.range.to, client_id: f.clientId || undefined });

  const title = auth.isClient ? auth.client?.business_name : 'Dashboard';
  const t = data?.totals;
  const noData = data && t.spend === 0 && t.leads === 0 && t.impressions === 0;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{title}</h1>
          <div className="sub">{auth.isClient ? 'Your Meta ads results' : 'All ad results and leads, combined from manual entry, CSV and API'} · {fmtRange(f.range.from, f.range.to)}</div>
        </div>
        <PageFilters />
      </div>
      <ErrorBox error={error} onRetry={reload} />
      {loading && !data && <Loading />}
      {data && (
        <>
          {data.hasDemoData && <DemoNote>This period includes Meta demo data (sample numbers, not real ad results). It disappears when a real Meta access token is added.</DemoNote>}
          <div className="kpi-row" data-testid="kpis">
            <Kpi testId="kpi-spend" label="Ad spend" icon={Wallet} value={fmtMoney(t.spend)} delta={data.changes.spend} metric="spend" />
            <Kpi testId="kpi-leads" label="Leads" icon={Users} value={fmtInt(t.leads)} delta={data.changes.leads} metric="leads" />
            <Kpi testId="kpi-cpl" label="Cost per lead (CPL)" icon={Target} value={fmtCost(t.cpl)} delta={data.changes.cpl} metric="cpl" />
            <Kpi testId="kpi-campaigns" label="Active campaigns" icon={Megaphone} value={fmtInt(t.activeCampaigns)} hint="Campaigns with spend in this period" />
            {auth.isClient
              ? <Kpi testId="kpi-conv" label="Lead → customer" icon={Percent} value={fmtPct(safeDiv(data.crm.converted * 100, data.crm.total))} hint={`${fmtInt(data.crm.converted || 0)} of ${fmtInt(data.crm.total)} leads converted`} />
              : <Kpi testId="kpi-clients" label="Clients" icon={Building2} value={fmtInt(t.clients)} hint={f.clientId ? 'Filtered to one client' : 'Active clients you can see'} />}
          </div>

          {noData && (
            <div className="card card-pad mb">
              <Empty title="No ad results for these dates" action={auth.isStaff && (
                <div className="row-wrap" style={{ justifyContent: 'center' }}>
                  <button className="btn btn-primary" onClick={() => actions.addRecord()}><PenLine />Add ad results</button>
                  <button className="btn" onClick={() => actions.importCsv('performance')}><Upload />Import CSV</button>
                </div>
              )}>Choose a longer date range, or add data by hand or from a CSV export.</Empty>
            </div>
          )}

          <div className="dash-grid">
            <ChartCard title="Daily spend vs leads" sub="Spend and leads share the same dates; hover to compare a day" testId="card-daily">
              {(view) => <DailySpendLeads data={data.daily} view={view} />}
            </ChartCard>
            <div className="stack">
              {auth.isStaff && <AlertsCard alerts={data.alerts} followUpsDue={data.followUpsDue} />}
              <SourceMix mix={data.sourceMix} total={t.spend} />
              {auth.isClient && <RecentLeads leads={data.recentLeads} />}
            </div>
          </div>

          <div className="grid-2 mt">
            {auth.isStaff && (
              <ChartCard title="Top 5 clients by spend" sub={fmtRange(f.range.from, f.range.to)} testId="card-top-clients">
                {(view) => (view === 'chart'
                  ? <RankedBars items={data.topClients} valueKey="spend" format={fmtMoney} emptyText="No spend in this period" renderSub={(c) => `${fmtInt(c.leads)} leads · CPL ${fmtCost(c.cpl)}`} />
                  : <RankedTable items={data.topClients} columns={[{ key: 'name', label: 'Client' }, { key: 'spend', label: 'Spend', num: true, format: fmtMoney }, { key: 'leads', label: 'Leads', num: true, format: fmtInt }, { key: 'cpl', label: 'CPL', num: true, format: fmtCost }]} />)}
              </ChartCard>
            )}
            <ChartCard title="Top 5 campaigns by CPL" sub="Lowest cost per lead first (campaigns with leads)" testId="card-top-campaigns">
              {(view) => (view === 'chart'
                ? <RankedBars items={data.topCampaigns} valueKey="cpl" format={fmtCost} color="#E2681F" emptyText="No campaigns with leads in this period" renderSub={(c) => `${auth.isClient ? '' : `${c.client} · `}${fmtInt(c.leads)} leads`} />
                : <RankedTable items={data.topCampaigns} columns={[{ key: 'name', label: 'Campaign' }, ...(auth.isClient ? [] : [{ key: 'client', label: 'Client' }]), { key: 'cpl', label: 'CPL', num: true, format: fmtCost }, { key: 'leads', label: 'Leads', num: true, format: fmtInt }, { key: 'spend', label: 'Spend', num: true, format: fmtMoney }]} />)}
            </ChartCard>
            {auth.isClient && <div />}
          </div>

          {auth.isStaff && (
            <div className="mt"><RecentLeads leads={data.recentLeads} onOpen={(id) => navigate(`/leads?lead=${id}`)} /></div>
          )}
        </>
      )}
    </>
  );
}

function AlertsCard({ alerts = [], followUpsDue = 0 }) {
  return (
    <div className="card" data-testid="dash-alerts">
      <div className="card-head">
        <h3>Needs attention</h3>
        <Link to="/alerts" className="small">All alerts <ArrowRight style={{ width: 13, height: 13, verticalAlign: -2 }} /></Link>
      </div>
      <div className="card-body stack-sm">
        {followUpsDue > 0 && (
          <Link to="/leads?follow_up=due" className="alert-item warning" style={{ textDecoration: 'none', color: 'inherit' }}>
            <div className="icon"><CalendarClock /></div>
            <div><div style={{ fontWeight: 700 }}>{fmtInt(followUpsDue)} follow-up{followUpsDue === 1 ? '' : 's'} due</div><div className="small muted">Leads to call back today or overdue</div></div>
          </Link>
        )}
        {alerts.map((a) => (
          <Link key={a.id} to="/alerts" className={`alert-item ${a.severity}`} style={{ textDecoration: 'none', color: 'inherit' }}>
            <div className="icon">{a.severity === 'critical' ? <AlertOctagon /> : <AlertTriangle />}</div>
            <div className="grow"><div style={{ fontWeight: 700 }}>{a.title}</div><div className="small muted">{a.client_name} · {a.message}</div></div>
          </Link>
        ))}
        {!alerts.length && !followUpsDue && <div className="muted small">All good: no open alerts and no follow-ups due.</div>}
      </div>
    </div>
  );
}

function SourceMix({ mix = [], total }) {
  const used = mix.filter((m) => m.spend > 0 || m.leads > 0);
  return (
    <div className="card">
      <div className="card-head"><div><h3>Data sources</h3><div className="sub">Where this period’s numbers came from. Overlapping days are counted once.</div></div></div>
      <div className="card-body stack-sm">
        {!used.length && <div className="muted small">No data in this period.</div>}
        {used.map((m) => (
          <div key={m.source} className="spread small">
            <SourceBadge source={m.source} />
            <span className="grow" style={{ padding: '0 10px' }}><div className="meter"><div style={{ width: `${total ? Math.max(2, (m.spend / total) * 100) : 0}%` }} /></div></span>
            <span className="num" style={{ minWidth: 150, textAlign: 'right' }}>{fmtMoney(m.spend)} · {fmtInt(m.leads)} leads</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function RecentLeads({ leads = [], onOpen }) {
  const auth = useAuth();
  return (
    <div className="card">
      <div className="card-head"><h3>Latest leads</h3><Link to="/leads" className="small">All leads <ArrowRight style={{ width: 13, height: 13, verticalAlign: -2 }} /></Link></div>
      {!leads.length ? <div className="card-body muted small">No leads yet.</div> : (
        <div className="table-wrap">
          <table className="table stack-mobile">
            <thead><tr><th>Name</th>{auth.isStaff && <th>Client</th>}<th>Campaign</th><th>Stage</th><th>Received</th></tr></thead>
            <tbody>
              {leads.map((l) => (
                <tr key={l.id} className={onOpen ? 'clickable' : ''} onClick={onOpen ? () => onOpen(l.id) : undefined}>
                  <td className="primary" data-label="Name">{l.name || l.phone || 'Lead'}</td>
                  {auth.isStaff && <td data-label="Client">{l.client_name}</td>}
                  <td data-label="Campaign">{l.campaign_name || '-'}</td>
                  <td data-label="Stage"><StageBadge stage={l.stage} /></td>
                  <td data-label="Received" className="nowrap">{fmtDateTime(l.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
