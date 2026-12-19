// Meta (Facebook / Instagram) Marketing API + Lead Ads integration. Optional: the app works fully without it.
//
// Three ways to talk to Meta, with the same code for all of them:
//  - demo:  no Meta account yet. A built-in "pretend Meta" (metaDemo.js) answers with sample data.
//  - token: the agency pastes one Meta access token (Settings → Meta API), then picks each client's ad account.
//  - oauth: a client's ad account is connected with Facebook Login (needs META_APP_ID and META_APP_SECRET).
// As soon as a real token or Meta app is added, the app is in live mode: demo data is removed and real data is used.
// Access tokens are stored encrypted and never leave the server.
import crypto from 'node:crypto';
import { encrypt, decrypt } from './crypto.js';
import { ensureAd, nameKey } from './entities.js';
import { evaluateAlerts } from './alerts.js';
import { metaEnabled } from '../config.js';
import { nowIso } from '../db/index.js';
import { addDays, zonedStartOfDay } from '../../shared/dates.js';
import { createDemoFetch, DEMO_USER_TOKEN, newSimulatedLeadId } from './metaDemo.js';

export const META_SCOPES = ['ads_read', 'leads_retrieval', 'pages_show_list', 'pages_read_engagement', 'pages_manage_metadata'];
const LEAD_FIELDS = 'id,created_time,field_data,ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,form_id,platform';
const TOKEN_REMOVED = 'The Meta access token was removed. Add a token again in Settings → Meta API to keep syncing this client.';
const TOKEN_INVALID = 'The Meta access token is no longer valid (it may have expired, or the password or permissions changed). Paste a new token in Settings → Meta API.';

export class MetaError extends Error {
  /** status: the HTTP status to answer with (502 = Meta failed; 400/409 = the request needs fixing). */
  constructor(message, code, status = 502) { super(message); this.code = code; this.status = status; }
}

// ---------- Mode ----------
export function agencyTokenRow(db) {
  return db.prepare('SELECT * FROM meta_agency_token WHERE id = 1').get() || null;
}

/** The agency-wide token: the one saved in Settings first, else META_ACCESS_TOKEN from the server settings. */
export function agencyToken(ctx) {
  const row = agencyTokenRow(ctx.db);
  if (row) return { token: decrypt(row.token_encrypted), source: 'settings', row };
  if (ctx.config.meta.accessToken) return { token: ctx.config.meta.accessToken, source: 'env', row: null };
  return null;
}

/** 'live' once a real token or Meta app is set up; otherwise 'demo' (or 'off' if META_DEMO=false). */
export function metaMode(ctx) {
  if (agencyTokenRow(ctx.db) || ctx.config.meta.accessToken || metaEnabled(ctx.config)) return 'live';
  return ctx.config.meta.demo === false ? 'off' : 'demo';
}

/** How a client is connected in the current mode: 'demo', 'token' (agency token) or 'oauth' (Facebook Login). */
export function connectMethod(ctx) {
  const mode = metaMode(ctx);
  if (mode === 'demo') return 'demo';
  if (mode === 'off') return null;
  return agencyToken(ctx) ? 'token' : 'oauth';
}

function demoConfig(ctx) {
  return { ...ctx.config, meta: { ...ctx.config.meta, appSecret: '' }, fetch: createDemoFetch({ now: () => ctx.now(), tz: ctx.tz() }), demo: true };
}

// ---------- Graph API calls ----------
function graphBase(cfg) {
  return `https://graph.facebook.com/${cfg.meta.graphVersion}`;
}

function authParams(cfg, token) {
  if (!token) return {};
  const p = { access_token: token };
  // appsecret_proof proves the call comes from our server. Only possible when the app secret is known.
  if (cfg.meta.appSecret) p.appsecret_proof = crypto.createHmac('sha256', cfg.meta.appSecret).update(token).digest('hex');
  return p;
}

function metaFailure(json, status) {
  const err = json.error || {};
  if (err.code === 190) return new MetaError(`${TOKEN_INVALID} (Meta said: ${err.message || 'invalid token'})`, 190);
  return new MetaError(err.message || `Meta API error (HTTP ${status})`, err.code);
}

/** GET a Graph API path. Follows paging up to maxPages and returns all `data` items when present. */
export async function graphGet(cfg, path, params = {}, { token, maxPages = 20 } = {}) {
  const doFetch = cfg.fetch || fetch;
  const qs = new URLSearchParams({ ...params, ...authParams(cfg, token) });
  let url = `${graphBase(cfg)}/${path.replace(/^\//, '')}?${qs}`;
  const items = [];
  let single = null;
  for (let page = 0; page < maxPages && url; page++) {
    let res;
    try { res = await doFetch(url); } catch (e) { throw new MetaError(`Could not reach Meta (${e.message}). Check the internet connection and try again.`); }
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json.error) throw metaFailure(json, res.status);
    if (Array.isArray(json.data)) {
      items.push(...json.data);
      url = json.paging?.next || null;
    } else {
      single = json;
      url = null;
    }
  }
  return single ?? items;
}

