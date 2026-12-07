// End-to-end run of the real app in headless Chrome at iPhone size, fake data only.
import { chromium } from 'playwright';
const shots = process.argv[2] || '/tmp/claude-0/shots';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome' });
const ctx = await b.newContext({ viewport: { width: 402, height: 874 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: 'allow' });
const p = await ctx.newPage();
const errors = [], external = [];
p.on('pageerror', e => errors.push('pageerror: ' + e.message));
p.on('console', m => { if (m.type() === 'error' && !/favicon/.test(m.text())) errors.push('console: ' + m.text()); });
ctx.on('request', r => { const u = r.url(); if (!u.startsWith('http://127.0.0.1:8765') && !u.startsWith('blob:') && !u.startsWith('data:')) external.push(u); });
const shot = async (n) => { await p.waitForTimeout(250); await p.screenshot({ path: `${shots}/${n}.png` }); };
const click = async (sel) => { await p.click(sel); await p.waitForTimeout(150); };

await p.goto('http://127.0.0.1:8765/');
await p.evaluate(async () => { const { S, save } = await import('/js/core.js'); S.meta.fakeToday = '2026-11-22'; await save.meta(); });
await p.reload(); await p.waitForSelector('.tabbar');
await shot('01-empty-home');
// SW ready?
const swReady = await p.evaluate(async () => { const r = await navigator.serviceWorker.ready; return !!r.active; });
console.log('service worker active:', swReady);

// settings
await click('[data-route=more]'); await click('[data-go=settings]');
await p.fill('#s-pa', '2100'); await p.fill('#s-apr', '24.9'); await click('#save');

// import card screenshots via file input
await click('[data-route=import]');
await click('[data-src=card]');
await p.setInputFiles('#pick', ['tests/fixtures/card_1.png', 'tests/fixtures/card_2.png']);
await p.waitForFunction(() => !document.querySelector('#ocrstatus') && document.querySelector('#review') && !document.querySelector('#review').disabled, null, { timeout: 120000 });
await shot('02-import-queue');
await click('#review');
await shot('03-review-top');
const info = await p.evaluate(() => ({ rows: document.querySelectorAll('.rcard').length, undated: !!document.querySelector('#alldate'), dups: document.querySelectorAll('.dupbox').length, flagged: document.querySelectorAll('.rcard.flagged').length }));
console.log('review:', info);
await p.fill('#alldate', '2026-11-21'); await click('#setall');
// decide first duplicate: delete, second: keep both
const dupBtns = await p.$$('[data-dup=skip]'); if (dupBtns[0]) { await dupBtns[0].click(); await p.waitForTimeout(200); }
const keep = await p.$$('[data-dup=keep]'); if (keep[0]) { await keep[0].click(); await p.waitForTimeout(200); }
await p.evaluate(() => window.scrollTo(0, 900)); await shot('04-review-dups');
await click('#save');
await p.waitForTimeout(400);
const left = await p.$('#sheet'); if (left) { await click('#sheet [data-x=yes]'); }
await p.waitForTimeout(500);
await shot('05-after-save');
// categorise via to-categorise screen
const firstSel = await p.$('select[data-k]');
if (firstSel) { await firstSel.selectOption('eating'); await p.waitForTimeout(300); await click('[data-save]'); await click('#sheet [data-i="0"]'); }
await shot('06-tocat');

// current account screenshot (balances + card payment)
await click('[data-route=import]'); await click('[data-src=current]');
await p.setInputFiles('#pick', ['tests/fixtures/current_1.png']);
await p.waitForFunction(() => document.querySelector('#review') && !document.querySelector('#review').disabled && !document.querySelector('#ocrstatus'), null, { timeout: 120000 });
await click('#review'); await shot('07-review-current');
await click('#save'); await p.waitForTimeout(600);
const st = await p.evaluate(async () => { const { S } = await import('/js/core.js'); return { n: S.txns.length, pairs: S.txns.filter(t => t.pairId).length, snaps: S.snapshots.length, dupOpen: S.txns.filter(t => t.dupOf && !t.dupResolved).length, uncats: S.txns.filter(t => !t.categoryId).length }; });
console.log('state:', st);

// CSV import with header
await click('[data-route=import]'); await click('[data-src=current]');
await p.setInputFiles('#csv', { name: 'fake.csv', mimeType: 'text/csv', buffer: Buffer.from('Date,Description,Value\n02/11/2026,GREENGROCER STORES 1042,-31.20\n05/11/2026,FAKECO LTD BONUS,150.00\n18/11/2026,FAKELIFE INSURANCE,-31.47\n') });
await p.waitForSelector('#next'); await shot('08-mapping');
await click('#next'); await shot('09-review-csv');
const csvDup = await p.evaluate(() => document.querySelectorAll('.dupbox').length);
console.log('csv duplicates flagged:', csvDup);
await click('#save'); await p.waitForTimeout(300); if (await p.$('#sheet')) await click('#sheet [data-x=yes]'); await p.waitForTimeout(400);

// manual entry
await click('[data-route=txns]'); await click('.fab');
await p.fill('#m-desc', 'Window cleaner'); await p.fill('#m-amt', '12'); await click('#m-save');
await shot('10-txns');

// home + plan
await click('[data-route=home]'); await shot('11-home');
await click('[data-route=plan]'); await shot('12-plan');
await p.evaluate(() => window.scrollTo(0, 1400)); await shot('13-plan-stmts');

// demo data on a fresh profile is tested separately; backup export
await click('[data-route=more]'); await click('[data-go=backup]'); await shot('14-backup');

// offline: block network, reload, run OCR
await ctx.setOffline(true);
await p.reload(); await p.waitForSelector('.tabbar');
await click('[data-route=import]'); await click('[data-src=card]');
await p.setInputFiles('#pick', ['tests/fixtures/card_2_small.png']);
await p.waitForFunction(() => document.querySelector('#review') && !document.querySelector('#review').disabled && !document.querySelector('#ocrstatus'), null, { timeout: 120000 }).catch(() => {});
const offlineRows = await p.evaluate(() => document.querySelector('.queue p')?.textContent);
console.log('offline OCR:', offlineRows);
await ctx.setOffline(false);

console.log('errors:', errors.length ? errors : 'none');
console.log('external requests:', external.length ? external : 'none');
await b.close();
