import { Router } from 'express';
import { z } from 'zod';
import {
  SESSION_COOKIE, verifyPassword, createSession, destroySession, publicUser, requireAuth, hashPassword, passwordProblem,
  loginRateLimited, recordLoginFailure, clearLoginFailures, dummyHash,
} from '../lib/auth.js';
import { validate, HttpError } from '../lib/http.js';
import { metaMode, connectMethod } from '../lib/meta.js';
import { nowIso } from '../db/index.js';
import { sha256 } from '../lib/crypto.js';
import { DEMO_PASSWORD } from '../seed.js';

const loginSchema = z.object({ email: z.string().trim().min(1, 'is required').max(200), password: z.string().min(1, 'is required').max(200) });

/** What the screens need to know about Meta. Client logins only learn whether Meta exists, nothing more. */
function metaFeatures(ctx, user) {
  const mode = metaMode(ctx);
  if (user.role === 'client') return { meta: mode !== 'off' };
  return { meta: mode !== 'off', metaMode: mode, metaConnect: connectMethod(ctx) };
}

export default function authRoutes(ctx) {
  const { db, config } = ctx;
  const r = Router();

  function cookieOptions(expires) {
    return { httpOnly: true, sameSite: 'lax', secure: config.cookieSecure, path: '/', ...(expires ? { expires } : {}) };
  }

  r.post('/auth/login', (req, res) => {
    const { email, password } = validate(loginSchema, req.body);
    const key = `${req.ip}|${email.toLowerCase()}`;
    if (loginRateLimited(key)) throw new HttpError(429, 'Too many failed attempts. Please wait 15 minutes and try again.');
    const user = db.prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE').get(email);
    // Always run bcrypt so response time does not reveal whether the email exists
    const ok = verifyPassword(password, user?.password_hash || dummyHash());
    if (!user || !ok) {
      recordLoginFailure(key);
      throw new HttpError(401, 'Wrong email or password.');
    }
    if (!user.active) throw new HttpError(403, 'This account has been deactivated. Please contact the agency.');
    clearLoginFailures(key);
    const { token, expires } = createSession(db, user.id, req.get('user-agent'), config.sessionDays);
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowIso(), user.id);
    res.cookie(SESSION_COOKIE, token, cookieOptions(expires));
    res.json({ user: publicUser(user) });
  });

  // Public: what the login page needs (agency name, and the demo logins in demo mode only)
  r.get('/auth/config', (req, res) => {
    const s = ctx.settings();
    let demo = null;
    if (config.showDemoLogins) {
      const users = db.prepare(`SELECT u.email, u.name, u.role, c.business_name AS client_name FROM users u LEFT JOIN clients c ON c.id = u.client_id
        WHERE u.active = 1 AND u.email LIKE '%.test' ORDER BY CASE u.role WHEN 'admin' THEN 0 WHEN 'team' THEN 1 ELSE 2 END, u.id`).all();
      if (users.length) demo = { password: DEMO_PASSWORD, users };
    }
    res.json({ agency_name: s.agency_name, demo });
  });

  r.post('/auth/logout', (req, res) => {
    destroySession(db, req.sessionToken);
    res.clearCookie(SESSION_COOKIE, cookieOptions());
    res.json({ ok: true });
  });

  r.get('/auth/me', requireAuth, (req, res) => {
    const s = ctx.settings();
    const client = req.user.client_id ? db.prepare('SELECT id, business_name, status FROM clients WHERE id = ?').get(req.user.client_id) : null;
    res.json({
      user: req.user,
      client,
      app: {
        agency_name: s.agency_name, currency: s.currency, timezone: s.timezone, country_code: s.country_code, today: ctx.today(),
        features: { ...metaFeatures(ctx, req.user), smtp: ctx.mailer.configured },
      },
    });
  });

  r.post('/auth/change-password', requireAuth, (req, res) => {
    const { current, next } = validate(z.object({ current: z.string().min(1, 'is required'), next: z.string() }), req.body);
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
    if (!verifyPassword(current, row.password_hash)) throw new HttpError(400, 'Your current password is not correct.');
    const problem = passwordProblem(next);
    if (problem) throw new HttpError(400, problem);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(next), req.user.id);
    // Sign out every other device; this one stays signed in
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND id <> ?').run(req.user.id, sha256(req.sessionToken));
    res.json({ ok: true });
  });

  return r;
}
