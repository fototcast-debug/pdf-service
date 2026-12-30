// Работа без интернета. При каждом выпуске новой версии меняйте номер в CACHE.
const CACHE = 'pdfservice-v02';
const ASSETS = [
  './', './index.html', './style.css', './app.js', './content.js', './audio.js', './audio.css', './manifest.webmanifest',
  './icon-192.png', './icon-512.png', './icon-maskable-512.png',
  './lib/pdf-lib.min.js', './lib/pdf.min.mjs', './lib/pdf.worker.min.mjs', './lib/lame.min.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request))
  );
});
