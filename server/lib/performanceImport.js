// Import of ad results exported from Meta Ads Manager (CSV): preview first, then save.
import { readCsv, autoMapHeaders, sanitizeMapping, cell, parseNumber, parseDate, detectDateOrder, CsvFileError } from './csv.js';
import { ensureAd, findAd, nameKey, cleanName, DEFAULT_ADSET, DEFAULT_AD } from './entities.js';
import { nowIso } from '../db/index.js';
import { addDays } from '../../shared/dates.js';

export const PERF_FIELDS = [
  { key: 'date', label: 'Day / Date', hint: 'One day per row' },
  { key: 'date_start', label: 'Reporting starts' },
  { key: 'date_end', label: 'Reporting ends' },
  { key: 'campaign', label: 'Campaign name', required: true },
  { key: 'adset', label: 'Ad set name' },
  { key: 'ad', label: 'Ad name' },
  { key: 'spend', label: 'Amount spent', required: true },
  { key: 'impressions', label: 'Impressions' },
  { key: 'reach', label: 'Reach' },
  { key: 'clicks', label: 'Clicks' },
  { key: 'leads', label: 'Leads' },
  { key: 'conversions', label: 'Conversions' },
  { key: 'revenue', label: 'Revenue / conversion value' },
  { key: 'objective', label: 'Objective' },
  { key: 'status', label: 'Delivery / status' },
  { key: 'campaign_id', label: 'Campaign ID' },
  { key: 'adset_id', label: 'Ad set ID' },
  { key: 'ad_id', label: 'Ad ID' },
];
const FIELD_KEYS = PERF_FIELDS.map((f) => f.key);

export const PERF_SYNONYMS = {
  date: ['day', 'date', 'reporting date'],
  date_start: ['reporting starts', 'reporting start', 'start date', 'date start', 'from date', 'from'],
  date_end: ['reporting ends', 'reporting end', 'end date', 'date end', 'to date', 'to'],
  campaign: ['campaign name', 'campaign'],
  adset: ['ad set name', 'adset name', 'ad set', 'adset'],
  ad: ['ad name', 'ad'],
  spend: ['amount spent', 'spend', 'amount spent inr', 'spent', 'cost'],
  impressions: ['impressions', 'impr'],
  reach: ['reach'],
  clicks: ['link clicks', 'clicks', 'clicks all', 'outbound clicks'],
  leads: ['leads', 'meta leads', 'on facebook leads', 'leads form', 'website leads', 'lead', 'results'],
  conversions: ['conversions', 'purchases', 'website purchases', 'customers'],
  revenue: ['purchases conversion value', 'purchase conversion value', 'website purchases conversion value', 'conversion value', 'revenue', 'purchase value', 'sales'],
  objective: ['objective', 'campaign objective'],
  status: ['campaign delivery', 'delivery', 'delivery status', 'campaign status', 'status'],
  campaign_id: ['campaign id'],
  adset_id: ['ad set id', 'adset id'],
  ad_id: ['ad id'],
};

const NUM_FIELDS = ['spend', 'impressions', 'reach', 'clicks', 'leads', 'conversions', 'revenue'];
const INT_FIELDS = ['impressions', 'reach', 'clicks', 'leads', 'conversions'];

/**
 * Parses and validates the file. Pure (no database writes).
 * Returns { headers, mapping, fields, dateOrder, rows, fileErrors, notes }
 */
