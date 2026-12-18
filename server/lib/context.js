// Shared helpers passed to every route module.
import { getSettings } from '../db/index.js';
import { todayInTz, presetRange, isValidISODate, spanDays, zonedStartOfDay, addDays } from '../../shared/dates.js';
import { HttpError } from './http.js';

export function makeCtx({ db, config, mailer }) {
  const ctx = {
    db,
    config,
    mailer,
    settings: () => getSettings(db),
    now: () => (config.clock ? config.clock() : new Date()),
    tz: () => getSettings(db).timezone || 'Asia/Kolkata',
    today: () => todayInTz(ctx.tz(), ctx.now()),
  };
  return ctx;
}

/** Reads ?from=&to= (or ?preset=) into a safe inclusive date range. */
export function parseRange(query, today, fallback = 'last30') {
  const { from, to, preset } = query || {};
  if (from || to) {
    if (!isValidISODate(from) || !isValidISODate(to)) throw new HttpError(400, 'Dates must be in YYYY-MM-DD format.');
    if (from > to) throw new HttpError(400, 'The start date must be on or before the end date.');
    if (spanDays(from, to) > 1100) throw new HttpError(400, 'Please choose a range of 3 years or less.');
    return { from, to };
  }
  return presetRange(preset || fallback, today);
}

/** UTC instants covering whole local days, for filtering timestamps (e.g. lead created_at). */
export function rangeToInstants(range, tz) {
  return { fromIso: zonedStartOfDay(range.from, tz), toIso: zonedStartOfDay(addDays(range.to, 1), tz) };
}
