// More: categories, merchant rules, fixed costs, recurring finder, settings, backup, demo data.
import { S, route, go, rerender, esc, toast, sheet, closeSheet, confirmSheet, catOptions, catName, catColour, sourceName, putTxns, subOptions, fullCatName, cat,
  deleteTxns, save, setRule, today, sortedCats, loadAll, newTxn, runMatching, DEFAULT_SETTINGS } from './core.js';
import { money, fmtDate, toPence, moneyInput, uid, diffDays, addDays, iso, parts, addMonths, clampDay, isValidISO } from './util.js';
import { fixedPerMonth, nextFixedDate } from './cycle.js';
import { findRecurring, SYS, DEFAULT_CATEGORIES } from './logic.js';
import { resolveRule, merchantKey } from './merchant.js';
import { db } from './db.js';
import { wireGo, addSub } from './screens-main.js';

route('more', (main) => {
  const el = document.createElement('div');
  const items = [['categories', '🏷️', 'Categories & budgets'], ['merchants', '🏪', 'Merchant rules'], ['fixed', '📌', 'Fixed costs (monthly & yearly)'],
    ['recurring', '🔁', 'Recurring charges finder'], ['tocat', '❓', 'To categorise'], ['transfers', '💳', 'Card payments & transfers'],
    ['dups', '⚠️', 'Possible duplicates'], ['settings', '⚙️', 'Pay & card settings'], ['backup', '💾', 'Backup, restore & storage'], ['about', '🔒', 'Privacy & help']];
  el.innerHTML = `<h2>More</h2><div class="menu">${items.map(([r, i, l]) => `<button data-go="${r}"><span>${i}</span>${l}<span class="muted">›</span></button>`).join('')}</div>`;
  main.appendChild(el); wireGo(el);
});

