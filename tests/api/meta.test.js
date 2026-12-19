// Optional Meta API: Facebook Login, encrypted tokens, insights sync and the Lead Ads webhook.
// Meta's servers are replaced by a fake, so these tests never touch the internet.
import crypto from 'node:crypto';
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { makeTestApp, fixture } from '../helpers.js';
import { decrypt } from '../../server/lib/crypto.js';

const APP_SECRET = 'test-app-secret';
const SHORT = 'SHORT-LIVED-TOKEN-abc';
const LONG = 'LONG-LIVED-USER-TOKEN-xyz';
const PAGE_TOKEN = 'PAGE-TOKEN-secret-999';

function fakeMeta() {
  const calls = [];
  let failInsights = false;
  const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
  async function fetch(url, opts = {}) {
    const u = new URL(url);
    calls.push({ url: u, method: opts.method || 'GET', body: opts.body ? new URLSearchParams(opts.body) : null });
    const token = u.searchParams.get('access_token') || (opts.body && new URLSearchParams(opts.body).get('access_token'));
    const proof = u.searchParams.get('appsecret_proof') || (opts.body && new URLSearchParams(opts.body).get('appsecret_proof'));
    if (token && proof !== crypto.createHmac('sha256', APP_SECRET).update(token).digest('hex')) return json(400, { error: { message: 'Invalid appsecret_proof' } });
    const p = u.pathname.replace(/^\/v23\.0\//, '');
    if (p === 'oauth/access_token') {
      if (u.searchParams.get('code') === 'bad-code') return json(400, { error: { message: 'Invalid verification code' } });
      if (u.searchParams.get('code')) return json(200, { access_token: SHORT, token_type: 'bearer' });
      if (u.searchParams.get('fb_exchange_token') === SHORT) return json(200, { access_token: LONG, expires_in: 5184000 });
    }
    if (p === 'me/adaccounts') return json(200, { data: [{ account_id: '111222', name: 'Greenleaf Ads', currency: 'INR', account_status: 1 }] });
    if (p === 'me/accounts') return json(200, { data: [{ id: '999', name: 'Greenleaf Café Page', access_token: PAGE_TOKEN }] });
    if (p === '999/subscribed_apps' && opts.method === 'POST') return json(200, { success: true });
    if (p === 'act_111222/insights') {
      if (failInsights) return json(400, { error: { message: 'Error validating access token: Session has expired', code: 190 } });
      // Two pages of results, like the real API
      if (!u.searchParams.get('after')) {
        return json(200, {
          data: [{ campaign_id: 'c1', campaign_name: 'Winter Offer - Leads', adset_id: 's1', adset_name: 'Pune 25-45', ad_id: 'a1', ad_name: 'Carousel A', objective: 'OUTCOME_LEADS',
            spend: '1300.00', impressions: '15500', reach: '9900', clicks: '260', inline_link_clicks: '212', date_start: '2026-12-01', date_stop: '2026-12-01',
            actions: [{ action_type: 'lead', value: '15' }, { action_type: 'onsite_conversion.lead_grouped', value: '15' }] }],
          paging: { next: `${u.origin}${u.pathname}?${u.searchParams}&after=page2` },
        });
      }
      return json(200, {
        data: [{ campaign_id: 'c1', campaign_name: 'Winter Offer - Leads', adset_id: 's1', adset_name: 'Pune 25-45', ad_id: 'a2', ad_name: 'Video B', objective: 'OUTCOME_LEADS',
          spend: '990.00', impressions: '12200', reach: '8300', inline_link_clicks: '151', date_start: '2026-12-01', date_stop: '2026-12-01',
          actions: [{ action_type: 'lead', value: '9' }], action_values: [{ action_type: 'omni_purchase', value: '2600' }] }],
      });
    }
    if (p === 'LG-5001') {
      return json(200, {
        id: 'LG-5001', created_time: '2026-12-18T05:10:00+0000', ad_id: 'a1', ad_name: 'Carousel A', campaign_id: 'c1', campaign_name: 'Winter Offer - Leads',
        field_data: [{ name: 'full_name', values: ['Kavya Rao'] }, { name: 'phone_number', values: ['+919800011122'] }, { name: 'email', values: ['kavya@example.com'] },
          { name: 'party_size', values: ['8'] }],
      });
    }
    return json(404, { error: { message: `Unknown path ${p}` } });
  }
  return { fetch, calls, setFailInsights: (v) => { failInsights = v; } };
}

let t;
let admin;
let meta;
const enabled = () => ({ appId: '123456', appSecret: APP_SECRET, graphVersion: 'v23.0', webhookVerifyToken: 'verify-me', redirectUri: '' });

beforeEach(async () => {
  meta = fakeMeta();
  t = makeTestApp({ overrides: { meta: enabled(), fetch: meta.fetch } });
  admin = await t.login('admin');
});

async function connect(agent = admin, clientId = 1) {
  const start = await agent.get(`/api/meta/connect?client_id=${clientId}`);
  expect(start.status).toBe(302);
  const state = new URL(start.headers.location).searchParams.get('state');
  const cb = await agent.get(`/api/meta/callback?code=good-code&state=${state}`);
  return { start, state, cb };
}

const sign = (raw) => `sha256=${crypto.createHmac('sha256', APP_SECRET).update(raw).digest('hex')}`;

describe('with Meta switched off (META_DEMO=false and no token or app)', () => {
  it('everything else works; Meta endpoints explain how to enable it', async () => {
    const off = makeTestApp({ overrides: { meta: { appId: '', appSecret: '', graphVersion: 'v23.0', webhookVerifyToken: '', redirectUri: '', demo: false } } });
    const a = await off.login('admin');
    expect((await a.get('/api/meta/status?client_id=1')).body).toEqual({ enabled: false, mode: 'off', connect: null, connection: null });
    const res = await a.get('/api/meta/connect?client_id=1');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/META_APP_ID/);
    const post = await a.post('/api/meta/connect', { client_id: 1 });
    expect(post.status).toBe(400);
    expect(post.body.error).toMatch(/access token/);
    expect((await request(off.app).post('/api/meta/webhook').send('{}')).status).toBe(404);
    expect((await a.get('/api/auth/me')).body.app.features).toMatchObject({ meta: false, metaMode: 'off', metaConnect: null });
  });
});

