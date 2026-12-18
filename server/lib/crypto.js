// Encryption for secrets stored in the database (e.g. Meta access tokens).
// AES-256-GCM with a server-side key; tokens are never sent to the browser.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

let cachedKey = null;

function parseKey(raw) {
  if (!raw) return null;
  const s = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(s)) return Buffer.from(s, 'hex');
  const b = Buffer.from(s, 'base64');
  if (b.length === 32) return b;
  throw new Error('ENCRYPTION_KEY must be 32 bytes as 64 hex characters or base64.');
}

/** Loads the encryption key from config, or creates one in the data folder (development only). */
export function initEncryptionKey(config) {
  const fromEnv = parseKey(config.encryptionKey);
  if (fromEnv) { cachedKey = fromEnv; return cachedKey; }
  if (config.isProd) {
    throw new Error('ENCRYPTION_KEY is required in production. Generate one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"');
  }
  const keyFile = path.join(config.dataDir, '.encryption-key');
  if (fs.existsSync(keyFile)) {
    cachedKey = parseKey(fs.readFileSync(keyFile, 'utf8'));
  } else {
    cachedKey = crypto.randomBytes(32);
    fs.mkdirSync(config.dataDir, { recursive: true });
    fs.writeFileSync(keyFile, cachedKey.toString('hex'), { mode: 0o600 });
  }
  return cachedKey;
}

export function setEncryptionKeyForTests(hex) {
  cachedKey = parseKey(hex);
}

function key() {
  if (!cachedKey) throw new Error('Encryption key not initialised');
  return cachedKey;
}

export function encrypt(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64'), tag.toString('base64'), enc.toString('base64')].join(':');
}

export function decrypt(payload) {
  const [v, ivB64, tagB64, dataB64] = String(payload).split(':');
  if (v !== 'v1') throw new Error('Unknown encryption format');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
}

export function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function sha256(s) {
  return crypto.createHash('sha256').update(String(s)).digest('hex');
}

export function timingSafeEqualStr(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}