// ---------- CATEGORIES ----------
route('categories', (main) => {
  const el = document.createElement('div');
  el.innerHTML = `<h2>Categories & budgets</h2><p class="small muted">Monthly budgets apply to each month or pay cycle. Tap a category to rename, recolour, merge or delete it, or to manage its subcategories.</p>
    <div class="list">${sortedCats().map(c => `<button class="lrow" data-c="${c.id}"><span class="dot big" style="background:${c.colour}"></span><span class="grow">${esc(c.name)}${c.system ? ' <small class="muted">(built-in)</small>' : ''}${(c.subs || []).length ? `<br><small class="muted">${c.subs.length} subcategor${c.subs.length === 1 ? 'y' : 'ies'}</small>` : ''}</span>
      <span class="muted small">${c.budget ? money(c.budget) + '/mo' : ''}</span></button>`).join('')}</div>
    <button class="btn primary" id="add">Add category</button>`;
  main.appendChild(el);
  el.querySelectorAll('[data-c]').forEach(b => b.onclick = () => editCat(b.dataset.c));
  el.querySelector('#add').onclick = () => editCat(null);
});
function editCat(id) {
  const c = id ? S.categories.find(x => x.id === id) : { id: null, name: '', colour: '#' + Math.floor(Math.random() * 0xaaaaaa + 0x222222).toString(16).padStart(6, '0'), budget: 0, type: 'spend' };
  const n = id ? S.txns.filter(t => t.categoryId === id).length : 0;
  const el = sheet(`<h3>${id ? 'Edit category' : 'New category'}</h3>
    <label>Name<input id="c-n" value="${esc(c.name)}"></label>
    <div class="row gap"><label class="grow">Colour<input type="color" id="c-c" value="${c.colour}"></label>
      ${c.type === 'spend' ? `<label class="grow">Monthly budget (£)<input id="c-b" inputmode="decimal" value="${c.budget ? moneyInput(c.budget) : ''}" placeholder="none"></label>` : ''}</div>
    <button class="btn primary" id="c-save">Save</button>
    ${id && c.type === 'spend' ? `<h3 class="mt">Subcategories</h3><p class="small muted">Optional. Planned amounts here, plus fixed costs linked to a subcategory, make up the plan in Plan › Plan vs actual.</p>
      <div class="list">${(c.subs || []).map(x => `<button class="lrow" data-sub="${esc(x.id)}"><span class="grow">${esc(x.name)}</span><span class="muted small">${x.budget ? money(x.budget) + '/mo' : ''} ${S.txns.filter(t => t.categoryId === id && t.subId === x.id).length}×</span></button>`).join('') || '<p class="muted small" style="padding:0 14px">None yet.</p>'}</div>
      <button class="btn ghost" id="c-addsub">＋ Add subcategory</button>` : ''}
    ${id && !c.system ? `<details><summary>Merge or delete</summary>
      <label>Merge into (moves ${n} transaction${n === 1 ? '' : 's'} and rules)<select id="c-m"><option value="">Choose…</option>${sortedCats(['spend']).filter(x => x.id !== id).map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select></label>
      <button class="btn ghost" id="c-merge">Merge</button>
      <button class="btn danger" id="c-del">Delete (its ${n} transaction${n === 1 ? '' : 's'} go to “To categorise”)</button></details>` : ''}`);
  el.querySelector('#c-save').onclick = async () => {
    const name = el.querySelector('#c-n').value.trim(); if (!name) return toast('Give it a name');
    const budget = el.querySelector('#c-b') ? (toPence(el.querySelector('#c-b').value) || 0) : 0;
    if (id) Object.assign(c, { name, colour: el.querySelector('#c-c').value, budget: Math.abs(budget) });
    else S.categories.push({ id: uid('c'), name, colour: el.querySelector('#c-c').value, budget: Math.abs(budget), type: 'spend', order: Math.max(...S.categories.filter(x => x.type === 'spend').map(x => x.order ?? 0)) + 0.5 });
    await save.categories(); closeSheet(); toast('Saved'); rerender();
  };
  el.querySelector('#c-addsub')?.addEventListener('click', async () => { closeSheet(); await addSub(id); editCat(id); });
  el.querySelectorAll('[data-sub]').forEach(b => b.onclick = () => editSub(id, b.dataset.sub));
  const moveTo = async (target) => {
    // subcategories travel with a merge; on delete they go
    const keep = target ? x => x : x => ({ ...x, subId: null });
    await putTxns(S.txns.filter(t => t.categoryId === id).map(t => keep({ ...t, categoryId: target })));
    for (const r of Object.values(S.rules)) if (r.categoryId === id) Object.assign(r, keep({ ...r, categoryId: target }));
    S.fixed.forEach(f => { if (f.categoryId === id) Object.assign(f, keep({ ...f, categoryId: target })); });
    if (target && (c.subs || []).length) { const tc = cat(target); tc.subs = [...(tc.subs || []), ...c.subs]; }
    S.categories = S.categories.filter(x => x.id !== id);
    await Promise.all([save.rules(), save.categories(), save.fixed()]);
  };
  el.querySelector('#c-merge')?.addEventListener('click', async () => { const t = el.querySelector('#c-m').value; if (!t) return toast('Choose a category'); await moveTo(t); closeSheet(); toast('Merged'); rerender(); });
  el.querySelector('#c-del')?.addEventListener('click', async () => { if (await confirmSheet('Delete category?', esc(c.name), 'Delete', true)) { await moveTo(null); toast('Deleted'); rerender(); } });
}

function editSub(catId, subId) {
  const c = cat(catId), x = (c.subs || []).find(y => y.id === subId); if (!x) return;
  const n = S.txns.filter(t => t.categoryId === catId && t.subId === subId).length;
  const el = sheet(`<h3>${esc(c.name)} › ${esc(x.name)}</h3>
    <label>Name<input id="sb-n" value="${esc(x.name)}"></label>
    <label>Planned amount per month (£, optional)<input id="sb-b" inputmode="decimal" value="${x.budget ? moneyInput(x.budget) : ''}" placeholder="none"></label>
    <p class="small muted">Fixed costs linked to this subcategory are added to the plan automatically, so only enter extra spending you plan for here (e.g. EV charging, haircut).</p>
    <button class="btn primary" id="sb-save">Save</button>
    <details><summary>Merge or delete</summary>
      <label>Merge into (moves ${n} transaction${n === 1 ? '' : 's'}, rules and fixed costs)<select id="sb-m"><option value="">Choose…</option>${c.subs.filter(y => y.id !== subId).map(y => `<option value="${esc(y.id)}">${esc(y.name)}</option>`).join('')}</select></label>
      <button class="btn ghost" id="sb-merge">Merge</button>
      <button class="btn danger" id="sb-del">Delete (its ${n} transaction${n === 1 ? '' : 's'} keep the category, no subcategory)</button></details>`);
  const back = () => { closeSheet(); editCat(catId); };
  el.querySelector('#sb-save').onclick = async () => {
    const name = el.querySelector('#sb-n').value.trim(); if (!name) return toast('Give it a name');
    x.name = name; x.budget = Math.abs(toPence(el.querySelector('#sb-b').value) || 0); await save.categories(); toast('Saved'); back();
  };
  const moveTo = async (target) => {
    await putTxns(S.txns.filter(t => t.categoryId === catId && t.subId === subId).map(t => ({ ...t, subId: target })));
    for (const r of Object.values(S.rules)) if (r.categoryId === catId && r.subId === subId) r.subId = target;
    S.fixed.forEach(f => { if (f.categoryId === catId && f.subId === subId) f.subId = target; });
    c.subs = c.subs.filter(y => y.id !== subId);
    await Promise.all([save.rules(), save.categories(), save.fixed()]);
  };
  el.querySelector('#sb-merge').onclick = async () => { const t = el.querySelector('#sb-m').value; if (!t) return toast('Choose a subcategory'); await moveTo(t); toast('Merged'); back(); };
  el.querySelector('#sb-del').onclick = async () => { if (await confirmSheet('Delete subcategory?', esc(x.name), 'Delete', true)) { await moveTo(null); toast('Deleted'); editCat(catId); } };
}

// ---------- MERCHANT RULES ----------
route('merchants', (main) => {
  const q = (S.ui.mq || '').toLowerCase();
  const counts = {}; for (const t of S.txns) counts[t.mkey] = (counts[t.mkey] || 0) + 1;
  const rules = Object.values(S.rules).filter(r => !r.mergedInto && (!q || r.name.toLowerCase().includes(q))).sort((a, b) => a.name.localeCompare(b.name));
  const el = document.createElement('div');
  el.innerHTML = `<h2>Merchant rules</h2><p class="small muted">${Object.keys(S.rules).length} saved. These fill in categories on every import.</p>
    <input type="search" id="mq" placeholder="Search" value="${esc(S.ui.mq || '')}">
    <div class="list">${rules.map(r => {
      const merged = Object.values(S.rules).filter(x => x.mergedInto === r.key).length;
      return `<button class="lrow" data-k="${esc(r.key)}"><span class="dot" style="background:${catColour(r.categoryId)}"></span><span class="grow">${esc(r.name)}<br><small class="muted">${esc(fullCatName(r.categoryId, r.subId))}${merged ? ` · +${merged} merged` : ''}</small></span><span class="muted small">${counts[r.key] || 0}×</span></button>`;
    }).join('') || '<p class="muted">No rules yet — they appear when you choose “Always for this merchant”.</p>'}</div>`;
  main.appendChild(el);
  const mq = el.querySelector('#mq'); mq.oninput = () => { clearTimeout(mq._t); mq._t = setTimeout(() => { S.ui.mq = mq.value; rerender(); const n = document.querySelector('#mq'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 300); };
  el.querySelectorAll('[data-k]').forEach(b => b.onclick = () => editRule(b.dataset.k));
});
function editRule(key) {
  const r = S.rules[key];
  const merged = Object.values(S.rules).filter(x => x.mergedInto === key);
  const el = sheet(`<h3>${esc(r.name)}</h3>
    <label>Display name<input id="r-n" value="${esc(r.name)}"></label>
    <label>Category<select id="r-c">${catOptions(r.categoryId)}</select></label>
    <label>Subcategory<select id="r-s">${subOptions(r.categoryId, r.subId)}</select></label>
    <button class="btn primary" id="r-save">Save (updates past transactions too)</button>
    ${merged.length ? `<p class="small muted">Also matches: ${merged.map(x => esc(x.key)).join(', ')}</p>` : ''}
    <details><summary>Merge or delete</summary>
      <label>Merge into another merchant<select id="r-m"><option value="">Choose…</option>${Object.values(S.rules).filter(x => x.key !== key && !x.mergedInto).sort((a, b) => a.name.localeCompare(b.name)).map(x => `<option value="${esc(x.key)}">${esc(x.name)}</option>`).join('')}</select></label>
      <button class="btn ghost" id="r-merge">Merge</button>
      <button class="btn danger" id="r-del">Delete rule (transactions keep their category)</button></details>`);
  el.querySelector('#r-c').onchange = e => { el.querySelector('#r-s').innerHTML = subOptions(e.target.value, null); };
  el.querySelector('#r-save').onclick = async () => {
    const name = el.querySelector('#r-n').value.trim() || r.name, c = el.querySelector('#r-c').value || null;
    r.name = name; await setRule(key, name, c, c ? el.querySelector('#r-s').value || null : null);
    const keys = new Set([key, ...merged.map(x => x.key)]);
    await putTxns(S.txns.filter(t => keys.has(t.mkey)).map(t => ({ ...t, merchant: name })));
    closeSheet(); toast('Saved'); rerender();
  };
  el.querySelector('#r-merge').onclick = async () => {
    const target = el.querySelector('#r-m').value; if (!target) return toast('Choose a merchant');
    const tr = S.rules[target];
    r.mergedInto = target; for (const x of merged) x.mergedInto = target;
    await save.rules();
    const keys = new Set([key, ...merged.map(x => x.key)]);
    await putTxns(S.txns.filter(t => keys.has(t.mkey)).map(t => ({ ...t, mkey: target, merchant: tr.name, categoryId: t.catManual ? t.categoryId : tr.categoryId })));
    closeSheet(); toast(`Merged into ${tr.name}`); rerender();
  };
  el.querySelector('#r-del').onclick = async () => {
    if (!(await confirmSheet('Delete rule?', `Future imports of ${esc(r.name)} will go to “To categorise”.`, 'Delete', true))) return;
    delete S.rules[key]; for (const x of merged) delete x.mergedInto; await save.rules(); toast('Deleted'); rerender();
  };
}

// ---------- FIXED COSTS ----------
const FREQ = [[1, 'Monthly'], [2, 'Every 2 months'], [3, 'Every 3 months'], [6, 'Every 6 months'], [12, 'Yearly']];
const freqName = n => (FREQ.find(f => f[0] === (n || 1)) || [0, `Every ${n} months`])[1];
const SRC = { current: 'Current account', card: 'Credit card', other: 'Other card (paid from current account)' };
route('fixed', (main) => {
  const monthly = S.fixed.filter(f => (f.every || 1) === 1), occasional = S.fixed.filter(f => (f.every || 1) > 1);
  const perMonth = S.fixed.reduce((a, f) => a + fixedPerMonth(f), 0);
  const row = f => {
    const next = nextFixedDate(f, today());
    return `<button class="lrow" data-f="${f.id}"><span class="dot" style="background:${catColour(f.categoryId)}"></span>
      <span class="grow">${esc(f.name)}<br><small class="muted">${(f.every || 1) > 1 ? `${freqName(f.every)} · next ${next ? fmtDate(next) : '—'}` : `Day ${f.dueDay}`} · ${SRC[f.source || 'current'].split(' (')[0]}${f.mkey ? ' · linked' : ''}</small></span>
      <b>${money(f.amount)}${(f.every || 1) > 1 ? `<br><small class="muted">${money(fixedPerMonth(f))}/mo</small>` : ''}</b></button>`;
  };
  const el = document.createElement('div');
  el.innerHTML = `<h2>Fixed costs</h2><p class="small muted">Regular payments: rent, bills, insurance, subscriptions, yearly fees. Safe-to-spend takes off the monthly ones plus 1/12 of yearly ones (and so on) each cycle. Link a merchant so its payments aren't counted twice.</p>
    <div class="fixgroup">Monthly · ${money(monthly.reduce((a, f) => a + f.amount, 0))}</div>
    <div class="list">${[...monthly].sort((a, b) => a.dueDay - b.dueDay).map(row).join('') || '<p class="muted" style="padding:0 14px">None yet.</p>'}</div>
    <div class="fixgroup">Yearly & occasional · ${money(occasional.reduce((a, f) => a + fixedPerMonth(f), 0))}/mo set aside</div>
    <div class="list">${[...occasional].sort((a, b) => (nextFixedDate(a, today()) || '') < (nextFixedDate(b, today()) || '') ? -1 : 1).map(row).join('') || '<p class="muted" style="padding:0 14px">None yet.</p>'}</div>
    <p class="row between"><span>Total per month</span><b>${money(perMonth)}</b></p>
    <button class="btn primary" id="add">Add fixed cost</button>
    <button class="btn ghost" data-go="recurring">Find them from my transactions</button>`;
  main.appendChild(el); wireGo(el);
  el.querySelectorAll('[data-f]').forEach(b => b.onclick = () => editFixed(S.fixed.find(f => f.id === b.dataset.f)));
  el.querySelector('#add').onclick = () => editFixed(null);
});
export function editFixed(f, preset = {}) {
  const x = f || { id: null, name: '', amount: 0, dueDay: 1, every: 1, nextDue: null, source: 'current', categoryId: null, mkey: null, ...preset };
  const merchants = Object.values(S.rules).filter(r => !r.mergedInto).sort((a, b) => a.name.localeCompare(b.name));
  const every = x.every || 1;
  const el = sheet(`<h3>${f ? 'Edit' : 'Add'} fixed cost</h3>
    <label>Name<input id="f-n" value="${esc(x.name)}" placeholder="e.g. Car insurance"></label>
    <div class="row gap"><label class="grow">Amount (£)<input id="f-a" inputmode="decimal" value="${x.amount ? moneyInput(x.amount) : ''}"></label>
      <label class="grow">How often<select id="f-e">${FREQ.map(([n, l]) => `<option value="${n}" ${n === every ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
    <label id="f-dl" ${every > 1 ? 'hidden' : ''}>Day of month<input id="f-d" type="number" min="1" max="31" value="${x.dueDay || 1}"></label>
    <label id="f-nl" ${every > 1 ? '' : 'hidden'}>Next due date<input id="f-nd" type="date" value="${x.nextDue || ''}"></label>
    <label>Paid from<select id="f-s">${Object.entries(SRC).map(([k, l]) => `<option value="${k}" ${(x.source || 'current') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label>Category<select id="f-c">${catOptions(x.categoryId)}</select></label>
    <label>Subcategory<select id="f-sb">${subOptions(x.categoryId, x.subId)}</select></label>
    <label>Linked merchant (optional)<select id="f-m"><option value="">None</option>${x.mkey && !S.rules[x.mkey] ? `<option value="${esc(x.mkey)}" selected>${esc(x.name)}</option>` : ''}${merchants.map(r => `<option value="${esc(r.key)}" ${r.key === x.mkey ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select></label>
    <div class="row gap">${f ? '<button class="btn danger grow" id="f-del">Delete</button>' : ''}<button class="btn primary grow" id="f-save">Save</button></div>`);
  el.querySelector('#f-c').onchange = e => { el.querySelector('#f-sb').innerHTML = subOptions(e.target.value, null); };
  el.querySelector('#f-e').onchange = e => { const n = +e.target.value; el.querySelector('#f-dl').hidden = n > 1; el.querySelector('#f-nl').hidden = n === 1; };
  el.querySelector('#f-save').onclick = async () => {
    const name = el.querySelector('#f-n').value.trim(), a = toPence(el.querySelector('#f-a').value), n = +el.querySelector('#f-e').value;
    let d = +el.querySelector('#f-d').value, nd = el.querySelector('#f-nd').value || null;
    if (n > 1) { if (!isValidISO(nd || '')) return toast('Pick the next due date'); d = +nd.slice(8); }
    if (!name || a == null || !(d >= 1 && d <= 31)) return toast('Fill in name, amount and day (1–31)');
    const rec = { ...x, id: x.id || uid('f'), name, amount: Math.abs(a), dueDay: d, every: n, nextDue: n > 1 ? nd : null, source: el.querySelector('#f-s').value, categoryId: el.querySelector('#f-c').value || null, subId: el.querySelector('#f-c').value ? el.querySelector('#f-sb').value || null : null, mkey: el.querySelector('#f-m').value || null };
    S.fixed = [...S.fixed.filter(y => y.id !== rec.id), rec]; await save.fixed(); closeSheet(); toast('Saved');
    if (S.ui.route === 'fixed') rerender(); else go('fixed');
  };
  el.querySelector('#f-del')?.addEventListener('click', async () => { S.fixed = S.fixed.filter(y => y.id !== x.id); await save.fixed(); closeSheet(); rerender(); });
}

// ---------- RECURRING ----------
route('recurring', (main) => {
  const r = findRecurring(S.txns, S.categories, { today: today(), fixed: S.fixed });
  const el = document.createElement('div');
  el.innerHTML = `<h2>Recurring charges</h2><p class="small muted">Same merchant, similar amount, regular gaps. Needs a few months of data to spot monthly ones.</p>
    ${r.length ? r.map((x, i) => `<div class="card ${x.stale ? 'dim' : ''}"><div class="row between"><strong>${esc(x.merchant)}</strong><b>${money(x.amount)}</b></div>
      <p class="small muted">${x.freq} · ${x.count} payments · last ${fmtDate(x.last)} · ${x.stale ? 'may have stopped' : 'next ~' + fmtDate(x.next)} · ${x.source === 'card' ? 'card' : 'current account'}</p>
      ${x.isFixed ? '<span class="tag ok">In fixed costs</span>' : x.freq === 'monthly' ? `<button class="btn ghost small" data-i="${i}">Add as fixed cost</button>` : ''}</div>`).join('') : '<p class="muted">Nothing regular found yet.</p>'}`;
  main.appendChild(el);
  el.querySelectorAll('[data-i]').forEach(b => b.onclick = () => { const x = r[+b.dataset.i]; editFixed(null, { name: x.merchant, amount: x.amount, dueDay: x.dueDay, source: x.source, categoryId: x.categoryId, subId: S.rules[x.mkey]?.subId || null, mkey: x.mkey }); });
});

// ---------- SETTINGS ----------
route('settings', (main) => {
  const s = S.settings;
  const el = document.createElement('div');
  const shiftSel = (id, v) => `<select id="${id}"><option value="before" ${v === 'before' ? 'selected' : ''}>Move to the working day before</option><option value="after" ${v === 'after' ? 'selected' : ''}>Move to the next working day</option><option value="none" ${v === 'none' ? 'selected' : ''}>Don't move</option></select>`;
  el.innerHTML = `<h2>Pay & card settings</h2>
    <div class="card form"><h3>Pay</h3>
      <div class="row gap"><label class="grow">Payday (day of month)<input id="s-pd" type="number" min="1" max="31" value="${s.payDay}"></label>
        <label class="grow">Usual take-home pay (£)<input id="s-pa" inputmode="decimal" value="${s.payAmount ? moneyInput(s.payAmount) : ''}"></label></div>
      <label>If payday is a weekend or bank holiday${shiftSel('s-ps', s.payShift)}</label>
      <label>Bank holidays<select id="s-rg"><option value="ew" ${s.region === 'ew' ? 'selected' : ''}>England & Wales</option><option value="sco" ${s.region === 'sco' ? 'selected' : ''}>Scotland</option><option value="ni" ${s.region === 'ni' ? 'selected' : ''}>Northern Ireland</option></select></label>
      <p class="small muted">Pay cycle runs from payday to the day before the next payday. Actual pay is used when an Income transaction lands near payday.</p></div>
    <div class="card form"><h3>Credit card</h3>
      <div class="row gap"><label class="grow">Statement date (day)<input id="s-sd" type="number" min="1" max="31" value="${s.statementDay}"></label>
        <label class="grow">Payment due (day)<input id="s-dd" type="number" min="1" max="31" value="${s.dueDay}"></label></div>
      <label>If the due date is a weekend or bank holiday${shiftSel('s-ds', s.dueShift)}</label>
      <label>Interest rate, APR % (optional — shows interest estimates)<input id="s-apr" inputmode="decimal" value="${s.apr ?? ''}" placeholder="e.g. 24.9"></label>
      <div class="row gap"><label class="grow">Minimum payment estimate: % of balance<input id="s-mp" inputmode="decimal" value="${s.minPct}"></label>
        <label class="grow">but at least (£)<input id="s-mf" inputmode="decimal" value="${moneyInput(s.minFloor)}"></label></div>
      <p class="small muted">The estimate adds that month's interest. Enter the real minimum from each statement for accuracy (Plan › statement › Edit).</p></div>
    <button class="btn primary" id="save">Save settings</button>`;
  main.appendChild(el);
  el.querySelector('#save').onclick = async () => {
    const v = id => el.querySelector(id).value;
    const n = (x, lo, hi) => Math.min(hi, Math.max(lo, Math.round(+x || lo)));
    Object.assign(s, { payDay: n(v('#s-pd'), 1, 31), payAmount: Math.abs(toPence(v('#s-pa')) || 0), payShift: v('#s-ps'), region: v('#s-rg'),
      statementDay: n(v('#s-sd'), 1, 31), dueDay: n(v('#s-dd'), 1, 31), dueShift: v('#s-ds'),
      apr: v('#s-apr').trim() ? Math.max(0, parseFloat(v('#s-apr'))) || null : null, minPct: Math.max(0, parseFloat(v('#s-mp')) || 0), minFloor: Math.abs(toPence(v('#s-mf')) || 0) });
    await save.settings(); S.ui.homePeriod = null; S.ui.planPeriod = null; toast('Settings saved');
  };
});

// ---------- BACKUP ----------
route('backup', async (main) => {
  const lb = S.meta.lastBackup;
  const el = document.createElement('div');
  let persisted = null, est = null;
  el.innerHTML = `<h2>Backup & storage</h2>
    <div class="alert bad"><b>Important:</b> your data lives only inside this app on this device. <b>Deleting the Home Screen icon (or clearing Safari website data) can erase it.</b> Keep a backup in the Files app.</div>
    <div class="card"><h3>Backup</h3><p class="small muted">${lb ? `Last backup ${fmtDate(lb.slice(0, 10))} (${diffDays(today(), lb.slice(0, 10))} days ago)` : 'No backup yet'}. You'll be reminded after 30 days.</p>
      <button class="btn primary" id="exp">💾 Save backup to Files</button>
      <p class="small muted">The backup is a .json file with all your data. It's how you move data to your Mac: save it to iCloud Drive, then use Restore on the Mac.</p></div>
    <div class="card"><h3>Restore</h3><p class="small muted">Replaces everything in this app with the backup.</p>
      <label class="btn ghost filebtn">Restore from a backup file<input type="file" id="imp" accept=".json,application/json"></label></div>
    <div class="card"><h3>Storage</h3><p class="small" id="pstat">Checking…</p><button class="btn ghost small" id="persist">Ask to keep data permanently</button></div>
    <div class="card"><h3>Demo data</h3><p class="small muted">Made-up transactions to try the app. Remove before real use (only demo rows are removed).</p>
      <div class="row gap"><button class="btn ghost grow" id="demo">Add demo data</button><button class="btn ghost grow" id="undemo">Remove demo data</button></div></div>
    <button class="btn danger" id="wipe">Erase all data on this device</button>`;
  main.appendChild(el);
  el.querySelector('#exp').onclick = exportBackup;
  el.querySelector('#imp').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) importBackup(f); };
  el.querySelector('#persist').onclick = async () => { const ok = await navigator.storage?.persist?.(); toast(ok ? 'Storage is now persistent' : 'The browser said no — keep regular backups'); rerender(); };
  el.querySelector('#demo').onclick = addDemo;
  el.querySelector('#undemo').onclick = async () => { const ids = S.txns.filter(t => t.batch === 'demo').map(t => t.id); await deleteTxns(ids); S.snapshots = S.snapshots.filter(x => x.src !== 'demo'); S.fixed = S.fixed.filter(f => !f.demo); await save.snapshots(); await save.fixed(); toast(`Removed ${ids.length} demo transactions`); rerender(); };
  el.querySelector('#wipe').onclick = async () => {
    if (!(await confirmSheet('Erase everything?', 'All transactions, rules, categories and settings on this device will be deleted. Make a backup first.', 'Erase', true))) return;
    await db.clearAll(); await loadAll(); S.ui.homePeriod = S.ui.planPeriod = null; toast('Erased'); go('home');
  };
  try { persisted = await navigator.storage?.persisted?.(); est = await navigator.storage?.estimate?.(); } catch { /* */ }
  const ps = el.querySelector('#pstat');
  if (ps) ps.textContent = `${persisted ? '✅ Persistent storage granted.' : '⚠️ Not marked persistent — the system may clear it if space runs low.'}${est ? ` Using ${(est.usage / 1048576).toFixed(1)} MB.` : ''} ${S.txns.length} transactions.`;
});

export async function exportBackup() {
  const data = { app: 'money-tracker', version: 1, exportedAt: new Date().toISOString(),
    txns: S.txns, settings: S.settings, categories: S.categories, rules: S.rules, fixed: S.fixed, snapshots: S.snapshots,
    stmtMeta: S.stmtMeta, mappings: S.mappings };
  const name = `money-tracker-backup-${today()}.json`;
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const file = new File([blob], name, { type: 'application/json' });
  let done = false;
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); done = true; }
    catch (e) { if (e.name === 'AbortError') return toast('Backup cancelled'); }
  }
  if (!done) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000); done = true;
  }
  S.meta.lastBackup = new Date().toISOString(); await save.meta();
  toast('Backup made — choose “Save to Files” if asked'); if (S.ui.route === 'backup') rerender();
}