async function graphPost(cfg, path, params, token) {
  const doFetch = cfg.fetch || fetch;
  const body = new URLSearchParams({ ...params, ...authParams(cfg, token) });
  let res;
  try { res = await doFetch(`${graphBase(cfg)}/${path}`, { method: 'POST', body }); } catch (e) { throw new MetaError(`Could not reach Meta (${e.message}).`); }
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) throw metaFailure(json, res.status);
  return json;
}

// ---------- Facebook Login (OAuth) ----------
export function oauthDialogUrl(cfg, state) {
  const qs = new URLSearchParams({
    client_id: cfg.meta.appId,
    redirect_uri: redirectUri(cfg),
    state,
    scope: META_SCOPES.join(','),
    response_type: 'code',
  });
  return `https://www.facebook.com/${cfg.meta.graphVersion}/dialog/oauth?${qs}`;
}

export function redirectUri(cfg) {
  return cfg.meta.redirectUri || `${cfg.appUrl}/api/meta/callback`;
}

/** Code -> short-lived token -> long-lived (about 60 days) user token. */
export async function exchangeCodeForToken(cfg, code) {
  const short = await graphGet(cfg, 'oauth/access_token', { client_id: cfg.meta.appId, client_secret: cfg.meta.appSecret, redirect_uri: redirectUri(cfg), code });
  const long = await graphGet(cfg, 'oauth/access_token', { grant_type: 'fb_exchange_token', client_id: cfg.meta.appId, client_secret: cfg.meta.appSecret, fb_exchange_token: short.access_token });
  return { token: long.access_token, expiresAt: long.expires_in ? new Date(Date.now() + long.expires_in * 1000).toISOString() : null };
}

export const listAdAccounts = (cfg, token) => graphGet(cfg, 'me/adaccounts', { fields: 'account_id,name,currency,account_status', limit: '100' }, { token });
export const listPages = (cfg, token) => graphGet(cfg, 'me/accounts', { fields: 'id,name,access_token', limit: '100' }, { token });

// ---------- Ad results (insights) ----------
const LEAD_ACTIONS = ['lead', 'onsite_conversion.lead_grouped', 'leadgen_grouped', 'offsite_conversion.fb_pixel_lead'];
const PURCHASE_ACTIONS = ['omni_purchase', 'purchase', 'offsite_conversion.fb_pixel_purchase', 'onsite_web_purchase'];

/** Picks the first matching action type (Meta reports overlapping totals, so we never add them together). */
function actionValue(list, types) {
  if (!Array.isArray(list)) return 0;
  for (const t of types) {
    const a = list.find((x) => x.action_type === t);
    if (a) return Number(a.value) || 0;
  }
  return 0;
}

/** Converts one Graph insights row (level=ad, daily) into our record format. */
export function mapInsightRow(row) {
  return {
    date_start: row.date_start,
    date_end: row.date_stop || row.date_start,
    campaign: row.campaign_name, adset: row.adset_name, ad: row.ad_name,
    campaignMetaId: row.campaign_id, adsetMetaId: row.adset_id, adMetaId: row.ad_id,
    objective: row.objective ? String(row.objective).replace(/^OUTCOME_/, '').toLowerCase().replace(/^\w/, (c) => c.toUpperCase()) : null,
    spend: Number(row.spend) || 0,
    impressions: Math.round(Number(row.impressions) || 0),
    reach: Math.round(Number(row.reach) || 0),
    clicks: Math.round(Number(row.inline_link_clicks ?? row.clicks) || 0),
    leads: Math.round(actionValue(row.actions, LEAD_ACTIONS)),
    conversions: Math.round(actionValue(row.actions, PURCHASE_ACTIONS)),
    revenue: actionValue(row.action_values, PURCHASE_ACTIONS),
  };
}

export async function fetchInsights(cfg, token, adAccountId, from, to) {
  const rows = await graphGet(cfg, `act_${String(adAccountId).replace(/^act_/, '')}/insights`, {
    level: 'ad',
    time_increment: '1',
    time_range: JSON.stringify({ since: from, until: to }),
    fields: 'campaign_id,campaign_name,adset_id,adset_name,ad_id,ad_name,objective,spend,impressions,reach,clicks,inline_link_clicks,actions,action_values,date_start,date_stop',
    limit: '500',
  }, { token, maxPages: 200 });
  return rows.map(mapInsightRow);
}

