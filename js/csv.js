// CSV and Excel (.xlsx) reading + column mapping. No libraries.
import { parseDate, toPence } from './util.js';

export function parseCSV(text) {
  text = String(text).replace(/^﻿/, '');
  const delim = guessDelimiter(text);
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(f); f = ''; if (row.some(x => x.trim() !== '')) rows.push(row.map(x => x.trim())); row = [];
    } else f += c;
  }
  row.push(f); if (row.some(x => x.trim() !== '')) rows.push(row.map(x => x.trim()));
  return rows;
}
function guessDelimiter(text) {
  const first = text.split(/\r?\n/).slice(0, 5).join('\n');
  const c = (ch) => (first.match(new RegExp('\\' + ch, 'g')) || []).length;
  const cands = [[',', c(',')], [';', c(';')], ['\t', (first.match(/\t/g) || []).length]];
  cands.sort((a, b) => b[1] - a[1]);
  return cands[0][1] ? cands[0][0] : ',';
}

// ---- minimal .xlsx reader (first sheet) using DecompressionStream ----
export async function readXLSX(buf) {
  const u8 = new Uint8Array(buf);
  const files = await unzip(u8, n => /^xl\/(sharedStrings\.xml|workbook\.xml|_rels\/workbook\.xml\.rels|worksheets\/sheet\d+\.xml)$/.test(n));
  const dec = new TextDecoder();
  const shared = [];
  if (files['xl/sharedStrings.xml']) {
    const x = dec.decode(files['xl/sharedStrings.xml']);
    for (const si of x.matchAll(/<si>([\s\S]*?)<\/si>/g)) {
      shared.push([...si[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(m => xmlUnescape(m[1])).join(''));
    }
  }
  let sheetName = Object.keys(files).filter(n => n.startsWith('xl/worksheets/')).sort()[0];
  try { // honour workbook order
    const wb = dec.decode(files['xl/workbook.xml']); const rels = dec.decode(files['xl/_rels/workbook.xml.rels']);
    const rid = wb.match(/<sheet [^>]*r:id="([^"]+)"/)?.[1];
    const target = rels.match(new RegExp(`Id="${rid}"[^>]*Target="([^"]+)"`))?.[1] || rels.match(new RegExp(`Target="([^"]+)"[^>]*Id="${rid}"`))?.[1];
    if (target) { const p = 'xl/' + target.replace(/^\/?xl\//, ''); if (files[p]) sheetName = p; }
  } catch { /* keep default */ }
  if (!sheetName) throw new Error('No worksheet found in this Excel file');
  const xml = dec.decode(files[sheetName]);
  const rows = [];
  for (const r of xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
    const row = [];
    for (const c of r[1].matchAll(/<c ([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1], body = c[2] || '';
      const ref = attrs.match(/r="([A-Z]+)\d+"/)?.[1];
      const t = attrs.match(/t="([^"]+)"/)?.[1];
      const s = attrs.match(/s="(\d+)"/)?.[1];
      let v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      if (t === 's') v = shared[+v];
      else if (t === 'inlineStr') v = [...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(m => xmlUnescape(m[1])).join('');
      else if (t === 'str' || t === 'b') v = v == null ? '' : xmlUnescape(v);
      else if (v != null) v = { num: +v, style: s };
      const col = ref ? colIndex(ref) : row.length;
      while (row.length < col) row.push('');
      row[col] = v ?? '';
    }
    if (row.some(x => x !== '' && x != null)) rows.push(row);
  }
  return rows; // cells are strings or {num, style}
}
function colIndex(ref) { let n = 0; for (const ch of ref) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; }
function xmlUnescape(s) { return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (a, n) => String.fromCharCode(+n)).replace(/&amp;/g, '&'); }

async function unzip(u8, want) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Not a valid .xlsx file');
  const count = dv.getUint16(eocd + 10, true); let p = dv.getUint32(eocd + 16, true);
  const out = {}; const dec = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), elen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
    const lho = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + elen + clen;
    if (!want(name)) continue;
    const lnl = dv.getUint16(lho + 26, true), lel = dv.getUint16(lho + 28, true);
    const data = u8.subarray(lho + 30 + lnl + lel, lho + 30 + lnl + lel + csize);
    if (method === 0) out[name] = data;
    else if (method === 8) out[name] = await inflateRaw(data);
  }
  return out;
}
async function inflateRaw(data) {
  const ds = new DecompressionStream('deflate-raw');
  const stream = new Blob([data]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// ---- mapping ----
// mapping: { hasHeader, date, desc, amount, paidOut, paidIn, flip, dayFirst }
// column values are indexes (or -1).
export function cellText(v) { return v && typeof v === 'object' ? String(v.num) : String(v ?? ''); }

export function guessMapping(rows) {
  const first = rows[0] || [];
  const hasHeader = first.length > 0 && !first.some(c => typeof c === 'object' || parseDate(cellText(c)));
  const hdr = hasHeader ? first.map(c => cellText(c).toLowerCase()) : [];
  const find = (...re) => hdr.findIndex(h => re.some(r => r.test(h)));
  const m = { hasHeader, date: -1, desc: -1, amount: -1, paidOut: -1, paidIn: -1, flip: false, dayFirst: true };
  if (hasHeader) {
    m.date = find(/date/);
    m.desc = find(/desc|details|narrative|merchant|payee|transaction$|reference/);
    m.amount = find(/^value$|amount|^value|billing amount/);
    m.paidOut = find(/paid out|money out|debit|withdraw/);
    m.paidIn = find(/paid in|money in|credit|deposit/);
    if (m.amount >= 0) { m.paidOut = -1; m.paidIn = -1; }
  }
  const sample = rows.slice(hasHeader ? 1 : 0, 12);
  const ncol = Math.max(...rows.slice(0, 12).map(r => r.length), 0);
  const colIs = (i, f) => sample.length && sample.filter(r => f(r[i])).length >= Math.ceil(sample.length * 0.6);
  for (let i = 0; i < ncol; i++) {
    if (m.date < 0 && colIs(i, v => (v && typeof v === 'object' && v.num > 30000 && v.num < 80000) || parseDate(cellText(v)))) { m.date = i; continue; }
  }
  for (let i = ncol - 1; i >= 0; i--) {
    if (i === m.date) continue;
    if (m.amount < 0 && m.paidOut < 0 && colIs(i, v => (v && typeof v === 'object') || toPence(cellText(v)) != null)) { m.amount = i; break; }
  }
  for (let i = 0; i < ncol; i++) {
    if (m.desc < 0 && i !== m.date && i !== m.amount && colIs(i, v => /[a-z]{2,}/i.test(cellText(v)))) { m.desc = i; break; }
  }
  return m;
}

export function applyMapping(rows, m) {
  const out = [], errors = [];
  rows.slice(m.hasHeader ? 1 : 0).forEach((r, i) => {
    const dv = r[m.date];
    const date = dv && typeof dv === 'object' ? parseDate(dv.num) : parseDate(cellText(dv), { dayFirst: m.dayFirst !== false });
    const desc = cellText(r[m.desc]).trim();
    let amount = null;
    if (m.amount >= 0) { const v = r[m.amount]; amount = v && typeof v === 'object' ? Math.round(v.num * 100) : toPence(cellText(v)); }
    else {
      const o = m.paidOut >= 0 ? toPence(cellText(r[m.paidOut])) : null;
      const n = m.paidIn >= 0 ? toPence(cellText(r[m.paidIn])) : null;
      if (o != null || n != null) amount = (n ? Math.abs(n) : 0) - (o ? Math.abs(o) : 0);
    }
    if (amount != null && m.flip) amount = -amount;
    if (!date || amount == null || !desc) { errors.push({ line: i + 1 + (m.hasHeader ? 1 : 0), row: r.map(cellText) }); return; }
    out.push({ date, desc, amount });
  });
  return { rows: out, errors };
}
