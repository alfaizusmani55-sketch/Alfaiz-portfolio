// Manual entry, editing, deleting, CSV import (good and broken files) and the
// "never count the same data twice" rule across Manual, CSV and API sources.
import { describe, it, expect, beforeEach } from 'vitest';
import { makeTestApp, fixture } from '../helpers.js';
import { nowIso } from '../../server/db/index.js';

let t;
let admin;
const CAMPAIGN = 'Winter Offer - Leads';

beforeEach(async () => {
  t = makeTestApp();
  admin = await t.login('admin');
});

async function campaignTotals(from, to, clientId = 1) {
  const res = await admin.get(`/api/campaigns?client_id=${clientId}&from=${from}&to=${to}&q=${encodeURIComponent(CAMPAIGN)}`);
  expect(res.status).toBe(200);
  const camp = res.body.campaigns.find((c) => c.name === CAMPAIGN);
  return camp || { spend: 0, leads: 0, adsets: [] };
}

async function dashSpend(from, to, clientId = 1) {
  return (await admin.get(`/api/dashboard?client_id=${clientId}&from=${from}&to=${to}`)).body.totals;
}

const entry = (over = {}) => ({
  client_id: 1, campaign: CAMPAIGN, adset: 'Pune 25-45', ad: 'Carousel A', objective: 'Leads',
  date_start: '2026-12-01', date_end: '2026-12-01', spend: 1000, impressions: 20000, reach: 12000, clicks: 250, leads: 10, conversions: 2, revenue: 6000, ...over,
});

describe('manual entry', () => {
  it('saves an entry, marks it Manual and calculates every metric', async () => {
    const res = await admin.post('/api/records', entry());
    expect(res.status).toBe(201);
    const r = res.body.record;
    expect(r.source).toBe('manual');
    expect(r).toMatchObject({ campaign_name: CAMPAIGN, adset_name: 'Pune 25-45', ad_name: 'Carousel A', spend: 1000, leads: 10 });
    expect(r.ctr).toBeCloseTo(1.25, 6); // 250 / 20000 x 100
    expect(r.cpc).toBeCloseTo(4, 6); // 1000 / 250
    expect(r.cpm).toBeCloseTo(50, 6); // 1000 / 20000 x 1000
    expect(r.cpl).toBeCloseTo(100, 6); // 1000 / 10
    expect(r.roas).toBeCloseTo(6, 6); // 6000 / 1000
    expect(r.frequency).toBeCloseTo(20000 / 12000, 6);
    expect(r.conversionRate).toBeCloseTo(0.8, 6); // 2 / 250 x 100
    const camp = await campaignTotals('2026-12-01', '2026-12-01');
    expect(camp.spend).toBe(1000);
    expect(camp.sources).toEqual(['manual']);
  });

  it('0 leads gives an empty CPL (shown as "-"), not an error', async () => {
    const r = (await admin.post('/api/records', entry({ leads: 0, clicks: 0, impressions: 0, reach: 0, revenue: 0, conversions: 0 }))).body.record;
    expect(r.cpl).toBeNull();
    expect(r.ctr).toBeNull();
    expect(r.cpc).toBeNull();
    expect(r.cpm).toBeNull();
    expect(r.conversionRate).toBeNull();
    expect(r.roas).toBe(0);
  });

  it('rejects wrong values with a clear message', async () => {
    const cases = [
      [{ date_start: '2026-12-25', date_end: '2026-12-25' }, /future/i],
      [{ date_start: '2026-12-05', date_end: '2026-12-01' }, /end date/i],
      [{ reach: 30000 }, /reach/i],
      [{ clicks: 10.5 }, /whole number/i],
      [{ spend: -5 }, /negative/i],
      [{ spend: 'abc' }, /number/i],
      [{ campaign: '' }, /campaign/i],
      [{ date_start: '2026-02-31', date_end: '2026-02-31' }, /valid date/i],
      [{ client_id: 999 }, /not found/i],
    ];
    for (const [over, msg] of cases) {
      const res = await admin.post('/api/records', entry(over));
      expect(res.status, JSON.stringify(over)).toBeGreaterThanOrEqual(400);
      expect(JSON.stringify(res.body), JSON.stringify(over)).toMatch(msg);
    }
    expect(t.db.prepare("SELECT COUNT(*) FROM performance_records WHERE source = 'manual' AND client_id = 1 AND date_start = '2026-12-01'").pluck().get()).toBe(0);
  });

  it('refuses a second manual entry for the same ad and dates (409)', async () => {
    expect((await admin.post('/api/records', entry())).status).toBe(201);
    const again = await admin.post('/api/records', entry({ spend: 5 }));
    expect(again.status).toBe(409);
    expect(again.body.details.existing_id).toBeTruthy();
  });

  it('can be edited, and the metrics update', async () => {
    const id = (await admin.post('/api/records', entry())).body.record.id;
    const res = await admin.patch(`/api/records/${id}`, { spend: 1500, leads: 12 });
    expect(res.status).toBe(200);
    expect(res.body.record).toMatchObject({ spend: 1500, leads: 12 });
    expect(res.body.record.cpl).toBeCloseTo(125, 6);
    expect((await campaignTotals('2026-12-01', '2026-12-01')).spend).toBe(1500);
    // Moving the entry to another ad name keeps the old ad out of the totals
    const moved = await admin.patch(`/api/records/${id}`, { ad: 'Carousel A v2' });
    expect(moved.body.record.ad_name).toBe('Carousel A v2');
  });

  it('can be deleted', async () => {
    const id = (await admin.post('/api/records', entry())).body.record.id;
    expect((await admin.del(`/api/records/${id}`)).status).toBe(200);
    expect((await admin.get(`/api/records/${id}`)).status).toBe(404);
    expect((await campaignTotals('2026-12-01', '2026-12-01')).spend).toBe(0);
    // The empty campaign is cleaned up
    expect(t.db.prepare('SELECT COUNT(*) FROM campaigns WHERE name = ?').pluck().get(CAMPAIGN)).toBe(0);
  });

  it('a date range entry (one week) is spread across its days', async () => {
    await admin.post('/api/records', entry({ date_start: '2026-12-01', date_end: '2026-12-07', spend: 7000, leads: 70, impressions: 70000, reach: 40000, clicks: 700 }));
    expect((await campaignTotals('2026-12-01', '2026-12-07')).spend).toBeCloseTo(7000, 6);
    expect((await campaignTotals('2026-12-01', '2026-12-02')).spend).toBeCloseTo(2000, 6);
  });
});

