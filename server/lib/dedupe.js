// Combines data from Manual, CSV and API sources without counting anything twice.
//
// Rule: every number belongs to one ad on one day. When several records cover the same
// ad on the same day, only one of them counts:
//   1. Higher source priority wins: API > CSV > Manual
//   2. Same source: the more detailed record (shorter date range) wins
//   3. Still tied: the most recently updated record wins
// A record covering several days is spread evenly across those days, so a partly
// overridden weekly entry still counts for the days nobody else covers.
import { addDays, spanDays, maxDate, minDate } from '../../shared/dates.js';
import { BASE_FIELDS } from '../../shared/metrics.js';

export const SOURCE_PRIORITY = { api: 3, csv: 2, manual: 1 };

function span(r) {
  if (r._span === undefined) r._span = spanDays(r.date_start, r.date_end);
  return r._span;
}

/** true when record a should be counted instead of record b for the same ad/day. */
export function isBetter(a, b) {
  const pa = SOURCE_PRIORITY[a.source] || 0;
  const pb = SOURCE_PRIORITY[b.source] || 0;
  if (pa !== pb) return pa > pb;
  const sa = span(a);
  const sb = span(b);
  if (sa !== sb) return sa < sb;
  const ua = a.updated_at || '';
  const ub = b.updated_at || '';
  if (ua !== ub) return ua > ub;
  return a.id > b.id;
}

/** Map of `${ad_id}|${date}` -> winning record, limited to [from, to] when given. */
export function pickWinners(records, from, to) {
  const winners = new Map();
  for (const r of records) {
    let d = from ? maxDate(r.date_start, from) : r.date_start;
    const end = to ? minDate(r.date_end, to) : r.date_end;
    while (d <= end) {
      const key = `${r.ad_id}|${d}`;
      const cur = winners.get(key);
      if (!cur || isBetter(r, cur)) winners.set(key, r);
      d = addDays(d, 1);
    }
  }
  return winners;
}

/**
 * Turns records into daily "facts" that are safe to add up.
 * Each fact = one ad, one day, with the winning record's numbers divided by its number of days.
 */
export function resolveDailyFacts(records, { from, to } = {}) {
  const winners = pickWinners(records, from, to);
  const facts = [];
  for (const [key, r] of winners) {
    const days = span(r);
    const date = key.slice(key.indexOf('|') + 1);
    const fact = {
      date,
      ad_id: r.ad_id,
      ad_set_id: r.ad_set_id,
      campaign_id: r.campaign_id,
      client_id: r.client_id,
      record_id: r.id,
      source: r.source,
      demo: Boolean(r.is_demo),
    };
    for (const f of BASE_FIELDS) fact[f] = (Number(r[f]) || 0) / days;
    facts.push(fact);
  }
  return facts;
}

/**
 * For each record: how many of its days actually count.
 * Returns Map(record id -> { counted, total, supersededBy: Set(sources) }).
 */
export function recordCoverage(records) {
  const winners = pickWinners(records);
  const out = new Map();
  const byAd = new Map();
  for (const r of records) {
    out.set(r.id, { counted: 0, total: span(r), supersededBy: new Set() });
    const k = String(r.ad_id);
    if (!byAd.has(k)) byAd.set(k, []);
    byAd.get(k).push(r);
  }
  for (const [key, w] of winners) {
    out.get(w.id).counted++;
    // Records of the same ad that also cover this day lost to the winner
    const [adId, date] = key.split('|');
    for (const r of byAd.get(adId) || []) {
      if (r.id !== w.id && r.date_start <= date && r.date_end >= date) out.get(r.id).supersededBy.add(w.source);
    }
  }
  return out;
}
