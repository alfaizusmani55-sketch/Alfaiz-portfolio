import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireStaff } from '../lib/auth.js';
import { validate, HttpError, intParam } from '../lib/http.js';
import { resolveClientIds, assertClientAccess, assertClientWrite } from '../lib/access.js';
import { leadConversionByCampaign } from '../lib/analytics.js';
import { parseRange, rangeToInstants } from '../lib/context.js';
import { nameKey } from '../lib/entities.js';
import { STAGES, STAGE_LABELS, fmtDateTime } from '../../shared/format.js';
import { addDays, zonedStartOfDay } from '../../shared/dates.js';
import { nowIso } from '../db/index.js';

const STAGE_IDS = STAGES.map((s) => s.id);
const isoInstant = z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'must be a valid date and time');

const leadSchema = z.object({
  client_id: z.coerce.number().int().positive('is required'),
  name: z.string().trim().max(160).optional().nullable(),
  phone: z.string().trim().max(40).optional().nullable(),
  email: z.union([z.email('must be a valid email'), z.literal('')]).optional().nullable(),
  campaign_id: z.coerce.number().int().positive().optional().nullable(),
  campaign_name: z.string().trim().max(200).optional().nullable(),
  ad_id: z.coerce.number().int().positive().optional().nullable(),
  ad_name: z.string().trim().max(200).optional().nullable(),
  form_answers: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
  stage: z.enum(STAGE_IDS).optional(),
  assigned_to: z.coerce.number().int().positive().optional().nullable(),
  follow_up_at: isoInstant.optional().nullable(),
  deal_value: z.coerce.number().min(0).max(1e11).optional().nullable(),
  created_at: isoInstant.optional(),
  note: z.string().trim().max(4000).optional(),
});

const LEAD_SELECT = `
  SELECT l.*, c.business_name AS client_name, u.name AS assignee_name, p.name AS campaign_label, a.name AS ad_label,
    (SELECT COUNT(*) FROM lead_notes n WHERE n.lead_id = l.id AND n.kind = 'note') AS notes_count
  FROM leads l JOIN clients c ON c.id = l.client_id LEFT JOIN users u ON u.id = l.assigned_to
  LEFT JOIN campaigns p ON p.id = l.campaign_id LEFT JOIN ads a ON a.id = l.ad_id`;

function present(l) {
  if (!l) return null;
  let answers = {};
  try { answers = JSON.parse(l.form_answers || '{}'); } catch { /* keep empty */ }
  return {
    ...l,
    form_answers: answers,
    campaign: l.campaign_label || l.campaign_name || null,
    ad: l.ad_label || l.ad_name || null,
  };
}

