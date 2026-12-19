// The body of a client report, shared by the in-app view and the public share link.
import { Trophy, TrendingDown, Image as ImageIcon } from 'lucide-react';
import { Kpi, StageBadge, DemoNote } from './ui.jsx';
import { ChartCard, DailySpendLeads } from './Charts.jsx';
import { fmtMoney, fmtInt, fmtCost, fmtPct, fmtRoas, STAGES } from '@shared/format.js';

function AdBox({ ad, kind }) {
  if (!ad) return null;
  const best = kind === 'best';
  return (
    <div className="ad-highlight">
      <div className="thumb">
        {ad.thumbnail ? (ad.thumbnail.type === 'video' ? <video src={ad.thumbnail.url} muted controls preload="metadata" /> : <img src={ad.thumbnail.url} alt="" />) : <ImageIcon />}
      </div>
      <div className="grow" style={{ minWidth: 0 }}>
        <div className={`small ${best ? 'text-good' : 'text-crit'}`} style={{ fontWeight: 750, display: 'flex', alignItems: 'center', gap: 4 }}>
          {best ? <Trophy style={{ width: 14, height: 14 }} /> : <TrendingDown style={{ width: 14, height: 14 }} />}{best ? 'Best ad (lowest cost per lead)' : 'Needs work (highest cost per lead)'}
        </div>
        <div style={{ fontWeight: 750 }} className="ellipsis">{ad.name}</div>
        <div className="small muted ellipsis">{ad.campaign_name}</div>
        <div className="row-wrap small" style={{ gap: 12, marginTop: 4 }}><span>CPL <b>{fmtCost(ad.cpl)}</b></span><span>Leads <b>{fmtInt(ad.leads)}</b></span><span>Spend <b>{fmtMoney(ad.spend)}</b></span></div>
      </div>
    </div>
  );
}

export default function ReportBody({ data }) {
  const t = data.totals;
  const c = data.changes;
  const p = data.leadsPipeline;
  return (
    <div className="stack" data-testid="report-body">
      {data.hasDemoData && <DemoNote>This report includes Meta demo data: sample numbers, not real ad results. It cannot be emailed to the client.</DemoNote>}
      <div className="kpi-row kpi-row-4">
        <Kpi label="Ad spend" value={fmtMoney(t.spend)} delta={c.spend} metric="spend" />
        <Kpi label="Leads" value={fmtInt(t.leads)} delta={c.leads} metric="leads" />
        <Kpi label="Cost per lead" value={fmtCost(t.cpl)} delta={c.cpl} metric="cpl" />
        <Kpi label="Click-through rate" value={fmtPct(t.ctr)} delta={c.ctr} metric="ctr" />
      </div>
      <div className="summary-box" data-testid="report-summary">
        <div className="small" style={{ fontWeight: 750, color: 'var(--brand-700)', marginBottom: 4 }}>Summary · compared with {data.previousPeriod.label}</div>
        {data.summary}
      </div>
      <ChartCard title="Daily spend and leads" sub={data.period.label}>
        {(view) => <DailySpendLeads data={data.daily} view={view} height={140} />}
      </ChartCard>
      {(data.best || data.worst) && <div className="grid-2"><AdBox ad={data.best} kind="best" /><AdBox ad={data.worst} kind="worst" /></div>}
      <div className="card">
        <div className="card-head" style={{ paddingBottom: 12 }}><h3>Campaigns</h3></div>
        {!data.campaigns.length ? <div className="card-body muted small">No campaign data in this period.</div> : (
          <div className="table-wrap">
            <table className="table stack-mobile">
              <thead><tr><th>Campaign</th><th className="num">Spend</th><th className="num">Impr.</th><th className="num">Clicks</th><th className="num">CTR</th><th className="num">Leads</th><th className="num">CPL</th><th className="num">ROAS</th></tr></thead>
              <tbody>
                {data.campaigns.map((x) => (
                  <tr key={x.id}>
                    <td className="primary" data-label="Campaign">{x.name}{x.objective && <div className="small muted" style={{ fontWeight: 500 }}>{x.objective}</div>}</td>
                    <td className="num" data-label="Spend">{fmtMoney(x.spend)}</td>
                    <td className="num" data-label="Impressions">{fmtInt(x.impressions)}</td>
                    <td className="num" data-label="Clicks">{fmtInt(x.clicks)}</td>
                    <td className="num" data-label="CTR">{fmtPct(x.ctr)}</td>
                    <td className="num" data-label="Leads">{fmtInt(x.leads)}</td>
                    <td className="num" data-label="CPL">{fmtCost(x.cpl)}</td>
                    <td className="num" data-label="ROAS">{fmtRoas(x.roas)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="hide-mobile">
                <tr><td>Total</td><td className="num">{fmtMoney(t.spend)}</td><td className="num">{fmtInt(t.impressions)}</td><td className="num">{fmtInt(t.clicks)}</td><td className="num">{fmtPct(t.ctr)}</td><td className="num">{fmtInt(t.leads)}</td><td className="num">{fmtCost(t.cpl)}</td><td className="num">{fmtRoas(t.roas)}</td></tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
      <div className="card card-pad">
        <div className="spread" style={{ marginBottom: 10 }}><h3>Leads follow-up</h3><span className="small muted">{fmtInt(p.total)} leads in the CRM · {fmtPct(p.conversionRate, 1)} became customers</span></div>
        <div className="pipeline">
          {STAGES.map((s) => (
            <div key={s.id} className="pipeline-step"><StageBadge stage={s.id} /><b>{fmtInt(p.byStage[s.id])}</b></div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function ReportHeader({ data, children }) {
  return (
    <div className="report-header">
      <div className="row" style={{ gap: 16 }}>
        <img src="/logo-light.svg" alt="Alfaiz" />
        <div style={{ borderLeft: '1px solid var(--border)', paddingLeft: 16 }}>
          <div style={{ fontWeight: 750, fontSize: 17 }}>{data.client.business_name}</div>
          <div className="small muted">{data.periodType === 'weekly' ? 'Weekly' : data.periodType === 'monthly' ? 'Monthly' : 'Custom'} Meta ads report · {data.period.label}</div>
        </div>
      </div>
      {children}
    </div>
  );
}
