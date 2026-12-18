import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireStaff } from '../lib/auth.js';
import { validate, HttpError, intParam } from '../lib/http.js';
import { assertClientWrite, resolveClientIds } from '../lib/access.js';
import { previewPerformanceImport, commitPerformanceImport } from '../lib/performanceImport.js';
import { previewLeadsImport, commitLeadsImport } from '../lib/leadImport.js';
import { CsvFileError } from '../lib/csv.js';
import { pruneEmptyEntities } from '../lib/entities.js';

const bodySchema = z.object({
  client_id: z.coerce.number().int().positive('is required'),
  content: z.string({ message: 'is required' }).max(11 * 1024 * 1024, 'is larger than 10 MB'),
  filename: z.string().max(255).optional(),
  mapping: z.record(z.string(), z.union([z.number(), z.string(), z.null()])).optional(),
  date_order: z.enum(['dmy', 'mdy']).optional(),
});

const PREVIEW_ROWS = 300;

export const PERFORMANCE_TEMPLATE = [
  'Day,Campaign name,Ad set name,Ad name,Amount spent (INR),Impressions,Reach,Link clicks,Leads,Purchases,Purchases conversion value',
  '2026-12-01,Winter Sale - Leads,Pune 25-45,Carousel A,1250.50,15400,9800,210,14,2,5400',
  '2026-12-01,Winter Sale - Leads,Pune 25-45,Video B,980.00,12100,8200,150,9,1,2600',
].join('\n');

export const LEADS_TEMPLATE = [
  'created_time,full_name,phone_number,email,campaign_name,ad_name,what_service_are_you_interested_in?,city',
  '2026-12-01T10:15:00+05:30,Rahul Sharma,+919812345678,rahul@example.com,Winter Sale - Leads,Carousel A,Teeth whitening,Pune',
  '2026-12-01T12:40:00+05:30,Priya Nair,9876543210,priya@example.com,Winter Sale - Leads,Video B,Braces,Pune',
].join('\n');

export default function importRoutes(ctx) {
  const { db } = ctx;
  const r = Router();

  function trimPreview(p) {
    const rows = p.rows || [];
    // Show rows with problems first so they are easy to find, then the rest
    const problems = rows.filter((x) => x.errors?.length);
    const rest = rows.filter((x) => !x.errors?.length);
    return { ...p, rows: [...problems, ...rest].slice(0, PREVIEW_ROWS), rows_truncated: rows.length > PREVIEW_ROWS };
  }

  function handleCsvError(e) {
    if (e instanceof CsvFileError) throw new HttpError(400, e.message);
    throw e;
  }

  r.post('/imports/performance/preview', requireStaff, (req, res) => {
    const b = validate(bodySchema, req.body);
    assertClientWrite(db, req.user, b.client_id);
    res.json(trimPreview(previewPerformanceImport(db, b.client_id, b.content, { mapping: b.mapping, dateOrder: b.date_order, today: ctx.today() })));
  });

  r.post('/imports/performance/commit', requireStaff, (req, res) => {
    const b = validate(bodySchema, req.body);
    assertClientWrite(db, req.user, b.client_id);
    try {
      res.json(commitPerformanceImport(db, { user: req.user, clientId: b.client_id, filename: b.filename, content: b.content, mapping: b.mapping, dateOrder: b.date_order, today: ctx.today() }));
    } catch (e) { handleCsvError(e); }
  });

  r.post('/imports/leads/preview', requireStaff, (req, res) => {
    const b = validate(bodySchema, req.body);
    assertClientWrite(db, req.user, b.client_id);
    res.json(trimPreview(previewLeadsImport(db, b.client_id, b.content, { mapping: b.mapping, tz: ctx.tz(), now: ctx.now() })));
  });

  r.post('/imports/leads/commit', requireStaff, (req, res) => {
    const b = validate(bodySchema, req.body);
    assertClientWrite(db, req.user, b.client_id);
    try {
      res.json(commitLeadsImport(db, { user: req.user, clientId: b.client_id, filename: b.filename, content: b.content, mapping: b.mapping, tz: ctx.tz(), now: ctx.now() }));
    } catch (e) { handleCsvError(e); }
  });

  r.get('/imports', requireStaff, (req, res) => {
    const ids = resolveClientIds(db, req.user, req.query.client_id, { includeArchived: true });
    if (!ids.length) return res.json({ imports: [] });
    const rows = db.prepare(`SELECT i.*, c.business_name AS client_name, u.name AS created_by_name,
        (SELECT COUNT(*) FROM performance_records p WHERE p.import_id = i.id) + (SELECT COUNT(*) FROM leads l WHERE l.import_id = i.id) AS live_rows
      FROM imports i JOIN clients c ON c.id = i.client_id LEFT JOIN users u ON u.id = i.created_by
      WHERE i.client_id IN (${ids.map(() => '?').join(',')}) ORDER BY i.created_at DESC LIMIT 100`).all(...ids);
    res.json({ imports: rows });
  });

  // Undo an import: removes the rows that came from it
  r.delete('/imports/:id', requireStaff, (req, res) => {
    const imp = db.prepare('SELECT * FROM imports WHERE id = ?').get(intParam(req.params.id));
    if (!imp) throw new HttpError(404, 'Import not found');
    assertClientWrite(db, req.user, imp.client_id);
    const removed = db.transaction(() => {
      const a = db.prepare('DELETE FROM performance_records WHERE import_id = ?').run(imp.id).changes;
      const b = db.prepare('DELETE FROM leads WHERE import_id = ?').run(imp.id).changes;
      db.prepare('DELETE FROM imports WHERE id = ?').run(imp.id);
      pruneEmptyEntities(db, imp.client_id);
      return a + b;
    })();
    res.json({ ok: true, removed });
  });

  r.get('/imports/templates/:kind.csv', requireAuth, (req, res) => {
    const content = req.params.kind === 'leads' ? LEADS_TEMPLATE : req.params.kind === 'performance' ? PERFORMANCE_TEMPLATE : null;
    if (!content) throw new HttpError(404, 'Template not found');
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="alfaiz-${req.params.kind}-template.csv"`);
    res.send(content);
  });

  return r;
}
