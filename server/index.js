import { loadConfig } from './config.js';
import { openDb } from './db/index.js';
import { initEncryptionKey } from './lib/crypto.js';
import { createMailer } from './lib/mailer.js';
import { createApp } from './app.js';
import { startJobs } from './jobs.js';
import { seedDemo, createAdminIfNeeded } from './seed.js';

const config = loadConfig();
initEncryptionKey(config);
const db = openDb(config.dbPath);

const userCount = db.prepare('SELECT COUNT(*) FROM users').pluck().get();
if (userCount === 0) {
  if (config.seedDemo) {
    seedDemo(db);
  } else {
    createAdminIfNeeded(db);
  }
}

const mailer = createMailer(config, db);
const app = createApp({ db, config, mailer });

app.listen(config.port, () => {
  console.log(`\n  Alfaiz CRM API running on http://localhost:${config.port}`);
  if (!config.isProd) console.log('  Open the app at http://localhost:5173 (run "npm run dev")');
  if (!mailer.configured) console.log('  Email: SMTP not configured, so emails are saved to the Outbox (Settings → Email).');
});

if (config.enableJobs) startJobs(app.locals.ctx);