async function importBackup(f) {
  let data;
  try { data = JSON.parse(await f.text()); } catch { return toast('That isn’t a valid backup file'); }
  if (data.app !== 'money-tracker' || !Array.isArray(data.txns)) return toast('That isn’t a Money Tracker backup');
  if (!(await confirmSheet('Restore backup?', `From ${fmtDate(String(data.exportedAt).slice(0, 10))}: ${data.txns.length} transactions. This <b>replaces</b> everything currently in the app.`, 'Restore', true))) return;
  await db.clearAll();
  await db.putTxns(data.txns);
  for (const k of ['settings', 'categories', 'rules', 'fixed', 'snapshots', 'stmtMeta', 'mappings']) if (data[k] != null) await db.set(k, data[k]);
  await db.set('meta', { ...S.meta, lastBackup: data.exportedAt });
  await loadAll(); S.ui.homePeriod = S.ui.planPeriod = null;
  toast(`Restored ${data.txns.length} transactions`); go('home');
}

// Fake data only.
async function addDemo() {
  const t0 = today(); const { y, m } = parts(t0);
  const rows = [];
  const add = (date, desc, amount, source) => { if (date <= t0) rows.push({ date, desc, amount, source }); };
  for (let k = -3; k <= 0; k++) {
    const a = addMonths(y, m, k), mo = (d) => clampDay(a.y, a.m, d);
    add(mo(28), 'FAKECO LTD SALARY', 210000, 'current');
    add(mo(1), 'DEMO MORTGAGE CO', -85000, 'current');
    add(mo(3), 'FAKELIFE INSURANCE', -3147, 'current');
    add(mo(5), 'DEMO UNION SUBS', -1650, 'current');
    add(mo(9), 'PRETEND MOBILE LTD', -1800, 'card');
    add(mo(12), 'STREAMFLIX SUBSCRIPTION', -1099, 'card');
    for (const [d, v] of [[2, -4312], [9, -3877], [16, -5120], [23, -2965]]) add(mo(d), `GREENGROCER STORES ${1000 + d}`, v, 'card');
    for (const [d, v] of [[4, -340], [11, -385], [19, -310]]) add(mo(d), 'SumUp **FERN CAFE Leeds GBR', v, 'card');
    add(mo(14), 'NORTHWAY PARKING 0042 HARROGATE GBR', -540, 'card');
    add(mo(21), 'MADEUP BOOKS ONLINE', -1499, 'card');
    // card repayment ~15th of next month
    const pm = addMonths(a.y, a.m, 1);
    add(clampDay(pm.y, pm.m, 15), 'HSBC CREDIT CARD', -32000, 'current');
    add(clampDay(pm.y, pm.m, 16), 'PAYMENT RECEIVED - THANK YOU', 32000, 'card');
  }
  add(addDays(t0, -2), 'MADEUP BOOKS ONLINE REFUND', 1499, 'card');
  const txns = rows.map(r => ({ ...newTxn(r, r.source, 'demo') }));
  await putTxns(txns);
  const demoRules = [['greengrocer', 'groceries'], ['fern cafe', 'eating'], ['northway parking', 'parking'], ['fakelife insurance', 'insurance'],
    ['demo union subs', 'union'], ['pretend mobile', 'phone'], ['streamflix subscription', 'subs'], ['madeup books', 'shopping'], ['demo mortgage', 'bills']];
  for (const [k, c] of demoRules) { const t = S.txns.find(x => x.batch === 'demo' && x.mkey === k); if (t) await setRule(t.mkey, t.merchant, c); }
  const refund = S.txns.find(t => t.batch === 'demo' && t.amount > 0 && /REFUND/.test(t.raw)); if (refund) await putTxns([{ ...refund, categoryId: 'shopping', catManual: true }]);
  S.snapshots.push({ date: addDays(t0, -1), balance: 61234, src: 'demo', at: Date.now() }); await save.snapshots();
  if (!S.fixed.length) { S.fixed.push({ id: uid('f'), name: 'Mortgage (demo)', amount: 85000, dueDay: 1, source: 'current', categoryId: 'bills', mkey: S.txns.find(t => /MORTGAGE/.test(t.raw))?.mkey, demo: true }); await save.fixed(); }
  if (!S.settings.payAmount) { S.settings.payAmount = 210000; await save.settings(); }
  const n = await runMatching();
  toast(`Added ${txns.length} demo transactions · ${n} card payments matched`); go('home');
}

