import { Router } from 'express';
import { requireAuth } from '../lib/auth.js';
import { resolveClientIds, scopeSql } from '../lib/access.js';
import { dashboardData } from '../lib/analytics.js';
import { parseRange, rangeToInstants } from '../lib/context.js';
import { addDays, zonedStartOfDay } from '../../shared/dates.js';

export default function dashboardRoutes(ctx) {
  const { db } = ctx;
  const r = Router();

  r.get('/dashboard', requireAuth, (req, res) => {
    const range = parseRange(req.query, ctx.today());
    const clientIds = resolveClientIds(db, req.user, req.query.client_id);
    const data = dashboardData(db, clientIds, range);
    const tz = ctx.tz();
    const { fromIso, toIso } = rangeToInstants(range, tz);
    const ids = clientIds.length ? clientIds : [0];
    const ph = ids.map(() => '?').join(',');
    data.crm = db.prepare(`SELECT COUNT(*) AS total, SUM(stage = 'converted') AS converted FROM leads WHERE client_id IN (${ph}) AND created_at >= ? AND created_at < ?`).get(...ids, fromIso, toIso);
    data.recentLeads = db.prepare(`SELECT l.id, l.name, l.phone, l.stage, l.created_at, l.campaign_name, c.business_name AS client_name FROM leads l JOIN clients c ON c.id = l.client_id
      WHERE l.client_id IN (${ph}) ORDER BY l.created_at DESC LIMIT 6`).all(...ids);
    if (req.user.role !== 'client') {
      data.alerts = db.prepare(`SELECT a.id, a.type, a.severity, a.title, a.message, a.client_id, c.business_name AS client_name FROM alerts a JOIN clients c ON c.id = a.client_id
        WHERE a.status = 'open' AND a.client_id IN (${ph}) ORDER BY a.severity = 'critical' DESC, a.updated_at DESC LIMIT 5`).all(...ids);
      const endOfToday = zonedStartOfDay(addDays(ctx.today(), 1), tz);
      data.followUpsDue = db.prepare(`SELECT COUNT(*) FROM leads WHERE client_id IN (${ph}) AND follow_up_at IS NOT NULL AND follow_up_at < ? AND stage NOT IN ('converted','lost')
        ${req.user.role === 'team' ? 'AND (assigned_to = ? OR assigned_to IS NULL)' : ''}`).pluck().get(...ids, endOfToday, ...(req.user.role === 'team' ? [req.user.id] : []));
    }
    res.json(data);
  });

  r.get('/search', requireAuth, (req, res) => {
    const q = String(req.query.q || '').trim();
    if (q.length < 2) return res.json({ clients: [], campaigns: [], leads: [] });
    const like = `%${q}%`;
    const sc = scopeSql(db, req.user, 'c.id');
    const clients = db.prepare(`SELECT c.id, c.business_name, c.city, c.status FROM clients c WHERE (c.business_name LIKE ? OR c.contact_person LIKE ? OR c.email LIKE ? OR c.phone LIKE ?) ${sc.sql} ORDER BY c.business_name LIMIT 5`)
      .all(like, like, like, like, ...sc.params);
    const sp = scopeSql(db, req.user, 'p.client_id');
    const campaigns = db.prepare(`SELECT p.id, p.name, p.client_id, c.business_name AS client_name FROM campaigns p JOIN clients c ON c.id = p.client_id WHERE p.name LIKE ? ${sp.sql} ORDER BY p.name LIMIT 5`)
      .all(like, ...sp.params);
    const sl = scopeSql(db, req.user, 'l.client_id');
    const leads = db.prepare(`SELECT l.id, l.name, l.phone, l.email, l.stage, l.client_id, c.business_name AS client_name FROM leads l JOIN clients c ON c.id = l.client_id
      WHERE (l.name LIKE ? OR l.phone LIKE ? OR l.email LIKE ?) ${sl.sql} ORDER BY l.created_at DESC LIMIT 6`).all(like, like, like, ...sl.params);
    res.json({ clients, campaigns, leads });
  });

  // Bell icon: open alerts + follow-ups that are due (staff only)
  r.get('/notifications', requireAuth, (req, res) => {
    if (req.user.role === 'client') return res.json({ items: [], count: 0 });
    const s = scopeSql(db, req.user, 'a.client_id');
    const alerts = db.prepare(`SELECT a.id, a.type, a.severity, a.title, a.message, a.client_id, a.updated_at, c.business_name AS client_name FROM alerts a JOIN clients c ON c.id = a.client_id
      WHERE a.status = 'open' ${s.sql} ORDER BY a.severity = 'critical' DESC, a.updated_at DESC LIMIT 20`).all(...s.params);
    const endOfToday = zonedStartOfDay(addDays(ctx.today(), 1), ctx.tz());
    const sl = scopeSql(db, req.user, 'l.client_id');
    const mine = req.user.role === 'team' ? ' AND (l.assigned_to = ? OR l.assigned_to IS NULL)' : '';
    const followUps = db.prepare(`SELECT l.id, l.name, l.phone, l.follow_up_at, l.stage, l.client_id, c.business_name AS client_name, u.name AS assignee FROM leads l
      JOIN clients c ON c.id = l.client_id LEFT JOIN users u ON u.id = l.assigned_to
      WHERE l.follow_up_at IS NOT NULL AND l.follow_up_at < ? AND l.stage NOT IN ('converted','lost') ${sl.sql} ${mine}
      ORDER BY l.follow_up_at LIMIT 20`).all(endOfToday, ...sl.params, ...(mine ? [req.user.id] : []));
    const now = ctx.now().toISOString();
    const items = [
      ...alerts.map((a) => ({ kind: 'alert', id: a.id, severity: a.severity, title: `${a.title} · ${a.client_name}`, body: a.message, link: `/alerts`, at: a.updated_at })),
      ...followUps.map((l) => ({ kind: 'followup', id: l.id, severity: l.follow_up_at < now ? 'warning' : 'info', title: `Follow up: ${l.name || l.phone || 'Lead'}`, body: `${l.client_name}${l.assignee ? ` · ${l.assignee}` : ''}`, link: `/leads?lead=${l.id}`, at: l.follow_up_at, overdue: l.follow_up_at < now })),
    ];
    res.json({ items, count: items.length });
  });

  return r;
}
