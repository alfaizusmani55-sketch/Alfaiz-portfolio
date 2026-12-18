import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { MIGRATIONS } from './schema.js';

export function openDb(dbPath) {
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  migrate(db);
  return db;
}

export function migrate(db) {
  const current = db.pragma('user_version', { simple: true });
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v]);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
}

export function nowIso() {
  return new Date().toISOString();
}

// ---------- Agency settings (key/value) ----------
export const DEFAULT_SETTINGS = {
  agency_name: 'Alfaiz',
  agency_email: 'hello@alfaiz.example',
  agency_phone: '+91 90000 00000',
  agency_address: 'Pune, Maharashtra, India',
  agency_state: 'Maharashtra',
  agency_gstin: '',
  currency: 'INR',
  timezone: 'Asia/Kolkata',
  country_code: '91',
  gst_rate: 18,
  invoice_prefix: 'ALF',
  invoice_due_days: 7,
  budget_alert_threshold: 80,
  cpl_alert_window_days: 7,
  no_leads_hours: 24,
  auto_reports: true,
  auto_email_reports: false,
  email_alerts: false,
};

export function getSettings(db) {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const out = { ...DEFAULT_SETTINGS };
  for (const r of rows) {
    try { out[r.key] = JSON.parse(r.value); } catch { out[r.key] = r.value; }
  }
  return out;
}

export function saveSettings(db, patch) {
  const stmt = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  db.transaction(() => {
    for (const [k, v] of Object.entries(patch)) {
      if (!(k in DEFAULT_SETTINGS)) continue;
      stmt.run(k, JSON.stringify(v));
    }
  })();
  return getSettings(db);
}
