// Import: screenshots (pick or paste) → OCR → review; CSV/Excel → mapping → review.
import { S, route, go, rerender, render, esc, toast, sheet, closeSheet, confirmSheet, catOptions, subOptions, cat, sourceName, putTxns, save, newTxn,
  runMatching, today, setRule } from './core.js';
import { money, fmtDate, fmtShort, toPence, moneyInput, isValidISO, uid } from './util.js';
import { findDuplicates, prepareRow } from './logic.js';
import { tidyMerchant, merchantKey, resolveRule } from './merchant.js';
import { parseCSV, readXLSX, guessMapping, applyMapping, cellText } from './csv.js';
import { miniTx } from './screens-main.js';
import { fillTopDate } from './parse-ocr.js';

const B = () => S.ui.batch ||= { id: uid('b'), source: S.settings.importSource || 'card', images: [], csvRows: null, rows: null, busy: false, engine: '' };

// ---------- IMPORT HOME ----------
route('import', (main) => {
  const b = B();
  const done = b.images.filter(i => i.result).length, failed = b.images.filter(i => i.error).length;
  const nRows = b.images.reduce((a, i) => a + (i.result?.rows.length || 0), 0);
  const el = document.createElement('div');
  el.innerHTML = `<h2>Import</h2>
    <label class="small muted">Which account are these from?</label>
    <div class="seg full">${['current', 'card'].map(k => `<button data-src="${k}" class="${b.source === k ? 'on' : ''}">${sourceName(k)}</button>`).join('')}</div>
    <div class="card">
      <h3>Screenshots</h3>
      <p class="small muted">Read on this device only — never uploaded or stored. Add them top of the list first.</p>
      <button class="btn primary big" id="paste">📋 Paste screenshot</button>
      <div id="pastezone" class="pastezone" contenteditable="true" aria-label="Paste area" hidden>Tap here, then tap Paste</div>
      <label class="btn ghost filebtn">🖼️ Choose screenshots<input type="file" id="pick" accept="image/*" multiple></label>
      ${b.images.length ? `<div class="queue">
        <p><strong>${b.images.length}</strong> screenshot${b.images.length > 1 ? 's' : ''} added · ${done} read${failed ? ` · ${failed} failed` : ''} · ${nRows} rows found</p>
        ${b.busy ? `<p class="small muted" id="ocrstatus">${esc(b.engine || 'Reading…')}</p><div class="meter"><span id="ocrbar" style="width:${Math.round((b.progress || 0) * 100)}%"></span></div>` : ''}
        <div class="thumbs">${b.images.map((im, i) => `<div class="thumb ${im.error ? 'err' : im.result ? 'ok' : ''}"><img src="${im.url}" alt="Screenshot ${i + 1}"><span>${im.error ? '!' : im.result ? im.result.rows.length : '…'}</span></div>`).join('')}</div>
        <div class="row gap"><button class="btn ghost grow" id="clear">Clear</button><button class="btn primary grow" id="review" ${b.busy || !done ? 'disabled' : ''}>Review ${nRows} rows ›</button></div>
      </div>` : ''}
    </div>
    <div class="card">
      <h3>CSV or Excel file</h3>
      <p class="small muted">From HSBC online banking or your own spreadsheet (Date, Description, Value). Column choices are remembered per account.</p>
      <label class="btn ghost filebtn">📄 Choose file<input type="file" id="csv" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></label>
    </div>
    <button class="btn ghost" data-go="manual">✏️ Add a transaction by hand</button>`;
  main.appendChild(el);
  el.querySelector('[data-go]').onclick = () => go('manual');
  el.querySelectorAll('[data-src]').forEach(x => x.onclick = () => { b.source = x.dataset.src; S.settings.importSource = b.source; save.settings(); rerender(); });
  el.querySelector('#pick').onchange = e => { addImages([...e.target.files]); e.target.value = ''; };
  el.querySelector('#paste').onclick = () => pasteImage(el);
  el.querySelector('#clear')?.addEventListener('click', () => { b.images.forEach(i => URL.revokeObjectURL(i.url)); S.ui.batch = null; rerender(); });
  el.querySelector('#review')?.addEventListener('click', () => { buildRowsFromImages(); go('review'); });
  el.querySelector('#csv').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) openFile(f); };
  const pz = el.querySelector('#pastezone');
  pz.addEventListener('paste', e => {
    const files = [...(e.clipboardData?.files || [])].filter(f => f.type.startsWith('image/'));
    e.preventDefault(); pz.textContent = 'Tap here, then tap Paste';
    if (files.length) addImages(files); else toast('No image on the clipboard');
  });
});

