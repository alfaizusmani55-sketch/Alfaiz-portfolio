// Alert rules, checked automatically every 15 minutes and whenever the Alerts page opens:
//  1. CPL above the client's target CPL (over the last N days, default 7)
//  2. Monthly budget almost used (default: 80% of the monthly budget spent)
//  3. No leads for 24 hours while campaigns are active
// One alert per client per rule stays open while the problem continues; it resolves itself
// when the numbers are healthy again. Dismissed alerts stay quiet until the problem clears.
import { perClientTotals } from './analytics.js';
import { todayInTz, addDays, startOfMonth, endOfMonth, diffDays, zonedStartOfDay } from '../../shared/dates.js';
import { fmtMoney, fmtCost } from '../../shared/format.js';

function upsertAlert(db, clientId, type, cond, nowIso) {
  const existing = db.prepare("SELECT * FROM alerts WHERE client_id = ? AND type = ? AND status IN ('open', 'dismissed') ORDER BY id DESC LIMIT 1").get(clientId, type);
  if (cond) {
    if (!existing) {
      const r = db.prepare(`INSERT INTO alerts (client_id, type, severity, title, message, data_json, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?)`).run(clientId, type, cond.severity, cond.title, cond.message, JSON.stringify(cond.data || {}), nowIso, nowIso);
      return { action: 'created', id: Number(r.lastInsertRowid) };
    }
    const escalated = existing.severity === 'warning' && cond.severity === 'critical';
    db.prepare(`UPDATE alerts SET severity = ?, title = ?, message = ?, data_json = ?, updated_at = ?, status = CASE WHEN ? THEN 'open' ELSE status END WHERE id = ?`)
      .run(cond.severity, cond.title, cond.message, JSON.stringify(cond.data || {}), nowIso, escalated ? 1 : 0, existing.id);
    return { action: escalated ? 'escalated' : 'updated', id: existing.id };
  }
  if (existing) {
    db.prepare("UPDATE alerts SET status = 'resolved', resolved_at = ?, updated_at = ? WHERE id = ?").run(nowIso, nowIso, existing.id);
    return { action: 'resolved', id: existing.id };
  }
  return { action: 'none' };
}

export function cplCondition(client, t, windowDays) {
  if (!(client.target_cpl > 0)) return null;
  if (t.leads > 0 && t.cpl > client.target_cpl) {
    const over = ((t.cpl - client.target_cpl) / client.target_cpl) * 100;
    return {
      severity: over > 25 ? 'critical' : 'warning',
      title: 'CPL above target',
      message: `Cost per lead over the last ${windowDays} days is ${fmtCost(t.cpl)}, which is ${over.toFixed(0)}% above the target of ${fmtCost(client.target_cpl)}.`,
      data: { cpl: t.cpl, target: client.target_cpl, spend: t.spend, leads: t.leads, windowDays },
    };
  }
  if (t.leads === 0 && t.spend >= client.target_cpl) {
    return {
      severity: 'critical',
      title: 'Spend with no leads',
      message: `${fmtMoney(t.spend)} spent in the last ${windowDays} days with no leads (target CPL ${fmtCost(client.target_cpl)}).`,
      data: { cpl: null, target: client.target_cpl, spend: t.spend, leads: 0, windowDays },
    };
  }
  return null;
}

export function budgetCondition(client, mtdSpend, today, thresholdPct) {
  if (!(client.monthly_budget > 0)) return null;
  const pct = (mtdSpend / client.monthly_budget) * 100;
  if (pct < thresholdPct) return null;
  const daysLeft = diffDays(today, endOfMonth(today));
  return {
    severity: pct >= 100 ? 'critical' : 'warning',
    title: pct >= 100 ? 'Monthly budget used up' : 'Monthly budget almost used',
    message: `${fmtMoney(mtdSpend)} of the ${fmtMoney(client.monthly_budget)} monthly budget is used (${pct.toFixed(0)}%), with ${daysLeft} day${daysLeft === 1 ? '' : 's'} left this month.`,
    data: { spend: mtdSpend, budget: client.monthly_budget, pct, daysLeft },
  };
}

