// Transaction rules: categorisation, duplicates, transfer matching, spending totals, recurring finder.
import { diffDays, median, groupBy, addDays, addMonths, clampDay } from './util.js';
import { tidyMerchant, merchantKey, resolveRule, isInterestOrFee, looksLikeCardPayment, looksLikeSalary } from './merchant.js';

export const SYS = { TRANSFER: 'transfer', INCOME: 'income', INTEREST: 'interest' };

export const DEFAULT_CATEGORIES = [
  ['groceries', 'Groceries', '#2e7d32', 40000], ['eating', 'Eating out & coffee', '#ef6c00', 15000],
  ['transport', 'Transport & fuel', '#1565c0', 15000], ['parking', 'Parking & tolls', '#5c6bc0', 3000],
  ['travel', 'Travel & holidays', '#00838f', 0], ['shopping', 'Shopping', '#ad1457', 10000],
  ['household', 'Household & DIY', '#6d4c41', 5000], ['bills', 'Bills & utilities', '#455a64', 0],
  ['phone', 'Phone & internet', '#3949ab', 0], ['insurance', 'Insurance', '#7b1fa2', 0],
  ['subs', 'Subscriptions', '#c62828', 3000], ['health', 'Health & beauty', '#d81b60', 4000],
  ['personal', 'Personal care', '#8e24aa', 4000], ['finance', 'Loans & finance', '#37474f', 0],
  ['union', 'Union & memberships', '#558b2f', 0], ['gifts', 'Gifts & charity', '#f9a825', 0],
  ['fun', 'Entertainment', '#e64a19', 5000], ['cash', 'Cash', '#757575', 0],
  [SYS.INTEREST, 'Card interest & fees', '#b71c1c', 0],
  [SYS.INCOME, 'Income', '#00897b', 0], [SYS.TRANSFER, 'Transfer (not spending)', '#9e9e9e', 0],
].map(([id, name, colour], i) => ({ id, name, colour, budget: 0, order: i, // no budgets in the code: you set them in the app or restore them from your backup
   type: id === SYS.INCOME ? 'income' : id === SYS.TRANSFER ? 'transfer' : 'spend', system: [SYS.TRANSFER, SYS.INCOME, SYS.INTEREST].includes(id) }));

// Fill merchant + category for an incoming row.
export function prepareRow(row, source, rules) {
  const merchant = row.merchant || tidyMerchant(row.desc);
  const mkey = merchantKey(merchant);
  const rule = resolveRule(rules, mkey);
  let categoryId = null, auto = null, subId = null;
  if (rule) { categoryId = rule.categoryId || null; subId = rule.subId || null; auto = 'rule'; }
  else if (source === 'card' && isInterestOrFee(row.desc)) { categoryId = SYS.INTEREST; auto = 'fee'; }
  else if (source === 'current' && row.amount > 0 && looksLikeSalary(row.desc)) { categoryId = SYS.INCOME; auto = 'salary'; }
  return { ...row, source, raw: row.desc, merchant: rule?.name || merchant, mkey: rule ? rule.key : mkey, categoryId, subId, auto };
}

export function dupKey(t) { return `${t.source}|${t.date}|${t.amount}|${t.mkey}`; }

// For each incoming row, list existing transactions / earlier incoming rows that look identical.
export function findDuplicates(incoming, existing) {
  const map = groupBy(existing, dupKey);
  const seen = new Map();
  return incoming.map((r, i) => {
    const k = dupKey(r);
    const hits = [...(map.get(k) || []).map(t => ({ kind: 'saved', t })), ...(seen.get(k) || []).map(j => ({ kind: 'batch', index: j, t: incoming[j] }))];
    if (!seen.has(k)) seen.set(k, []);
    seen.get(k).push(i);
    return hits;
  });
}

