// Bootstrap: load data, register service worker, wire navigation.
import { S, loadAll, go, render, $, toast, save } from './core.js';
import './screens-main.js';
import './screens-import.js';
import './screens-plan.js';
import './screens-more.js';

window.APP_VERSION = '1.3.0';

async function start() {
  try { await loadAll(); }
  catch (e) { document.getElementById('main').innerHTML = `<div class="card"><h3>Storage unavailable</h3><p>${e.message}. In Safari, private browsing blocks storage.</p></div>`; return; }
  document.querySelectorAll('.tabbar [data-route]').forEach(b => b.onclick = () => {
    if (b.dataset.route === 'txns') S.ui.txnFilter = { src: S.ui.txnFilter?.src || 'all' };
    go(b.dataset.route);
  });
  window.addEventListener('popstate', e => { const st = e.state; S.ui.route = st?.name || 'home'; S.ui.params = st?.params || {}; document.getElementById('sheet')?.remove(); render(); });
  const initial = (location.hash || '#home').slice(1);
  history.replaceState({ name: initial, params: {} }, '', '#' + initial);
  S.ui.route = ['home', 'txns', 'import', 'plan', 'more'].includes(initial) ? initial : 'home';
  render();
  // ask once for persistent storage (needs no prompt on iOS Home Screen apps)
  if (navigator.storage?.persist && !S.meta.persistAsked) {
    try { await navigator.storage.persist(); } catch { /* */ }
    S.meta.persistAsked = true; save.meta();
  }
  // first-run storage warning
  if (!S.meta.warned) {
    S.meta.warned = true; save.meta();
    setTimeout(() => toast('Your data stays on this device. Back up regularly (More › Backup).', 5000), 800);
  }
}

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  const hadController = !!navigator.serviceWorker.controller; // first install isn't an "update"
  navigator.serviceWorker.register('./sw.js').then(reg => {
    const hadActive = !!reg.active;
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => {
        if (w.state === 'installed' && hadController && hadActive) {
          const b = $('#update'); b.hidden = false; b.onclick = () => { w.postMessage('skipWaiting'); };
        }
      });
    });
  }).catch(err => console.warn('SW registration failed', err));
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloaded) { reloaded = true; location.reload(); } });
}

start();
