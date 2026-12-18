// Campaign > Ad set > Ad records, found or created by name.
import { nowIso } from '../db/index.js';

export const DEFAULT_ADSET = '(No ad set)';
export const DEFAULT_AD = '(No ad name)';

export function nameKey(s) {
  return String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function cleanName(s) {
  return String(s ?? '').trim().replace(/\s+/g, ' ');
}

export function normalizeStatus(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (!s) return null;
  if (/(complete|ended|archiv|deleted)/.test(s)) return 'completed';
  if (/(pause|inactive|off|not.?deliver|stopped)/.test(s)) return 'paused';
  if (/(active|on|deliver|running|learning)/.test(s)) return 'active';
  return null;
}

/** Finds (or creates) the campaign, ad set and ad for a client. Returns their ids. */
export function ensureAd(db, clientId, { campaign, adset, ad, objective, status, campaignMetaId, adsetMetaId, adMetaId }) {
  const now = nowIso();
  const campName = cleanName(campaign);
  if (!campName) throw new Error('Campaign name is required');
  const setName = cleanName(adset) || DEFAULT_ADSET;
  const adName = cleanName(ad) || DEFAULT_AD;
  const st = normalizeStatus(status);

  let c = db.prepare('SELECT id, objective, status FROM campaigns WHERE client_id = ? AND name_key = ?').get(clientId, nameKey(campName));
  if (!c) {
    const r = db.prepare('INSERT INTO campaigns (client_id, name, name_key, objective, status, meta_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(clientId, campName, nameKey(campName), cleanName(objective) || null, st || 'active', campaignMetaId || null, now);
    c = { id: Number(r.lastInsertRowid) };
  } else {
    if (objective && cleanName(objective) !== c.objective) db.prepare('UPDATE campaigns SET objective = ? WHERE id = ?').run(cleanName(objective), c.id);
    if (st && st !== c.status) db.prepare('UPDATE campaigns SET status = ? WHERE id = ?').run(st, c.id);
    if (campaignMetaId) db.prepare('UPDATE campaigns SET meta_id = ? WHERE id = ? AND meta_id IS NULL').run(campaignMetaId, c.id);
  }

  let s = db.prepare('SELECT id FROM ad_sets WHERE campaign_id = ? AND name_key = ?').get(c.id, nameKey(setName));
  if (!s) {
    const r = db.prepare('INSERT INTO ad_sets (campaign_id, name, name_key, meta_id, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(c.id, setName, nameKey(setName), adsetMetaId || null, now);
    s = { id: Number(r.lastInsertRowid) };
  } else if (adsetMetaId) {
    db.prepare('UPDATE ad_sets SET meta_id = ? WHERE id = ? AND meta_id IS NULL').run(adsetMetaId, s.id);
  }

  let a = db.prepare('SELECT id FROM ads WHERE ad_set_id = ? AND name_key = ?').get(s.id, nameKey(adName));
  if (!a) {
    const r = db.prepare('INSERT INTO ads (ad_set_id, name, name_key, meta_id, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(s.id, adName, nameKey(adName), adMetaId || null, now);
    a = { id: Number(r.lastInsertRowid) };
  } else if (adMetaId) {
    db.prepare('UPDATE ads SET meta_id = ? WHERE id = ? AND meta_id IS NULL').run(adMetaId, a.id);
  }
  return { campaign_id: c.id, ad_set_id: s.id, ad_id: a.id };
}

/** Looks up an existing ad by names without creating anything. */
export function findAd(db, clientId, { campaign, adset, ad }) {
  return db.prepare(`
    SELECT a.id AS ad_id, s.id AS ad_set_id, c.id AS campaign_id FROM campaigns c
    JOIN ad_sets s ON s.campaign_id = c.id JOIN ads a ON a.ad_set_id = s.id
    WHERE c.client_id = ? AND c.name_key = ? AND s.name_key = ? AND a.name_key = ?`)
    .get(clientId, nameKey(campaign), nameKey(cleanName(adset) || DEFAULT_ADSET), nameKey(cleanName(ad) || DEFAULT_AD));
}

/**
 * Removes ads / ad sets / campaigns that no longer have any data, leads, thumbnail or Meta link
 * (e.g. after a typo in a manual entry was corrected).
 */
export function pruneEmptyEntities(db, clientId) {
  db.prepare(`
    DELETE FROM ads WHERE id IN (
      SELECT a.id FROM ads a JOIN ad_sets s ON s.id = a.ad_set_id JOIN campaigns c ON c.id = s.campaign_id
      WHERE c.client_id = ? AND a.meta_id IS NULL AND a.thumbnail_file IS NULL
        AND NOT EXISTS (SELECT 1 FROM performance_records r WHERE r.ad_id = a.id)
        AND NOT EXISTS (SELECT 1 FROM leads l WHERE l.ad_id = a.id))`).run(clientId);
  db.prepare(`
    DELETE FROM ad_sets WHERE id IN (
      SELECT s.id FROM ad_sets s JOIN campaigns c ON c.id = s.campaign_id
      WHERE c.client_id = ? AND s.meta_id IS NULL AND NOT EXISTS (SELECT 1 FROM ads a WHERE a.ad_set_id = s.id))`).run(clientId);
  db.prepare(`
    DELETE FROM campaigns WHERE client_id = ? AND meta_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM ad_sets s WHERE s.campaign_id = campaigns.id)
      AND NOT EXISTS (SELECT 1 FROM leads l WHERE l.campaign_id = campaigns.id)`).run(clientId);
}