/**
 * Saves API rows (insert or update). API data has the highest priority, so it replaces CSV/manual data for the same ad and day.
 * demo: true marks the rows as demo data (shown with a "Demo" badge and removed when real access is added).
 */
export function upsertApiRecords(db, clientId, rows, { demo = false } = {}) {
  const now = nowIso();
  const find = db.prepare("SELECT id FROM performance_records WHERE ad_id = ? AND date_start = ? AND date_end = ? AND source = 'api'");
  const ins = db.prepare(`INSERT INTO performance_records (client_id, ad_id, date_start, date_end, spend, impressions, reach, clicks, leads, conversions, revenue, source, is_demo, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'api', ?, ?, ?)`);
  const upd = db.prepare('UPDATE performance_records SET spend = ?, impressions = ?, reach = ?, clicks = ?, leads = ?, conversions = ?, revenue = ?, is_demo = ?, updated_at = ? WHERE id = ?');
  let created = 0;
  let updated = 0;
  const flag = demo ? 1 : 0;
  db.transaction(() => {
    for (const r of rows) {
      if (!r.campaign || !r.date_start) continue;
      const ids = ensureAd(db, clientId, r);
      const ex = find.get(ids.ad_id, r.date_start, r.date_end);
      if (ex) { upd.run(r.spend, r.impressions, r.reach, r.clicks, r.leads, r.conversions, r.revenue, flag, now, ex.id); updated++; } else { ins.run(clientId, ids.ad_id, r.date_start, r.date_end, r.spend, r.impressions, r.reach, r.clicks, r.leads, r.conversions, r.revenue, flag, now, now); created++; }
    }
  })();
  return { created, updated };
}

// ---------- Connections ----------
export function getConnection(db, clientId) {
  return db.prepare('SELECT * FROM meta_connections WHERE client_id = ?').get(clientId) || null;
}

/** Saves a Facebook Login (OAuth) connection with the client's own token. */
export function saveConnection(db, { clientId, token, expiresAt, userId }) {
  const now = nowIso();
  db.prepare(`INSERT INTO meta_connections (client_id, token_encrypted, token_expires_at, status, mode, connected_by, created_at, updated_at)
    VALUES (?, ?, ?, 'connected', 'oauth', ?, ?, ?)
    ON CONFLICT(client_id) DO UPDATE SET token_encrypted = excluded.token_encrypted, token_expires_at = excluded.token_expires_at, mode = 'oauth',
      status = 'connected', last_error = NULL, connected_by = excluded.connected_by, updated_at = excluded.updated_at`)
    .run(clientId, encrypt(token), expiresAt, userId, now, now);
}

/** Starts a demo or agency-token connection. The ad account and Page are chosen next. */
export function startConnection(ctx, { clientId, userId }) {
  const method = connectMethod(ctx);
  if (method !== 'demo' && method !== 'token') throw new MetaError('Connect this client with Facebook Login instead.', null, 400);
  const now = nowIso();
  // token_encrypted only holds a placeholder: demo needs no token, and token mode uses the agency token
  ctx.db.prepare(`INSERT INTO meta_connections (client_id, token_encrypted, status, mode, connected_by, created_at, updated_at)
    VALUES (?, ?, 'connected', ?, ?, ?, ?)
    ON CONFLICT(client_id) DO UPDATE SET token_encrypted = excluded.token_encrypted, token_expires_at = NULL, mode = excluded.mode,
      ad_account_id = NULL, ad_account_name = NULL, page_id = NULL, page_name = NULL, page_token_encrypted = NULL,
      status = 'connected', last_error = NULL, last_synced_at = NULL, leads_synced_at = NULL, connected_by = excluded.connected_by, updated_at = excluded.updated_at`)
    .run(clientId, encrypt(method), method, userId, now, now);
  return getConnection(ctx.db, clientId);
}

/** Works out which Meta (demo or real) and which token to use for one client's connection. */
export function connectionCredentials(ctx, conn) {
  const pageToken = conn.page_token_encrypted ? decrypt(conn.page_token_encrypted) : null;
  if (conn.mode === 'demo') {
    if (metaMode(ctx) !== 'demo') throw new MetaError('This is a demo connection, and demo mode is off now that real Meta access is set up. Disconnect it and connect the real ad account.', null, 400);
    return { cfg: demoConfig(ctx), token: DEMO_USER_TOKEN, pageToken, demo: true };
  }
  if (conn.mode === 'token') {
    const t = agencyToken(ctx);
    if (!t) throw new MetaError(TOKEN_REMOVED, null, 400);
    return { cfg: ctx.config, token: t.token, pageToken, demo: false };
  }
  return { cfg: ctx.config, token: decrypt(conn.token_encrypted), pageToken, demo: false };
}

