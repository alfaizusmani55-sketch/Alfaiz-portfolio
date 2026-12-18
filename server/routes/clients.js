import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireAdmin, requireStaff } from '../lib/auth.js';
import { validate, HttpError, intParam } from '../lib/http.js';
import { scopeSql, assertClientAccess, assertClientWrite } from '../lib/access.js';
import { perClientTotals } from '../lib/analytics.js';
import { startOfMonth, addDays } from '../../shared/dates.js';
import { nowIso } from '../db/index.js';

const money = z.coerce.number().min(0, 'cannot be negative').max(1e10);
const clientSchema = z.object({
  business_name: z.string().trim().min(1, 'is required').max(160),
  contact_person: z.string().trim().max(120).optional().nullable(),
  phone: z.string().trim().max(30).optional().nullable(),
  email: z.union([z.email('must be a valid email'), z.literal('')]).optional().nullable(),
  city: z.string().trim().max(80).optional().nullable(),
  state: z.string().trim().max(80).optional().nullable(),
  industry: z.string().trim().max(80).optional().nullable(),
  gstin: z.string().trim().max(20).optional().nullable(),
  address: z.string().trim().max(300).optional().nullable(),
  monthly_budget: money.optional(),
  target_cpl: money.optional(),
  fee_type: z.enum(['fixed', 'percent']).optional(),
  agency_fee: money.optional(),
  notes: z.string().max(2000).optional().nullable(),
});

const FIELDS = ['business_name', 'contact_person', 'phone', 'email', 'city', 'state', 'industry', 'gstin', 'address', 'monthly_budget', 'target_cpl', 'fee_type', 'agency_fee', 'notes'];
const ADMIN_ONLY = ['fee_type', 'agency_fee'];

