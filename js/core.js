// App state, persistence and small UI helpers shared by all screens.
import { db } from './db.js';
import { DEFAULT_CATEGORIES, matchTransfers, SYS, prepareRow } from './logic.js';
import { resolveRule } from './merchant.js';
import { esc, todayISO, uid } from './util.js';

export const DEFAULT_SETTINGS = {
  payDay: 25, payAmount: 0, payShift: 'before', region: 'ew',
  statementDay: 10, dueDay: 5, dueShift: 'none', apr: null, minPct: 1, minFloor: 500,
  periodMode: 'cycle', payOverrides: {}, dueOverrides: {}, importSource: 'card',
};

export const S = {
  txns: [], settings: { ...DEFAULT_SETTINGS }, categories: [], rules: {}, fixed: [], snapshots: [],
  stmtMeta: {}, mappings: {}, meta: {}, ui: { route: 'home', params: {} },
};

export async function loadAll() {
  const [txns, kv] = await Promise.all([db.allTxns(), db.allKV()]);
  S.txns = txns || [];
  S.settings = { ...DEFAULT_SETTINGS, ...(kv.settings || {}) };
  S.categories = kv.categories?.length ? kv.categories : DEFAULT_CATEGORIES.map(c => ({ ...c }));
  S.rules = kv.rules || {}; S.fixed = kv.fixed || []; S.snapshots = kv.snapshots || [];
  S.stmtMeta = kv.stmtMeta || {}; S.mappings = kv.mappings || {}; S.meta = kv.meta || {};
  if (!kv.categories) await db.set('categories', S.categories);
}
export const save = {
  settings: () => db.set('settings', S.settings), categories: () => db.set('categories', S.categories),
  rules: () => db.set('rules', S.rules), fixed: () => db.set('fixed', S.fixed), snapshots: () => db.set('snapshots', S.snapshots),
  stmtMeta: () => db.set('stmtMeta', S.stmtMeta), mappings: () => db.set('mappings', S.mappings), meta: () => db.set('meta', S.meta),
};
export async function putTxns(list) {
  const byId = new Map(S.txns.map(t => [t.id, t]));
  for (const t of list) byId.set(t.id, t);
  S.txns = [...byId.values()];
  await db.putTxns(list);
}
export async function deleteTxns(ids) {
  const set = new Set(ids);
  // un-pair partners
  const partners = S.txns.filter(t => t.pairId && set.has(t.pairId) && !set.has(t.id)).map(t => ({ ...t, pairId: null }));
  S.txns = S.txns.filter(t => !set.has(t.id));
  await db.deleteTxns(ids);
  if (partners.length) await putTxns(partners);
}

export function today() { return S.meta.fakeToday || todayISO(); }
export const cat = id => S.categories.find(c => c.id === id);
export const catName = id => id ? (cat(id)?.name || 'Unknown') : 'To categorise';
export const subName = (catId, subId) => (cat(catId)?.subs || []).find(x => x.id === subId)?.name || null;
export const fullCatName = (catId, subId) => { const n = subName(catId, subId); return catName(catId) + (n ? ' › ' + n : ''); };
export const subOptions = (catId, selected, none = 'No subcategory') => `<option value="">${none}</option>` +
  (cat(catId)?.subs || []).map(x => `<option value="${esc(x.id)}" ${x.id === selected ? 'selected' : ''}>${esc(x.name)}</option>`).join('');
export const catColour = id => id ? (cat(id)?.colour || '#999') : '#bdbdbd';
export const sourceName = s => s === 'card' ? 'Credit card' : 'Current account';
export const sortedCats = (types = ['spend', 'income', 'transfer']) => S.categories.filter(c => types.includes(c.type)).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

// Run auto transfer matching across everything; returns number of pairs made.
export async function runMatching() {
  const pairs = matchTransfers(S.txns);
  const upd = [];
  for (const [o, i] of pairs) {
    upd.push({ ...o, categoryId: SYS.TRANSFER, pairId: i.id }, { ...i, categoryId: SYS.TRANSFER, pairId: o.id });
  }
  if (upd.length) await putTxns(upd);
  return pairs.length;
}

