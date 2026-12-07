// Pay cycles, bank holidays, card statements and the cash forecast.
import { iso, parts, addDays, diffDays, weekday, clampDay, addMonths, daysInMonth, sum } from './util.js';
import { SYS, catType } from './logic.js';

// ---------- UK bank holidays (computed) ----------
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25),
    g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4,
    l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), mo = Math.floor((h + l - 7 * m + 114) / 31), da = ((h + l - 7 * m + 114) % 31) + 1;
  return iso(y, mo, da);
}
const firstMon = (y, m) => { let d = iso(y, m, 1); while (weekday(d) !== 1) d = addDays(d, 1); return d; };
const lastMon = (y, m) => { let d = iso(y, m, daysInMonth(y, m)); while (weekday(d) !== 1) d = addDays(d, -1); return d; };
const subst = (d, taken) => { while (weekday(d) === 0 || weekday(d) === 6 || taken.has(d)) d = addDays(d, 1); return d; };
const cache = new Map();
export function bankHolidays(y, region = 'ew') {
  const key = y + region; if (cache.has(key)) return cache.get(key);
  const s = new Set();
  s.add(subst(iso(y, 1, 1), s));
  if (region === 'sco') s.add(subst(iso(y, 1, 2), s));
  if (region === 'ni') s.add(subst(iso(y, 3, 17), s));
  const e = easter(y); s.add(addDays(e, -2)); if (region !== 'sco') s.add(addDays(e, 1));
  s.add(firstMon(y, 5)); s.add(lastMon(y, 5));
  if (region === 'ni') s.add(subst(iso(y, 7, 12), s));
  s.add(region === 'sco' ? firstMon(y, 8) : lastMon(y, 8));
  if (region === 'sco') s.add(subst(iso(y, 11, 30), s));
  const xmas = subst(iso(y, 12, 25), s); s.add(xmas); s.add(subst(iso(y, 12, 26), s));
  cache.set(key, s); return s;
}
export function isWorkingDay(d, region = 'ew') { const w = weekday(d); return w !== 0 && w !== 6 && !bankHolidays(parts(d).y, region).has(d); }
export function shiftDate(d, mode, region = 'ew') {
  if (mode !== 'before' && mode !== 'after') return d;
  let x = d; const step = mode === 'before' ? -1 : 1;
  while (!isWorkingDay(x, region)) x = addDays(x, step);
  return x;
}

// ---------- pay cycles ----------
// A cycle is named by the month its payday falls in: "2026-10" = paid ~28 Oct.
export function payDate(s, y, m) {
  const k = `${y}-${String(m).padStart(2, '0')}`;
  if (s.payOverrides?.[k]) return s.payOverrides[k];
  return shiftDate(clampDay(y, m, s.payDay || 28), s.payShift || 'before', s.region);
}
export function cycleAt(s, y, m) {
  const start = payDate(s, y, m);
  const n = addMonths(y, m, 1);
  const end = addDays(payDate(s, n.y, n.m), -1);
  const p = addMonths(y, m, -1);
  return { key: `${y}-${String(m).padStart(2, '0')}`, y, m, start, end, prevKey: `${p.y}-${String(p.m).padStart(2, '0')}`, nextKey: `${n.y}-${String(n.m).padStart(2, '0')}` };
}
export function cycleFor(s, date) {
  const { y, m } = parts(date);
  const c = cycleAt(s, y, m);
  if (date >= c.start) return date > c.end ? cycleAt(s, ...Object.values(addMonths(y, m, 1))) : c;
  const p = addMonths(y, m, -1); return cycleAt(s, p.y, p.m);
}
export function cycleByKey(s, key) { const [y, m] = key.split('-').map(Number); return cycleAt(s, y, m); }
export function monthPeriod(y, m) { return { key: `${y}-${String(m).padStart(2, '0')}`, y, m, start: iso(y, m, 1), end: iso(y, m, daysInMonth(y, m)) }; }
export function periodFor(s, mode, date) { if (mode === 'month') { const { y, m } = parts(date); return monthPeriod(y, m); } return cycleFor(s, date); }
export function shiftPeriod(s, mode, p, n) {
  const t = addMonths(p.y, p.m, n);
  return mode === 'month' ? monthPeriod(t.y, t.m) : cycleAt(s, t.y, t.m);
}

