// Meta demo mode (no Meta account needed) and the switch to real data when an access token is added.
// The "real" Meta is replaced by a fake, so these tests never touch the internet.
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { makeTestApp } from '../helpers.js';
import { decrypt } from '../../server/lib/crypto.js';
import { switchOffDemoIfLive } from '../../server/lib/meta.js';

const RANGE = 'from=2026-11-19&to=2026-12-18';
const GOOD = 'EAAGoodAgencyToken1234567890abcdWXYZ';
const SHORT = 'EAAShortLivedToken1234567890abcdSHRT';
const NO_ADS = 'EAANoAdsReadToken1234567890abcdNOAD';
const LIVE_PAGE = 'LIVE-PAGE-TOKEN-888';
const ALL_SCOPES = ['ads_read', 'leads_retrieval', 'pages_show_list', 'pages_read_engagement', 'pages_manage_metadata'];

/** A fake real Meta for token mode. */
function fakeLiveMeta(nowSec) {
  const calls = [];
  const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
  async function fetch(url, opts = {}) {
    const u = new URL(url);
    const params = new URLSearchParams(u.search);
    if (opts.body) for (const [k, v] of new URLSearchParams(String(opts.body))) params.set(k, v);
    calls.push({ path: u.pathname, params, method: opts.method || 'GET' });
    const token = params.get('access_token');
    const p = u.pathname.replace(/^\/v23\.0\//, '');
    const userOk = [GOOD, SHORT, NO_ADS].includes(token);
    if (p === 'me') return userOk ? json(200, { id: '10001', name: 'Alfaiz System User' }) : json(400, { error: { message: 'Invalid OAuth access token - Cannot parse access token', code: 190 } });
    if (p === 'debug_token') {
      const input = params.get('input_token');
      return json(200, { data: { is_valid: true, expires_at: input === SHORT ? nowSec + 3600 : 0, scopes: input === NO_ADS ? ['pages_show_list'] : ALL_SCOPES } });
    }
    if (!userOk && token !== LIVE_PAGE) return json(400, { error: { message: 'Error validating access token', code: 190 } });
    if (p === 'me/adaccounts') return json(200, { data: [{ account_id: '777', name: 'UrbanNest Realty Ads', currency: 'INR', account_status: 1 }] });
    if (p === 'me/accounts') return json(200, { data: [{ id: '888', name: 'UrbanNest Page', access_token: LIVE_PAGE }] });
    if (p === '888/subscribed_apps') return json(200, { success: true });
    if (p === 'act_777/insights') {
      const { since, until } = JSON.parse(params.get('time_range'));
      const rows = ['2026-12-17', '2026-12-18'].filter((d) => d >= since && d <= until).map((d) => ({
        campaign_id: 'lc1', campaign_name: 'Site Visits – Live', adset_id: 'ls1', adset_name: 'Thane 28-50', ad_id: 'la1', ad_name: 'Walkthrough', objective: 'OUTCOME_LEADS',
        spend: '500.00', impressions: '4000', reach: '3000', inline_link_clicks: '60', date_start: d, date_stop: d, actions: [{ action_type: 'lead', value: '2' }],
      }));
      return json(200, { data: rows });
    }
    if (p === '888/leadgen_forms') return token === LIVE_PAGE ? json(200, { data: [{ id: 'F777', name: 'Site visit form' }] }) : json(400, { error: { message: 'Page token needed', code: 190 } });
    if (p === 'F777/leads') {
      const since = Number(JSON.parse(params.get('filtering'))[0].value);
      const leads = [
        { id: 'L-1', created_time: '2026-12-17T08:00:00+0000', campaign_id: 'lc1', campaign_name: 'Site Visits – Live', ad_id: 'la1', ad_name: 'Walkthrough', field_data: [{ name: 'full_name', values: ['Asha Menon'] }, { name: 'phone_number', values: ['+919811100001'] }] },
        { id: 'L-2', created_time: '2026-12-18T04:00:00+0000', campaign_id: 'lc1', campaign_name: 'Site Visits – Live', ad_id: 'la1', ad_name: 'Walkthrough', field_data: [{ name: 'full_name', values: ['Vikram Shah'] }, { name: 'budget', values: ['₹1 Cr'] }] },
      ].filter((l) => Date.parse(l.created_time) / 1000 > since);
      return json(200, { data: leads });
    }
    return json(404, { error: { message: `Unknown path ${p}` } });
  }
  return { fetch, calls };
}

let t;
let admin;
beforeEach(async () => {
  t = makeTestApp();
  admin = await t.login('admin');
});

async function connectDemo(agent, clientId, num) {
  const c = await agent.post('/api/meta/connect', { client_id: clientId });
  expect(c.status).toBe(200);
  const s = await agent.post('/api/meta/select', { client_id: clientId, ad_account_id: `demo${num}`, page_id: `demo-page-${num}` });
  expect(s.status).toBe(200);
  return s.body;
}

const demoCount = (table) => t.db.prepare(`SELECT COUNT(*) FROM ${table} WHERE is_demo = 1`).pluck().get();

describe('demo mode (no Meta account yet)', () => {
  it('is on by default and tells the screens so', async () => {
    expect((await admin.get('/api/meta/status?client_id=2')).body).toEqual({ enabled: true, mode: 'demo', connect: 'demo', connection: null });
    expect((await admin.get('/api/auth/me')).body.app.features).toMatchObject({ meta: true, metaMode: 'demo', metaConnect: 'demo' });
    // Client logins learn nothing about the Meta setup
    const client = await t.login('urbannest');
    expect((await client.get('/api/auth/me')).body.app.features).toEqual({ meta: true, smtp: true });
    expect((await client.get('/api/meta/status?client_id=2')).status).toBe(403);
  });

  it('connects a client to a demo ad account and Page, with no tokens in any answer', async () => {
    const c = await admin.post('/api/meta/connect', { client_id: 2 });
    expect(c.body).toMatchObject({ next: 'choose', connection: { mode: 'demo', demo: true, status: 'connected', ad_account_id: null } });
    const choices = (await admin.get('/api/meta/accounts?client_id=2')).body;
    expect(choices.accounts).toHaveLength(6);
    expect(choices.pages).toHaveLength(6);
    for (const a of choices.accounts) expect(a.name).toMatch(/^Demo · /);
    expect(JSON.stringify(choices)).not.toMatch(/token/i);
    const sel = await admin.post('/api/meta/select', { client_id: 2, ad_account_id: 'demo102', page_id: 'demo-page-102' });
    expect(sel.body.connection).toMatchObject({ ad_account_id: 'demo102', ad_account_name: 'Demo · Real Estate', page_id: 'demo-page-102', page_name: 'Demo · Homes Page' });
    expect(sel.body.warnings).toEqual([]);
  });

  it('one ad account and one Page belong to one client only', async () => {
    await connectDemo(admin, 2, 102);
    await admin.post('/api/meta/connect', { client_id: 1 });
    const choices = (await admin.get('/api/meta/accounts?client_id=1')).body;
    expect(choices.accounts.find((a) => a.id === 'demo102').in_use).toBe(true);
    expect(choices.pages.find((p) => p.id === 'demo-page-102').in_use).toBe(true);
    const dupe = await admin.post('/api/meta/select', { client_id: 1, ad_account_id: 'demo102' });
    expect(dupe.status).toBe(409);
    expect(dupe.body.error).toMatch(/already connected to another client/);
    const dupePage = await admin.post('/api/meta/select', { client_id: 1, ad_account_id: 'demo101', page_id: 'demo-page-102' });
    expect(dupePage.status).toBe(409);
  });

  it('first sync brings 30 days of demo ad results and the matching demo leads', async () => {
    const before = (await admin.get(`/api/campaigns?client_id=2&${RANGE}`)).body.totals;
    const leadsBefore = (await admin.get('/api/leads?client_id=2&limit=1')).body.total;
    await connectDemo(admin, 2, 102);
    const res = await admin.post('/api/meta/sync', { client_id: 2 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, demo: true, updated: 0, range: { from: '2026-11-19', to: '2026-12-18' }, warning: null });
    expect(res.body.created).toBeGreaterThan(100);
    expect(res.body.connection.last_synced_at).toBeTruthy();

    const demo = (await admin.get(`/api/campaigns?client_id=2&${RANGE}&source=demo`)).body;
    expect(demo.campaigns.length).toBe(2);
    for (const c of demo.campaigns) { expect(c.name).toMatch(/^Demo · /); expect(c.sources).toEqual(['demo']); }
    // Every lead in the ad results arrived as a lead in the CRM
    expect(res.body.leads.created).toBe(demo.totals.leads);
    expect((await admin.get('/api/leads?client_id=2&source=demo&limit=1')).body.total).toBe(demo.totals.leads);
    expect((await admin.get('/api/leads?client_id=2&limit=1')).body.total).toBe(leadsBefore + demo.totals.leads);

    // Real (manual/CSV) data is untouched; totals = real + demo, nothing counted twice
    const after = (await admin.get(`/api/campaigns?client_id=2&${RANGE}`)).body.totals;
    expect(after.spend).toBeCloseTo(before.spend + demo.totals.spend, 4);
    expect(after.leads).toBe(before.leads + demo.totals.leads);
    expect((await admin.get(`/api/campaigns?client_id=2&${RANGE}&source=api`)).body.totals.spend).toBe(0); // demo is not real API data

    // Demo rows and leads are marked
    const rec = (await admin.get('/api/records?client_id=2&source=demo&limit=1')).body.records[0];
    expect(rec).toMatchObject({ source: 'api', is_demo: 1 });
    const lead = (await admin.get('/api/leads?client_id=2&source=demo&limit=1')).body.leads[0];
    expect(lead).toMatchObject({ source: 'api', is_demo: 1, stage: 'new' });
    expect(lead.email).toMatch(/@example\.com$/);
    expect(lead.campaign_id).toBeTruthy(); // linked to the demo campaign
    expect(Object.keys(lead.form_answers).length).toBe(2);

    const dash = (await admin.get(`/api/dashboard?client_id=2&${RANGE}`)).body;
    expect(dash.hasDemoData).toBe(true);
    expect(dash.sourceMix.find((s) => s.source === 'demo').spend).toBeCloseTo(demo.totals.spend, 4);
  });

  it('syncing again changes nothing for past days and adds no duplicate leads', async () => {
    await connectDemo(admin, 2, 102);
    const first = (await admin.post('/api/meta/sync', { client_id: 2 })).body;
    const totals = (await admin.get(`/api/campaigns?client_id=2&${RANGE}&source=demo`)).body.totals;
    const again = (await admin.post('/api/meta/sync', { client_id: 2 })).body;
    expect(again.range).toEqual({ from: '2026-12-12', to: '2026-12-18' }); // later syncs refresh the last 7 days
    expect(again.created).toBe(0);
    expect(again.updated).toBeGreaterThan(0);
    expect(again.leads.created).toBe(0);
    expect((await admin.get(`/api/campaigns?client_id=2&${RANGE}&source=demo`)).body.totals).toEqual(totals);
    expect(demoCount('leads')).toBe(first.leads.created);
  });

  it('gives the same sample numbers every time (stable demo data)', async () => {
    await connectDemo(admin, 2, 102);
    await admin.post('/api/meta/sync', { client_id: 2 });
    const t2 = makeTestApp();
    const admin2 = await t2.login('admin');
    await connectDemo(admin2, 2, 102);
    await admin2.post('/api/meta/sync', { client_id: 2 });
    const a = (await admin.get(`/api/campaigns?client_id=2&${RANGE}&source=demo`)).body.totals;
    const b = (await admin2.get(`/api/campaigns?client_id=2&${RANGE}&source=demo`)).body.totals;
    expect(b).toEqual(a);
  });

  it('"Simulate new lead" brings a lead in through the webhook code path', async () => {
    await connectDemo(admin, 2, 102);
    await admin.post('/api/meta/sync', { client_id: 2 });
    const n = demoCount('leads');
    const res = await admin.post('/api/meta/demo/lead', { client_id: 2 });
    expect(res.status).toBe(201);
    expect(res.body.lead.name).toBeTruthy();
    expect(res.body.lead.campaign_name).toMatch(/^Demo · /);
    expect(res.body.lead.created_at).toBe('2026-12-18T06:30:00.000Z');
    expect(demoCount('leads')).toBe(n + 1);
    // Not for clients without a demo connection, and not for client logins
    expect((await admin.post('/api/meta/demo/lead', { client_id: 3 })).status).toBe(400);
    expect((await (await t.login('urbannest')).post('/api/meta/demo/lead', { client_id: 2 })).status).toBe(403);
  });

  it('reports with demo data are marked and cannot be emailed to the client', async () => {
    await connectDemo(admin, 2, 102);
    await admin.post('/api/meta/sync', { client_id: 2 });
    const rep = (await admin.post('/api/reports', { client_id: 2, period_type: 'weekly' })).body.report;
    expect(rep.data.hasDemoData).toBe(true);
    const mail = await admin.post(`/api/reports/${rep.id}/email`, {});
    expect(mail.status).toBe(400);
    expect(mail.body.error).toMatch(/demo data/);
    expect(t.sent).toHaveLength(0);
    const pdf = await admin.get(`/api/reports/${rep.id}/pdf`);
    expect(pdf.status).toBe(200);
    const other = (await admin.post('/api/reports', { client_id: 3, period_type: 'weekly' })).body.report;
    expect(other.data.hasDemoData).toBe(false);
  });

  it('team members connect only their own clients; client logins cannot connect at all', async () => {
    const rohan = await t.login('rohan');
    expect((await rohan.post('/api/meta/connect', { client_id: 2 })).status).toBe(404);
    expect((await rohan.post('/api/meta/connect', { client_id: 4 })).status).toBe(200);
    const client = await t.login('urbannest');
    expect((await client.post('/api/meta/connect', { client_id: 2 })).status).toBe(403);
    expect((await rohan.post('/api/meta/demo/clear', {})).status).toBe(403);
  });

  it('a client login sees its own demo data with the Demo flag, never another client\'s', async () => {
    await connectDemo(admin, 2, 102);
    await connectDemo(admin, 1, 101);
    await admin.post('/api/meta/sync', { client_id: 2 });
    await admin.post('/api/meta/sync', { client_id: 1 });
    const client = await t.login('urbannest');
    const leads = (await client.get('/api/leads?source=demo&limit=500')).body.leads;
    expect(leads.length).toBeGreaterThan(0);
    expect(leads.every((l) => l.client_id === 2 && l.is_demo === 1)).toBe(true);
    expect((await client.get('/api/leads?client_id=1&source=demo')).status).toBe(404);
  });

  it('disconnecting a demo account removes only that client\'s demo data', async () => {
    await connectDemo(admin, 2, 102);
    await connectDemo(admin, 1, 101);
    await admin.post('/api/meta/sync', { client_id: 2 });
    await admin.post('/api/meta/sync', { client_id: 1 });
    const res = await admin.del('/api/meta/connection?client_id=2');
    expect(res.body.removed.records).toBeGreaterThan(0);
    expect(t.db.prepare('SELECT COUNT(*) FROM performance_records WHERE is_demo = 1 AND client_id = 2').pluck().get()).toBe(0);
    expect(t.db.prepare('SELECT COUNT(*) FROM leads WHERE is_demo = 1 AND client_id = 2').pluck().get()).toBe(0);
    expect(t.db.prepare("SELECT COUNT(*) FROM campaigns WHERE client_id = 2 AND name LIKE 'Demo · %'").pluck().get()).toBe(0);
    expect(t.db.prepare('SELECT COUNT(*) FROM performance_records WHERE is_demo = 1 AND client_id = 1').pluck().get()).toBeGreaterThan(0);
    // Real data for client 2 is still there
    expect(t.db.prepare('SELECT COUNT(*) FROM performance_records WHERE client_id = 2').pluck().get()).toBeGreaterThan(0);
  });

  it('admin can remove all demo data at once', async () => {
    await connectDemo(admin, 2, 102);
    await admin.post('/api/meta/sync', { client_id: 2 });
    await admin.post('/api/reports', { client_id: 2, period_type: 'weekly' });
    const ov = (await admin.get('/api/meta/overview')).body;
    expect(ov).toMatchObject({ mode: 'demo', connect: 'demo', token: null, oauth_available: false });
    expect(ov.demo.records).toBeGreaterThan(0);
    expect(ov.demo.reports).toBe(1);
    const res = await admin.post('/api/meta/demo/clear', {});
    expect(res.body.removed).toMatchObject({ connections: 1, reports: 1 });
    expect((await admin.get('/api/meta/overview')).body.demo).toEqual({ connections: 0, records: 0, leads: 0, reports: 0 });
  });
});

describe('adding a real access token switches to real data', () => {
  let live;
  beforeEach(async () => {
    live = fakeLiveMeta(Math.floor(Date.parse('2026-12-18T06:30:00Z') / 1000));
    t = makeTestApp({ overrides: { fetch: live.fetch } });
    admin = await t.login('admin');
    // Start from demo mode with demo data and a demo report
    await connectDemo(admin, 2, 102);
    await admin.post('/api/meta/sync', { client_id: 2 });
    await admin.post('/api/reports', { client_id: 2, period_type: 'weekly' });
  });

  it('refuses things that are not valid tokens and keeps demo mode', async () => {
    const a = await admin.put('/api/meta/token', { token: 'abc' });
    expect(a.status).toBe(400);
    expect(a.body.error).toMatch(/does not look like/);
    const b = await admin.put('/api/meta/token', { token: 'EAAWrongToken1234567890abcdefgh' });
    expect(b.status).toBe(400);
    expect(b.body.error).toMatch(/Meta did not accept this token/);
    const c = await admin.put('/api/meta/token', { token: NO_ADS });
    expect(c.status).toBe(400);
    expect(c.body.error).toMatch(/ads_read/);
    expect((await admin.get('/api/meta/overview')).body.mode).toBe('demo');
    expect(demoCount('performance_records')).toBeGreaterThan(0);
  });

  it('only the admin can save or remove the token', async () => {
    const sana = await t.login('sana');
    expect((await sana.put('/api/meta/token', { token: GOOD })).status).toBe(403);
    expect((await sana.del('/api/meta/token')).status).toBe(403);
    expect((await sana.get('/api/meta/overview')).status).toBe(403);
  });

  it('saves the token encrypted, removes all demo data and switches to live mode', async () => {
    const res = await admin.put('/api/meta/token', { token: GOOD });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, mode: 'live', adAccounts: 1, warnings: [], token: { source: 'settings', last4: 'WXYZ', meta_user_name: 'Alfaiz System User' } });
    expect(res.body.removedDemo).toMatchObject({ connections: 1, reports: 1 });
    expect(res.body.removedDemo.records).toBeGreaterThan(0);
    expect(JSON.stringify(res.body)).not.toContain(GOOD);
    const row = t.db.prepare('SELECT * FROM meta_agency_token').get();
    expect(row.token_encrypted).not.toContain(GOOD);
    expect(decrypt(row.token_encrypted)).toBe(GOOD);
    expect(demoCount('performance_records')).toBe(0);
    expect(demoCount('leads')).toBe(0);
    expect(t.db.prepare("SELECT COUNT(*) FROM campaigns WHERE name LIKE 'Demo · %'").pluck().get()).toBe(0);
    for (const url of ['/api/meta/overview', '/api/settings', '/api/auth/me', '/api/meta/status?client_id=2']) {
      expect(JSON.stringify((await admin.get(url)).body), url).not.toContain(GOOD);
    }
    expect((await admin.get('/api/auth/me')).body.app.features).toMatchObject({ metaMode: 'live', metaConnect: 'token' });
    // Demo-only actions are gone
    expect((await admin.post('/api/meta/demo/lead', { client_id: 2 })).status).toBe(400);
  });

  it('then connects the real ad account and syncs real ad results and leads', async () => {
    await admin.put('/api/meta/token', { token: GOOD });
    expect((await admin.post('/api/meta/connect', { client_id: 2 })).body).toMatchObject({ next: 'choose', connection: { mode: 'token' } });
    const choices = (await admin.get('/api/meta/accounts?client_id=2')).body;
    expect(choices.accounts).toEqual([{ id: '777', name: 'UrbanNest Realty Ads', currency: 'INR', in_use: false }]);
    expect(JSON.stringify(choices)).not.toContain(LIVE_PAGE);
    const sel = await admin.post('/api/meta/select', { client_id: 2, ad_account_id: '777', page_id: '888' });
    expect(sel.status).toBe(200);
    const sync = (await admin.post('/api/meta/sync', { client_id: 2 })).body;
    expect(sync).toMatchObject({ ok: true, demo: false, created: 2, leads: { created: 2, skipped: 0, forms: 1 } });
    const tree = (await admin.get(`/api/campaigns?client_id=2&${RANGE}&q=Live`)).body.campaigns[0];
    expect(tree).toMatchObject({ name: 'Site Visits – Live', spend: 1000, leads: 4, sources: ['api'] });
    const leads = (await admin.get('/api/leads?client_id=2&source=api')).body.leads;
    expect(leads.map((l) => l.name).sort()).toEqual(['Asha Menon', 'Vikram Shah']);
    expect(leads.every((l) => l.is_demo === 0)).toBe(true);
    // Lead calls used the Page token; no app secret is set, so no appsecret_proof was sent
    expect(live.calls.find((c) => c.path.endsWith('/F777/leads')).params.get('access_token')).toBe(LIVE_PAGE);
    expect(live.calls.every((c) => !c.params.has('appsecret_proof'))).toBe(true);
    // The token stays on the server: the browser never saw it
    expect(JSON.stringify(sync)).not.toContain(GOOD);
  });

  it('warns about a token that expires soon', async () => {
    const res = await admin.put('/api/meta/token', { token: SHORT });
    expect(res.status).toBe(200);
    expect(res.body.warnings.join(' ')).toMatch(/expires in about 1 hour/);
    expect(res.body.token.expires_at).toBe('2026-12-18T07:30:00.000Z');
  });

  it('removing the token goes back to demo mode and pauses token-connected clients with a clear message', async () => {
    await admin.put('/api/meta/token', { token: GOOD });
    await admin.post('/api/meta/connect', { client_id: 2 });
    await admin.post('/api/meta/select', { client_id: 2, ad_account_id: '777' });
    const del = await admin.del('/api/meta/token');
    expect(del.body).toMatchObject({ ok: true, removed: true, mode: 'demo', token: null });
    const conn = (await admin.get('/api/meta/status?client_id=2')).body.connection;
    expect(conn).toMatchObject({ status: 'error', mode: 'token' });
    expect(conn.last_error).toMatch(/token was removed/);
    const sync = await admin.post('/api/meta/sync', { client_id: 2 });
    expect(sync.status).toBe(400);
    expect(sync.body.error).toMatch(/token was removed/);
    // Adding it again lets the client sync
    await admin.put('/api/meta/token', { token: GOOD });
    expect((await admin.post('/api/meta/sync', { client_id: 2 })).status).toBe(200);
  });

  it('a token in the server settings (META_ACCESS_TOKEN) also switches to live and clears demo data on start', async () => {
    t.config.meta.accessToken = GOOD; // as if the server restarted with the token in .env
    const removed = switchOffDemoIfLive(t.app.locals.ctx);
    expect(removed.records).toBeGreaterThan(0);
    expect(demoCount('performance_records')).toBe(0);
    const ov = (await admin.get('/api/meta/overview')).body;
    expect(ov).toMatchObject({ mode: 'live', connect: 'token', token: { source: 'env', last4: 'WXYZ' } });
    expect(JSON.stringify(ov)).not.toContain(GOOD);
  });

  it('the webhook still needs the Meta app secret (token mode fetches leads with each sync instead)', async () => {
    await admin.put('/api/meta/token', { token: GOOD });
    expect((await request(t.app).post('/api/meta/webhook').send('{}')).status).toBe(404);
  });
});
