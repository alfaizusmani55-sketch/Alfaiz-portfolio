import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireStaff } from '../lib/auth.js';
import { validate, HttpError, intParam } from '../lib/http.js';
import { resolveClientIds, assertClientAccess, assertClientWrite } from '../lib/access.js';
import { createReport, getReport, buildReportData, defaultPeriod, reportShareUrl } from '../lib/reports.js';
import { renderReportPdf } from '../lib/pdf.js';
import { emailLayout, escapeHtml } from '../lib/mailer.js';
import { randomToken } from '../lib/crypto.js';
import { isValidISODate, spanDays } from '../../shared/dates.js';
import { fmtMoney, fmtCost, fmtInt } from '../../shared/format.js';
import { nowIso } from '../db/index.js';

const createSchema = z.object({
  client_id: z.coerce.number().int().positive('is required'),
  period_type: z.enum(['weekly', 'monthly', 'custom']),
  from: z.string().refine(isValidISODate, 'must be a valid date').optional(),
  to: z.string().refine(isValidISODate, 'must be a valid date').optional(),
});

export function reportFilename(report) {
  const name = report.data.client.business_name.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '');
  return `Alfaiz-${report.period_type}-report-${name}-${report.date_start}-to-${report.date_end}.pdf`;
}

export function reportEmailHtml(report, link, agencyName, appUrl, message) {
  const d = report.data;
  const t = d.totals;
  const row = (k, v) => `<tr><td style="padding:6px 0;color:#5B6B66">${k}</td><td style="padding:6px 0;text-align:right;font-weight:600">${v}</td></tr>`;
  return emailLayout({
    title: `${d.client.business_name}: ${report.period_type === 'weekly' ? 'Weekly' : report.period_type === 'monthly' ? 'Monthly' : ''} report (${escapeHtml(d.period.label)})`,
    appUrl,
    agencyName,
    bodyHtml: `
      ${message ? `<p style="margin:0 0 12px">${escapeHtml(message).replace(/\n/g, '<br>')}</p>` : ''}
      <p style="margin:0 0 16px;line-height:1.5">${escapeHtml(d.summary)}</p>
      <table role="presentation" width="100%" style="border-top:1px solid #E2E8E5;border-bottom:1px solid #E2E8E5;margin-bottom:16px">
        ${row('Ad spend', fmtMoney(t.spend))}${row('Leads', fmtInt(t.leads))}${row('Cost per lead', fmtCost(t.cpl))}
        ${d.best ? row('Best ad', escapeHtml(d.best.name)) : ''}
      </table>
      <p><a href="${link}" style="display:inline-block;background:#0F7A5F;color:#fff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600">View full report</a></p>
      <p style="color:#5B6B66;font-size:13px">The PDF version is attached.</p>`,
  });
}