/** Public view of a connection: never includes tokens. */
export function publicConnection(c) {
  if (!c) return null;
  return {
    client_id: c.client_id, mode: c.mode, demo: c.mode === 'demo',
    ad_account_id: c.ad_account_id, ad_account_name: c.ad_account_name, page_id: c.page_id, page_name: c.page_name,
    status: c.status, last_synced_at: c.last_synced_at, leads_synced_at: c.leads_synced_at, last_error: c.last_error, token_expires_at: c.token_expires_at,
  };
}

/** Ad accounts and Pages this connection can see (tokens are never included). */
export async function listChoices(ctx, clientId) {
  const conn = getConnection(ctx.db, clientId);
  if (!conn) throw new MetaError('Connect Meta first.', null, 400);
  const { cfg, token } = connectionCredentials(ctx, conn);
  const [accounts, pages] = await Promise.all([listAdAccounts(cfg, token), listPages(cfg, token)]);
  const usedAccounts = new Set(ctx.db.prepare('SELECT ad_account_id FROM meta_connections WHERE ad_account_id IS NOT NULL AND client_id <> ?').pluck().all(clientId));
  const usedPages = new Set(ctx.db.prepare('SELECT page_id FROM meta_connections WHERE page_id IS NOT NULL AND client_id <> ?').pluck().all(clientId));
  return {
    accounts: accounts.map((a) => ({ id: String(a.account_id), name: a.name, currency: a.currency, in_use: usedAccounts.has(String(a.account_id)) })),
    pages: pages.map((p) => ({ id: String(p.id), name: p.name, in_use: usedPages.has(String(p.id)) })),
  };
}

/** Saves the chosen ad account and Page; subscribes the Page to lead notifications. */
export async function selectAccount(ctx, clientId, { adAccountId, pageId }) {
  const { db } = ctx;
  const conn = getConnection(db, clientId);
  if (!conn) throw new MetaError('Connect Meta first.', null, 400);
  const { cfg, token } = connectionCredentials(ctx, conn);
  const wanted = String(adAccountId).replace(/^act_/, '');
  // One ad account (and one Page) belongs to one client, so data and leads always go to the right client
  if (db.prepare('SELECT 1 FROM meta_connections WHERE ad_account_id = ? AND client_id <> ?').get(wanted, clientId)) {
    throw new MetaError('This ad account is already connected to another client. Each ad account can belong to one client only.', null, 409);
  }
  if (pageId && db.prepare('SELECT 1 FROM meta_connections WHERE page_id = ? AND client_id <> ?').get(String(pageId), clientId)) {
    throw new MetaError('This Facebook Page is already connected to another client. Each Page can belong to one client only, so its leads go to the right place.', null, 409);
  }
  const accounts = await listAdAccounts(cfg, token);
  const acct = accounts.find((a) => String(a.account_id) === wanted);
  if (!acct) throw new MetaError('That ad account is not available for this login.', null, 400);
  let page = null;
  const warnings = [];
  if (pageId) {
    const pages = await listPages(cfg, token);
    page = pages.find((p) => String(p.id) === String(pageId));
    if (!page) throw new MetaError('That Facebook Page is not available for this login.', null, 400);
    if (!page.access_token) throw new MetaError('Meta did not give a Page access token for this Page. Make sure the token has the pages_show_list and pages_read_engagement permissions.', null, 400);
    try {
      await graphPost(cfg, `${page.id}/subscribed_apps`, { subscribed_fields: 'leadgen' }, page.access_token);
    } catch (e) {
      // Instant lead notifications need this, but leads still arrive with every sync
      if (conn.mode === 'oauth') throw e;
      warnings.push(`Instant lead notifications could not be switched on (${e.message}). Leads will still be fetched with every sync.`);
    }
  }
  db.prepare(`UPDATE meta_connections SET ad_account_id = ?, ad_account_name = ?, page_id = ?, page_name = ?, page_token_encrypted = ?, status = 'connected',
    last_error = NULL, last_synced_at = CASE WHEN ad_account_id IS ? THEN last_synced_at ELSE NULL END, leads_synced_at = CASE WHEN page_id IS ? THEN leads_synced_at ELSE NULL END, updated_at = ? WHERE client_id = ?`)
    .run(String(acct.account_id), acct.name, page ? String(page.id) : null, page?.name || null, page ? encrypt(page.access_token) : null, String(acct.account_id), page ? String(page.id) : null, nowIso(), clientId);
  return { connection: publicConnection(getConnection(db, clientId)), warnings };
}