// ---------- card statements ----------
// Statement "closes" on statementDay each month; due on the next dueDay at least 14 days later.
export function statementAt(s, y, m) {
  const close = clampDay(y, m, s.statementDay || 22);
  const p = addMonths(y, m, -1);
  const open = addDays(clampDay(p.y, p.m, s.statementDay || 22), 1);
  let due = close; let guard = 0;
  do { due = addDays(due, 1); } while ((parts(due).d !== Math.min(s.dueDay || 17, daysInMonth(parts(due).y, parts(due).m)) || diffDays(due, close) < 14) && guard++ < 70);
  const dk = `${parts(due).y}-${String(parts(due).m).padStart(2, '0')}`;
  due = s.dueOverrides?.[dk] || shiftDate(due, s.dueShift || 'none', s.region);
  return { id: close, open, close, due };
}
export function statementFor(s, date) {
  const { y, m } = parts(date);
  const st = statementAt(s, y, m);
  if (date <= st.close && date >= st.open) return st;
  if (date > st.close) { const n = addMonths(y, m, 1); return statementAt(s, n.y, n.m); }
  const p = addMonths(y, m, -1); return statementAt(s, p.y, p.m);
}

const isTransfer = (cats, t) => catType(cats, t.categoryId) === 'transfer';

// Net card charges in a date range (purchases − refunds + interest/fees), positive = owed.
export function cardCharges(txns, cats, from, to) {
  return -sum(txns.filter(t => t.source === 'card' && t.date >= from && t.date <= to && !isTransfer(cats, t)), t => t.amount);
}

// ---------- current-account balance from snapshots ----------
// snapshots: [{date, balance}] (end-of-day). Uses imported current-account transactions to roll forward/back.
export function balanceOn(date, snapshots, txns) {
  if (!snapshots?.length) return null;
  const cur = txns.filter(t => t.source === 'current');
  const before = snapshots.filter(x => x.date <= date).sort((a, b) => a.date < b.date ? 1 : -1)[0];
  if (before) {
    const delta = sum(cur.filter(t => t.date > before.date && t.date <= date), t => t.amount);
    return { balance: before.balance + delta, from: before, n: cur.filter(t => t.date > before.date && t.date <= date).length };
  }
  const after = snapshots.slice().sort((a, b) => a.date < b.date ? -1 : 1)[0];
  const delta = sum(cur.filter(t => t.date > date && t.date <= after.date), t => t.amount);
  return { balance: after.balance - delta, from: after, n: cur.filter(t => t.date > date && t.date <= after.date).length };
}

// Pay received in a cycle: income on the current account within the first 4 days of the cycle (else expected pay).
export function payFor(s, cycle, txns, cats) {
  const inc = txns.filter(t => t.source === 'current' && t.amount > 0 && catType(cats, t.categoryId) === 'income' && t.date >= addDays(cycle.start, -3) && t.date <= addDays(cycle.start, 4));
  if (inc.length) return { amount: sum(inc, t => t.amount), actual: true };
  return { amount: s.payAmount || 0, actual: false };
}

export function minPaymentEstimate(s, bill, interest = 0) {
  if (bill <= 0) return 0;
  const pct = Math.round(bill * (s.minPct ?? 1) / 100) + interest;
  return Math.min(bill, Math.max(s.minFloor ?? 500, pct));
}