export default function reportRoutes(ctx) {
  const { db, config } = ctx;
  const r = Router();

  function load(id, user) {
    const rep = getReport(db, id);
    if (!rep) throw new HttpError(404, 'Report not found');
    assertClientAccess(db, user, rep.client_id);
    return rep;
  }

  function present(rep) {
    return { ...rep, share_url: reportShareUrl(config.appUrl, rep.share_token) };
  }

  r.get('/reports', requireAuth, (req, res) => {
    const ids = resolveClientIds(db, req.user, req.query.client_id, { includeArchived: true });
    if (!ids.length) return res.json({ reports: [] });
    const rows = db.prepare(`SELECT r.id, r.client_id, r.period_type, r.date_start, r.date_end, r.share_token, r.auto_generated, r.created_at, r.emailed_at, r.emailed_to,
        c.business_name AS client_name, u.name AS created_by_name, r.data_json
      FROM reports r JOIN clients c ON c.id = r.client_id LEFT JOIN users u ON u.id = r.created_by
      WHERE r.client_id IN (${ids.map(() => '?').join(',')}) ORDER BY r.date_end DESC, r.id DESC LIMIT 300`).all(...ids);
    res.json({
      reports: rows.map(({ data_json: dj, ...row }) => {
        const d = JSON.parse(dj);
        return { ...row, share_url: reportShareUrl(config.appUrl, row.share_token), totals: { spend: d.totals.spend, leads: d.totals.leads, cpl: d.totals.cpl }, changes: { leads: d.changes.leads, cpl: d.changes.cpl } };
      }),
    });
  });

  r.post('/reports', requireStaff, (req, res) => {
    const body = validate(createSchema, req.body);
    const client = assertClientWrite(db, req.user, body.client_id);
    let { from, to } = body;
    if (body.period_type !== 'custom' && (!from || !to)) ({ from, to } = defaultPeriod(body.period_type, ctx.today()));
    if (!from || !to) throw new HttpError(400, 'Choose a start and end date for a custom report.');
    if (from > to) throw new HttpError(400, 'The start date must be on or before the end date.');
    if (spanDays(from, to) > 366) throw new HttpError(400, 'Reports can cover at most one year.');
    const s = ctx.settings();
    const rep = createReport(db, { client, periodType: body.period_type, from, to, userId: req.user.id, tz: s.timezone, agencyName: s.agency_name });
    res.status(201).json({ report: present(rep) });
  });

  r.get('/reports/:id', requireAuth, (req, res) => {
    res.json({ report: present(load(intParam(req.params.id), req.user)) });
  });

  r.post('/reports/:id/regenerate', requireStaff, (req, res) => {
    const rep = load(intParam(req.params.id), req.user);
    const client = assertClientWrite(db, req.user, rep.client_id);
    const s = ctx.settings();
    const data = buildReportData(db, client, { periodType: rep.period_type, from: rep.date_start, to: rep.date_end, tz: s.timezone, agencyName: s.agency_name });
    db.prepare('UPDATE reports SET data_json = ? WHERE id = ?').run(JSON.stringify(data), rep.id);
    res.json({ report: present(getReport(db, rep.id)) });
  });

  r.post('/reports/:id/rotate-link', requireStaff, (req, res) => {
    const rep = load(intParam(req.params.id), req.user);
    assertClientWrite(db, req.user, rep.client_id);
    db.prepare('UPDATE reports SET share_token = ? WHERE id = ?').run(randomToken(24), rep.id);
    res.json({ report: present(getReport(db, rep.id)) });
  });

  r.delete('/reports/:id', requireStaff, (req, res) => {
    const rep = load(intParam(req.params.id), req.user);
    assertClientWrite(db, req.user, rep.client_id);
    db.prepare('DELETE FROM reports WHERE id = ?').run(rep.id);
    res.json({ ok: true });
  });

  r.get('/reports/:id/pdf', requireAuth, async (req, res) => {
    const rep = load(intParam(req.params.id), req.user);
    const pdf = await renderReportPdf(rep, ctx.settings());
    res.set('Content-Type', 'application/pdf');
    res.set('Content-Disposition', `${req.query.inline ? 'inline' : 'attachment'}; filename="${reportFilename(rep)}"`);
    res.send(pdf);
  });

  r.post('/reports/:id/email', requireStaff, async (req, res) => {
    const rep = load(intParam(req.params.id), req.user);
    assertClientWrite(db, req.user, rep.client_id);
    if (rep.data.hasDemoData) throw new HttpError(400, 'This report includes Meta demo data (sample numbers, not real results), so it cannot be emailed. Remove the demo data or connect the real ad account, then create the report again.');
    const body = validate(z.object({ to: z.string().trim().max(500).optional(), message: z.string().max(2000).optional() }), req.body);
    const to = (body.to || rep.client_email || '').split(/[,;\s]+/).filter(Boolean);
    if (!to.length) throw new HttpError(400, 'This client has no email address. Add one to the client or type an address.');
    for (const addr of to) if (!z.email().safeParse(addr).success) throw new HttpError(400, `"${addr}" is not a valid email address.`);
    const s = ctx.settings();
    const link = reportShareUrl(config.appUrl, rep.share_token);
    const pdf = await renderReportPdf(rep, s);
    const result = await ctx.mailer.send({
      to: to.join(', '),
      subject: `${rep.data.client.business_name} – ${rep.period_type === 'monthly' ? 'Monthly' : rep.period_type === 'weekly' ? 'Weekly' : ''} ads report (${rep.data.period.label})`,
      html: reportEmailHtml(rep, link, s.agency_name, config.appUrl, body.message),
      text: `${rep.data.summary}\n\nView the full report: ${link}`,
      attachments: [{ filename: reportFilename(rep), content: pdf, contentType: 'application/pdf' }],
      kind: 'report',
      relatedId: rep.id,
    });
    db.prepare('UPDATE reports SET emailed_at = ?, emailed_to = ? WHERE id = ?').run(nowIso(), to.join(', '), rep.id);
    res.json({ ok: true, status: result.status, to });
  });

  return r;
}
