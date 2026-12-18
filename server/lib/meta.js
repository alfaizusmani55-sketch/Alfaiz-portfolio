// Optional Meta (Facebook / Instagram) Marketing API + Lead Ads integration.
// Everything here is switched off unless META_APP_ID and META_APP_SECRET are set.
// Access tokens are stored encrypted and never leave the server.
import crypto from 'node:crypto';
import { encrypt, decrypt } from './crypto.js';
import { ensureAd, nameKey } from './entities.js';
import { nowIso } from '../db/index.js';
import { addDays } from '../../shared/dates.js';

export const META_SCOPES = ['ads_read', 'leads_retrieval', 'pages_show_list', 'pages_read_engagement', 'pages_manage_metadata'];

export class MetaError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

function graphBase(cfg) {
  return `https://graph.facebook.com/${cfg.meta.graphVersion}`;
}

function appSecretProof(cfg, token) {
  return crypto.createHmac('sha256', cfg.meta.appSecret).update(token).digest('hex');
}

/** GET a Graph API path. Follows paging up to maxPages and returns all `data` items when present. */
export async function graphGet(cfg, path, params = {}, { token, maxPages = 20 } = {}) {
  const doFetch = cfg.fetch || fetch;
  const qs = new URLSearchParams({ ...params, ...(token ? { access_token: token, appsecret_proof: appSecretProof(cfg, token) } : {}) });
  let url = `${graphBase(cfg)}/${path.replace(/^\//, '')}?${qs}`;
  const items = [];
  let single = null;
  for (let page = 0; page < maxPages && url; page++) {
    const res = await doFetch(url);
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json.error) throw new MetaError(json.error?.message || `Meta API error (HTTP ${res.status})`, json.error?.code);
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
  const body = new URLSearchParams({ ...params, access_token: token, appsecret_proof: appSecretProof(cfg, token) });
  const res = await doFetch(`${graphBase(cfg)}/${path}`, { method: 'POST', body });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) throw new MetaError(json.error?.message || `Meta API error (HTTP ${res.status})`, json.error?.code);
  return json;
}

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

/** Saves API rows (insert or update). API data has the highest priority, so it replaces CSV/manual data for the same ad and day. */
export function upsertApiRecords(db, clientId, rows) {
  const now = nowIso();
  const find = db.prepare("SELECT id FROM performance_records WHERE ad_id = ? AND date_start = ? AND date_end = ? AND source = 'api'");
  const ins = db.prepare(`INSERT INTO performance_records (client_id, ad_id, date_start, date_end, spend, impressions, reach, clicks, leads, conversions, revenue, source, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'api', ?, ?)`);
  const upd = db.prepare('UPDATE performance_records SET spend = ?, impressions = ?, reach = ?, clicks = ?, leads = ?, conversions = ?, revenue = ?, updated_at = ? WHERE id = ?');
  let created = 0;
  let updated = 0;
  db.transaction(() => {
    for (const r of rows) {
      if (!r.campaign || !r.date_start) continue;
      const ids = ensureAd(db, clientId, r);
      const ex = find.get(ids.ad_id, r.date_start, r.date_end);
      if (ex) { upd.run(r.spend, r.impressions, r.reach, r.clicks, r.leads, r.conversions, r.revenue, now, ex.id); updated++; } else { ins.run(clientId, ids.ad_id, r.date_start, r.date_end, r.spend, r.impressions, r.reach, r.clicks, r.leads, r.conversions, r.revenue, now, now); created++; }
    }
  })();
  return { created, updated };
}

export function saveConnection(db, { clientId, token, expiresAt, userId }) {
  const now = nowIso();
  db.prepare(`INSERT INTO meta_connections (client_id, token_encrypted, token_expires_at, status, connected_by, created_at, updated_at)
    VALUES (?, ?, ?, 'connected', ?, ?, ?)
    ON CONFLICT(client_id) DO UPDATE SET token_encrypted = excluded.token_encrypted, token_expires_at = excluded.token_expires_at,
      status = 'connected', last_error = NULL, connected_by = excluded.connected_by, updated_at = excluded.updated_at`)
    .run(clientId, encrypt(token), expiresAt, userId, now, now);
}

export function getConnectionToken(db, clientId) {
  const c = db.prepare('SELECT * FROM meta_connections WHERE client_id = ?').get(clientId);
  if (!c) return null;
  return { ...c, token: decrypt(c.token_encrypted), pageToken: c.page_token_encrypted ? decrypt(c.page_token_encrypted) : null };
}

/** Public view of a connection: never includes tokens. */
export function publicConnection(c) {
  if (!c) return null;
  return {
    client_id: c.client_id, ad_account_id: c.ad_account_id, ad_account_name: c.ad_account_name, page_id: c.page_id, page_name: c.page_name,
    status: c.status, last_synced_at: c.last_synced_at, last_error: c.last_error, token_expires_at: c.token_expires_at,
  };
}

