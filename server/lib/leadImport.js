// Import of leads from CSV (e.g. the Meta Lead Ads "Download leads" export).
import { readCsv, autoMapHeaders, sanitizeMapping, cell, parseDate, normalizeHeader, prettifyQuestion, CsvFileError } from './csv.js';
import { nameKey, cleanName } from './entities.js';
import { nowIso } from '../db/index.js';
import { normalizePhone } from '../../shared/format.js';
import { zonedStartOfDay } from '../../shared/dates.js';

export const LEAD_FIELDS = [
  { key: 'created', label: 'Created time' },
  { key: 'name', label: 'Full name' },
  { key: 'first_name', label: 'First name' },
  { key: 'last_name', label: 'Last name' },
  { key: 'phone', label: 'Phone' },
  { key: 'email', label: 'Email' },
  { key: 'campaign', label: 'Campaign name' },
  { key: 'ad', label: 'Ad name' },
  { key: 'stage', label: 'Stage / status' },
  { key: 'meta_lead_id', label: 'Lead ID' },
];
const FIELD_KEYS = LEAD_FIELDS.map((f) => f.key);

export const LEAD_SYNONYMS = {
  meta_lead_id: ['id', 'lead id', 'leadgen id'],
  created: ['created time', 'created', 'date', 'submitted', 'submitted at', 'created at', 'timestamp', 'time', 'lead date', 'date time'],
  name: ['full name', 'name', 'lead name', 'customer name', 'your name'],
  first_name: ['first name'],
  last_name: ['last name'],
  phone: ['phone number', 'phone', 'mobile', 'mobile number', 'contact number', 'whatsapp number', 'phone no'],
  email: ['email', 'email address', 'e mail', 'email id'],
  campaign: ['campaign name', 'campaign'],
  ad: ['ad name', 'ad'],
  stage: ['stage', 'lead stage', 'lead status', 'status'],
};

// Meta export columns that are technical, not answers
const IGNORED = new Set(['ad id', 'ad set id', 'adset id', 'campaign id', 'form id', 'is organic', 'inbox url', 'ad set name', 'adset name', 'lead status', 'retailer item id']);

const STAGE_ALIASES = { new: 'new', open: 'new', contacted: 'contacted', called: 'contacted', interested: 'interested', qualified: 'interested', hot: 'interested', converted: 'converted', won: 'converted', customer: 'converted', closed: 'converted', lost: 'lost', 'not interested': 'lost', junk: 'lost' };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function parseCreated(raw, tz) {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  // Full timestamp with zone (Meta: 2026-12-10T14:22:31+05:30)
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) {
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  // "2026-12-10 14:22" or "10/12/2026 14:22" -> local time in the agency time zone
  const m = /^(.+?)[\sT]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(s);
  if (m) {
    const day = parseDate(m[1]);
    if (day) {
      let h = Number(m[2]);
      if (m[5]) { const pm = m[5].toLowerCase() === 'pm'; if (h === 12) h = pm ? 12 : 0; else if (pm) h += 12; }
      const base = new Date(zonedStartOfDay(day, tz)).getTime();
      return new Date(base + (h * 3600 + Number(m[3]) * 60 + Number(m[4] || 0)) * 1000).toISOString();
    }
  }
  const day = parseDate(s);
  if (day) return new Date(new Date(zonedStartOfDay(day, tz)).getTime() + 12 * 3600000).toISOString(); // midday
  return null;
}