// Desktop: Cmd/Ctrl+V anywhere on the import screen.
document.addEventListener('paste', e => {
  if (S.ui.route !== 'import' || e.target.id === 'pastezone') return;
  const files = [...(e.clipboardData?.files || [])].filter(f => f.type.startsWith('image/'));
  if (files.length) { e.preventDefault(); addImages(files); }
});

async function pasteImage(el) {
  if (navigator.clipboard?.read) {
    try {
      const items = await navigator.clipboard.read();
      const blobs = [];
      for (const it of items) { const ty = it.types.find(t => t.startsWith('image/')); if (ty) blobs.push(await it.getType(ty)); }
      if (blobs.length) { addImages(blobs); return; }
      toast('No screenshot on the clipboard — tap Copy on the screenshot first'); return;
    } catch (err) { /* permission denied or unsupported → fall back */ }
  }
  const pz = el.querySelector('#pastezone'); pz.hidden = false; pz.focus();
  toast('Tap the box, then tap Paste');
}

function addImages(blobs) {
  const b = B();
  for (const blob of blobs) b.images.push({ id: uid('i'), blob, url: URL.createObjectURL(blob) });
  toast(`${b.images.length} screenshot${b.images.length > 1 ? 's' : ''} added`);
  if (S.ui.route === 'import') rerender();
  processQueue();
}

async function processQueue() {
  const b = B();
  if (b.busy) return;
  b.busy = true;
  const { ocrImage } = await import('./ocr.js');
  try {
    for (let i = 0; i < b.images.length; i++) {
      const im = b.images[i];
      if (im.result || im.error) continue;
      const prev = b.images.slice(0, i).reverse().find(x => x.result);
      b.engine = `Reading screenshot ${i + 1} of ${b.images.length}…`; b.progress = 0; updateStatus();
      try {
        const res = await ocrImage(im.blob, { today: today(), carryDate: null, onProgress: m => {
          if (m.status === 'recognizing text') { b.progress = m.progress; b.engine = `Reading screenshot ${i + 1} of ${b.images.length}…`; }
          else if (/load|initializ/.test(m.status)) b.engine = 'Starting the text reader (first time takes a few seconds)…';
          updateStatus();
        } });
        fillTopDate(res, prev?.result);
        im.result = res;
      } catch (err) { im.error = String(err.message || err); console.error(err); }
      if (S.ui.route === 'import') rerender();
    }
  } finally { b.busy = false; if (S.ui.route === 'import') rerender(); }
  if (b.images.some(i => !i.result && !i.error)) processQueue();
}
function updateStatus() {
  const b = B(); const s = document.getElementById('ocrstatus'), bar = document.getElementById('ocrbar');
  if (s) s.textContent = b.engine; if (bar) bar.style.width = Math.round((b.progress || 0) * 100) + '%';
  if (!s && S.ui.route === 'import' && b.busy) rerender();
}

