// Run: node --test tests/   (fake data only)
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDate, toPence } from '../js/util.js';
import { tidyMerchant, merchantKey } from '../js/merchant.js';
import { parseCSV, guessMapping, applyMapping } from '../js/csv.js';
import { prepareRow, findDuplicates, matchTransfers, totals, findRecurring, DEFAULT_CATEGORIES, SYS } from '../js/logic.js';
import { cycleFor, statementFor, statementInfo, cycleSummary, bankHolidays, shiftDate, balanceOn, dueProjection } from '../js/cycle.js';
import { parseMoneyText, fillTopDate } from '../js/parse-ocr.js';
import { readXLSX } from '../js/csv.js';
import { readFileSync } from 'node:fs';

const cats = DEFAULT_CATEGORIES;

test('dates and money', () => {
  assert.equal(parseDate('17/10/2026'), '2026-10-17');
  assert.equal(parseDate('3 Nov 2026'), '2026-11-03');
  assert.equal(parseDate('2026-11-03'), '2026-11-03');
  assert.equal(parseDate(46327), '2026-11-01');
  assert.equal(toPence('-1,234.56'), -123456);
  assert.equal(toPence('£14.49'), 1449);
  assert.equal(toPence('(5.00)'), -500);
  assert.equal(toPence('12.30 DR'), -1230);
});

test('OCR money repairs', () => {
  assert.equal(parseMoneyText('- £14.49').pence, -1449);
  assert.equal(parseMoneyText('-£ 23.80').pence, -2380);
  assert.equal(parseMoneyText('£4)62:18').pence, 46218);
  assert.equal(parseMoneyText('- £1449').pence, -1449);
  assert.ok(parseMoneyText('- £1449').flags.includes('pence guessed'));
  assert.ok(parseMoneyText('- £18.4').flags.includes('amount may be cut off'));
  assert.ok(parseMoneyText('£2,000.00').flags.includes('check in/out'));
});

test('merchant tidy', () => {
  const cases = {
    'TESCO STORES 3297': 'Tesco', 'AMAZON* 1A2B3C4D5 LONDON LND': 'Amazon', 'SumUp **FERN CAFE Liverpool GBR': 'Fern Cafe',
    'SQ *ORCHARD BAKERY Leeds GBR': 'Orchard Bakery', 'PAYPAL *NETFLIX': 'Netflix', 'COSTA COFFEE 43021': 'Costa',
    'GREENLEAF FLORISTS MADRID ESP': 'Greenleaf Florists', 'WH Smith Euston Station London GBR': 'WHSmith',
    'NORTHWAY PARKING 0042 HARROGATE GBR': 'Northway Parking',
  };
  for (const [raw, want] of Object.entries(cases)) assert.equal(tidyMerchant(raw), want, raw);
  assert.equal(merchantKey("Sainsbury's"), 'sainsbury s');
});

test('CSV: Date, Description, Value with header', () => {
  const rows = parseCSV('Date,Description,Value\n17/11/2026,"TESCO STORES 3297",-23.45\n18/11/2026,FAKECO SALARY,1875.40\n');
  const m = guessMapping(rows);
  assert.deepEqual([m.hasHeader, m.date, m.desc, m.amount], [true, 0, 1, 2]);
  const { rows: out, errors } = applyMapping(rows, m);
  assert.equal(errors.length, 0);
  assert.deepEqual(out[0], { date: '2026-11-17', desc: 'TESCO STORES 3297', amount: -2345 });
  assert.equal(out[1].amount, 187540);
});

test('CSV without header + flipped card sign', () => {
  const rows = parseCSV('17/11/2026,COSTA COFFEE 43021,3.10\n18/11/2026,REFUND FAKESHOP,-12.00\n');
  const m = guessMapping(rows); m.flip = true;
  assert.equal(m.hasHeader, false);
  const { rows: out } = applyMapping(rows, m);
  assert.equal(out[0].amount, -310); assert.equal(out[1].amount, 1200);
});

