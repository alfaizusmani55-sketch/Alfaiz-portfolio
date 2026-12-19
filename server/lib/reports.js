// Builds the data for a weekly / monthly / custom client report.
import { getFacts, totalsOf, dailySeries, campaignTree } from './analytics.js';
import { previousPeriod, previousCalendarMonth, startOfMonth, endOfMonth, lastFullWeek, lastFullMonth, zonedStartOfDay, addDays } from '../../shared/dates.js';
import { pctChange } from '../../shared/metrics.js';
import { fmtMoney, fmtCost, fmtInt, fmtRange } from '../../shared/format.js';
import { randomToken } from './crypto.js';
import { nowIso } from '../db/index.js';

export function defaultPeriod(type, today) {
  return type === 'monthly' ? lastFullMonth(today) : lastFullWeek(today);
}

function comparisonPeriod(type, from, to) {
  if (type === 'monthly' && from === startOfMonth(from) && to === endOfMonth(from)) return previousCalendarMonth(from);
  return previousPeriod(from, to);
}

function leadTrend(change) {
  if (change === null) return null;
  if (Math.abs(change) < 0.5) return 'leads stayed about the same';
  return `leads were ${change > 0 ? 'up' : 'down'} ${Math.abs(change).toFixed(1)}%`;
}

function cplTrend(change) {
  if (change === null) return null;
  if (Math.abs(change) < 0.5) return 'cost per lead stayed about the same';
  return change < 0
    ? `cost per lead improved by ${Math.abs(change).toFixed(1)}%`
    : `cost per lead rose by ${change.toFixed(1)}%`;
}

export function summaryText({ client, periodType, totals, prevTotals, best, targetCpl }) {
  const label = periodType === 'weekly' ? 'This week' : periodType === 'monthly' ? 'This month' : 'In this period';
  const prevLabel = periodType === 'weekly' ? 'last week' : periodType === 'monthly' ? 'last month' : 'the previous period';
  const parts = [];
  if (totals.spend === 0 && totals.leads === 0) {
    return `${label}, no ad spend or leads were recorded for ${client.business_name}.`;
  }
  parts.push(`${label}, ${client.business_name} spent ${fmtMoney(totals.spend)} on Meta ads and received ${fmtInt(totals.leads)} lead${totals.leads === 1 ? '' : 's'}`
    + (totals.cpl !== null ? ` at an average cost of ${fmtCost(totals.cpl)} per lead.` : '.'));
  if (prevTotals.spend > 0 || prevTotals.leads > 0) {
    const bits = [leadTrend(pctChange(totals.leads, prevTotals.leads)), cplTrend(pctChange(totals.cpl, prevTotals.cpl))].filter(Boolean);
    if (bits.length) parts.push(`Compared with ${prevLabel}, ${bits.join(' and ')}.`);
  }
  if (best) parts.push(`The best-performing ad was "${best.name}" with a cost per lead of ${fmtCost(best.cpl)} (${fmtInt(best.leads)} leads).`);
  if (targetCpl > 0 && totals.cpl !== null) {
    parts.push(totals.cpl <= targetCpl
      ? `Cost per lead is within the target of ${fmtCost(targetCpl)}.`
      : `Cost per lead is above the target of ${fmtCost(targetCpl)}; we are optimising the campaigns to bring it down.`);
  }
  return parts.join(' ');
}

const pickAd = (a) => (a ? {
  id: a.id, name: a.name, campaign_name: a.campaign_name, adset_name: a.adset_name,
  spend: a.spend, leads: a.leads, cpl: a.cpl, ctr: a.ctr, clicks: a.clicks, impressions: a.impressions, thumbnail: a.thumbnail,
} : null);

/** Snapshot of all numbers shown in a report (stored, so a report never changes after it is sent). */
export function buildReportData(db, client, { periodType, from, to, tz = 'Asia/Kolkata', agencyName = 'Alfaiz' }) {
  const prev = comparisonPeriod(periodType, from, to);
  const facts = getFacts(db, [client.id], { from, to });
  const totals = totalsOf(facts);
  const prevTotals = totalsOf(getFacts(db, [client.id], prev));
  const tree = campaignTree(db, [client.id], { from, to });
  const changes = {};
  for (const k of Object.keys(totals)) changes[k] = pctChange(totals[k], prevTotals[k]);

  const fromIso = zonedStartOfDay(from, tz);
  const toIso = zonedStartOfDay(addDays(to, 1), tz);
  const stageRows = db.prepare('SELECT stage, COUNT(*) AS n FROM leads WHERE client_id = ? AND created_at >= ? AND created_at < ? GROUP BY stage').all(client.id, fromIso, toIso);
  const byStage = { new: 0, contacted: 0, interested: 0, converted: 0, lost: 0 };
  for (const r of stageRows) byStage[r.stage] = r.n;
  const crmLeads = Object.values(byStage).reduce((a, b) => a + b, 0);

  const best = pickAd(tree.best);
  const worst = pickAd(tree.worst);
  // Reports that include Meta demo data are marked, and cannot be emailed to the client
  const demoLeads = db.prepare('SELECT COUNT(*) FROM leads WHERE client_id = ? AND is_demo = 1 AND created_at >= ? AND created_at < ?').pluck().get(client.id, fromIso, toIso);
  const hasDemoData = facts.some((f) => f.demo) || demoLeads > 0;
  return {
    version: 1,
    agency: agencyName,
    client: { id: client.id, business_name: client.business_name, contact_person: client.contact_person, city: client.city, industry: client.industry, target_cpl: client.target_cpl, monthly_budget: client.monthly_budget },
    periodType,
    period: { from, to, label: fmtRange(from, to) },
    previousPeriod: { ...prev, label: fmtRange(prev.from, prev.to) },
    totals,
    previousTotals: prevTotals,
    changes,
    daily: dailySeries(facts, from, to).map((d) => ({ date: d.date, spend: d.spend, leads: d.leads })),
    campaigns: tree.campaigns.map((c) => ({ id: c.id, name: c.name, objective: c.objective, spend: c.spend, impressions: c.impressions, clicks: c.clicks, leads: c.leads, ctr: c.ctr, cpl: c.cpl, roas: c.roas, revenue: c.revenue })),
    best,
    worst,
    leadsPipeline: { total: crmLeads, byStage, conversionRate: crmLeads ? (byStage.converted / crmLeads) * 100 : null },
    summary: summaryText({ client, periodType, totals, prevTotals, best, targetCpl: client.target_cpl }),
    hasDemoData,
    generatedAt: nowIso(),
  };
}

export function createReport(db, { client, periodType, from, to, userId = null, auto = false, tz, agencyName }) {
  const data = buildReportData(db, client, { periodType, from, to, tz, agencyName });
  const token = randomToken(24);
  const r = db.prepare(`INSERT INTO reports (client_id, period_type, date_start, date_end, data_json, share_token, auto_generated, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(client.id, periodType, from, to, JSON.stringify(data), token, auto ? 1 : 0, userId, nowIso());
  return getReport(db, Number(r.lastInsertRowid));
}

export function getReport(db, id) {
  const r = db.prepare('SELECT r.*, c.business_name AS client_name, c.email AS client_email FROM reports r JOIN clients c ON c.id = r.client_id WHERE r.id = ?').get(id);
  if (!r) return null;
  return { ...r, data: JSON.parse(r.data_json), data_json: undefined };
}

export function reportShareUrl(appUrl, token) {
  return `${appUrl}/r/${token}`;
}
