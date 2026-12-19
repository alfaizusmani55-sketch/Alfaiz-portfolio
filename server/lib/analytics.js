// Turns stored records into totals, daily series and Campaign > Ad set > Ad trees.
import { resolveDailyFacts } from './dedupe.js';
import { withMetrics, emptyTotals, addInto, pctChange } from '../../shared/metrics.js';
import { eachDay, previousPeriod } from '../../shared/dates.js';

function inList(ids) {
  return ids.map(() => '?').join(',');
}

export function loadRecords(db, clientIds, from, to) {
  if (!clientIds || clientIds.length === 0) return [];
  return db.prepare(`
    SELECT r.id, r.client_id, r.ad_id, r.date_start, r.date_end, r.spend, r.impressions, r.reach, r.clicks,
           r.leads, r.conversions, r.revenue, r.source, r.is_demo, r.updated_at, a.ad_set_id, s.campaign_id
    FROM performance_records r
    JOIN ads a ON a.id = r.ad_id
    JOIN ad_sets s ON s.id = a.ad_set_id
    WHERE r.client_id IN (${inList(clientIds)}) AND r.date_end >= ? AND r.date_start <= ?`)
    .all(...clientIds, from, to);
}

/** Deduplicated daily facts for the given clients and date range. */
export function getFacts(db, clientIds, { from, to, source } = {}) {
  const records = loadRecords(db, clientIds, from, to);
  let facts = resolveDailyFacts(records, { from, to });
  // 'demo' = Meta demo data only; 'api' = real Meta data only
  if (source === 'demo') facts = facts.filter((f) => f.demo);
  else if (source) facts = facts.filter((f) => f.source === source && !f.demo);
  return facts;
}

/** The source label of a fact: demo Meta data is shown as "Demo", not "API". */
export const factSource = (f) => (f.demo ? 'demo' : f.source);

export function totalsOf(facts) {
  const acc = emptyTotals();
  for (const f of facts) addInto(acc, f);
  return withMetrics(acc);
}

export function dailySeries(facts, from, to) {
  const byDay = new Map(eachDay(from, to).map((d) => [d, emptyTotals()]));
  for (const f of facts) {
    const t = byDay.get(f.date);
    if (t) addInto(t, f);
  }
  return [...byDay.entries()].map(([date, t]) => ({ date, ...withMetrics(t) }));
}

export function groupTotals(facts, keyFn) {
  const m = new Map();
  for (const f of facts) {
    const k = keyFn(f);
    if (!m.has(k)) m.set(k, { totals: emptyTotals(), sources: new Set() });
    const g = m.get(k);
    addInto(g.totals, f);
    g.sources.add(factSource(f));
  }
  return m;
}

function changes(cur, prev) {
  const out = {};
  for (const k of Object.keys(cur)) out[k] = pctChange(cur[k], prev[k]);
  return out;
}

