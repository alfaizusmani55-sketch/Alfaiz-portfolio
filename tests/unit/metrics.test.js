// Every formula checked with sample numbers, and "-" when a value can't be calculated.
import { describe, it, expect } from 'vitest';
import { ctr, cpc, cpm, cpl, roas, frequency, conversionRate, withMetrics, safeDiv, pctChange, sumRows } from '../../shared/metrics.js';
import { fmtMoney, fmtCost, fmtInt, fmtPct, fmtRoas, fmtDecimal, fmtChange, DASH } from '../../shared/format.js';

describe('formulas with sample numbers', () => {
  // Sample: spend ₹5,000, 1,00,000 impressions, 40,000 reach, 2,000 clicks, 50 leads, 10 conversions, ₹20,000 revenue
  const s = { spend: 5000, impressions: 100000, reach: 40000, clicks: 2000, leads: 50, conversions: 10, revenue: 20000 };

  it('CTR = clicks / impressions x 100', () => expect(ctr(s.clicks, s.impressions)).toBe(2));
  it('CPC = spend / clicks', () => expect(cpc(s.spend, s.clicks)).toBe(2.5));
  it('CPM = spend / impressions x 1000', () => expect(cpm(s.spend, s.impressions)).toBe(50));
  it('CPL = spend / leads', () => expect(cpl(s.spend, s.leads)).toBe(100));
  it('ROAS = revenue / spend', () => expect(roas(s.revenue, s.spend)).toBe(4));
  it('Frequency = impressions / reach', () => expect(frequency(s.impressions, s.reach)).toBe(2.5));
  it('Conversion rate = conversions / clicks x 100', () => expect(conversionRate(s.conversions, s.clicks)).toBe(0.5));

  it('more sample numbers (decimals)', () => {
    expect(ctr(37, 1523)).toBeCloseTo(2.4294, 4);
    expect(ctr(210, 15400)).toBeCloseTo(1.3636, 4);
    expect(cpc(1250.5, 210)).toBeCloseTo(5.9548, 4);
    expect(cpm(1250.5, 15400)).toBeCloseTo(81.2013, 4);
    expect(cpl(1250.5, 14)).toBeCloseTo(89.3214, 4);
    expect(roas(5400, 1250.5)).toBeCloseTo(4.3183, 4);
  });

  it('withMetrics adds every derived metric', () => {
    expect(withMetrics(s)).toMatchObject({ ctr: 2, cpc: 2.5, cpm: 50, cpl: 100, roas: 4, frequency: 2.5, conversionRate: 0.5 });
  });
});

describe('zero values give "-" instead of an error', () => {
  it('formulas return null when the denominator is 0', () => {
    expect(cpl(500, 0)).toBeNull();
    expect(ctr(10, 0)).toBeNull();
    expect(cpc(500, 0)).toBeNull();
    expect(cpm(500, 0)).toBeNull();
    expect(roas(1000, 0)).toBeNull();
    expect(frequency(100, 0)).toBeNull();
    expect(conversionRate(1, 0)).toBeNull();
    expect(safeDiv(1, undefined)).toBeNull();
    expect(safeDiv('abc', 2)).toBeNull();
  });

  it('a row with no data has no NaN or Infinity anywhere', () => {
    const m = withMetrics({});
    for (const v of Object.values(m)) expect(v === null || Number.isFinite(v)).toBe(true);
    expect(m.cpl).toBeNull();
  });

  it('formatters show "-" for null, NaN and Infinity', () => {
    for (const f of [fmtMoney, fmtCost, fmtInt, fmtPct, fmtRoas, fmtDecimal, fmtChange]) {
      expect(f(null)).toBe(DASH);
      expect(f(undefined)).toBe(DASH);
      expect(f(NaN)).toBe(DASH);
      expect(f(Infinity)).toBe(DASH);
    }
    expect(fmtCost(cpl(500, 0))).toBe('-');
  });

  it('0 numerator still shows a real value (0 leads => CPL "-", but 0 spend with leads => ₹0.00)', () => {
    expect(fmtCost(cpl(0, 5))).toBe('₹0.00');
    expect(fmtRoas(roas(0, 500))).toBe('0.00x');
  });
});

describe('formatting', () => {
  it('uses Indian digit grouping and rupees', () => {
    expect(fmtMoney(584865)).toBe('₹5,84,865');
    expect(fmtCost(193.4747)).toBe('₹193.47');
    expect(fmtInt(1234567)).toBe('12,34,567');
    expect(fmtPct(2.4294)).toBe('2.43%');
    expect(fmtRoas(4.3183)).toBe('4.32x');
  });
  it('percentage change', () => {
    expect(pctChange(120, 100)).toBe(20);
    expect(pctChange(80, 100)).toBe(-20);
    expect(pctChange(10, 0)).toBeNull();
    expect(fmtChange(-4.31)).toBe('−4.3%');
  });
  it('sums rows', () => {
    expect(sumRows([{ spend: 1, leads: 2 }, { spend: 2.5, leads: 1 }])).toMatchObject({ spend: 3.5, leads: 3 });
  });
});
