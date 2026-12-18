// Date helpers that work on plain 'YYYY-MM-DD' strings (calendar days), so time zones
// never shift a day by accident.

const DAY_MS = 86400000;
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidISODate(s) {
  if (typeof s !== 'string') return false;
  const m = ISO_RE.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

export function parseISODate(s) {
  const m = ISO_RE.exec(s);
  if (!m) throw new Error(`Invalid date: ${s}`);
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
}

export function toISODate(d) {
  return d.toISOString().slice(0, 10);
}

export function addDays(s, n) {
  return toISODate(new Date(parseISODate(s).getTime() + n * DAY_MS));
}

/** Number of days from a to b (b - a). */
export function diffDays(a, b) {
  return Math.round((parseISODate(b) - parseISODate(a)) / DAY_MS);
}

/** Inclusive number of days in a range. */
export function spanDays(from, to) {
  return diffDays(from, to) + 1;
}

export function eachDay(from, to) {
  const out = [];
  if (!from || !to || from > to) return out;
  let d = from;
  while (d <= to) {
    out.push(d);
    d = addDays(d, 1);
  }
  return out;
}

export function maxDate(a, b) { return a > b ? a : b; }
export function minDate(a, b) { return a < b ? a : b; }

export function startOfMonth(s) { return s.slice(0, 8) + '01'; }
export function endOfMonth(s) {
  const d = parseISODate(startOfMonth(s));
  return toISODate(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)));
}
export function daysInMonth(s) { return Number(endOfMonth(s).slice(8, 10)); }

/** Monday-based week start. */
export function startOfWeek(s) {
  const dow = (parseISODate(s).getUTCDay() + 6) % 7; // 0 = Monday
  return addDays(s, -dow);
}

/** Today's calendar date in a time zone, e.g. 'Asia/Kolkata'. */
export function todayInTz(tz = 'Asia/Kolkata', now = new Date()) {
  return localDateOfInstant(now, tz);
}

/** Calendar date of an instant in a time zone. */
export function localDateOfInstant(instant, tz = 'Asia/Kolkata') {
  const d = instant instanceof Date ? instant : new Date(instant);
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Offset of a time zone from UTC in minutes at a given instant (IST = +330). */
export function tzOffsetMinutes(tz, at = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(at);
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  const asUTC = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return Math.round((asUTC - Math.floor(at.getTime() / 1000) * 1000) / 60000);
}

/** UTC instant (ISO string) for local midnight of a calendar date in a time zone. */
export function zonedStartOfDay(dateStr, tz = 'Asia/Kolkata') {
  const utcMidnight = parseISODate(dateStr).getTime();
  let offset = tzOffsetMinutes(tz, new Date(utcMidnight));
  let instant = utcMidnight - offset * 60000;
  // Re-check once in case the offset differs at the real instant (DST edges)
  const offset2 = tzOffsetMinutes(tz, new Date(instant));
  if (offset2 !== offset) instant = utcMidnight - offset2 * 60000;
  return new Date(instant).toISOString();
}

export const DATE_PRESETS = [
  { id: 'today', label: 'Today' },
  { id: 'last7', label: 'Last 7 days' },
  { id: 'last30', label: 'Last 30 days' },
  { id: 'thisMonth', label: 'This month' },
  { id: 'lastMonth', label: 'Last month' },
  { id: 'custom', label: 'Custom range' },
];

/** Resolves a preset to a {from, to} range (inclusive) relative to `today`. */
export function presetRange(preset, today) {
  switch (preset) {
    case 'today': return { from: today, to: today };
    case 'yesterday': { const y = addDays(today, -1); return { from: y, to: y }; }
    case 'last7': return { from: addDays(today, -6), to: today };
    case 'last30': return { from: addDays(today, -29), to: today };
    case 'thisMonth': return { from: startOfMonth(today), to: today };
    case 'lastMonth': {
      const prevEnd = addDays(startOfMonth(today), -1);
      return { from: startOfMonth(prevEnd), to: prevEnd };
    }
    default: return { from: addDays(today, -29), to: today };
  }
}

/** The period of equal length immediately before {from, to}. */
export function previousPeriod(from, to) {
  const len = spanDays(from, to);
  const prevTo = addDays(from, -1);
  return { from: addDays(prevTo, -(len - 1)), to: prevTo };
}

/** Last complete Monday-Sunday week before `today`. */
export function lastFullWeek(today) {
  const thisWeekStart = startOfWeek(today);
  return { from: addDays(thisWeekStart, -7), to: addDays(thisWeekStart, -1) };
}

/** Last complete calendar month before `today`. */
export function lastFullMonth(today) {
  return presetRange('lastMonth', today);
}

/** For monthly comparisons the previous period is the previous calendar month. */
export function previousCalendarMonth(from) {
  const prevEnd = addDays(startOfMonth(from), -1);
  return { from: startOfMonth(prevEnd), to: prevEnd };
}