/** Everything the dashboard needs. */
export function dashboardData(db, clientIds, { from, to }) {
  const facts = getFacts(db, clientIds, { from, to });
  const totals = totalsOf(facts);
  const prevRange = previousPeriod(from, to);
  const prevTotals = totalsOf(getFacts(db, clientIds, prevRange));

  const activeCampaignIds = new Set(facts.filter((f) => f.spend > 0).map((f) => f.campaign_id));

  const clientNames = new Map();
  const campaignInfo = new Map();
  if (clientIds.length) {
    for (const c of db.prepare(`SELECT id, business_name FROM clients WHERE id IN (${inList(clientIds)})`).all(...clientIds)) clientNames.set(c.id, c.business_name);
    for (const c of db.prepare(`SELECT id, name, client_id FROM campaigns WHERE client_id IN (${inList(clientIds)})`).all(...clientIds)) campaignInfo.set(c.id, c);
  }

  const byClient = groupTotals(facts, (f) => f.client_id);
  const topClients = [...byClient.entries()]
    .map(([id, g]) => ({ id, name: clientNames.get(id) || `Client ${id}`, ...withMetrics(g.totals) }))
    .filter((c) => c.spend > 0)
    .sort((a, b) => b.spend - a.spend)
    .slice(0, 5);

  const byCampaign = groupTotals(facts, (f) => f.campaign_id);
  const topCampaigns = [...byCampaign.entries()]
    .map(([id, g]) => {
      const info = campaignInfo.get(id) || {};
      return { id, name: info.name || `Campaign ${id}`, client_id: info.client_id, client: clientNames.get(info.client_id), ...withMetrics(g.totals) };
    })
    .filter((c) => c.leads > 0 && c.cpl !== null)
    .sort((a, b) => a.cpl - b.cpl)
    .slice(0, 5);

  const bySource = groupTotals(facts, factSource);
  const sourceMix = ['manual', 'csv', 'api', 'demo']
    .filter((s) => s !== 'demo' || bySource.has('demo'))
    .map((s) => ({ source: s, spend: bySource.get(s)?.totals.spend || 0, leads: bySource.get(s)?.totals.leads || 0 }));

  return {
    range: { from, to },
    previousRange: prevRange,
    totals: { ...totals, activeCampaigns: activeCampaignIds.size, clients: clientIds.length },
    previousTotals: prevTotals,
    changes: changes(totals, prevTotals),
    daily: dailySeries(facts, from, to),
    topClients,
    topCampaigns,
    sourceMix,
    hasDemoData: bySource.has('demo'),
  };
}

/**
 * Campaign > Ad set > Ad tree with metrics, plus best/worst ad by CPL.
 * filters: { source, status, objective, includeEmpty, q }
 */
export function campaignTree(db, clientIds, { from, to, source, status, objective, includeEmpty = false, q } = {}) {
  if (!clientIds.length) return { campaigns: [], best: null, worst: null, totals: totalsOf([]) };
  const campaigns = db.prepare(`
    SELECT c.*, cl.business_name AS client_name FROM campaigns c JOIN clients cl ON cl.id = c.client_id
    WHERE c.client_id IN (${inList(clientIds)}) ORDER BY c.name`).all(...clientIds);
  const campIds = campaigns.map((c) => c.id);
  const adsets = campIds.length ? db.prepare(`SELECT * FROM ad_sets WHERE campaign_id IN (${inList(campIds)}) ORDER BY name`).all(...campIds) : [];
  const setIds = adsets.map((s) => s.id);
  const ads = setIds.length ? db.prepare(`SELECT * FROM ads WHERE ad_set_id IN (${inList(setIds)}) ORDER BY name`).all(...setIds) : [];

  const facts = getFacts(db, clientIds, { from, to, source });
  const byAd = groupTotals(facts, (f) => f.ad_id);
  const bySet = groupTotals(facts, (f) => f.ad_set_id);
  const byCamp = groupTotals(facts, (f) => f.campaign_id);
  const pack = (g) => ({ ...withMetrics(g ? g.totals : emptyTotals()), sources: g ? [...g.sources].sort() : [], hasData: Boolean(g) });

  const adsBySet = new Map();
  for (const a of ads) {
    if (!adsBySet.has(a.ad_set_id)) adsBySet.set(a.ad_set_id, []);
    adsBySet.get(a.ad_set_id).push({
      id: a.id, name: a.name, status: a.status, meta_id: a.meta_id,
      thumbnail: a.thumbnail_file ? { type: a.thumbnail_type, url: `/api/ads/${a.id}/thumbnail?v=${a.thumbnail_file.slice(-12)}` } : null,
      ...pack(byAd.get(a.id)),
    });
  }
  const setsByCamp = new Map();
  for (const s of adsets) {
    if (!setsByCamp.has(s.campaign_id)) setsByCamp.set(s.campaign_id, []);
    setsByCamp.get(s.campaign_id).push({ id: s.id, name: s.name, status: s.status, ...pack(bySet.get(s.id)), ads: adsBySet.get(s.id) || [] });
  }

  const needle = q ? String(q).toLowerCase() : '';
  let tree = campaigns.map((c) => ({
    id: c.id, name: c.name, client_id: c.client_id, client_name: c.client_name, objective: c.objective, status: c.status,
    ...pack(byCamp.get(c.id)), adsets: setsByCamp.get(c.id) || [],
  }));
  if (status) tree = tree.filter((c) => c.status === status);
  if (objective) tree = tree.filter((c) => (c.objective || '').toLowerCase() === String(objective).toLowerCase());
  if (needle) {
    tree = tree.filter((c) => c.name.toLowerCase().includes(needle)
      || c.adsets.some((s) => s.name.toLowerCase().includes(needle) || s.ads.some((a) => a.name.toLowerCase().includes(needle))));
  }
  if (!includeEmpty) {
    tree = tree.filter((c) => c.hasData).map((c) => ({
      ...c,
      adsets: c.adsets.filter((s) => s.hasData).map((s) => ({ ...s, ads: s.ads.filter((a) => a.hasData) })),
    }));
  }
  tree.sort((a, b) => b.spend - a.spend || a.name.localeCompare(b.name));

  // Best / worst ad by CPL among ads in view that produced leads
  const flatAds = [];
  for (const c of tree) for (const s of c.adsets) for (const a of s.ads) flatAds.push({ ...a, adset_name: s.name, campaign_name: c.name, campaign_id: c.id, client_name: c.client_name });
  const withLeads = flatAds.filter((a) => a.leads > 0 && a.cpl !== null);
  let best = null;
  let worst = null;
  if (withLeads.length) {
    best = withLeads.reduce((m, a) => (a.cpl < m.cpl ? a : m));
    worst = withLeads.reduce((m, a) => (a.cpl > m.cpl ? a : m));
    if (withLeads.length < 2) worst = null;
  }
  const noLeadAds = flatAds.filter((a) => a.spend > 0 && a.leads === 0).map((a) => a.id);
  for (const c of tree) for (const s of c.adsets) for (const a of s.ads) {
    a.flag = best && a.id === best.id ? 'best' : worst && a.id === worst.id ? 'worst' : noLeadAds.includes(a.id) ? 'no-leads' : null;
  }
  const objectives = [...new Set(campaigns.map((c) => c.objective).filter(Boolean))].sort();
  return { campaigns: tree, best, worst, totals: totalsOf(facts), objectives };
}