/** Latest moment we know a lead came in: individual leads, or the end of the last day with leads in ad data. */
export function lastLeadSignal(db, clientId, tz) {
  const lastLead = db.prepare('SELECT MAX(created_at) FROM leads WHERE client_id = ?').pluck().get(clientId);
  const lastDay = db.prepare('SELECT MAX(date_end) FROM performance_records WHERE client_id = ? AND leads > 0').pluck().get(clientId);
  const fromData = lastDay ? zonedStartOfDay(addDays(lastDay, 1), tz) : null;
  if (lastLead && fromData) return lastLead > fromData ? lastLead : fromData;
  return lastLead || fromData || null;
}

export function noLeadsCondition({ hasActiveCampaign, lastSignal, recentSpend, now, hours }) {
  if (!hasActiveCampaign) return null;
  if (!lastSignal) {
    if (recentSpend <= 0) return null;
    return { severity: 'warning', title: `No leads in ${hours} hours`, message: 'Campaigns are spending but no leads have been recorded yet.', data: { lastLeadAt: null } };
  }
  const hoursSince = (now.getTime() - new Date(lastSignal).getTime()) / 3600000;
  if (hoursSince <= hours) return null;
  return {
    severity: hoursSince > hours * 2 ? 'critical' : 'warning',
    title: `No leads in ${hours} hours`,
    message: `No new leads for about ${Math.floor(hoursSince)} hours while campaigns are active.`,
    data: { lastLeadAt: lastSignal, hoursSince: Math.floor(hoursSince) },
  };
}

/** Runs every rule for every active client. Returns alerts that are new (or escalated). */
export function evaluateAlerts(db, settings, now = new Date()) {
  const tz = settings.timezone || 'Asia/Kolkata';
  const today = todayInTz(tz, now);
  const nowIso = now.toISOString();
  const windowDays = Number(settings.cpl_alert_window_days) || 7;
  const threshold = Number(settings.budget_alert_threshold) || 80;
  const hours = Number(settings.no_leads_hours) || 24;
  const clients = db.prepare("SELECT * FROM clients WHERE status = 'active'").all();
  const ids = clients.map((c) => c.id);
  const cplTotals = perClientTotals(db, ids, addDays(today, -(windowDays - 1)), today);
  const mtd = perClientTotals(db, ids, startOfMonth(today), today);
  const recent = perClientTotals(db, ids, addDays(today, -2), today);
  const activeCamp = db.prepare("SELECT COUNT(*) FROM campaigns WHERE client_id = ? AND status = 'active'").pluck();

  const fresh = [];
  db.transaction(() => {
    for (const c of clients) {
      const results = [
        upsertAlert(db, c.id, 'cpl_above_target', cplCondition(c, cplTotals.get(c.id), windowDays), nowIso),
        upsertAlert(db, c.id, 'budget_almost_used', budgetCondition(c, mtd.get(c.id).spend, today, threshold), nowIso),
        upsertAlert(db, c.id, 'no_leads', noLeadsCondition({
          hasActiveCampaign: activeCamp.get(c.id) > 0,
          lastSignal: lastLeadSignal(db, c.id, tz),
          recentSpend: recent.get(c.id).spend,
          now,
          hours,
        }), nowIso),
      ];
      for (const r of results) if (r.action === 'created' || r.action === 'escalated') fresh.push(r.id);
    }
    // Alerts of archived clients are closed
    db.prepare("UPDATE alerts SET status = 'resolved', resolved_at = ?, updated_at = ? WHERE status IN ('open','dismissed') AND client_id IN (SELECT id FROM clients WHERE status = 'archived')").run(nowIso, nowIso);
  })();
  return fresh.map((id) => db.prepare('SELECT a.*, c.business_name AS client_name FROM alerts a JOIN clients c ON c.id = a.client_id WHERE a.id = ?').get(id));
}