export default function clientRoutes(ctx) {
  const { db } = ctx;
  const r = Router();

  function teamOf(clientId) {
    return db.prepare(`SELECT u.id, u.name, u.email FROM client_assignments a JOIN users u ON u.id = a.user_id WHERE a.client_id = ? AND u.active = 1 ORDER BY u.name`).all(clientId);
  }

  function stats(ids) {
    const today = ctx.today();
    const mtd = perClientTotals(db, ids, startOfMonth(today), today);
    const last30 = perClientTotals(db, ids, addDays(today, -29), today);
    return { mtd, last30 };
  }

  function present(c, s, user) {
    const m = s.mtd.get(c.id);
    const out = {
      ...c,
      mtd: { spend: m.spend, leads: m.leads, cpl: m.cpl, budget_used_pct: c.monthly_budget > 0 ? (m.spend / c.monthly_budget) * 100 : null },
      last30: { spend: s.last30.get(c.id).spend, leads: s.last30.get(c.id).leads, cpl: s.last30.get(c.id).cpl },
    };
    if (user.role === 'client') { delete out.agency_fee; delete out.fee_type; delete out.notes; }
    return out;
  }

  r.get('/clients', requireAuth, (req, res) => {
    const status = ['active', 'archived', 'all'].includes(req.query.status) ? req.query.status : 'active';
    const s = scopeSql(db, req.user, 'c.id');
    const params = [...s.params];
    let where = `WHERE 1=1 ${s.sql}`;
    if (status !== 'all') { where += ' AND c.status = ?'; params.push(status); }
    if (req.query.q) { where += ' AND (c.business_name LIKE ? OR c.contact_person LIKE ? OR c.city LIKE ? OR c.industry LIKE ?)'; const q = `%${req.query.q}%`; params.push(q, q, q, q); }
    const rows = db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM alerts a WHERE a.client_id = c.id AND a.status = 'open') AS open_alerts
      FROM clients c ${where} ORDER BY c.business_name`).all(...params);
    const st = stats(rows.map((c) => c.id));
    res.json({ clients: rows.map((c) => ({ ...present(c, st, req.user), team: teamOf(c.id) })) });
  });

  r.post('/clients', requireAdmin, (req, res) => {
    const body = validate(clientSchema, req.body);
    const now = nowIso();
    const defaults = { monthly_budget: 0, target_cpl: 0, agency_fee: 0, fee_type: 'fixed' };
    const vals = FIELDS.map((f) => body[f] ?? defaults[f] ?? null);
    const res2 = db.prepare(`INSERT INTO clients (${FIELDS.join(', ')}, status, created_at, updated_at) VALUES (${FIELDS.map(() => '?').join(', ')}, 'active', ?, ?)`)
      .run(...vals, now, now);
    const id = Number(res2.lastInsertRowid);
    if (Array.isArray(req.body.team_ids)) {
      const ins = db.prepare("INSERT OR IGNORE INTO client_assignments (client_id, user_id) SELECT ?, id FROM users WHERE id = ? AND role = 'team'");
      for (const uid of req.body.team_ids) ins.run(id, Number(uid));
    }
    const c = db.prepare('SELECT * FROM clients WHERE id = ?').get(id);
    res.status(201).json({ client: { ...present(c, stats([id]), req.user), team: teamOf(id) } });
  });

  r.get('/clients/:id', requireAuth, (req, res) => {
    const c = assertClientAccess(db, req.user, req.params.id);
    const st = stats([c.id]);
    const out = { ...present(c, st, req.user), team: teamOf(c.id) };
    if (req.user.role !== 'client') {
      out.open_alerts = db.prepare("SELECT COUNT(*) FROM alerts WHERE client_id = ? AND status = 'open'").pluck().get(c.id);
      out.meta = db.prepare('SELECT ad_account_id, ad_account_name, status, last_synced_at, last_error, token_expires_at FROM meta_connections WHERE client_id = ?').get(c.id) || null;
    }
    if (req.user.role === 'admin') out.logins = db.prepare("SELECT id, name, email, active, last_login_at FROM users WHERE role = 'client' AND client_id = ?").all(c.id);
    res.json({ client: out });
  });

  r.patch('/clients/:id', requireStaff, (req, res) => {
    const c = assertClientWrite(db, req.user, req.params.id);
    const body = validate(clientSchema.partial(), req.body);
    const sets = [];
    const params = [];
    for (const f of FIELDS) {
      if (body[f] === undefined) continue;
      if (ADMIN_ONLY.includes(f) && req.user.role !== 'admin') throw new HttpError(403, 'Only an admin can change the agency fee.');
      sets.push(`${f} = ?`);
      params.push(body[f]);
    }
    if (sets.length) db.prepare(`UPDATE clients SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`).run(...params, nowIso(), c.id);
    const updated = db.prepare('SELECT * FROM clients WHERE id = ?').get(c.id);
    res.json({ client: { ...present(updated, stats([c.id]), req.user), team: teamOf(c.id) } });
  });

  r.post('/clients/:id/archive', requireAdmin, (req, res) => {
    const id = intParam(req.params.id);
    if (!db.prepare("UPDATE clients SET status = 'archived', updated_at = ? WHERE id = ?").run(nowIso(), id).changes) throw new HttpError(404, 'Client not found');
    res.json({ ok: true });
  });

  r.post('/clients/:id/restore', requireAdmin, (req, res) => {
    const id = intParam(req.params.id);
    if (!db.prepare("UPDATE clients SET status = 'active', updated_at = ? WHERE id = ?").run(nowIso(), id).changes) throw new HttpError(404, 'Client not found');
    res.json({ ok: true });
  });

  r.delete('/clients/:id', requireAdmin, (req, res) => {
    const id = intParam(req.params.id);
    const c = db.prepare('SELECT status FROM clients WHERE id = ?').get(id);
    if (!c) throw new HttpError(404, 'Client not found');
    if (c.status !== 'archived') throw new HttpError(400, 'Archive the client first. Only archived clients can be deleted permanently.');
    db.prepare('DELETE FROM clients WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  r.put('/clients/:id/team', requireAdmin, (req, res) => {
    const id = intParam(req.params.id);
    if (!db.prepare('SELECT 1 FROM clients WHERE id = ?').get(id)) throw new HttpError(404, 'Client not found');
    const ids = validate(z.object({ user_ids: z.array(z.coerce.number().int().positive()) }), req.body).user_ids;
    db.transaction(() => {
      db.prepare('DELETE FROM client_assignments WHERE client_id = ?').run(id);
      const ins = db.prepare("INSERT OR IGNORE INTO client_assignments (client_id, user_id) SELECT ?, id FROM users WHERE id = ? AND role = 'team'");
      for (const uid of ids) ins.run(id, uid);
    })();
    res.json({ team: teamOf(id) });
  });

  return r;
}