const mk = (o, i) => ({ id: 't' + i, catManual: false, ...prepareRow(o, o.source, {}), ...(o.categoryId !== undefined ? { categoryId: o.categoryId } : {}) });

test('duplicates are flagged, not removed', () => {
  const existing = [mk({ source: 'card', date: '2026-11-20', desc: 'FERN CAFE', amount: -420 }, 1)];
  const inc = [prepareRow({ date: '2026-11-20', desc: 'FERN CAFE', amount: -420 }, 'card', {}), prepareRow({ date: '2026-11-20', desc: 'FERN CAFE', amount: -420 }, 'card', {}), prepareRow({ date: '2026-11-21', desc: 'FERN CAFE', amount: -420 }, 'card', {})];
  const d = findDuplicates(inc, existing);
  assert.equal(d[0].length, 1); assert.equal(d[1].length, 2); assert.equal(d[2].length, 0);
});

test('transfer matching: same amount within 5 days, refunds of known shops untouched', () => {
  const t = [
    { source: 'current', date: '2026-10-15', desc: 'HSBC CREDIT CARD', amount: -61320 },
    { source: 'card', date: '2026-10-17', desc: 'PAYMENT RECEIVED - THANK YOU', amount: 61320 },
    { source: 'current', date: '2026-10-01', desc: 'FAKE SHOP', amount: -2000, categoryId: 'shopping' },
    { source: 'card', date: '2026-10-03', desc: 'FAKE SHOP REFUND', amount: 2000, categoryId: 'shopping' },
    { source: 'current', date: '2026-10-01', desc: 'HSBC CREDIT CARD', amount: -10000 },
    { source: 'card', date: '2026-10-09', desc: 'PAYMENT RECEIVED', amount: 10000 },
  ].map(mk);
  const pairs = matchTransfers(t);
  assert.equal(pairs.length, 1);
  assert.deepEqual(pairs[0].map(x => x.id), ['t0', 't1']);
});

test('spending totals: card refund reduces category, transfers ignored', () => {
  const t = [
    { source: 'card', date: '2026-11-02', desc: 'A', amount: -5000, categoryId: 'shopping' },
    { source: 'card', date: '2026-11-03', desc: 'A', amount: 1500, categoryId: 'shopping' },
    { source: 'card', date: '2026-11-04', desc: 'PAYMENT', amount: 9000, categoryId: SYS.TRANSFER },
    { source: 'current', date: '2026-11-04', desc: 'SALARY', amount: 187540, categoryId: SYS.INCOME },
    { source: 'card', date: '2026-11-05', desc: 'INTEREST', amount: -321, categoryId: SYS.INTEREST },
  ].map(mk);
  const r = totals(t, cats);
  assert.equal(r.byCat.get('shopping'), 3500); assert.equal(r.spend, 3821); assert.equal(r.income, 187540);
});

test('recurring finder', () => {
  const t = ['2026-07-03', '2026-08-03', '2026-09-03', '2026-10-03', '2026-11-03'].map((d, i) => mk({ source: 'current', date: d, desc: 'FAKELIFE INSURE', amount: -3147, categoryId: 'insurance' }, i));
  const r = findRecurring(t, cats, { today: '2026-11-22' });
  assert.equal(r.length, 1); assert.equal(r[0].freq, 'monthly'); assert.equal(r[0].amount, 3147); assert.equal(r[0].next, '2026-12-03');
});

const S = { payDay: 25, payShift: 'before', statementDay: 10, dueDay: 5, dueShift: 'none', region: 'ew', payAmount: 187540, minPct: 1, minFloor: 500 };

test('bank holidays + shifting', () => {
  const h = bankHolidays(2026);
  assert.ok(h.has('2026-12-25') && h.has('2026-12-28') && h.has('2026-08-31') && h.has('2026-04-03') && h.has('2026-04-06'));
  assert.equal(shiftDate('2026-11-28', 'before'), '2026-11-27'); // Saturday → Friday
  assert.equal(shiftDate('2026-12-28', 'before'), '2026-12-24'); // Boxing Day substitute
});