export function parseLeadsCsv(content, { mapping: userMapping, tz = 'Asia/Kolkata', now = new Date() } = {}) {
  const { headers, rows: raw } = readCsv(content);
  const mapping = userMapping && Object.keys(userMapping).length
    ? sanitizeMapping(userMapping, headers, FIELD_KEYS)
    : autoMapHeaders(headers, LEAD_SYNONYMS, ['meta_lead_id', 'created', 'name', 'first_name', 'last_name', 'phone', 'email', 'campaign', 'ad', 'stage']);
  const fileErrors = [];
  const notes = [];
  const hasIdentity = ['name', 'first_name', 'phone', 'email'].some((f) => mapping[f] !== undefined);
  if (!hasIdentity) fileErrors.push('Could not find a name, phone or email column.');
  if (mapping.created === undefined) notes.push('No date column found, so leads will get the date and time of this import.');

  const mappedIdx = new Set(Object.values(mapping));
  const answerCols = headers
    .map((h, i) => ({ h, i }))
    .filter(({ h, i }) => h && !mappedIdx.has(i) && !IGNORED.has(normalizeHeader(h)));

  if (fileErrors.length) return { headers, mapping, fields: LEAD_FIELDS, rows: [], fileErrors, notes, answerColumns: answerCols.map((c) => c.h) };

  const seenIds = new Map();
  const seenPhones = new Map();
  const rows = raw.map((r, i) => {
    const rowNumber = i + 2;
    const errors = [];
    const warnings = [];
    let name = cleanName(cell(r, mapping.name));
    if (!name && (mapping.first_name !== undefined || mapping.last_name !== undefined)) {
      name = cleanName(`${cell(r, mapping.first_name)} ${cell(r, mapping.last_name)}`);
    }
    const phoneRaw = cell(r, mapping.phone).replace(/^p:/i, '');
    const email = cell(r, mapping.email).toLowerCase();
    if (!name && !phoneRaw && !email) errors.push('No name, phone or email');
    if (email && !EMAIL_RE.test(email)) warnings.push(`"${email}" does not look like an email address`);
    const phoneDigits = normalizePhone(phoneRaw);
    if (phoneRaw && phoneDigits.length < 8) warnings.push(`"${phoneRaw}" looks too short for a phone number`);

    let created = now.toISOString();
    if (mapping.created !== undefined) {
      const c = cell(r, mapping.created);
      const parsed = parseCreated(c, tz);
      if (!c) warnings.push('No date; using the import time');
      else if (!parsed) errors.push(`"${c}" is not a valid date/time`);
      else created = parsed;
      if (parsed && parsed > new Date(now.getTime() + 86400000).toISOString()) errors.push('Date is in the future');
    }

    const metaId = cell(r, mapping.meta_lead_id).replace(/^l:/i, '') || null;
    if (metaId) {
      if (seenIds.has(metaId)) errors.push(`Duplicate of row ${seenIds.get(metaId)} (same lead ID)`);
      else seenIds.set(metaId, rowNumber);
    }
    if (phoneDigits && !errors.length) {
      if (seenPhones.has(phoneDigits)) errors.push(`Duplicate of row ${seenPhones.get(phoneDigits)} (same phone number)`);
      else seenPhones.set(phoneDigits, rowNumber);
    }

    let stage = 'new';
    if (mapping.stage !== undefined) {
      const s = cell(r, mapping.stage).toLowerCase();
      if (s && STAGE_ALIASES[s]) stage = STAGE_ALIASES[s];
      else if (s) warnings.push(`Unknown stage "${s}", using New`);
    }

    const answers = {};
    for (const { h, i: idx } of answerCols) {
      const v = cell(r, idx);
      if (v) answers[prettifyQuestion(h)] = v;
    }
    return {
      rowNumber, name, phone: phoneRaw, email, created_at: created, stage,
      campaign: cleanName(cell(r, mapping.campaign)), ad: cleanName(cell(r, mapping.ad)),
      meta_lead_id: metaId, form_answers: answers, errors, warnings,
    };
  });
  return { headers, mapping, fields: LEAD_FIELDS, rows, fileErrors, notes, answerColumns: answerCols.map((c) => c.h) };
}

