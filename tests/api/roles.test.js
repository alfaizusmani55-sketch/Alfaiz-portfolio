// The three roles, and the most important rule: a client can NEVER see another client's data.
import { describe, it, expect, beforeAll } from 'vitest';
import { makeTestApp } from '../helpers.js';

// A tiny valid PNG (1x1 pixel)
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');

const CLIENT_LOGINS = { greenleaf: 1, urbannest: 2, smilecraft: 3, fitforge: 4, brightpath: 5 };
const CLIENT_IDS = [1, 2, 3, 4, 5];

let t;
let ids; // one lead / record / report / ad / alert / invoice id per client
let thumbAdId; // ad of client 2 with an uploaded image

beforeAll(async () => {
  t = makeTestApp();
  const one = (sql, c) => t.db.prepare(sql).pluck().get(c);
  ids = {};
  for (const c of CLIENT_IDS) {
    ids[c] = {
      lead: one('SELECT id FROM leads WHERE client_id = ? LIMIT 1', c),
      record: one('SELECT id FROM performance_records WHERE client_id = ? LIMIT 1', c),
      report: one('SELECT id FROM reports WHERE client_id = ? LIMIT 1', c),
      ad: one('SELECT a.id FROM ads a JOIN ad_sets s ON s.id = a.ad_set_id JOIN campaigns p ON p.id = s.campaign_id WHERE p.client_id = ? LIMIT 1', c),
      campaign: one('SELECT id FROM campaigns WHERE client_id = ? LIMIT 1', c),
      alert: one('SELECT id FROM alerts WHERE client_id = ? LIMIT 1', c),
      invoice: one('SELECT id FROM invoices WHERE client_id = ? LIMIT 1', c),
    };
    for (const k of ['lead', 'record', 'report', 'ad', 'campaign']) expect(ids[c][k], `seed has a ${k} for client ${c}`).toBeTruthy();
  }
  const admin = await t.login('admin');
  thumbAdId = ids[2].ad;
  const up = await admin.agent.post(`/api/ads/${thumbAdId}/thumbnail`).set('X-Requested-With', 'AlfaizCRM').attach('file', PNG, { filename: 'a.png', contentType: 'image/png' });
  expect(up.status).toBe(200);
});

