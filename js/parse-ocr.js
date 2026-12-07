// Turns Tesseract words (with boxes + confidence) from an HSBC UK app
// transaction-list screenshot into transaction rows.
//
// Layout learned from the samples:
//   [date header]  "Friday, 20 Nov 2026"            (current account adds the
//                                                   end-of-day balance "£462.18" on the right)
//   [row]  (icon)  MERCHANT TEXT ...      - £14.49
//                  wrapped merchant text  - 9.00 EUR   (optional 2nd line / foreign amount)
// Rows above the first date header belong to the previous screenshot's last header.

import { iso, isValidISO, MONTHS, addDays } from './util.js';

const DAYRE = /(mon|tue|wed|thu|fri|sat|sun)[a-z]*[,.]?\s+(\d{1,2})\s+([a-z]{3})[a-z]*\.?\s+(\d{4})/i;
const DAYRE2 = /\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(20\d{2})\b/i;
const CUR = 'EUR|USD|CHF|SEK|NOK|DKK|PLN|CZK|HUF|TRY|AED|JPY|CAD|AUD|INR|CNY|MXN|ISK|RON|BGN';
const UI_WORDS = /^(transactions?|search|completed|pending|q search|filter|statements?|recent|all|money in|money out|show more|load more)$/i;

export function wordsFromTesseract(data) {
  const out = [];
  for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) for (const w of l.words || []) {
    if (w.text && w.text.trim()) out.push({ text: w.text.trim(), conf: w.confidence ?? 90, bbox: w.bbox });
  }
  return out;
}

export function groupLines(words) {
  const ws = words.filter(w => w.text).map(w => ({ ...w, cy: (w.bbox.y0 + w.bbox.y1) / 2, h: w.bbox.y1 - w.bbox.y0 }));
  ws.sort((a, b) => a.cy - b.cy);
  const lines = [];
  for (const w of ws) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(w.cy - last.cy) < Math.max(6, 0.55 * Math.min(last.h, w.h) + 2)) {
      last.words.push(w);
      last.cy = (last.cy * (last.words.length - 1) + w.cy) / last.words.length;
      last.h = Math.max(last.h, w.h);
      last.y0 = Math.min(last.y0, w.bbox.y0); last.y1 = Math.max(last.y1, w.bbox.y1);
    } else lines.push({ words: [w], cy: w.cy, h: w.h, y0: w.bbox.y0, y1: w.bbox.y1 });
  }
  for (const l of lines) {
    l.words.sort((a, b) => a.bbox.x0 - b.bbox.x0);
    l.x0 = l.words[0].bbox.x0; l.x1 = l.words[l.words.length - 1].bbox.x1;
    l.text = l.words.map(w => w.text).join(' ');
  }
  return lines;
}

// Parse "£462.18", "- £ 23.80", "£3)79:07", "-£1,204.5" etc. Returns {pence, sign, conf, flags}
export function parseMoneyText(t) {
  let s = String(t).replace(/\s+/g, ' ').trim();
  const signM = s.match(/^([-–—~−+])/);
  const sign = signM ? (signM[1] === '+' ? 1 : -1) : 0;
  const i = s.indexOf('£');
  if (i < 0) return null;
  let num = s.slice(i + 1).replace(/^\s+/, '');
  // OCR repairs inside numbers
  num = num.replace(/[)(|;]/g, '').replace(/[oO]/g, '0').replace(/[lI]/g, '1').replace(/S(?=\d)|(?<=\d)S/g, '5');
  const m = num.match(/^(\d{1,3}(?:,\d{3})+|\d+)(?:\s?[.,:·]\s?(\d{1,2})|\s(\d{2}))?/);
  if (!m) return null;
  const flags = [];
  let pounds = m[1].replace(/,/g, '');
  let pence = m[2] ?? m[3];
  if (pence == null) {
    if (pounds.length >= 3) { pence = pounds.slice(-2); pounds = pounds.slice(0, -2); flags.push('pence guessed'); }
    else { pence = '00'; flags.push('pence missing'); }
  } else if (pence.length === 1) { pence += '0'; flags.push('amount may be cut off'); }
  if (!sign) flags.push('check in/out');
  return { pence: (+pounds * 100 + +pence) * (sign || 1), sign, flags };
}

