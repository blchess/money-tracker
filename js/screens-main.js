// Home (dashboard) and Transactions screens, plus the transaction editor.
import { S, route, go, rerender, esc, toast, sheet, closeSheet, choiceSheet, confirmSheet, catOptions, catName, catColour, sourceName, subName, fullCatName, subOptions, cat, save as saveCore,
  putTxns, deleteTxns, setRule, today, save, sortedCats, runMatching } from './core.js';
import { money, fmtDate, fmtShort, diffDays, toPence, moneyInput, isValidISO, groupBy } from './util.js';
import { totals, budgetAlerts, unmatchedTransfers, findRecurring, SYS, catType, dupKey } from './logic.js';
import { periodFor, shiftPeriod, cycleSummary, cycleFor, nextFixedDate, fixedPerMonth } from './cycle.js';
import { merchantKey, tidyMerchant } from './merchant.js';

function periodTitle(p, mode) {
  if (mode === 'month') { const [y, m] = p.key.split('-'); return new Date(Date.UTC(+y, +m - 1, 1)).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }); }
  return `Pay cycle ${fmtDate(p.start, { year: false })} – ${fmtDate(p.end, { year: false })}`;
}
export function periodBar(mode, p, onChange) {
  const el = document.createElement('div'); el.className = 'period';
  el.innerHTML = `<div class="seg"><button data-m="cycle" class="${mode === 'cycle' ? 'on' : ''}">Pay cycle</button><button data-m="month" class="${mode === 'month' ? 'on' : ''}">Month</button></div>
    <div class="pnav"><button class="icon" data-d="-1" aria-label="Previous">‹</button><strong>${esc(periodTitle(p, mode))}</strong><button class="icon" data-d="1" aria-label="Next">›</button></div>`;
  el.querySelectorAll('[data-m]').forEach(b => b.onclick = () => onChange({ mode: b.dataset.m }));
  el.querySelectorAll('[data-d]').forEach(b => b.onclick = () => onChange({ delta: +b.dataset.d }));
  return el;
}

// ---------- shared alerts ----------
export function alertsHtml() {
  const out = [];
  const uncats = S.txns.filter(t => !t.categoryId);
  const dups = S.txns.filter(t => t.dupOf && !t.dupResolved);
  const unmatched = unmatchedTransfers(S.txns);
  const lb = S.meta.lastBackup;
  if (S.txns.length && (!lb || diffDays(today(), lb.slice(0, 10)) >= 30)) out.push(`<button class="alert warn" data-go="backup">💾 ${lb ? `Last backup ${diffDays(today(), lb.slice(0, 10))} days ago` : 'No backup yet'} — back up now</button>`);
  if (dups.length) out.push(`<button class="alert warn" data-go="dups">⚠️ ${dups.length} possible duplicate${dups.length > 1 ? 's' : ''} to check</button>`);
  if (unmatched.length) out.push(`<button class="alert info" data-go="transfers">🔁 ${unmatched.length} card payment${unmatched.length > 1 ? 's' : ''} / transfer${unmatched.length > 1 ? 's' : ''} need a decision</button>`);
  if (uncats.length) out.push(`<button class="alert info" data-go="tocat">🏷️ ${uncats.length} to categorise</button>`);
  for (const f of S.fixed.filter(f => (f.every || 1) > 1)) {
    const n = nextFixedDate(f, today()); const days = n ? diffDays(n, today()) : 99;
    if (days <= 31) out.push(`<button class="alert warn" data-go="fixed">📅 ${esc(f.name)} ${money(f.amount)} due ${days === 0 ? 'today' : days === 1 ? 'tomorrow' : 'in ' + days + ' days'}</button>`);
  }
  return out.join('');
}
export function wireGo(el) { el.querySelectorAll('[data-go]').forEach(b => b.onclick = () => go(b.dataset.go)); }