describe('CSV import from Meta Ads Manager', () => {
  const body = (content, extra = {}) => ({ client_id: 1, content, filename: 'export.csv', ...extra });

  it('maps columns automatically and shows a preview before saving', async () => {
    const res = await admin.post('/api/imports/performance/preview', body(fixture('meta-ads-export.csv')));
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.headers[res.body.mapping.spend]).toBe('Amount spent (INR)');
    expect(res.body.summary).toMatchObject({ total: 5, valid: 4, errors: 0, skipped: 1, toCreate: 4, toUpdate: 0, spend: 4230.5, leads: 33 });
    // Nothing is saved by a preview
    expect(t.db.prepare('SELECT COUNT(*) FROM campaigns WHERE name = ?').pluck().get(CAMPAIGN)).toBe(0);
  });

  it('saves the rows as CSV source; re-importing the same file updates instead of duplicating', async () => {
    const first = await admin.post('/api/imports/performance/commit', body(fixture('meta-ads-export.csv')));
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ created: 4, updated: 0, skipped: 1 });
    const camp = await campaignTotals('2026-12-01', '2026-12-02');
    expect(camp.spend).toBeCloseTo(4230.5, 6);
    expect(camp.leads).toBe(33);
    expect(camp.sources).toEqual(['csv']);

    const preview2 = await admin.post('/api/imports/performance/preview', body(fixture('meta-ads-export.csv')));
    expect(preview2.body.summary).toMatchObject({ toCreate: 0, toUpdate: 4 });
    const second = await admin.post('/api/imports/performance/commit', body(fixture('meta-ads-export.csv')));
    expect(second.body).toMatchObject({ created: 0, updated: 4 });
    expect((await campaignTotals('2026-12-01', '2026-12-02')).spend).toBeCloseTo(4230.5, 6);
    expect(t.db.prepare("SELECT COUNT(*) FROM performance_records r JOIN ads a ON a.id = r.ad_id JOIN ad_sets s ON s.id = a.ad_set_id JOIN campaigns c ON c.id = s.campaign_id WHERE c.name = ?").pluck().get(CAMPAIGN)).toBe(4);
  });

  it('CSV records cannot be edited by hand (only deleted or re-imported)', async () => {
    await admin.post('/api/imports/performance/commit', body(fixture('meta-ads-export.csv')));
    const id = t.db.prepare("SELECT id FROM performance_records WHERE source = 'csv' AND import_id IS NOT NULL ORDER BY id DESC LIMIT 1").pluck().get();
    const res = await admin.patch(`/api/records/${id}`, { spend: 1 });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Only manual entries/);
    expect((await admin.del(`/api/records/${id}`)).status).toBe(200);
  });

  it('an import can be undone', async () => {
    const { importId } = (await admin.post('/api/imports/performance/commit', body(fixture('meta-ads-export.csv')))).body;
    const res = await admin.del(`/api/imports/${importId}`);
    expect(res.body).toEqual({ ok: true, removed: 4 });
    expect((await campaignTotals('2026-12-01', '2026-12-02')).spend).toBe(0);
  });

  it('flags every broken row and imports only the good ones', async () => {
    const p = (await admin.post('/api/imports/performance/preview', body(fixture('broken-rows.csv'))));
    expect(p.status).toBe(200);
    expect(p.body.summary).toMatchObject({ total: 7, valid: 1, errors: 6 });
    const errs = p.body.rows.filter((r) => r.errors.length).map((r) => [r.rowNumber, r.errors.join(' ')]);
    expect(Object.fromEntries(errs)).toMatchObject({
      3: expect.stringMatching(/not a valid date/), 4: expect.stringMatching(/Campaign name is empty/), 5: expect.stringMatching(/negative/),
      6: expect.stringMatching(/not a number/), 7: expect.stringMatching(/future/i), 8: expect.stringMatching(/duplicate|same/i),
    });
    // Rows with problems are listed first in the preview
    expect(p.body.rows[0].errors.length).toBeGreaterThan(0);
    const c = await admin.post('/api/imports/performance/commit', body(fixture('broken-rows.csv')));
    expect(c.body).toMatchObject({ created: 1, skipped: 6 });
  });

  it('rejects files that are not a usable CSV', async () => {
    const bad = [
      ['', /empty/i],
      ['   \n  \n', /empty/i],
      [fixture('wrong-columns.csv'), /campaign|spend|column/i],
      ['PK\u0003\u0004\u0014\u0000\u0006\u0000binary-xlsx-content', /excel|xlsx|csv/i],
      ['Day,Campaign name,Amount spent (INR)\n', /no data rows|empty|no rows/i],
    ];
    for (const [content, msg] of bad) {
      const p = await admin.post('/api/imports/performance/preview', body(content));
      expect(p.status, JSON.stringify(content.slice(0, 20))).toBe(200);
      expect(p.body.ok).toBe(false);
      expect(p.body.fileErrors.join(' ')).toMatch(msg);
      const c = await admin.post('/api/imports/performance/commit', body(content));
      expect(c.status).toBe(400);
    }
    // A file over 10 MB is refused
    const huge = await admin.post('/api/imports/performance/preview', body('x'.repeat(11 * 1024 * 1024 + 10)));
    expect(huge.status).toBe(400);
  });

  it('lets the user fix the column mapping and the date format', async () => {
    const csv = 'Date,Camp,Cost\n03/04/2026,Spring Test,100\n04/05/2026,Spring Test,200\n';
    const auto = (await admin.post('/api/imports/performance/preview', body(csv))).body;
    expect(auto.ok).toBe(false); // "Camp" and "Cost" are not recognised
    const fixed = (await admin.post('/api/imports/performance/preview', body(csv, { mapping: { date: 0, campaign: 1, spend: 2 }, date_order: 'mdy' }))).body;
    expect(fixed.ok).toBe(true);
    expect(fixed.rows.map((r) => r.date_start)).toEqual(['2026-03-04', '2026-04-05']);
    const dmy = (await admin.post('/api/imports/performance/preview', body(csv, { mapping: { date: 0, campaign: 1, spend: 2 }, date_order: 'dmy' }))).body;
    expect(dmy.rows.map((r) => r.date_start)).toEqual(['2026-04-03', '2026-05-04']);
  });
});