function parseForeign(t) {
  const m = String(t).match(new RegExp(`([-–—~−+])?\\s*(\\d[\\d,]*[.,]\\d{2})\\s*(${CUR})\\b`, 'i'));
  if (!m) return null;
  return `${m[1] ? '-' : ''}${m[2]} ${m[3].toUpperCase()}`;
}

function parseHeaderDate(text, today) {
  let m = text.match(DAYRE);
  if (m) {
    const mi = MONTHS.indexOf(m[3].toLowerCase());
    const d = iso(+m[4], mi + 1, +m[2]);
    if (mi >= 0 && isValidISO(d)) return d;
  }
  m = text.match(DAYRE2);
  if (m) { const d = iso(+m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1]); if (isValidISO(d)) return d; }
  if (today && /^\W*today\b/i.test(text)) return today;
  if (today && /^\W*yesterday\b/i.test(text)) return addDays(today, -1);
  return null;
}

// Split a line into description words and the trailing money words ("- £ 23.80").
function splitMoney(words, W) {
  let k = -1;
  for (let i = words.length - 1; i >= 0; i--) if (/£/.test(words[i].text) && words[i].bbox.x0 >= W * 0.4) { k = i; break; }
  if (k < 0) return { desc: words, money: [] };
  if (k > 0 && /^[-–—~−+]$/.test(words[k - 1].text)) k--;
  return { desc: words.slice(0, k), money: words.slice(k) };
}

const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;