// ---------- HOME ----------
route('home', (main) => {
  const s = S.settings, mode = s.periodMode;
  if (!S.ui.homePeriod || S.ui.homePeriod._mode !== mode) S.ui.homePeriod = { ...periodFor(s, mode, today()), _mode: mode };
  let p = S.ui.homePeriod;
  const src = S.ui.homeSource || 'all';
  main.appendChild(periodBar(mode, p, ({ mode: m, delta }) => {
    if (m) { s.periodMode = m; save.settings(); S.ui.homePeriod = null; }
    if (delta) S.ui.homePeriod = { ...shiftPeriod(s, s.periodMode, p, delta), _mode: s.periodMode };
    rerender();
  }));
  const inP = S.txns.filter(t => t.date >= p.start && t.date <= p.end && (src === 'all' || t.source === src));
  const tt = totals(inP, S.categories);
  const fixedByCat = new Map(); for (const f of S.fixed) if (f.categoryId) fixedByCat.set(f.categoryId, (fixedByCat.get(f.categoryId) || 0) + fixedPerMonth(f));
  const alerts = budgetAlerts(tt.byCat, S.categories, 1, fixedByCat);
  const div = document.createElement('div');
  let safeHtml = '';
  if (mode === 'cycle' && S.txns.length) {
    const cs = cycleSummary(ctx(), p);
    safeHtml = `<button class="card tap" data-go="plan"><div class="row between"><span class="muted">Safe to spend this cycle</span><span class="muted small">Plan ›</span></div>
      <div class="big ${cs.remaining < 0 ? 'neg' : ''}">${money(cs.remaining)} <span class="small muted">left of ${money(cs.safe)}</span></div>
      ${meter(cs.variable, cs.safe)}</button>`;
  }
  div.innerHTML = `
    <div class="chips">${['all', 'current', 'card'].map(k => `<button class="chip ${src === k ? 'on' : ''}" data-src="${k}">${k === 'all' ? 'Combined' : sourceName(k)}</button>`).join('')}</div>
    <div class="alerts">${alertsHtml()}${alerts.map(a => `<div class="alert ${a.level === 'over' ? 'bad' : 'warn'}">${a.level === 'over' ? '🔴' : '🟠'} ${esc(a.cat.name)}: ${money(a.spent)} of ${money(a.budget)} budget</div>`).join('')}</div>
    ${!S.txns.length ? `<div class="card empty"><h3>Welcome</h3><p>Import screenshots, a CSV/Excel file, or add a transaction to get started.</p>
      <button class="btn primary" data-go="import">Import transactions</button><p class="small muted">Want to look around first? More › Demo data.</p></div>` : ''}
    ${safeHtml}
    <div class="grid3">
      <div class="card stat"><span class="muted small">Spent</span><strong>${money(tt.spend)}</strong></div>
      <div class="card stat"><span class="muted small">Money in</span><strong>${money(tt.income)}</strong></div>
      <div class="card stat"><span class="muted small">Net</span><strong class="${tt.income - tt.spend < 0 ? 'neg' : ''}">${money(tt.income - tt.spend)}</strong></div>
    </div>
    <div class="card"><div class="row between"><h3>By category</h3><button class="link" data-go="categories">Budgets</button></div>
      ${catBars(tt.byCat)}</div>
    ${recurringTeaser()}
  `;
  main.appendChild(div);
  wireGo(div);
  div.querySelectorAll('[data-src]').forEach(b => b.onclick = () => { S.ui.homeSource = b.dataset.src; rerender(); });
  div.querySelectorAll('[data-cat]').forEach(b => b.onclick = () => { S.ui.txnFilter = { cat: b.dataset.cat, from: p.start, to: p.end, src }; go('txns'); });
});

export function ctx() {
  return { s: S.settings, txns: S.txns, cats: S.categories, fixed: S.fixed, snapshots: S.snapshots, stmtMeta: S.stmtMeta, today: today(),
    firstDate: S.txns.reduce((m, t) => !m || t.date < m ? t.date : m, null) };
}

