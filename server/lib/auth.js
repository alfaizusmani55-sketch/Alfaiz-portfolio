// Email + password login with server-side sessions in an httpOnly cookie.
import bcrypt from 'bcryptjs';
import { randomToken, sha256 } from './crypto.js';
import { HttpError } from './http.js';

export const SESSION_COOKIE = 'afz_session';
let bcryptRounds = 10;
export function setBcryptRounds(n) { bcryptRounds = n; }

export function hashPassword(plain) {
  return bcrypt.hashSync(String(plain), bcryptRounds);
}

let dummy = null;
/** A throwaway hash so failed logins take as long as real ones. */
export function dummyHash() {
  if (!dummy) dummy = hashPassword('not-a-real-password-1');
  return dummy;
}

export function verifyPassword(plain, hash) {
  return bcrypt.compareSync(String(plain), hash);
}

/** Password rule: at least 8 characters with a letter and a number. */
export function passwordProblem(pw) {
  if (typeof pw !== 'string' || pw.length < 8) return 'Password must be at least 8 characters.';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'Password must contain at least one letter and one number.';
  return null;
}

export function createSession(db, userId, userAgent, days) {
  const token = randomToken(32);
  const now = new Date();
  const expires = new Date(now.getTime() + days * 86400000);
  db.prepare('INSERT INTO sessions (id, user_id, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?)')
    .run(sha256(token), userId, now.toISOString(), expires.toISOString(), String(userAgent || '').slice(0, 200));
  return { token, expires };
}

export function destroySession(db, token) {
  if (token) db.prepare('DELETE FROM sessions WHERE id = ?').run(sha256(token));
}

export function publicUser(u) {
  if (!u) return null;
  return { id: u.id, name: u.name, email: u.email, role: u.role, client_id: u.client_id, phone: u.phone, active: !!u.active };
}

/** Express middleware: attaches req.user when a valid session cookie is present. */
export function sessionMiddleware(db) {
  const find = db.prepare(`
    SELECT u.*, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.id = ? AND u.active = 1`);
  return (req, _res, next) => {
    const token = req.cookies?.[SESSION_COOKIE];
    if (token) {
      const row = find.get(sha256(token));
      if (row && row.expires_at > new Date().toISOString()) {
        req.user = publicUser(row);
        req.sessionToken = token;
      }
    }
    next();
  };
}

export function requireAuth(req, _res, next) {
  if (!req.user) return next(new HttpError(401, 'Please log in.'));
  next();
}

export function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.user) return next(new HttpError(401, 'Please log in.'));
    if (!roles.includes(req.user.role)) return next(new HttpError(403, 'You do not have permission to do this.'));
    next();
  };
}

/** Agency staff = admin or team member (clients are view-only). */
export const requireStaff = requireRole('admin', 'team');
export const requireAdmin = requireRole('admin');

// ---- Simple login rate limiting (per IP + email) ----
const attempts = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILS = 8;

export function loginRateLimited(key) {
  const a = attempts.get(key);
  if (!a) return false;
  if (Date.now() - a.first > WINDOW_MS) { attempts.delete(key); return false; }
  return a.count >= MAX_FAILS;
}
export function recordLoginFailure(key) {
  const a = attempts.get(key);
  if (!a || Date.now() - a.first > WINDOW_MS) attempts.set(key, { first: Date.now(), count: 1 });
  else a.count++;
}
export function clearLoginFailures(key) { attempts.delete(key); }
export function resetRateLimiter() { attempts.clear(); }
