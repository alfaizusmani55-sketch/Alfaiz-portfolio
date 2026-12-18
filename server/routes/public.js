// Shareable report links: anyone with the secret link can view that one report (read-only).
import path from 'node:path';
import { Router } from 'express';
import { HttpError } from '../lib/http.js';
import { getReport } from '../lib/reports.js';
import { renderReportPdf } from '../lib/pdf.js';
import { reportFilename } from './reports.js';

export default function publicRoutes(ctx) {
  const { db, config } = ctx;
  const r = Router();

  function byToken(token) {
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(String(token))) throw new HttpError(404, 'Report not found');
    const id = db.prepare('SELECT id FROM reports WHERE share_token = ?').pluck().get(token);
    if (!id) throw new HttpError(404, 'This report link is not valid or has been replaced.');
    return getReport(db, id);
  }

  function publicThumb(t, token) {
    return t ? { type: t.type, url: t.url.replace(/^\/api\/ads\/(\d+)\/thumbnail(\?.*)?$/, `/api/public/reports/${token}/thumbnail/$1$2`) } : null;
  }

  r.get('/public/reports/:token', (req, res) => {
    const rep = byToken(req.params.token);
    const d = rep.data;
    res.set('X-Robots-Tag', 'noindex, nofollow');
    res.json({
      report: {
        period_type: rep.period_type, date_start: rep.date_start, date_end: rep.date_end, created_at: rep.created_at,
        data: {
          ...d,
          best: d.best ? { ...d.best, thumbnail: publicThumb(d.best.thumbnail, req.params.token) } : null,
          worst: d.worst ? { ...d.worst, thumbnail: publicThumb(d.worst.thumbnail, req.params.token) } : null,
        },
      },
      agency: { name: ctx.settings().agency_name, email: ctx.settings().agency_email, phone: ctx.settings().agency_phone },
    });
  });

  r.get('/public/reports/:token/pdf', async (req, res) => {
    const rep = byToken(req.params.token);
    const pdf = await renderReportPdf(rep, ctx.settings());
    res.set('Content-Type', 'application/pdf');
    res.set('Content-Disposition', `attachment; filename="${reportFilename(rep)}"`);
    res.send(pdf);
  });

  // Only the best/worst ad thumbnails that appear in this report can be fetched
  r.get('/public/reports/:token/thumbnail/:adId', (req, res) => {
    const rep = byToken(req.params.token);
    const adId = Number(req.params.adId);
    if (![rep.data.best?.id, rep.data.worst?.id].includes(adId)) throw new HttpError(404, 'Not found');
    const ad = db.prepare('SELECT a.thumbnail_file, c.client_id FROM ads a JOIN ad_sets s ON s.id = a.ad_set_id JOIN campaigns c ON c.id = s.campaign_id WHERE a.id = ?').get(adId);
    if (!ad || !ad.thumbnail_file || ad.client_id !== rep.client_id) throw new HttpError(404, 'Not found');
    res.sendFile(path.join(config.uploadsDir, path.basename(ad.thumbnail_file)));
  });

  return r;
}
