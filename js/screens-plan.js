// Plan: cash forecast by pay cycle (or month), card statements, balances.
import { S, route, go, rerender, esc, toast, sheet, closeSheet, confirmSheet, save, today } from './core.js';
import { money, money0, fmtDate, fmtShort, toPence, moneyInput, isValidISO, diffDays, sum } from './util.js';
import { cycleFor, shiftPeriod, periodFor, cycleSummary, statementFor, statementInfo, dueProjection, balanceOn, payDate, isWorkingDay, cycleByKey, fixedDueIn, statementCloseIn, paidFromCurrent, fixedPerMonth } from './cycle.js';
import { totals, catType, planVsActual } from './logic.js';
import { periodBar, ctx, meter } from './screens-main.js';

route('plan', (main) => {
  const s = S.settings, mode = s.periodMode;
  if (!S.ui.planPeriod || S.ui.planPeriod._mode !== mode) S.ui.planPeriod = { ...periodFor(s, mode, today()), _mode: mode };
  const p = S.ui.planPeriod;
  main.appendChild(periodBar(mode, p, ({ mode: m, delta }) => {
    if (m) { s.periodMode = m; save.settings(); S.ui.planPeriod = { ...periodFor(s, m, today()), _mode: m }; S.ui.homePeriod = null; }
    if (delta) S.ui.planPeriod = { ...shiftPeriod(s, s.periodMode, p, delta), _mode: s.periodMode };
    rerender();
  }));
  const el = document.createElement('div');
  const c = ctx();
  if (!s.payAmount && !S.txns.length) el.innerHTML = `<div class="card"><p>Set your pay, payday and card dates first.</p><button class="btn primary" data-go="settings">Open settings</button></div>`;
  const view = S.ui.planView || 'plan';
  el.innerHTML += `<div class="seg full"><button data-pv="plan" class="${view === 'plan' ? 'on' : ''}">Plan vs actual</button><button data-pv="cash" class="${view === 'cash' ? 'on' : ''}">Cash & card</button></div>`;
  if (view === 'plan') el.innerHTML += pvaView(p, mode);
  else { el.innerHTML += mode === 'cycle' ? cycleView(c, p) : monthView(c, p); el.innerHTML += balanceCard(c); }
  main.appendChild(el);
  el.querySelectorAll('[data-go]').forEach(b => b.onclick = () => go(b.dataset.go));
  el.querySelectorAll('[data-pv]').forEach(b => b.onclick = () => { S.ui.planView = b.dataset.pv; rerender(); });
  el.querySelectorAll('details[data-pc]').forEach(d => d.ontoggle = () => { (S.ui.pvaOpen ||= {})[d.dataset.pc] = d.open; });
  el.querySelectorAll('[data-pvtx]').forEach(b => b.onclick = e => { e.preventDefault(); const [c, sb] = b.dataset.pvtx.split('|'); S.ui.txnFilter = { cat: c || '__none', sub: sb || (c ? '__none' : ''), from: p.start, to: p.end, src: 'all' }; go('txns'); });
  el.querySelectorAll('[data-stmt]').forEach(b => b.onclick = () => editStatement(b.dataset.stmt));
  el.querySelectorAll('[data-tick]').forEach(b => b.onchange = async () => { const id = b.dataset.tick; S.stmtMeta[id] = { ...(S.stmtMeta[id] || {}), reserveCovered: b.checked }; await save.stmtMeta(); rerender(); });
  el.querySelectorAll('[data-plan]').forEach(b => b.onchange = async () => { const id = b.dataset.plan; S.stmtMeta[id] = { ...(S.stmtMeta[id] || {}), plannedDate: b.value || null }; await save.stmtMeta(); rerender(); });
  el.querySelector('#addbal')?.addEventListener('click', addBalance);
  el.querySelector('#payday')?.addEventListener('click', () => movePayday(p));
  el.querySelectorAll('[data-delbal]').forEach(b => b.onclick = async () => { S.snapshots = S.snapshots.filter(x => x.date !== b.dataset.delbal); await save.snapshots(); rerender(); });
});