function buildRowsFromImages() {
  const b = B();
  const rows = [];
  b.images.forEach((im, idx) => {
    (im.result?.rows || []).forEach(r => rows.push(makeReviewRow(r, b.source, { image: idx })));
    im.balanceSave = im.result?.hasBalances;
  });
  b.rows = rows; b.kind = 'ocr';
}
function makeReviewRow(r, source, extra = {}) {
  const p = prepareRow({ date: r.date, desc: r.desc, amount: r.amount }, source, S.rules);
  return { key: uid('r'), include: !(r.flags || []).includes('row cut off') || r.amount != null, date: r.date || '', raw: r.desc, merchant: p.merchant,
    amount: r.amount, categoryId: p.categoryId, subId: p.subId || null, always: !p.categoryId, auto: p.auto, flags: r.flags || [], conf: r.conf, crop: r.crop,
    foreign: r.foreign || null, status: r.status || 'completed', dup: null, dir: r.amount > 0 ? 1 : -1, ...extra };
}

// ---------- CSV / EXCEL ----------
async function openFile(f) {
  try {
    let rows;
    if (/\.xlsx$/i.test(f.name) || f.type.includes('spreadsheetml')) rows = await readXLSX(await f.arrayBuffer());
    else if (/\.xls$/i.test(f.name)) return toast('Old .xls files aren’t supported — save as .xlsx or CSV');
    else rows = parseCSV(await f.text());
    if (!rows.length) return toast('That file looks empty');
    const b = B();
    b.csvRows = rows; b.csvName = f.name;
    go('mapping');
  } catch (err) { console.error(err); toast('Could not read that file: ' + (err.message || err)); }
}

route('mapping', (main) => {
  const b = B(); const rows = b.csvRows;
  if (!rows) return go('import', {}, { replace: true });
  const saved = S.mappings[b.source];
  const ncol = Math.max(...rows.slice(0, 20).map(r => r.length));
  let m = b.mapping || (saved && saved.ncol === ncol ? { ...saved } : { ...guessMapping(rows), flip: b.source === 'card' ? !!saved?.flip : false });
  b.mapping = m;
  const hdr = m.hasHeader ? rows[0].map(cellText) : Array.from({ length: ncol }, (_, i) => `Column ${String.fromCharCode(65 + i)}`);
  const colSel = (key, label, opt = false) => `<label>${label}<select data-k="${key}">${opt ? '<option value="-1">— none —</option>' : ''}${hdr.map((h, i) => `<option value="${i}" ${m[key] === i ? 'selected' : ''}>${esc(h || 'Column ' + (i + 1))}</option>`).join('')}</select></label>`;
  const { rows: parsed, errors } = applyMapping(rows, m);
  const useSplit = m.amount < 0;
  const el = document.createElement('div');
  el.innerHTML = `<h2>Match the columns</h2><p class="small muted">${esc(b.csvName)} · ${sourceName(b.source)} · ${rows.length} lines</p>
    <div class="tablewrap"><table class="mini-table">${rows.slice(0, 4).map((r, i) => `<tr class="${i === 0 && m.hasHeader ? 'hdr' : ''}">${Array.from({ length: ncol }, (_, j) => `<td>${esc(cellText(r[j]).slice(0, 24))}</td>`).join('')}</tr>`).join('')}</table></div>
    <div class="card form">
      <label class="check"><input type="checkbox" data-b="hasHeader" ${m.hasHeader ? 'checked' : ''}> First row is column headings</label>
      ${colSel('date', 'Date')}${colSel('desc', 'Description')}
      <div class="seg full"><button data-split="0" class="${!useSplit ? 'on' : ''}">One amount column</button><button data-split="1" class="${useSplit ? 'on' : ''}">Paid out / Paid in</button></div>
      ${useSplit ? colSel('paidOut', 'Paid out', true) + colSel('paidIn', 'Paid in', true) : colSel('amount', 'Amount')}
      <label class="check"><input type="checkbox" data-b="flip" ${m.flip ? 'checked' : ''}> Flip signs (tick if purchases show as positive numbers)</label>
      <label class="check"><input type="checkbox" data-b="mdy" ${m.dayFirst === false ? 'checked' : ''}> Dates are month-first (US style)</label>
    </div>
    <div class="card"><h3>Preview</h3>${parsed.slice(0, 4).map(r => `<div class="row between small"><span>${fmtShort(r.date)} ${esc(r.desc.slice(0, 26))}</span><span class="${r.amount > 0 ? 'pos' : ''}">${r.amount < 0 ? 'Out' : 'In'} ${money(Math.abs(r.amount))}</span></div>`).join('')}
      <p class="small ${errors.length ? 'warntext' : 'muted'}">${parsed.length} rows OK${errors.length ? ` · ${errors.length} skipped (blank or unreadable)` : ''}</p></div>
    <div class="row gap"><button class="btn ghost grow" id="back">Back</button><button class="btn primary grow" id="next" ${parsed.length ? '' : 'disabled'}>Review ${parsed.length} rows ›</button></div>`;
  main.appendChild(el);
  el.querySelectorAll('select[data-k]').forEach(s => s.onchange = () => { m[s.dataset.k] = +s.value; rerender(); });
  el.querySelectorAll('[data-b]').forEach(c => c.onchange = () => { if (c.dataset.b === 'mdy') m.dayFirst = !c.checked; else m[c.dataset.b] = c.checked; rerender(); });
  el.querySelectorAll('[data-split]').forEach(x => x.onclick = () => {
    if (x.dataset.split === '1') { m.amount = -1; m.paidOut = m.paidOut >= 0 ? m.paidOut : 0; m.paidIn = m.paidIn >= 0 ? m.paidIn : -1; }
    else { m.amount = Math.max(0, ncol - 1); m.paidOut = m.paidIn = -1; }
    rerender();
  });
  el.querySelector('#back').onclick = () => { b.csvRows = null; b.mapping = null; go('import'); };
  el.querySelector('#next').onclick = async () => {
    S.mappings[b.source] = { ...m, ncol }; await save.mappings();
    b.rows = parsed.map(r => makeReviewRow({ ...r, flags: [] }, b.source)); b.kind = 'csv';
    go('review');
  };
});

