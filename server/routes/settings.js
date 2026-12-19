import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin } from '../lib/auth.js';
import { validate, HttpError } from '../lib/http.js';
import { saveSettings } from '../db/index.js';
import { emailLayout } from '../lib/mailer.js';
import { metaEnabled } from '../config.js';
import { metaMode } from '../lib/meta.js';

const settingsSchema = z.object({
  agency_name: z.string().trim().min(1).max(120),
  agency_email: z.union([z.email(), z.literal('')]),
  agency_phone: z.string().trim().max(40),
  agency_address: z.string().trim().max(300),
  agency_state: z.string().trim().max(80),
  agency_gstin: z.string().trim().max(20),
  timezone: z.string().trim().refine((tz) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } }, 'is not a valid time zone'),
  country_code: z.string().regex(/^\d{1,4}$/, 'must be digits only, e.g. 91'),
  gst_rate: z.coerce.number().min(0).max(28),
  invoice_prefix: z.string().trim().regex(/^[A-Za-z0-9]{1,10}$/, 'must be 1-10 letters or numbers'),
  invoice_due_days: z.coerce.number().int().min(0).max(120),
  budget_alert_threshold: z.coerce.number().min(10).max(100),
  cpl_alert_window_days: z.coerce.number().int().min(1).max(90),
  no_leads_hours: z.coerce.number().int().min(1).max(720),
  auto_reports: z.boolean(),
  auto_email_reports: z.boolean(),
  email_alerts: z.boolean(),
}).partial();

export default function settingsRoutes(ctx) {
  const { db, config } = ctx;
  const r = Router();
  r.use('/settings', requireAdmin);

  r.get('/settings', (req, res) => {
    res.json({
      settings: ctx.settings(),
      system: {
        smtp_configured: ctx.mailer.configured,
        smtp_from: config.smtp.from,
        meta_enabled: metaEnabled(config),
        meta_mode: metaMode(ctx),
        meta_graph_version: config.meta.graphVersion,
        app_url: config.appUrl,
        webhook_url: `${config.appUrl}/api/meta/webhook`,
      },
    });
  });

  r.patch('/settings', (req, res) => {
    const patch = validate(settingsSchema, req.body);
    res.json({ settings: saveSettings(db, patch) });
  });

  r.get('/settings/email-log', (req, res) => {
    res.json({ emails: db.prepare('SELECT * FROM email_log ORDER BY id DESC LIMIT 100').all() });
  });

  r.post('/settings/test-email', async (req, res) => {
    const to = String(req.body?.to || '').trim();
    if (!z.email().safeParse(to).success) throw new HttpError(400, 'Enter a valid email address.');
    const s = ctx.settings();
    const result = await ctx.mailer.send({
      to, subject: 'Alfaiz CRM test email', kind: 'test',
      html: emailLayout({ title: 'Email is working', bodyHtml: '<p>This is a test email from Alfaiz CRM.</p>', appUrl: config.appUrl, agencyName: s.agency_name }),
      text: 'This is a test email from Alfaiz CRM.',
    });
    res.json({ ok: true, status: result.status });
  });

  return r;
}