// ---------- Leads ----------
/** Converts Meta lead field_data into our lead fields + form answers. */
export function mapLeadFields(fieldData = []) {
  const out = { name: null, phone: null, email: null, answers: {} };
  let first = '';
  let last = '';
  for (const f of fieldData) {
    const v = Array.isArray(f.values) ? f.values.join(', ') : String(f.values ?? '');
    const k = String(f.name || '').toLowerCase();
    if (k === 'full_name' || k === 'name') out.name = v;
    else if (k === 'first_name') first = v;
    else if (k === 'last_name') last = v;
    else if (k === 'phone_number' || k === 'phone') out.phone = v;
    else if (k === 'email') out.email = v;
    else out.answers[String(f.name).replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())] = v;
  }
  if (!out.name && (first || last)) out.name = `${first} ${last}`.trim();
  return out;
}

/** Saves one lead from Meta for a client. Returns 1 when saved, 0 when it was already in the CRM. */
export function saveMetaLead(db, clientId, lead, { demo = false } = {}) {
  if (!lead?.id) return 0;
  const metaId = String(lead.id);
  if (db.prepare('SELECT 1 FROM leads WHERE meta_lead_id = ?').get(metaId)) return 0;
  const f = mapLeadFields(lead.field_data);
  const campaign = (lead.campaign_id && db.prepare('SELECT id FROM campaigns WHERE client_id = ? AND meta_id = ?').get(clientId, String(lead.campaign_id)))
    || (lead.campaign_name && db.prepare('SELECT id FROM campaigns WHERE client_id = ? AND name_key = ?').get(clientId, nameKey(lead.campaign_name))) || null;
  const ad = lead.ad_id ? db.prepare('SELECT a.id FROM ads a JOIN ad_sets s ON s.id = a.ad_set_id JOIN campaigns c ON c.id = s.campaign_id WHERE c.client_id = ? AND a.meta_id = ?').get(clientId, String(lead.ad_id)) : null;
  const parsed = lead.created_time ? Date.parse(lead.created_time) : NaN;
  const created = Number.isFinite(parsed) ? new Date(parsed).toISOString() : nowIso();
  const r = db.prepare(`INSERT OR IGNORE INTO leads (client_id, campaign_id, ad_id, campaign_name, ad_name, name, phone, email, form_answers, stage, position, source, is_demo, meta_lead_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, 'api', ?, ?, ?, ?)`).run(
    clientId, campaign?.id || null, ad?.id || null, lead.campaign_name || null, lead.ad_name || null, f.name, f.phone, f.email,
    JSON.stringify(f.answers), -Date.parse(created) / 1000, demo ? 1 : 0, metaId, created, nowIso(),
  );
  return r.changes;
}

/**
 * Fetches new leads from every lead form on the client's Page.
 * This works without a public webhook URL, so leads arrive even in demo mode or on a laptop.
 */
export async function syncLeads(ctx, conn, creds) {
  const nowMs = ctx.now().getTime();
  // First time: the last 30 days. After that: everything since the last check (with 1 hour of overlap; duplicates are skipped).
  const sinceMs = conn.leads_synced_at ? Date.parse(conn.leads_synced_at) - 3600 * 1000 : Date.parse(zonedStartOfDay(addDays(ctx.today(), -29), ctx.tz()));
  const forms = await graphGet(creds.cfg, `${conn.page_id}/leadgen_forms`, { fields: 'id,name,status', limit: '100' }, { token: creds.pageToken, maxPages: 10 });
  let created = 0;
  let skipped = 0;
  for (const form of forms) {
    const leads = await graphGet(creds.cfg, `${form.id}/leads`, {
      fields: LEAD_FIELDS,
      filtering: JSON.stringify([{ field: 'time_created', operator: 'GREATER_THAN', value: Math.floor(sinceMs / 1000) }]),
      limit: '100',
    }, { token: creds.pageToken, maxPages: 100 });
    ctx.db.transaction(() => {
      for (const lead of leads) { if (saveMetaLead(ctx.db, conn.client_id, lead, { demo: creds.demo })) created++; else skipped++; }
    })();
  }
  ctx.db.prepare('UPDATE meta_connections SET leads_synced_at = ? WHERE client_id = ?').run(new Date(nowMs).toISOString(), conn.client_id);
  return { created, skipped, forms: forms.length };
}

