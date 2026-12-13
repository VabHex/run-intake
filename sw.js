/* Run intake service worker: keeps the app's own files on the device so the calculator opens offline.
   It never touches requests to GitHub, so the token and calibration data are never cached here. */
'use strict';
const CACHE = 'run-intake-1.0.0';
const FILES = ['./', 'index.html', 'manifest.webmanifest', 'css/styles.css', 'js/app.js', 'js/model.js', 'js/vault.js',
  'js/calibration.js', 'icons/icon.svg', 'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, {cache: 'reload'})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('run-intake-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Network first, so updates arrive as soon as you are online; the saved copy is used when the
// network fails or takes longer than 4 seconds.
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const fromNet = fetch(req).then(res => { if (res.ok) cache.put(req, res.clone()); return res; });
    const timeout = new Promise(r => setTimeout(r, 4000));
    try {
      const res = await Promise.race([fromNet, timeout]);
      if (res) return res;
    } catch (err) { /* offline */ }
    const hit = await cache.match(req, {ignoreSearch: true}) || (req.mode === 'navigate' && await cache.match('index.html'));
    return hit || fromNet;
  })());
});
