// Background jobs: run every 15 minutes while the server is running.
//  - check alert rules (and email admins about new alerts if enabled)
//  - create weekly reports every Monday and monthly reports on the 1st (if enabled)
//  - sync connected Meta ad accounts (ad results + new leads) every hour, in demo or live mode
import { evaluateAlerts } from './lib/alerts.js';
import { createReport, reportShareUrl } from './lib/reports.js';
import { renderReportPdf } from './lib/pdf.js';
import { emailLayout, escapeHtml } from './lib/mailer.js';
import { getFacts, totalsOf } from './lib/analytics.js';
import { lastFullWeek, lastFullMonth } from '../shared/dates.js';
import { reportEmailHtml, reportFilename } from './routes/reports.js';
import { syncAllMeta, metaMode } from './lib/meta.js';
import { nowIso } from './db/index.js';

export async function runAutoReports(ctx) {
  const { db, config } = ctx;
  const s = ctx.settings();
  const today = ctx.today();
  const created = [];
  const periods = [['weekly', lastFullWeek(today)], ['monthly', lastFullMonth(today)]];
  const clients = db.prepare("SELECT * FROM clients WHERE status = 'active'").all();
  for (const client of clients) {
    for (const [type, p] of periods) {
      const exists = db.prepare('SELECT 1 FROM reports WHERE client_id = ? AND period_type = ? AND date_start = ? AND date_end = ?').get(client.id, type, p.from, p.to);
      if (exists) continue;
      const t = totalsOf(getFacts(db, [client.id], p));
      if (t.spend === 0 && t.leads === 0) continue; // nothing to report
      const rep = createReport(db, { client, periodType: type, from: p.from, to: p.to, auto: true, tz: s.timezone, agencyName: s.agency_name });
      created.push(rep);
      // Reports with Meta demo data are never emailed to clients
      if (s.auto_email_reports && client.email && !rep.data.hasDemoData) {
        try {
          const link = reportShareUrl(config.appUrl, rep.share_token);
          await ctx.mailer.send({
            to: client.email,
            subject: `${client.business_name} – ${type === 'weekly' ? 'Weekly' : 'Monthly'} ads report (${rep.data.period.label})`,
            html: reportEmailHtml(rep, link, s.agency_name, config.appUrl),
            text: `${rep.data.summary}\n\n${link}`,
            attachments: [{ filename: reportFilename(rep), content: await renderReportPdf(rep, s), contentType: 'application/pdf' }],
            kind: 'report', relatedId: rep.id,
          });
          db.prepare('UPDATE reports SET emailed_at = ?, emailed_to = ? WHERE id = ?').run(nowIso(), client.email, rep.id);
        } catch (e) {
          console.error('[jobs] report email failed', e.message);
        }
      }
    }
  }
  return created;
}

export async function emailNewAlerts(ctx, fresh) {
  const s = ctx.settings();
  if (!s.email_alerts || !fresh.length) return;
  const admins = ctx.db.prepare("SELECT email FROM users WHERE role = 'admin' AND active = 1").pluck().all();
  if (!admins.length) return;
  const items = fresh.map((a) => `<li style="margin-bottom:8px"><b>${escapeHtml(a.client_name)}</b>: ${escapeHtml(a.title)}<br><span style="color:#5B6B66">${escapeHtml(a.message)}</span></li>`).join('');
  try {
    await ctx.mailer.send({
      to: admins.join(', '),
      subject: `Alfaiz CRM: ${fresh.length} new alert${fresh.length > 1 ? 's' : ''}`,
      html: emailLayout({ title: 'New alerts', bodyHtml: `<ul style="padding-left:18px">${items}</ul><p><a href="${ctx.config.appUrl}/alerts">Open alerts</a></p>`, appUrl: ctx.config.appUrl, agencyName: s.agency_name }),
      text: fresh.map((a) => `${a.client_name}: ${a.title} – ${a.message}`).join('\n'),
      kind: 'alert',
    });
    const mark = ctx.db.prepare('UPDATE alerts SET emailed_at = ? WHERE id = ?');
    for (const a of fresh) mark.run(nowIso(), a.id);
  } catch (e) {
    console.error('[jobs] alert email failed', e.message);
  }
}

export function startJobs(ctx) {
  let running = false;
  let lastMetaSync = 0;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const s = ctx.settings();
      const fresh = evaluateAlerts(ctx.db, s, ctx.now());
      await emailNewAlerts(ctx, fresh);
      if (s.auto_reports) await runAutoReports(ctx);
      if (metaMode(ctx) !== 'off' && Date.now() - lastMetaSync > 3600 * 1000) {
        lastMetaSync = Date.now();
        await syncAllMeta(ctx);
      }
    } catch (e) {
      console.error('[jobs] error', e);
    } finally {
      running = false;
    }
  };
  const first = setTimeout(tick, 3000);
  const every = setInterval(tick, 15 * 60 * 1000);
  first.unref?.();
  every.unref?.();
  return () => { clearTimeout(first); clearInterval(every); };
}