/** Handles one leadgen webhook change: fetches the lead and saves it (duplicates are ignored). */
export async function ingestLead(ctx, change) {
  const { db } = ctx;
  const v = change.value || {};
  if (!v.leadgen_id) return { skipped: 'no leadgen_id' };
  if (db.prepare('SELECT 1 FROM leads WHERE meta_lead_id = ?').get(String(v.leadgen_id))) return { skipped: 'duplicate' };
  const conn = db.prepare('SELECT * FROM meta_connections WHERE page_id = ?').get(String(v.page_id));
  if (!conn) return { skipped: 'unknown page' };
  const creds = connectionCredentials(ctx, conn);
  const lead = await graphGet(creds.cfg, String(v.leadgen_id), { fields: LEAD_FIELDS }, { token: creds.pageToken || creds.token });
  const created = saveMetaLead(db, conn.client_id, { ...lead, id: lead.id || v.leadgen_id }, { demo: creds.demo });
  return { created, client_id: conn.client_id };
}

/** Demo only: pretends a person just filled in the client's lead form, using the same path as a real webhook. */
export async function simulateDemoLead(ctx, clientId) {
  const conn = getConnection(ctx.db, clientId);
  if (!conn || conn.mode !== 'demo') throw new MetaError('Test leads can only be created for a demo connection.', null, 400);
  if (!conn.page_id) throw new MetaError('Choose a demo Facebook Page for this client first.', null, 400);
  const leadgenId = newSimulatedLeadId(conn.page_id, ctx.now().getTime());
  const result = await ingestLead(ctx, { field: 'leadgen', value: { leadgen_id: leadgenId, page_id: conn.page_id } });
  if (!result.created) throw new MetaError('The demo lead could not be saved. Please try again.');
  evaluateAlerts(ctx.db, ctx.settings(), ctx.now());
  return ctx.db.prepare('SELECT id, name, campaign_name, ad_name, created_at FROM leads WHERE meta_lead_id = ?').get(leadgenId);
}

// ---------- Sync ----------
export async function syncClient(ctx, clientId, { from, to } = {}) {
  const { db } = ctx;
  const conn = getConnection(db, clientId);
  if (!conn) throw new MetaError('This client is not connected to Meta.', null, 400);
  if (!conn.ad_account_id) throw new MetaError('Choose an ad account for this client first.', null, 400);
  const creds = connectionCredentials(ctx, conn);
  const today = ctx.today();
  // The first sync fetches 30 days. Later syncs fetch the last 7 days again, because Meta updates recent days for a while.
  const range = { from: from || addDays(today, conn.last_synced_at ? -6 : -29), to: to || today };
  let rows;
  let saved;
  try {
    rows = await fetchInsights(creds.cfg, creds.token, conn.ad_account_id, range.from, range.to);
    saved = upsertApiRecords(db, clientId, rows, { demo: creds.demo });
  } catch (e) {
    db.prepare("UPDATE meta_connections SET status = 'error', last_error = ?, updated_at = ? WHERE client_id = ?").run(String(e.message).slice(0, 300), nowIso(), clientId);
    throw e;
  }
  let leads = null;
  let warning = null;
  if (conn.page_id && creds.pageToken) {
    try {
      leads = await syncLeads(ctx, conn, creds);
    } catch (e) {
      warning = `Ad results were synced, but leads could not be fetched: ${e.message}`;
    }
  }
  db.prepare("UPDATE meta_connections SET status = 'connected', last_synced_at = ?, last_error = ?, updated_at = ? WHERE client_id = ?")
    .run(nowIso(), warning ? warning.slice(0, 300) : null, nowIso(), clientId);
  return { ...saved, rows: rows.length, range, leads, warning, demo: creds.demo };
}

export async function syncAllMeta(ctx) {
  const mode = metaMode(ctx);
  if (mode === 'off') return [];
  const conns = ctx.db.prepare("SELECT client_id, mode FROM meta_connections WHERE ad_account_id IS NOT NULL AND status <> 'disconnected'").all();
  const results = [];
  for (const c of conns) {
    if ((c.mode === 'demo') !== (mode === 'demo')) continue;
    try { results.push({ client_id: c.client_id, ...(await syncClient(ctx, c.client_id)) }); } catch (e) { console.error(`[meta] sync failed for client ${c.client_id}:`, e.message); }
  }
  return results;
}