// ---------- REVIEW ----------
function computeDups(b) {
  const inc = b.rows.map(r => ({ source: b.source, date: r.date, amount: r.amount, mkey: merchantKey(r.merchant), _r: r }));
  const hits = findDuplicates(inc, S.txns);
  b.rows.forEach((r, i) => {
    const h = hits[i].filter(x => x.kind === 'saved' || (x.kind === 'batch' && b.rows[x.index].include && b.rows[x.index].dupDecision !== 'skip'));
    r.dup = h.length ? h : null;
  });
}

route('review', (main) => {
  const b = B();
  if (!b.rows) return go('import', {}, { replace: true });
  computeDups(b);
  const undated = b.rows.filter(r => r.include && !r.date).length;
  const incl = b.rows.filter(r => r.include);
  const flagged = incl.filter(r => r.flags.length && !r.ok).length;
  const dupOpen = incl.filter(r => r.dup && !r.dupDecision).length;
  const heads = b.kind === 'ocr' ? b.images.map((im, i) => ({ i, im, bal: im.result?.headers.filter(h => h.balance != null) || [] })) : [];
  const looksCurrent = heads.some(h => h.bal.length);
  const el = document.createElement('div');
  el.className = 'review';
  el.innerHTML = `<h2>Check before saving</h2>
    <div class="seg full">${['current', 'card'].map(k => `<button data-src="${k}" class="${b.source === k ? 'on' : ''}">${sourceName(k)}</button>`).join('')}</div>
    ${looksCurrent && b.source === 'card' ? `<div class="alert warn">These screenshots show daily balances, which usually means the <b>current account</b>. Switch above if so.</div>` : ''}
    <p class="small muted">${incl.length} to import${flagged ? ` · <b class="warntext">${flagged} to check</b>` : ''}${dupOpen ? ` · <b class="warntext">${dupOpen} possible duplicate${dupOpen > 1 ? 's' : ''}</b>` : ''}</p>
    ${undated ? `<div class="card warnbox"><p><b>${undated} row${undated > 1 ? 's have' : ' has'} no date</b> (above the first date header). Set it here or on each row:</p>
      <div class="row gap"><input type="date" id="alldate" class="grow"><button class="btn primary" id="setall">Apply</button></div></div>` : ''}
    ${b.kind === 'ocr' && b.source === 'current' ? heads.filter(h => h.bal.length).map(h => `<label class="check card"><input type="checkbox" data-bal="${h.i}" ${h.im.balanceSave !== false ? 'checked' : ''}>
      <span>Save balance from screenshot ${h.i + 1}: <b>${money(h.bal[0].balance)}</b> at the end of ${fmtDate(h.bal[0].date)}${h.bal[0].conf < 75 ? ' <span class="flag">check</span>' : ''}</span></label>`).join('') : ''}
    <div id="rows">${b.rows.map((r, i) => reviewRow(r, i, b)).join('')}</div>
    <div class="savebar"><button class="btn ghost" id="cancel">Cancel</button><button class="btn primary grow" id="save">Save ${incl.length} transaction${incl.length === 1 ? '' : 's'}</button></div>`;
  main.appendChild(el);

  el.querySelectorAll('[data-src]').forEach(x => x.onclick = () => { b.source = x.dataset.src; b.rows.forEach(r => { const p = prepareRow({ date: r.date, desc: r.raw, amount: r.amount }, b.source, S.rules); if (!r.userCat) { r.categoryId = p.categoryId; r.subId = p.subId || null; r.always = !p.categoryId; } }); rerender(); });
  el.querySelector('#setall')?.addEventListener('click', () => { const v = el.querySelector('#alldate').value; if (!isValidISO(v)) return toast('Pick a date'); b.rows.forEach(r => { if (!r.date) { r.date = v; r.flags = r.flags.filter(f => f !== 'date missing'); } }); rerender(); });
  el.querySelectorAll('[data-bal]').forEach(c => c.onchange = () => { b.images[+c.dataset.bal].balanceSave = c.checked; });
  el.querySelectorAll('[data-shot]').forEach(x => x.onclick = () => { const im = b.images[+x.dataset.shot]; sheet(`<h3>Screenshot ${+x.dataset.shot + 1}</h3><img class="fullshot" src="${im.url}" alt="">`, { wide: true }); });
  const R = k => b.rows.find(r => r.key === k);
  el.querySelectorAll('[data-f]').forEach(inp => {
    const ev = inp.tagName === 'SELECT' || inp.type === 'checkbox' || inp.type === 'date' ? 'change' : 'input';
    inp.addEventListener(ev, () => {
      const r = R(inp.dataset.key), f = inp.dataset.f;
      if (f === 'date') { r.date = inp.value; }
      else if (f === 'merchant') { r.merchant = inp.value; }
      else if (f === 'amount') { const v = toPence(inp.value); r.amount = v == null ? null : Math.abs(v) * r.dir; }
      else if (f === 'cat') { r.categoryId = inp.value || null; r.subId = null; r.userCat = true; if ((cat(r.categoryId)?.subs || []).length) rerender(); }
      else if (f === 'sub') { r.subId = inp.value || null; r.userCat = true; }
      else if (f === 'always') r.always = inp.checked;
      else if (f === 'excluded') r.excluded = inp.checked ? 'one-off' : null;
      else if (f === 'include') { r.include = inp.checked; rerender(); }
      if (f === 'amount' || f === 'date') { r.ok = true; }
    });
    if (inp.dataset.f === 'merchant') inp.addEventListener('change', () => { const r = R(inp.dataset.key); const rule = resolveRule(S.rules, merchantKey(r.merchant)); if (rule && !r.userCat) { r.categoryId = rule.categoryId; r.subId = rule.subId || null; r.always = false; rerender(); } });
    if (inp.dataset.f === 'amount' || inp.dataset.f === 'date') inp.addEventListener('change', () => rerender());
  });
  el.querySelectorAll('[data-dir]').forEach(x => x.onclick = () => { const r = R(x.dataset.key); r.dir = +x.dataset.dir; if (r.amount != null) r.amount = Math.abs(r.amount) * r.dir; r.flags = r.flags.filter(f => f !== 'check in/out'); rerender(); });
  el.querySelectorAll('[data-ok]').forEach(x => x.onclick = () => { const r = R(x.dataset.ok); r.ok = true; r.flags = []; rerender(); });
  el.querySelectorAll('[data-dup]').forEach(x => x.onclick = () => { const r = R(x.dataset.key); r.dupDecision = x.dataset.dup; if (x.dataset.dup === 'skip') r.include = false; rerender(); });
  el.querySelector('#cancel').onclick = async () => { if (await confirmSheet('Discard this import?', 'Nothing will be saved.', 'Discard', true)) { S.ui.batch = null; go('import'); } };
  el.querySelector('#save').onclick = () => commit(b);
});

