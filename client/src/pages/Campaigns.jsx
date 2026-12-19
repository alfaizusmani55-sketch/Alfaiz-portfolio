import { Fragment, useRef, useState } from 'react';
import { ChevronRight, Search, Image as ImageIcon, Trophy, TrendingDown, Upload, Trash2, MoreHorizontal, ChevronsDownUp, ChevronsUpDown, Megaphone } from 'lucide-react';
import { useApi, useDebounce } from '../lib/hooks.js';
import { useAuth, useFilters, useRefresh, useToast } from '../lib/app-context.jsx';
import { api, patch, del } from '../lib/api.js';
import { Loading, ErrorBox, Empty, SourceBadge, StatusBadge, Th, Modal, Menu } from '../components/ui.jsx';
import { PageFilters } from './Dashboard.jsx';
import { fmtMoney, fmtInt, fmtCost, fmtPct, fmtRoas, fmtDecimal, fmtRange } from '@shared/format.js';

const COLS = [
  { k: 'spend', label: 'Spend', f: fmtMoney },
  { k: 'impressions', label: 'Impr.', f: fmtInt },
  { k: 'reach', label: 'Reach', f: fmtInt },
  { k: 'frequency', label: 'Freq.', f: (v) => fmtDecimal(v) },
  { k: 'clicks', label: 'Clicks', f: fmtInt },
  { k: 'ctr', label: 'CTR', f: (v) => fmtPct(v) },
  { k: 'cpc', label: 'CPC', f: fmtCost },
  { k: 'cpm', label: 'CPM', f: fmtCost },
  { k: 'leads', label: 'Leads', f: fmtInt },
  { k: 'cpl', label: 'CPL', f: fmtCost },
  { k: 'conversions', label: 'Conv.', f: fmtInt },
  { k: 'conversionRate', label: 'Conv. rate', f: (v) => fmtPct(v) },
  { k: 'revenue', label: 'Revenue', f: fmtMoney },
  { k: 'roas', label: 'ROAS', f: fmtRoas },
];

function sortRows(rows, sort) {
  return [...rows].sort((a, b) => {
    const av = a[sort.key];
    const bv = b[sort.key];
    if (av === null || av === undefined) return 1;
    if (bv === null || bv === undefined) return -1;
    const c = typeof av === 'string' ? av.localeCompare(bv) : av - bv;
    return sort.dir === 'asc' ? c : -c;
  });
}

export default function Campaigns() {
  return (
    <>
      <div className="page-head">
        <div><h1>Campaign analytics</h1><div className="sub">Campaign › Ad set › Ad, with CTR, CPC, CPM, CPL, frequency, conversion rate and ROAS calculated from your data</div></div>
        <PageFilters />
      </div>
      <CampaignAnalytics />
    </>
  );
}

