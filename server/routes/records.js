import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireStaff } from '../lib/auth.js';
import { validate, HttpError, intParam } from '../lib/http.js';
import { resolveClientIds, assertClientWrite, assertClientAccess } from '../lib/access.js';
import { ensureAd, pruneEmptyEntities } from '../lib/entities.js';
import { recordCoverage } from '../lib/dedupe.js';
import { withMetrics } from '../../shared/metrics.js';
import { isValidISODate, addDays } from '../../shared/dates.js';
import { nowIso } from '../db/index.js';

const count = z.coerce.number({ message: 'must be a number' }).min(0, 'cannot be negative').max(1e12);
const recordSchema = z.object({
  client_id: z.coerce.number().int().positive('is required'),
  campaign: z.string().trim().min(1, 'is required').max(200),
  adset: z.string().trim().max(200).optional().nullable(),
  ad: z.string().trim().max(200).optional().nullable(),
  objective: z.string().trim().max(60).optional().nullable(),
  date_start: z.string().refine(isValidISODate, 'must be a valid date'),
  date_end: z.string().refine(isValidISODate, 'must be a valid date'),
  spend: count,
  impressions: count.default(0),
  reach: count.default(0),
  clicks: count.default(0),
  leads: count.default(0),
  conversions: count.default(0),
  revenue: count.default(0),
});

const SELECT = `
  SELECT r.*, a.name AS ad_name, s.name AS adset_name, c.name AS campaign_name, c.objective, cl.business_name AS client_name,
         a.id AS ad_id, s.id AS ad_set_id, c.id AS campaign_id, u.name AS created_by_name
  FROM performance_records r
  JOIN ads a ON a.id = r.ad_id JOIN ad_sets s ON s.id = a.ad_set_id JOIN campaigns c ON c.id = s.campaign_id
  JOIN clients cl ON cl.id = r.client_id LEFT JOIN users u ON u.id = r.created_by`;

