// CSV reading: numbers, dates, column matching, broken files and row errors.
import { describe, it, expect } from 'vitest';
import { readCsv, parseNumber, parseDate, detectDateOrder, CsvFileError, autoMapHeaders } from '../../server/lib/csv.js';
import { parsePerformanceCsv, PERF_SYNONYMS } from '../../server/lib/performanceImport.js';
import { parseLeadsCsv } from '../../server/lib/leadImport.js';
import { fixture, TODAY } from '../helpers.js';

describe('numbers', () => {
  it('reads Indian and international formats', () => {
    expect(parseNumber('1,250.50').value).toBe(1250.5);
    expect(parseNumber('₹1,23,456').value).toBe(123456);
    expect(parseNumber('Rs. 500').value).toBe(500);
    expect(parseNumber('2.5%').value).toBe(2.5);
    expect(parseNumber('').value).toBe(0);
    expect(parseNumber('-').blank).toBe(true);
  });
  it('flags text and negative numbers', () => {
    expect(parseNumber('abc').error).toMatch(/not a number/);
    expect(parseNumber('-50').error).toMatch(/negative/);
  });
});

describe('dates', () => {
  it('reads common formats', () => {
    expect(parseDate('2026-12-18')).toBe('2026-12-18');
    expect(parseDate('18/12/2026')).toBe('2026-12-18');
    expect(parseDate('12/18/2026', 'mdy')).toBe('2026-12-18');
    expect(parseDate('18 Dec 2026')).toBe('2026-12-18');
    expect(parseDate('18-Dec-26')).toBe('2026-12-18');
    expect(parseDate('Dec 18, 2026')).toBe('2026-12-18');
    expect(parseDate('46374')).toBe('2026-12-18'); // Excel serial number
    expect(parseDate('2026-12-18T10:00:00+05:30')).toBe('2026-12-18');
  });
  it('rejects impossible dates', () => {
    expect(parseDate('31/02/2026')).toBeNull();
    expect(parseDate('2026-13-01')).toBeNull();
    expect(parseDate('hello')).toBeNull();
  });
  it('detects day/month vs month/day from the values', () => {
    expect(detectDateOrder(['13/01/2026', '02/01/2026'])).toBe('dmy');
    expect(detectDateOrder(['01/13/2026'])).toBe('mdy');
    expect(detectDateOrder(['01/02/2026'])).toBe('dmy');
  });
});

describe('broken or wrong files', () => {
  it('empty file', () => expect(() => readCsv('')).toThrow(CsvFileError));
  it('only a header row', () => expect(() => readCsv('Campaign name,Amount spent\n')).toThrow(/no data rows/i));
  it('an Excel .xlsx file renamed to .csv', () => expect(() => readCsv('PK\u0003\u0004binarystuff')).toThrow(/Excel/));
  it('a PDF', () => expect(() => readCsv('%PDF-1.7 ...')).toThrow(/PDF/));
  it('random binary data', () => expect(() => readCsv('\u0000\u0001\u0002\u0003\u0000\u0000abc\u0000')).toThrow(CsvFileError));
  it('a file with the wrong columns explains what is missing', () => {
    const p = parsePerformanceCsv(fixture('wrong-columns.csv'), { today: TODAY });
    expect(p.fileErrors.join(' ')).toMatch(/Campaign name/);
    expect(p.fileErrors.join(' ')).toMatch(/Amount spent/);
    expect(p.fileErrors.join(' ')).toMatch(/date/i);
  });
});

describe('Meta Ads Manager export', () => {
  it('maps the columns automatically', () => {
    const p = parsePerformanceCsv(fixture('meta-ads-export.csv'), { today: TODAY });
    expect(p.fileErrors).toEqual([]);
    const h = (k) => p.headers[p.mapping[k]];
    expect(h('campaign')).toBe('Campaign name');
    expect(h('adset')).toBe('Ad set name');
    expect(h('ad')).toBe('Ad name');
    expect(h('spend')).toBe('Amount spent (INR)');
    expect(h('clicks')).toBe('Link clicks');
    expect(h('leads')).toBe('Leads');
    expect(h('conversions')).toBe('Purchases');
    expect(h('revenue')).toBe('Purchases conversion value');
    expect(h('date')).toBe('Day');
  });
  it('reads the rows and skips the total row at the bottom', () => {
    const p = parsePerformanceCsv(fixture('meta-ads-export.csv'), { today: TODAY });
    const good = p.rows.filter((r) => !r.skip && !r.errors.length);
    expect(good).toHaveLength(4);
    expect(good[0]).toMatchObject({ campaign: 'Winter Offer - Leads', adset: 'Pune 25-45', ad: 'Carousel A', date_start: '2026-12-01', spend: 1250.5, impressions: 15400, clicks: 210, leads: 14, conversions: 2, revenue: 5400 });
    expect(p.rows.filter((r) => r.skip)).toHaveLength(1);
  });
  it('flags every bad row with a clear reason', () => {
    const p = parsePerformanceCsv(fixture('broken-rows.csv'), { today: TODAY });
    const byRow = Object.fromEntries(p.rows.map((r) => [r.rowNumber, r]));
    expect(byRow[2].errors).toEqual([]);
    expect(byRow[3].errors.join()).toMatch(/not a valid date/);
    expect(byRow[4].errors.join()).toMatch(/Campaign name is empty/);
    expect(byRow[5].errors.join()).toMatch(/negative/);
    expect(byRow[6].errors.join()).toMatch(/not a number/);
    expect(byRow[7].errors.join()).toMatch(/future/i);
    expect(byRow[8].errors.join()).toMatch(/duplicate|same/i);
  });
  it('synonyms prefer "Link clicks" over all clicks', () => {
    const m = autoMapHeaders(['Clicks (all)', 'Link clicks'], PERF_SYNONYMS);
    expect(m.clicks).toBe(1);
  });
});

describe('Meta lead form export', () => {
  it('reads leads, cleans phone numbers and keeps form answers', () => {
    const p = parseLeadsCsv(fixture('leads-export.csv'), { tz: 'Asia/Kolkata', now: new Date('2026-12-18T06:30:00Z') });
    expect(p.fileErrors).toEqual([]);
    const [a, b] = p.rows;
    expect(a).toMatchObject({ name: 'Rahul Sharma', email: 'rahul@example.com', campaign: 'Winter Offer - Leads', ad: 'Carousel A', meta_lead_id: '1001' }); // "l:" prefix removed so it matches webhook lead IDs
    expect(a.phone).toMatch(/9812345678/);
    expect(a.form_answers).toMatchObject({ 'What is your budget?': 'Under 50k', 'When do you want to start?': 'This month', City: 'Pune' });
    expect(a.created_at).toBe('2026-12-10T04:45:00.000Z');
    expect(b.name).toBe('Priya Nair');
    // Row with no name, phone or email
    expect(p.rows[2].errors.length).toBeGreaterThan(0);
    // Same lead id twice in the file
    expect(p.rows[3].skip || p.rows[3].errors.length > 0).toBe(true);
  });
});
