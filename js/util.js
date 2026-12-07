// Small shared helpers. Pure functions only (usable in browser and Node tests).

export const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

// ---------- dates (ISO 'YYYY-MM-DD' strings, no time zones) ----------
export function pad(n) { return String(n).padStart(2, '0'); }
export function iso(y, m, d) { return `${y}-${pad(m)}-${pad(d)}`; }
export function parts(s) { const [y, m, d] = s.split('-').map(Number); return { y, m, d }; }
export function toUTC(s) { const { y, m, d } = parts(s); return Date.UTC(y, m - 1, d); }
export function fromUTC(t) { const x = new Date(t); return iso(x.getUTCFullYear(), x.getUTCMonth() + 1, x.getUTCDate()); }
export function addDays(s, n) { return fromUTC(toUTC(s) + n * 86400000); }
export function diffDays(a, b) { return Math.round((toUTC(a) - toUTC(b)) / 86400000); }
export function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
export function weekday(s) { return new Date(toUTC(s)).getUTCDay(); } // 0 Sun..6 Sat
export function clampDay(y, m, d) { return iso(y, m, Math.min(d, daysInMonth(y, m))); }
export function addMonths(y, m, n) { const t = (y * 12 + (m - 1)) + n; return { y: Math.floor(t / 12), m: (t % 12) + 1 }; }
export function todayISO(now = new Date()) { return iso(now.getFullYear(), now.getMonth() + 1, now.getDate()); }
export function isValidISO(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return false;
  const { y, m, d } = parts(s);
  return m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);
}

// Parse many date spellings into ISO. dayFirst = UK style by default.
export function parseDate(str, { dayFirst = true, fallbackYear } = {}) {
  if (str == null) return null;
  if (typeof str === 'number') return excelSerialToISO(str);
  let s = String(str).trim();
  if (!s) return null;
  let m;
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) return check(+m[1], +m[2], +m[3]);
  if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/) || s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/))) {
    let a = +m[1], b = +m[2], y = +m[3];
    if (y < 100) y += 2000;
    return dayFirst ? check(y, b, a) : check(y, a, b);
  }
  if ((m = s.match(/(\d{1,2})(?:st|nd|rd|th)?[\s\-/.]+([A-Za-z]{3,9})[\s\-/.,]+(\d{2,4})/))) {
    const mi = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase());
    let y = +m[3]; if (y < 100) y += 2000;
    if (mi >= 0) return check(y, mi + 1, +m[1]);
  }
  if ((m = s.match(/([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})/))) {
    const mi = MONTHS.indexOf(m[1].slice(0, 3).toLowerCase());
    if (mi >= 0) return check(+m[3], mi + 1, +m[2]);
  }
  if (fallbackYear && (m = s.match(/(\d{1,2})\s+([A-Za-z]{3,9})/))) {
    const mi = MONTHS.indexOf(m[2].slice(0, 3).toLowerCase());
    if (mi >= 0) return check(fallbackYear, mi + 1, +m[1]);
  }
  return null;
  function check(y, mo, d) { const r = iso(y, mo, d); return isValidISO(r) ? r : null; }
}
export function excelSerialToISO(n) {
  if (!isFinite(n) || n < 1) return null;
  return fromUTC(Date.UTC(1899, 11, 30) + Math.floor(n) * 86400000);
}

// ---------- money: integer pence everywhere ----------
export function toPence(v) {
  if (typeof v === 'number') return Math.round(v * 100);
  if (v == null) return null;
  let s = String(v).trim();
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  s = s.replace(/[£$€\s,]|GBP|EUR/gi, '');
  if (/^[-−–]/.test(s)) { neg = !neg; s = s.slice(1); }
  if (/^\+/.test(s)) s = s.slice(1);
  if (/(CR)$/i.test(s)) s = s.replace(/CR$/i, '');
  if (/(DR)$/i.test(s)) { neg = true; s = s.replace(/DR$/i, ''); }
  if (s.endsWith('-')) { neg = !neg; s = s.slice(0, -1); }
  if (!/^\d+(\.\d{1,2})?$|^\.\d{1,2}$/.test(s)) return null;
  const p = Math.round(parseFloat(s) * 100);
  return neg ? -p : p;
}
const gbp = typeof Intl !== 'undefined' ? new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }) : null;
export function money(p, { sign = false } = {}) {
  if (p == null || isNaN(p)) return '—';
  const s = gbp ? gbp.format(Math.abs(p) / 100) : '£' + (Math.abs(p) / 100).toFixed(2);
  if (p < 0) return '−' + s;
  return (sign && p > 0 ? '+' : '') + s;
}
const gbp0 = typeof Intl !== 'undefined' ? new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 0, minimumFractionDigits: 0 }) : null;
export function money0(p) {
  if (p == null || isNaN(p)) return '—';
  const v = Math.round(Math.abs(p) / 100), s = gbp0 ? gbp0.format(v) : '£' + v;
  return (p < 0 && v ? '−' : '') + s;
}
export function moneyInput(p) { return p == null ? '' : (p / 100).toFixed(2); }

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function fmtDate(s, { dow = false, year = true } = {}) {
  if (!s) return '—';
  const { y, m, d } = parts(s);
  return `${dow ? DOW[weekday(s)] + ' ' : ''}${d} ${MON[m - 1]}${year ? ' ' + y : ''}`;
}
export function fmtShort(s) { if (!s) return '—'; const { m, d } = parts(s); return `${pad(d)}/${pad(m)}`; }
export function monthName(m) { return MON[m - 1]; }

// ---------- misc ----------
export function uid(prefix = '') {
  const r = (typeof crypto !== 'undefined' && crypto.getRandomValues) ? crypto.getRandomValues(new Uint32Array(2)) : [Math.random() * 2 ** 32, Math.random() * 2 ** 32];
  return prefix + Date.now().toString(36) + (r[0] >>> 0).toString(36) + (r[1] >>> 0).toString(36);
}
export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
export function sum(arr, f = x => x) { let t = 0; for (const a of arr) t += f(a); return t; }
export function groupBy(arr, f) { const m = new Map(); for (const a of arr) { const k = f(a); if (!m.has(k)) m.set(k, []); m.get(k).push(a); } return m; }
export function median(nums) { if (!nums.length) return 0; const s = [...nums].sort((a, b) => a - b); const h = s.length >> 1; return s.length % 2 ? s[h] : Math.round((s[h - 1] + s[h]) / 2); }
