import { Router } from 'express';
import { requireStaff } from '../lib/auth.js';
import { HttpError, intParam } from '../lib/http.js';
import { resolveClientIds, assertClientAccess } from '../lib/access.js';
import { evaluateAlerts } from '../lib/alerts.js';
import { nowIso } from '../db/index.js';

export default function alertRoutes(ctx) {
  const { db } = ctx;
  const r = Router();
  let lastRun = 0;

  function refresh(force = false) {
    if (!force && Date.now() - lastRun < 60000) return;
    lastRun = Date.now();
    evaluateAlerts(db, ctx.settings(), ctx.now());
  }

  r.get('/alerts', requireStaff, (req, res) => {
    refresh();
    const ids = resolveClientIds(db, req.user, req.query.client_id, { includeArchived: true });
    if (!ids.length) return res.json({ alerts: [], counts: { open: 0, dismissed: 0, resolved: 0 } });
    const status = ['open', 'dismissed', 'resolved', 'all'].includes(req.query.status) ? req.query.status : 'open';
    const ph = ids.map(() => '?').join(',');
    const rows = db.prepare(`SELECT a.*, c.business_name AS client_name FROM alerts a JOIN clients c ON c.id = a.client_id
      WHERE a.client_id IN (${ph}) ${status === 'all' ? '' : 'AND a.status = ?'}
      ORDER BY a.status = 'open' DESC, a.severity = 'critical' DESC, a.updated_at DESC LIMIT 300`).all(...ids, ...(status === 'all' ? [] : [status]));
    const counts = { open: 0, dismissed: 0, resolved: 0 };
    for (const c of db.prepare(`SELECT status, COUNT(*) AS n FROM alerts WHERE client_id IN (${ph}) GROUP BY status`).all(...ids)) counts[c.status] = c.n;
    res.json({ alerts: rows.map((a) => ({ ...a, data: JSON.parse(a.data_json), data_json: undefined })), counts });
  });

  r.post('/alerts/check', requireStaff, (req, res) => {
    refresh(true);
    res.json({ ok: true });
  });

  function setStatus(req, status) {
    const a = db.prepare('SELECT * FROM alerts WHERE id = ?').get(intParam(req.params.id));
    if (!a) throw new HttpError(404, 'Alert not found');
    assertClientAccess(db, req.user, a.client_id);
    db.prepare('UPDATE alerts SET status = ?, updated_at = ? WHERE id = ?').run(status, nowIso(), a.id);
  }

  r.post('/alerts/:id/dismiss', requireStaff, (req, res) => { setStatus(req, 'dismissed'); res.json({ ok: true }); });
  r.post('/alerts/:id/reopen', requireStaff, (req, res) => { setStatus(req, 'open'); res.json({ ok: true }); });

  return r;
}
