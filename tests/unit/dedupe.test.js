// The "never count the same data twice" rule.
import { describe, it, expect } from 'vitest';
import { resolveDailyFacts, recordCoverage, isBetter } from '../../server/lib/dedupe.js';
import { sumRows } from '../../shared/metrics.js';

const rec = (id, source, date_start, date_end, spend, leads, extra = {}) => ({ id, ad_id: 1, ad_set_id: 1, campaign_id: 1, client_id: 1, source, date_start, date_end, spend, leads, impressions: 0, reach: 0, clicks: 0, conversions: 0, revenue: 0, updated_at: '2026-12-01T00:00:00Z', ...extra });

describe('source priority', () => {
  it('API beats CSV beats Manual', () => {
    expect(isBetter(rec(1, 'api', '2026-12-01', '2026-12-01'), rec(2, 'csv', '2026-12-01', '2026-12-01'))).toBe(true);
    expect(isBetter(rec(1, 'csv', '2026-12-01', '2026-12-01'), rec(2, 'manual', '2026-12-01', '2026-12-01'))).toBe(true);
    expect(isBetter(rec(1, 'manual', '2026-12-01', '2026-12-01'), rec(2, 'api', '2026-12-01', '2026-12-01'))).toBe(false);
  });
  it('same source: the shorter (more detailed) range wins, then the newest', () => {
    expect(isBetter(rec(1, 'manual', '2026-12-01', '2026-12-01'), rec(2, 'manual', '2026-12-01', '2026-12-07'))).toBe(true);
    expect(isBetter(rec(1, 'manual', '2026-12-01', '2026-12-01', 0, 0, { updated_at: '2026-12-05' }), rec(2, 'manual', '2026-12-01', '2026-12-01', 0, 0, { updated_at: '2026-12-02' }))).toBe(true);
  });
});

describe('combining manual + CSV + API for the same ad', () => {
  it('a day entered by hand and also imported from CSV is counted once (CSV)', () => {
    const facts = resolveDailyFacts([rec(1, 'manual', '2026-12-01', '2026-12-01', 1000, 10), rec(2, 'csv', '2026-12-01', '2026-12-01', 900, 9)]);
    expect(facts).toHaveLength(1);
    expect(sumRows(facts)).toMatchObject({ spend: 900, leads: 9 });
  });

  it('a weekly manual entry is spread over 7 days, and days covered by CSV use CSV only', () => {
    const weekly = rec(1, 'manual', '2026-12-01', '2026-12-07', 7000, 70); // ₹1,000 and 10 leads per day
    const csvDay = rec(2, 'csv', '2026-12-03', '2026-12-03', 1500, 12);
    const facts = resolveDailyFacts([weekly, csvDay]);
    expect(facts).toHaveLength(7);
    const total = sumRows(facts);
    expect(total.spend).toBe(6 * 1000 + 1500);
    expect(total.leads).toBe(6 * 10 + 12);
    const cov = recordCoverage([weekly, csvDay]);
    expect(cov.get(1)).toMatchObject({ counted: 6, total: 7 });
    expect([...cov.get(1).supersededBy]).toEqual(['csv']);
    expect(cov.get(2)).toMatchObject({ counted: 1, total: 1 });
  });

  it('API data replaces CSV and manual for the same days', () => {
    const facts = resolveDailyFacts([
      rec(1, 'manual', '2026-12-01', '2026-12-02', 2000, 20),
      rec(2, 'csv', '2026-12-01', '2026-12-01', 1100, 11),
      rec(3, 'api', '2026-12-01', '2026-12-01', 1200, 12),
    ]);
    const byDay = Object.fromEntries(facts.map((f) => [f.date, f]));
    expect(byDay['2026-12-01']).toMatchObject({ source: 'api', spend: 1200 });
    expect(byDay['2026-12-02']).toMatchObject({ source: 'manual', spend: 1000 });
  });

  it('a date filter only counts the days inside the range', () => {
    const facts = resolveDailyFacts([rec(1, 'manual', '2026-12-01', '2026-12-10', 10000, 100)], { from: '2026-12-09', to: '2026-12-31' });
    expect(sumRows(facts)).toMatchObject({ spend: 2000, leads: 20 });
  });

  it('different ads never replace each other', () => {
    const facts = resolveDailyFacts([rec(1, 'manual', '2026-12-01', '2026-12-01', 100, 1), { ...rec(2, 'csv', '2026-12-01', '2026-12-01', 200, 2), ad_id: 2 }]);
    expect(sumRows(facts).spend).toBe(300);
  });
});