test('cycles and statements: a statement belongs to the cycle it closes in, and is paid from the next', () => {
  const c = cycleFor(S, '2026-09-10');
  assert.equal(c.start, '2026-08-25'); assert.equal(c.end, '2026-09-24');
  const st = statementFor(S, '2026-09-05');
  assert.equal(st.close, '2026-09-10'); assert.equal(st.due, '2026-10-05');
  assert.equal(cycleFor(S, st.close).key, '2026-08');   // belongs to the 25/08 cycle
  assert.equal(cycleFor(S, st.due).key, '2026-09');     // funded in the 25/09 cycle
  assert.equal(cycleFor(S, '2026-10-24').start, '2026-10-23'); // 25 Oct 2026 is a Sunday → paid Friday
});

test('statement: bill, reserve, shortfall, safe to spend', () => {
  const t = [
    { source: 'card', date: '2026-08-12', desc: 'SHOP', amount: -32500, categoryId: 'shopping' },
    { source: 'card', date: '2026-09-09', desc: 'SHOP', amount: -17500, categoryId: 'shopping' },
    { source: 'current', date: '2026-09-24', desc: 'X', amount: -100, categoryId: 'eating' },
    { source: 'current', date: '2026-09-25', desc: 'FAKECO SALARY', amount: 187540, categoryId: SYS.INCOME },
    { source: 'current', date: '2026-10-02', desc: 'HSBC CREDIT CARD', amount: -50000, categoryId: SYS.TRANSFER },
    { source: 'card', date: '2026-10-03', desc: 'PAYMENT RECEIVED', amount: 50000, categoryId: SYS.TRANSFER },
  ].map(mk);
  const snapshots = [{ date: '2026-09-23', balance: 32600 }]; // → £325 left at end of the 25/08 cycle
  const ctx = { s: S, txns: t, cats, snapshots, stmtMeta: {}, today: '2026-10-08', fixed: [{ name: 'Insurance', amount: 3147, dueDay: 3 }] };
  const info = statementInfo(ctx, statementFor(S, '2026-09-05'));
  assert.equal(info.bill, 50000); assert.equal(info.reserve, 32500); assert.equal(info.covered, 32500); assert.equal(info.shortfall, 17500);
  assert.equal(info.paid, 50000); assert.equal(info.fullyPaid, true); assert.equal(info.late, false);
  const sum = cycleSummary(ctx, cycleFor(S, '2026-10-01'));
  assert.equal(sum.pay.amount, 187540); assert.equal(sum.carriedShortfall, 17500);
  assert.equal(sum.safe, 187540 - 3147 - 17500);
  // ticking "reserve covered" removes the shortfall
  const ctx2 = { ...ctx, stmtMeta: { '2026-09-10': { reserveCovered: true } } };
  assert.equal(cycleSummary(ctx2, cycleFor(S, '2026-10-01')).carriedShortfall, 0);
});

test('balance roll forward/back + due projection', () => {
  const t = [{ source: 'current', date: '2026-11-20', desc: 'X', amount: -1000, categoryId: 'eating' }].map(mk);
  assert.equal(balanceOn('2026-11-21', [{ date: '2026-11-18', balance: 46218 }], t).balance, 45218);
  assert.equal(balanceOn('2026-11-17', [{ date: '2026-11-21', balance: 45218 }], t).balance, 46218);
  const card = [{ source: 'card', date: '2026-11-08', desc: 'SHOP', amount: -40000, categoryId: 'shopping' }].map(mk);
  const ctx = { s: { ...S, apr: 19.9 }, txns: [...t, ...card], cats, snapshots: [{ date: '2026-11-21', balance: 100000 }], stmtMeta: {}, today: '2026-11-22', fixed: [] };
  const info = statementInfo(ctx, statementFor(S, '2026-11-08'));
  const p = dueProjection(ctx, info);
  assert.equal(info.due, '2026-12-05');
  assert.equal(p.full, 100000 + 187540 - 40000);
  assert.equal(p.min, 100000 + 187540 - 500);
  assert.equal(p.interest, Math.round(39500 * 19.9 / 100 / 12));
});

