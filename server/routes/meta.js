import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireStaff } from '../lib/auth.js';
import { validate, HttpError } from '../lib/http.js';
import { assertClientAccess, assertClientWrite } from '../lib/access.js';
import { metaEnabled } from '../config.js';
import { randomToken, timingSafeEqualStr } from '../lib/crypto.js';
import { isValidISODate } from '../../shared/dates.js';
import { nowIso } from '../db/index.js';
import {
  oauthDialogUrl, exchangeCodeForToken, saveConnection, getConnectionToken, publicConnection, listAdAccounts, listPages,
  selectAccount, syncClient, verifyWebhookSignature, ingestLead, MetaError,
} from '../lib/meta.js';

const NOT_SET_UP = 'The Meta API is not set up. Add META_APP_ID and META_APP_SECRET to the server settings (.env) to enable it. Manual entry and CSV import work without it.';

export default function metaRoutes(ctx) {
  const { db, config } = ctx;
  const r = Router();

  function requireEnabled() {
    if (!metaEnabled(config)) throw new HttpError(400, NOT_SET_UP);
  }

  async function wrap(fn) {
    try { return await fn(); } catch (e) {
      if (e instanceof MetaError) throw new HttpError(502, `Meta: ${e.message}`);
      throw e;
    }
  }

  r.get('/meta/status', requireStaff, (req, res) => {
    const c = assertClientAccess(db, req.user, req.query.client_id);
    res.json({ enabled: metaEnabled(config), connection: publicConnection(db.prepare('SELECT * FROM meta_connections WHERE client_id = ?').get(c.id)) });
  });

  // Browser navigates here; we redirect to Facebook Login
  r.get('/meta/connect', requireStaff, (req, res) => {
    requireEnabled();
    const c = assertClientWrite(db, req.user, req.query.client_id);
    const state = randomToken(24);
    // Clean up old login attempts (created_at is an ISO timestamp, so compare with an ISO cutoff)
    db.prepare('DELETE FROM oauth_states WHERE created_at < ?').run(new Date(Date.now() - 3600 * 1000).toISOString());
    db.prepare('INSERT INTO oauth_states (state, client_id, user_id, created_at) VALUES (?, ?, ?, ?)').run(state, c.id, req.user.id, nowIso());
    res.redirect(oauthDialogUrl(config, state));
  });

  r.get('/meta/callback', requireAuth, async (req, res) => {
    requireEnabled();
    const { code, state, error_description: errDesc } = req.query;
    const row = state ? db.prepare('SELECT * FROM oauth_states WHERE state = ?').get(String(state)) : null;
    if (!row || !timingSafeEqualStr(row.state, String(state)) || row.user_id !== req.user.id) throw new HttpError(400, 'This Meta login link has expired. Please try connecting again.');
    db.prepare('DELETE FROM oauth_states WHERE state = ?').run(row.state);
    if (Date.now() - Date.parse(row.created_at) > 15 * 60 * 1000) throw new HttpError(400, 'This Meta login link has expired. Please try connecting again.');
    if (!code) return res.redirect(`${config.appUrl}/clients/${row.client_id}?meta=cancelled&reason=${encodeURIComponent(String(errDesc || ''))}`);
    assertClientWrite(db, req.user, row.client_id);
    await wrap(async () => {
      const { token, expiresAt } = await exchangeCodeForToken(config, String(code));
      saveConnection(db, { clientId: row.client_id, token, expiresAt, userId: req.user.id });
    });
    res.redirect(`${config.appUrl}/clients/${row.client_id}?meta=choose`);
  });

  r.get('/meta/accounts', requireStaff, async (req, res) => {
    requireEnabled();
    const c = assertClientWrite(db, req.user, req.query.client_id);
    const conn = getConnectionToken(db, c.id);
    if (!conn) throw new HttpError(400, 'Connect Meta first.');
    const [accounts, pages] = await wrap(() => Promise.all([listAdAccounts(config, conn.token), listPages(config, conn.token)]));
    // Never send page tokens to the browser
    res.json({ accounts: accounts.map((a) => ({ id: a.account_id, name: a.name, currency: a.currency })), pages: pages.map((p) => ({ id: p.id, name: p.name })) });
  });

  r.post('/meta/select', requireStaff, async (req, res) => {
    requireEnabled();
    const body = validate(z.object({ client_id: z.coerce.number().int().positive(), ad_account_id: z.string().min(1), page_id: z.string().optional().nullable() }), req.body);
    const c = assertClientWrite(db, req.user, body.client_id);
    const connection = await wrap(() => selectAccount(ctx, c.id, { adAccountId: body.ad_account_id, pageId: body.page_id }));
    res.json({ connection });
  });

  r.post('/meta/sync', requireStaff, async (req, res) => {
    requireEnabled();
    const body = validate(z.object({ client_id: z.coerce.number().int().positive(), from: z.string().refine(isValidISODate).optional(), to: z.string().refine(isValidISODate).optional() }), req.body);
    const c = assertClientWrite(db, req.user, body.client_id);
    const result = await wrap(() => syncClient(ctx, c.id, { from: body.from, to: body.to }));
    res.json({ ok: true, ...result });
  });

  r.delete('/meta/connection', requireStaff, (req, res) => {
    const c = assertClientWrite(db, req.user, req.query.client_id);
    db.prepare('DELETE FROM meta_connections WHERE client_id = ?').run(c.id);
    res.json({ ok: true });
  });

  return r;
}

/** Public webhook for Meta Lead Ads (verification + lead notifications). */
export function metaWebhookRoutes(ctx) {
  const { config } = ctx;
  const r = Router();

  r.get('/', (req, res) => {
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    if (mode === 'subscribe' && config.meta.webhookVerifyToken && token && timingSafeEqualStr(token, config.meta.webhookVerifyToken)) {
      return res.type('text/plain').send(String(req.query['hub.challenge'] ?? ''));
    }
    res.sendStatus(403);
  });

  r.post('/', async (req, res) => {
    if (!metaEnabled(config)) return res.sendStatus(404);
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
    if (!verifyWebhookSignature(config, raw, req.get('X-Hub-Signature-256'))) return res.sendStatus(401);
    let payload;
    try { payload = JSON.parse(raw.toString('utf8')); } catch { return res.sendStatus(400); }
    const results = [];
    for (const entry of payload.entry || []) {
      for (const change of entry.changes || []) {
        if (change.field !== 'leadgen') continue;
        try { results.push(await ingestLead(ctx, change)); } catch (e) { console.error('[meta webhook] lead failed:', e.message); results.push({ error: e.message }); }
      }
    }
    res.json({ received: true, processed: results.filter((x) => x.created).length });
  });

  return r;
}
