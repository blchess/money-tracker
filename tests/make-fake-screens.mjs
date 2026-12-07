// Renders FAKE screenshots in the HSBC UK app's transaction-list layout (made-up merchants/amounts).
// Usage: node tests/make-fake-screens.mjs <outdir>
import { chromium } from 'playwright';
const out = process.argv[2] || 'tests/fixtures';
const css = `body{margin:0;font-family:Inter,Roboto,sans-serif;background:#fff;color:#222;width:402px}
.sb{height:54px;display:flex;justify-content:space-between;align-items:center;padding:0 28px;font-weight:600;font-size:17px}
.nav{display:flex;align-items:center;gap:14px;padding:6px 16px 12px;font-size:20px;font-weight:600;border-bottom:1px solid #ddd}
.search{margin:12px 16px;background:#e5e5e5;border-radius:8px;padding:9px 14px;color:#888;font-size:17px}
.band{background:linear-gradient(#ccc,#eee);padding:18px 16px 10px;font-weight:600;font-size:20px}
.h{display:flex;align-items:center;gap:8px;padding:14px 16px 8px;font-size:15px;font-weight:500}
.h .ln{flex:1;border-top:1px solid #e6e6e6;margin:0 6px}
.r{display:flex;align-items:flex-start;padding:12px 16px;border-bottom:1px solid #ececec;gap:12px}
.ic{width:40px;height:40px;border-radius:50%;background:#eee;display:flex;align-items:center;justify-content:center;font-size:18px;color:#555;flex:none}
.d{flex:1;font-size:16px;line-height:1.3}
.a{text-align:right;font-size:16px;white-space:nowrap}.a small{font-size:12px}.a .f{font-size:13px;color:#444}
.tab{position:absolute;right:0;width:12px;height:90px;background:#666;border-radius:8px 0 0 8px}`;
const row = (d, a, f) => `<div class="r"><div class="ic">⇄</div><div class="d">${d}</div><div class="a">${a}${f ? `<div class="f">${f}</div>` : ''}</div></div>`;
const amt = (s, p, sign = '- ') => `${sign}£ <b style="font-weight:500">${s}</b><small>.${p}</small>`;
const hdr = (t, bal) => `<div class="h"><span>${t}</span><span class="ln"></span>${bal ? `<span>${bal}</span>` : ''}</div>`;
const screens = {
  'card_1': `<div class="sb"><span>14:02</span><span>5G ▮</span></div><div class="nav">← Transactions</div><div class="search">🔍 Search</div>
    ${row('PIXEL BOOKS* 9ZK44QW1 LONDON LND', amt('12', '49'))}
    ${row('FAKE-MAD-PARK MADRID ESP', amt('6', '71'), '- 8.00 EUR')}
    ${row('SumUp **FERN CAFE Leeds GBR', amt('3', '40'))}
    ${row('GREENGROCER STORES 1042<br>Manchester GBR', amt('27', '15'))}
    ${hdr('Friday, 20 Nov 2026')}
    ${row('NORTHWAY PARKING 0042<br>Harrogate GBR', amt('5', '40'))}
    ${row('MADEUP BOOKS ONLINE REFUND', amt('14', '99', ''))}
    ${row('STREAMFLIX SUBSCRIPTION', amt('10', '99'))}
    ${hdr('Thursday, 19 Nov 2026')}
    ${row('SumUp **FERN CAFE Leeds GBR', amt('3', '85'))}`,
  'card_2': `<div class="sb"><span>14:03</span><span>5G ▮</span></div>
    ${row('STREAMFLIX SUBSCRIPTION', amt('10', '99'))}
    ${hdr('Thursday, 19 Nov 2026')}
    ${row('SumUp **FERN CAFE Leeds GBR', amt('3', '85'))}
    ${row('ORCHARD BAKERY LIVERPOOL GBR', amt('2', '60'))}
    ${hdr('Tuesday, 17 Nov 2026')}
    ${row('PAYMENT RECEIVED - THANK YOU', amt('412', '30', '+ '))}
    ${row('INTEREST CHARGED', amt('4', '12'))}
    ${hdr('Monday, 16 Nov 2026')}
    ${row('PRETEND MOBILE LTD', amt('18', '00'))}`,
  'current_1': `<div class="band">Completed</div>
    ${hdr('Wednesday, 18 Nov 2026', '£1,204.55')}
    ${row('HSBC CREDIT CARD', amt('412', '30'))}
    ${row('FAKELIFE INSURANCE', amt('31', '47'))}
    ${hdr('Monday, 16 Nov 2026', '£1,642.03')}
    ${row('DEMO UNION SUBS', amt('16', '50'))}
    ${hdr('Wednesday, 28 Oct 2026', '£2,310.40')}
    ${row('FAKECO LTD SALARY', amt('2,100', '00', ''))}`,
};
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome' });
for (const [name, body] of Object.entries(screens)) {
  for (const dpr of [3, 1.5]) {
    const p = await b.newPage({ viewport: { width: 402, height: 400 }, deviceScaleFactor: dpr });
    await p.setContent(`<style>${css}</style>${body}`);
    await p.screenshot({ path: `${out}/${name}${dpr === 3 ? '' : '_small'}.png`, fullPage: true });
    await p.close();
  }
}
await b.close();
console.log('done');