// Auto-match card repayments: money leaving current account ↔ same amount arriving on card within 5 days.
export function matchTransfers(txns, { windowDays = 5 } = {}) {
  // only uncategorised items, or ones already marked as transfers (a known shop's refund is never eaten)
  const free = t => !t.pairId && !t.notTransfer && (!t.categoryId || t.categoryId === SYS.TRANSFER);
  const outs = txns.filter(t => t.source === 'current' && t.amount < 0 && free(t));
  const ins = txns.filter(t => t.source === 'card' && t.amount > 0 && free(t));
  const pairs = [];
  const used = new Set();
  // prefer ones that look like card payments, then closest date
  const cands = [];
  for (const o of outs) for (const i of ins) {
    if (i.amount !== -o.amount) continue;
    const d = diffDays(i.date, o.date);
    if (Math.abs(d) > windowDays) continue;
    const score = Math.abs(d) - (looksLikeCardPayment(o.raw, 'current') ? 10 : 0) - (looksLikeCardPayment(i.raw, 'card') ? 10 : 0) + (d < 0 ? 2 : 0);
    cands.push({ o, i, score });
  }
  cands.sort((a, b) => a.score - b.score);
  for (const { o, i } of cands) {
    if (used.has(o.id) || used.has(i.id)) continue;
    used.add(o.id); used.add(i.id);
    pairs.push([o, i]);
  }
  return pairs;
}

// Transfers that need a decision: look like card payments but have no partner.
export function unmatchedTransfers(txns) {
  return txns.filter(t => !t.pairId && !t.notTransfer && !t.transferOk && (
    (t.categoryId === SYS.TRANSFER && !t.transferOneSided) ||
    (!t.catManual && t.categoryId !== SYS.TRANSFER && looksLikeCardPayment(t.raw, t.source) && ((t.source === 'card' && t.amount > 0) || (t.source === 'current' && t.amount < 0)))
  ));
}

export function catType(cats, id) {
  if (!id) return 'spend';
  const c = cats.find(c => c.id === id);
  return c ? c.type : 'spend';
}

// Totals for a set of transactions. Spending is positive pence; refunds reduce their category.
export function totals(txns, cats) {
  const byCat = new Map(); let spend = 0, income = 0, transfers = 0, uncategorised = 0;
  for (const t of txns) {
    if (t.excluded) continue; // one-off / to be reimbursed: not counted
    const type = catType(cats, t.categoryId);
    if (type === 'transfer') { transfers += Math.abs(t.amount); continue; }
    if (type === 'income') { income += t.amount; continue; }
    if (!t.categoryId && t.amount > 0 && t.source === 'current') { income += t.amount; uncategorised++; continue; }
    const k = t.categoryId || '';
    byCat.set(k, (byCat.get(k) || 0) - t.amount);
    spend -= t.amount;
    if (!t.categoryId) uncategorised++;
  }
  return { byCat, spend, income, transfers, uncategorised };
}

// fixedByCat: Map categoryId → fixed costs per month in that category (no "near" warning when the budget is mostly fixed costs).
export function budgetAlerts(byCat, cats, factor = 1, fixedByCat = new Map()) {
  const out = [];
  for (const c of cats) {
    if (!c.budget || c.type !== 'spend') continue;
    const spent = byCat.get(c.id) || 0, b = Math.round(c.budget * factor);
    if (spent > b) out.push({ cat: c, spent, budget: b, level: 'over' });
    else if (spent >= b * 0.8 && (fixedByCat.get(c.id) || 0) < b * 0.8) out.push({ cat: c, spent, budget: b, level: 'near' });
  }
  return out.sort((a, b) => b.spent / b.budget - a.spent / a.budget);
}

// Recurring charge / subscription finder.
export function findRecurring(txns, cats, { today, fixed = [] } = {}) {
  const fixedKeys = new Set(fixed.map(f => f.mkey).filter(Boolean));
  const spends = txns.filter(t => t.amount < 0 && !t.excluded && catType(cats, t.categoryId) === 'spend');
  const out = [];
  for (const [mkey, list] of groupBy(spends, t => t.mkey)) {
    if (!mkey || list.length < 2) continue;
    list.sort((a, b) => a.date < b.date ? -1 : 1);
    const gaps = []; for (let i = 1; i < list.length; i++) gaps.push(diffDays(list[i].date, list[i - 1].date));
    const g = median(gaps);
    let freq = null;
    if (g >= 6 && g <= 8) freq = 'weekly'; else if (g >= 26 && g <= 35) freq = 'monthly';
    else if (g >= 84 && g <= 98) freq = 'quarterly'; else if (g >= 350 && g <= 380) freq = 'yearly';
    if (!freq) continue;
    if (list.length < (freq === 'yearly' ? 2 : freq === 'monthly' ? 2 : 3)) continue;
    const amts = list.map(t => -t.amount); const med = median(amts);
    const steady = amts.filter(a => Math.abs(a - med) <= Math.max(100, med * 0.15)).length / amts.length;
    const gapOk = gaps.filter(x => Math.abs(x - g) <= Math.max(3, g * 0.15)).length / gaps.length;
    if (steady < 0.6 || gapOk < 0.6) continue;
    const last = list[list.length - 1];
    let next = addDays(last.date, g);
    if (freq === 'monthly') { const [y, m, d] = last.date.split('-').map(Number); const n = addMonths(y, m, 1); next = clampDay(n.y, n.m, d); }
    const stale = today && diffDays(today, next) > Math.max(10, g * 0.5);
    out.push({ mkey, merchant: last.merchant, freq, amount: med, count: list.length, last: last.date, next, source: last.source,
      categoryId: last.categoryId, stale, isFixed: fixedKeys.has(mkey), dueDay: +last.date.slice(8) });
  }
  return out.sort((a, b) => (a.stale - b.stale) || b.amount - a.amount);
}