// Save a merchant rule and apply it to matching transactions that weren't set by hand.
// subId: undefined = keep the rule's current subcategory (if still valid for this category), null = none.
export async function setRule(mkey, name, categoryId, subId) {
  const existing = S.rules[mkey] || {};
  let sid = subId === undefined ? (existing.categoryId === categoryId ? existing.subId || null : null) : subId;
  if (sid && !(cat(categoryId)?.subs || []).some(x => x.id === sid)) sid = null;
  S.rules[mkey] = { ...existing, key: mkey, name: name || existing.name || mkey, categoryId, subId: sid };
  await save.rules();
  const keys = new Set([mkey, ...Object.values(S.rules).filter(r => resolveRule(S.rules, r.key)?.key === mkey).map(r => r.key)]);
  const upd = S.txns.filter(t => keys.has(t.mkey) && !t.catManual && !t.pairId).map(t => ({ ...t, categoryId, subId: sid, merchant: S.rules[mkey].name, auto: 'rule' }));
  if (upd.length) await putTxns(upd);
  return upd.length;
}

export function newTxn(row, source, batch) {
  const p = prepareRow(row, source, S.rules);
  return { id: uid('t'), source, date: p.date, raw: p.raw, merchant: p.merchant, mkey: p.mkey, amount: p.amount,
    categoryId: p.categoryId, subId: p.subId || null, auto: p.auto, catManual: false, foreign: row.foreign || null, note: row.note || '',
    status: row.status || 'completed', batch: batch || null, createdAt: Date.now() };
}

// ---------- UI helpers ----------
export const $ = (sel, el = document) => el.querySelector(sel);
export const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
export { esc };

let toastTimer;
export function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

// Bottom sheet. html = inner content; returns the sheet element. onClose optional.
export function sheet(html, { onClose, wide } = {}) {
  closeSheet();
  const wrap = document.createElement('div'); wrap.className = 'sheet-wrap'; wrap.id = 'sheet';
  wrap.innerHTML = `<div class="sheet ${wide ? 'wide' : ''}" role="dialog" aria-modal="true"><div class="grab"></div>${html}</div>`;
  wrap.addEventListener('click', e => { if (e.target === wrap) closeSheet(); });
  wrap._onClose = onClose;
  document.body.appendChild(wrap);
  requestAnimationFrame(() => wrap.classList.add('open'));
  return wrap.querySelector('.sheet');
}
export function closeSheet() {
  const w = $('#sheet'); if (!w) return;
  w.remove(); if (w._onClose) w._onClose();
}
export function confirmSheet(title, body, okLabel = 'OK', danger = false) {
  return new Promise(res => {
    const el = sheet(`<h3>${esc(title)}</h3><p class="muted">${body}</p>
      <div class="row gap"><button class="btn ghost grow" data-x="no">Cancel</button><button class="btn grow ${danger ? 'danger' : 'primary'}" data-x="yes">${esc(okLabel)}</button></div>`,
    { onClose: () => res(false) });
    el.querySelector('[data-x=no]').onclick = () => { closeSheet(); };
    el.querySelector('[data-x=yes]').onclick = () => { const w = $('#sheet'); w._onClose = null; w.remove(); res(true); };
  });
}
export function choiceSheet(title, body, options) {
  // options: [{label, value, cls}]
  return new Promise(res => {
    const el = sheet(`<h3>${esc(title)}</h3>${body ? `<p class="muted">${body}</p>` : ''}
      <div class="stack">${options.map((o, i) => `<button class="btn ${o.cls || ''}" data-i="${i}">${esc(o.label)}</button>`).join('')}
      <button class="btn ghost" data-i="-1">Cancel</button></div>`, { onClose: () => res(null) });
    el.querySelectorAll('[data-i]').forEach(b => b.onclick = () => { const w = $('#sheet'); w._onClose = null; w.remove(); const i = +b.dataset.i; res(i < 0 ? null : options[i].value); });
  });
}

export function catOptions(selected, { includeNone = true, types } = {}) {
  return (includeNone ? `<option value="">To categorise</option>` : '') +
    sortedCats(types).map(c => `<option value="${esc(c.id)}" ${c.id === selected ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
}

// Router
const routes = {};
export function route(name, fn) { routes[name] = fn; }
export function go(name, params = {}, { replace } = {}) {
  S.ui.route = name; S.ui.params = params;
  if (!replace) history.pushState({ name, params }, '', '#' + name);
  render();
}
export function render() {
  const fn = routes[S.ui.route] || routes.home;
  const main = $('#main');
  const scroll = S.ui.keepScroll ? window.scrollY : 0;
  main.innerHTML = '';
  fn(main, S.ui.params || {});
  document.querySelectorAll('.tabbar [data-route]').forEach(b => b.classList.toggle('on', b.dataset.route === tabOf(S.ui.route)));
  window.scrollTo(0, S.ui.keepScroll ? scroll : 0);
  S.ui.keepScroll = false;
}
export function rerender() { S.ui.keepScroll = true; render(); }
function tabOf(r) { return ({ txns: 'txns', import: 'import', review: 'import', mapping: 'import', plan: 'plan', home: 'home' })[r] || 'more'; }
