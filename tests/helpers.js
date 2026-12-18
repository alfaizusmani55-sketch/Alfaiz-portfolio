// Test helpers: a fresh in-memory database with the sample data, and logged-in API clients.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { loadConfig } from '../server/config.js';
import { openDb } from '../server/db/index.js';
import { createApp } from '../server/app.js';
import { createMailer } from '../server/lib/mailer.js';
import { setBcryptRounds, resetRateLimiter } from '../server/lib/auth.js';
import { setEncryptionKeyForTests } from '../server/lib/crypto.js';
import { seedDemo, DEMO_PASSWORD } from '../server/seed.js';

export const TODAY = '2026-12-18';
// Midday in India on TODAY: every test sees the same "now"
export const NOW = new Date('2026-12-18T06:30:00.000Z');
export const HEADER = { 'X-Requested-With': 'AlfaizCRM' };

export const USERS = {
  admin: 'admin@alfaiz.test',
  sana: 'sana@alfaiz.test', // team: Greenleaf (1), UrbanNest (2), SmileCraft (3)
  rohan: 'rohan@alfaiz.test', // team: FitForge (4), Brightpath (5)
  greenleaf: 'owner@greenleafcafe.test', // client 1
  urbannest: 'sales@urbannest.test', // client 2
  smilecraft: 'frontdesk@smilecraft.test', // client 3
  fitforge: 'imran@fitforge.test', // client 4
  brightpath: 'admissions@brightpath.test', // client 5
};

export function makeTestApp({ seed = true, overrides = {} } = {}) {
  setBcryptRounds(4);
  setEncryptionKeyForTests('a'.repeat(64));
  resetRateLimiter();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alfaiz-test-'));
  const sent = [];
  const mailTransport = {
    sendMail: async (msg) => { sent.push(msg); return { messageId: `test-${sent.length}` }; },
  };
  const config = loadConfig({
    dataDir: tmp, uploadsDir: path.join(tmp, 'uploads'), dbPath: ':memory:', appUrl: 'http://crm.test',
    seedDemo: false, enableJobs: false, cookieSecure: false, isProd: false, clock: () => NOW, mailTransport,
    meta: { appId: '', appSecret: '', graphVersion: 'v23.0', webhookVerifyToken: '', redirectUri: '' },
    ...overrides,
  });
  const db = openDb(':memory:');
  if (seed) seedDemo(db, { today: TODAY, quiet: true, now: NOW });
  const mailer = createMailer(config, db);
  const app = createApp({ db, config, mailer });

  async function login(who) {
    const agent = request.agent(app);
    const email = USERS[who] || who;
    const res = await agent.post('/api/auth/login').set(HEADER).send({ email, password: DEMO_PASSWORD });
    if (res.status !== 200) throw new Error(`Login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
    return wrap(agent);
  }

  // Small wrapper so every write carries the security header
  function wrap(agent) {
    return {
      agent,
      get: (url) => agent.get(url),
      post: (url, body) => agent.post(url).set(HEADER).send(body),
      patch: (url, body) => agent.patch(url).set(HEADER).send(body),
      put: (url, body) => agent.put(url).set(HEADER).send(body),
      del: (url) => agent.delete(url).set(HEADER),
    };
  }

  const anon = wrap(request.agent(app));
  return { app, db, config, sent, login, anon, tmp };
}

export function fixture(name) {
  return fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), 'fixtures', name), 'utf8');
}