export function parsePerformanceCsv(content, { mapping: userMapping, dateOrder: userOrder, today } = {}) {
  const { headers, rows: raw } = readCsv(content);
  const mapping = userMapping && Object.keys(userMapping).length
    ? sanitizeMapping(userMapping, headers, FIELD_KEYS)
    : autoMapHeaders(headers, PERF_SYNONYMS);
  // Don't use the same column for both a single date and a range
  if (mapping.date !== undefined && mapping.date_start === mapping.date) delete mapping.date_start;

  const fileErrors = [];
  const notes = [];
  if (mapping.campaign === undefined) fileErrors.push('Could not find the "Campaign name" column.');
  if (mapping.spend === undefined) fileErrors.push('Could not find the "Amount spent" column.');
  if (mapping.date === undefined && mapping.date_start === undefined) fileErrors.push('Could not find a date column ("Day" or "Reporting starts"/"Reporting ends").');
  if (mapping.leads !== undefined && /^results$/i.test(headers[mapping.leads].trim())) {
    notes.push('The "Results" column is being used as Leads. Check this only for lead campaigns, or choose a different column below.');
  }
  if (mapping.leads === undefined) notes.push('No "Leads" column found, so leads will be 0. Choose the column below if the file has one.');

  const dateValues = [];
  for (const r of raw) {
    for (const f of ['date', 'date_start', 'date_end']) if (mapping[f] !== undefined) dateValues.push(cell(r, mapping[f]));
  }
  const dateOrder = userOrder === 'mdy' || userOrder === 'dmy' ? userOrder : detectDateOrder(dateValues);
  const hasSlashDates = dateValues.some((v) => /^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}/.test(v));
  if (hasSlashDates) notes.push(`Dates like 03/04/2026 are read as ${dateOrder === 'dmy' ? 'day/month/year (3 April)' : 'month/day/year (March 4)'}.`);

  if (fileErrors.length) return { headers, mapping, fields: PERF_FIELDS, dateOrder, rows: [], fileErrors, notes };

  const maxDay = today ? addDays(today, 1) : null;
  const seen = new Map();
  const rows = raw.map((r, i) => {
    const rowNumber = i + 2; // header is row 1
    const errors = [];
    const warnings = [];
    const campaign = cleanName(cell(r, mapping.campaign));
    const adset = cleanName(cell(r, mapping.adset));
    const ad = cleanName(cell(r, mapping.ad));

    if (!campaign && !adset && !ad) {
      return { rowNumber, skip: true, reason: 'Summary / total row (no campaign, ad set or ad name)', errors: [], warnings: [] };
    }
    if (!campaign) errors.push('Campaign name is empty');

    let dateStart = null;
    let dateEnd = null;
    if (mapping.date !== undefined && cell(r, mapping.date)) {
      dateStart = dateEnd = parseDate(cell(r, mapping.date), dateOrder);
      if (!dateStart) errors.push(`"${cell(r, mapping.date)}" is not a valid date`);
    } else {
      const s = cell(r, mapping.date_start);
      const e = cell(r, mapping.date_end);
      dateStart = parseDate(s, dateOrder);
      dateEnd = e ? parseDate(e, dateOrder) : dateStart;
      if (!s) errors.push('Date is empty');
      else if (!dateStart) errors.push(`"${s}" is not a valid date`);
      if (e && !dateEnd) errors.push(`"${e}" is not a valid end date`);
    }
    if (dateStart && dateEnd && dateEnd < dateStart) errors.push('End date is before start date');
    if (maxDay && dateEnd && dateEnd > maxDay) errors.push(`Date ${dateEnd} is in the future`);

    const values = {};
    for (const f of NUM_FIELDS) {
      if (mapping[f] === undefined) { values[f] = 0; continue; }
      const p = parseNumber(cell(r, mapping[f]));
      if (p.error) errors.push(`${f}: ${p.error}`);
      values[f] = p.error ? 0 : INT_FIELDS.includes(f) ? Math.round(p.value) : Math.round(p.value * 100) / 100;
    }
    if (values.reach > values.impressions && values.impressions > 0) warnings.push('Reach is higher than impressions');
    if (values.clicks > values.impressions && values.impressions > 0) warnings.push('Clicks are higher than impressions');

    const key = [nameKey(campaign), nameKey(adset || DEFAULT_ADSET), nameKey(ad || DEFAULT_AD), dateStart, dateEnd].join('|');
    if (!errors.length) {
      if (seen.has(key)) errors.push(`Duplicate of row ${seen.get(key)} (same campaign, ad set, ad and dates)`);
      else seen.set(key, rowNumber);
    }

    return {
      rowNumber,
      campaign, adset, ad,
      date_start: dateStart, date_end: dateEnd,
      ...values,
      objective: cleanName(cell(r, mapping.objective)) || null,
      status: cell(r, mapping.status) || null,
      campaign_meta_id: cell(r, mapping.campaign_id) || null,
      adset_meta_id: cell(r, mapping.adset_id) || null,
      ad_meta_id: cell(r, mapping.ad_id) || null,
      errors, warnings,
    };
  });
  return { headers, mapping, fields: PERF_FIELDS, dateOrder, rows, fileErrors, notes };
}