describe('with the Meta app set up (live mode, Facebook Login)', () => {
  it('reports live mode and connects clients with Facebook Login', async () => {
    expect((await admin.get('/api/meta/status?client_id=1')).body).toMatchObject({ enabled: true, mode: 'live', connect: 'oauth' });
    const res = await admin.post('/api/meta/connect', { client_id: 1 });
    expect(res.body).toEqual({ next: 'oauth', url: '/api/meta/connect?client_id=1' });
    expect((await admin.post('/api/meta/demo/lead', { client_id: 1 })).status).toBe(400);
  });
});

describe('Facebook Login (OAuth)', () => {
  it('sends the user to Facebook with the ads_read permission and a one-time state', async () => {
    const { start } = await connect();
    const u = new URL(start.headers.location);
    expect(u.origin).toBe('https://www.facebook.com');
    expect(u.pathname).toBe('/v23.0/dialog/oauth');
    expect(u.searchParams.get('client_id')).toBe('123456');
    expect(u.searchParams.get('redirect_uri')).toBe('http://crm.test/api/meta/callback');
    expect(u.searchParams.get('scope').split(',')).toEqual(expect.arrayContaining(['ads_read', 'leads_retrieval']));
    expect(u.searchParams.get('state')).toMatch(/^[A-Za-z0-9_-]{24,}$/);
  });

  it('stores the long-lived token encrypted, never in plain text', async () => {
    const { cb } = await connect();
    expect(cb.status).toBe(302);
    expect(cb.headers.location).toBe('http://crm.test/clients/1?meta=choose');
    const row = t.db.prepare('SELECT * FROM meta_connections WHERE client_id = 1').get();
    expect(row.token_encrypted).not.toContain(LONG);
    expect(JSON.stringify(row)).not.toContain(LONG);
    expect(decrypt(row.token_encrypted)).toBe(LONG);
    expect(row.token_expires_at).toBeTruthy();
    // Every Graph call with a token carried an appsecret_proof (the fake checks it)
    expect(meta.calls.some((c) => c.url.searchParams.get('fb_exchange_token') === SHORT)).toBe(true);
  });

  it('rejects a wrong, reused or someone else\'s state', async () => {
    expect((await admin.get('/api/meta/callback?code=x&state=made-up-state')).status).toBe(400);
    const { state } = await connect();
    expect((await admin.get(`/api/meta/callback?code=good-code&state=${state}`)).status).toBe(400); // used already
    const start = await admin.get('/api/meta/connect?client_id=1');
    const st = new URL(start.headers.location).searchParams.get('state');
    const sana = await t.login('sana');
    expect((await sana.get(`/api/meta/callback?code=good-code&state=${st}`)).status).toBe(400);
  });

  it('cancelled login goes back to the client page', async () => {
    const start = await admin.get('/api/meta/connect?client_id=1');
    const st = new URL(start.headers.location).searchParams.get('state');
    const cb = await admin.get(`/api/meta/callback?state=${st}&error_description=Permissions+error`);
    expect(cb.headers.location).toMatch(/\/clients\/1\?meta=cancelled/);
  });

  it('a Meta error during login is shown, not a crash', async () => {
    const start = await admin.get('/api/meta/connect?client_id=1');
    const st = new URL(start.headers.location).searchParams.get('state');
    const cb = await admin.get(`/api/meta/callback?code=bad-code&state=${st}`);
    expect(cb.status).toBe(502);
    expect(cb.body.error).toMatch(/Meta: Invalid verification code/);
  });

  it('only staff with access to the client can connect it', async () => {
    const rohan = await t.login('rohan');
    expect((await rohan.get('/api/meta/connect?client_id=1')).status).toBe(404);
    const client = await t.login('greenleaf');
    expect((await client.get('/api/meta/connect?client_id=1')).status).toBe(403);
  });
});

