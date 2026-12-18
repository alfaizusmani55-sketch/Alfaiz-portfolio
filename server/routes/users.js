import { Router } from 'express';
import { z } from 'zod';
import { requireAdmin, hashPassword, passwordProblem, publicUser } from '../lib/auth.js';
import { validate, HttpError, intParam } from '../lib/http.js';
import { nowIso } from '../db/index.js';

const userSchema = z.object({
  name: z.string().trim().min(1, 'is required').max(120),
  email: z.email('must be a valid email').max(200),
  role: z.enum(['admin', 'team', 'client']),
  password: z.string().max(200).optional(),
  phone: z.string().trim().max(30).optional().nullable(),
  client_id: z.coerce.number().int().positive().optional().nullable(),
  client_ids: z.array(z.coerce.number().int().positive()).optional(),
  active: z.boolean().optional(),
});

export default function userRoutes(ctx) {
  const { db } = ctx;
  const r = Router();
  r.use('/users', requireAdmin);

  function withAssignments(u) {
    const client_ids = db.prepare('SELECT client_id FROM client_assignments WHERE user_id = ?').pluck().all(u.id);
    const client = u.client_id ? db.prepare('SELECT business_name FROM clients WHERE id = ?').pluck().get(u.client_id) : null;
    return { ...publicUser(u), last_login_at: u.last_login_at, created_at: u.created_at, client_ids, client_name: client };
  }

  function setAssignments(userId, ids) {
    db.prepare('DELETE FROM client_assignments WHERE user_id = ?').run(userId);
    const ins = db.prepare('INSERT OR IGNORE INTO client_assignments (client_id, user_id) VALUES (?, ?)');
    for (const id of ids) {
      if (!db.prepare('SELECT 1 FROM clients WHERE id = ?').get(id)) throw new HttpError(400, `Client ${id} does not exist.`);
      ins.run(id, userId);
    }
  }

  r.get('/users', (req, res) => {
    const users = db.prepare('SELECT * FROM users ORDER BY role, name').all().map(withAssignments);
    res.json({ users });
  });

  r.post('/users', (req, res) => {
    const body = validate(userSchema, req.body);
    const problem = passwordProblem(body.password);
    if (problem) throw new HttpError(400, problem);
    if (body.role === 'client' && !body.client_id) throw new HttpError(400, 'Choose which client this login belongs to.');
    if (body.role === 'client' && !db.prepare('SELECT 1 FROM clients WHERE id = ?').get(body.client_id)) throw new HttpError(400, 'That client does not exist.');
    if (db.prepare('SELECT 1 FROM users WHERE email = ? COLLATE NOCASE').get(body.email)) throw new HttpError(409, 'A user with this email already exists.');
    const id = db.transaction(() => {
      const res2 = db.prepare('INSERT INTO users (name, email, password_hash, role, client_id, phone, active, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)')
        .run(body.name, body.email.toLowerCase(), hashPassword(body.password), body.role, body.role === 'client' ? body.client_id : null, body.phone || null, nowIso());
      const uid = Number(res2.lastInsertRowid);
      if (body.role === 'team') setAssignments(uid, body.client_ids || []);
      return uid;
    })();
    res.status(201).json({ user: withAssignments(db.prepare('SELECT * FROM users WHERE id = ?').get(id)) });
  });

  r.patch('/users/:id', (req, res) => {
    const id = intParam(req.params.id);
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!user) throw new HttpError(404, 'User not found');
    const body = validate(userSchema.partial(), req.body);
    if (id === req.user.id && (body.active === false || (body.role && body.role !== 'admin'))) throw new HttpError(400, 'You cannot deactivate or demote your own account.');
    const role = body.role || user.role;
    const clientId = role === 'client' ? (body.client_id ?? user.client_id) : null;
    if (role === 'client' && !clientId) throw new HttpError(400, 'Choose which client this login belongs to.');
    if (body.email && db.prepare('SELECT 1 FROM users WHERE email = ? COLLATE NOCASE AND id <> ?').get(body.email, id)) throw new HttpError(409, 'A user with this email already exists.');
    if (body.password) {
      const problem = passwordProblem(body.password);
      if (problem) throw new HttpError(400, problem);
    }
    db.transaction(() => {
      db.prepare('UPDATE users SET name = ?, email = ?, role = ?, client_id = ?, phone = ?, active = ? WHERE id = ?').run(
        body.name ?? user.name, (body.email ?? user.email).toLowerCase(), role, clientId, body.phone !== undefined ? body.phone : user.phone,
        body.active === undefined ? user.active : body.active ? 1 : 0, id,
      );
      if (body.password) db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(body.password), id);
      if (role === 'team' && body.client_ids) setAssignments(id, body.client_ids);
      if (role !== 'team') db.prepare('DELETE FROM client_assignments WHERE user_id = ?').run(id);
      if (body.active === false || body.password || role !== user.role) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    })();
    res.json({ user: withAssignments(db.prepare('SELECT * FROM users WHERE id = ?').get(id)) });
  });

  r.delete('/users/:id', (req, res) => {
    const id = intParam(req.params.id);
    if (id === req.user.id) throw new HttpError(400, 'You cannot delete your own account.');
    const u = db.prepare('SELECT role FROM users WHERE id = ?').get(id);
    if (!u) throw new HttpError(404, 'User not found');
    if (u.role === 'admin' && db.prepare("SELECT COUNT(*) FROM users WHERE role = 'admin' AND active = 1").pluck().get() <= 1) throw new HttpError(400, 'At least one admin is required.');
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  return r;
}