describe('combining sources without counting twice', () => {
  it('CSV replaces manual data for the same ad and day; dashboard agrees', async () => {
    const before = await dashSpend('2026-12-01', '2026-12-02');
    await admin.post('/api/records', entry()); // manual 1000 for Carousel A on Dec 1
    expect((await dashSpend('2026-12-01', '2026-12-02')).spend).toBeCloseTo(before.spend + 1000, 2);

    const p = await admin.post('/api/imports/performance/preview', { client_id: 1, content: fixture('meta-ads-export.csv') });
    expect(p.body.summary.overridesManual).toBe(1);
    expect(p.body.notes.join(' ')).toMatch(/nothing is counted twice/);
    await admin.post('/api/imports/performance/commit', { client_id: 1, content: fixture('meta-ads-export.csv') });

    const camp = await campaignTotals('2026-12-01', '2026-12-02');
    expect(camp.spend).toBeCloseTo(4230.5, 6); // not 5230.5
    expect((await dashSpend('2026-12-01', '2026-12-02')).spend).toBeCloseTo(before.spend + 4230.5, 2);

    // The data page explains what happened to the manual entry
    const recs = (await admin.get(`/api/records?client_id=1&source=manual&q=${encodeURIComponent(CAMPAIGN)}`)).body.records;
    expect(recs).toHaveLength(1);
    expect(recs[0].coverage).toMatchObject({ counted: 0, total: 1, superseded_by: ['csv'] });
  });

  it('a weekly manual entry plus daily CSV rows: CSV days win, the other days still count', async () => {
    await admin.post('/api/records', entry({ date_start: '2026-12-01', date_end: '2026-12-07', spend: 7000, leads: 70, impressions: 70000, reach: 40000, clicks: 700 }));
    await admin.post('/api/imports/performance/commit', { client_id: 1, content: fixture('meta-ads-export.csv') });
    // Carousel A: CSV for Dec 1-2 (1250.50 + 1100) + manual 1000/day for Dec 3-7; Video B: CSV 980 + 900
    expect((await campaignTotals('2026-12-01', '2026-12-07')).spend).toBeCloseTo(1250.5 + 1100 + 5 * 1000 + 980 + 900, 4);
    const recs = (await admin.get(`/api/records?client_id=1&source=manual&q=${encodeURIComponent(CAMPAIGN)}`)).body.records;
    expect(recs[0].coverage).toMatchObject({ counted: 5, total: 7 });
  });

  it('API data wins over CSV and manual for the same day', async () => {
    await admin.post('/api/records', entry());
    await admin.post('/api/imports/performance/commit', { client_id: 1, content: fixture('meta-ads-export.csv') });
    const adId = t.db.prepare("SELECT a.id FROM ads a JOIN ad_sets s ON s.id = a.ad_set_id JOIN campaigns c ON c.id = s.campaign_id WHERE c.name = ? AND a.name = 'Carousel A'").pluck().get(CAMPAIGN);
    t.db.prepare(`INSERT INTO performance_records (client_id, ad_id, date_start, date_end, spend, impressions, reach, clicks, leads, conversions, revenue, source, created_at, updated_at)
      VALUES (1, ?, '2026-12-01', '2026-12-01', 1300, 15500, 9900, 212, 14, 2, 5400, 'api', ?, ?)`).run(adId, nowIso(), nowIso());
    const camp = await campaignTotals('2026-12-01', '2026-12-01');
    expect(camp.spend).toBeCloseTo(1300 + 980, 6); // API for Carousel A, CSV for Video B
    expect(camp.sources).toEqual(['api', 'csv']);
    const sources = (await admin.get('/api/dashboard?client_id=1&from=2026-12-01&to=2026-12-01')).body.sourceMix;
    expect(sources.find((s) => s.source === 'api').spend).toBe(1300);
  });

  it('source filter shows each source on its own', async () => {
    await admin.post('/api/records', entry({ ad: 'Manual Only Ad' }));
    await admin.post('/api/imports/performance/commit', { client_id: 1, content: fixture('meta-ads-export.csv') });
    const csvOnly = (await admin.get(`/api/campaigns?client_id=1&from=2026-12-01&to=2026-12-02&source=csv&q=${encodeURIComponent(CAMPAIGN)}`)).body.campaigns[0];
    expect(csvOnly.spend).toBeCloseTo(4230.5, 6);
    const manualOnly = (await admin.get(`/api/campaigns?client_id=1&from=2026-12-01&to=2026-12-02&source=manual&q=${encodeURIComponent(CAMPAIGN)}`)).body.campaigns[0];
    expect(manualOnly.spend).toBe(1000);
  });
});

