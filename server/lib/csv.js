// Generic CSV reading, header matching, and value parsing used by both importers.
import Papa from 'papaparse';
import { isValidISODate } from '../../shared/dates.js';

export const MAX_CSV_BYTES = 10 * 1024 * 1024;
export const MAX_CSV_ROWS = 50000;

export class CsvFileError extends Error {}

/** Reads CSV text into { headers, rows } or throws CsvFileError with a friendly message. */
export function readCsv(content) {
  if (typeof content !== 'string' || content.trim() === '') throw new CsvFileError('The file is empty.');
  if (content.length > MAX_CSV_BYTES) throw new CsvFileError('The file is larger than 10 MB. Please export a shorter date range.');
  if (content.startsWith('PK')) throw new CsvFileError('This looks like an Excel (.xlsx) file. In Ads Manager choose Export → "Export table data" → CSV, then upload the .csv file.');
  if (content.startsWith('%PDF')) throw new CsvFileError('This is a PDF file, not a CSV. Please upload a .csv file.');
  // Binary / garbage detection: many control characters means it is not text
  const sample = content.slice(0, 4000);
  const ctrl = (sample.match(/[\u0000-\u0008\u000E-\u001F]/g) || []).length;
  if (ctrl > 5) throw new CsvFileError('This file is not a readable CSV (it looks like a binary file).');

  const text = content.replace(/^\uFEFF/, '');
  const parsed = Papa.parse(text, { header: false, skipEmptyLines: 'greedy', delimitersToGuess: [',', ';', '\t', '|'] });
  const data = parsed.data.filter((r) => Array.isArray(r) && r.some((c) => String(c ?? '').trim() !== ''));
  if (data.length === 0) throw new CsvFileError('The file has no rows.');
  const headers = data[0].map((h) => String(h ?? '').trim());
  if (headers.filter(Boolean).length < 2) throw new CsvFileError('Could not find a header row with column names. The first row of the file should contain column names such as "Campaign name" and "Amount spent".');
  const rows = data.slice(1);
  if (rows.length === 0) throw new CsvFileError('The file has column names but no data rows.');
  if (rows.length > MAX_CSV_ROWS) throw new CsvFileError(`The file has ${rows.length.toLocaleString()} rows; the limit is ${MAX_CSV_ROWS.toLocaleString()}. Please split it.`);
  return { headers, rows, delimiter: parsed.meta.delimiter };
}

/** Lower-case, drop currency codes like (INR), punctuation to spaces. */
export function normalizeHeader(h) {
  return String(h ?? '')
    .replace(/\((?:[A-Z]{3})\)/g, ' ')
    .toLowerCase()
    .replace(/[_\-./:?]+/g, ' ')
    .replace(/[()[\]"'’]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Picks a column index for each field from a list of synonyms (in priority order).
 * Each column is used at most once. Returns { field: index }.
 */
export function autoMapHeaders(headers, synonyms, order = Object.keys(synonyms)) {
  const norm = headers.map(normalizeHeader);
  const used = new Set();
  const mapping = {};
  for (const field of order) {
    for (const syn of synonyms[field]) {
      let idx = norm.findIndex((h, i) => !used.has(i) && h === syn);
      if (idx === -1) idx = norm.findIndex((h, i) => !used.has(i) && h.startsWith(syn + ' ') && syn.length >= 5);
      if (idx !== -1) {
        mapping[field] = idx;
        used.add(idx);
        break;
      }
    }
  }
  return mapping;
}

/** Validates a user-supplied mapping (field -> column index or header name). */
export function sanitizeMapping(mapping, headers, fields) {
  const out = {};
  if (!mapping || typeof mapping !== 'object') return out;
  for (const f of fields) {
    const v = mapping[f];
    if (v === null || v === undefined || v === '' || v === -1) continue;
    let idx = typeof v === 'number' ? v : Number.isInteger(Number(v)) ? Number(v) : headers.indexOf(String(v));
    if (Number.isInteger(idx) && idx >= 0 && idx < headers.length) out[f] = idx;
  }
  return out;
}

export function cell(row, idx) {
  if (idx === undefined || idx === null) return '';
  return String(row[idx] ?? '').trim();
}

/** Parses "₹1,234.50" -> 1234.5. Blank -> { value: 0, blank: true }. Bad -> { error }. */
export function parseNumber(raw) {
  const s = String(raw ?? '').trim();
  if (s === '' || s === '-' || s === '—' || s.toLowerCase() === 'n/a') return { value: 0, blank: true };
  const cleaned = s.replace(/[₹$€£,\s]/g, '').replace(/^(rs\.?|inr|usd)/i, '').replace(/%$/, '');
  if (!/^-?\d*\.?\d+(e[+-]?\d+)?$/i.test(cleaned)) return { error: `"${s}" is not a number` };
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return { error: `"${s}" is not a number` };
  if (n < 0) return { error: `negative value ${s}` };
  return { value: n };
}

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };

function pad(n) { return String(n).padStart(2, '0'); }
function build(y, m, d) {
  if (y < 100) y += 2000;
  const iso = `${y}-${pad(m)}-${pad(d)}`;
  return isValidISODate(iso) ? iso : null;
}

/** Looks at all date values and decides day/month vs month/day for slash dates. */
export function detectDateOrder(values) {
  let dmy = false;
  let mdy = false;
  for (const v of values) {
    const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/.exec(String(v).trim());
    if (!m) continue;
    if (Number(m[1]) > 12) dmy = true;
    if (Number(m[2]) > 12) mdy = true;
  }
  if (dmy && !mdy) return 'dmy';
  if (mdy && !dmy) return 'mdy';
  return 'dmy'; // default for India; ambiguous files can be switched in the preview
}

/** Parses many date styles into 'YYYY-MM-DD'; returns null when not a date. */
export function parseDate(raw, order = 'dmy') {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/.exec(s);
  if (m) return build(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})(?:[T\s].*)?$/.exec(s);
  if (m) return order === 'mdy' ? build(+m[3], +m[1], +m[2]) : build(+m[3], +m[2], +m[1]);
  m = /^(\d{1,2})[\s-]([A-Za-z]{3,9})[\s,-]+(\d{2,4})$/.exec(s); // 18 Dec 2026, 18-Dec-26
  if (m) {
    const mo = MONTHS[m[2].slice(0, 3).toLowerCase()];
    return mo ? build(+m[3], mo, +m[1]) : null;
  }
  m = /^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/.exec(s); // Dec 18, 2026
  if (m) {
    const mo = MONTHS[m[1].slice(0, 3).toLowerCase()];
    return mo ? build(+m[3], mo, +m[2]) : null;
  }
  if (/^\d{5}(\.\d+)?$/.test(s)) { // Excel serial date
    const n = Math.floor(Number(s));
    if (n > 30000 && n < 80000) return new Date(Date.UTC(1899, 11, 30) + n * 86400000).toISOString().slice(0, 10);
  }
  return null;
}

/** "what_is_your_budget?" -> "What is your budget?" */
export function prettifyQuestion(h) {
  const s = String(h ?? '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}