// Full picture of one statement.
export function statementInfo(ctx, st) {
  const { s, txns, cats, snapshots, stmtMeta = {}, today } = ctx;
  const meta = stmtMeta[st.id] || {};
  const charges = cardCharges(txns, cats, st.open, st.close);
  const interest = -sum(txns.filter(t => t.source === 'card' && t.date >= st.open && t.date <= st.close && t.categoryId === SYS.INTEREST), t => t.amount);
  // previous statement unpaid remainder carries into this bill
  let carried = 0;
  if (!ctx._noCarry) {
    const prev = statementFor(s, addDays(st.open, -1));
    if (prev.close >= (ctx.firstDate || prev.close)) {
      const pi = statementInfo({ ...ctx, _depth: (ctx._depth || 0) + 1, _noCarry: (ctx._depth || 0) >= 3 }, prev);
      carried = Math.max(0, pi.bill - pi.paid);
    }
  }
  const computed = charges + carried;
  const bill = meta.actualBalance != null ? meta.actualBalance : computed;
  const closed = today > st.close;
  const minimum = meta.minPayment != null ? meta.minPayment : minPaymentEstimate(s, bill, interest);
  // repayments: card credits marked as transfers between this close and the next close
  const next = statementFor(s, addDays(st.close, 1));
  const pays = txns.filter(t => t.source === 'card' && t.amount > 0 && isTransfer(cats, t) && t.date > st.close && t.date <= next.close)
    .sort((a, b) => a.date < b.date ? -1 : 1);
  const paid = sum(pays, t => t.amount);
  let paidFullDate = null, run = 0;
  for (const p of pays) { run += p.amount; if (run >= bill) { paidFullDate = p.date; break; } }
  const paidByDue = sum(pays.filter(p => p.date <= st.due), p => p.amount);
  const late = (today > st.due && paidByDue < Math.min(minimum, bill)) || pays.some(p => p.date > st.due && paidByDue < minimum);
  // cycle it belongs to + the reserve left at the end of that cycle
  const cyc = cycleFor(s, st.close);
  let reserve = null, reserveSrc = null;
  if (meta.reserveCovered) { reserve = bill; reserveSrc = 'ticked'; }
  else {
    const b = balanceOn(cyc.end, snapshots, txns);
    if (b && today > cyc.end) { reserve = Math.max(0, b.balance); reserveSrc = b; }
    else if (b) { reserve = null; reserveSrc = 'cycle not finished'; }
  }
  const covered = reserve == null ? null : Math.min(bill, reserve);
  const shortfall = reserve == null ? null : Math.max(0, bill - reserve);
  const plannedDate = meta.plannedDate || null;
  return { ...st, meta, charges, carried, interest, bill, computed, closed, minimum, pays, paid, paidFullDate, paidByDue, late,
    cycle: cyc, fundingCycle: cycleFor(s, st.due), reserve, reserveSrc, covered, shortfall, plannedDate,
    plannedLate: plannedDate ? plannedDate > st.due : false, fullyPaid: paid >= bill && bill > 0 };
}

// Monthly interest estimate on what is left unpaid (simple: balance × APR / 12).
export function interestEstimate(apr, carried) { if (!apr || carried <= 0) return null; return Math.round(carried * apr / 100 / 12); }