export function meter(v, max, colour) {
  const pct = max > 0 ? Math.min(100, Math.round(v / max * 100)) : (v > 0 ? 100 : 0);
  return `<div class="meter ${v > max ? 'over' : pct >= 80 ? 'near' : ''}"><span style="width:${pct}%;${colour ? `background:${colour}` : ''}"></span></div>`;
}
function catBars(byCat) {
  const rows = [...byCat.entries()].filter(([, v]) => v !== 0).sort((a, b) => b[1] - a[1]);
  const budgeted = S.categories.filter(c => c.budget && c.type === 'spend' && !byCat.has(c.id));
  if (!rows.length && !budgeted.length) return '<p class="muted small">No spending in this period.</p>';
  const max = Math.max(...rows.map(r => r[1]), 1);
  return [...rows, ...budgeted.map(c => [c.id, 0])].map(([id, v]) => {
    const c = S.categories.find(x => x.id === id);
    const b = c?.budget || 0;
    return `<button class="catrow" data-cat="${esc(id || '__none')}">
      <span class="dot" style="background:${catColour(id)}"></span><span class="grow">${esc(catName(id))}</span>
      <span class="amt">${money(v)}${b ? `<small class="muted"> / ${money(b)}</small>` : ''}</span>
      ${b ? meter(v, b, catColour(id)) : `<div class="meter thin"><span style="width:${Math.max(2, v / max * 100)}%;background:${catColour(id)}"></span></div>`}
    </button>`;
  }).join('');
}
function recurringTeaser() {
  const r = findRecurring(S.txns, S.categories, { today: today(), fixed: S.fixed }).filter(x => !x.stale && !x.isFixed);
  if (!r.length) return '';
  return `<button class="card tap" data-go="recurring"><div class="row between"><h3>Recurring charges found</h3><span class="muted">›</span></div>
    <p class="small muted">${r.slice(0, 3).map(x => `${esc(x.merchant)} ${money(x.amount)}/${x.freq.replace('ly', '')}`).join(' · ')}${r.length > 3 ? ` +${r.length - 3} more` : ''}</p></button>`;
}

