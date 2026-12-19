import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { requireAuth, requireStaff } from '../lib/auth.js';
import { validate, HttpError, intParam } from '../lib/http.js';
import { resolveClientIds, assertClientAccess, assertClientWrite } from '../lib/access.js';
import { campaignTree } from '../lib/analytics.js';
import { parseRange } from '../lib/context.js';
import { randomToken } from '../lib/crypto.js';

const ALLOWED_TYPES = {
  'image/jpeg': ['image', '.jpg'], 'image/png': ['image', '.png'], 'image/webp': ['image', '.webp'], 'image/gif': ['image', '.gif'],
  'video/mp4': ['video', '.mp4'], 'video/webm': ['video', '.webm'], 'video/quicktime': ['video', '.mov'],
};

export default function campaignRoutes(ctx) {
  const { db, config } = ctx;
  const r = Router();
  fs.mkdirSync(config.uploadsDir, { recursive: true });
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024, files: 1 } });

  function adWithClient(adId) {
    return db.prepare(`SELECT a.*, c.client_id FROM ads a JOIN ad_sets s ON s.id = a.ad_set_id JOIN campaigns c ON c.id = s.campaign_id WHERE a.id = ?`).get(adId);
  }

  r.get('/campaigns', requireAuth, (req, res) => {
    const range = parseRange(req.query, ctx.today());
    const clientIds = resolveClientIds(db, req.user, req.query.client_id, { includeArchived: Boolean(req.query.client_id) });
    const source = ['manual', 'csv', 'api', 'demo'].includes(req.query.source) ? req.query.source : undefined;
    const status = ['active', 'paused', 'completed'].includes(req.query.status) ? req.query.status : undefined;
    const tree = campaignTree(db, clientIds, {
      ...range, source, status, objective: req.query.objective || undefined, includeEmpty: req.query.include_empty === '1', q: req.query.q,
    });
    res.json({ range, ...tree });
  });

  // Names for the manual-entry and lead forms (autocomplete)
  r.get('/campaigns/options', requireAuth, (req, res) => {
    const c = assertClientAccess(db, req.user, req.query.client_id);
    const rows = db.prepare(`SELECT p.id AS campaign_id, p.name AS campaign, p.objective, s.id AS ad_set_id, s.name AS adset, a.id AS ad_id, a.name AS ad
      FROM campaigns p LEFT JOIN ad_sets s ON s.campaign_id = p.id LEFT JOIN ads a ON a.ad_set_id = s.id WHERE p.client_id = ? ORDER BY p.name, s.name, a.name`).all(c.id);
    const campaigns = new Map();
    for (const row of rows) {
      if (!campaigns.has(row.campaign_id)) campaigns.set(row.campaign_id, { id: row.campaign_id, name: row.campaign, objective: row.objective, adsets: new Map() });
      const camp = campaigns.get(row.campaign_id);
      if (row.ad_set_id) {
        if (!camp.adsets.has(row.ad_set_id)) camp.adsets.set(row.ad_set_id, { id: row.ad_set_id, name: row.adset, ads: [] });
        if (row.ad_id) camp.adsets.get(row.ad_set_id).ads.push({ id: row.ad_id, name: row.ad });
      }
    }
    res.json({ campaigns: [...campaigns.values()].map((c2) => ({ ...c2, adsets: [...c2.adsets.values()] })) });
  });

  const statusSchema = z.object({
    status: z.enum(['active', 'paused', 'completed']).optional(),
    objective: z.string().trim().max(60).optional().nullable(),
  });

  r.patch('/campaigns/:id', requireStaff, (req, res) => {
    const id = intParam(req.params.id);
    const camp = db.prepare('SELECT * FROM campaigns WHERE id = ?').get(id);
    if (!camp) throw new HttpError(404, 'Campaign not found');
    assertClientWrite(db, req.user, camp.client_id);
    const body = validate(statusSchema, req.body);
    db.prepare('UPDATE campaigns SET status = ?, objective = ? WHERE id = ?').run(body.status ?? camp.status, body.objective !== undefined ? body.objective || null : camp.objective, id);
    res.json({ campaign: db.prepare('SELECT * FROM campaigns WHERE id = ?').get(id) });
  });

  r.patch('/adsets/:id', requireStaff, (req, res) => {
    const id = intParam(req.params.id);
    const row = db.prepare('SELECT s.*, c.client_id FROM ad_sets s JOIN campaigns c ON c.id = s.campaign_id WHERE s.id = ?').get(id);
    if (!row) throw new HttpError(404, 'Ad set not found');
    assertClientWrite(db, req.user, row.client_id);
    const body = validate(statusSchema, req.body);
    if (body.status) db.prepare('UPDATE ad_sets SET status = ? WHERE id = ?').run(body.status, id);
    res.json({ ok: true });
  });

  r.patch('/ads/:id', requireStaff, (req, res) => {
    const ad = adWithClient(intParam(req.params.id));
    if (!ad) throw new HttpError(404, 'Ad not found');
    assertClientWrite(db, req.user, ad.client_id);
    const body = validate(statusSchema, req.body);
    if (body.status) db.prepare('UPDATE ads SET status = ? WHERE id = ?').run(body.status, ad.id);
    res.json({ ok: true });
  });

  r.post('/ads/:id/thumbnail', requireStaff, upload.single('file'), (req, res) => {
    const ad = adWithClient(intParam(req.params.id));
    if (!ad) throw new HttpError(404, 'Ad not found');
    assertClientWrite(db, req.user, ad.client_id);
    if (!req.file) throw new HttpError(400, 'Choose an image or video file.');
    const type = ALLOWED_TYPES[req.file.mimetype];
    if (!type) throw new HttpError(400, 'Only JPG, PNG, WEBP, GIF images or MP4, WEBM, MOV videos are allowed.');
    // Check the file really is what it claims to be (magic bytes)
    const b = req.file.buffer;
    const looksOk = type[0] === 'video'
      ? b.length > 12 && (b.slice(4, 8).toString() === 'ftyp' || b.slice(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])))
      : (b[0] === 0xff && b[1] === 0xd8) || b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) || (b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP') || b.slice(0, 3).toString() === 'GIF';
    if (!looksOk) throw new HttpError(400, 'The file content does not match its type.');
    const filename = `ad-${ad.id}-${randomToken(8)}${type[1]}`;
    fs.writeFileSync(path.join(config.uploadsDir, filename), b);
    if (ad.thumbnail_file) fs.rmSync(path.join(config.uploadsDir, path.basename(ad.thumbnail_file)), { force: true });
    db.prepare('UPDATE ads SET thumbnail_file = ?, thumbnail_type = ? WHERE id = ?').run(filename, type[0], ad.id);
    res.json({ thumbnail: { type: type[0], url: `/api/ads/${ad.id}/thumbnail?v=${filename.slice(-12)}` } });
  });

  r.delete('/ads/:id/thumbnail', requireStaff, (req, res) => {
    const ad = adWithClient(intParam(req.params.id));
    if (!ad) throw new HttpError(404, 'Ad not found');
    assertClientWrite(db, req.user, ad.client_id);
    if (ad.thumbnail_file) fs.rmSync(path.join(config.uploadsDir, path.basename(ad.thumbnail_file)), { force: true });
    db.prepare('UPDATE ads SET thumbnail_file = NULL, thumbnail_type = NULL WHERE id = ?').run(ad.id);
    res.json({ ok: true });
  });

  r.get('/ads/:id/thumbnail', requireAuth, (req, res) => {
    const ad = adWithClient(intParam(req.params.id));
    if (!ad || !ad.thumbnail_file) throw new HttpError(404, 'No thumbnail');
    assertClientAccess(db, req.user, ad.client_id);
    res.set('Cache-Control', 'private, max-age=3600');
    res.sendFile(path.join(config.uploadsDir, path.basename(ad.thumbnail_file)));
  });

  return r;
}