export default function recordRoutes(ctx) {
  const { db } = ctx;
  const r = Router();

  function checkLogic(body, today) {
    if (body.date_end < body.date_start) throw new HttpError(400, 'End date must be on or after the start date.');
    if (body.date_end > addDays(today, 1)) throw new HttpError(400, 'Dates in the future are not allowed: ad results can only be entered for days that have happened.');
    if (body.reach > body.impressions && body.impressions > 0) throw new HttpError(400, 'Reach cannot be more than impressions (reach counts unique people, impressions count every view).');
    for (const f of ['impressions', 'reach', 'clicks', 'leads', 'conversions']) {
      if (!Number.isInteger(body[f])) throw new HttpError(400, `${f[0].toUpperCase()}${f.slice(1)} must be a whole number.`);
    }
  }

  function withCoverage(rows) {
    if (!rows.length) return rows;
    const adIds = [...new Set(rows.map((x) => x.ad_id))];
    const all = db.prepare(`SELECT id, ad_id, date_start, date_end, source, updated_at FROM performance_records WHERE ad_id IN (${adIds.map(() => '?').join(',')})`).all(...adIds);
    const cov = recordCoverage(all);
    return rows.map((row) => {
      const c = cov.get(row.id);
      return {
        ...row,
        ...withMetrics(row),
        coverage: c ? { counted: c.counted, total: c.total, superseded_by: [...c.supersededBy] } : null,
      };
    });
  }

  r.get('/records', requireAuth, (req, res) => {
    const clientIds = resolveClientIds(db, req.user, req.query.client_id, { includeArchived: true });
    if (!clientIds.length) return res.json({ records: [], total: 0, page: 1, pages: 1 });
    const where = [`r.client_id IN (${clientIds.map(() => '?').join(',')})`];
    const params = [...clientIds];
    if (req.query.source === 'demo') where.push('r.is_demo = 1');
    else if (['manual', 'csv', 'api'].includes(req.query.source)) { where.push('r.source = ? AND r.is_demo = 0'); params.push(req.query.source); }
    if (isValidISODate(req.query.from)) { where.push('r.date_end >= ?'); params.push(req.query.from); }
    if (isValidISODate(req.query.to)) { where.push('r.date_start <= ?'); params.push(req.query.to); }
    if (req.query.q) { where.push('(c.name LIKE ? OR s.name LIKE ? OR a.name LIKE ?)'); const q = `%${req.query.q}%`; params.push(q, q, q); }
    if (req.query.import_id) { where.push('r.import_id = ?'); params.push(Number(req.query.import_id)); }
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const page = Math.max(1, Number(req.query.page) || 1);
    const total = db.prepare(`SELECT COUNT(*) FROM performance_records r JOIN ads a ON a.id = r.ad_id JOIN ad_sets s ON s.id = a.ad_set_id JOIN campaigns c ON c.id = s.campaign_id WHERE ${where.join(' AND ')}`).pluck().get(...params);
    const rows = db.prepare(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY r.date_start DESC, c.name, s.name, a.name, r.id DESC LIMIT ? OFFSET ?`).all(...params, limit, (page - 1) * limit);
    res.json({ records: withCoverage(rows), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
  });

  r.get('/records/:id', requireAuth, (req, res) => {
    const row = db.prepare(`${SELECT} WHERE r.id = ?`).get(intParam(req.params.id));
    if (!row) throw new HttpError(404, 'Entry not found');
    assertClientAccess(db, req.user, row.client_id);
    res.json({ record: withCoverage([row])[0] });
  });

  r.post('/records', requireStaff, (req, res) => {
    const body = validate(recordSchema, req.body);
    assertClientWrite(db, req.user, body.client_id);
    checkLogic(body, ctx.today());
    const id = db.transaction(() => {
      const ids = ensureAd(db, body.client_id, { campaign: body.campaign, adset: body.adset, ad: body.ad, objective: body.objective });
      const dupe = db.prepare("SELECT id FROM performance_records WHERE ad_id = ? AND date_start = ? AND date_end = ? AND source = 'manual'").get(ids.ad_id, body.date_start, body.date_end);
      if (dupe) throw new HttpError(409, 'A manual entry for this ad and these dates already exists. Edit that entry instead.', { existing_id: dupe.id });
      const now = nowIso();
      const out = db.prepare(`INSERT INTO performance_records (client_id, ad_id, date_start, date_end, spend, impressions, reach, clicks, leads, conversions, revenue, source, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?)`).run(body.client_id, ids.ad_id, body.date_start, body.date_end, body.spend, body.impressions, body.reach, body.clicks, body.leads, body.conversions, body.revenue, req.user.id, now, now);
      return Number(out.lastInsertRowid);
    })();
    res.status(201).json({ record: withCoverage([db.prepare(`${SELECT} WHERE r.id = ?`).get(id)])[0] });
  });

  r.patch('/records/:id', requireStaff, (req, res) => {
    const id = intParam(req.params.id);
    const existing = db.prepare(`${SELECT} WHERE r.id = ?`).get(id);
    if (!existing) throw new HttpError(404, 'Entry not found');
    assertClientWrite(db, req.user, existing.client_id);
    if (existing.source !== 'manual') throw new HttpError(400, `Only manual entries can be edited. This entry came from ${existing.source.toUpperCase()}; delete it or re-import instead.`);
    const merged = {
      client_id: existing.client_id, campaign: existing.campaign_name, adset: existing.adset_name, ad: existing.ad_name,
      date_start: existing.date_start, date_end: existing.date_end, spend: existing.spend, impressions: existing.impressions, reach: existing.reach,
      clicks: existing.clicks, leads: existing.leads, conversions: existing.conversions, revenue: existing.revenue, ...req.body, client_id: existing.client_id,
    };
    const body = validate(recordSchema, merged);
    checkLogic(body, ctx.today());
    db.transaction(() => {
      const ids = ensureAd(db, existing.client_id, { campaign: body.campaign, adset: body.adset, ad: body.ad, objective: body.objective });
      const dupe = db.prepare("SELECT id FROM performance_records WHERE ad_id = ? AND date_start = ? AND date_end = ? AND source = 'manual' AND id <> ?").get(ids.ad_id, body.date_start, body.date_end, id);
      if (dupe) throw new HttpError(409, 'Another manual entry for this ad and these dates already exists.', { existing_id: dupe.id });
      db.prepare(`UPDATE performance_records SET ad_id = ?, date_start = ?, date_end = ?, spend = ?, impressions = ?, reach = ?, clicks = ?, leads = ?, conversions = ?, revenue = ?, updated_at = ? WHERE id = ?`)
        .run(ids.ad_id, body.date_start, body.date_end, body.spend, body.impressions, body.reach, body.clicks, body.leads, body.conversions, body.revenue, nowIso(), id);
      pruneEmptyEntities(db, existing.client_id);
    })();
    res.json({ record: withCoverage([db.prepare(`${SELECT} WHERE r.id = ?`).get(id)])[0] });
  });

  r.delete('/records/:id', requireStaff, (req, res) => {
    const id = intParam(req.params.id);
    const existing = db.prepare('SELECT * FROM performance_records WHERE id = ?').get(id);
    if (!existing) throw new HttpError(404, 'Entry not found');
    assertClientWrite(db, req.user, existing.client_id);
    db.transaction(() => {
      db.prepare('DELETE FROM performance_records WHERE id = ?').run(id);
      pruneEmptyEntities(db, existing.client_id);
    })();
    res.json({ ok: true });
  });

  return r;
}