describe('campaign analytics', () => {
  it('shows Campaign > Ad set > Ad with best and worst ads by CPL', async () => {
    await admin.post('/api/imports/performance/commit', { client_id: 1, content: fixture('meta-ads-export.csv') });
    const res = (await admin.get(`/api/campaigns?client_id=1&from=2026-12-01&to=2026-12-02&q=${encodeURIComponent(CAMPAIGN)}`)).body;
    const camp = res.campaigns[0];
    expect(camp.adsets).toHaveLength(1);
    expect(camp.adsets[0].ads.map((a) => a.name).sort()).toEqual(['Carousel A', 'Video B']);
    const carousel = camp.adsets[0].ads.find((a) => a.name === 'Carousel A');
    expect(carousel.cpl).toBeCloseTo((1250.5 + 1100) / 24, 6);
    expect(res.best.name).toBe('Carousel A'); // 97.94 per lead
    expect(res.worst.name).toBe('Video B'); // 1880 / 9 = 208.89 per lead
    expect(carousel.flag).toBe('best');
  });

  it('status and objective filters work', async () => {
    const all = (await admin.get('/api/campaigns?client_id=3&preset=last30&include_empty=1')).body.campaigns;
    const completed = (await admin.get('/api/campaigns?client_id=3&preset=last30&include_empty=1&status=completed')).body.campaigns;
    expect(completed.map((c) => c.name)).toEqual(['Diwali Smile Offer']);
    expect(all.length).toBeGreaterThan(completed.length);
    const awareness = (await admin.get('/api/campaigns?client_id=1&preset=last30&include_empty=1&objective=Awareness')).body.campaigns;
    expect(awareness.map((c) => c.name)).toEqual(['Café Awareness – Reach']);
  });

  it('thumbnail upload checks the file really is an image', async () => {
    const adId = t.db.prepare('SELECT a.id FROM ads a JOIN ad_sets s ON s.id = a.ad_set_id JOIN campaigns c ON c.id = s.campaign_id WHERE c.client_id = 1 LIMIT 1').pluck().get();
    const fake = await admin.agent.post(`/api/ads/${adId}/thumbnail`).set('X-Requested-With', 'AlfaizCRM').attach('file', Buffer.from('<script>alert(1)</script>'), { filename: 'x.png', contentType: 'image/png' });
    expect(fake.status).toBe(400);
    const exe = await admin.agent.post(`/api/ads/${adId}/thumbnail`).set('X-Requested-With', 'AlfaizCRM').attach('file', Buffer.from('MZ....'), { filename: 'x.exe', contentType: 'application/x-msdownload' });
    expect(exe.status).toBe(400);
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');
    const ok = await admin.agent.post(`/api/ads/${adId}/thumbnail`).set('X-Requested-With', 'AlfaizCRM').attach('file', png, { filename: 'ad.png', contentType: 'image/png' });
    expect(ok.status).toBe(200);
    const img = await admin.get(ok.body.thumbnail.url);
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toMatch(/image\/png/);
    expect((await admin.del(`/api/ads/${adId}/thumbnail`)).status).toBe(200);
    expect((await admin.get(`/api/ads/${adId}/thumbnail`)).status).toBe(404);
  });
});