/** Preview: parse + compare with what is already saved for the client. */
export function previewPerformanceImport(db, clientId, content, opts) {
  let parsed;
  try {
    parsed = parsePerformanceCsv(content, opts);
  } catch (e) {
    if (e instanceof CsvFileError) return { ok: false, fileErrors: [e.message], headers: [], mapping: {}, fields: PERF_FIELDS, rows: [], summary: null, notes: [] };
    throw e;
  }
  const { rows } = parsed;
  const existingCsv = db.prepare("SELECT id FROM performance_records WHERE ad_id = ? AND date_start = ? AND date_end = ? AND source = 'csv'");
  const overlapping = db.prepare("SELECT source, COUNT(*) AS n FROM performance_records WHERE ad_id = ? AND date_end >= ? AND date_start <= ? AND source <> 'csv' GROUP BY source");
  let toCreate = 0;
  let toUpdate = 0;
  let overridesManual = 0;
  let belowApi = 0;
  for (const r of rows) {
    if (r.skip || r.errors.length) continue;
    const found = findAd(db, clientId, r);
    if (!found) { r.action = 'create'; toCreate++; continue; }
    if (existingCsv.get(found.ad_id, r.date_start, r.date_end)) { r.action = 'update'; toUpdate++; } else { r.action = 'create'; toCreate++; }
    for (const o of overlapping.all(found.ad_id, r.date_start, r.date_end)) {
      if (o.source === 'manual') { overridesManual++; r.warnings.push('Replaces manual data for these dates'); }
      if (o.source === 'api') { belowApi++; r.warnings.push('API data already exists for these dates and will be used instead'); }
    }
  }
  const valid = rows.filter((r) => !r.skip && !r.errors.length);
  const summary = {
    total: rows.length,
    valid: valid.length,
    errors: rows.filter((r) => !r.skip && r.errors.length).length,
    skipped: rows.filter((r) => r.skip).length,
    toCreate, toUpdate, overridesManual, belowApi,
    spend: Math.round(valid.reduce((s, r) => s + r.spend, 0) * 100) / 100,
    leads: valid.reduce((s, r) => s + r.leads, 0),
    dateFrom: valid.reduce((m, r) => (!m || r.date_start < m ? r.date_start : m), null),
    dateTo: valid.reduce((m, r) => (!m || r.date_end > m ? r.date_end : m), null),
    campaigns: new Set(valid.map((r) => nameKey(r.campaign))).size,
  };
  if (overridesManual) parsed.notes.push(`${overridesManual} row(s) cover days that already have manual entries. CSV data will be counted for those days instead of the manual data, so nothing is counted twice.`);
  return { ok: parsed.fileErrors.length === 0, ...parsed, summary };
}

/** Saves all valid rows. Rows with errors are skipped. Returns the import summary. */
export function commitPerformanceImport(db, { user, clientId, filename, content, mapping, dateOrder, today }) {
  const parsed = parsePerformanceCsv(content, { mapping, dateOrder, today });
  if (parsed.fileErrors.length) {
    const err = new CsvFileError(parsed.fileErrors.join(' '));
    throw err;
  }
  const valid = parsed.rows.filter((r) => !r.skip && !r.errors.length);
  if (!valid.length) throw new CsvFileError('No valid rows to import. Fix the errors shown in the preview and try again.');
  const now = nowIso();
  const findExisting = db.prepare("SELECT id FROM performance_records WHERE ad_id = ? AND date_start = ? AND date_end = ? AND source = 'csv'");
  const insert = db.prepare(`INSERT INTO performance_records
    (client_id, ad_id, date_start, date_end, spend, impressions, reach, clicks, leads, conversions, revenue, source, import_id, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'csv', ?, ?, ?, ?)`);
  const update = db.prepare(`UPDATE performance_records SET spend = ?, impressions = ?, reach = ?, clicks = ?, leads = ?, conversions = ?, revenue = ?,
    import_id = ?, updated_at = ? WHERE id = ?`);

  return db.transaction(() => {
    const imp = db.prepare('INSERT INTO imports (client_id, kind, filename, rows_total, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(clientId, 'performance', String(filename || 'import.csv').slice(0, 200), parsed.rows.length, user.id, now);
    const importId = Number(imp.lastInsertRowid);
    let created = 0;
    let updated = 0;
    for (const r of valid) {
      const ids = ensureAd(db, clientId, {
        campaign: r.campaign, adset: r.adset, ad: r.ad, objective: r.objective, status: r.status,
        campaignMetaId: r.campaign_meta_id, adsetMetaId: r.adset_meta_id, adMetaId: r.ad_meta_id,
      });
      const ex = findExisting.get(ids.ad_id, r.date_start, r.date_end);
      if (ex) {
        update.run(r.spend, r.impressions, r.reach, r.clicks, r.leads, r.conversions, r.revenue, importId, now, ex.id);
        updated++;
      } else {
        insert.run(clientId, ids.ad_id, r.date_start, r.date_end, r.spend, r.impressions, r.reach, r.clicks, r.leads, r.conversions, r.revenue, importId, user.id, now, now);
        created++;
      }
    }
    const skipped = parsed.rows.length - valid.length;
    db.prepare('UPDATE imports SET rows_created = ?, rows_updated = ?, rows_skipped = ? WHERE id = ?').run(created, updated, skipped, importId);
    return { importId, created, updated, skipped, total: parsed.rows.length };
  })();
}