export function fixedMonthly(f) { return f.amount; }

// ---------- subcategories & plan vs actual ----------
// A category may have subs: [{ id, name, budget }]. Transactions, rules and fixed costs carry subId.
export const subsOf = (cats, catId) => cats.find(c => c.id === catId)?.subs || [];
export const subName = (cats, catId, subId) => subsOf(cats, catId).find(s => s.id === subId)?.name || null;
const perMonth = f => Math.round(f.amount / Math.max(1, f.every || 1));

// Plan for each spending category and its subcategories, against actual spending in [from, to].
// Sub plan = its own budget + fixed costs linked to it. Category plan = the category budget, or the sum of its parts.
// "Itemised" categories (some sub has a plan) mark unplanned subs; whole-budget categories just show actuals.
export function planVsActual(txns, cats, fixed, from, to) {
  const spendCats = cats.filter(c => c.type === 'spend').sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const actual = new Map();
  for (const t of txns) {
    if (t.excluded || t.date < from || t.date > to || catType(cats, t.categoryId) !== 'spend') continue;
    const c = t.categoryId || '';
    const sid = t.subId && subsOf(cats, c).some(s => s.id === t.subId) ? t.subId : '';
    const k = c + '|' + sid; actual.set(k, (actual.get(k) || 0) - t.amount);
  }
  const rows = [];
  for (const c of [...spendCats, { id: '', name: 'To categorise', subs: [], budget: 0 }]) {
    const subs = (c.subs || []).map(s => {
      const fx = fixed.filter(f => f.categoryId === c.id && f.subId === s.id);
      return { id: s.id, name: s.name, plan: (s.budget || 0) + fixed.filter(f => f.categoryId === c.id && f.subId === s.id).reduce((a, f) => a + perMonth(f), 0),
        actual: actual.get(c.id + '|' + s.id) || 0, fixedCount: fx.length };
    });
    const otherPlan = c.id ? fixed.filter(f => f.categoryId === c.id && (!f.subId || !(c.subs || []).some(s => s.id === f.subId))).reduce((a, f) => a + perMonth(f), 0) : 0;
    const otherActual = actual.get(c.id + '|') || 0;
    if (otherPlan || otherActual) subs.push({ id: '', name: (c.subs || []).length ? 'Other / no subcategory' : 'No subcategory', plan: otherPlan, actual: otherActual });
    const partsPlan = subs.reduce((a, s) => a + s.plan, 0);
    const plan = c.budget || partsPlan;
    const act = subs.reduce((a, s) => a + s.actual, 0);
    if (!plan && !act) continue;
    const itemised = subs.some(s => s.plan > 0);
    for (const s of subs) s.notPlanned = itemised && !s.plan && s.actual > 0;
    rows.push({ id: c.id, name: c.name, colour: c.colour, plan, actual: act, diff: plan - act, itemised, notPlanned: !plan && act > 0,
      subs: subs.filter(s => s.plan || s.actual).sort((a, b) => (b.plan - a.plan) || (b.actual - a.actual)) });
  }
  const total = { plan: rows.reduce((a, r) => a + r.plan, 0), actual: rows.reduce((a, r) => a + r.actual, 0) };
  total.diff = total.plan - total.actual;
  return { rows, total };
}
