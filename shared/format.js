// Display formatting. Every formatter returns "-" for missing, zero-denominator or invalid values.

export const DASH = '-';

function ok(v) {
  return v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
}

const moneyFmt = {};
function moneyFormatter(decimals, currency = 'INR') {
  const key = `${currency}:${decimals}`;
  if (!moneyFmt[key]) {
    moneyFmt[key] = new Intl.NumberFormat('en-IN', {
      style: 'currency', currency, minimumFractionDigits: decimals, maximumFractionDigits: decimals,
    });
  }
  return moneyFmt[key];
}

/** ₹1,23,456 (Indian digit grouping). */
export function fmtMoney(v, decimals = 0, currency = 'INR') {
  if (!ok(v)) return DASH;
  return moneyFormatter(decimals, currency).format(Number(v));
}

/** Money with 2 decimals for unit costs (CPL, CPC, CPM). */
export function fmtCost(v, currency = 'INR') {
  if (!ok(v)) return DASH;
  return fmtMoney(v, 2, currency);
}

const intFmt = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
export function fmtInt(v) {
  if (!ok(v)) return DASH;
  return intFmt.format(Math.round(Number(v)));
}

export function fmtPct(v, decimals = 2) {
  if (!ok(v)) return DASH;
  return `${Number(v).toFixed(decimals)}%`;
}

export function fmtRoas(v) {
  if (!ok(v)) return DASH;
  return `${Number(v).toFixed(2)}x`;
}

export function fmtDecimal(v, decimals = 2) {
  if (!ok(v)) return DASH;
  return Number(v).toFixed(decimals);
}

/** "+12.5%" / "-3.0%" or "-" when not comparable. */
export function fmtChange(v) {
  if (!ok(v)) return DASH;
  const n = Number(v);
  const sign = n > 0 ? '+' : n < 0 ? '−' : '';
  return `${sign}${Math.abs(n).toFixed(1)}%`;
}

const compactFmt = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 });
export function fmtCompact(v) {
  if (!ok(v)) return DASH;
  return compactFmt.format(Number(v));
}

export function fmtMoneyCompact(v) {
  if (!ok(v)) return DASH;
  return `₹${compactFmt.format(Number(v))}`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** '2026-12-18' -> '18 Dec 2026' */
export function fmtDate(s) {
  if (!s || typeof s !== 'string' || s.length < 10) return DASH;
  const [y, m, d] = s.slice(0, 10).split('-');
  const mi = Number(m) - 1;
  if (!MONTHS[mi]) return DASH;
  return `${Number(d)} ${MONTHS[mi]} ${y}`;
}

/** '2026-12-18' -> '18 Dec' */
export function fmtDateShort(s) {
  if (!s || typeof s !== 'string' || s.length < 10) return DASH;
  const [, m, d] = s.slice(0, 10).split('-');
  return `${Number(d)} ${MONTHS[Number(m) - 1]}`;
}

export function fmtRange(from, to) {
  if (!from || !to) return DASH;
  if (from === to) return fmtDate(from);
  if (from.slice(0, 4) === to.slice(0, 4)) return `${fmtDateShort(from)} – ${fmtDate(to)}`;
  return `${fmtDate(from)} – ${fmtDate(to)}`;
}

/** ISO instant -> '18 Dec 2026, 3:45 pm' in the given time zone. */
export function fmtDateTime(iso, tz = 'Asia/Kolkata') {
  if (!iso) return DASH;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return DASH;
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: tz, day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true,
  }).format(d);
}

/** Digits-only phone with country code for wa.me / tel: links. */
export function normalizePhone(phone, defaultCountryCode = '91') {
  if (!phone) return '';
  let digits = String(phone).replace(/^p:/i, '').replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) return digits.slice(1).replace(/\D/g, '');
  digits = digits.replace(/\D/g, '');
  if (digits.startsWith('00')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  if (digits.length === 10) return defaultCountryCode + digits;
  return digits;
}

export function whatsappLink(phone, text = '', cc = '91') {
  const p = normalizePhone(phone, cc);
  if (!p) return null;
  return `https://wa.me/${p}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}

export function telLink(phone, cc = '91') {
  const p = normalizePhone(phone, cc);
  return p ? `tel:+${p}` : null;
}

export const SOURCE_LABELS = { manual: 'Manual', csv: 'CSV', api: 'API', demo: 'Demo' };
export const STAGES = [
  { id: 'new', label: 'New' },
  { id: 'contacted', label: 'Contacted' },
  { id: 'interested', label: 'Interested' },
  { id: 'converted', label: 'Converted' },
  { id: 'lost', label: 'Lost' },
];
export const STAGE_LABELS = Object.fromEntries(STAGES.map((s) => [s.id, s.label]));
