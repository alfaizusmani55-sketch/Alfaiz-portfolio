import { useState } from 'react';
import { PenLine, Upload, Pencil, Trash2, Undo2, Search, Database, Info, Users } from 'lucide-react';
import { useApi, useDebounce } from '../lib/hooks.js';
import { useFilters, useRefresh, useToast } from '../lib/app-context.jsx';
import { del } from '../lib/api.js';
import { useActions } from '../components/Actions.jsx';
import { Loading, ErrorBox, Empty, SourceBadge, Tabs, Pagination, Confirm, Callout } from '../components/ui.jsx';
import { PageFilters } from './Dashboard.jsx';
import { fmtMoney, fmtInt, fmtCost, fmtRange, fmtDateTime, SOURCE_LABELS } from '@shared/format.js';

export default function DataEntries() {
  const actions = useActions();
  const [tab, setTab] = useState('records');
  return (
    <>
      <div className="page-head">
        <div><h1>Data entry &amp; import</h1><div className="sub">Every saved row of ad results, where it came from, and whether it is counted</div></div>
        <div className="page-actions">
          <button className="btn" onClick={() => actions.importCsv('leads')}><Users />Import leads CSV</button>
          <button className="btn" onClick={() => actions.importCsv('performance')} data-testid="import-csv"><Upload />Import ad results CSV</button>
          <button className="btn btn-primary" onClick={() => actions.addRecord()} data-testid="add-record"><PenLine />Add ad results</button>
        </div>
      </div>
      <Callout type="info">
        <b>How combining works:</b> for each ad and day only one source is counted. API data wins over CSV, and CSV wins over manual entry. So you can type numbers by hand today and import a CSV later for the same days without counting anything twice. Rows that are not counted are marked below.
      </Callout>
      <div className="mt"><Tabs value={tab} onChange={setTab} tabs={[{ id: 'records', label: 'Ad results', icon: Database }, { id: 'imports', label: 'Import history', icon: Upload }]} /></div>
      {tab === 'records' ? <RecordsTable /> : <ImportHistory />}
    </>
  );
}

function Coverage({ c }) {
  if (!c) return null;
  const by = c.superseded_by.map((s) => SOURCE_LABELS[s]).join(' / ');
  if (c.counted === c.total) return <span className="badge badge-green" title="All days of this entry are counted">Counted</span>;
  if (c.counted === 0) return <span className="badge badge-gray" title={`${by} data is used for these days instead`}>Not counted · {by} used</span>;
  return <span className="badge badge-yellow" title={`${by} data is used for the other days`}>{c.counted} of {c.total} days counted</span>;
}