function duplicateChecker(db, clientId) {
  const byMeta = db.prepare('SELECT id FROM leads WHERE meta_lead_id = ?');
  const byPhone = db.prepare('SELECT id, phone FROM leads WHERE client_id = ? AND phone IS NOT NULL AND phone <> \'\' AND substr(created_at, 1, 10) = ?');
  return (r) => {
    if (r.meta_lead_id && byMeta.get(r.meta_lead_id)) return 'Already imported (same lead ID)';
    if (r.phone) {
      const digits = normalizePhone(r.phone);
      const same = byPhone.all(clientId, r.created_at.slice(0, 10)).find((x) => normalizePhone(x.phone) === digits);
      if (same) return 'Already exists (same phone on the same day)';
    }
    return null;
  };
}

export function previewLeadsImport(db, clientId, content, opts) {
  let parsed;
  try {
    parsed = parseLeadsCsv(content, opts);
  } catch (e) {
    if (e instanceof CsvFileError) return { ok: false, fileErrors: [e.message], headers: [], mapping: {}, fields: LEAD_FIELDS, rows: [], summary: null, notes: [] };
    throw e;
  }
  const dup = duplicateChecker(db, clientId);
  for (const r of parsed.rows) {
    if (r.errors.length) continue;
    const d = dup(r);
    if (d) { r.skip = true; r.reason = d; }
  }
  const summary = {
    total: parsed.rows.length,
    valid: parsed.rows.filter((r) => !r.errors.length && !r.skip).length,
    errors: parsed.rows.filter((r) => r.errors.length).length,
    skipped: parsed.rows.filter((r) => r.skip).length,
  };
  return { ok: parsed.fileErrors.length === 0, ...parsed, summary };
}

export function commitLeadsImport(db, { user, clientId, filename, content, mapping, tz, now = new Date() }) {
  const parsed = parseLeadsCsv(content, { mapping, tz, now });
  if (parsed.fileErrors.length) throw new CsvFileError(parsed.fileErrors.join(' '));
  const dup = duplicateChecker(db, clientId);
  const campaigns = db.prepare('SELECT id, name_key FROM campaigns WHERE client_id = ?').all(clientId);
  const campByKey = new Map(campaigns.map((c) => [c.name_key, c.id]));
  const findAd = db.prepare('SELECT a.id FROM ads a JOIN ad_sets s ON s.id = a.ad_set_id WHERE s.campaign_id = ? AND a.name_key = ? LIMIT 1');
  const ts = nowIso();
  const insert = db.prepare(`INSERT INTO leads (client_id, campaign_id, ad_id, campaign_name, ad_name, name, phone, email, form_answers, stage, position,
    source, meta_lead_id, import_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'csv', ?, ?, ?, ?)`);
  return db.transaction(() => {
    const imp = db.prepare('INSERT INTO imports (client_id, kind, filename, rows_total, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(clientId, 'leads', String(filename || 'leads.csv').slice(0, 200), parsed.rows.length, user.id, ts);
    const importId = Number(imp.lastInsertRowid);
    let created = 0;
    let skipped = 0;
    for (const r of parsed.rows) {
      if (r.errors.length || dup(r)) { skipped++; continue; }
      const campaignId = r.campaign ? campByKey.get(nameKey(r.campaign)) || null : null;
      const adId = campaignId && r.ad ? findAd.get(campaignId, nameKey(r.ad))?.id || null : null;
      insert.run(clientId, campaignId, adId, r.campaign || null, r.ad || null, r.name || null, r.phone || null, r.email || null,
        JSON.stringify(r.form_answers), r.stage, -Date.parse(r.created_at) / 1000, r.meta_lead_id, importId, r.created_at, ts);
      created++;
    }
    if (!created) throw new CsvFileError('No new leads to import (all rows had errors or were duplicates).');
    db.prepare('UPDATE imports SET rows_created = ?, rows_skipped = ? WHERE id = ?').run(created, skipped, importId);
    return { importId, created, updated: 0, skipped, total: parsed.rows.length };
  })();
}