export async function syncClient(ctx, clientId, { from, to } = {}) {
  const { db, config } = ctx;
  const conn = getConnectionToken(db, clientId);
  if (!conn) throw new MetaError('This client is not connected to Meta.');
  if (!conn.ad_account_id) throw new MetaError('Choose an ad account for this client first.');
  const today = ctx.today();
  const range = { from: from || addDays(today, -6), to: to || today };
  try {
    const rows = await fetchInsights(config, conn.token, conn.ad_account_id, range.from, range.to);
    const result = upsertApiRecords(db, clientId, rows);
    db.prepare("UPDATE meta_connections SET status = 'connected', last_synced_at = ?, last_error = NULL, updated_at = ? WHERE client_id = ?").run(nowIso(), nowIso(), clientId);
    return { ...result, rows: rows.length, range };
  } catch (e) {
    db.prepare("UPDATE meta_connections SET status = 'error', last_error = ?, updated_at = ? WHERE client_id = ?").run(String(e.message).slice(0, 300), nowIso(), clientId);
    throw e;
  }
}

export async function syncAllMeta(ctx) {
  const ids = ctx.db.prepare("SELECT client_id FROM meta_connections WHERE ad_account_id IS NOT NULL AND status <> 'disconnected'").pluck().all();
  for (const id of ids) {
    try { await syncClient(ctx, id); } catch (e) { console.error(`[meta] sync failed for client ${id}:`, e.message); }
  }
}

export function verifyWebhookSignature(cfg, rawBody, header) {
  if (!header || !cfg.meta.appSecret) return false;
  const expected = `sha256=${crypto.createHmac('sha256', cfg.meta.appSecret).update(rawBody).digest('hex')}`;
  const a = Buffer.from(expected);
  const b = Buffer.from(String(header));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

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

/** Handles one leadgen webhook change: fetches the lead and saves it (duplicates are ignored). */
export async function ingestLead(ctx, change) {
  const { db, config } = ctx;
  const v = change.value || {};
  if (!v.leadgen_id) return { skipped: 'no leadgen_id' };
  if (db.prepare('SELECT 1 FROM leads WHERE meta_lead_id = ?').get(String(v.leadgen_id))) return { skipped: 'duplicate' };
  const connRow = db.prepare('SELECT client_id FROM meta_connections WHERE page_id = ?').get(String(v.page_id));
  if (!connRow) return { skipped: 'unknown page' };
  const conn = getConnectionToken(db, connRow.client_id);
  const lead = await graphGet(config, String(v.leadgen_id), { fields: 'created_time,field_data,ad_id,ad_name,campaign_id,campaign_name,form_id' }, { token: conn.pageToken || conn.token });
  const f = mapLeadFields(lead.field_data);
  const campaign = lead.campaign_id ? db.prepare('SELECT id FROM campaigns WHERE client_id = ? AND meta_id = ?').get(conn.client_id, String(lead.campaign_id))
    : lead.campaign_name ? db.prepare('SELECT id FROM campaigns WHERE client_id = ? AND name_key = ?').get(conn.client_id, nameKey(lead.campaign_name)) : null;
  const ad = lead.ad_id ? db.prepare('SELECT a.id FROM ads a JOIN ad_sets s ON s.id = a.ad_set_id JOIN campaigns c ON c.id = s.campaign_id WHERE c.client_id = ? AND a.meta_id = ?').get(conn.client_id, String(lead.ad_id)) : null;
  const created = lead.created_time ? new Date(lead.created_time).toISOString() : nowIso();
  const now = nowIso();
  const r = db.prepare(`INSERT OR IGNORE INTO leads (client_id, campaign_id, ad_id, campaign_name, ad_name, name, phone, email, form_answers, stage, position, source, meta_lead_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, 'api', ?, ?, ?)`).run(
    conn.client_id, campaign?.id || null, ad?.id || null, lead.campaign_name || null, lead.ad_name || null, f.name, f.phone, f.email,
    JSON.stringify(f.answers), -Date.parse(created) / 1000, String(v.leadgen_id), created, now,
  );
  return { created: r.changes, client_id: conn.client_id };
}

/** Saves the chosen ad account and page; subscribes the page to lead notifications. */
export async function selectAccount(ctx, clientId, { adAccountId, pageId }) {
  const { db, config } = ctx;
  const conn = getConnectionToken(db, clientId);
  if (!conn) throw new MetaError('Connect Meta first.');
  const accounts = await listAdAccounts(config, conn.token);
  const acct = accounts.find((a) => String(a.account_id) === String(adAccountId).replace(/^act_/, ''));
  if (!acct) throw new MetaError('That ad account is not available for this login.');
  let page = null;
  if (pageId) {
    const pages = await listPages(config, conn.token);
    page = pages.find((p) => String(p.id) === String(pageId));
    if (!page) throw new MetaError('That Facebook Page is not available for this login.');
    await graphPost(config, `${page.id}/subscribed_apps`, { subscribed_fields: 'leadgen' }, page.access_token);
  }
  db.prepare(`UPDATE meta_connections SET ad_account_id = ?, ad_account_name = ?, page_id = ?, page_name = ?, page_token_encrypted = ?, status = 'connected', updated_at = ? WHERE client_id = ?`)
    .run(String(acct.account_id), acct.name, page?.id || null, page?.name || null, page ? encrypt(page.access_token) : null, nowIso(), clientId);
  return publicConnection(db.prepare('SELECT * FROM meta_connections WHERE client_id = ?').get(clientId));
}