export function parseHsbcWords(words, { width, height, today, carryDate = null } = {}) {
  const W = width || Math.max(1, ...words.map(w => w.bbox.x1));
  const lines = groupLines(words);
  const out = { rows: [], headers: [], lastDate: carryDate, hasBalances: false, textStart: 0 };
  if (!lines.length) return out;

  // Where does merchant text start? (left of it = icons → junk)
  const starts = [];
  for (const l of lines) {
    if (parseHeaderDate(l.text, today)) continue;
    const g = l.words.find(w => /[A-Za-z]{3,}/.test(w.text) && w.conf >= 60);
    if (g && g.bbox.x0 < W * 0.5) starts.push(g.bbox.x0);
  }
  starts.sort((a, b) => a - b);
  // most common cluster (within 2% of width)
  let best = starts[0] ?? 0, bestN = 0;
  for (const s of starts) { const n = starts.filter(x => Math.abs(x - s) <= W * 0.02).length; if (n > bestN) { bestN = n; best = s; } }
  const textStart = best;
  out.textStart = textStart;
  const medH = lines.map(l => l.h).sort((a, b) => a - b)[lines.length >> 1] || 20;

  // Group lines into blocks separated by vertical gaps.
  const blocks = [];
  let prev = null;
  for (const l of lines) {
    const gap = prev ? l.y0 - prev.y1 : Infinity;
    if (!prev || gap > 0.9 * medH || parseHeaderDate(l.text, today) || (prev && parseHeaderDate(prev.text, today))) blocks.push([l]);
    else blocks[blocks.length - 1].push(l);
    prev = l;
  }

  let curDate = carryDate, status = 'completed';
  for (const blk of blocks) {
    const first = blk[0];
    const t = first.text.trim();
    // status bar / UI chrome
    if (first.y1 < (height || 1e9) * 0.08 && /\d{1,2}:\d{2}|5G|LTE|4G|wifi/i.test(t)) continue;
    if (/^pending\b/i.test(t)) { status = 'pending'; continue; }
    if (/^completed\b/i.test(t)) { status = 'completed'; continue; }
    const hd = parseHeaderDate(t, today);
    if (hd) {
      curDate = hd;
      const hdrWordsEnd = first.words.findIndex(w => /£/.test(w.text));
      let balance = null;
      if (hdrWordsEnd >= 0) {
        const mt = first.words.slice(hdrWordsEnd).map(w => w.text).join(' ');
        const p = parseMoneyText(mt);
        if (p) { balance = Math.abs(p.pence) * (/^[-–—−]/.test(mt) ? -1 : 1); out.hasBalances = true; }
      }
      out.headers.push({ date: hd, balance, conf: Math.round(avg(first.words.map(w => w.conf))) });
      continue;
    }
    const clean = s => s.replace(/^[<←]\s*/, '');
    if (UI_WORDS.test(clean(t)) || /^[<←]?\s*Transactions$/i.test(t) || /^Q?\s*Search$/i.test(t)) continue;

    // transaction block
    let descWords = [], amount = null, amountConf = 0, foreign = null, amountText = '', amountBox = null, amountRight = 0;
    for (const l of blk) {
      const ws = l.words.filter(w => w.bbox.x1 > textStart - W * 0.01 && w.bbox.x0 >= textStart - W * 0.025);
      const { desc, money } = splitMoney(ws, W);
      if (money.length && amount == null) {
        const p = parseMoneyText(money.map(w => w.text).join(' '));
        if (p) { amount = p; amountConf = Math.min(...money.map(w => w.conf)); amountText = money.map(w => w.text).join(' '); amountBox = (money.find(w => /£/.test(w.text)) || money[0]).bbox; amountRight = Math.max(...money.map(w => w.bbox.x1)); }
      } else if (money.length === 0) {
        const f = parseForeign(l.words.map(w => w.text).join(' '));
        if (f) { foreign = f; const right = desc.filter(w => w.bbox.x0 < W * 0.55); descWords.push(...right.filter(w => !new RegExp(CUR, 'i').test(w.text) && !/^[-–—]?\d/.test(w.text))); continue; }
      }
      descWords.push(...desc);
    }
    const desc = descWords.map(w => w.text).join(' ')
      .replace(/[_|]+/g, ' ').replace(/\s+[-–—~]\s*$/, '').replace(/\s+/g, ' ').trim();
    if (!desc && !amount) continue;
    if (!desc && amount && blk.length === 1) continue; // stray amount
    const flags = [];
    if (amount) flags.push(...amount.flags);
    if (!amount) flags.push('amount unreadable');
    else if (amountConf < 75) flags.push('amount low confidence');
    const dConf = avg(descWords.map(w => w.conf));
    if (dConf < 70) flags.push('name low confidence');
    if (!curDate) flags.push('date missing');
    if (status === 'pending') flags.push('pending');
    // first/last block touching the image edge may be cut off
    if (first.y0 < 3 || blk[blk.length - 1].y1 > (height || 1e9) - 3) flags.push('row cut off');
    const y0 = Math.min(...blk.map(l => l.y0)), y1 = Math.max(...blk.map(l => l.y1));
    out.rows.push({
      date: curDate, desc, amount: amount ? amount.pence : null, foreign, status,
      conf: Math.round(Math.min(amountConf || 0, dConf || 0)), flags, amountText, amountBox, amountRight, signRead: amount ? amount.sign : 0,
      bbox: { y0, y1 },
    });
  }
  out.lastDate = curDate;
  return out;
}

// Rows above a screenshot's first date header belong to a header on the previous screenshot.
// Screenshots overlap, so find where this one's first header sits in the previous one.
export function fillTopDate(res, prev) {
  let top = null;
  if (prev) {
    const ph = prev.headers.map(h => h.date);
    const first = res.headers[0]?.date;
    const k = first ? ph.indexOf(first) : -1;
    top = k > 0 ? ph[k - 1] : k === 0 ? prev.topDate : prev.lastDate;
  }
  res.topDate = top;
  for (const r of res.rows) if (!r.date && top) { r.date = top; r.flags = r.flags.filter(f => f !== 'date missing'); }
  if (!res.headers.length) res.lastDate = top;
}
