// The built-in demo Meta: stable numbers, no future data, leads that match the ad results, real-looking errors.
import { describe, it, expect } from 'vitest';
import { createDemoFetch } from '../../server/lib/metaDemo.js';
import { mapInsightRow } from '../../server/lib/meta.js';

const B = 'https://graph.facebook.com/v23.0';
const at = (iso) => createDemoFetch({ now: () => new Date(iso) });
async function getAll(f, path, q, token = 'demo-user-token') {
  let url = `${B}/${path}?${new URLSearchParams({ access_token: token, ...q })}`;
  const out = [];
  while (url) { const j = await (await f(url)).json(); if (j.error) return j; out.push(...j.data); url = j.paging?.next; }
  return out;
}
const range = (since, until) => ({ time_range: JSON.stringify({ since, until }), limit: '1000' });

describe('demo Meta', () => {
  it('gives the same numbers every time, and paging returns every row once', async () => {
    const f = at('2026-12-18T06:30:00Z');
    const a = await getAll(f, 'act_demo101/insights', range('2026-12-01', '2026-12-10'));
    const b = await getAll(f, 'act_demo101/insights', range('2026-12-01', '2026-12-10'));
    expect(a).toEqual(b);
    const paged = await getAll(f, 'act_demo101/insights', { ...range('2026-12-01', '2026-12-10'), limit: '7' });
    expect(paged).toEqual(a);
  });

  it('never reports days in the future, and today grows during the day', async () => {
    const noon = await getAll(at('2026-12-18T06:30:00Z'), 'act_demo101/insights', range('2026-12-17', '2026-12-25'));
    expect(Math.max(...noon.map((r) => r.date_start).map((d) => Number(d.replace(/-/g, ''))))).toBe(20261218);
    const spend = (rows) => rows.filter((r) => r.date_start === '2026-12-18').reduce((s, r) => s + Number(r.spend), 0);
    const night = await getAll(at('2026-12-18T17:30:00Z'), 'act_demo101/insights', range('2026-12-18', '2026-12-18'));
    expect(spend(night)).toBeGreaterThan(spend(noon));
    // Past days do not change
    const y = (rows) => rows.filter((r) => r.date_start === '2026-12-17');
    expect(y(await getAll(at('2026-12-18T17:30:00Z'), 'act_demo101/insights', range('2026-12-17', '2026-12-17')))).toEqual(y(noon));
  });

  it('lists exactly as many form leads as the ad results report, and counts overlapping lead actions once', async () => {
    const f = at('2026-12-18T06:30:00Z');
    const rows = (await getAll(f, 'act_demo103/insights', range('2026-12-01', '2026-12-18'))).map(mapInsightRow);
    const insightLeads = rows.reduce((s, r) => s + r.leads, 0);
    const since = Math.floor(Date.parse('2026-11-30T18:30:00Z') / 1000);
    const leads = await getAll(f, 'demo-form-103/leads', { filtering: JSON.stringify([{ field: 'time_created', operator: 'GREATER_THAN', value: since }]), limit: '100' }, 'demo-page-token-103');
    expect(leads.length).toBe(insightLeads);
    expect(new Set(leads.map((l) => l.id)).size).toBe(leads.length);
    expect(leads.every((l) => Date.parse(l.created_time) <= Date.parse('2026-12-18T06:30:00Z'))).toBe(true);
    // A lead can be fetched again by its id (as the webhook flow does)
    const one = await (await f(`${B}/${leads[0].id}?access_token=demo-page-token-103`)).json();
    expect(one).toEqual(leads[0]);
  });

  it('answers with Meta-style errors for wrong tokens and unknown accounts', async () => {
    const f = at('2026-12-18T06:30:00Z');
    expect((await getAll(f, 'me', {}, 'nope')).error?.code ?? (await (await f(`${B}/me?access_token=nope`)).json()).error.code).toBe(190);
    expect((await (await f(`${B}/act_demo999/insights?access_token=demo-user-token`)).json()).error.code).toBe(100);
    expect((await (await f(`${B}/demo-form-101/leads?access_token=demo-user-token`)).json()).error.code).toBe(190); // needs the Page token
  });
});
