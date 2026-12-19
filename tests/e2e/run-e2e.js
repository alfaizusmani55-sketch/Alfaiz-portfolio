// Browser tests: start the real app (production build) on a fresh database with the sample data,
// then click through it in Chromium like a user would, on desktop and on a phone-sized screen.
//
//   npm run test:e2e            (builds the web app first)
//   npm run test:e2e -- --no-build
//
// Results are printed and saved to tests/e2e/results.json; screenshots go to tests/e2e/screenshots/.
import { spawn, execSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SHOTS = path.join(ROOT, 'tests/e2e/screenshots');
const FIXTURES = path.join(ROOT, 'tests/fixtures');
const PASSWORD = 'Demo@1234';
const USERS = { admin: 'admin@alfaiz.test', team: 'sana@alfaiz.test', client: 'owner@greenleafcafe.test' };
const GREENLEAF = 'Greenleaf Organic Café';

const results = [];
const consoleProblems = [];
const openPages = [];
let allowBadRequest = false; // set while a step deliberately sends wrong values
let BASE;

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

async function startServer() {
  const port = await freePort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alfaiz-e2e-'));
  BASE = `http://localhost:${port}`;
  const env = {
    ...process.env, NODE_ENV: 'production', PORT: String(port), APP_URL: BASE, DATA_DIR: dir, DATABASE_PATH: path.join(dir, 'e2e.db'),
    UPLOADS_DIR: path.join(dir, 'uploads'), SEED_DEMO: 'true', SHOW_DEMO_LOGINS: 'true', ENABLE_JOBS: 'false', COOKIE_SECURE: 'false',
    ENCRYPTION_KEY: crypto.randomBytes(32).toString('hex'), SMTP_HOST: '',
  };
  const proc = spawn(process.execPath, ['server/index.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  proc.stdout.on('data', (d) => { log += d; });
  proc.stderr.on('data', (d) => { log += d; });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) return { proc, dir, log: () => log }; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  proc.kill();
  throw new Error(`Server did not start:\n${log}`);
}

async function step(name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    results.push({ name, status: 'pass', ms: Date.now() - t0 });
    console.log(`  ✓ ${name}`);
  } catch (e) {
    for (const p of openPages) { try { await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); } catch { /* page closed */ } }
    results.push({ name, status: 'fail', ms: Date.now() - t0, error: String(e.message || e).split('\n').slice(0, 4).join(' ') });
    console.log(`  ✗ ${name}\n      ${String(e.message || e).split('\n')[0]}`);
  }
}

function assert(cond, msg) { if (!cond) throw new Error(msg); }