function reviewRow(r, i, b) {
  const firstOfImage = b.kind === 'ocr' && (i === 0 || b.rows[i - 1].image !== r.image);
  const flags = r.ok ? [] : r.flags;
  const dupHtml = r.dup && r.include ? `<div class="dupbox"><p class="small"><b>Possible duplicate</b> — same date, amount and merchant:</p>
    <div class="pair">${miniTx({ merchant: r.merchant, amount: r.amount, date: r.date, source: b.source, raw: r.raw }, 'This row')}${r.dup[0].kind === 'saved' ? miniTx(r.dup[0].t, 'Already saved') : miniTx({ merchant: b.rows[r.dup[0].index].merchant, amount: r.amount, date: r.date, source: b.source, raw: b.rows[r.dup[0].index].raw }, 'Earlier in this import')}</div>
    ${r.dupDecision === 'keep' ? '<p class="small">✓ Keeping both</p>' : `<div class="row gap"><button class="btn ghost small grow" data-dup="keep" data-key="${r.key}">Keep both</button><button class="btn danger small grow" data-dup="skip" data-key="${r.key}">Delete this one</button></div>`}</div>` : '';
  return `${firstOfImage ? `<div class="shothead"><span>Screenshot ${r.image + 1}</span><button class="link" data-shot="${r.image}">View screenshot</button></div>` : ''}
  <div class="rcard ${!r.include ? 'off' : ''} ${flags.length ? 'flagged' : ''}">
    ${r.crop ? `<img class="crop" src="${r.crop}" alt="">` : ''}
    ${flags.length && r.include ? `<div class="flags">${flags.map(f => `<span class="flag">${esc(f)}</span>`).join('')}<button class="link small" data-ok="${r.key}">Looks right</button></div>` : ''}
    <div class="row gap">
      <input type="date" data-f="date" data-key="${r.key}" value="${r.date || ''}" class="${!r.date ? 'bad' : ''}" ${!r.include ? 'disabled' : ''}>
      <div class="seg small"><button data-dir="-1" data-key="${r.key}" class="${r.dir < 0 ? 'on' : ''}">Out</button><button data-dir="1" data-key="${r.key}" class="${r.dir > 0 ? 'on' : ''}">In</button></div>
      <input inputmode="decimal" data-f="amount" data-key="${r.key}" value="${r.amount == null ? '' : moneyInput(Math.abs(r.amount))}" placeholder="£" class="amt-in ${r.amount == null ? 'bad' : ''}" ${!r.include ? 'disabled' : ''}>
    </div>
    <input data-f="merchant" data-key="${r.key}" value="${esc(r.merchant)}" aria-label="Merchant" ${!r.include ? 'disabled' : ''}>
    <p class="small muted raw">“${esc(r.raw)}”${r.foreign ? ' · ' + esc(r.foreign) : ''}</p>
    <div class="row gap"><select data-f="cat" data-key="${r.key}" class="grow" ${!r.include ? 'disabled' : ''}>${catOptions(r.categoryId)}</select>
      ${r.categoryId && (cat(r.categoryId)?.subs || []).length ? `<select data-f="sub" data-key="${r.key}" class="grow" ${!r.include ? 'disabled' : ''}>${subOptions(r.categoryId, r.subId)}</select>` : ''}
      <label class="check small"><input type="checkbox" data-f="always" data-key="${r.key}" ${r.always ? 'checked' : ''}> Always</label></div>
    ${dupHtml}
    <div class="row between"><label class="check small"><input type="checkbox" data-f="include" data-key="${r.key}" ${r.include ? 'checked' : ''}> Import this row</label>
      <label class="check small"><input type="checkbox" data-f="excluded" data-key="${r.key}" ${r.excluded ? 'checked' : ''} ${!r.include ? 'disabled' : ''}> Don't count</label></div>
  </div>`;
}