describe('client logins: only their own data', () => {
  for (const [who, own] of Object.entries(CLIENT_LOGINS)) {
    describe(who, () => {
      let c;
      beforeAll(async () => { c = await t.login(who); });

      it('lists show only their own business', async () => {
        const clients = (await c.get('/api/clients?status=all')).body.clients;
        expect(clients.map((x) => x.id)).toEqual([own]);

        const leads = (await c.get('/api/leads?limit=500')).body;
        expect(leads.total).toBeGreaterThan(0);
        expect(new Set(leads.leads.map((l) => l.client_id))).toEqual(new Set([own]));

        const board = (await c.get('/api/leads/board')).body.columns.flatMap((col) => col.leads);
        expect(board.every((l) => l.client_id === own)).toBe(true);

        const records = (await c.get('/api/records?limit=200')).body.records;
        expect(records.length).toBeGreaterThan(0);
        expect(records.every((r) => r.client_id === own)).toBe(true);

        const reports = (await c.get('/api/reports')).body.reports;
        expect(reports.every((r) => r.client_id === own)).toBe(true);

        const camps = (await c.get('/api/campaigns?preset=last30&include_empty=1')).body.campaigns;
        expect(camps.length).toBeGreaterThan(0);
        expect(camps.every((x) => x.client_id === own)).toBe(true);

        const conv = (await c.get('/api/leads/conversion')).body.campaigns;
        const ownCampaigns = new Set(t.db.prepare('SELECT id FROM campaigns WHERE client_id = ?').pluck().all(own));
        expect(conv.every((x) => x.campaign_id === null || ownCampaigns.has(x.campaign_id))).toBe(true);
      });

      it('dashboard totals equal their own totals only', async () => {
        const mine = (await c.get('/api/dashboard?preset=last30')).body;
        const admin = await t.login('admin');
        const adminView = (await admin.get(`/api/dashboard?preset=last30&client_id=${own}`)).body;
        expect(mine.totals.spend).toBeCloseTo(adminView.totals.spend, 2);
        expect(mine.totals.leads).toBe(adminView.totals.leads);
        expect(mine.totals.clients).toBe(1);
        expect(mine.topClients.every((x) => x.id === own)).toBe(true);
        expect(mine.recentLeads.every((l) => l.client_name === adminView.recentLeads[0]?.client_name)).toBe(true);
        expect(mine.alerts).toBeUndefined(); // agency alerts are not shown to clients
      });

      it('search only finds their own records', async () => {
        for (const q of ['a', 'e', 'Ca', 'Re', '98']) {
          const res = (await c.get(`/api/search?q=${encodeURIComponent(q + 'a')}`)).body;
          expect(res.clients.every((x) => x.id === own)).toBe(true);
          expect(res.campaigns.every((x) => x.client_id === own)).toBe(true);
          expect(res.leads.every((x) => x.client_id === own)).toBe(true);
        }
      });

      it('lead export file contains only their leads', async () => {
        const res = await c.get('/api/leads/export.csv');
        expect(res.status).toBe(200);
        const name = t.db.prepare('SELECT business_name FROM clients WHERE id = ?').pluck().get(own);
        const others = t.db.prepare('SELECT business_name FROM clients WHERE id <> ?').pluck().all(own);
        expect(res.text).toContain(name);
        for (const o of others) expect(res.text).not.toContain(o);
      });

      it("every other client's data returns 404 (not found)", async () => {
        for (const other of CLIENT_IDS.filter((x) => x !== own)) {
          const o = ids[other];
          const urls = [
            `/api/clients/${other}`,
            `/api/dashboard?client_id=${other}`,
            `/api/campaigns?client_id=${other}`,
            `/api/campaigns/options?client_id=${other}`,
            `/api/records?client_id=${other}`,
            `/api/records/${o.record}`,
            `/api/leads?client_id=${other}`,
            `/api/leads/board?client_id=${other}`,
            `/api/leads/conversion?client_id=${other}`,
            `/api/leads/export.csv?client_id=${other}`,
            `/api/leads/${o.lead}`,
            `/api/reports?client_id=${other}`,
            `/api/reports/${o.report}`,
            `/api/reports/${o.report}/pdf`,
          ];
          for (const url of urls) {
            const res = await c.get(url);
            expect(res.status, `${who} → ${url}`).toBe(404);
            expect(JSON.stringify(res.body)).not.toMatch(/business_name|spend|phone/);
          }
        }
      });

      it("cannot load another client's ad thumbnail", async () => {
        const res = await c.get(`/api/ads/${thumbAdId}/thumbnail`);
        expect(res.status).toBe(own === 2 ? 200 : 404);
      });

      it('is view-only: every change is refused', async () => {
        const o = ids[own];
        const writes = [
          ['post', '/api/records', { client_id: own, campaign: 'X', date_start: '2026-12-10', date_end: '2026-12-10', spend: 1 }],
          ['patch', `/api/records/${o.record}`, { spend: 1 }],
          ['del', `/api/records/${o.record}`],
          ['patch', `/api/clients/${own}`, { target_cpl: 1 }],
          ['post', '/api/leads', { client_id: own, name: 'Hacker' }],
          ['patch', `/api/leads/${o.lead}`, { stage: 'lost' }],
          ['post', `/api/leads/${o.lead}/move`, { stage: 'lost' }],
          ['post', `/api/leads/${o.lead}/notes`, { body: 'hi' }],
          ['del', `/api/leads/${o.lead}`],
          ['post', '/api/reports', { client_id: own, period_type: 'weekly' }],
          ['post', `/api/reports/${o.report}/email`, {}],
          ['post', `/api/reports/${o.report}/rotate-link`, {}],
          ['del', `/api/reports/${o.report}`],
          ['post', '/api/imports/performance/preview', { client_id: own, content: 'a,b' }],
          ['post', '/api/imports/leads/commit', { client_id: own, content: 'a,b' }],
          ['patch', `/api/campaigns/${o.campaign}`, { status: 'paused' }],
          ['del', `/api/ads/${o.ad}/thumbnail`],
          ['post', '/api/alerts/check', {}],
          ['post', '/api/clients', { business_name: 'New' }],
        ];
        for (const [m, url, body] of writes) {
          const res = await c[m](url, body);
          expect(res.status, `${who} ${m} ${url}`).toBe(403);
        }
      });

      it('cannot open agency-only pages', async () => {
        for (const url of ['/api/alerts', '/api/invoices', '/api/billing/overview', '/api/users', '/api/settings', '/api/imports', '/api/leads/assignees?client_id=' + own, '/api/meta/status?client_id=' + own]) {
          expect((await c.get(url)).status, url).toBe(403);
        }
        expect((await c.get('/api/notifications')).body).toEqual({ items: [], count: 0 });
      });

      it('does not see the agency fee, internal notes or lead notes', async () => {
        const me = (await c.get(`/api/clients/${own}`)).body.client;
        expect(me.agency_fee).toBeUndefined();
        expect(me.fee_type).toBeUndefined();
        expect(me.notes).toBeUndefined();
        expect(me.logins).toBeUndefined();
        expect(me.meta).toBeUndefined();
        const lead = (await c.get(`/api/leads/${ids[own].lead}`)).body;
        expect(lead.notes).toEqual([]);
      });
    });
  }
});

