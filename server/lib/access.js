// The single place that decides which clients a user may see.
//  - admin:  all clients
//  - team:   only clients assigned to them
//  - client: only their own client
// Anything outside a user's scope is reported as "not found" so nothing leaks.
import { HttpError } from './http.js';

/** null = every client; otherwise an array of client ids. */
export function scopeClientIds(db, user) {
  if (!user) return [];
  if (user.role === 'admin') return null;
  if (user.role === 'client') return user.client_id ? [user.client_id] : [];
  return db.prepare('SELECT client_id FROM client_assignments WHERE user_id = ?').pluck().all(user.id);
}

export function canSeeClient(db, user, clientId) {
  const ids = scopeClientIds(db, user);
  if (ids === null) return true;
  return ids.includes(Number(clientId));
}

/** Throws 404 unless the user can see this client. Returns the client row. */
export function assertClientAccess(db, user, clientId) {
  const id = Number(clientId);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(404, 'Client not found');
  const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(id);
  if (!client || !canSeeClient(db, user, id)) throw new HttpError(404, 'Client not found');
  return client;
}

/** Throws unless the user may change data for this client (staff with access). */
export function assertClientWrite(db, user, clientId) {
  if (user.role === 'client') throw new HttpError(403, 'Client accounts are view-only.');
  return assertClientAccess(db, user, clientId);
}

/**
 * SQL fragment restricting a column to the user's clients.
 * Usage: const s = scopeSql(db, user, 'l.client_id'); `... WHERE 1=1 ${s.sql}`, ...s.params
 */
export function scopeSql(db, user, column = 'client_id') {
  const ids = scopeClientIds(db, user);
  if (ids === null) return { sql: '', params: [] };
  if (ids.length === 0) return { sql: ' AND 0', params: [] };
  return { sql: ` AND ${column} IN (${ids.map(() => '?').join(',')})`, params: ids };
}

/**
 * Resolves the list of client ids a query should cover:
 * an explicit client (checked) or every client in scope.
 */
export function resolveClientIds(db, user, requestedClientId, { includeArchived = false } = {}) {
  if (requestedClientId) {
    assertClientAccess(db, user, requestedClientId);
    return [Number(requestedClientId)];
  }
  const s = scopeSql(db, user, 'id');
  const statusSql = includeArchived ? '' : " AND status = 'active'";
  return db.prepare(`SELECT id FROM clients WHERE 1=1 ${statusSql} ${s.sql}`).pluck().all(...s.params);
}