// Everything for one pay cycle.
export function cycleSummary(ctx, cycle) {
  const { s, txns, cats, fixed = [], today } = ctx;
  const prevC = cycleByKey(s, cycle.prevKey);
  // statement belonging to the previous cycle (its bill is funded in this cycle)
  const prevStmt = statementInfo(ctx, statementFor(s, statementCloseIn(s, prevC)));
  const thisStmt = statementInfo(ctx, statementFor(s, statementCloseIn(s, cycle)));
  const pay = payFor(s, cycle, txns, cats);
  const fixedCurrent = sum(fixed.filter(paidFromCurrent), fixedPerMonth);
  const fixedOccasional = sum(fixed.filter(f => paidFromCurrent(f) && (f.every || 1) > 1), fixedPerMonth);
  const fixedCard = sum(fixed.filter(f => !paidFromCurrent(f)), fixedPerMonth);
  const carriedShortfall = prevStmt.shortfall || 0;
  const safe = pay.amount - fixedCurrent - carriedShortfall;
  const fixedKeys = new Set(fixed.map(f => f.mkey).filter(Boolean));
  const inCycle = txns.filter(t => t.date >= cycle.start && t.date <= cycle.end);
  const variable = -sum(inCycle.filter(t => !t.excluded && catType(cats, t.categoryId) === 'spend' && !fixedKeys.has(t.mkey) && !(t.source === 'current' && !t.categoryId && t.amount > 0)), t => t.amount);
  // card bill so far: charges on the statement that belongs to this cycle, up to today
  const billSoFar = cardCharges(txns, cats, thisStmt.open, today < thisStmt.close ? today : thisStmt.close);
  // set aside: latest balance − current-account fixed costs still to come − unpaid previous card bill still due this cycle
  let setAside = null, setAsideNote = '';
  const bal = ctx.snapshots?.length ? balanceOn(today < cycle.end ? today : cycle.end, ctx.snapshots, txns) : null;
  if (thisStmt.meta.reserveCovered) { setAside = thisStmt.bill; setAsideNote = 'ticked as covered'; }
  else if (bal) {
    const ref = today < cycle.end ? today : cycle.end;
    const dueLeft = sum(fixed.filter(f => paidFromCurrent(f) && fixedDueIn(f, ref, cycle.end)), f => f.amount);
    const prevLeft = prevStmt.due > ref ? Math.max(0, prevStmt.bill - prevStmt.paid) : 0;
    setAside = bal.balance - dueLeft - prevLeft;
    setAsideNote = `balance ${bal.balance} − fixed still due ${dueLeft} − last card bill still to pay ${prevLeft}`;
  }
  return { cycle, pay, fixedCurrent, fixedOccasional, fixedCard, carriedShortfall, safe, variable, remaining: safe - variable, prevStmt, thisStmt, billSoFar, setAside, setAsideNote, balance: bal };
}
export function statementCloseIn(s, cycle) {
  // the statement whose closing date falls inside the cycle (fallback: cycle end)
  const { y, m } = parts(cycle.start);
  for (const k of [0, 1]) { const t = addMonths(y, m, k); const st = statementAt(s, t.y, t.m); if (st.close >= cycle.start && st.close <= cycle.end) return st.close; }
  return cycle.end;
}
// Fixed costs can repeat every month (every = 1) or every N months from `nextDue` (e.g. yearly = 12).
// "other" source = another card whose bill is paid from the current account.
export const paidFromCurrent = f => (f.source || 'current') !== 'card';
export const fixedPerMonth = f => Math.round(f.amount / Math.max(1, f.every || 1));
export function isFixedDueOn(f, date) {
  const { y, m, d } = parts(date);
  const every = Math.max(1, f.every || 1);
  if (every > 1 && f.nextDue) {
    const a = parts(f.nextDue);
    const diff = (y * 12 + m) - (a.y * 12 + a.m);
    if (diff % every !== 0) return false;
    return d === Math.min(a.d, daysInMonth(y, m));
  }
  return d === Math.min(f.dueDay || 1, daysInMonth(y, m));
}
export function fixedDueIn(f, after, to) {
  // is a payment of this fixed cost due strictly after `after` and on/before `to`?
  for (let d = addDays(after, 1); d <= to; d = addDays(d, 1)) if (isFixedDueOn(f, d)) return true;
  return false;
}
export function nextFixedDate(f, from) {
  for (let d = from, i = 0; i < 800; i++, d = addDays(d, 1)) if (isFixedDueOn(f, d)) return d;
  return null;
}

// Projection for a due date: balance if paying in full vs minimum.
export function dueProjection(ctx, info) {
  const { s, txns, cats, fixed = [], snapshots, today } = ctx;
  const ref = today;
  const b = balanceOn(ref, snapshots, txns);
  if (!b || info.due < ref) return null;
  let bal = b.balance;
  // expected pay between now and due date (if not yet received)
  // paydays between now and the due date (not yet received)
  let c = cycleByKey(s, cycleFor(s, ref).nextKey);
  while (c.start <= info.due) { bal += payFor(s, c, txns, cats).amount; c = cycleByKey(s, c.nextKey); }
  bal -= sum(fixed.filter(f => paidFromCurrent(f) && fixedDueIn(f, ref, info.due)), f => f.amount);
  const left = Math.max(0, info.bill - info.paid);
  const minLeft = Math.max(0, info.minimum - info.paid);
  return { start: b, full: bal - left, min: bal - minLeft, carried: left - minLeft, interest: interestEstimate(s.apr, left - minLeft) };
}