describe('team members: only assigned clients', () => {
  it('Sana sees clients 1-3 and Rohan sees 4-5', async () => {
    const sana = await t.login('sana');
    const rohan = await t.login('rohan');
    expect((await sana.get('/api/clients')).body.clients.map((x) => x.id).sort()).toEqual([1, 2, 3]);
    expect((await rohan.get('/api/clients')).body.clients.map((x) => x.id).sort()).toEqual([4, 5]);
    expect((await sana.get('/api/dashboard')).body.totals.clients).toBe(3);
    const leads = (await rohan.get('/api/leads?limit=500')).body.leads;
    expect(leads.every((l) => [4, 5].includes(l.client_id))).toBe(true);
  });

  it('gets 404 for clients that are not assigned', async () => {
    const sana = await t.login('sana');
    for (const url of ['/api/clients/4', `/api/leads/${ids[5].lead}`, `/api/records/${ids[4].record}`, `/api/reports/${ids[5].report}`, '/api/campaigns?client_id=5', `/api/alerts?client_id=4`]) {
      expect((await sana.get(url)).status, url).toBe(404);
    }
    const res = await sana.post('/api/records', { client_id: 4, campaign: 'X', date_start: '2026-12-10', date_end: '2026-12-10', spend: 10 });
    expect(res.status).toBe(404);
    expect((await sana.post(`/api/alerts/${ids[4].alert}/dismiss`, {})).status).toBe(404);
  });

  it('only sees alerts for assigned clients', async () => {
    const sana = await t.login('sana');
    const alerts = (await sana.get('/api/alerts')).body.alerts;
    expect(alerts.length).toBeGreaterThan(0);
    expect(alerts.every((a) => [1, 2, 3].includes(a.client_id))).toBe(true);
  });

  it('can manage assigned clients (add data, leads, reports)', async () => {
    const sana = await t.login('sana');
    const rec = await sana.post('/api/records', { client_id: 1, campaign: 'Team Test', date_start: '2026-12-10', date_end: '2026-12-10', spend: 100, leads: 2 });
    expect(rec.status).toBe(201);
    const lead = await sana.post('/api/leads', { client_id: 2, name: 'Team Lead', phone: '9812345678' });
    expect(lead.status).toBe(201);
    expect((await sana.patch('/api/clients/1', { target_cpl: 130 })).status).toBe(200);
  });

  it('cannot change agency fees, create clients, or open billing, team and settings', async () => {
    const sana = await t.login('sana');
    expect((await sana.patch('/api/clients/1', { agency_fee: 1 })).status).toBe(403);
    expect((await sana.post('/api/clients', { business_name: 'Sneaky' })).status).toBe(403);
    expect((await sana.post('/api/clients/1/archive', {})).status).toBe(403);
    for (const url of ['/api/invoices', '/api/billing/overview', '/api/users', '/api/settings']) expect((await sana.get(url)).status, url).toBe(403);
  });

  it('when an admin removes the assignment, access stops at once', async () => {
    const admin = await t.login('admin');
    const rohan = await t.login('rohan');
    expect((await rohan.get('/api/clients/5')).status).toBe(200);
    expect((await admin.put('/api/clients/5/team', { user_ids: [] })).status).toBe(200);
    expect((await rohan.get('/api/clients/5')).status).toBe(404);
    await admin.put('/api/clients/5/team', { user_ids: [t.db.prepare("SELECT id FROM users WHERE email = 'rohan@alfaiz.test'").pluck().get()] });
    expect((await rohan.get('/api/clients/5')).status).toBe(200);
  });
});

describe('admin: everything', () => {
  it('sees all 5 clients, billing, team and settings', async () => {
    const admin = await t.login('admin');
    expect((await admin.get('/api/clients')).body.clients).toHaveLength(5);
    for (const url of ['/api/invoices', '/api/billing/overview', '/api/users', '/api/settings', '/api/alerts']) expect((await admin.get(url)).status, url).toBe(200);
  });

  it('no API response ever includes password hashes or Meta tokens', async () => {
    const admin = await t.login('admin');
    for (const url of ['/api/users', '/api/clients', '/api/clients/1', '/api/settings', '/api/auth/me']) {
      const text = JSON.stringify((await admin.get(url)).body);
      expect(text, url).not.toMatch(/password_hash|access_token|token_enc/);
    }
  });
});
