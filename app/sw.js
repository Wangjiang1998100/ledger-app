/* 离线缓存：核心应用文件本地可用；原生版 OCR 引擎与语言包随 APK 内置 */
const CACHE = 'ledger-v0.4.0';
const ASSETS = [
  './', './index.html', './manifest.webmanifest',
  './css/styles.css?v=5',
  './js/utils.js?v=5', './js/icons.js?v=5', './js/db.js?v=5', './js/ocr.js?v=5', './js/cloud.js?v=5', './js/app.js?v=5',
  './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  const u = new URL(req.url);
  if (req.method !== 'GET' || u.origin !== self.location.origin || u.pathname.startsWith('/api/')) return;
  e.respondWith(
    fetch(req).then(res => {
      if (res && res.status === 200) {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(req, copy));
      }
      return res;
    }).catch(() => caches.match(req).then(r => r || caches.match('./index.html')))
  );
});
