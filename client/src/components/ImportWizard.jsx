import { useRef, useState } from 'react';
import { UploadCloud, FileText, Download, CheckCircle2 } from 'lucide-react';
import { Modal, Field, ErrorBox, Callout, Segmented, SourceBadge } from './ui.jsx';
import { ClientSelect } from './Actions.jsx';
import { post, download } from '../lib/api.js';
import { useFilters, useRefresh, useToast } from '../lib/app-context.jsx';
import { fmtMoney, fmtInt, fmtRange, fmtDateTime, fmtCost } from '@shared/format.js';

const MAX_BYTES = 10 * 1024 * 1024;

/** Step 1: choose client + file. Step 2: check the matched columns and preview. Step 3: done. */
export default function ImportWizard({ kind: initialKind = 'performance', clientId: initialClient, onClose }) {
  const filters = useFilters();
  const { bump } = useRefresh();
  const toast = useToast();
  const [kind, setKind] = useState(initialKind);
  const [clientId, setClientId] = useState(String(initialClient || filters.clientId || ''));
  const [file, setFile] = useState(null); // { name, content }
  const [preview, setPreview] = useState(null);
  const [mapping, setMapping] = useState(null);
  const [dateOrder, setDateOrder] = useState(null);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const inputRef = useRef(null);

  async function runPreview(next = {}) {
    setBusy(true);
    setError(null);
    try {
      const body = { client_id: Number(clientId), content: next.content ?? file.content, filename: next.name ?? file?.name };
      const m = next.mapping !== undefined ? next.mapping : mapping;
      if (m) body.mapping = m;
      const order = next.dateOrder !== undefined ? next.dateOrder : dateOrder;
      if (order) body.date_order = order;
      const p = await post(`/imports/${kind}/preview`, body);
      setPreview(p);
      setMapping(p.mapping || {});
      if (p.dateOrder) setDateOrder(p.dateOrder);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  function readFile(f) {
    setError(null);
    if (!f) return;
    if (f.size > MAX_BYTES) { setError(new Error('This file is larger than 10 MB. Export a shorter date range and try again.')); return; }
    if (/\.(xlsx|xls|numbers|pdf)$/i.test(f.name)) { setError(new Error('Please upload a CSV file. In Ads Manager choose Export → "CSV", or in Excel use Save As → CSV.')); return; }
    if (!clientId) { setError(new Error('Choose the client first.')); return; }
    const reader = new FileReader();
    reader.onload = () => {
      const next = { name: f.name, content: String(reader.result) };
      setFile(next);
      setMapping(null);
      setDateOrder(null);
      runPreview({ ...next, mapping: null, dateOrder: null });
    };
    reader.onerror = () => setError(new Error('Could not read this file.'));
    reader.readAsText(f);
  }

  async function commit() {
    setBusy(true);
    setError(null);
    try {
      const body = { client_id: Number(clientId), content: file.content, filename: file.name, mapping };
      if (dateOrder) body.date_order = dateOrder;
      const res = await post(`/imports/${kind}/commit`, body);
      setResult(res);
      toast(`Imported ${res.created + res.updated} row(s)`);
      bump();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  function changeMapping(field, value) {
    const m = { ...mapping };
    if (value === '') delete m[field];
    else {
      // A column can only feed one field
      for (const [k, v] of Object.entries(m)) if (v === Number(value)) delete m[k];
      m[field] = Number(value);
    }
    setMapping(m);
    runPreview({ mapping: m });
  }

  const reset = () => { setFile(null); setPreview(null); setMapping(null); setResult(null); setError(null); setDateOrder(null); };
  const step = result ? 3 : preview ? 2 : 1;
  const s = preview?.summary;
  const canCommit = preview?.ok && s?.valid > 0 && !busy;

  const footer = step === 3 ? (
    <><button className="btn" onClick={reset}>Import another file</button><button className="btn btn-primary" onClick={onClose}>Done</button></>
  ) : step === 2 ? (
    <>
      <button className="btn" onClick={reset} disabled={busy}>Choose another file</button>
      <button className="btn btn-primary" onClick={commit} disabled={!canCommit} data-testid="import-commit">
        {busy ? 'Working…' : s?.valid ? `Import ${fmtInt(s.valid)} valid row${s.valid === 1 ? '' : 's'}` : 'Nothing to import'}
      </button>
    </>
  ) : <button className="btn" onClick={onClose}>Cancel</button>;

  return (
    <Modal title="Import CSV" onClose={onClose} size="xwide" footer={footer}>
      <div className="stack">
        <div className="steps">
          {['Upload file', 'Check & preview', 'Saved'].map((t, i) => (
            <div key={t} className={`step ${step === i + 1 ? 'on' : step > i + 1 ? 'done' : ''}`}><span className="n">{step > i + 1 ? '✓' : i + 1}</span>{t}</div>
          ))}
        </div>
        <ErrorBox error={error} />

        {step === 1 && (
          <>
            <div className="form-grid">
              <Field label="What are you importing?" className="full">
                <Segmented label="Import type" value={kind} onChange={(k) => { setKind(k); reset(); }} options={[{ id: 'performance', label: 'Ad results (Ads Manager report)' }, { id: 'leads', label: 'Leads (Lead form export)' }]} />
              </Field>
              <Field label="Client *" className="full" htmlFor="iw-client"><ClientSelect id="iw-client" value={clientId} onChange={setClientId} /></Field>
            </div>
            <div
              className={`dropzone ${drag ? 'drag' : ''}`}
              role="button"
              tabIndex={0}
              onClick={() => inputRef.current?.click()}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') inputRef.current?.click(); }}
              onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => { e.preventDefault(); setDrag(false); readFile(e.dataTransfer.files?.[0]); }}
            >
              <UploadCloud />
              <div><b>{busy ? 'Reading file…' : 'Drop a CSV file here, or click to choose'}</b></div>
              <div className="muted small">Max 10 MB · columns are matched automatically · you see a preview before anything is saved</div>
              <input ref={inputRef} type="file" accept=".csv,text/csv,.txt" hidden data-testid="csv-input" onChange={(e) => { readFile(e.target.files?.[0]); e.target.value = ''; }} />
            </div>
            <Callout type="info">
              {kind === 'performance'
                ? <>In Meta Ads Manager: choose the <b>Ads</b> tab, set the date range, use <b>Breakdown → By time → Day</b>, then <b>Export table data → CSV</b>. Columns like “Campaign name”, “Ad set name”, “Ad name”, “Amount spent”, “Impressions”, “Reach”, “Link clicks” and “Leads” are recognised. Re-importing the same days updates the rows instead of adding them twice.</>
                : <>In Meta: open <b>Leads Center</b> or the Page’s <b>Lead forms</b> and download leads as CSV. Name, phone, email, created time, campaign and ad are recognised; every other column is saved as a form answer. Leads already in the CRM are skipped.</>}
              <div style={{ marginTop: 8 }}>
                <button type="button" className="btn btn-sm" onClick={() => download(`/imports/templates/${kind}.csv`, `alfaiz-${kind}-template.csv`)}><Download />Download a sample template</button>
              </div>
            </Callout>
          </>
        )}

        {step === 2 && preview && (
          <>
            <div className="row-wrap" style={{ gap: 10 }}>
              <FileText className="muted" /><b>{file?.name}</b><SourceBadge source="csv" />
              {busy && <span className="muted small">Updating preview…</span>}
            </div>
            {preview.fileErrors?.length > 0 && (
              <div className="callout callout-crit" role="alert">
                <div className="grow">
                  <b>This file can’t be imported yet.</b>
                  <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{preview.fileErrors.map((e) => <li key={e}>{e}</li>)}</ul>
                  {preview.headers?.length > 0 && <div className="small" style={{ marginTop: 6 }}>Use the column matching below to pick the right columns.</div>}
                </div>
              </div>
            )}
            {preview.notes?.map((n) => <Callout key={n} type="warn">{n}</Callout>)}

            {s && (
              <div className="kpi-row kpi-row-sm">
                <MiniStat label="Rows in file" value={fmtInt(s.total)} />
                <MiniStat label="Ready to import" value={fmtInt(s.valid)} tone="good" />
                <MiniStat label="With errors (skipped)" value={fmtInt(s.errors)} tone={s.errors ? 'bad' : ''} />
                <MiniStat label={kind === 'leads' ? 'Duplicates (skipped)' : 'Total rows skipped'} value={fmtInt(s.skipped)} />
                {kind === 'performance' && <MiniStat label="Spend / leads" value={`${fmtMoney(s.spend)} · ${fmtInt(s.leads)}`} />}
                {kind === 'performance' && s.dateFrom && <MiniStat label="Dates" value={fmtRange(s.dateFrom, s.dateTo)} />}
                {kind === 'performance' && <MiniStat label="New / updated" value={`${fmtInt(s.toCreate)} / ${fmtInt(s.toUpdate)}`} />}
              </div>
            )}

            {preview.headers?.length > 0 && (
              <details className="card card-pad" open={!preview.ok}>
                <summary style={{ cursor: 'pointer', fontWeight: 650 }}>Column matching {preview.ok ? '(automatic — change if needed)' : '(please fix)'}</summary>
                <div className="map-grid" style={{ marginTop: 12 }}>
                  {preview.fields.map((f) => (
                    <Field key={f.key} label={`${f.label}${f.required ? ' *' : ''}`} htmlFor={`map-${f.key}`}>
                      <select id={`map-${f.key}`} className="select select-sm" value={mapping?.[f.key] ?? ''} onChange={(e) => changeMapping(f.key, e.target.value)} disabled={busy}>
                        <option value="">— not in file —</option>
                        {preview.headers.map((h, i) => <option key={`${h}-${i}`} value={i}>{h || `(column ${i + 1})`}</option>)}
                      </select>
                    </Field>
                  ))}
                  {kind === 'performance' && (
                    <Field label="Date format" htmlFor="map-order">
                      <select id="map-order" className="select select-sm" value={dateOrder || 'dmy'} onChange={(e) => { setDateOrder(e.target.value); runPreview({ dateOrder: e.target.value }); }} disabled={busy}>
                        <option value="dmy">Day/Month/Year (India)</option>
                        <option value="mdy">Month/Day/Year (US)</option>
                      </select>
                    </Field>
                  )}
                </div>
                {kind === 'leads' && preview.answerColumns?.length > 0 && (
                  <div className="small muted" style={{ marginTop: 10 }}>Saved as form answers: {preview.answerColumns.join(', ')}</div>
                )}
              </details>
            )}

            {preview.rows?.length > 0 && <PreviewTable kind={kind} rows={preview.rows} />}
            {preview.rows_truncated && <div className="small muted">Showing the first 300 rows (rows with problems first). All valid rows will be imported.</div>}
          </>
        )}

        {step === 3 && result && (
          <div className="empty" style={{ padding: '28px 12px' }}>
            <CheckCircle2 style={{ color: 'var(--good)' }} />
            <div className="t">Import complete</div>
            <div>{fmtInt(result.created)} new · {fmtInt(result.updated)} updated · {fmtInt(result.skipped)} skipped (errors or duplicates)</div>
            <div className="small muted" style={{ marginTop: 6 }}>You can undo this import any time from <b>Data entry &amp; import → Import history</b>.</div>
          </div>
        )}
      </div>
    </Modal>
  );
}

function MiniStat({ label, value, tone = '' }) {
  return <div className={`mini-stat ${tone}`}><div className="l">{label}</div><div className="v">{value}</div></div>;
}

function RowStatus({ r }) {
  if (r.errors?.length) return <span className="badge badge-red">Error</span>;
  if (r.skip) return <span className="badge badge-gray">Skipped</span>;
  if (r.action === 'update') return <span className="badge badge-blue">Update</span>;
  if (r.warnings?.length) return <span className="badge badge-yellow">Check</span>;
  return <span className="badge badge-green">OK</span>;
}

function Problems({ r }) {
  const msgs = [...(r.errors || []), ...(r.skip && r.reason ? [r.reason] : []), ...(r.warnings || [])];
  if (!msgs.length) return null;
  return <div className={r.errors?.length ? 'text-crit small' : 'muted small'}>{msgs.join(' · ')}</div>;
}

function PreviewTable({ kind, rows }) {
  return (
    <div className="table-wrap" style={{ maxHeight: 380 }}>
      <table className="table table-compact stack-mobile" data-testid="import-preview">
        <thead>
          {kind === 'performance' ? (
            <tr><th>Row</th><th>Status</th><th>Date</th><th>Campaign / ad set / ad</th><th className="num">Spend</th><th className="num">Impr.</th><th className="num">Clicks</th><th className="num">Leads</th></tr>
          ) : (
            <tr><th>Row</th><th>Status</th><th>Created</th><th>Name</th><th>Phone</th><th>Email</th><th>Campaign / ad</th></tr>
          )}
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.rowNumber} className={r.errors?.length ? 'row-error' : r.skip ? 'row-skip' : r.warnings?.length ? 'row-warn' : ''}>
              <td data-label="Row">{r.rowNumber}</td>
              <td data-label="Status"><RowStatus r={r} /></td>
              {kind === 'performance' ? (
                <>
                  <td data-label="Date">{r.date_start ? fmtRange(r.date_start, r.date_end) : '-'}</td>
                  <td data-label="Campaign">
                    {r.skip && !r.campaign ? <span className="muted">{r.reason}</span> : <><div>{r.campaign || '-'}</div><div className="muted small">{[r.adset, r.ad].filter(Boolean).join(' › ')}</div></>}
                    <Problems r={r.skip && !r.campaign ? { ...r, reason: null } : r} />
                  </td>
                  <td data-label="Spend" className="num">{r.spend !== undefined ? fmtCost(r.spend) : '-'}</td>
                  <td data-label="Impr." className="num">{r.impressions !== undefined ? fmtInt(r.impressions) : '-'}</td>
                  <td data-label="Clicks" className="num">{r.clicks !== undefined ? fmtInt(r.clicks) : '-'}</td>
                  <td data-label="Leads" className="num">{r.leads !== undefined ? fmtInt(r.leads) : '-'}</td>
                </>
              ) : (
                <>
                  <td data-label="Created">{r.created_at ? fmtDateTime(r.created_at) : '-'}</td>
                  <td data-label="Name">{r.name || '-'}<Problems r={r} /></td>
                  <td data-label="Phone">{r.phone || '-'}</td>
                  <td data-label="Email">{r.email || '-'}</td>
                  <td data-label="Campaign">{r.campaign || '-'}<div className="muted small">{r.ad}</div></td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