/** Month-to-date / range summary per client (for the client list and alerts). */
export function perClientTotals(db, clientIds, from, to) {
  const facts = getFacts(db, clientIds, { from, to });
  const g = groupTotals(facts, (f) => f.client_id);
  const out = new Map();
  for (const id of clientIds) out.set(id, withMetrics(g.get(id)?.totals || emptyTotals()));
  return out;
}

/** Lead-to-customer conversion per campaign from the Leads module. */
export function leadConversionByCampaign(db, clientIds, fromIso, toIso) {
  if (!clientIds.length) return [];
  const rows = db.prepare(`
    SELECT l.client_id, l.campaign_id, COALESCE(c.name, NULLIF(l.campaign_name, ''), '(No campaign)') AS campaign_name,
           cl.business_name AS client_name,
           COUNT(*) AS total,
           SUM(CASE WHEN l.stage = 'converted' THEN 1 ELSE 0 END) AS converted,
           SUM(CASE WHEN l.stage = 'lost' THEN 1 ELSE 0 END) AS lost,
           SUM(COALESCE(CASE WHEN l.stage = 'converted' THEN l.deal_value END, 0)) AS deal_value
    FROM leads l
    LEFT JOIN campaigns c ON c.id = l.campaign_id
    JOIN clients cl ON cl.id = l.client_id
    WHERE l.client_id IN (${inList(clientIds)}) AND l.created_at >= ? AND l.created_at < ?
    GROUP BY l.client_id, COALESCE(CAST(l.campaign_id AS TEXT), LOWER(COALESCE(l.campaign_name, '')))
    ORDER BY total DESC`).all(...clientIds, fromIso, toIso);
  return rows.map((r) => ({ ...r, conversion_rate: r.total ? (r.converted / r.total) * 100 : null }));
}
