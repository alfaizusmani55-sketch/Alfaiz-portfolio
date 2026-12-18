// Dates, GST invoices, amount in words, token encryption, phone links.
import { describe, it, expect, beforeAll } from 'vitest';
import { presetRange, previousPeriod, lastFullWeek, lastFullMonth, zonedStartOfDay, eachDay, spanDays } from '../../shared/dates.js';
import { computeInvoiceTotals, amountInWords, defaultGstType } from '../../server/lib/billing.js';
import { encrypt, decrypt, setEncryptionKeyForTests } from '../../server/lib/crypto.js';
import { normalizePhone, whatsappLink, telLink } from '../../shared/format.js';

describe('date ranges', () => {
  const today = '2026-12-18'; // a Friday
  it('presets', () => {
    expect(presetRange('today', today)).toEqual({ from: today, to: today });
    expect(presetRange('last7', today)).toEqual({ from: '2026-12-12', to: today });
    expect(presetRange('last30', today)).toEqual({ from: '2026-11-19', to: today });
    expect(presetRange('thisMonth', today)).toEqual({ from: '2026-12-01', to: today });
    expect(presetRange('lastMonth', today)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
  });
  it('previous period has the same length', () => {
    expect(previousPeriod('2026-12-12', '2026-12-18')).toEqual({ from: '2026-12-05', to: '2026-12-11' });
  });
  it('report periods: last full week (Mon–Sun) and last full month', () => {
    expect(lastFullWeek(today)).toEqual({ from: '2026-12-07', to: '2026-12-13' });
    expect(lastFullMonth(today)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
  });
  it('India midnight in UTC', () => {
    expect(zonedStartOfDay('2026-12-18', 'Asia/Kolkata')).toBe('2026-12-17T18:30:00.000Z');
  });
  it('day helpers', () => {
    expect(eachDay('2026-02-27', '2026-03-01')).toEqual(['2026-02-27', '2026-02-28', '2026-03-01']);
    expect(spanDays('2026-12-01', '2026-12-07')).toBe(7);
  });
});

describe('GST invoices', () => {
  it('same state: CGST + SGST split in half', () => {
    expect(computeInvoiceTotals([{ amount: 15000 }], 18, 'cgst_sgst')).toEqual({ subtotal: 15000, gst_rate: 18, gst_amount: 2700, cgst: 1350, sgst: 1350, igst: 0, total: 17700 });
  });
  it('other state: IGST', () => {
    expect(computeInvoiceTotals([{ amount: 12000 }, { amount: 645.11 }], 18, 'igst')).toMatchObject({ subtotal: 12645.11, igst: 2276.12, cgst: 0, total: 14921.23 });
  });
  it('odd paise split correctly so CGST + SGST = GST', () => {
    const t = computeInvoiceTotals([{ amount: 100.05 }], 18, 'cgst_sgst');
    expect(Math.round((t.cgst + t.sgst) * 100)).toBe(Math.round(t.gst_amount * 100));
  });
  it('no GST', () => expect(computeInvoiceTotals([{ amount: 5000 }], 18, 'none')).toMatchObject({ gst_amount: 0, total: 5000 }));
  it('chooses GST type from the states', () => {
    expect(defaultGstType({ state: 'Maharashtra' }, { agency_state: 'Maharashtra' })).toBe('cgst_sgst');
    expect(defaultGstType({ state: 'Karnataka' }, { agency_state: 'Maharashtra' })).toBe('igst');
  });
  it('amount in words (Indian system)', () => {
    expect(amountInWords(17700)).toBe('Rupees Seventeen Thousand Seven Hundred Only');
    expect(amountInWords(123456.5)).toBe('Rupees One Lakh Twenty Three Thousand Four Hundred Fifty Six and Fifty Paise Only');
  });
});

describe('API token encryption', () => {
  beforeAll(() => setEncryptionKeyForTests('b'.repeat(64)));
  it('encrypts and decrypts; the stored text never contains the token', () => {
    const token = 'EAAG-secret-token-123';
    const enc = encrypt(token);
    expect(enc).not.toContain(token);
    expect(enc.startsWith('v1:')).toBe(true);
    expect(decrypt(enc)).toBe(token);
    expect(encrypt(token)).not.toBe(enc); // random IV each time
  });
  it('detects tampering', () => {
    const enc = encrypt('abc');
    const parts = enc.split(':');
    parts[3] = Buffer.from('xyz').toString('base64');
    expect(() => decrypt(parts.join(':'))).toThrow();
  });
});

describe('Call and WhatsApp links', () => {
  it('normalises Indian numbers', () => {
    expect(normalizePhone('98123 45678')).toBe('919812345678');
    expect(normalizePhone('+91 98123-45678')).toBe('919812345678');
    expect(normalizePhone('p:+919812345678')).toBe('919812345678');
    expect(normalizePhone('09812345678')).toBe('919812345678');
  });
  it('builds tel: and wa.me links', () => {
    expect(telLink('9812345678')).toBe('tel:+919812345678');
    expect(whatsappLink('9812345678', 'Hi')).toBe('https://wa.me/919812345678?text=Hi');
    expect(telLink('')).toBeNull();
  });
});

describe('server error messages', async () => {
  const { errorHandler, HttpError } = await import('../../server/lib/http.js');
  const run = (err) => {
    const out = {};
    const res = { status(s) { out.status = s; return this; }, json(b) { out.body = b; return this; } };
    const orig = console.error;
    console.error = () => {};
    try { errorHandler(err, { method: 'GET', originalUrl: '/x' }, res); } finally { console.error = orig; }
    return out;
  };
  it('hides the details of unexpected crashes', () => {
    const r = run(new Error('SQLITE_ERROR: no such column secret_internal'));
    expect(r.status).toBe(500);
    expect(r.body.error).toBe('Something went wrong on the server. Please try again.');
  });
  it('keeps deliberate messages, including 502s from Meta or email', () => {
    expect(run(new HttpError(502, 'Meta: Session has expired'))).toEqual({ status: 502, body: { error: 'Meta: Session has expired' } });
    expect(run(new HttpError(404, 'Client not found')).body.error).toBe('Client not found');
  });
});