// ---------- TRANSACTIONS ----------
route('txns', (main) => {
  const f = S.ui.txnFilter ||= { src: 'all' };
  const el = document.createElement('div');
  let list = S.txns.filter(t => (f.src === 'all' || !f.src || t.source === f.src));
  if (f.cat === '__none') list = list.filter(t => !t.categoryId);
  else if (f.cat) list = list.filter(t => t.categoryId === f.cat);
  if (f.cat && f.sub) list = list.filter(t => f.sub === '__none' ? !t.subId : t.subId === f.sub);
  if (f.from) list = list.filter(t => t.date >= f.from && t.date <= f.to);
  if (f.q) { const q = f.q.toLowerCase(); list = list.filter(t => (t.merchant + ' ' + t.raw + ' ' + (t.note || '')).toLowerCase().includes(q) || moneyInput(Math.abs(t.amount)).includes(q)); }
  list.sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : (b.createdAt || 0) - (a.createdAt || 0));
  const shown = list.slice(0, S.ui.txnLimit || 200);
  el.innerHTML = `
    <div class="seg full">${['current', 'card', 'all'].map(k => `<button data-src="${k}" class="${(f.src || 'all') === k ? 'on' : ''}">${k === 'all' ? 'All' : sourceName(k)}</button>`).join('')}</div>
    <div class="row gap"><input type="search" class="grow" placeholder="Search" value="${esc(f.q || '')}" id="q">
      <select id="fcat"><option value="">All categories</option><option value="__none" ${f.cat === '__none' ? 'selected' : ''}>To categorise</option>${sortedCats().map(c => `<option value="${c.id}" ${f.cat === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div>
    ${f.cat && (cat(f.cat)?.subs || []).length ? `<select id="fsub"><option value="">All subcategories</option><option value="__none" ${f.sub === '__none' ? 'selected' : ''}>No subcategory</option>${cat(f.cat).subs.map(x => `<option value="${x.id}" ${f.sub === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>` : ''}
    ${f.from ? `<div class="chips"><button class="chip on" id="clrdates">${fmtShort(f.from)} – ${fmtShort(f.to)} ✕</button></div>` : ''}
    <p class="small muted">${list.length} transaction${list.length === 1 ? '' : 's'} · net ${money(list.reduce((a, t) => a + (t.excluded || catType(S.categories, t.categoryId) === 'transfer' ? 0 : t.amount), 0), { sign: true })}</p>
    <div class="txlist">${txGroups(shown)}</div>
    ${list.length > shown.length ? `<button class="btn ghost" id="more">Show more</button>` : ''}
    <button class="fab" data-go="manual" aria-label="Add transaction">＋</button>`;
  main.appendChild(el);
  wireGo(el);
  el.querySelectorAll('[data-src]').forEach(b => b.onclick = () => { f.src = b.dataset.src; rerender(); });
  const q = el.querySelector('#q'); q.oninput = () => { clearTimeout(q._t); q._t = setTimeout(() => { f.q = q.value; rerender(); setTimeout(() => { const n = document.querySelector('#q'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 0); }, 350); };
  el.querySelector('#fcat').onchange = e => { f.cat = e.target.value; f.sub = ''; rerender(); };
  el.querySelector('#fsub')?.addEventListener('change', e => { f.sub = e.target.value; rerender(); });
  el.querySelector('#clrdates')?.addEventListener('click', () => { delete f.from; delete f.to; rerender(); });
  el.querySelector('#more')?.addEventListener('click', () => { S.ui.txnLimit = (S.ui.txnLimit || 200) + 200; rerender(); });
  el.querySelectorAll('[data-tx]').forEach(b => b.onclick = () => editTxn(b.dataset.tx));
});

export function txRow(t) {
  const tr = catType(S.categories, t.categoryId) === 'transfer';
  return `<button class="tx ${tr || t.excluded ? 'transfer' : ''}" data-tx="${t.id}">
    <span class="dot" style="background:${catColour(t.categoryId)}"></span>
    <span class="grow"><span class="m">${esc(t.merchant || t.raw)}</span>
      <span class="small muted">${t.categoryId ? esc(fullCatName(t.categoryId, t.subId)) : '<b class="todo">To categorise</b>'} · ${t.source === 'card' ? 'Card' : 'Current'}${t.pairId ? ' · matched' : ''}${t.foreign ? ' · ' + esc(t.foreign) : ''}${t.status === 'pending' ? ' · pending' : ''}${t.excluded ? ' · <b>not counted</b>' : ''}</span></span>
    <span class="amt ${t.amount > 0 ? 'pos' : ''}">${money(t.amount, { sign: true })}</span></button>`;
}
export function txGroups(list) {
  if (!list.length) return '<p class="muted">Nothing here yet.</p>';
  const g = groupBy(list, t => t.date);
  return [...g.entries()].map(([d, ts]) => `<div class="dhead">${fmtDate(d, { dow: true })}</div>${ts.map(txRow).join('')}`).join('');
}

// ---------- categorise (just this one / always) ----------
export async function categorise(t, categoryId, subId) {
  const others = S.txns.filter(x => x.mkey === t.mkey && x.id !== t.id);
  const label = subId !== undefined ? fullCatName(categoryId, subId) : catName(categoryId);
  const choice = await choiceSheet(label, `For <b>${esc(t.merchant)}</b>${others.length ? ` (${others.length} other transaction${others.length > 1 ? 's' : ''})` : ''}:`, [
    { label: `Always for ${t.merchant}`, value: 'always', cls: 'primary' }, { label: 'Just this one', value: 'one' }]);
  if (!choice) return false;
  const keepSub = subId !== undefined ? subId : (t.categoryId === categoryId ? t.subId || null : null);
  if (choice === 'always') {
    await putTxns([{ ...t, categoryId, subId: keepSub, catManual: false, auto: 'rule' }]);
    const n = await setRule(t.mkey, t.merchant, categoryId, keepSub);
    toast(`Saved rule · ${n} transaction${n === 1 ? '' : 's'} updated`);
  } else {
    await putTxns([{ ...t, categoryId, subId: keepSub, catManual: true }]);
    toast('Saved');
  }
  if (categoryId === SYS.TRANSFER) await runMatching();
  return true;
}

// Add a subcategory to a category; returns its id.
export async function addSub(catId) {
  const c = cat(catId); if (!c) return null;
  return new Promise(res => {
    const el = sheet(`<h3>New subcategory in ${esc(c.name)}</h3><label>Name<input id="ns-n" placeholder="e.g. Tesco"></label>
      <button class="btn primary" id="ns-save">Add</button>`, { onClose: () => res(null) });
    el.querySelector('#ns-n').focus();
    el.querySelector('#ns-save').onclick = async () => {
      const name = el.querySelector('#ns-n').value.trim(); if (!name) return toast('Give it a name');
      const id = 's' + Date.now().toString(36);
      c.subs = [...(c.subs || []), { id, name, budget: 0 }]; await saveCore.categories();
      const w = document.getElementById('sheet'); w._onClose = null; w.remove(); res(id);
    };
  });
}

export function editTxn(id) {
  const t = S.txns.find(x => x.id === id); if (!t) return;
  const partner = t.pairId && S.txns.find(x => x.id === t.pairId);
  const el = sheet(`
    <h3>${esc(t.merchant)}</h3>
    <p class="small muted">${esc(sourceName(t.source))} · original text: “${esc(t.raw)}”${t.foreign ? ' · ' + esc(t.foreign) : ''}</p>
    <label>Category<div class="catgrid">${sortedCats().map(c => `<button class="catpick ${c.id === t.categoryId ? 'on' : ''}" data-c="${c.id}"><span class="dot" style="background:${c.colour}"></span>${esc(c.name)}</button>`).join('')}</div></label>
    ${t.categoryId && cat(t.categoryId)?.type === 'spend' ? `<label>Subcategory<div class="subpick">${(cat(t.categoryId).subs || []).map(x => `<button class="chip ${x.id === t.subId ? 'on' : ''}" data-sub="${esc(x.id)}">${esc(x.name)}</button>`).join('')}
      ${t.subId ? '<button class="chip" data-sub="">None</button>' : ''}<button class="chip add" data-newsub="1">＋ New</button></div></label>` : ''}
    <div class="card excl"><label class="check"><input type="checkbox" id="e-x" ${t.excluded ? 'checked' : ''}> Don't count in spending or budgets</label>
      <div class="seg full" id="e-xr" ${t.excluded ? '' : 'hidden'}>${[['one-off', 'One-off'], ['reimbursed', 'Will be reimbursed']].map(([v, l]) => `<button data-xr="${v}" class="${(t.excluded || 'one-off') === v ? 'on' : ''}">${l}</button>`).join('')}</div>
      <p class="small muted">It still counts towards the card bill and your balance.</p></div>
    ${partner ? `<p class="small">🔁 Matched with ${esc(sourceName(partner.source))} ${money(partner.amount, { sign: true })} on ${fmtDate(partner.date)}. <button class="link" id="unpair">Unmatch</button></p>` : ''}
    <details ${S.ui.openEdit ? 'open' : ''}><summary>Edit details</summary>
      <label>Date<input type="date" id="e-date" value="${t.date}"></label>
      <label>Merchant name<input id="e-m" value="${esc(t.merchant)}"></label>
      <label>Amount<div class="row gap"><input id="e-a" inputmode="decimal" value="${moneyInput(Math.abs(t.amount))}" class="grow">
        <div class="seg small"><button data-dir="-1" class="${t.amount < 0 ? 'on' : ''}">Out</button><button data-dir="1" class="${t.amount >= 0 ? 'on' : ''}">In</button></div></div></label>
      <label>Account<select id="e-s"><option value="current" ${t.source === 'current' ? 'selected' : ''}>Current account</option><option value="card" ${t.source === 'card' ? 'selected' : ''}>Credit card</option></select></label>
      <label>Note<input id="e-n" value="${esc(t.note || '')}"></label>
      <div class="row gap"><button class="btn danger grow" id="del">Delete</button><button class="btn primary grow" id="savebtn">Save details</button></div>
    </details>`);
  let dir = t.amount < 0 ? -1 : 1;
  el.querySelectorAll('[data-dir]').forEach(b => b.onclick = () => { dir = +b.dataset.dir; el.querySelectorAll('[data-dir]').forEach(x => x.classList.toggle('on', x === b)); });
  el.querySelectorAll('[data-c]').forEach(b => b.onclick = async () => {
    closeSheet();
    if (await categorise(S.txns.find(x => x.id === t.id) || t, b.dataset.c)) {
      rerender();
      const now = S.txns.find(x => x.id === t.id);
      if (now && !now.subId && (cat(now.categoryId)?.subs || []).length) editTxn(t.id); // offer the subcategory next
    }
  });
  el.querySelectorAll('[data-sub]').forEach(b => b.onclick = async () => { closeSheet(); if (await categorise(S.txns.find(x => x.id === t.id) || t, t.categoryId, b.dataset.sub || null)) rerender(); });
  el.querySelector('[data-newsub]')?.addEventListener('click', async () => {
    closeSheet(); const id = await addSub(t.categoryId);
    if (id && await categorise(S.txns.find(x => x.id === t.id) || t, t.categoryId, id)) rerender(); else editTxn(t.id);
  });
  const setExcl = async (v) => { const cur = S.txns.find(x => x.id === t.id); await putTxns([{ ...cur, excluded: v || null }]); t.excluded = v || null; rerender(); };
  el.querySelector('#e-x').onchange = async e => { el.querySelector('#e-xr').hidden = !e.target.checked; await setExcl(e.target.checked ? 'one-off' : null); toast(e.target.checked ? 'Not counted in spending' : 'Counted again'); };
  el.querySelectorAll('[data-xr]').forEach(b => b.onclick = async () => { el.querySelectorAll('[data-xr]').forEach(x => x.classList.toggle('on', x === b)); await setExcl(b.dataset.xr); });
  el.querySelector('#unpair')?.addEventListener('click', async () => {
    await putTxns([{ ...t, pairId: null, notTransfer: false, categoryId: null, catManual: false }, { ...partner, pairId: null, categoryId: null, catManual: false }]);
    // mark them so auto-match doesn't instantly re-pair
    const a = S.txns.find(x => x.id === t.id), b = S.txns.find(x => x.id === partner.id);
    await putTxns([{ ...a, notTransfer: true }, { ...b, notTransfer: true }]);
    closeSheet(); toast('Unmatched'); rerender();
  });
  el.querySelector('#savebtn').onclick = async () => {
    const date = el.querySelector('#e-date').value; const a = toPence(el.querySelector('#e-a').value);
    if (!isValidISO(date) || a == null) return toast('Check the date and amount');
    const name = el.querySelector('#e-m').value.trim() || t.merchant;
    const upd = { ...(S.txns.find(x => x.id === t.id) || t), date, amount: Math.abs(a) * dir, source: el.querySelector('#e-s').value, note: el.querySelector('#e-n').value };
    if (name !== t.merchant) { upd.merchant = name; }
    await putTxns([upd]); closeSheet(); toast('Saved'); rerender();
  };
  el.querySelector('#del').onclick = async () => {
    if (await confirmSheet('Delete transaction?', `${esc(t.merchant)} ${money(t.amount, { sign: true })} on ${fmtDate(t.date)}`, 'Delete', true)) { await deleteTxns([t.id]); toast('Deleted'); rerender(); }
  };
}

// ---------- TO CATEGORISE (grouped by merchant) ----------
route('tocat', (main) => {
  const list = S.txns.filter(t => !t.categoryId);
  const g = [...groupBy(list, t => t.mkey).entries()].sort((a, b) => b[1].length - a[1].length);
  const pick = S.ui.tocatPick ||= {};
  const el = document.createElement('div');
  el.innerHTML = `<h2>To categorise</h2><p class="small muted">Pick a category (and a subcategory if you like) for each merchant, then Save. You'll be asked “always” or “just this one”.</p>
    ${g.length ? g.map(([k, ts]) => { const pc = pick[k]?.cat || ''; return `<div class="card">
      <div class="row between"><strong>${esc(ts[0].merchant)}</strong><span class="muted small">${ts.length} × · ${money(ts.reduce((a, t) => a + t.amount, 0), { sign: true })}</span></div>
      <p class="small muted">“${esc(ts[0].raw)}” · ${ts.map(t => fmtShort(t.date)).slice(0, 4).join(', ')}${ts.length > 4 ? '…' : ''}</p>
      <div class="row gap"><select class="grow" data-k="${esc(k)}">${catOptions(pc, {})}</select><button class="btn ghost small" data-open="${ts[0].id}">Details</button></div>
      ${pc && (cat(pc)?.subs || []).length ? `<select data-ks="${esc(k)}">${subOptions(pc, pick[k]?.sub || '', 'No subcategory')}</select>` : ''}
      ${pc ? `<button class="btn primary small" data-save="${esc(k)}">Save</button>` : ''}</div>`; }).join('') : '<p>All done 🎉</p>'}`;
  main.appendChild(el);
  el.querySelectorAll('select[data-k]').forEach(sel => sel.onchange = () => { pick[sel.dataset.k] = { cat: sel.value, sub: '' }; rerender(); });
  el.querySelectorAll('select[data-ks]').forEach(sel => sel.onchange = () => { pick[sel.dataset.ks].sub = sel.value; });
  el.querySelectorAll('[data-save]').forEach(b => b.onclick = async () => {
    const k = b.dataset.save, { cat: c, sub } = pick[k];
    const ts = list.filter(t => t.mkey === k);
    const choice = await choiceSheet(fullCatName(c, sub || null), `${esc(ts[0].merchant)} · ${ts.length} transaction${ts.length > 1 ? 's' : ''}`, [
      { label: `Always for ${ts[0].merchant}`, value: 'always', cls: 'primary' }, { label: ts.length > 1 ? `Just these ${ts.length}` : 'Just this one', value: 'one' }]);
    if (!choice) return;
    if (choice === 'always') await setRule(k, ts[0].merchant, c, sub || null);
    await putTxns(ts.map(t => ({ ...(S.txns.find(x => x.id === t.id) || t), categoryId: c, subId: sub || null, catManual: choice === 'one' })));
    if (c === SYS.TRANSFER) await runMatching();
    delete pick[k]; toast('Saved'); rerender();
  });
  el.querySelectorAll('[data-open]').forEach(b => b.onclick = () => editTxn(b.dataset.open));
});

// ---------- DUPLICATES ----------
route('dups', (main) => {
  const dups = S.txns.filter(t => t.dupOf && !t.dupResolved);
  const el = document.createElement('div');
  el.innerHTML = `<h2>Possible duplicates</h2><p class="small muted">Same account, date, amount and merchant. Two identical purchases can be real, so nothing is deleted unless you say so.</p>
    ${dups.length ? dups.map(t => { const o = S.txns.find(x => x.id === t.dupOf); return `<div class="card">
      <div class="pair">${miniTx(o, 'Saved earlier')}${miniTx(t, 'Imported later')}</div>
      <div class="row gap"><button class="btn ghost grow" data-keep="${t.id}">Keep both</button><button class="btn danger grow" data-del="${t.id}">Delete later one</button></div></div>`; }).join('') : '<p>Nothing to check 🎉</p>'}`;
  main.appendChild(el);
  el.querySelectorAll('[data-keep]').forEach(b => b.onclick = async () => { const t = S.txns.find(x => x.id === b.dataset.keep); await putTxns([{ ...t, dupResolved: true }]); rerender(); });
  el.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => { await deleteTxns([b.dataset.del]); toast('Deleted'); rerender(); });
});
export function miniTx(t, label) {
  if (!t) return `<div class="mini"><span class="small muted">${label}</span><p class="muted">(already deleted)</p></div>`;
  return `<div class="mini"><span class="small muted">${esc(label)}</span><strong>${esc(t.merchant)}</strong><span>${money(t.amount, { sign: true })}</span>
    <span class="small muted">${fmtDate(t.date)} · ${t.source === 'card' ? 'Card' : 'Current'}</span><span class="small muted">“${esc(t.raw)}”</span></div>`;
}

// ---------- TRANSFERS needing a decision ----------
route('transfers', (main) => {
  const list = unmatchedTransfers(S.txns);
  const el = document.createElement('div');
  el.innerHTML = `<h2>Card payments & transfers</h2>
    <p class="small muted">Payments leaving your current account are matched automatically with the same amount arriving on the card within 5 days. These have no partner yet — often because the other side isn't imported.</p>
    ${list.length ? list.map(t => `<div class="card">${miniTx(t, t.source === 'card' ? 'Arrived on card' : 'Left current account')}
      <div class="stack">
        <button class="btn primary" data-yes="${t.id}">Yes, it's a transfer (not spending)</button>
        <button class="btn ghost" data-no="${t.id}">No — ${t.source === 'card' ? 'it’s a refund' : 'it’s spending'}</button>
        <button class="btn ghost small" data-later="${t.id}">Ask me later (other side not imported yet)</button>
      </div></div>`).join('') : '<p>Nothing to decide 🎉</p>'}`;
  main.appendChild(el);
  el.querySelectorAll('[data-yes]').forEach(b => b.onclick = async () => { const t = S.txns.find(x => x.id === b.dataset.yes); await putTxns([{ ...t, categoryId: SYS.TRANSFER, catManual: true, transferOk: true }]); await runMatching(); rerender(); });
  el.querySelectorAll('[data-no]').forEach(b => b.onclick = async () => { const t = S.txns.find(x => x.id === b.dataset.no); await putTxns([{ ...t, notTransfer: true, categoryId: t.categoryId === SYS.TRANSFER ? null : t.categoryId }]); toast('OK — categorise it from “To categorise”'); rerender(); });
  el.querySelectorAll('[data-later]').forEach(b => b.onclick = async () => { const t = S.txns.find(x => x.id === b.dataset.later); await putTxns([{ ...t, categoryId: SYS.TRANSFER, catManual: true, transferOk: true }]); toast('Marked as transfer; it will pair up when the other side is imported'); rerender(); });
});

// ---------- MANUAL ENTRY ----------
route('manual', (main) => {
  const el = document.createElement('div');
  const src = S.settings.importSource || 'card';
  el.innerHTML = `<h2>Add a transaction</h2>
    <div class="card form">
      <label>Account<div class="seg full">${['current', 'card'].map(k => `<button data-src="${k}" class="${src === k ? 'on' : ''}">${sourceName(k)}</button>`).join('')}</div></label>
      <label>Date<input type="date" id="m-date" value="${today()}"></label>
      <label>Merchant / description<input id="m-desc" autocomplete="off" list="merchants" placeholder="e.g. Tesco"></label>
      <datalist id="merchants">${Object.values(S.rules).slice(0, 300).map(r => `<option value="${esc(r.name)}">`).join('')}</datalist>
      <label>Amount (£)<div class="row gap"><input id="m-amt" inputmode="decimal" placeholder="0.00" class="grow">
        <div class="seg"><button data-dir="-1" class="on">Out</button><button data-dir="1">In</button></div></div></label>
      <label>Category<select id="m-cat">${catOptions('')}</select></label>
      <label>Note (optional)<input id="m-note"></label>
      <button class="btn primary" id="m-save">Save</button>
      <button class="btn ghost" id="m-save2">Save and add another</button>
    </div>`;
  main.appendChild(el);
  let dir = -1, source = src;
  el.querySelectorAll('[data-src]').forEach(b => b.onclick = () => { source = b.dataset.src; el.querySelectorAll('[data-src]').forEach(x => x.classList.toggle('on', x === b)); });
  el.querySelectorAll('[data-dir]').forEach(b => b.onclick = () => { dir = +b.dataset.dir; el.querySelectorAll('[data-dir]').forEach(x => x.classList.toggle('on', x === b)); });
  const desc = el.querySelector('#m-desc');
  desc.onchange = () => { const k = merchantKey(tidyMerchant(desc.value)); const r = S.rules[k]; if (r && !el.querySelector('#m-cat').value) el.querySelector('#m-cat').value = r.categoryId || ''; };
  const doSave = async (again) => {
    const { newTxn } = await import('./core.js');
    const date = el.querySelector('#m-date').value, d = desc.value.trim(), a = toPence(el.querySelector('#m-amt').value);
    if (!isValidISO(date) || !d || a == null) return toast('Please fill in date, description and amount');
    const t = newTxn({ date, desc: d, amount: Math.abs(a) * dir, note: el.querySelector('#m-note').value }, source, 'manual');
    const c = el.querySelector('#m-cat').value;
    if (c) { t.categoryId = c; t.catManual = !S.rules[t.mkey]; }
    const dup = S.txns.find(x => dupKey(x) === dupKey(t));
    if (dup && !(await confirmSheet('Possible duplicate', `You already have ${esc(dup.merchant)} ${money(dup.amount, { sign: true })} on ${fmtDate(dup.date)}. Add anyway?`, 'Add anyway'))) return;
    await putTxns([t]); await runMatching();
    toast('Saved');
    if (again) { desc.value = ''; el.querySelector('#m-amt').value = ''; el.querySelector('#m-note').value = ''; desc.focus(); }
    else go('txns');
  };
  el.querySelector('#m-save').onclick = () => doSave(false);
  el.querySelector('#m-save2').onclick = () => doSave(true);
});