// ---------- Webhook ----------
export function verifyWebhookSignature(cfg, rawBody, header) {
  if (!header || !cfg.meta.appSecret) return false;
  const expected = `sha256=${crypto.createHmac('sha256', cfg.meta.appSecret).update(rawBody).digest('hex')}`;
  const a = Buffer.from(expected);
  const b = Buffer.from(String(header));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ---------- Demo data ----------
export function demoSummary(db) {
  const n = (sql) => db.prepare(sql).pluck().get();
  return {
    connections: n("SELECT COUNT(*) FROM meta_connections WHERE mode = 'demo'"),
    records: n('SELECT COUNT(*) FROM performance_records WHERE is_demo = 1'),
    leads: n('SELECT COUNT(*) FROM leads WHERE is_demo = 1'),
    reports: n("SELECT COUNT(*) FROM reports WHERE json_extract(data_json, '$.hasDemoData') = 1"),
  };
}

/** Removes all demo data (or one client's): demo ad results, demo leads, demo campaigns, demo connections and reports that used demo data. */
export function removeDemoData(ctx, clientId = null) {
  const { db } = ctx;
  const only = clientId ? ' AND client_id = ?' : '';
  const args = clientId ? [clientId] : [];
  const out = db.transaction(() => {
    const records = db.prepare(`DELETE FROM performance_records WHERE is_demo = 1${only}`).run(...args).changes;
    const leads = db.prepare(`DELETE FROM leads WHERE is_demo = 1${only}`).run(...args).changes;
    // Demo campaigns, ad sets and ads that are now empty (demo Meta ids start with "demo")
    db.prepare(`DELETE FROM ads WHERE meta_id LIKE 'demo%'
      AND NOT EXISTS (SELECT 1 FROM performance_records r WHERE r.ad_id = ads.id) AND NOT EXISTS (SELECT 1 FROM leads l WHERE l.ad_id = ads.id)
      AND ad_set_id IN (SELECT s.id FROM ad_sets s JOIN campaigns c ON c.id = s.campaign_id WHERE 1 = 1${clientId ? ' AND c.client_id = ?' : ''})`).run(...args);
    db.prepare(`DELETE FROM ad_sets WHERE meta_id LIKE 'demo%' AND NOT EXISTS (SELECT 1 FROM ads a WHERE a.ad_set_id = ad_sets.id)
      AND campaign_id IN (SELECT id FROM campaigns WHERE 1 = 1${only})`).run(...args);
    db.prepare(`DELETE FROM campaigns WHERE meta_id LIKE 'demo%' AND NOT EXISTS (SELECT 1 FROM ad_sets s WHERE s.campaign_id = campaigns.id)
      AND NOT EXISTS (SELECT 1 FROM leads l WHERE l.campaign_id = campaigns.id)${only}`).run(...args);
    const reports = db.prepare(`DELETE FROM reports WHERE json_extract(data_json, '$.hasDemoData') = 1${only}`).run(...args).changes;
    const connections = db.prepare(`DELETE FROM meta_connections WHERE mode = 'demo'${only}`).run(...args).changes;
    return { records, leads, reports, connections };
  })();
  if (out.records || out.leads) evaluateAlerts(db, ctx.settings(), ctx.now()); // alerts caused by demo numbers resolve now
  return out;
}

/** Called when the server starts: once real Meta access is set up, leftover demo data is removed. */
export function switchOffDemoIfLive(ctx) {
  if (metaMode(ctx) !== 'live') return null;
  const s = demoSummary(ctx.db);
  if (!s.connections && !s.records && !s.leads && !s.reports) return null;
  const removed = removeDemoData(ctx);
  console.log(`[meta] Real Meta access is set up, so demo data was removed: ${removed.records} ad result rows, ${removed.leads} leads, ${removed.connections} demo connections.`);
  return removed;
}

// ---------- Agency access token ----------
export function publicAgencyToken(ctx) {
  const t = agencyToken(ctx);
  if (!t) return null;
  if (t.source === 'env') return { source: 'env', last4: t.token.slice(-4) };
  const r = t.row;
  const savedBy = r.saved_by ? ctx.db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(r.saved_by) : null;
  return {
    source: 'settings', last4: r.token_last4, meta_user_name: r.meta_user_name, meta_user_id: r.meta_user_id,
    expires_at: r.expires_at, scopes: r.scopes ? r.scopes.split(',') : null, saved_at: r.saved_at, saved_by: savedBy,
  };
}

/**
 * Checks a pasted access token with Meta, stores it encrypted and switches the app to live data.
 * Returns what was found (never the token itself) plus any warnings.
 */
export async function saveAgencyToken(ctx, rawToken, userId) {
  const { db, config: cfg } = ctx;
  const token = String(rawToken || '').trim().replace(/^Bearer\s+/i, '');
  if (token.length < 20 || /\s/.test(token)) throw new MetaError('This does not look like a Meta access token. Copy the whole token (a long string of letters and numbers) and try again.', null, 400);

  let me;
  try {
    me = await graphGet(cfg, 'me', { fields: 'id,name' }, { token });
  } catch (e) {
    throw new MetaError(`Meta did not accept this token: ${e.message}`, e.code, 400);
  }

  let finalToken = token;
  let expiresAt = null;
  let scopes = null;
  const warnings = [];

  // With the Meta app ID and secret, a short-lived token (1–2 hours) is exchanged for a 60-day token
  if (metaEnabled(cfg)) {
    try {
      const long = await graphGet(cfg, 'oauth/access_token', { grant_type: 'fb_exchange_token', client_id: cfg.meta.appId, client_secret: cfg.meta.appSecret, fb_exchange_token: token });
      if (long.access_token) {
        finalToken = long.access_token;
        if (long.expires_in) expiresAt = new Date(ctx.now().getTime() + long.expires_in * 1000).toISOString();
      }
    } catch { /* system user tokens and tokens of other apps cannot be exchanged: keep the token as it is */ }
  }

  // When does it expire, and which permissions does it have?
  try {
    const info = await graphGet(cfg, 'debug_token', { input_token: finalToken }, { token: finalToken });
    const d = info.data || {};
    if (d.expires_at) expiresAt = new Date(d.expires_at * 1000).toISOString();
    if (Array.isArray(d.scopes)) scopes = d.scopes;
  } catch { /* not every token may call debug_token */ }
  if (!scopes) {
    try {
      const perms = await graphGet(cfg, 'me/permissions', {}, { token: finalToken });
      scopes = perms.filter((p) => p.status === 'granted').map((p) => p.permission);
    } catch { /* system user tokens may not list permissions */ }
  }
  if (scopes && !scopes.includes('ads_read') && !scopes.includes('ads_management')) {
    throw new MetaError('This token does not have the ads_read permission, so ad results cannot be read. Create a new token with ads_read (and leads_retrieval for leads), then paste it here.', null, 400);
  }
  if (scopes && !scopes.includes('leads_retrieval')) warnings.push('The token does not have the leads_retrieval permission: ad results will sync, but Lead Ads leads will not.');

  let adAccounts = null;
  try {
    adAccounts = (await listAdAccounts(cfg, finalToken)).length;
    if (!adAccounts) warnings.push('Meta accepted the token, but it cannot see any ad accounts yet. Give this Meta user (or system user) access to your clients\' ad accounts in Meta Business Settings.');
  } catch (e) {
    warnings.push(`The token was saved, but the ad accounts could not be listed: ${e.message}`);
  }
  const nowMs = ctx.now().getTime();
  if (expiresAt && Date.parse(expiresAt) - nowMs < 3 * 86400 * 1000) {
    const hours = Math.max(0, Math.round((Date.parse(expiresAt) - nowMs) / 3600000));
    warnings.push(`This token expires in about ${hours} hour${hours === 1 ? '' : 's'}. For a token that does not expire, create a System User token in Meta Business Settings, or add META_APP_ID and META_APP_SECRET so the app can swap it for a 60-day token.`);
  }

  const now = nowIso();
  db.prepare(`INSERT INTO meta_agency_token (id, token_encrypted, token_last4, meta_user_id, meta_user_name, expires_at, scopes, saved_by, saved_at)
    VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET token_encrypted = excluded.token_encrypted, token_last4 = excluded.token_last4, meta_user_id = excluded.meta_user_id,
      meta_user_name = excluded.meta_user_name, expires_at = excluded.expires_at, scopes = excluded.scopes, saved_by = excluded.saved_by, saved_at = excluded.saved_at`)
    .run(encrypt(finalToken), finalToken.slice(-4), me.id ? String(me.id) : null, me.name || null, expiresAt, scopes ? scopes.join(',') : null, userId, now);
  // Clients that were waiting for a token can sync again
  db.prepare("UPDATE meta_connections SET status = 'connected', last_error = NULL, updated_at = ? WHERE mode = 'token' AND status = 'error'").run(now);
  const removedDemo = removeDemoData(ctx);
  return { token: publicAgencyToken(ctx), adAccounts, warnings, removedDemo };
}

export function removeAgencyToken(ctx) {
  const removed = ctx.db.prepare('DELETE FROM meta_agency_token WHERE id = 1').run().changes;
  if (!agencyToken(ctx)) {
    ctx.db.prepare("UPDATE meta_connections SET status = 'error', last_error = ?, updated_at = ? WHERE mode = 'token'").run(TOKEN_REMOVED, nowIso());
  }
  return removed > 0;
}
