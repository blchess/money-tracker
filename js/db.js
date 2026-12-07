// IndexedDB storage (on this device only).
const DB = 'money-tracker', VER = 1;
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB, VER);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('txns')) db.createObjectStore('txns', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
function tx(store, mode, fn) {
  return open().then(db => new Promise((res, rej) => {
    const t = db.transaction(store, mode); const s = t.objectStore(store);
    let out; const r = fn(s); if (r && 'onsuccess' in r) r.onsuccess = () => { out = r.result; };
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  }));
}
export const db = {
  allTxns: () => tx('txns', 'readonly', s => s.getAll()),
  putTxns: (list) => tx('txns', 'readwrite', s => { for (const t of list) s.put(t); }),
  deleteTxns: (ids) => tx('txns', 'readwrite', s => { for (const id of ids) s.delete(id); }),
  clearTxns: () => tx('txns', 'readwrite', s => s.clear()),
  get: (k) => tx('kv', 'readonly', s => s.get(k)),
  set: (k, v) => tx('kv', 'readwrite', s => s.put(v, k)),
  allKV: () => open().then(db => new Promise((res, rej) => {
    const t = db.transaction('kv', 'readonly'); const s = t.objectStore('kv'); const out = {};
    const c = s.openCursor(); c.onsuccess = () => { const cur = c.result; if (cur) { out[cur.key] = cur.value; cur.continue(); } };
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error);
  })),
  clearAll: () => Promise.all([tx('txns', 'readwrite', s => s.clear()), tx('kv', 'readwrite', s => s.clear())]),
};
