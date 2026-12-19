import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireStaff, requireAdmin } from '../lib/auth.js';
import { validate, HttpError } from '../lib/http.js';
import { assertClientAccess, assertClientWrite } from '../lib/access.js';
import { metaEnabled } from '../config.js';
import { randomToken, timingSafeEqualStr } from '../lib/crypto.js';
import { isValidISODate } from '../../shared/dates.js';
import { nowIso } from '../db/index.js';
import {
  oauthDialogUrl, exchangeCodeForToken, saveConnection, getConnection, publicConnection, listChoices, startConnection,
  selectAccount, syncClient, verifyWebhookSignature, ingestLead, simulateDemoLead, MetaError,
  metaMode, connectMethod, publicAgencyToken, saveAgencyToken, removeAgencyToken, demoSummary, removeDemoData,
} from '../lib/meta.js';

const OAUTH_NOT_SET_UP = 'Facebook Login is not set up. Add META_APP_ID and META_APP_SECRET to the server settings (.env), or paste an access token in Settings → Meta API.';
const OFF = 'Meta is not set up. Paste an access token in Settings → Meta API. (Manual entry and CSV import work without it.)';

export default function metaRoutes(ctx) {
  const { db, config } = ctx;
  const r = Router();

  function requireOAuth() {
    if (!metaEnabled(config)) throw new HttpError(400, OAUTH_NOT_SET_UP);
  }

  async function wrap(fn) {
    try { return await fn(); } catch (e) {
      if (e instanceof MetaError) throw new HttpError(e.status || 502, e.status && e.status < 500 ? e.message : `Meta: ${e.message}`);
      throw e;
    }
  }

  const connectionOf = (clientId) => publicConnection(getConnection(db, clientId));

  r.get('/meta/status', requireStaff, (req, res) => {
    const c = assertClientAccess(db, req.user, req.query.client_id);
    const mode = metaMode(ctx);
    res.json({ enabled: mode !== 'off', mode, connect: connectMethod(ctx), connection: connectionOf(c.id) });
  });

  // ---------- Agency-wide settings (admin) ----------
  r.get('/meta/overview', requireAdmin, (req, res) => {
    const byMode = Object.fromEntries(db.prepare('SELECT mode, COUNT(*) AS n FROM meta_connections GROUP BY mode').all().map((x) => [x.mode, x.n]));
    res.json({
      mode: metaMode(ctx),
      connect: connectMethod(ctx),
      demo_allowed: config.meta.demo !== false,
      token: publicAgencyToken(ctx),
      oauth_available: metaEnabled(config),
      webhook_available: metaEnabled(config) && Boolean(config.meta.webhookVerifyToken),
      demo: demoSummary(db),
      connections: { demo: byMode.demo || 0, token: byMode.token || 0, oauth: byMode.oauth || 0 },
      graph_version: config.meta.graphVersion,
      webhook_url: `${config.appUrl}/api/meta/webhook`,
    });
  });

  r.put('/meta/token', requireAdmin, async (req, res) => {
    const body = validate(z.object({ token: z.string().trim().min(1, 'Paste the access token.').max(2000) }), req.body);
    const result = await wrap(() => saveAgencyToken(ctx, body.token, req.user.id));
    res.json({ ok: true, mode: metaMode(ctx), ...result });
  });

  r.delete('/meta/token', requireAdmin, (req, res) => {
    const removed = removeAgencyToken(ctx);
    res.json({ ok: true, removed, mode: metaMode(ctx), token: publicAgencyToken(ctx) });
  });

  r.post('/meta/demo/clear', requireAdmin, (req, res) => {
    const body = validate(z.object({ client_id: z.coerce.number().int().positive().optional() }), req.body || {});
    if (body.client_id) assertClientAccess(db, req.user, body.client_id);
    res.json({ ok: true, removed: removeDemoData(ctx, body.client_id || null) });
  });

  // ---------- Connecting a client ----------
  // Demo mode and agency-token mode: start a connection, then choose the ad account and Page
  r.post('/meta/connect', requireStaff, (req, res) => {
    const body = validate(z.object({ client_id: z.coerce.number().int().positive() }), req.body);
    const c = assertClientWrite(db, req.user, body.client_id);
    const method = connectMethod(ctx);
    if (!method) throw new HttpError(400, OFF);
    if (method === 'oauth') return res.json({ next: 'oauth', url: `/api/meta/connect?client_id=${c.id}` });
    startConnection(ctx, { clientId: c.id, userId: req.user.id });
    res.json({ next: 'choose', connection: connectionOf(c.id) });
  });

  // Facebook Login: the browser navigates here and is redirected to Facebook
  r.get('/meta/connect', requireStaff, (req, res) => {
    requireOAuth();
    const c = assertClientWrite(db, req.user, req.query.client_id);
    const state = randomToken(24);
    // Clean up old login attempts (created_at is an ISO timestamp, so compare with an ISO cutoff)
    db.prepare('DELETE FROM oauth_states WHERE created_at < ?').run(new Date(Date.now() - 3600 * 1000).toISOString());
    db.prepare('INSERT INTO oauth_states (state, client_id, user_id, created_at) VALUES (?, ?, ?, ?)').run(state, c.id, req.user.id, nowIso());
    res.redirect(oauthDialogUrl(config, state));
  });

  r.get('/meta/callback', requireAuth, async (req, res) => {
    requireOAuth();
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
    const c = assertClientWrite(db, req.user, req.query.client_id);
    // Page tokens are never sent to the browser
    res.json(await wrap(() => listChoices(ctx, c.id)));
  });

  r.post('/meta/select', requireStaff, async (req, res) => {
    const body = validate(z.object({ client_id: z.coerce.number().int().positive(), ad_account_id: z.string().min(1), page_id: z.string().optional().nullable() }), req.body);
    const c = assertClientWrite(db, req.user, body.client_id);
    res.json(await wrap(() => selectAccount(ctx, c.id, { adAccountId: body.ad_account_id, pageId: body.page_id || null })));
  });

  r.post('/meta/sync', requireStaff, async (req, res) => {
    const body = validate(z.object({ client_id: z.coerce.number().int().positive(), from: z.string().refine(isValidISODate).optional(), to: z.string().refine(isValidISODate).optional() }), req.body);
    const c = assertClientWrite(db, req.user, body.client_id);
    if (body.from && body.to && body.from > body.to) throw new HttpError(400, 'The start date must be on or before the end date.');
    const result = await wrap(() => syncClient(ctx, c.id, { from: body.from, to: body.to }));
    res.json({ ok: true, ...result, connection: connectionOf(c.id) });
  });

  // Demo only: a new lead "arrives" from the demo lead form, through the same code as a real webhook
  r.post('/meta/demo/lead', requireStaff, async (req, res) => {
    const body = validate(z.object({ client_id: z.coerce.number().int().positive() }), req.body);
    const c = assertClientWrite(db, req.user, body.client_id);
    const lead = await wrap(() => simulateDemoLead(ctx, c.id));
    res.status(201).json({ ok: true, lead });
  });

  r.delete('/meta/connection', requireStaff, (req, res) => {
    const c = assertClientWrite(db, req.user, req.query.client_id);
    const conn = getConnection(db, c.id);
    // Disconnecting a demo account also removes its demo numbers and leads. Real synced data is kept.
    const removed = conn?.mode === 'demo' ? removeDemoData(ctx, c.id) : null;
    db.prepare('DELETE FROM meta_connections WHERE client_id = ?').run(c.id);
    res.json({ ok: true, removed });
  });

  return r;
}

/** Public webhook for Meta Lead Ads (verification + lead notifications). Needs the Meta app secret to check signatures. */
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
