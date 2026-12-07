// On-device OCR with the bundled Tesseract.js (no network).
import { parseHsbcWords, wordsFromTesseract, parseMoneyText } from './parse-ocr.js';

let workerP = null;
const base = new URL('../vendor/tesseract/', import.meta.url).href;

function loadScript(src) {
  return new Promise((res, rej) => {
    if (window.Tesseract) return res();
    const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load OCR engine'));
    document.head.appendChild(s);
  });
}

export async function getWorker(onProgress) {
  if (!workerP) {
    workerP = (async () => {
      await loadScript(base + 'tesseract.min.js');
      const w = await window.Tesseract.createWorker('eng', 1, {
        workerPath: base + 'worker.min.js',
        corePath: base + 'core/',
        langPath: base + 'lang',
        gzip: true,
        workerBlobURL: false,
        cacheMethod: 'none',
        logger: m => onProgress && onProgress(m),
      });
      await w.setParameters({ tessedit_pageseg_mode: '11', preserve_interword_spaces: '0' });
      return w;
    })();
    workerP.catch(() => { workerP = null; });
  }
  return workerP;
}

export async function loadImage(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image(); img.decoding = 'async'; img.src = url;
    await img.decode();
    return { img, url };
  } catch (e) { URL.revokeObjectURL(url); throw new Error('Could not open that image'); }
}

// Grayscale, upscale small screenshots, gentle contrast.
function prepCanvas(img, mode = window.OCR_PREP || 'soft') {
  const scale = img.naturalWidth < 1000 ? 2 : 1;
  const c = document.createElement('canvas');
  c.width = img.naturalWidth * scale; c.height = img.naturalHeight * scale;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, c.width, c.height);
  const d = g.getImageData(0, 0, c.width, c.height); const p = d.data;
  for (let i = 0; i < p.length; i += 4) {
    let y = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2];
    if (mode === 'hard') y = y > 200 ? 255 : y < 120 ? y * 0.6 : y;
    else if (mode === 'soft') y = y > 225 ? 255 : y; // whiten light grey bands only
    p[i] = p[i + 1] = p[i + 2] = y;
  }
  g.putImageData(d, 0, 0);
  return { canvas: c, scale };
}

export function cropRow(img, bbox, scale) {
  const pad = 6 * scale;
  const y0 = Math.max(0, bbox.y0 / scale - pad / scale), y1 = Math.min(img.naturalHeight, bbox.y1 / scale + pad / scale);
  const c = document.createElement('canvas'); const w = Math.min(img.naturalWidth, 900);
  const k = w / img.naturalWidth;
  c.width = w; c.height = Math.max(1, Math.round((y1 - y0) * k));
  c.getContext('2d').drawImage(img, 0, y0, img.naturalWidth, y1 - y0, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.8);
}

export async function ocrImage(blob, { today, carryDate, onProgress } = {}) {
  const { img, url } = await loadImage(blob);
  const { canvas, scale } = prepCanvas(img);
  const w = await getWorker(onProgress);
  const { data } = await w.recognize(canvas, {}, { blocks: true, text: false });
  const words = wordsFromTesseract(data);
  const res = parseHsbcWords(words, { width: canvas.width, height: canvas.height, today, carryDate });
  await rereadAmounts(w, canvas, res.rows);
  for (const r of res.rows) r.crop = cropRow(img, r.bbox, scale);
  return { ...res, url, width: img.naturalWidth, height: img.naturalHeight };
}

// Second pass: re-read each amount on its own, enlarged, with only money characters allowed.
// HSBC prints pence smaller, which the full-page pass often misreads.
async function rereadAmounts(w, canvas, rows) {
  const todo = rows.filter(r => r.amountBox);
  if (!todo.length) return;
  await w.setParameters({ tessedit_pageseg_mode: '7', tessedit_char_whitelist: '-+£0123456789.,' });
  try {
    for (const r of todo) {
      const b = r.amountBox, h = b.y1 - b.y0;
      const x0 = Math.max(0, Math.round(b.x0 - 1.6 * h)), y0 = Math.max(0, Math.round(b.y0 - 0.35 * h));
      const x1 = Math.min(canvas.width, Math.round(Math.max(b.x1 + 0.6 * h, r.amountRight || 0))), y1 = Math.min(canvas.height, Math.round(b.y1 + 0.35 * h));
      const k = 3, c = document.createElement('canvas');
      c.width = (x1 - x0) * k + 40; c.height = (y1 - y0) * k + 40;
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      g.imageSmoothingQuality = 'high'; g.drawImage(canvas, x0, y0, x1 - x0, y1 - y0, 20, 20, (x1 - x0) * k, (y1 - y0) * k);
      const { data } = await w.recognize(c, {}, { text: true, blocks: false });
      const txt = (data.text || '').trim().replace(/\s+/g, ' ');
      const p = parseMoneyText(txt);
      r.amountText2 = txt;
      if (!p) continue;
      const clean = p => !p.flags.some(f => /pence|cut off/.test(f));
      const first = parseMoneyText(r.amountText || '');
      if (clean(p) && (!first || !clean(first) || Math.abs(p.pence) === Math.abs(first.pence) || (data.confidence ?? 0) > 80)) {
        const sign = p.sign || (first && first.sign) || 0;
        r.amount = Math.abs(p.pence) * (sign < 0 ? -1 : 1);
        r.flags = r.flags.filter(f => !/pence|cut off|amount low/.test(f) && !(f === 'check in/out' && sign));
        if (!sign && !r.flags.includes('check in/out')) r.flags.push('check in/out');
      } else if (first && Math.abs(p.pence) === Math.abs(first.pence)) {
        // both readings agree on the digits (decimal point just too small to see) → trust it
        r.flags = r.flags.filter(f => !/pence guessed|amount low/.test(f));
        if (p.sign && !first.sign) { r.amount = Math.abs(r.amount) * p.sign; r.flags = r.flags.filter(f => f !== 'check in/out'); }
      } else if (first && p.sign && !first.sign) {
        r.amount = Math.abs(r.amount) * p.sign;
        r.flags = r.flags.filter(f => f !== 'check in/out');
      }
    }
  } finally {
    await w.setParameters({ tessedit_pageseg_mode: '11', tessedit_char_whitelist: '' });
  }
}