export function RecordsTable({ clientId: fixedClient }) {
  const f = useFilters();
  const actions = useActions();
  const toast = useToast();
  const { bump } = useRefresh();
  const [source, setSource] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [confirm, setConfirm] = useState(null);
  const dq = useDebounce(q);
  const clientId = fixedClient || f.clientId || undefined;
  const { data, error, loading, reload } = useApi('/records', { client_id: clientId, source: source || undefined, from: f.range.from, to: f.range.to, q: dq || undefined, page, limit: 50 });

  return (
    <>
      <div className="filters">
        <div className="search" style={{ maxWidth: 280 }}>
          <Search className="icon" />
          <input placeholder="Search campaign, ad set or ad…" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} aria-label="Search entries" />
        </div>
        <select className="select" value={source} onChange={(e) => { setSource(e.target.value); setPage(1); }} aria-label="Source">
          <option value="">All sources</option><option value="manual">Manual</option><option value="csv">CSV</option><option value="api">API</option><option value="demo">Meta demo</option>
        </select>
        <span className="small muted">Showing entries that overlap {fmtRange(f.range.from, f.range.to)}</span>
      </div>
      <ErrorBox error={error} onRetry={reload} />
      {loading && !data && <Loading />}
      {data && (
        <div className="card">
          {!data.records.length ? (
            <Empty icon={Database} title="No entries for these filters" action={<button className="btn btn-primary" onClick={() => actions.addRecord({ clientId })}><PenLine />Add ad results</button>}>
              Choose a longer date range, or add data by hand or by CSV.
            </Empty>
          ) : (
            <div className="table-wrap">
              <table className="table stack-mobile" data-testid="records-table">
                <thead>
                  <tr>
                    <th>Dates</th>{!clientId && <th>Client</th>}<th>Campaign › Ad set › Ad</th>
                    <th className="num">Spend</th><th className="num">Impr.</th><th className="num">Clicks</th><th className="num">Leads</th><th className="num">CPL</th>
                    <th>Source</th><th>Counted?</th><th />
                  </tr>
                </thead>
                <tbody>
                  {data.records.map((r) => (
                    <tr key={r.id} data-source={r.source}>
                      <td className="primary nowrap" data-label="Dates">{fmtRange(r.date_start, r.date_end)}</td>
                      {!clientId && <td data-label="Client">{r.client_name}</td>}
                      <td data-label="Campaign"><div>{r.campaign_name}</div><div className="small muted">{r.adset_name} › {r.ad_name}</div></td>
                      <td className="num" data-label="Spend">{fmtMoney(r.spend, 2)}</td>
                      <td className="num" data-label="Impressions">{fmtInt(r.impressions)}</td>
                      <td className="num" data-label="Clicks">{fmtInt(r.clicks)}</td>
                      <td className="num" data-label="Leads">{fmtInt(r.leads)}</td>
                      <td className="num" data-label="CPL">{fmtCost(r.cpl)}</td>
                      <td data-label="Source"><SourceBadge source={r.source} demo={r.is_demo} /></td>
                      <td data-label="Counted?"><Coverage c={r.coverage} /></td>
                      <td className="actions nowrap">
                        {r.source === 'manual' && <button className="btn btn-ghost btn-sm icon-btn" onClick={() => actions.editRecord(r)} aria-label="Edit entry" title="Edit"><Pencil /></button>}
                        <button className="btn btn-ghost btn-sm icon-btn" onClick={() => setConfirm(r)} aria-label="Delete entry" title="Delete"><Trash2 /></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} label="entries" />
        </div>
      )}
      {confirm && (
        <Confirm
          title="Delete this entry?"
          message={`${confirm.campaign_name} › ${confirm.ad_name}, ${fmtRange(confirm.date_start, confirm.date_end)} (${SOURCE_LABELS[confirm.source]}). Dashboards and reports will update straight away.`}
          onClose={() => setConfirm(null)}
          onConfirm={async () => {
            try { await del(`/records/${confirm.id}`); toast('Entry deleted'); bump(); } catch (e) { toast(e.message, 'error'); }
          }}
        />
      )}
    </>
  );
}

function ImportHistory() {
  const f = useFilters();
  const toast = useToast();
  const { bump } = useRefresh();
  const [confirm, setConfirm] = useState(null);
  const { data, error, loading, reload } = useApi('/imports', { client_id: f.clientId || undefined });
  return (
    <>
      <div className="filters"><PageFilters /></div>
      <ErrorBox error={error} onRetry={reload} />
      {loading && !data && <Loading />}
      {data && (
        <div className="card">
          {!data.imports.length ? <Empty icon={Upload} title="No imports yet">CSV files you import are listed here, and you can undo them.</Empty> : (
            <div className="table-wrap">
              <table className="table stack-mobile">
                <thead><tr><th>When</th><th>Client</th><th>Type</th><th>File</th><th className="num">New</th><th className="num">Updated</th><th className="num">Skipped</th><th className="num">Rows still saved</th><th>By</th><th /></tr></thead>
                <tbody>
                  {data.imports.map((i) => (
                    <tr key={i.id}>
                      <td className="primary nowrap" data-label="When">{fmtDateTime(i.created_at)}</td>
                      <td data-label="Client">{i.client_name}</td>
                      <td data-label="Type">{i.kind === 'leads' ? 'Leads' : 'Ad results'}</td>
                      <td data-label="File" className="ellipsis" style={{ maxWidth: 220 }}>{i.filename || '-'}</td>
                      <td className="num" data-label="New">{fmtInt(i.rows_created)}</td>
                      <td className="num" data-label="Updated">{fmtInt(i.rows_updated)}</td>
                      <td className="num" data-label="Skipped">{fmtInt(i.rows_skipped)}</td>
                      <td className="num" data-label="Rows still saved">{fmtInt(i.live_rows)}</td>
                      <td data-label="By">{i.created_by_name || '-'}</td>
                      <td className="actions"><button className="btn btn-sm btn-danger" onClick={() => setConfirm(i)}><Undo2 />Undo</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
      <p className="small muted row" style={{ marginTop: 10 }}><Info style={{ width: 14, height: 14 }} />Undo removes every row this import saved or last updated. Leads that came from the file are deleted too.</p>
      {confirm && (
        <Confirm
          title="Undo this import?"
          confirmLabel="Undo import"
          message={`This removes ${fmtInt(confirm.live_rows)} row(s) imported from “${confirm.filename || 'the file'}” for ${confirm.client_name}.`}
          onClose={() => setConfirm(null)}
          onConfirm={async () => {
            try { const r = await del(`/imports/${confirm.id}`); toast(`Import undone: ${r.removed} row(s) removed`); bump(); } catch (e) { toast(e.message, 'error'); }
          }}
        />
      )}
    </>
  );
}