export function CampaignAnalytics({ clientId: fixedClient }) {
  const auth = useAuth();
  const f = useFilters();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [objective, setObjective] = useState('');
  const [source, setSource] = useState('');
  const [includeEmpty, setIncludeEmpty] = useState(false);
  const [open, setOpen] = useState({});
  const [sort, setSort] = useState({ key: 'spend', dir: 'desc' });
  const [viewThumb, setViewThumb] = useState(null);
  const dq = useDebounce(q);
  const clientId = fixedClient || f.clientId || undefined;
  const { data, error, loading, reload } = useApi('/campaigns', {
    from: f.range.from, to: f.range.to, client_id: clientId, q: dq || undefined, status: status || undefined, objective: objective || undefined, source: source || undefined, include_empty: includeEmpty ? '1' : undefined,
  });
  const showClient = !fixedClient && !clientId && auth.isStaff;
  const toggleSort = (key) => setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'name' ? 'asc' : (key === 'cpl' || key === 'cpc' || key === 'cpm') ? 'asc' : 'desc' }));
  const toggle = (id) => setOpen((o) => ({ ...o, [id]: !o[id] }));
  const allIds = data ? data.campaigns.flatMap((c) => [`c${c.id}`, ...c.adsets.map((s) => `s${s.id}`)]) : [];
  const allOpen = allIds.length > 0 && allIds.every((id) => open[id]);

  return (
    <>
      <div className="filters">
        <div className="search" style={{ maxWidth: 280 }}>
          <Search className="icon" />
          <input placeholder="Search campaign, ad set or ad…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search campaigns" />
        </div>
        <select className="select" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status filter" data-testid="filter-status">
          <option value="">All statuses</option><option value="active">Active</option><option value="paused">Paused</option><option value="completed">Completed</option>
        </select>
        <select className="select" value={objective} onChange={(e) => setObjective(e.target.value)} aria-label="Objective filter">
          <option value="">All objectives</option>
          {data?.objectives?.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
        <select className="select" value={source} onChange={(e) => setSource(e.target.value)} aria-label="Data source filter" data-testid="filter-source">
          <option value="">All data sources</option><option value="manual">Manual only</option><option value="csv">CSV only</option><option value="api">API only</option><option value="demo">Meta demo only</option>
        </select>
        <label className="check small"><input type="checkbox" checked={includeEmpty} onChange={(e) => setIncludeEmpty(e.target.checked)} />Show campaigns with no data</label>
      </div>

      <ErrorBox error={error} onRetry={reload} />
      {loading && !data && <Loading />}
      {data && (
        <>
          {(data.best || data.worst) && (
            <div className="grid-2 mb">
              {data.best && <AdHighlight kind="best" ad={data.best} showClient={showClient} onView={setViewThumb} />}
              {data.worst && <AdHighlight kind="worst" ad={data.worst} showClient={showClient} onView={setViewThumb} />}
            </div>
          )}
          <div className="card">
            <div className="card-head" style={{ paddingBottom: 12 }}>
              <div><h3>{fmtInt(data.campaigns.length)} campaign{data.campaigns.length === 1 ? '' : 's'}</h3><div className="sub">{fmtRange(data.range.from, data.range.to)}{source ? ` · ${source.toUpperCase()} data only` : ' · all sources combined, overlaps counted once'}</div></div>
              {data.campaigns.length > 0 && (
                <button className="btn btn-sm" onClick={() => setOpen(allOpen ? {} : Object.fromEntries(allIds.map((id) => [id, true])))}>
                  {allOpen ? <><ChevronsDownUp />Collapse all</> : <><ChevronsUpDown />Expand all</>}
                </button>
              )}
            </div>
            {!data.campaigns.length ? (
              <Empty icon={Megaphone} title="No campaigns with data for these filters">Try a longer date range, clear the filters, or tick “Show campaigns with no data”.</Empty>
            ) : (
              <div className="table-wrap" style={{ maxHeight: '70vh' }}>
                <table className="table tree-table" data-testid="campaign-table">
                  <thead>
                    <tr>
                      <Th k="name" sort={sort} onSort={toggleSort} className="sticky-col">Name</Th>
                      {COLS.map((c) => <Th key={c.k} k={c.k} sort={sort} onSort={toggleSort} num>{c.label}</Th>)}
                      <th>Source</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortRows(data.campaigns, sort).map((c) => (
                      <Fragment key={c.id}>
                        <tr className="level-0">
                          <td className="sticky-col">
                            <div className="row" style={{ gap: 6 }}>
                              <button className={`tree-toggle ${open[`c${c.id}`] ? 'open' : ''}`} onClick={() => toggle(`c${c.id}`)} aria-expanded={!!open[`c${c.id}`]} disabled={!c.adsets.length}>
                                <ChevronRight /><span className="tree-name">{c.name}</span>
                              </button>
                              {auth.isStaff && <CampaignMenu campaign={c} />}
                            </div>
                            <div className="tree-meta">{showClient && <span>{c.client_name}</span>}{c.objective && <span>{c.objective}</span>}<StatusBadge status={c.status} /></div>
                          </td>
                          <MetricCells row={c} />
                          <td><Sources list={c.sources} /></td>
                        </tr>
                        {open[`c${c.id}`] && sortRows(c.adsets, sort).map((s) => (
                          <Fragment key={s.id}>
                            <tr className="level-1">
                              <td className="sticky-col">
                                <button className={`tree-toggle ${open[`s${s.id}`] ? 'open' : ''}`} onClick={() => toggle(`s${s.id}`)} aria-expanded={!!open[`s${s.id}`]} disabled={!s.ads.length}>
                                  <ChevronRight /><span className="tree-name"><span className="lvl">Ad set</span>{s.name}</span>
                                </button>
                              </td>
                              <MetricCells row={s} />
                              <td><Sources list={s.sources} /></td>
                            </tr>
                            {open[`s${s.id}`] && sortRows(s.ads, sort).map((a) => (
                              <tr key={a.id} className={`level-2 ${a.flag === 'best' ? 'flag-best' : a.flag === 'worst' ? 'flag-worst' : ''}`} data-flag={a.flag || undefined}>
                                <td className="sticky-col">
                                  <div className="row" style={{ gap: 10 }}>
                                    <Thumb ad={a} onView={setViewThumb} canEdit={auth.isStaff} />
                                    <div style={{ minWidth: 0 }}>
                                      <div className="tree-name"><span className="lvl">Ad</span>{a.name}</div>
                                      {a.flag === 'best' && <span className="badge badge-green"><Trophy />Best CPL</span>}
                                      {a.flag === 'worst' && <span className="badge badge-red"><TrendingDown />Worst CPL</span>}
                                      {a.flag === 'no-leads' && <span className="badge badge-yellow">Spend, no leads</span>}
                                    </div>
                                  </div>
                                </td>
                                <MetricCells row={a} />
                                <td><Sources list={a.sources} /></td>
                              </tr>
                            ))}
                          </Fragment>
                        ))}
                      </Fragment>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td className="sticky-col">Total</td>
                      <MetricCells row={data.totals} />
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
          <p className="small muted" style={{ marginTop: 10 }}>
            CTR = clicks ÷ impressions × 100 · CPC = spend ÷ clicks · CPM = spend ÷ impressions × 1000 · CPL = spend ÷ leads · Frequency = impressions ÷ reach · Conv. rate = conversions ÷ clicks × 100 · ROAS = revenue ÷ spend. “-” means it can’t be calculated (for example 0 leads).
          </p>
        </>
      )}
      {viewThumb && (
        <Modal title={viewThumb.name} onClose={() => setViewThumb(null)} size="wide">
          {viewThumb.thumbnail.type === 'video'
            ? <video src={viewThumb.thumbnail.url} controls style={{ width: '100%', borderRadius: 12 }} />
            : <img src={viewThumb.thumbnail.url} alt={viewThumb.name} style={{ width: '100%', borderRadius: 12 }} />}
        </Modal>
      )}
    </>
  );
}

function MetricCells({ row }) {
  return COLS.map((c) => <td key={c.k} className="num">{c.f(row[c.k])}</td>);
}

function Sources({ list = [] }) {
  if (!list.length) return <span className="muted">-</span>;
  return <span className="row" style={{ gap: 4 }}>{list.map((s) => <SourceBadge key={s} source={s} />)}</span>;
}

function Thumb({ ad, onView, canEdit }) {
  const input = useRef(null);
  const toast = useToast();
  const { bump } = useRefresh();
  const [busy, setBusy] = useState(false);

  async function upload(file) {
    if (!file) return;
    if (file.size > 25 * 1024 * 1024) { toast('Max file size is 25 MB', 'error'); return; }
    const fd = new FormData();
    fd.append('file', file);
    setBusy(true);
    try {
      await api(`/ads/${ad.id}/thumbnail`, { method: 'POST', body: fd });
      toast('Thumbnail saved');
      bump();
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    try { await del(`/ads/${ad.id}/thumbnail`); toast('Thumbnail removed'); bump(); } catch (e) { toast(e.message, 'error'); }
  }

  const media = ad.thumbnail
    ? (ad.thumbnail.type === 'video' ? <video src={ad.thumbnail.url} muted preload="metadata" /> : <img src={ad.thumbnail.url} alt="" loading="lazy" />)
    : <ImageIcon />;
  return (
    <>
      {canEdit ? (
        <Menu align="left" button={({ toggle }) => (
          <button className="thumb thumb-btn" onClick={toggle} aria-label={ad.thumbnail ? 'Ad thumbnail options' : 'Upload ad thumbnail'} title={ad.thumbnail ? 'View or change' : 'Upload image or video'} disabled={busy}>{media}</button>
        )}>
          {(close) => (
            <>
              {ad.thumbnail && <button className="menu-item" onClick={() => { close(); onView(ad); }}><ImageIcon />View</button>}
              <button className="menu-item" onClick={() => { close(); input.current?.click(); }}><Upload />{ad.thumbnail ? 'Replace' : 'Upload'} image or video</button>
              {ad.thumbnail && <button className="menu-item" onClick={() => { close(); remove(); }}><Trash2 />Remove</button>}
            </>
          )}
        </Menu>
      ) : (
        <button className="thumb thumb-btn" onClick={() => ad.thumbnail && onView(ad)} aria-label="View ad thumbnail" disabled={!ad.thumbnail}>{media}</button>
      )}
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime" hidden onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ''; }} />
    </>
  );
}

function CampaignMenu({ campaign }) {
  const toast = useToast();
  const { bump } = useRefresh();
  const setStatus = async (status) => {
    try { await patch(`/campaigns/${campaign.id}`, { status }); toast(`Campaign marked ${status}`); bump(); } catch (e) { toast(e.message, 'error'); }
  };
  return (
    <Menu align="left" button={({ toggle }) => <button className="btn btn-ghost btn-xs icon-btn" onClick={toggle} aria-label={`Options for ${campaign.name}`}><MoreHorizontal /></button>}>
      {(close) => ['active', 'paused', 'completed'].filter((s) => s !== campaign.status).map((s) => (
        <button key={s} className="menu-item" onClick={() => { close(); setStatus(s); }}>Mark as {s}</button>
      ))}
    </Menu>
  );
}

function AdHighlight({ kind, ad, showClient, onView }) {
  const best = kind === 'best';
  return (
    <div className={`card ad-highlight-card ${kind}`} data-testid={`ad-${kind}`}>
      <div className="card-body row" style={{ gap: 14, alignItems: 'flex-start' }}>
        <button className="thumb thumb-lg thumb-btn" onClick={() => ad.thumbnail && onView(ad)} disabled={!ad.thumbnail} aria-label="View ad">
          {ad.thumbnail ? (ad.thumbnail.type === 'video' ? <video src={ad.thumbnail.url} muted preload="metadata" /> : <img src={ad.thumbnail.url} alt="" />) : best ? <Trophy /> : <TrendingDown />}
        </button>
        <div className="grow">
          <div className={`small ${best ? 'text-good' : 'text-crit'}`} style={{ fontWeight: 750 }}>{best ? 'Best ad · lowest cost per lead' : 'Worst ad · highest cost per lead'}</div>
          <div style={{ fontWeight: 750, fontSize: 15 }} className="ellipsis">{ad.name}</div>
          <div className="small muted ellipsis">{showClient ? `${ad.client_name} · ` : ''}{ad.campaign_name} › {ad.adset_name}</div>
          <div className="row-wrap small" style={{ marginTop: 6, gap: 14 }}>
            <span>CPL <b>{fmtCost(ad.cpl)}</b></span><span>Leads <b>{fmtInt(ad.leads)}</b></span><span>Spend <b>{fmtMoney(ad.spend)}</b></span><span>CTR <b>{fmtPct(ad.ctr)}</b></span>
          </div>
        </div>
      </div>
    </div>
  );
}