describe('ad account, sync and tokens', () => {
  it('lists ad accounts and pages without sending any token to the browser', async () => {
    await connect();
    const res = await admin.get('/api/meta/accounts?client_id=1');
    expect(res.status).toBe(200);
    expect(res.body.accounts).toEqual([{ id: '111222', name: 'Greenleaf Ads', currency: 'INR', in_use: false }]);
    expect(res.body.pages).toEqual([{ id: '999', name: 'Greenleaf Café Page', in_use: false }]);
    expect(JSON.stringify(res.body)).not.toMatch(/TOKEN/);
  });

  it('selects an account + page and subscribes the page to lead notifications', async () => {
    await connect();
    const res = await admin.post('/api/meta/select', { client_id: 1, ad_account_id: '111222', page_id: '999' });
    expect(res.status).toBe(200);
    expect(res.body.connection).toMatchObject({ ad_account_id: '111222', ad_account_name: 'Greenleaf Ads', page_id: '999', status: 'connected' });
    const sub = meta.calls.find((c) => c.method === 'POST' && c.url.pathname.endsWith('/999/subscribed_apps'));
    expect(sub.body.get('subscribed_fields')).toBe('leadgen');
    expect(sub.body.get('access_token')).toBe(PAGE_TOKEN);
    const row = t.db.prepare('SELECT page_token_encrypted FROM meta_connections WHERE client_id = 1').get();
    expect(row.page_token_encrypted).not.toContain(PAGE_TOKEN);
    const missing = await admin.post('/api/meta/select', { client_id: 1, ad_account_id: '000' });
    expect(missing.status).toBe(400);
    expect(missing.body.error).toMatch(/not available/);
  });

  it('sync saves API data (source = API) across result pages; API beats CSV and manual for the same day', async () => {
    await connect();
    await admin.post('/api/meta/select', { client_id: 1, ad_account_id: '111222' });
    await admin.post('/api/records', { client_id: 1, campaign: 'Winter Offer - Leads', adset: 'Pune 25-45', ad: 'Carousel A', date_start: '2026-12-01', date_end: '2026-12-01', spend: 1000, leads: 10 });
    await admin.post('/api/imports/performance/commit', { client_id: 1, content: fixture('meta-ads-export.csv') });
    const res = await admin.post('/api/meta/sync', { client_id: 1, from: '2026-12-01', to: '2026-12-01' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, created: 2, updated: 0, rows: 2 });
    const tree = (await admin.get('/api/campaigns?client_id=1&from=2026-12-01&to=2026-12-01&q=Winter')).body.campaigns[0];
    expect(tree.spend).toBeCloseTo(1300 + 990, 6); // not 1000 + 1250.50 + 980 + ...
    expect(tree.leads).toBe(15 + 9); // "lead" and "lead_grouped" are the same leads: counted once
    expect(tree.sources).toEqual(['api']);
    const ad = tree.adsets[0].ads.find((a) => a.name === 'Carousel A');
    expect(ad.clicks).toBe(212); // link clicks, matching CSV exports
    const vb = tree.adsets[0].ads.find((a) => a.name === 'Video B');
    expect(vb.revenue).toBe(2600);
    // Sync again: updates, no duplicates
    const again = (await admin.post('/api/meta/sync', { client_id: 1, from: '2026-12-01', to: '2026-12-01' })).body;
    expect(again).toMatchObject({ created: 0, updated: 2 });
    const status = (await admin.get('/api/meta/status?client_id=1')).body.connection;
    expect(status.last_synced_at).toBeTruthy();
  });

  it('a failed sync records the error for the team to see', async () => {
    await connect();
    await admin.post('/api/meta/select', { client_id: 1, ad_account_id: '111222' });
    meta.setFailInsights(true);
    const res = await admin.post('/api/meta/sync', { client_id: 1 });
    expect(res.status).toBe(502);
    expect(res.body.error).toMatch(/Session has expired/);
    expect(res.body.error).toMatch(/Paste a new token/); // expired tokens get a clear next step
    const c = (await admin.get('/api/clients/1')).body.client.meta;
    expect(c).toMatchObject({ status: 'error' });
    expect(c.last_error).toMatch(/expired/);
  });

  it('no API response ever contains a token', async () => {
    await connect();
    await admin.post('/api/meta/select', { client_id: 1, ad_account_id: '111222', page_id: '999' });
    for (const url of ['/api/meta/status?client_id=1', '/api/clients/1', '/api/clients', '/api/settings', '/api/meta/accounts?client_id=1']) {
      const text = JSON.stringify((await admin.get(url)).body);
      expect(text, url).not.toMatch(/TOKEN|token_encrypted|v1:/);
    }
  });

  it('disconnect removes the stored tokens', async () => {
    await connect();
    expect((await admin.del('/api/meta/connection?client_id=1')).status).toBe(200);
    expect(t.db.prepare('SELECT COUNT(*) FROM meta_connections').pluck().get()).toBe(0);
  });
});