async function commit(b) {
  const rows = b.rows.filter(r => r.include);
  const bad = rows.filter(r => !isValidISO(r.date) || r.amount == null || !r.merchant.trim());
  if (bad.length) { toast(`${bad.length} row${bad.length > 1 ? 's need' : ' needs'} a date, amount and name`); document.querySelector('.rcard .bad')?.scrollIntoView({ block: 'center' }); return; }
  const open = rows.filter(r => r.dup && !r.dupDecision).length;
  if (open && !(await confirmSheet('Undecided duplicates', `${open} possible duplicate${open > 1 ? 's' : ''} not decided. ${open > 1 ? 'They' : 'It'} will be saved and listed under “Possible duplicates” on Home for you to check.`, 'Save anyway'))) return;
  const batch = b.id; const created = []; const idByKey = {};
  const newRules = [];
  for (const r of rows) {
    const t = newTxn({ date: r.date, desc: r.raw, amount: r.amount, foreign: r.foreign, status: r.status }, b.source, batch);
    const typedKey = merchantKey(r.merchant);
    if (r.merchant !== t.merchant) { const rule = resolveRule(S.rules, typedKey); t.merchant = rule?.name || r.merchant.trim(); t.mkey = rule ? rule.key : typedKey; }
    t.categoryId = r.categoryId || null; t.subId = r.categoryId ? r.subId || null : null;
    if (r.excluded) t.excluded = r.excluded;
    if (r.categoryId && r.always) newRules.push([t.mkey, t.merchant, r.categoryId, t.subId]);
    else if (r.categoryId && r.userCat) t.catManual = true;
    if (r.dup) {
      if (r.dupDecision === 'keep') t.dupResolved = true;
      else { const h = r.dup[0]; t.dupOf = h.kind === 'saved' ? h.t.id : idByKey[b.rows[h.index].key]; if (!t.dupOf) delete t.dupOf; }
    }
    idByKey[r.key] = t.id; created.push(t);
  }
  await putTxns(created);
  for (const [k, n, c, sid] of newRules) await setRule(k, n, c, sid);
  // balances from screenshot date headers
  if (b.kind === 'ocr' && b.source === 'current') {
    for (const im of b.images) if (im.balanceSave !== false) for (const h of (im.result?.headers || [])) if (h.balance != null) {
      S.snapshots = S.snapshots.filter(x => x.date !== h.date); S.snapshots.push({ date: h.date, balance: h.balance, src: 'screenshot', at: Date.now() });
    }
    await save.snapshots();
  }
  const m = await runMatching();
  b.images?.forEach(i => URL.revokeObjectURL(i.url));
  S.ui.batch = null;
  toast(`Saved ${created.length}${m ? ` · ${m} card payment${m > 1 ? 's' : ''} matched` : ''}`);
  const unc = S.txns.filter(t => !t.categoryId).length;
  go(unc ? 'tocat' : 'home');
}
