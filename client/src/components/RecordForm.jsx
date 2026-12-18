import { useMemo, useState } from 'react';
import { Modal, Field, ErrorBox, Callout } from './ui.jsx';
import { ClientSelect } from './Actions.jsx';
import { post, patch } from '../lib/api.js';
import { useApi } from '../lib/hooks.js';
import { useFilters, useRefresh, useToast } from '../lib/app-context.jsx';
import { withMetrics } from '@shared/metrics.js';
import { fmtCost, fmtPct, fmtRoas, fmtDecimal } from '@shared/format.js';

const NUMS = [
  ['spend', 'Spend (₹) *', '0.01'], ['impressions', 'Impressions', '1'], ['reach', 'Reach', '1'], ['clicks', 'Clicks', '1'],
  ['leads', 'Leads', '1'], ['conversions', 'Conversions', '1'], ['revenue', 'Revenue (₹)', '0.01'],
];

export default function RecordForm({ record, clientId: initialClient, onClose }) {
  const filters = useFilters();
  const { bump } = useRefresh();
  const toast = useToast();
  const editing = Boolean(record);
  const [f, setF] = useState(() => ({
    client_id: String(record?.client_id || initialClient || filters.clientId || ''),
    campaign: record?.campaign_name || '', adset: record?.adset_name === '(No ad set)' ? '' : record?.adset_name || '', ad: record?.ad_name === '(No ad name)' ? '' : record?.ad_name || '',
    objective: record?.objective || '',
    date_start: record?.date_start || filters.today, date_end: record?.date_end || filters.today,
    spend: record?.spend ?? '', impressions: record?.impressions ?? '', reach: record?.reach ?? '', clicks: record?.clicks ?? '', leads: record?.leads ?? '', conversions: record?.conversions ?? '', revenue: record?.revenue ?? '',
  }));
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const options = useApi(f.client_id ? '/campaigns/options' : null, { client_id: f.client_id }, { enabled: Boolean(f.client_id) });
  const set = (k) => (e) => setF((s) => ({ ...s, [k]: e.target.value }));

  const camp = options.data?.campaigns.find((c) => c.name.toLowerCase() === f.campaign.trim().toLowerCase());
  const set_ = camp?.adsets.find((s) => s.name.toLowerCase() === f.adset.trim().toLowerCase());
  const live = useMemo(() => withMetrics(Object.fromEntries(NUMS.map(([k]) => [k, Number(f[k]) || 0]))), [f]);

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const body = { ...f, client_id: Number(f.client_id) };
    for (const [k] of NUMS) body[k] = f[k] === '' ? 0 : Number(f[k]);
    try {
      if (editing) await patch(`/records/${record.id}`, body);
      else await post('/records', body);
      toast(editing ? 'Entry updated' : 'Ad results saved');
      bump();
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={editing ? 'Edit ad results' : 'Add ad results (manual entry)'} onClose={onClose} size="wide" footer={(
      <>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" type="submit" form="record-form" disabled={busy} data-testid="save-record">{busy ? 'Saving…' : editing ? 'Save changes' : 'Save entry'}</button>
      </>
    )}>
      <form id="record-form" onSubmit={save} className="stack">
        <ErrorBox error={error} />
        {!editing && <Callout type="info">Enter results for one ad, for one day or a date range (for example a whole week). If the same days are later imported from CSV or the API, that data is used instead, so nothing is counted twice.</Callout>}
        <div className="form-grid">
          <Field label="Client *" className="full" htmlFor="rf-client"><ClientSelect id="rf-client" value={f.client_id} onChange={(v) => setF((s) => ({ ...s, client_id: v }))} disabled={editing} /></Field>
          <Field label="Campaign name *" htmlFor="rf-camp">
            <input id="rf-camp" className="input" required list="rf-camps" value={f.campaign} onChange={set('campaign')} placeholder="e.g. Diwali Offer – Leads" />
            <datalist id="rf-camps">{options.data?.campaigns.map((c) => <option key={c.id} value={c.name} />)}</datalist>
          </Field>
          <Field label="Objective" htmlFor="rf-obj">
            <select id="rf-obj" className="select" value={f.objective || camp?.objective || ''} onChange={set('objective')}>
              <option value="">(keep / not set)</option>
              {['Leads', 'Sales', 'Traffic', 'Engagement', 'Awareness', 'App promotion'].map((o) => <option key={o}>{o}</option>)}
            </select>
          </Field>
          <Field label="Ad set name" htmlFor="rf-set">
            <input id="rf-set" className="input" list="rf-sets" value={f.adset} onChange={set('adset')} placeholder="Optional" />
            <datalist id="rf-sets">{camp?.adsets.map((s) => <option key={s.id} value={s.name} />)}</datalist>
          </Field>
          <Field label="Ad name" htmlFor="rf-ad">
            <input id="rf-ad" className="input" list="rf-ads" value={f.ad} onChange={set('ad')} placeholder="Optional" />
            <datalist id="rf-ads">{set_?.ads.map((a) => <option key={a.id} value={a.name} />)}</datalist>
          </Field>
          <Field label="Start date *" htmlFor="rf-from"><input id="rf-from" className="input" type="date" required value={f.date_start} max={filters.today} onChange={(e) => setF((s) => ({ ...s, date_start: e.target.value, date_end: s.date_end < e.target.value ? e.target.value : s.date_end }))} /></Field>
          <Field label="End date *" htmlFor="rf-to" help="Same as start date for a single day"><input id="rf-to" className="input" type="date" required value={f.date_end} min={f.date_start} max={filters.today} onChange={set('date_end')} /></Field>
        </div>
        <div className="form-grid-3">
          {NUMS.map(([k, label, step]) => (
            <Field key={k} label={label} htmlFor={`rf-${k}`}>
              <input id={`rf-${k}`} className="input num" type="number" min="0" step={step} inputMode="decimal" required={k === 'spend'} value={f[k]} onChange={set(k)} />
            </Field>
          ))}
        </div>
        <div className="card card-pad" style={{ background: 'var(--surface-2)' }}>
          <div className="small muted" style={{ marginBottom: 6, fontWeight: 650 }}>Calculated automatically</div>
          <div className="row-wrap small" style={{ gap: 18 }}>
            <span>CTR <b>{fmtPct(live.ctr)}</b></span>
            <span>CPC <b>{fmtCost(live.cpc)}</b></span>
            <span>CPM <b>{fmtCost(live.cpm)}</b></span>
            <span>CPL <b>{fmtCost(live.cpl)}</b></span>
            <span>Frequency <b>{fmtDecimal(live.frequency)}</b></span>
            <span>Conv. rate <b>{fmtPct(live.conversionRate)}</b></span>
            <span>ROAS <b>{fmtRoas(live.roas)}</b></span>
          </div>
        </div>
      </form>
    </Modal>
  );
}