export default function leadRoutes(ctx) {
  const { db } = ctx;
  const r = Router();

  function getLead(id, user) {
    const l = db.prepare(`${LEAD_SELECT} WHERE l.id = ?`).get(id);
    if (!l) throw new HttpError(404, 'Lead not found');
    assertClientAccess(db, user, l.client_id);
    return l;
  }

  /** Staff who may be assigned leads of a client: admins + team members assigned to that client. */
  function assignees(clientId) {
    return db.prepare(`SELECT id, name, role FROM users WHERE active = 1 AND (role = 'admin' OR (role = 'team' AND id IN (SELECT user_id FROM client_assignments WHERE client_id = ?))) ORDER BY name`).all(clientId);
  }

  function checkAssignee(clientId, userId) {
    if (!userId) return;
    if (!assignees(clientId).some((u) => u.id === userId)) throw new HttpError(400, 'That team member does not work on this client.');
  }

  function resolveCampaign(clientId, body) {
    let campaignId = body.campaign_id || null;
    let adId = body.ad_id || null;
    if (campaignId && !db.prepare('SELECT 1 FROM campaigns WHERE id = ? AND client_id = ?').get(campaignId, clientId)) throw new HttpError(400, 'Campaign does not belong to this client.');
    if (!campaignId && body.campaign_name) campaignId = db.prepare('SELECT id FROM campaigns WHERE client_id = ? AND name_key = ?').pluck().get(clientId, nameKey(body.campaign_name)) || null;
    if (adId && !db.prepare('SELECT 1 FROM ads a JOIN ad_sets s ON s.id = a.ad_set_id JOIN campaigns c ON c.id = s.campaign_id WHERE a.id = ? AND c.client_id = ?').get(adId, clientId)) throw new HttpError(400, 'Ad does not belong to this client.');
    if (!adId && campaignId && body.ad_name) adId = db.prepare('SELECT a.id FROM ads a JOIN ad_sets s ON s.id = a.ad_set_id WHERE s.campaign_id = ? AND a.name_key = ? LIMIT 1').pluck().get(campaignId, nameKey(body.ad_name)) || null;
    return { campaignId, adId };
  }

  function addNote(leadId, userId, body, kind = 'note') {
    db.prepare('INSERT INTO lead_notes (lead_id, user_id, body, kind, created_at) VALUES (?, ?, ?, ?, ?)').run(leadId, userId, body, kind, nowIso());
  }

  /** Builds WHERE for list + board. */
  function buildFilter(req) {
    const clientIds = resolveClientIds(db, req.user, req.query.client_id, { includeArchived: Boolean(req.query.client_id) });
    const where = [`l.client_id IN (${clientIds.length ? clientIds.map(() => '?').join(',') : 'NULL'})`];
    const params = [...clientIds];
    const tz = ctx.tz();
    if (req.query.from || req.query.to || req.query.preset) {
      const { fromIso, toIso } = rangeToInstants(parseRange(req.query, ctx.today()), tz);
      where.push('l.created_at >= ? AND l.created_at < ?');
      params.push(fromIso, toIso);
    }
    if (STAGE_IDS.includes(req.query.stage)) { where.push('l.stage = ?'); params.push(req.query.stage); }
    if (req.query.source === 'demo') where.push('l.is_demo = 1');
    else if (['manual', 'csv', 'api'].includes(req.query.source)) { where.push('l.source = ? AND l.is_demo = 0'); params.push(req.query.source); }
    if (req.query.campaign_id) { where.push('l.campaign_id = ?'); params.push(Number(req.query.campaign_id)); }
    if (req.query.assigned_to === 'me') { where.push('l.assigned_to = ?'); params.push(req.user.id); } else if (req.query.assigned_to === 'none') { where.push('l.assigned_to IS NULL'); } else if (req.query.assigned_to) { where.push('l.assigned_to = ?'); params.push(Number(req.query.assigned_to)); }
    if (req.query.q) {
      where.push('(l.name LIKE ? OR l.phone LIKE ? OR l.email LIKE ? OR l.campaign_name LIKE ? OR p.name LIKE ?)');
      const q = `%${req.query.q}%`;
      params.push(q, q, q, q, q);
    }
    if (req.query.follow_up === 'due') {
      where.push("l.follow_up_at IS NOT NULL AND l.follow_up_at < ? AND l.stage NOT IN ('converted','lost')");
      params.push(zonedStartOfDay(addDays(ctx.today(), 1), tz));
    }
    return { where: where.join(' AND '), params };
  }

  r.get('/leads', requireAuth, (req, res) => {
    const { where, params } = buildFilter(req);
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 50));
    const page = Math.max(1, Number(req.query.page) || 1);
    const sortMap = { newest: 'l.created_at DESC', oldest: 'l.created_at ASC', name: 'l.name COLLATE NOCASE ASC', follow_up: 'l.follow_up_at IS NULL, l.follow_up_at ASC' };
    const order = sortMap[req.query.sort] || sortMap.newest;
    const base = `FROM leads l LEFT JOIN campaigns p ON p.id = l.campaign_id WHERE ${where}`;
    const total = db.prepare(`SELECT COUNT(*) ${base}`).pluck().get(...params);
    const stageCounts = Object.fromEntries(STAGE_IDS.map((s) => [s, 0]));
    for (const row of db.prepare(`SELECT l.stage, COUNT(*) AS n ${base} GROUP BY l.stage`).all(...params)) stageCounts[row.stage] = row.n;
    const rows = db.prepare(`${LEAD_SELECT} WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...params, limit, (page - 1) * limit);
    res.json({ leads: rows.map(present), total, page, pages: Math.max(1, Math.ceil(total / limit)), stageCounts });
  });

  r.get('/leads/board', requireAuth, (req, res) => {
    const { where, params } = buildFilter(req);
    const perStage = Math.min(200, Number(req.query.per_stage) || 60);
    const columns = STAGES.map((s) => {
      const total = db.prepare(`SELECT COUNT(*) FROM leads l LEFT JOIN campaigns p ON p.id = l.campaign_id WHERE ${where} AND l.stage = ?`).pluck().get(...params, s.id);
      const leads = db.prepare(`${LEAD_SELECT} WHERE ${where} AND l.stage = ? ORDER BY l.position ASC, l.created_at DESC LIMIT ?`).all(...params, s.id, perStage).map(present);
      return { ...s, total, leads };
    });
    res.json({ columns });
  });

  r.get('/leads/conversion', requireAuth, (req, res) => {
    const range = parseRange(req.query, ctx.today(), 'last30');
    const clientIds = resolveClientIds(db, req.user, req.query.client_id, { includeArchived: Boolean(req.query.client_id) });
    const { fromIso, toIso } = rangeToInstants(range, ctx.tz());
    res.json({ range, campaigns: leadConversionByCampaign(db, clientIds, fromIso, toIso) });
  });

  r.get('/leads/assignees', requireStaff, (req, res) => {
    const c = assertClientAccess(db, req.user, req.query.client_id);
    res.json({ users: assignees(c.id) });
  });

  r.get('/leads/export.csv', requireAuth, (req, res) => {
    const { where, params } = buildFilter(req);
    const rows = db.prepare(`${LEAD_SELECT} WHERE ${where} ORDER BY l.created_at DESC LIMIT 20000`).all(...params).map(present);
    const esc = (v) => {
      let s = String(v ?? '');
      // Stop spreadsheet apps from running cell text as a formula (phone numbers like +91... stay as they are)
      if (/^[=@\t\r]/.test(s) || /^[+-][^\d\s]/.test(s)) s = `'${s}`;
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const header = ['Created', 'Client', 'Name', 'Phone', 'Email', 'Campaign', 'Ad', 'Stage', 'Assigned to', 'Follow-up', 'Source', 'Form answers'];
    const lines = [header.join(',')];
    for (const l of rows) {
      lines.push([l.created_at, l.client_name, l.name, l.phone, l.email, l.campaign, l.ad, STAGE_LABELS[l.stage], l.assignee_name, l.follow_up_at, l.is_demo ? 'demo' : l.source,
        Object.entries(l.form_answers).map(([k, v]) => `${k}: ${v}`).join(' | ')].map(esc).join(','));
    }
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', 'attachment; filename="alfaiz-leads.csv"');
    res.send('\uFEFF' + lines.join('\n'));
  });

  r.post('/leads', requireStaff, (req, res) => {
    const body = validate(leadSchema, req.body);
    assertClientWrite(db, req.user, body.client_id);
    if (!body.name && !body.phone && !body.email) throw new HttpError(400, 'Enter at least a name, phone number or email.');
    checkAssignee(body.client_id, body.assigned_to);
    const { campaignId, adId } = resolveCampaign(body.client_id, body);
    const now = nowIso();
    const created = body.created_at ? new Date(body.created_at).toISOString() : ctx.now().toISOString();
    if (created > new Date(ctx.now().getTime() + 3600000).toISOString()) throw new HttpError(400, 'The lead date cannot be in the future.');
    const stage = body.stage || 'new';
    const minPos = db.prepare('SELECT MIN(position) FROM leads WHERE client_id = ? AND stage = ?').pluck().get(body.client_id, stage);
    const id = db.transaction(() => {
      const out = db.prepare(`INSERT INTO leads (client_id, campaign_id, ad_id, campaign_name, ad_name, name, phone, email, form_answers, stage, position, assigned_to,
        follow_up_at, deal_value, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, ?)`).run(
        body.client_id, campaignId, adId, body.campaign_name || null, body.ad_name || null, body.name || null, body.phone || null, body.email || null,
        JSON.stringify(body.form_answers || {}), stage, (minPos ?? 0) - 1, body.assigned_to || null,
        body.follow_up_at ? new Date(body.follow_up_at).toISOString() : null, body.deal_value ?? null, created, now,
      );
      const leadId = Number(out.lastInsertRowid);
      addNote(leadId, req.user.id, `Lead added manually by ${req.user.name}`, 'system');
      if (body.note) addNote(leadId, req.user.id, body.note);
      return leadId;
    })();
    res.status(201).json({ lead: present(db.prepare(`${LEAD_SELECT} WHERE l.id = ?`).get(id)) });
  });

  r.get('/leads/:id', requireAuth, (req, res) => {
    const l = getLead(intParam(req.params.id), req.user);
    // Notes are internal to the agency: client logins see the lead but not the notes
    const notes = req.user.role === 'client' ? [] : db.prepare('SELECT n.*, u.name AS author FROM lead_notes n LEFT JOIN users u ON u.id = n.user_id WHERE n.lead_id = ? ORDER BY n.created_at DESC, n.id DESC').all(l.id);
    res.json({ lead: present(l), notes });
  });

  r.patch('/leads/:id', requireStaff, (req, res) => {
    const l = getLead(intParam(req.params.id), req.user);
    assertClientWrite(db, req.user, l.client_id);
    const body = validate(leadSchema.partial().omit({ client_id: true, note: true }), req.body);
    if (body.assigned_to !== undefined) checkAssignee(l.client_id, body.assigned_to);
    const next = {
      name: body.name !== undefined ? body.name || null : l.name,
      phone: body.phone !== undefined ? body.phone || null : l.phone,
      email: body.email !== undefined ? body.email || null : l.email,
      stage: body.stage || l.stage,
      assigned_to: body.assigned_to !== undefined ? body.assigned_to || null : l.assigned_to,
      follow_up_at: body.follow_up_at !== undefined ? (body.follow_up_at ? new Date(body.follow_up_at).toISOString() : null) : l.follow_up_at,
      deal_value: body.deal_value !== undefined ? body.deal_value : l.deal_value,
      form_answers: body.form_answers !== undefined ? JSON.stringify(body.form_answers) : l.form_answers,
      campaign_id: l.campaign_id, ad_id: l.ad_id, campaign_name: l.campaign_name, ad_name: l.ad_name,
    };
    if (!next.name && !next.phone && !next.email) throw new HttpError(400, 'A lead needs at least a name, phone number or email.');
    if (body.campaign_id !== undefined || body.campaign_name !== undefined || body.ad_id !== undefined || body.ad_name !== undefined) {
      const resolved = resolveCampaign(l.client_id, { ...body, campaign_name: body.campaign_name ?? l.campaign_name, ad_name: body.ad_name ?? l.ad_name });
      next.campaign_id = resolved.campaignId;
      next.ad_id = resolved.adId;
      next.campaign_name = body.campaign_name !== undefined ? body.campaign_name || null : l.campaign_name;
      next.ad_name = body.ad_name !== undefined ? body.ad_name || null : l.ad_name;
    }
    db.transaction(() => {
      db.prepare(`UPDATE leads SET name = ?, phone = ?, email = ?, stage = ?, assigned_to = ?, follow_up_at = ?, deal_value = ?, form_answers = ?,
        campaign_id = ?, ad_id = ?, campaign_name = ?, ad_name = ?, updated_at = ? WHERE id = ?`).run(
        next.name, next.phone, next.email, next.stage, next.assigned_to, next.follow_up_at, next.deal_value, next.form_answers,
        next.campaign_id, next.ad_id, next.campaign_name, next.ad_name, nowIso(), l.id,
      );
      if (next.stage !== l.stage) addNote(l.id, req.user.id, `Stage changed from ${STAGE_LABELS[l.stage]} to ${STAGE_LABELS[next.stage]} by ${req.user.name}`, 'system');
      if (next.assigned_to !== l.assigned_to) {
        const who = next.assigned_to ? db.prepare('SELECT name FROM users WHERE id = ?').pluck().get(next.assigned_to) : 'nobody';
        addNote(l.id, req.user.id, `Assigned to ${who} by ${req.user.name}`, 'system');
      }
      if (next.follow_up_at !== l.follow_up_at && next.follow_up_at) addNote(l.id, req.user.id, `Follow-up set for ${fmtDateTime(next.follow_up_at, ctx.tz())} by ${req.user.name}`, 'system');
    })();
    res.json({ lead: present(db.prepare(`${LEAD_SELECT} WHERE l.id = ?`).get(l.id)) });
  });

  // Drag and drop on the board: move to a stage, optionally before another card
  r.post('/leads/:id/move', requireStaff, (req, res) => {
    const l = getLead(intParam(req.params.id), req.user);
    assertClientWrite(db, req.user, l.client_id);
    const { stage, before_id: beforeId } = validate(z.object({ stage: z.enum(STAGE_IDS), before_id: z.coerce.number().int().positive().optional().nullable() }), req.body);
    let position;
    if (beforeId) {
      const before = db.prepare('SELECT position, stage, client_id FROM leads WHERE id = ?').get(beforeId);
      if (!before || before.stage !== stage) position = null;
      else {
        const prev = db.prepare('SELECT MAX(position) FROM leads WHERE stage = ? AND position < ? AND id <> ?').pluck().get(stage, before.position, l.id);
        position = prev === null ? before.position - 1 : (prev + before.position) / 2;
      }
    }
    if (position === undefined || position === null) {
      const max = db.prepare('SELECT MIN(position) FROM leads WHERE stage = ? AND id <> ?').pluck().get(stage, l.id);
      position = (max ?? 0) - 1; // top of the column
    }
    db.transaction(() => {
      db.prepare('UPDATE leads SET stage = ?, position = ?, updated_at = ? WHERE id = ?').run(stage, position, nowIso(), l.id);
      if (stage !== l.stage) addNote(l.id, req.user.id, `Stage changed from ${STAGE_LABELS[l.stage]} to ${STAGE_LABELS[stage]} by ${req.user.name}`, 'system');
    })();
    res.json({ lead: present(db.prepare(`${LEAD_SELECT} WHERE l.id = ?`).get(l.id)) });
  });

  r.delete('/leads/:id', requireStaff, (req, res) => {
    const l = getLead(intParam(req.params.id), req.user);
    assertClientWrite(db, req.user, l.client_id);
    db.prepare('DELETE FROM leads WHERE id = ?').run(l.id);
    res.json({ ok: true });
  });

  r.post('/leads/:id/notes', requireStaff, (req, res) => {
    const l = getLead(intParam(req.params.id), req.user);
    assertClientWrite(db, req.user, l.client_id);
    const { body } = validate(z.object({ body: z.string().trim().min(1, 'cannot be empty').max(4000) }), req.body);
    addNote(l.id, req.user.id, body);
    const notes = db.prepare('SELECT n.*, u.name AS author FROM lead_notes n LEFT JOIN users u ON u.id = n.user_id WHERE n.lead_id = ? ORDER BY n.created_at DESC, n.id DESC').all(l.id);
    res.status(201).json({ notes });
  });

  r.delete('/leads/:id/notes/:noteId', requireStaff, (req, res) => {
    const l = getLead(intParam(req.params.id), req.user);
    const note = db.prepare('SELECT * FROM lead_notes WHERE id = ? AND lead_id = ?').get(intParam(req.params.noteId), l.id);
    if (!note) throw new HttpError(404, 'Note not found');
    if (note.kind === 'system') throw new HttpError(400, 'History entries cannot be deleted.');
    if (req.user.role !== 'admin' && note.user_id !== req.user.id) throw new HttpError(403, 'You can only delete your own notes.');
    db.prepare('DELETE FROM lead_notes WHERE id = ?').run(note.id);
    res.json({ ok: true });
  });

  return r;
}

