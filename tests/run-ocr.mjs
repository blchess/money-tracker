// Runs the real app OCR code in headless Chrome over the given images.
import { chromium } from 'playwright';
const files = process.argv.slice(2);
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome' });
const p = await b.newPage();
const ext = [];
p.on('request', r => { if (!r.url().startsWith('http://localhost')) ext.push(r.url()); });
p.on('console', m => { if (m.type() === 'error') console.error('console:', m.text()); });
await p.goto('http://127.0.0.1:8765/tests/ocr-harness.html');
if (process.env.PREP) await p.evaluate(m => { window.OCR_PREP = m; }, process.env.PREP);
await p.setInputFiles('#f', files);
const res = await p.evaluate(() => window.runOCR());
for (const r of res) {
  console.log(`\n== ${r.name} (${r.ms} ms) headers: ${r.headers.map(h => h.date + (h.balance != null ? ' bal ' + h.balance : '')).join(' | ')}`);
  for (const x of r.rows) console.log(`${x.date || '----------'}  ${String(x.amount).padStart(7)}  ${x.desc}${x.foreign ? '  [' + x.foreign + ']' : ''}  <${x.at}>${x.flags.length ? '  {' + x.flags.join(', ') + '}' : ''}`);
}
console.log('\nexternal requests:', ext.length ? ext : 'none');
await b.close();