describe('Lead Ads webhook', () => {
  async function setup() {
    await connect();
    await admin.post('/api/meta/select', { client_id: 1, ad_account_id: '111222', page_id: '999' });
  }
  const payload = (leadgenId = 'LG-5001', pageId = '999') => JSON.stringify({
    object: 'page', entry: [{ id: pageId, time: 1766034600, changes: [{ field: 'leadgen', value: { leadgen_id: leadgenId, page_id: pageId, form_id: 'F1', created_time: 1766034600 } }] }],
  });

  it('answers Meta\'s verification request only with the right token', async () => {
    const ok = await request(t.app).get('/api/meta/webhook?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=12345');
    expect(ok.status).toBe(200);
    expect(ok.text).toBe('12345');
    expect((await request(t.app).get('/api/meta/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=1')).status).toBe(403);
  });

  it('rejects requests without a valid Meta signature', async () => {
    await setup();
    const raw = payload();
    expect((await request(t.app).post('/api/meta/webhook').set('Content-Type', 'application/json').send(raw)).status).toBe(401);
    expect((await request(t.app).post('/api/meta/webhook').set('Content-Type', 'application/json').set('X-Hub-Signature-256', 'sha256=deadbeef').send(raw)).status).toBe(401);
    expect(t.db.prepare("SELECT COUNT(*) FROM leads WHERE source = 'api'").pluck().get()).toBe(0);
  });

  it('saves a new lead from Lead Ads automatically, once', async () => {
    await setup();
    const raw = payload();
    const res = await request(t.app).post('/api/meta/webhook').set('Content-Type', 'application/json').set('X-Hub-Signature-256', sign(raw)).send(raw);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ received: true, processed: 1 });
    const lead = (await admin.get('/api/leads?client_id=1&source=api')).body.leads[0];
    expect(lead).toMatchObject({ name: 'Kavya Rao', phone: '+919800011122', email: 'kavya@example.com', stage: 'new', source: 'api', meta_lead_id: 'LG-5001', created_at: '2026-12-18T05:10:00.000Z' });
    expect(lead.form_answers).toEqual({ 'Party size': '8' });
    expect(lead.campaign_name).toBe('Winter Offer - Leads');
    // Meta retries webhooks: the same lead is not added twice
    const again = await request(t.app).post('/api/meta/webhook').set('Content-Type', 'application/json').set('X-Hub-Signature-256', sign(raw)).send(raw);
    expect(again.body.processed).toBe(0);
    expect(t.db.prepare("SELECT COUNT(*) FROM leads WHERE meta_lead_id = 'LG-5001'").pluck().get()).toBe(1);
    // The same lead in a later CSV export is skipped as a duplicate
    const csv = 'id,created_time,full_name,phone_number,campaign_name\nl:LG-5001,2026-12-18T10:40:00+05:30,Kavya Rao,+919800011122,Winter Offer - Leads\n';
    const prev = (await admin.post('/api/imports/leads/preview', { client_id: 1, content: csv })).body;
    expect(prev.summary.valid).toBe(0);
  });

  it('ignores leads for pages that are not connected', async () => {
    await setup();
    const raw = payload('LG-5001', '12345');
    const res = await request(t.app).post('/api/meta/webhook').set('Content-Type', 'application/json').set('X-Hub-Signature-256', sign(raw)).send(raw);
    expect(res.body.processed).toBe(0);
  });

  it('broken JSON with a valid signature is refused', async () => {
    const raw = '{not json';
    const res = await request(t.app).post('/api/meta/webhook').set('Content-Type', 'application/json').set('X-Hub-Signature-256', sign(raw)).send(raw);
    expect(res.status).toBe(400);
  });
});