test('rows above the first header take the right date from the overlapping previous screenshot', () => {
  const prev = { headers: [{ date: '2026-11-20' }, { date: '2026-11-19' }], topDate: '2026-11-21', lastDate: '2026-11-19' };
  const mk = (h) => ({ headers: h.map(date => ({ date })), rows: [{ date: null, flags: ['date missing'] }] });
  let r = mk(['2026-11-19']); fillTopDate(r, prev); assert.equal(r.rows[0].date, '2026-11-20'); // overlap includes 19 Nov header
  r = mk(['2026-11-20']); fillTopDate(r, prev); assert.equal(r.rows[0].date, '2026-11-21');
  r = mk(['2026-11-17']); fillTopDate(r, prev); assert.equal(r.rows[0].date, '2026-11-19'); // no overlap
  r = mk([]); fillTopDate(r, null); assert.equal(r.rows[0].date, null);
});

test('Excel .xlsx with real date cells', async () => {
  const rows = await readXLSX(readFileSync(new URL('./fixtures/fake.xlsx', import.meta.url)));
  const { rows: out } = applyMapping(rows, guessMapping(rows));
  assert.deepEqual(out.map(r => [r.date, r.amount]), [['2026-11-02', -3120], ['2026-11-05', 15000], ['2026-11-18', -3147]]);
});

test('merchant tidy: processors, joined words, bank suffixes', () => {
  const cases = {
    'NYX*NorthWestVending SaintHelens ENG': 'North West Vending', 'Nayax **North West Ven Saint Helens GBR': 'North West Vending',
    'UBR* PENDING.UBER.COM AMSTERDAM NH': 'Uber', 'Klarna*Fakering London GBR': 'Fakering', 'TESCO PFS 3913 LIVERPOOL GBR': 'Tesco Petrol',
    'TESCO STORES 1234 HIGH STREET GBR': 'Tesco', 'NYX*HollywoodBowlGroup HemelHempstea ENG': 'Hollywood Bowl',
    'WWW.FAKEDOJO.COM LIVERPOOL LND': 'Fakedojo', 'CASH RB SCOT OCT02 TESCO WOOLTO@18:14 ATM': 'Cash withdrawal',
    'AMAZON SERVICOS DE VAR SAO PAULO BRA': 'Amazon Brazil', 'H3G DD': 'Three',
  };
  for (const [raw, want] of Object.entries(cases)) assert.equal(tidyMerchant(raw), want, raw);
  // first payment / DD / cut-off letter variants map to one merchant
  assert.equal(tidyMerchant('FAKEBODY ASSOC FIRST PAYMENT DD'), tidyMerchant('FAKEBODY ASSOC DD'));
  assert.equal(tidyMerchant('FAKE ASSURANCE L DD'), 'Fake Assurance');
  assert.equal(tidyMerchant('FAKE COUNCIL C FIRST PAYMENT DD'), tidyMerchant('FAKE COUNCIL CO DD'));
});

test('not-counted transactions are left out of spending', () => {
  const t = [
    { source: 'card', date: '2026-11-02', desc: 'A', amount: -5000, categoryId: 'shopping' },
    { source: 'card', date: '2026-11-03', desc: 'FLIGHT', amount: -18765, categoryId: 'travel' },
  ].map(mk);
  t[1].excluded = 'reimbursed';
  const r = totals(t, cats);
  assert.equal(r.spend, 5000); assert.equal(r.byCat.get('travel'), undefined);
});

