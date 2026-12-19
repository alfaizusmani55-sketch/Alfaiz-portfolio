import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function loadConfig(overrides = {}) {
  const env = process.env;
  const dataDir = env.DATA_DIR || path.join(ROOT, 'data');
  const isProd = env.NODE_ENV === 'production';
  return {
    env: env.NODE_ENV || 'development',
    isProd,
    port: Number(env.PORT || 4000),
    dataDir,
    dbPath: env.DATABASE_PATH || path.join(dataDir, 'alfaiz.db'),
    uploadsDir: env.UPLOADS_DIR || path.join(dataDir, 'uploads'),
    // Public URL of the app, used in shareable report links and emails
    appUrl: (env.APP_URL || (isProd ? `http://localhost:${env.PORT || 4000}` : 'http://localhost:5173')).replace(/\/$/, ''),
    // 32-byte key (hex or base64) for encrypting Meta tokens. Generated into data/ in development if missing.
    encryptionKey: env.ENCRYPTION_KEY || '',
    cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : isProd,
    sessionDays: Number(env.SESSION_DAYS || 7),
    // Demo data (5 sample clients + demo logins) is created on first start in development only, unless SEED_DEMO=true
    seedDemo: env.SEED_DEMO ? env.SEED_DEMO === 'true' : !isProd,
    // Show the demo login list on the login page
    showDemoLogins: env.SHOW_DEMO_LOGINS ? env.SHOW_DEMO_LOGINS === 'true' : !isProd,
    enableJobs: env.ENABLE_JOBS !== 'false',
    smtp: {
      host: env.SMTP_HOST || '',
      port: Number(env.SMTP_PORT || 587),
      secure: env.SMTP_SECURE === 'true',
      user: env.SMTP_USER || '',
      pass: env.SMTP_PASS || '',
      from: env.SMTP_FROM || 'Alfaiz CRM <reports@alfaiz.example>',
    },
    meta: {
      appId: env.META_APP_ID || '',
      appSecret: env.META_APP_SECRET || '',
      graphVersion: env.META_GRAPH_VERSION || 'v23.0',
      webhookVerifyToken: env.META_WEBHOOK_VERIFY_TOKEN || '',
      redirectUri: env.META_REDIRECT_URI || '',
      // Optional agency-wide access token (it can also be pasted in Settings → Meta API, which is stored encrypted)
      accessToken: env.META_ACCESS_TOKEN || '',
      // Demo mode (built-in sample Meta data) is on until a real token or Meta app is added. META_DEMO=false hides it.
      demo: env.META_DEMO !== 'false',
    },
    ...overrides,
  };
}

/** True when Facebook Login (OAuth) is set up: needs the Meta app ID and secret. */
export function metaEnabled(config) {
  return Boolean(config.meta.appId && config.meta.appSecret);
}
