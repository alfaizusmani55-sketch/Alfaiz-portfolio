// Leads pipeline, reports (PDF, share link, email), alerts and billing.
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { makeTestApp, fixture, USERS } from '../helpers.js';
import { runAutoReports, emailNewAlerts } from '../../server/jobs.js';
import { evaluateAlerts, noLeadsCondition } from '../../server/lib/alerts.js';

let t;
let admin;
beforeEach(async () => {
  t = makeTestApp();
  admin = await t.login('admin');
});

const binary = (res, cb) => {
  const chunks = [];
  res.on('data', (c) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};
const userId = (who) => t.db.prepare('SELECT id FROM users WHERE email = ?').pluck().get(USERS[who]);

describe('leads', () => {
  it('adds a lead by hand with form answers, campaign and ad', async () => {
    const camp = t.db.prepare("SELECT id FROM campaigns WHERE client_id = 1 AND name LIKE 'Weekend Brunch%'").pluck().get();
    const res = await admin.post('/api/leads', {
      client_id: 1, name: 'Asha Verma', phone: '98123 45678', email: 'asha@example.com', campaign_id: camp,
      form_answers: { 'Party size': '6', 'Preferred day': 'Sunday' }, note: 'Called from walk-in board',
    });
    expect(res.status).toBe(201);
    const lead = res.body.lead;
    expect(lead).toMatchObject({ name: 'Asha Verma', stage: 'new', source: 'manual', client_id: 1, campaign_id: camp });
    expect(lead.form_answers).toEqual({ 'Party size': '6', 'Preferred day': 'Sunday' });
    const full = (await admin.get(`/api/leads/${lead.id}`)).body;
    expect(full.notes.map((n) => n.body)).toEqual(expect.arrayContaining(['Called from walk-in board', expect.stringMatching(/added manually/)]));
  });

  it('validates leads', async () => {
    expect((await admin.post('/api/leads', { client_id: 1 })).status).toBe(400);
    expect((await admin.post('/api/leads', { client_id: 1, name: 'X', email: 'not-an-email' })).status).toBe(400);
    expect((await admin.post('/api/leads', { client_id: 1, name: 'X', created_at: '2027-01-05T10:00:00Z' })).body.error).toMatch(/future/);
    const otherCamp = t.db.prepare('SELECT id FROM campaigns WHERE client_id = 2 LIMIT 1').pluck().get();
    expect((await admin.post('/api/leads', { client_id: 1, name: 'X', campaign_id: otherCamp })).body.error).toMatch(/does not belong/);
    expect((await admin.post('/api/leads', { client_id: 1, name: 'X', stage: 'won' })).status).toBe(400);
  });

  it('assigns only to team members who work on the client', async () => {
    const lead = (await admin.post('/api/leads', { client_id: 1, name: 'Assign Me' })).body.lead;
    expect((await admin.patch(`/api/leads/${lead.id}`, { assigned_to: userId('rohan') })).status).toBe(400); // Rohan is not on Greenleaf
    const ok = await admin.patch(`/api/leads/${lead.id}`, { assigned_to: userId('sana') });
    expect(ok.body.lead.assignee_name).toMatch(/Sana/);
    const sana = await t.login('sana');
    const mine = (await sana.get('/api/leads?assigned_to=me')).body.leads;
    expect(mine.some((l) => l.id === lead.id)).toBe(true);
  });

  it('moves through the pipeline (drag and drop) and keeps the drop position', async () => {
    const a = (await admin.post('/api/leads', { client_id: 1, name: 'Lead A' })).body.lead;
    const b = (await admin.post('/api/leads', { client_id: 1, name: 'Lead B' })).body.lead;
    const before = (await admin.get('/api/leads/board?client_id=1')).body.columns;
    const count = (cols, s) => cols.find((c) => c.id === s).total;
    expect((await admin.post(`/api/leads/${b.id}/move`, { stage: 'contacted' })).status).toBe(200);
    expect((await admin.post(`/api/leads/${a.id}/move`, { stage: 'contacted', before_id: b.id })).status).toBe(200);
    const after = (await admin.get('/api/leads/board?client_id=1')).body.columns;
    expect(count(after, 'new')).toBe(count(before, 'new') - 2);
    expect(count(after, 'contacted')).toBe(count(before, 'contacted') + 2);
    const contacted = after.find((c) => c.id === 'contacted').leads.map((l) => l.id);
    expect(contacted.indexOf(a.id)).toBeLessThan(contacted.indexOf(b.id));
    expect(contacted.slice(0, 2)).toEqual([a.id, b.id]);
    // The stage change is recorded in the history
    const notes = (await admin.get(`/api/leads/${a.id}`)).body.notes;
    expect(notes[0].body).toMatch(/Stage changed from New to Contacted/);
    // Every stage of the pipeline works
    for (const s of ['interested', 'converted', 'lost', 'new']) {
      expect((await admin.post(`/api/leads/${a.id}/move`, { stage: s })).body.lead.stage).toBe(s);
    }
    expect((await admin.post(`/api/leads/${a.id}/move`, { stage: 'archived' })).status).toBe(400);
  });

  it('follow-up dates show up as reminders when due', async () => {
    const lead = (await admin.post('/api/leads', { client_id: 1, name: 'Remind Me', phone: '9000000001' })).body.lead;
    await admin.patch(`/api/leads/${lead.id}`, { follow_up_at: '2026-12-18T04:00:00.000Z' });
    const due = (await admin.get('/api/leads?client_id=1&follow_up=due&limit=500')).body.leads;
    expect(due.some((l) => l.id === lead.id)).toBe(true);
    const bell = (await admin.get('/api/notifications')).body.items;
    expect(bell.some((i) => i.kind === 'followup' && i.id === lead.id && i.overdue)).toBe(true);
    // Once converted, it is no longer a reminder
    await admin.post(`/api/leads/${lead.id}/move`, { stage: 'converted' });
    const due2 = (await admin.get('/api/leads?client_id=1&follow_up=due&limit=500')).body.leads;
    expect(due2.some((l) => l.id === lead.id)).toBe(false);
    // The history note uses India time
    const notes = (await admin.get(`/api/leads/${lead.id}`)).body.notes;
    expect(notes.find((n) => /Follow-up set/.test(n.body)).body).toMatch(/9:30\s?am/i);
  });

  it('notes: add, delete own, history cannot be deleted', async () => {
    const lead = (await admin.post('/api/leads', { client_id: 1, name: 'Notes' })).body.lead;
    const sana = await t.login('sana');
    const added = await sana.post(`/api/leads/${lead.id}/notes`, { body: 'Prefers WhatsApp' });
    expect(added.status).toBe(201);
    const noteId = added.body.notes.find((n) => n.body === 'Prefers WhatsApp').id;
    const adminNote = (await admin.post(`/api/leads/${lead.id}/notes`, { body: 'Admin note' })).body.notes.find((n) => n.body === 'Admin note').id;
    expect((await sana.del(`/api/leads/${lead.id}/notes/${adminNote}`)).status).toBe(403);
    const system = t.db.prepare("SELECT id FROM lead_notes WHERE lead_id = ? AND kind = 'system'").pluck().get(lead.id);
    expect((await admin.del(`/api/leads/${lead.id}/notes/${system}`)).status).toBe(400);
    expect((await sana.del(`/api/leads/${lead.id}/notes/${noteId}`)).status).toBe(200);
    expect((await sana.post(`/api/leads/${lead.id}/notes`, { body: '   ' })).status).toBe(400);
  });

  it('shows lead-to-customer conversion rate per campaign', async () => {
    const t2 = makeTestApp({ seed: true });
    const a2 = await t2.login('admin');
    t2.db.prepare('DELETE FROM leads WHERE client_id = 1').run();
    const camp = t2.db.prepare("SELECT id FROM campaigns WHERE client_id = 1 AND name LIKE 'Weekend Brunch%'").pluck().get();
    const ids = [];
    for (let i = 0; i < 4; i++) ids.push((await a2.post('/api/leads', { client_id: 1, name: `C${i}`, campaign_id: camp, created_at: '2026-12-15T06:00:00Z' })).body.lead.id);
    await a2.patch(`/api/leads/${ids[0]}`, { stage: 'converted', deal_value: 2500 });
    await a2.post(`/api/leads/${ids[1]}/move`, { stage: 'lost' });
    const conv = (await a2.get('/api/leads/conversion?client_id=1&preset=last7')).body.campaigns;
    const row = conv.find((c) => c.campaign_id === camp);
    expect(row).toMatchObject({ total: 4, converted: 1, lost: 1, deal_value: 2500, conversion_rate: 25 });
  });

  it('can be deleted', async () => {
    const lead = (await admin.post('/api/leads', { client_id: 1, name: 'Delete Me' })).body.lead;
    expect((await admin.del(`/api/leads/${lead.id}`)).status).toBe(200);
    expect((await admin.get(`/api/leads/${lead.id}`)).status).toBe(404);
  });

  it('CSV export is safe to open in Excel (no formula injection) and keeps phone numbers', async () => {
    await admin.post('/api/leads', { client_id: 1, name: '=HYPERLINK("http://evil.example","click")', phone: '+919812345678' });
    await admin.post('/api/leads', { client_id: 1, name: '@SUM(A1)', phone: '9812345679' });
    const csv = (await admin.get('/api/leads/export.csv?client_id=1')).text;
    expect(csv).toContain(`"'=HYPERLINK(""http://evil.example"",""click"")"`);
    expect(csv).toContain("'@SUM(A1)");
    expect(csv).toContain(',+919812345678,');
  });

  it('imports a Meta lead form CSV and skips duplicates', async () => {
    const body = { client_id: 1, content: fixture('leads-export.csv'), filename: 'leads.csv' };
    const p = (await admin.post('/api/imports/leads/preview', body)).body;
    expect(p.ok).toBe(true);
    expect(p.summary.total).toBe(4);
    const first = (await admin.post('/api/imports/leads/commit', body)).body;
    expect(first).toMatchObject({ created: 2, skipped: 2 });
    const leads = (await admin.get('/api/leads?client_id=1&source=csv&q=rahul%40example.com')).body.leads;
    expect(leads[0]).toMatchObject({ name: 'Rahul Sharma', source: 'csv', meta_lead_id: '1001' });
    expect(leads[0].form_answers['What is your budget?']).toBe('Under 50k');
    // Importing the same file again adds nothing
    const preview2 = (await admin.post('/api/imports/leads/preview', body)).body;
    expect(preview2.summary.valid).toBe(0);
    expect(preview2.rows.filter((r) => r.skip).every((r) => /Already imported|duplicate/i.test(r.reason))).toBe(true);
    const again = await admin.post('/api/imports/leads/commit', body);
    expect(again.status).toBe(400);
    expect(again.body.error).toMatch(/No new leads/);
  });

  it('a broken lead file is refused with a message', async () => {
    const p = (await admin.post('/api/imports/leads/preview', { client_id: 1, content: 'foo,bar\n1,2\n' })).body;
    expect(p.ok).toBe(false);
    expect(p.fileErrors.length).toBeGreaterThan(0);
    expect((await admin.post('/api/imports/leads/commit', { client_id: 1, content: 'foo,bar\n1,2\n' })).status).toBe(400);
  });
});

describe('reports', () => {
  it('creates a weekly report with spend, leads, CPL, best ad and a comparison', async () => {
    const res = await admin.post('/api/reports', { client_id: 1, period_type: 'weekly' });
    expect(res.status).toBe(201);
    const rep = res.body.report;
    expect(rep).toMatchObject({ period_type: 'weekly', date_start: '2026-12-07', date_end: '2026-12-13' });
    expect(rep.share_url).toMatch(/^http:\/\/crm\.test\/r\/[A-Za-z0-9_-]{20,}$/);
    const d = rep.data;
    expect(d.previousPeriod).toMatchObject({ from: '2026-11-30', to: '2026-12-06' });
    expect(d.totals.spend).toBeGreaterThan(0);
    expect(d.best).toBeTruthy();
    expect(d.summary).toMatch(/This week, Greenleaf Organic Café spent ₹/);
    expect(d.summary).toMatch(/Compared with last week/);
    expect(d.summary).toContain(d.best.name);
    // Same numbers as the dashboard for that week
    const dash = (await admin.get('/api/dashboard?client_id=1&from=2026-12-07&to=2026-12-13')).body.totals;
    expect(d.totals.spend).toBeCloseTo(dash.spend, 2);
    expect(d.totals.leads).toBe(dash.leads);
    expect(d.agency).toBe('Alfaiz');
  });

  it('monthly report compares with the month before', async () => {
    const rep = (await admin.post('/api/reports', { client_id: 2, period_type: 'monthly' })).body.report;
    expect(rep).toMatchObject({ date_start: '2026-11-01', date_end: '2026-11-30' });
    expect(rep.data.previousPeriod).toMatchObject({ from: '2026-10-01', to: '2026-10-31' });
  });

  it('custom reports need valid dates', async () => {
    expect((await admin.post('/api/reports', { client_id: 1, period_type: 'custom' })).status).toBe(400);
    expect((await admin.post('/api/reports', { client_id: 1, period_type: 'custom', from: '2026-12-10', to: '2026-12-01' })).status).toBe(400);
    const ok = await admin.post('/api/reports', { client_id: 1, period_type: 'custom', from: '2026-12-01', to: '2026-12-10' });
    expect(ok.status).toBe(201);
  });

  it('a period with no data says so instead of failing', async () => {
    const rep = (await admin.post('/api/reports', { client_id: 1, period_type: 'custom', from: '2024-01-01', to: '2024-01-07' })).body.report;
    expect(rep.data.totals.cpl).toBeNull();
    expect(rep.data.summary).toMatch(/no ad spend or leads/);
    const pdf = await admin.agent.get(`/api/reports/${rep.id}/pdf`).buffer(true).parse(binary);
    expect(pdf.status).toBe(200);
  });

  it('downloads as a PDF with the Alfaiz logo', async () => {
    const rep = (await admin.post('/api/reports', { client_id: 1, period_type: 'weekly' })).body.report;
    const res = await admin.agent.get(`/api/reports/${rep.id}/pdf`).buffer(true).parse(binary);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="Alfaiz-weekly-report-Greenleaf-Organic-Caf-2026-12-07-to-2026-12-13\.pdf"/);
    expect(res.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect(res.body.length).toBeGreaterThan(10000);
    // A client can download their own report too
    const client = await t.login('greenleaf');
    const own = await client.agent.get(`/api/reports/${rep.id}/pdf`).buffer(true).parse(binary);
    expect(own.body.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('shareable link works without logging in; changing the link disables the old one', async () => {
    const rep = (await admin.post('/api/reports', { client_id: 1, period_type: 'weekly' })).body.report;
    const pub = await request(t.app).get(`/api/public/reports/${rep.share_token}`);
    expect(pub.status).toBe(200);
    expect(pub.headers['x-robots-tag']).toMatch(/noindex/);
    expect(pub.body.report.data.client.business_name).toBe('Greenleaf Organic Café');
    expect(pub.body.agency.name).toBe('Alfaiz');
    expect(JSON.stringify(pub.body)).not.toMatch(/share_token|client_email|agency_fee/);
    const pdf = await request(t.app).get(`/api/public/reports/${rep.share_token}/pdf`).buffer(true).parse(binary);
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');

    const rotated = (await admin.post(`/api/reports/${rep.id}/rotate-link`, {})).body.report;
    expect(rotated.share_token).not.toBe(rep.share_token);
    expect((await request(t.app).get(`/api/public/reports/${rep.share_token}`)).status).toBe(404);
    expect((await request(t.app).get(`/api/public/reports/${rotated.share_token}`)).status).toBe(200);
    expect((await request(t.app).get('/api/public/reports/guess')).status).toBe(404);
    expect((await request(t.app).get('/api/public/reports/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')).status).toBe(404);
  });

  it('emails the report to the client with the PDF attached', async () => {
    const rep = (await admin.post('/api/reports', { client_id: 1, period_type: 'weekly' })).body.report;
    const res = await admin.post(`/api/reports/${rep.id}/email`, { message: 'Hi! Here is your weekly report.' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, status: 'sent', to: ['owner@greenleafcafe.test'] });
    expect(t.sent).toHaveLength(1);
    const m = t.sent[0];
    expect(m.to).toBe('owner@greenleafcafe.test');
    expect(m.subject).toMatch(/Greenleaf Organic Café – Weekly ads report/);
    expect(m.html).toContain(rep.share_url);
    expect(m.html).toContain('logo-dark.svg');
    expect(m.html).toContain('Hi! Here is your weekly report.');
    expect(m.attachments[0].contentType).toBe('application/pdf');
    expect(m.attachments[0].content.subarray(0, 5).toString()).toBe('%PDF-');
    const after = (await admin.get(`/api/reports/${rep.id}`)).body.report;
    expect(after.emailed_to).toBe('owner@greenleafcafe.test');
    expect((await admin.post(`/api/reports/${rep.id}/email`, { to: 'not an email' })).status).toBe(400);
  });

  it('if the mail server fails, the user sees why and it is logged', async () => {
    const t2 = makeTestApp({ overrides: { mailTransport: { sendMail: async () => { throw new Error('Invalid login: 535 Authentication failed'); } } } });
    const a2 = await t2.login('admin');
    const rep = (await a2.post('/api/reports', { client_id: 1, period_type: 'weekly' })).body.report;
    const orig = console.error;
    console.error = () => {};
    const res = await a2.post(`/api/reports/${rep.id}/email`, {});
    console.error = orig;
    expect(res.status).toBe(502);
    expect(res.body.error).toMatch(/The email could not be sent: Invalid login/);
    expect((await a2.get('/api/settings/email-log')).body.emails[0]).toMatchObject({ status: 'failed' });
  });

  it('without SMTP the email is kept in the outbox instead of failing', async () => {
    const t2 = makeTestApp({ overrides: { mailTransport: null } });
    const a2 = await t2.login('admin');
    const rep = (await a2.post('/api/reports', { client_id: 1, period_type: 'weekly' })).body.report;
    const res = await a2.post(`/api/reports/${rep.id}/email`, {});
    expect(res.body.status).toBe('outbox');
    const log = (await a2.get('/api/settings/email-log')).body.emails;
    expect(log[0]).toMatchObject({ kind: 'report', status: 'outbox', to_addr: 'owner@greenleafcafe.test' });
  });

  it('weekly and monthly reports are generated automatically, once', async () => {
    t.db.prepare('DELETE FROM reports').run();
    const ctx = t.app.locals.ctx;
    const created = await runAutoReports(ctx);
    expect(created.length).toBe(10); // 5 clients x (weekly + monthly)
    expect(created.every((r) => r.auto_generated === 1)).toBe(true);
    expect(await runAutoReports(ctx)).toHaveLength(0);
  });
});

describe('alerts', () => {
  it('starts with the sample alerts (CPL, budget, no leads)', async () => {
    const res = (await admin.get('/api/alerts')).body;
    expect(res.counts.open).toBeGreaterThanOrEqual(3);
    const types = new Set(res.alerts.map((a) => a.type));
    expect(types).toEqual(new Set(['cpl_above_target', 'budget_almost_used', 'no_leads']));
  });

  it('CPL above target: raised when the target is lowered, resolved when raised', async () => {
    await admin.patch('/api/clients/5', { target_cpl: 1 });
    await admin.post('/api/alerts/check', {});
    let a = (await admin.get('/api/alerts?client_id=5')).body.alerts.find((x) => x.type === 'cpl_above_target');
    expect(a).toMatchObject({ severity: 'critical', status: 'open', title: 'CPL above target' });
    expect(a.message).toMatch(/above the target of ₹1/);
    await admin.patch('/api/clients/5', { target_cpl: 100000 });
    await admin.post('/api/alerts/check', {});
    a = (await admin.get('/api/alerts?client_id=5&status=all')).body.alerts.find((x) => x.type === 'cpl_above_target');
    expect(a.status).toBe('resolved');
  });

  it('budget almost used / used up', async () => {
    await admin.patch('/api/clients/5', { monthly_budget: 1000 });
    await admin.post('/api/alerts/check', {});
    const a = (await admin.get('/api/alerts?client_id=5')).body.alerts.find((x) => x.type === 'budget_almost_used');
    expect(a).toMatchObject({ severity: 'critical', title: 'Monthly budget used up' });
    expect(a.data.pct).toBeGreaterThan(100);
  });

  it('no leads for 24 hours', () => {
    const now = new Date('2026-12-18T12:00:00Z');
    const base = { hasActiveCampaign: true, recentSpend: 500, now, hours: 24 };
    expect(noLeadsCondition({ ...base, lastSignal: '2026-12-18T00:00:00Z' })).toBeNull(); // 12 h
    expect(noLeadsCondition({ ...base, lastSignal: '2026-12-17T06:00:00Z' })).toMatchObject({ severity: 'warning' }); // 30 h
    expect(noLeadsCondition({ ...base, lastSignal: '2026-12-15T12:00:00Z' })).toMatchObject({ severity: 'critical' }); // 72 h
    expect(noLeadsCondition({ ...base, hasActiveCampaign: false, lastSignal: '2026-12-01T00:00:00Z' })).toBeNull();
  });

  it('a new lead clears the "no leads" alert', async () => {
    const open = (await admin.get('/api/alerts?client_id=4')).body.alerts.find((x) => x.type === 'no_leads');
    expect(open).toBeTruthy();
    await admin.post('/api/leads', { client_id: 4, name: 'Fresh lead', created_at: '2026-12-18T06:00:00Z' });
    await admin.post('/api/alerts/check', {});
    const after = (await admin.get('/api/alerts?client_id=4&status=all')).body.alerts.find((x) => x.id === open.id);
    expect(after.status).toBe('resolved');
  });

  it('dismissed alerts stay quiet until the problem clears; they can be reopened', async () => {
    const a = (await admin.get('/api/alerts?client_id=2')).body.alerts[0];
    await admin.post(`/api/alerts/${a.id}/dismiss`, {});
    await admin.post('/api/alerts/check', {});
    const list = (await admin.get('/api/alerts?client_id=2&status=dismissed')).body.alerts;
    expect(list.map((x) => x.id)).toContain(a.id);
    await admin.post(`/api/alerts/${a.id}/reopen`, {});
    expect((await admin.get('/api/alerts?client_id=2')).body.alerts.map((x) => x.id)).toContain(a.id);
  });

  it('emails admins about new alerts when switched on', async () => {
    await admin.patch('/api/settings', { email_alerts: true });
    await admin.patch('/api/clients/3', { target_cpl: 1 });
    const ctx = t.app.locals.ctx;
    t.db.prepare("DELETE FROM alerts WHERE client_id = 3 AND type = 'cpl_above_target'").run();
    const fresh = evaluateAlerts(t.db, ctx.settings(), ctx.now());
    expect(fresh.some((f) => f.client_id === 3 && f.type === 'cpl_above_target')).toBe(true);
    await emailNewAlerts(ctx, fresh);
    expect(t.sent.at(-1).to).toBe(USERS.admin);
    expect(t.sent.at(-1).subject).toMatch(/new alert/);
  });

  it('archived clients have no open alerts', async () => {
    await admin.post('/api/clients/4/archive', {});
    await admin.post('/api/alerts/check', {});
    const open = (await admin.get('/api/alerts?client_id=4')).body.alerts;
    expect(open).toHaveLength(0);
  });
});

describe('billing', () => {
  const inv = (over = {}) => ({
    client_id: 1, issue_date: '2026-12-18', due_date: '2026-12-25', period_start: '2026-12-01', period_end: '2026-12-31',
    items: [{ description: 'Meta ads management – December', amount: 15000 }], gst_rate: 18, gst_type: 'cgst_sgst', ...over,
  });

  it('suggests the fee and the right GST type for each client', async () => {
    const same = (await admin.get('/api/invoices/suggest?client_id=1')).body; // Maharashtra, same as agency
    expect(same).toMatchObject({ gst_type: 'cgst_sgst', gst_rate: 18, issue_date: '2026-12-18', due_date: '2026-12-25' });
    expect(same.items[0].amount).toBe(15000);
    expect(same.number).toMatch(/^ALF-2026-\d{4}$/);
    const other = (await admin.get('/api/invoices/suggest?client_id=3')).body; // Karnataka
    expect(other.gst_type).toBe('igst');
    const percent = (await admin.get('/api/invoices/suggest?client_id=2&month_of=2026-11-01')).body; // 10% of ad spend
    expect(percent.fee.amount).toBeCloseTo(percent.fee.spend * 0.1, 2);
  });

  it('creates an invoice with CGST + SGST and numbers invoices in order', async () => {
    const r1 = await admin.post('/api/invoices', inv());
    expect(r1.status).toBe(201);
    expect(r1.body.invoice).toMatchObject({ subtotal: 15000, cgst: 1350, sgst: 1350, igst: 0, gst_amount: 2700, total: 17700, status: 'unpaid' });
    const r2 = await admin.post('/api/invoices', inv({ client_id: 3, gst_type: 'igst' }));
    expect(r2.body.invoice).toMatchObject({ igst: 2700, cgst: 0, total: 17700 });
    const n1 = Number(r1.body.invoice.number.split('-').pop());
    expect(r2.body.invoice.number).toBe(`ALF-2026-${String(n1 + 1).padStart(4, '0')}`);
  });

  it('marks invoices paid and unpaid, and the summary follows', async () => {
    const id = (await admin.post('/api/invoices', inv())).body.invoice.id;
    const before = (await admin.get('/api/invoices')).body.summary;
    const paid = (await admin.post(`/api/invoices/${id}/status`, { status: 'paid' })).body.invoice;
    expect(paid.status).toBe('paid');
    expect(paid.paid_at).toBeTruthy();
    const after = (await admin.get('/api/invoices')).body.summary;
    expect(after.paid).toBeCloseTo(before.paid + 17700, 2);
    expect(after.outstanding).toBeCloseTo(before.outstanding - 17700, 2);
    const unpaid = (await admin.post(`/api/invoices/${id}/status`, { status: 'unpaid' })).body.invoice;
    expect(unpaid.paid_at).toBeNull();
    expect((await admin.get('/api/invoices?status=paid')).body.invoices.every((i) => i.status === 'paid')).toBe(true);
  });

  it('editing items recalculates GST; due date before invoice date is refused', async () => {
    const id = (await admin.post('/api/invoices', inv())).body.invoice.id;
    const ed = (await admin.patch(`/api/invoices/${id}`, { items: [{ description: 'Fee', amount: 10000 }, { description: 'Creatives', amount: 2500 }] })).body.invoice;
    expect(ed).toMatchObject({ subtotal: 12500, gst_amount: 2250, total: 14750 });
    expect((await admin.post('/api/invoices', inv({ due_date: '2026-12-01' }))).status).toBe(400);
    expect((await admin.post('/api/invoices', inv({ items: [] }))).status).toBe(400);
    expect((await admin.post('/api/invoices', inv({ items: [{ description: 'x', amount: -1 }] }))).status).toBe(400);
  });

  it('downloads an invoice PDF and emails it', async () => {
    const created = (await admin.post('/api/invoices', inv())).body.invoice;
    const pdf = await admin.agent.get(`/api/invoices/${created.id}/pdf`).buffer(true).parse(binary);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
    const res = await admin.post(`/api/invoices/${created.id}/email`, {});
    expect(res.body.status).toBe('sent');
    expect(t.sent.at(-1).attachments[0].filename).toBe(`Invoice-${created.number}.pdf`);
  });

  it('can be deleted', async () => {
    const id = (await admin.post('/api/invoices', inv())).body.invoice.id;
    expect((await admin.del(`/api/invoices/${id}`)).status).toBe(200);
    expect((await admin.get(`/api/invoices/${id}`)).status).toBe(404);
  });

  it('fee overview lists every active client', async () => {
    const o = (await admin.get('/api/billing/overview')).body.clients;
    expect(o).toHaveLength(5);
    expect(o.find((c) => c.id === 1)).toMatchObject({ fee_type: 'fixed', agency_fee: 15000 });
  });
});

describe('clients', () => {
  it('admin can add, edit, archive, restore and delete a client', async () => {
    const res = await admin.post('/api/clients', {
      business_name: 'Spice Route Restaurant', contact_person: 'Meera Iyer', phone: '9876500000', email: 'meera@spiceroute.test', city: 'Pune',
      state: 'Maharashtra', industry: 'Restaurant', monthly_budget: 40000, target_cpl: 90, fee_type: 'fixed', agency_fee: 10000,
    });
    expect(res.status).toBe(201);
    const id = res.body.client.id;
    expect((await admin.patch(`/api/clients/${id}`, { target_cpl: 80, email: '' })).body.client.target_cpl).toBe(80);
    expect((await admin.post('/api/clients', { business_name: '' })).status).toBe(400);
    expect((await admin.post('/api/clients', { business_name: 'X', email: 'bad' })).status).toBe(400);
    expect((await admin.del(`/api/clients/${id}`)).status).toBe(400); // must archive first
    await admin.post(`/api/clients/${id}/archive`, {});
    expect((await admin.get('/api/clients')).body.clients.some((c) => c.id === id)).toBe(false);
    expect((await admin.get('/api/clients?status=archived')).body.clients.some((c) => c.id === id)).toBe(true);
    await admin.post(`/api/clients/${id}/restore`, {});
    expect((await admin.get('/api/clients')).body.clients.some((c) => c.id === id)).toBe(true);
    await admin.post(`/api/clients/${id}/archive`, {});
    expect((await admin.del(`/api/clients/${id}`)).status).toBe(200);
    expect((await admin.get(`/api/clients/${id}`)).status).toBe(404);
  });

  it('client cards show month-to-date spend, CPL and budget use', async () => {
    const c = (await admin.get('/api/clients/1')).body.client;
    expect(c.mtd.spend).toBeGreaterThan(0);
    expect(c.mtd.cpl).toBeCloseTo(c.mtd.spend / c.mtd.leads, 6);
    expect(c.mtd.budget_used_pct).toBeCloseTo((c.mtd.spend / 65000) * 100, 6);
  });
});

describe('team management (admin)', () => {
  it('creates a team member and a client login', async () => {
    const tm = await admin.post('/api/users', { name: 'Neha', email: 'neha@alfaiz.test', role: 'team', password: 'TeamPass#2026', client_ids: [1, 4] });
    expect(tm.status).toBe(201);
    expect(tm.body.user.client_ids.sort()).toEqual([1, 4]);
    const nehaLogin = await request(t.app).post('/api/auth/login').set('X-Requested-With', 'AlfaizCRM').send({ email: 'neha@alfaiz.test', password: 'TeamPass#2026' });
    expect(nehaLogin.status).toBe(200);
    expect(nehaLogin.body.user.role).toBe('team');
    const cl = await admin.post('/api/users', { name: 'Owner 2', email: 'owner2@greenleafcafe.test', role: 'client', password: 'ClientPass#2026', client_id: 1 });
    expect(cl.status).toBe(201);
    expect((await admin.post('/api/users', { name: 'Dup', email: 'NEHA@alfaiz.test', role: 'team', password: 'TeamPass#2026' })).status).toBe(409);
    expect((await admin.post('/api/users', { name: 'No client', email: 'x@y.test', role: 'client', password: 'ClientPass#2026' })).status).toBe(400);
    expect((await admin.post('/api/users', { name: 'Weak', email: 'weak@y.test', role: 'team', password: '123' })).status).toBe(400);
  });
});
