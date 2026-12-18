// Login, sessions, CSRF protection, rate limiting and password change.
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { makeTestApp, HEADER, USERS } from '../helpers.js';
import { DEMO_PASSWORD } from '../../server/seed.js';

let t;
beforeEach(() => { t = makeTestApp(); });

describe('login', () => {
  it('signs in with the right password and sets a secure session cookie', async () => {
    const res = await request(t.app).post('/api/auth/login').set(HEADER).send({ email: USERS.admin, password: DEMO_PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ email: USERS.admin, role: 'admin' });
    expect(res.body.user.password_hash).toBeUndefined();
    const cookie = res.headers['set-cookie'].join(';');
    expect(cookie).toMatch(/afz_session=/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
  });

  it('email is not case sensitive', async () => {
    const res = await request(t.app).post('/api/auth/login').set(HEADER).send({ email: 'ADMIN@Alfaiz.TEST', password: DEMO_PASSWORD });
    expect(res.status).toBe(200);
  });

  it('rejects a wrong password and an unknown email with the same message', async () => {
    const a = await request(t.app).post('/api/auth/login').set(HEADER).send({ email: USERS.admin, password: 'wrong-password' });
    const b = await request(t.app).post('/api/auth/login').set(HEADER).send({ email: 'nobody@alfaiz.test', password: 'wrong-password' });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.error).toBe(b.body.error);
  });

  it('rejects empty fields', async () => {
    const res = await request(t.app).post('/api/auth/login').set(HEADER).send({ email: '', password: '' });
    expect(res.status).toBe(400);
  });

  it('blocks a deactivated account', async () => {
    t.db.prepare('UPDATE users SET active = 0 WHERE email = ?').run(USERS.rohan);
    const res = await request(t.app).post('/api/auth/login').set(HEADER).send({ email: USERS.rohan, password: DEMO_PASSWORD });
    expect(res.status).toBe(403);
  });

  it('locks out after 8 wrong passwords (rate limit)', async () => {
    for (let i = 0; i < 8; i++) {
      const r = await request(t.app).post('/api/auth/login').set(HEADER).send({ email: USERS.sana, password: `bad-${i}` });
      expect(r.status).toBe(401);
    }
    const locked = await request(t.app).post('/api/auth/login').set(HEADER).send({ email: USERS.sana, password: DEMO_PASSWORD });
    expect(locked.status).toBe(429);
  });
});

describe('sessions', () => {
  it('protects the API when signed out', async () => {
    for (const url of ['/api/auth/me', '/api/dashboard', '/api/clients', '/api/leads', '/api/records', '/api/reports', '/api/campaigns']) {
      const res = await request(t.app).get(url);
      expect(res.status, url).toBe(401);
    }
  });

  it('/auth/me returns the user and app settings', async () => {
    const admin = await t.login('admin');
    const res = await admin.get('/api/auth/me');
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('admin');
    expect(res.body.app).toMatchObject({ agency_name: 'Alfaiz', currency: 'INR', timezone: 'Asia/Kolkata', today: '2026-12-18' });
  });

  it('a client login knows its own business', async () => {
    const c = await t.login('greenleaf');
    const res = await c.get('/api/auth/me');
    expect(res.body.user.role).toBe('client');
    expect(res.body.client.business_name).toBe('Greenleaf Organic Café');
  });

  it('logout ends the session', async () => {
    const admin = await t.login('admin');
    expect((await admin.post('/api/auth/logout')).status).toBe(200);
    expect((await admin.get('/api/auth/me')).status).toBe(401);
  });

  it('a made-up session cookie does not work', async () => {
    const res = await request(t.app).get('/api/auth/me').set('Cookie', 'afz_session=forged-token-value');
    expect(res.status).toBe(401);
  });
});

describe('CSRF protection', () => {
  it('blocks writes without the security header', async () => {
    const admin = await t.login('admin');
    const res = await admin.agent.post('/api/clients').send({ business_name: 'No Header Co' });
    expect(res.status).toBe(403);
    expect(t.db.prepare("SELECT COUNT(*) FROM clients WHERE business_name = 'No Header Co'").pluck().get()).toBe(0);
  });
  it('blocks login without the header too', async () => {
    const res = await request(t.app).post('/api/auth/login').send({ email: USERS.admin, password: DEMO_PASSWORD });
    expect(res.status).toBe(403);
  });
});

describe('change password', () => {
  it('needs the current password and a strong new one', async () => {
    const u = await t.login('sana');
    expect((await u.post('/api/auth/change-password', { current: 'nope', next: 'NewStrong#2026' })).status).toBe(400);
    expect((await u.post('/api/auth/change-password', { current: DEMO_PASSWORD, next: 'short' })).status).toBe(400);
  });

  it('keeps this device signed in, signs out other devices, and the new password works', async () => {
    const here = await t.login('sana');
    const other = await t.login('sana');
    const res = await here.post('/api/auth/change-password', { current: DEMO_PASSWORD, next: 'NewStrong#2026' });
    expect(res.status).toBe(200);
    expect((await here.get('/api/auth/me')).status).toBe(200);
    expect((await other.get('/api/auth/me')).status).toBe(401);
    const old = await request(t.app).post('/api/auth/login').set(HEADER).send({ email: USERS.sana, password: DEMO_PASSWORD });
    expect(old.status).toBe(401);
    const fresh = await request(t.app).post('/api/auth/login').set(HEADER).send({ email: USERS.sana, password: 'NewStrong#2026' });
    expect(fresh.status).toBe(200);
  });

  it('stores passwords as bcrypt hashes, never as plain text', () => {
    const hashes = t.db.prepare('SELECT password_hash FROM users').pluck().all();
    for (const h of hashes) {
      expect(h).toMatch(/^\$2[aby]\$/);
      expect(h).not.toContain(DEMO_PASSWORD);
    }
  });
});

describe('login page config', () => {
  it('shows demo logins only when demo mode is on', async () => {
    const on = await request(t.app).get('/api/auth/config');
    expect(on.body.demo.users.length).toBe(8);
    const prod = makeTestApp({ overrides: { showDemoLogins: false } });
    const off = await request(prod.app).get('/api/auth/config');
    expect(off.body).toEqual({ agency_name: 'Alfaiz', demo: null });
  });
});

describe('security headers', () => {
  it('sends a content security policy and no-store on API responses', async () => {
    const res = await request(t.app).get('/api/health');
    expect(res.headers['content-security-policy']).toMatch(/default-src 'self'/);
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['cache-control']).toBe('no-store');
  });
});