function watch(page, label) {
  page.on('pageerror', (e) => consoleProblems.push(`[${label}] page error on ${page.url()}: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = m.text();
    // Expected: the login page asks "who am I?" before signing in (401), and the isolation probes below (404)
    if (/401|404/.test(text) && /Failed to load resource/.test(text)) return;
    if (allowBadRequest && /status of 400/.test(text)) return;
    consoleProblems.push(`[${label}] console error on ${page.url()}: ${text.slice(0, 200)}`);
  });
}

async function newPage(browser, label, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 860 }, acceptDownloads: true, reducedMotion: 'reduce', ...opts });
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  watch(page, label);
  openPages.push(page);
  return { ctx, page };
}

async function login(page, email) {
  await page.goto(`${BASE}/login`);
  await page.fill('#login-email', email);
  await page.fill('#login-password', PASSWORD);
  await page.click('[data-testid=login-submit]');
  await page.waitForSelector('[data-testid=kpis]');
}

async function api(page, url) {
  return page.evaluate(async (u) => { const r = await fetch(u); return { status: r.status, body: r.headers.get('content-type')?.includes('json') ? await r.json() : null }; }, url);
}

async function navLabels(page) {
  return page.locator('nav.sidebar .nav-link').allInnerTexts();
}

async function openNew(page, label) {
  await page.click('[data-testid=new-button]');
  await page.locator('button.menu-item', { hasText: label }).click();
}

const kpiText = (page, id) => page.locator(`[data-testid=kpi-${id}] .value`).innerText();
const money = (s) => Number(String(s).replace(/[^\d.]/g, ''));

async function main() {
  if (!process.argv.includes('--no-build')) {
    console.log('Building the web app…');
    execSync('npx vite build', { cwd: ROOT, stdio: 'ignore' });
  }
  for (const f of fs.readdirSync(SHOTS)) if (f.endsWith('.png')) fs.rmSync(path.join(SHOTS, f));
  const server = await startServer();
  console.log(`App running at ${BASE}\n`);
  const browser = await chromium.launch();
  let today;

  try {
    // ---------------- Login ----------------
    console.log('Login');
    const { page: anon } = await newPage(browser, 'anon');
    await step('Login page shows the Alfaiz logo and the demo accounts', async () => {
      await anon.goto(`${BASE}/login`);
      assert(await anon.locator('img[alt=Alfaiz]').first().isVisible(), 'logo not visible');
      await anon.waitForSelector('[data-testid=demo-accounts]');
      assert(/Alfaiz CRM/.test(await anon.title()), `title is "${await anon.title()}"`);
      const icon = await anon.locator('link[rel=icon]').first().getAttribute('href');
      assert(icon && (await fetch(BASE + icon)).ok, 'favicon missing');
      await anon.screenshot({ path: `${SHOTS}/01-login.png` });
    });
    await step('Wrong password shows an error and does not sign in', async () => {
      await anon.fill('#login-email', USERS.admin);
      await anon.fill('#login-password', 'wrong-password');
      await anon.click('[data-testid=login-submit]');
      await anon.getByText('Wrong email or password.').waitFor();
      assert(anon.url().endsWith('/login'), 'left the login page');
    });
    await step('Signed-out visitors are sent to the login page', async () => {
      await anon.goto(`${BASE}/campaigns`);
      await anon.waitForURL(/\/login$/);
    });

    // ---------------- Admin ----------------
    console.log('\nAgency admin');
    const { page } = await newPage(browser, 'admin');
    await step('Admin signs in and sees the dashboard with totals and charts', async () => {
      await login(page, USERS.admin);
      today = (await api(page, '/api/auth/me')).body.app.today;
      for (const id of ['spend', 'leads', 'cpl', 'campaigns', 'clients']) assert(await page.locator(`[data-testid=kpi-${id}]`).isVisible(), `KPI ${id} missing`);
      assert((await kpiText(page, 'spend')).includes('₹'), 'spend not in rupees');
      assert((await kpiText(page, 'clients')).includes('5'), 'expected 5 clients');
      await page.locator('[data-testid=daily-chart] svg').first().waitFor();
      assert(await page.getByText('Top 5 clients by spend').isVisible(), 'top clients chart missing');
      assert(await page.getByText('Top 5 campaigns by CPL').isVisible(), 'top campaigns chart missing');
      const nav = await navLabels(page);
      for (const n of ['Dashboard', 'Clients', 'Campaigns', 'Leads', 'Reports', 'Alerts', 'Billing', 'Team & logins', 'Settings']) assert(nav.some((x) => x.includes(n)), `nav missing ${n}`);
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${SHOTS}/02-dashboard.png` });
    });
    await step('Date filter: last 7 days and today change the totals', async () => {
      const last30 = money(await kpiText(page, 'spend'));
      await page.click('[data-testid=date-range]');
      await page.getByRole('button', { name: 'Last 7 days' }).click();
      await page.waitForFunction((v) => Number(document.querySelector('[data-testid=kpi-spend] .value')?.innerText.replace(/[^\d.]/g, '')) !== v, last30);
      const last7 = money(await kpiText(page, 'spend'));
      assert(last7 > 0 && last7 < last30, `last 7 days (${last7}) should be less than last 30 (${last30})`);
      await page.click('[data-testid=date-range]');
      await page.getByRole('button', { name: 'Today' }).click();
      await page.waitForTimeout(500);
      await page.click('[data-testid=date-range]');
      await page.getByRole('button', { name: 'Last 30 days' }).click();
      await page.waitForTimeout(300);
    });
    await step('Top bar search finds a client', async () => {
      await page.fill('input[aria-label=Search]', 'Green');
      await page.getByText(GREENLEAF).first().waitFor();
      await page.fill('input[aria-label=Search]', '');
      await page.keyboard.press('Escape');
    });

    const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
    await step('Manual entry from "+ New": live CPL is calculated and the entry is saved as Manual', async () => {
      await openNew(page, 'Add ad results');
      await page.selectOption('#rf-client', { label: GREENLEAF });
      await page.fill('#rf-camp', 'E2E Test Campaign');
      await page.fill('#rf-set', 'Pune Women 25-40');
      await page.fill('#rf-ad', 'Brunch Video');
      await page.fill('#rf-from', yesterday);
      await page.fill('#rf-to', yesterday);
      for (const [k, v] of [['spend', '1500'], ['impressions', '30000'], ['reach', '18000'], ['clicks', '300'], ['leads', '12'], ['conversions', '3'], ['revenue', '4500']]) await page.fill(`#rf-${k}`, v);
      const box = await page.locator('.modal').innerText();
      assert(/CPL\s*₹125/.test(box), `live CPL not ₹125: ${box.match(/CPL[^\n]*/)}`);
      assert(/CTR\s*1(\.00)?%/.test(box), 'live CTR not 1%');
      assert(/ROAS\s*3(\.00)?x/i.test(box), 'live ROAS not 3x');
      await page.screenshot({ path: `${SHOTS}/03-manual-entry.png` });
      await page.click('[data-testid=save-record]');
      await page.locator('.modal').waitFor({ state: 'detached' });
      await page.goto(`${BASE}/data`);
      await page.fill('input[aria-label="Search entries"]', 'E2E Test Campaign');
      const row = page.locator('[data-testid=records-table] tbody tr', { hasText: 'Brunch Video' });
      await row.waitFor();
      const text = await row.innerText();
      assert(text.includes('₹1,500') && /Manual/i.test(text), `row: ${text}`);
    });
    await step('Edit a manual entry', async () => {
      const row = page.locator('[data-testid=records-table] tbody tr', { hasText: 'Brunch Video' });
      await row.getByRole('button', { name: 'Edit entry' }).click();
      await page.fill('#rf-spend', '1800');
      await page.click('[data-testid=save-record]');
      await page.locator('.modal').waitFor({ state: 'detached' });
      await page.locator('[data-testid=records-table] tbody tr', { hasText: '₹1,800' }).waitFor();
    });
    await step('Delete a manual entry', async () => {
      const row = page.locator('[data-testid=records-table] tbody tr', { hasText: 'Brunch Video' });
      await row.getByRole('button', { name: 'Delete entry' }).click();
      await page.locator('.modal').getByRole('button', { name: 'Delete' }).click();
      await page.getByText('No entries for these filters').waitFor();
    });
    await step('Manual entry form refuses wrong values', async () => {
      allowBadRequest = true;
      await openNew(page, 'Add ad results');
      await page.selectOption('#rf-client', { label: GREENLEAF });
      await page.fill('#rf-camp', 'Bad Entry');
      await page.fill('#rf-from', yesterday);
      await page.fill('#rf-to', yesterday);
      await page.fill('#rf-spend', '100');
      await page.fill('#rf-impressions', '100');
      await page.fill('#rf-reach', '500');
      await page.click('[data-testid=save-record]');
      await page.locator('.modal').getByText(/Reach cannot be more than impressions/).waitFor();
      await page.keyboard.press('Escape');
      await page.locator('.modal').waitFor({ state: 'detached' });
      allowBadRequest = false;
    });

    await step('CSV import: columns matched, preview shown, rows saved as CSV', async () => {
      await openNew(page, 'Import CSV');
      await page.selectOption('#iw-client', { label: GREENLEAF });
      await page.setInputFiles('[data-testid=csv-input]', path.join(FIXTURES, 'meta-ads-export.csv'));
      await page.locator('[data-testid=import-preview]').waitFor();
      const modal = await page.locator('.modal').innerText();
      const mapped = async (k) => page.$eval(`#map-${k}`, (el) => el.options[el.selectedIndex].text);
      assert(await mapped('spend') === 'Amount spent (INR)', `spend mapped to "${await mapped('spend')}"`);
      assert(await mapped('campaign') === 'Campaign name', 'campaign column not matched');
      assert(await mapped('clicks') === 'Link clicks', 'clicks column not matched');
      assert(/₹4,231 · 33/.test(modal), 'preview total (spend ₹4,230.50 rounded, 33 leads) not shown');
      assert(/Ready to import\s*4/.test(modal), 'expected 4 rows ready to import');
      await page.screenshot({ path: `${SHOTS}/04-csv-preview.png` });
      await page.click('[data-testid=import-commit]');
      await page.getByText(/4 new · 0 updated/).waitFor();
      await page.keyboard.press('Escape');
      const recs = await api(page, '/api/records?q=Winter%20Offer&source=csv');
      assert(recs.body.total === 4, `expected 4 CSV records, got ${recs.body.total}`);
    });
    await step('CSV import of a file with broken rows: errors flagged, only good rows saved', async () => {
      await openNew(page, 'Import CSV');
      await page.selectOption('#iw-client', { label: GREENLEAF });
      await page.setInputFiles('[data-testid=csv-input]', path.join(FIXTURES, 'broken-rows.csv'));
      await page.locator('[data-testid=import-preview]').waitFor();
      const errorRows = await page.locator('[data-testid=import-preview] tr.row-error').count();
      assert(errorRows === 6, `expected 6 error rows, got ${errorRows}`);
      const text = await page.locator('[data-testid=import-preview]').innerText();
      for (const msg of ['not a valid date', 'Campaign name is empty', 'negative', 'not a number']) assert(text.includes(msg), `missing error "${msg}"`);
      await page.screenshot({ path: `${SHOTS}/05-csv-errors.png` });
      await page.click('[data-testid=import-commit]');
      await page.getByText(/1 new/).waitFor();
      await page.keyboard.press('Escape');
    });
    await step('CSV import of a wrong file is refused with a clear message', async () => {
      await openNew(page, 'Import CSV');
      await page.selectOption('#iw-client', { label: GREENLEAF });
      await page.setInputFiles('[data-testid=csv-input]', path.join(FIXTURES, 'wrong-columns.csv'));
      await page.locator('.modal .callout, .modal .error-box').first().waitFor();
      assert(await page.locator('[data-testid=import-commit]').isDisabled(), 'import button should be disabled');
      // An Excel file is refused before upload
      await page.getByRole('button', { name: /Back|Choose another|Start over/ }).first().click().catch(() => {});
      const xlsx = path.join(os.tmpdir(), 'report.xlsx');
      fs.writeFileSync(xlsx, 'PK\u0003\u0004 fake excel');
      if (await page.locator('[data-testid=csv-input]').count()) {
        await page.setInputFiles('[data-testid=csv-input]', xlsx);
        await page.locator('.modal').getByText(/Excel|CSV/i).first().waitFor();
      }
      await page.keyboard.press('Escape');
    });
    await step('Campaign analytics: 3 levels, formulas and best/worst ad', async () => {
      await page.goto(`${BASE}/campaigns`);
      await page.locator('[data-testid=campaign-table]').waitFor();
      assert(await page.locator('[data-testid=ad-best]').isVisible(), 'best ad card missing');
      assert(await page.locator('[data-testid=ad-worst]').isVisible(), 'worst ad card missing');
      const head = await page.locator('[data-testid=campaign-table] thead').innerText();
      for (const c of ['CTR', 'CPC', 'CPM', 'CPL', 'Freq', 'ROAS']) assert(head.toUpperCase().includes(c.toUpperCase()), `column ${c} missing`);
      await page.getByRole('button', { name: /Expand all/i }).click();
      const rows = await page.locator('[data-testid=campaign-table] tbody tr').count();
      assert(rows > 20, `expected campaign, ad set and ad rows, got ${rows}`);
      await page.screenshot({ path: `${SHOTS}/06-campaigns.png` });
    });

    await step('Leads board: drag a lead from New to Contacted', async () => {
      await page.goto(`${BASE}/leads`);
      await page.locator('[data-testid=lead-board]').waitFor();
      await page.waitForTimeout(400);
      const count = async (s) => Number((await page.locator(`[data-testid=count-${s}]`).innerText()).replace(/\D/g, ''));
      const newBefore = await count('new');
      const contactedBefore = await count('contacted');
      const card = page.locator('section[data-stage=new] [data-testid=lead-card]').first();
      const name = (await card.innerText()).split('\n')[0];
      const target = page.locator('section[data-stage=contacted] .column-list');
      const a = await card.boundingBox();
      const b = await target.boundingBox();
      await page.mouse.move(a.x + a.width / 2, a.y + 20);
      await page.mouse.down();
      await page.mouse.move(a.x + a.width / 2 + 10, a.y + 30, { steps: 5 });
      await page.mouse.move(b.x + b.width / 2, b.y + 40, { steps: 20 });
      await page.mouse.up();
      await page.waitForFunction((n) => Number(document.querySelector('[data-testid=count-contacted]').innerText.replace(/\D/g, '')) === n, contactedBefore + 1);
      assert(await count('new') === newBefore - 1, 'New count did not go down');
      await page.waitForTimeout(500);
      const moved = await api(page, `/api/leads?stage=contacted&q=${encodeURIComponent(name)}`);
      assert(moved.body.total >= 1, `lead "${name}" not saved as Contacted`);
      await page.screenshot({ path: `${SHOTS}/07-leads-board.png` });
    });
    await step('Lead details: Call and WhatsApp buttons, and adding a note', async () => {
      await page.locator('section[data-stage=contacted] [data-testid=lead-card]').first().click();
      const drawer = page.locator('[data-testid=lead-drawer]');
      await drawer.waitFor();
      const tel = await drawer.locator('[data-testid=call-btn]').getAttribute('href');
      const wa = await drawer.locator('[data-testid=wa-btn]').getAttribute('href');
      assert(/^tel:\+91\d{10}$/.test(tel), `call link ${tel}`);
      assert(/^https:\/\/wa\.me\/91\d{10}/.test(wa), `WhatsApp link ${wa}`);
      await drawer.locator('textarea').first().fill('E2E note: asked for the menu');
      await drawer.getByRole('button', { name: /Add note/i }).click();
      await drawer.getByText('E2E note: asked for the menu').waitFor();
      await page.screenshot({ path: `${SHOTS}/08-lead-drawer.png` });
      await page.keyboard.press('Escape');
    });
    await step('Add a lead by hand', async () => {
      await openNew(page, 'New lead');
      await page.locator('.modal select[data-testid=client-select]').selectOption({ label: GREENLEAF });
      await page.locator('.modal input').first().fill('E2E Manual Lead');
      await page.locator('.modal input[type=tel], .modal input[name=phone], .modal #lf-phone').first().fill('9822001122');
      await page.click('[data-testid=save-lead]');
      await page.locator('.modal').waitFor({ state: 'detached' });
      const found = await api(page, '/api/leads?q=E2E%20Manual%20Lead');
      assert(found.body.total === 1 && found.body.leads[0].source === 'manual', 'manual lead not saved');
    });

    let shareUrl;
    await step('Generate a weekly report and download it as a PDF', async () => {
      await openNew(page, 'Generate report');
      await page.selectOption('#rp-client', { label: GREENLEAF });
      await page.click('[data-testid=generate-report]');
      await page.waitForURL(/\/reports\/\d+$/);
      const summary = await page.locator('[data-testid=report-summary]').innerText();
      assert(/spent ₹/.test(summary) && /lead/.test(summary), `summary: ${summary}`);
      assert(await page.locator('[data-testid=report-body] img[alt=Alfaiz], img[alt=Alfaiz]').first().isVisible(), 'logo missing on report');
      await page.screenshot({ path: `${SHOTS}/09-report.png`, fullPage: true });
      const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-testid=download-pdf]')]);
      const file = path.join(os.tmpdir(), `e2e-${Date.now()}.pdf`);
      await dl.saveAs(file);
      const head = fs.readFileSync(file).subarray(0, 5).toString();
      assert(head === '%PDF-', 'download is not a PDF');
      assert(/^Alfaiz-weekly-report-.*\.pdf$/.test(dl.suggestedFilename()), `file name ${dl.suggestedFilename()}`);
      const id = page.url().split('/').pop();
      shareUrl = (await api(page, `/api/reports/${id}`)).body.report.share_url;
    });
    await step('Shareable report link opens without logging in', async () => {
      const { page: pub, ctx } = await newPage(browser, 'public');
      await pub.goto(shareUrl);
      await pub.locator('[data-testid=public-report]').waitFor();
      assert(await pub.locator('img[alt=Alfaiz]').first().isVisible(), 'logo missing');
      assert((await pub.locator('[data-testid=report-summary]').innerText()).includes(GREENLEAF), 'wrong report');
      await pub.screenshot({ path: `${SHOTS}/10-public-report.png` });
      await pub.goto(`${BASE}/r/not-a-real-link-1234567890`);
      await pub.getByText(/not valid|not found|replaced/i).first().waitFor();
      await ctx.close();
    });
    await step('Email the report (kept in the outbox when SMTP is not set up)', async () => {
      await page.click('[data-testid=email-report]');
      await page.click('[data-testid=send-email]');
      await page.getByText(/outbox|sent/i).first().waitFor();
      const log = await api(page, '/api/settings/email-log');
      assert(log.body.emails[0].kind === 'report', 'email not logged');
    });

    await step('Alerts page lists CPL, budget and no-lead alerts', async () => {
      await page.goto(`${BASE}/alerts`);
      const list = page.locator('[data-testid=alert-list]');
      await list.waitFor();
      const text = await list.innerText();
      assert(/CPL above target/.test(text), 'no CPL alert');
      assert(/budget/i.test(text), 'no budget alert');
      assert(/No leads/i.test(text), 'no "no leads" alert');
      await page.screenshot({ path: `${SHOTS}/11-alerts.png` });
    });
    await step('Billing: create a GST invoice and mark it paid', async () => {
      await page.goto(`${BASE}/billing`);
      await page.locator('[data-testid=invoice-table]').waitFor();
      const before = await page.locator('[data-testid=invoice-table] tbody tr').count();
      await page.click('[data-testid=new-invoice]');
      await page.locator('.modal select[data-testid=client-select]').selectOption({ label: GREENLEAF });
      await page.waitForFunction(() => /17,700/.test(document.querySelector('[data-testid=invoice-total]')?.innerText || ''));
      await page.screenshot({ path: `${SHOTS}/12-invoice.png` });
      await page.click('[data-testid=save-invoice]');
      await page.locator('.modal').waitFor({ state: 'detached' });
      await page.waitForFunction((n) => document.querySelectorAll('[data-testid=invoice-table] tbody tr').length === n + 1, before);
      const row = page.locator('[data-testid=invoice-table] tbody tr', { hasText: 'Unpaid' }).filter({ hasText: GREENLEAF }).first();
      await row.locator('[data-testid=mark-paid]').click();
      await page.waitForTimeout(500);
      const inv = await api(page, '/api/invoices?client_id=1');
      assert(inv.body.invoices[0].status === 'paid', 'newest invoice not paid');
    });
    await step('Meta demo mode: connect a demo ad account, sync, and see Demo data', async () => {
      await page.goto(`${BASE}/clients/3`);
      const card = page.locator('[data-testid=meta-card]');
      await card.waitFor();
      await card.locator('[data-testid=meta-connect]').click();
      const modal = page.locator('.modal');
      await modal.locator('#ma-acc option[value=demo103]').waitFor({ state: 'attached' });
      await modal.locator('#ma-acc').selectOption('demo103');
      await modal.locator('#ma-page').selectOption('demo-page-103');
      await page.screenshot({ path: `${SHOTS}/13-meta-demo-choose.png` });
      await modal.getByRole('button', { name: 'Connect', exact: true }).click();
      await modal.waitFor({ state: 'detached', timeout: 20000 });
      await card.locator('[data-testid=meta-sync]').waitFor();
      const st = await api(page, '/api/meta/status?client_id=3');
      assert(st.body.connection.mode === 'demo' && st.body.connection.last_synced_at, 'demo connection not synced');
      const demoLeads = await api(page, '/api/leads?client_id=3&source=demo&limit=1');
      assert(demoLeads.body.total > 0, 'no demo leads arrived');
      await card.locator('[data-testid=meta-demo-lead]').click();
      await page.waitForFunction(async (n) => (await (await fetch('/api/leads?client_id=3&source=demo&limit=1')).json()).total === n + 1, demoLeads.body.total);
      await page.screenshot({ path: `${SHOTS}/14-meta-demo-card.png` });
      // Demo badge on the campaign table and the leads list; demo leads cannot be dialled
      await page.goto(`${BASE}/clients/3?tab=campaigns`);
      await page.locator('.badge.src-demo').first().waitFor();
      await page.goto(`${BASE}/leads?view=list&source=demo`);
      await page.locator('.badge.src-demo').first().waitFor();
      await page.goto(`${BASE}/`);
      await page.locator('[data-testid=demo-note]').first().waitFor();
    });
    await step('Settings → Meta API shows demo mode and the token form; a wrong token is refused', async () => {
      await page.goto(`${BASE}/settings`);
      await page.getByRole('tab', { name: 'Meta API' }).or(page.getByRole('button', { name: 'Meta API' })).first().click();
      await page.locator('[data-testid=meta-mode]').waitFor();
      assert(/Demo mode/.test(await page.locator('[data-testid=meta-mode]').innerText()), 'demo mode not shown');
      assert(/demo leads/.test(await page.locator('[data-testid=meta-demo-data]').innerText()), 'demo data summary missing');
      await page.screenshot({ path: `${SHOTS}/15-meta-settings.png`, fullPage: true });
      allowBadRequest = true;
      await page.fill('#meta-token', 'short');
      await page.click('[data-testid=meta-token-save]');
      await page.getByText('does not look like a Meta access token').first().waitFor();
      allowBadRequest = false;
      const ov = await api(page, '/api/meta/overview');
      assert(ov.body.mode === 'demo' && !ov.body.token, 'mode changed after a wrong token');
    });
    await step('Every admin page opens without errors', async () => {
      for (const p of ['/clients', '/clients/1', '/clients/1?tab=campaigns', '/clients/1?tab=leads', '/clients/1?tab=reports', '/clients/1?tab=billing', '/reports', '/team', '/settings', '/account', '/leads?view=list', '/leads?view=conversion']) {
        await page.goto(BASE + p);
        await page.waitForLoadState('networkidle');
        assert(!(await page.getByText('Something went wrong').count()), `error shown on ${p}`);
      }
    });

    // ---------------- Team member ----------------
    console.log('\nTeam member');
    const { page: team, ctx: teamCtx } = await newPage(browser, 'team');
    await step('Team member sees only assigned clients and no billing, team or settings', async () => {
      await login(team, USERS.team);
      const nav = await navLabels(team);
      for (const n of ['Billing', 'Team & logins', 'Settings']) assert(!nav.some((x) => x.includes(n)), `team should not see ${n}`);
      assert((await kpiText(team, 'clients')).includes('3'), 'expected 3 clients');
      await team.goto(`${BASE}/clients`);
      await team.locator('[data-testid=client-list]').waitFor();
      const cards = await team.locator('[data-testid=client-list] > *').count();
      assert(cards === 3, `expected 3 client cards, got ${cards}`);
      await team.goto(`${BASE}/billing`);
      await team.waitForURL(`${BASE}/`);
      assert((await api(team, '/api/clients/4')).status === 404, 'team can open an unassigned client');
    });
    await teamCtx.close();

    // ---------------- Client ----------------
    console.log('\nClient login');
    const { page: client, ctx: clientCtx } = await newPage(browser, 'client');
    await step('Client sees only their own dashboard, leads and reports (view only)', async () => {
      await login(client, USERS.client);
      const nav = await navLabels(client);
      for (const n of ['Clients', 'Data entry', 'Alerts', 'Billing', 'Team', 'Settings']) assert(!nav.some((x) => x.includes(n)), `client should not see ${n}`);
      for (const n of ['Dashboard', 'Campaigns', 'Leads', 'Reports']) assert(nav.some((x) => x.includes(n)), `client should see ${n}`);
      assert(!(await client.locator('[data-testid=new-button]').count()), 'client has a "+ New" button');
      assert(await client.getByText(GREENLEAF).first().isVisible(), 'business name not shown');
      await client.screenshot({ path: `${SHOTS}/13-client-dashboard.png` });
      await client.goto(`${BASE}/leads`);
      await client.locator('[data-testid=lead-board]').waitFor();
      assert(!(await client.locator('[data-testid=add-lead]').count()), 'client can add leads');
      assert(await client.locator('[data-testid=lead-card].static').count() > 0, 'lead cards should not be draggable');
    });
    await step('Client can NEVER open another client\'s data', async () => {
      for (const p of ['/billing', '/clients/2', '/data', '/alerts']) {
        await client.goto(BASE + p);
        await client.waitForURL(`${BASE}/`);
      }
      for (const u of ['/api/clients/2', '/api/dashboard?client_id=3', '/api/leads?client_id=4', '/api/campaigns?client_id=5', '/api/reports?client_id=2']) {
        const r = await api(client, u);
        assert(r.status === 404, `${u} returned ${r.status}`);
      }
      const leads = await api(client, '/api/leads?limit=500');
      assert(leads.body.leads.every((l) => l.client_id === 1), 'a lead from another client was returned');
      const reports = await api(client, '/api/reports');
      assert(reports.body.reports.every((r) => r.client_id === 1), 'a report from another client was returned');
    });
    await clientCtx.close();

    // ---------------- Mobile ----------------
    console.log('\nPhone screen (375 x 812)');
    const { page: m, ctx: mCtx } = await newPage(browser, 'mobile', { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    await step('Login and dashboard fit a phone screen', async () => {
      await m.goto(`${BASE}/login`);
      await m.screenshot({ path: `${SHOTS}/m1-login.png` });
      await login(m, USERS.admin);
      await m.waitForTimeout(400);
      await m.screenshot({ path: `${SHOTS}/m2-dashboard.png` });
    });
    await step('No page scrolls sideways on a phone', async () => {
      const wide = [];
      for (const p of ['/', '/clients', '/clients/1', '/campaigns', '/leads', '/leads?view=list', '/data', '/reports', '/alerts', '/billing', '/team', '/settings', '/account']) {
        await m.goto(BASE + p);
        await m.waitForLoadState('networkidle');
        await m.waitForTimeout(200);
        const over = await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        if (over > 0) wide.push(`${p} (${over}px)`);
      }
      assert(!wide.length, `pages wider than the screen: ${wide.join(', ')}`);
    });
    await step('Menu button opens and closes the sidebar', async () => {
      await m.goto(`${BASE}/`);
      const sidebar = m.locator('nav.sidebar');
      const box = await sidebar.boundingBox();
      assert(!box || box.x + box.width <= 1, 'sidebar should be hidden on a phone');
      await m.click('[data-testid=menu-button]');
      await m.locator('nav.sidebar.open').waitFor();
      await m.waitForTimeout(300);
      await m.screenshot({ path: `${SHOTS}/m3-menu.png` });
      await m.locator('nav.sidebar .nav-link', { hasText: 'Leads' }).click();
      await m.waitForURL(/\/leads/);
      await m.locator('nav.sidebar.open').waitFor({ state: 'detached' });
    });
    await step('Forms work on a phone ("+ New" → Add ad results)', async () => {
      await openNew(m, 'Add ad results');
      const modal = await m.locator('.modal').boundingBox();
      assert(modal.width <= 375, `form is ${modal.width}px wide`);
      await m.screenshot({ path: `${SHOTS}/m4-form.png` });
      await m.keyboard.press('Escape');
    });
    await step('Leads board and campaign table on a phone', async () => {
      await m.goto(`${BASE}/leads`);
      await m.locator('[data-testid=lead-board]').waitFor();
      await m.screenshot({ path: `${SHOTS}/m5-leads.png` });
      await m.goto(`${BASE}/campaigns`);
      await m.locator('[data-testid=campaign-table]').waitFor();
      await m.screenshot({ path: `${SHOTS}/m6-campaigns.png` });
    });
    await mCtx.close();

    const { page: mc, ctx: mcCtx } = await newPage(browser, 'mobile-client', { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    await step('Client login on a phone', async () => {
      await login(mc, USERS.client);
      for (const p of ['/', '/campaigns', '/leads', '/reports']) {
        await mc.goto(BASE + p);
        await mc.waitForLoadState('networkidle');
        const over = await mc.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        assert(over <= 0, `${p} is ${over}px too wide`);
      }
      await mc.goto(`${BASE}/`);
      await mc.screenshot({ path: `${SHOTS}/m7-client.png` });
    });
    await mcCtx.close();

    await step('No JavaScript errors in the browser during the whole run', async () => {
      assert(!consoleProblems.length, consoleProblems.slice(0, 5).join(' | '));
    });
  } finally {
    await browser.close();
    server.proc.kill();
  }

  const passed = results.filter((r) => r.status === 'pass').length;
  const failed = results.length - passed;
  fs.writeFileSync(path.join(ROOT, 'tests/e2e/results.json'), JSON.stringify({ when: new Date().toISOString(), passed, failed, results, consoleProblems }, null, 2));
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
