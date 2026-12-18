// Shared metric formulas used by the server, the reports and the screens.
// Any formula whose denominator is 0 (or missing) returns null, which the UI shows as "-".

export const BASE_FIELDS = ['spend', 'impressions', 'reach', 'clicks', 'leads', 'conversions', 'revenue'];

export function emptyTotals() {
  return { spend: 0, impressions: 0, reach: 0, clicks: 0, leads: 0, conversions: 0, revenue: 0 };
}

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/** a / b, or null when b is 0 / missing / not a number. */
export function safeDiv(a, b) {
  const x = Number(a);
  const y = Number(b);
  if (!Number.isFinite(x) || !Number.isFinite(y) || y === 0) return null;
  return x / y;
}

function times(v, k) {
  return v === null ? null : v * k;
}

/** CTR = clicks / impressions x 100 */
export const ctr = (clicks, impressions) => times(safeDiv(clicks, impressions), 100);
/** CPC = spend / clicks */
export const cpc = (spend, clicks) => safeDiv(spend, clicks);
/** CPM = spend / impressions x 1000 */
export const cpm = (spend, impressions) => times(safeDiv(spend, impressions), 1000);
/** CPL = spend / leads */
export const cpl = (spend, leads) => safeDiv(spend, leads);
/** ROAS = revenue / spend */
export const roas = (revenue, spend) => safeDiv(revenue, spend);
/** Frequency = impressions / reach */
export const frequency = (impressions, reach) => safeDiv(impressions, reach);
/** Conversion rate = conversions / clicks x 100 */
export const conversionRate = (conversions, clicks) => times(safeDiv(conversions, clicks), 100);

/** Adds the derived metrics to a totals object. */
export function withMetrics(t) {
  const totals = {};
  for (const f of BASE_FIELDS) totals[f] = num(t?.[f]);
  return {
    ...totals,
    ctr: ctr(totals.clicks, totals.impressions),
    cpc: cpc(totals.spend, totals.clicks),
    cpm: cpm(totals.spend, totals.impressions),
    cpl: cpl(totals.spend, totals.leads),
    frequency: frequency(totals.impressions, totals.reach),
    conversionRate: conversionRate(totals.conversions, totals.clicks),
    roas: roas(totals.revenue, totals.spend),
  };
}

/** Adds row values into an accumulator (mutates acc). */
export function addInto(acc, row) {
  for (const f of BASE_FIELDS) acc[f] += num(row?.[f]);
  return acc;
}

export function sumRows(rows) {
  const acc = emptyTotals();
  for (const r of rows) addInto(acc, r);
  return acc;
}

/** Percentage change from previous to current; null when previous is 0 or either is missing. */
export function pctChange(current, previous) {
  if (current === null || current === undefined || previous === null || previous === undefined) return null;
  const d = safeDiv(Number(current) - Number(previous), Math.abs(Number(previous)));
  return d === null ? null : d * 100;
}

/**
 * For each metric, is a higher number good? Used to colour changes green/red.
 * CPL/CPC/CPM going up is bad.
 */
export const HIGHER_IS_BETTER = {
  spend: null, impressions: true, reach: true, clicks: true, leads: true, conversions: true, revenue: true,
  ctr: true, cpc: false, cpm: false, cpl: false, frequency: null, conversionRate: true, roas: true,
};