// ---------- ABOUT ----------
route('about', (main) => {
  const el = document.createElement('div');
  el.innerHTML = `<h2>Privacy & help</h2>
    <div class="card"><h3>🔒 Your data stays here</h3><p class="small">Everything — screenshots, text reading, transactions — is processed and stored on this device only. The app makes no network requests after it's installed: no analytics, no tracking, no outside fonts or scripts. Screenshots are not kept after import.</p></div>
    <div class="card"><h3>How screenshot import works</h3><ol class="small"><li>In the HSBC app, open the account and scroll the transaction list.</li><li>Take a screenshot, tap it, tap <b>Copy and Delete</b>.</li><li>In this app tap <b>Paste screenshot</b>. Repeat down the list.</li><li>Tap <b>Review</b>, fix anything flagged orange, Save.</li></ol>
      <p class="small muted">Rows above the first date on a screenshot take the last date from the previous screenshot, so add them top of the list first. Overlaps between screenshots show as possible duplicates — nothing is deleted without asking.</p></div>
    <div class="card"><h3>Card bills and pay cycles</h3><p class="small">Each card statement belongs to the pay cycle its closing date falls in. Its bill is paid first from what's left in your current account at the end of that cycle (the reserve); anything missing (shortfall) comes out of the next pay, and is taken off that cycle's safe-to-spend.</p></div>
    <p class="small muted">Version ${window.APP_VERSION || ''}</p>`;
  main.appendChild(el);
});