test('yearly and every-2-month fixed costs', async () => {
  const { fixedPerMonth, isFixedDueOn, fixedDueIn, nextFixedDate, cycleSummary, cycleFor } = await import('../js/cycle.js');
  const yearly = { amount: 41000, every: 12, nextDue: '2027-03-12', source: 'current' };
  const twoMonthly = { amount: 5600, every: 2, nextDue: '2027-01-15', source: 'card' };
  const monthly = { amount: 150000, dueDay: 1, source: 'current' };
  const other = { amount: 1299, dueDay: 20, source: 'other' };
  assert.equal(fixedPerMonth(yearly), 3417); assert.equal(fixedPerMonth(twoMonthly), 2800);
  assert.ok(isFixedDueOn(yearly, '2028-03-12') && !isFixedDueOn(yearly, '2027-04-12'));
  assert.ok(isFixedDueOn(twoMonthly, '2027-03-15') && !isFixedDueOn(twoMonthly, '2027-02-15'));
  assert.equal(nextFixedDate(yearly, '2026-12-07'), '2027-03-12');
  assert.ok(fixedDueIn(monthly, '2026-11-20', '2026-12-05') && !fixedDueIn(yearly, '2026-11-20', '2026-12-30'));
  const ctx = { s: S, txns: [], cats, snapshots: [], stmtMeta: {}, today: '2026-12-07', fixed: [yearly, twoMonthly, monthly, other] };
  const cs = cycleSummary(ctx, cycleFor(S, '2026-12-07'));
  assert.equal(cs.fixedCurrent, 3417 + 150000 + 1299); // yearly set-aside + monthly + other card (paid from current account)
  assert.equal(cs.fixedOccasional, 3417); assert.equal(cs.fixedCard, 2800);
});

test('plan vs actual with subcategories', async () => {
  const { planVsActual } = await import('../js/logic.js');
  const cs = [
    { id: 'bills', name: 'Bills', type: 'spend', budget: 0, order: 0, subs: [{ id: 'rent', name: 'Rent' }, { id: 'ph', name: 'Phone' }] },
    { id: 'car', name: 'Car', type: 'spend', budget: 25000, order: 1, subs: [{ id: 'ev', name: 'EV charging', budget: 25000 }, { id: 'park', name: 'Parking' }] },
    { id: 'food', name: 'Groceries', type: 'spend', budget: 40000, order: 2, subs: [{ id: 'shopA', name: 'Shop A' }] },
    { id: 'shop', name: 'Shopping', type: 'spend', budget: 0, order: 3 },
    { id: 'income', name: 'Income', type: 'income' },
  ];
  const fx = [{ amount: 150000, categoryId: 'bills', subId: 'rent' }, { amount: 1599, categoryId: 'bills', subId: 'ph' }, { amount: 6000, every: 12, categoryId: 'bills' }];
  const T = (date, amount, categoryId, subId, extra = {}) => ({ date, amount, categoryId, subId, ...extra });
  const tx = [T('2026-11-01', -150000, 'bills', 'rent'), T('2026-11-03', -1599, 'bills', 'ph'), T('2026-11-05', -21000, 'car', 'ev'),
    T('2026-11-06', -1850, 'car', 'park'), T('2026-11-07', -26800, 'food', 'shopA'), T('2026-11-08', -1500, 'food', null),
    T('2026-11-09', -9900, 'shop', null), T('2026-11-10', -17350, 'car', 'park', { excluded: 'reimbursed' }),
    T('2026-11-11', 400000, 'income', null), T('2026-12-01', -5000, 'food', 'shopA')];
  const { rows, total } = planVsActual(tx, cs, fx, '2026-10-28', '2026-11-26');
  const R = id => rows.find(r => r.id === id), sub = (r, id) => r.subs.find(x => x.id === id);
  assert.equal(R('bills').plan, 150000 + 1599 + 500); // monthly fixed + 1/12 of the yearly one
  assert.equal(sub(R('bills'), '').plan, 500);        // yearly fixed with no subcategory lands in "Other"
  assert.equal(R('bills').actual, 151599);
  assert.equal(R('car').actual, 22850); assert.equal(sub(R('car'), 'park').notPlanned, true); assert.equal(sub(R('car'), 'ev').notPlanned, false);
  assert.equal(R('food').itemised, false); assert.equal(sub(R('food'), '').actual, 1500); assert.equal(sub(R('food'), 'shopA').notPlanned, false);
  assert.equal(R('shop').notPlanned, true);
  assert.equal(rows.some(r => r.id === 'income'), false);
  assert.equal(total.actual, 151599 + 22850 + 28300 + 9900);
});