function cycleView(c, p) {
  const cs = cycleSummary(c, p);
  const isNow = today() >= p.start && today() <= p.end;
  const daysLeft = isNow ? diffDays(p.end, today()) + 1 : 0;
  const ts = cs.thisStmt, ps = cs.prevStmt;
  let gap = null;
  if (cs.setAside != null) gap = cs.setAside - cs.billSoFar;
  return `
  <div class="card">
    <div class="row between"><h3>Safe to spend</h3><button class="link small" id="payday">Payday ${fmtShort(p.start)}${S.settings.payOverrides?.[p.key] ? ' (moved)' : ''} ✎</button></div>
    <div class="calc">
      <div><span>Pay ${cs.pay.actual ? '' : '<small class="muted">(expected)</small>'}</span><b>${money(cs.pay.amount)}</b></div>
      <div><span>− Fixed costs from current account${cs.fixedOccasional ? ` <small class="muted">(incl. ${money(cs.fixedOccasional)} set aside for yearly ones)</small>` : ''}</span><b>${money(cs.fixedCurrent)}</b></div>
      <div><span>− Shortfall from last card bill <small class="muted">(due ${fmtShort(ps.due)})</small></span><b>${ps.shortfall == null ? '<span class="muted">?</span>' : money(ps.shortfall)}</b></div>
      <div class="total"><span>Safe to spend</span><b>${money(cs.safe)}</b></div>
      <div><span>Spent so far (both accounts, excl. fixed, transfers & not-counted)</span><b>${money(cs.variable)}</b></div>
      <div class="total"><span>Left${isNow ? ` · ${daysLeft} day${daysLeft === 1 ? '' : 's'} to go` : ''}</span><b class="${cs.remaining < 0 ? 'neg' : 'pos'}">${money(cs.remaining)}</b></div>
    </div>
    ${meter(cs.variable, cs.safe)}
    ${isNow && daysLeft > 0 && cs.remaining > 0 ? `<p class="small muted">About ${money(Math.floor(cs.remaining / daysLeft))} a day.</p>` : ''}
    ${!S.settings.payAmount && !cs.pay.actual ? `<p class="small warntext">Add your usual pay in <button class="link" data-go="settings">Settings</button>.</p>` : ''}
    ${ps.shortfall == null ? `<p class="small muted">Shortfall unknown — enter your current account balance below, or tick “reserve covered” on the last statement.</p>` : ''}
    ${cs.fixedCard ? `<p class="small muted">${money(cs.fixedCard)} of fixed costs are paid by card, so they're in the card bill.</p>` : ''}
  </div>
  <div class="card">
    <h3>This cycle's card bill</h3>
    <p class="small muted">Statement ${fmtShort(ts.open)} – ${fmtShort(ts.close)}, due ${fmtDate(ts.due)}</p>
    <div class="calc">
      <div><span>Card bill so far</span><b>${money(cs.billSoFar)}</b></div>
      <div><span>Set aside ${cs.setAside == null ? '' : '<small class="muted">(from your balance)</small>'}</span><b>${cs.setAside == null ? '<span class="muted">?</span>' : money(cs.setAside)}</b></div>
      ${gap != null ? `<div class="total"><span>${gap >= 0 ? 'Covered, with spare' : 'Short by'}</span><b class="${gap >= 0 ? 'pos' : 'neg'}">${money(Math.abs(gap))}</b></div>` : ''}
    </div>
    ${cs.setAside == null && !ts.meta.reserveCovered ? `<button class="btn ghost small" id="addbal">Enter current account balance</button>` : ''}
    <label class="check small"><input type="checkbox" data-tick="${ts.id}" ${ts.meta.reserveCovered ? 'checked' : ''}> I've set aside enough (reserve covered)</label>
  </div>
  <h3 class="sect">Card statements</h3>
  ${stmtCard(c, ps, 'Last cycle’s bill — paid from this cycle')}
  ${stmtCard(c, ts, 'This cycle’s bill')}
  <details class="card"><summary>Earlier statements</summary>${[1, 2, 3, 4, 5].map(k => {
    const st = statementFor(S.settings, statementCloseIn(S.settings, shiftPeriod(S.settings, 'cycle', p, -1 - k)));
    return stmtCard(c, statementInfo(c, st), '', true);
  }).join('')}</details>`;
}

function monthView(c, p) {
  const inM = S.txns.filter(t => t.date >= p.start && t.date <= p.end);
  const tt = totals(inM, S.categories);
  const fixedCur = sum(S.fixed.filter(paidFromCurrent), fixedPerMonth);
  // statements due in this month
  const due = [];
  for (const k of [-1, 0, 1]) { const st = statementFor(S.settings, shiftPeriod(S.settings, 'month', p, k).start); if (st.due >= p.start && st.due <= p.end && !due.find(x => x.id === st.id)) due.push(st); }
  const infos = due.map(st => statementInfo(c, st));
  const cardDue = sum(infos, i => Math.max(0, i.bill));
  const payInMonth = [];
  let cy = cycleFor(S.settings, p.start); for (let i = 0; i < 2; i++) { if (cy.start >= p.start && cy.start <= p.end) payInMonth.push(cy); cy = cycleByKey(S.settings, cy.nextKey); }
  const expectedPay = sum(payInMonth, x => S.settings.payAmount || 0);
  return `<div class="card"><h3>This month</h3><div class="calc">
    <div><span>Money in so far</span><b>${money(tt.income)}</b></div>
    ${expectedPay ? `<div><span>Expected pay (payday ${payInMonth.map(x => fmtShort(x.start)).join(', ')})</span><b>${money(expectedPay)}</b></div>` : ''}
    <div><span>Fixed costs from current account</span><b>${money(fixedCur)}</b></div>
    <div><span>Card bills due this month</span><b>${money(cardDue)}</b></div>
    <div><span>Spending (by purchase date)</span><b>${money(tt.spend)}</b></div>
  </div><p class="small muted">Switch to Pay cycle to see safe-to-spend and reserves.</p></div>
  ${infos.map(i => stmtCard(c, i, 'Due this month')).join('')}`;
}

function stmtCard(c, i, label, compact) {
  const proj = !compact && !i.fullyPaid && i.due >= today() ? dueProjection(c, i) : null;
  const status = i.fullyPaid ? `<span class="tag ok">Paid in full ${fmtShort(i.paidFullDate)}</span>`
    : i.paid > 0 ? `<span class="tag ${i.late ? 'bad' : 'warn'}">Paid ${money(i.paid)} so far</span>`
    : !i.closed ? `<span class="tag">In progress</span>` : i.late ? `<span class="tag bad">Not paid — overdue</span>` : `<span class="tag warn">Not paid yet</span>`;
  return `<div class="stmt ${compact ? 'compact' : 'card'}">
    ${label ? `<p class="small muted">${esc(label)}</p>` : ''}
    <div class="row between"><strong>${fmtShort(i.open)} – ${fmtShort(i.close)}</strong>${status}</div>
    <p class="small muted">Purchases in pay cycle ${fmtShort(i.cycle.start)} – ${fmtShort(i.cycle.end)} · due <b>${fmtDate(i.due, { dow: true })}</b>${!isWorkingDay(i.due, S.settings.region) ? ' <span class="flag">not a working day</span>' : ''}</p>
    <div class="calc">
      <div><span>Bill ${i.meta.actualBalance != null ? '<small class="muted">(from statement)</small>' : i.closed ? '<small class="muted">(estimated)</small>' : '<small class="muted">(so far)</small>'}</span><b>${money(i.bill)}</b></div>
      ${i.carried ? `<div><span><small>incl. unpaid from before</small></span><b><small>${money(i.carried)}</small></b></div>` : ''}
      ${i.closed ? `<div><span>Reserve covered</span><b>${i.covered == null ? '<span class="muted">?</span>' : money(i.covered)}</b></div>
      <div><span>Shortfall (from next pay)</span><b class="${i.shortfall ? 'neg' : ''}">${i.shortfall == null ? '<span class="muted">?</span>' : money(i.shortfall)}</b></div>` : ''}
      ${!compact ? `<div><span>Minimum ${i.meta.minPayment != null ? '' : '<small class="muted">(estimate)</small>'}</span><b>${money(i.minimum)}</b></div>` : ''}
    </div>
    ${i.pays.length ? `<p class="small">Payments: ${i.pays.map(x => `${money(x.amount)} on ${fmtShort(x.date)}${x.date > i.due ? ' <span class="flag">late</span>' : ''}`).join(', ')}</p>` : ''}
    ${proj ? `<div class="proj"><p class="small"><b>On ${fmtDate(i.due)} your current account would be:</b></p>
      <div class="calc"><div><span>Pay in full</span><b class="${proj.full < 0 ? 'neg' : ''}">${money(proj.full)}</b></div>
      <div><span>Pay the minimum</span><b class="${proj.min < 0 ? 'neg' : ''}">${money(proj.min)}</b></div>
      ${proj.interest != null ? `<div><span>Est. interest next month if minimum</span><b class="neg">${money(proj.interest)}</b></div>` : ''}</div>
      <p class="small muted">From your balance on ${fmtShort(proj.start.from.date)}${proj.start.n ? ` + ${proj.start.n} imported transactions` : ''}, expected pay and fixed costs.${proj.interest != null ? ' Interest is a rough estimate; paying less than in full can also lose interest-free days on new purchases.' : ''}</p></div>` : ''}
    ${!compact && !i.fullyPaid ? `<label class="small">Planned payment date <input type="date" data-plan="${i.id}" value="${i.plannedDate || ''}"></label>
      ${i.plannedLate ? `<div class="alert bad">⚠️ Planned for ${fmtDate(i.plannedDate)} — that's after the due date (${fmtDate(i.due)}).</div>` : ''}` : ''}
    ${i.closed && !i.fullyPaid && !compact ? `<label class="check small"><input type="checkbox" data-tick="${i.id}" ${i.meta.reserveCovered ? 'checked' : ''}> Reserve covered this bill</label>` : ''}
    <button class="link small" data-stmt="${i.id}">Edit statement details ›</button>
  </div>`;
}

function editStatement(id) {
  const st = statementFor(S.settings, id);
  const m = S.stmtMeta[id] || {};
  const dk = st.due.slice(0, 7);
  const el = sheet(`<h3>Statement ${fmtShort(st.open)} – ${fmtShort(st.close)}</h3>
    <p class="small muted">Copy these from your HSBC statement if you want exact figures. Leave blank to use the app's estimate.</p>
    <label>Statement balance (£)<input id="s-bal" inputmode="decimal" value="${m.actualBalance != null ? moneyInput(m.actualBalance) : ''}" placeholder="estimate"></label>
    <label>Minimum payment (£)<input id="s-min" inputmode="decimal" value="${m.minPayment != null ? moneyInput(m.minPayment) : ''}" placeholder="estimate"></label>
    <label>Due date (move for weekends / bank holidays)<input type="date" id="s-due" value="${st.due}"></label>
    <div class="row gap"><button class="btn ghost grow" id="s-reset">Reset</button><button class="btn primary grow" id="s-save">Save</button></div>`);
  el.querySelector('#s-save').onclick = async () => {
    const b = el.querySelector('#s-bal').value.trim(), mi = el.querySelector('#s-min').value.trim(), d = el.querySelector('#s-due').value;
    S.stmtMeta[id] = { ...m, actualBalance: b ? toPence(b) : null, minPayment: mi ? toPence(mi) : null };
    if (isValidISO(d) && d !== st.due) { S.settings.dueOverrides = { ...S.settings.dueOverrides, [dk]: d }; await save.settings(); }
    await save.stmtMeta(); closeSheet(); toast('Saved'); rerender();
  };
  el.querySelector('#s-reset').onclick = async () => {
    delete S.stmtMeta[id]; if (S.settings.dueOverrides) delete S.settings.dueOverrides[dk];
    await save.stmtMeta(); await save.settings(); closeSheet(); rerender();
  };
}

function movePayday(p) {
  const el = sheet(`<h3>Payday for this cycle</h3><p class="small muted">Normally the ${S.settings.payDay}th, moved ${S.settings.payShift === 'before' ? 'earlier' : S.settings.payShift === 'after' ? 'later' : 'never'} for weekends and bank holidays. Change it just for this cycle:</p>
    <label>Paid on<input type="date" id="pd" value="${p.start}"></label>
    <div class="row gap"><button class="btn ghost grow" id="pd-reset">Use default</button><button class="btn primary grow" id="pd-save">Save</button></div>`);
  el.querySelector('#pd-save').onclick = async () => { const v = el.querySelector('#pd').value; if (!isValidISO(v)) return; S.settings.payOverrides = { ...S.settings.payOverrides, [p.key]: v }; await save.settings(); S.ui.planPeriod = { ...cycleByKey(S.settings, p.key), _mode: 'cycle' }; closeSheet(); rerender(); };
  el.querySelector('#pd-reset').onclick = async () => { if (S.settings.payOverrides) delete S.settings.payOverrides[p.key]; await save.settings(); S.ui.planPeriod = { ...cycleByKey(S.settings, p.key), _mode: 'cycle' }; closeSheet(); rerender(); };
}

function balanceCard(c) {
  const b = balanceOn(today(), S.snapshots, S.txns);
  const snaps = [...S.snapshots].sort((a, x) => a.date < x.date ? 1 : -1).slice(0, 5);
  return `<div class="card"><div class="row between"><h3>Current account balance</h3><button class="btn ghost small" id="addbal">Update</button></div>
    ${b ? `<p class="big">${money(b.balance)}</p><p class="small muted">Estimated for today from ${fmtDate(b.from.date)} (${b.from.src === 'screenshot' ? 'screenshot' : 'entered'})${b.n ? ` + ${b.n} transactions since` : ''}.</p>`
      : '<p class="small muted">Not entered yet. Importing current-account screenshots fills this in automatically (from the daily balances), or tap Update.</p>'}
    ${snaps.length ? `<details><summary class="small">Saved balances</summary>${snaps.map(x => `<div class="row between small"><span>${fmtDate(x.date)} · ${x.src === 'screenshot' ? 'screenshot' : 'entered'}</span><span>${money(x.balance)} <button class="link" data-delbal="${x.date}">✕</button></span></div>`).join('')}</details>` : ''}
  </div>`;
}

export function addBalance() {
  const el = sheet(`<h3>Current account balance</h3><p class="small muted">Enter the balance shown in the HSBC app. Used to work out what's set aside for the card bill.</p>
    <label>Balance (£)<input id="b-amt" inputmode="decimal" placeholder="0.00"></label>
    <label>At the end of<input type="date" id="b-date" value="${today()}"></label>
    <button class="btn primary" id="b-save">Save</button>`);
  el.querySelector('#b-amt').focus();
  el.querySelector('#b-save').onclick = async () => {
    const a = toPence(el.querySelector('#b-amt').value), d = el.querySelector('#b-date').value;
    if (a == null || !isValidISO(d)) return toast('Enter an amount and date');
    S.snapshots = S.snapshots.filter(x => x.date !== d); S.snapshots.push({ date: d, balance: a, src: 'manual', at: Date.now() });
    await save.snapshots(); closeSheet(); toast('Balance saved'); rerender();
  };
}

// ---------- PLAN VS ACTUAL ----------
function pvaView(p, mode) {
  const { rows, total } = planVsActual(S.txns, S.categories, S.fixed, p.start, p.end);
  const open = S.ui.pvaOpen || {};
  const unplanned = rows.reduce((a, r) => a + (r.notPlanned ? r.actual : r.subs.filter(x => x.notPlanned).reduce((b, x) => b + x.actual, 0)), 0);
  const cls = v => Math.round(v / 100) < 0 ? 'neg' : Math.round(v / 100) > 0 ? 'pos' : '';
  const isNow = today() >= p.start && today() <= p.end;
  if (!rows.length) return `<div class="card"><p class="muted">No spending or plan for this ${mode === 'cycle' ? 'pay cycle' : 'month'} yet. Set budgets in More › Categories and fixed costs in More › Fixed costs.</p></div>`;
  return `<div class="card pva">
    <div class="pvh"><span></span><span>Plan</span><span>Actual</span><span>Left</span></div>
    ${rows.map(r => `<details data-pc="${esc(r.id)}" ${open[r.id] ? 'open' : ''}>
      <summary class="pvr cat"><span class="nm"><span class="dot" style="background:${r.colour || '#bdbdbd'}"></span><span class="t">${esc(r.name)}${r.notPlanned ? '<small class="np">not planned</small>' : ''}</span></span>
        <span>${r.plan ? money0(r.plan) : '—'}</span><span>${money0(r.actual)}</span><span class="${cls(r.diff)}">${money0(r.diff)}</span>
        <span class="bar">${meter(r.actual, r.plan, r.colour)}</span></summary>
      ${r.subs.map(x => `<button class="pvr sub" data-pvtx="${esc(r.id)}|${esc(x.id)}"><span class="nm"><span class="t">${esc(x.name)}${x.notPlanned ? '<small class="np">not planned</small>' : ''}</span></span>
        <span>${r.itemised ? (x.plan ? money0(x.plan) : '—') : ''}</span><span>${money0(x.actual)}</span><span class="${r.itemised ? cls(x.plan - x.actual) : ''}">${r.itemised ? money0(x.plan - x.actual) : ''}</span></button>`).join('')}
      ${!r.itemised && r.plan && r.subs.length ? '<p class="small muted pvnote">Budget is for the whole category.</p>' : ''}
      ${!r.subs.length ? '<p class="small muted pvnote">No subcategories. Add them in More › Categories.</p>' : ''}
    </details>`).join('')}
    <div class="pvr tot"><span class="nm">Total</span><span>${money0(total.plan)}</span><span>${money0(total.actual)}</span><span class="${cls(total.diff)}">${money0(total.diff)}</span></div>
  </div>
  <div class="card"><div class="calc">
    <div><span>Unplanned spending ${isNow ? 'so far' : ''}</span><b class="${unplanned ? 'neg' : ''}">${money(unplanned)}</b></div>
  </div><p class="small muted">Amounts in the table are rounded to the pound. Unplanned spending comes out of what's left after the plan. Tap a category to see its subcategories, and a subcategory to see its transactions. Not-counted transactions (one-offs, reimbursed) are left out.</p></div>`;
}
