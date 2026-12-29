/* Service worker: aplikacija radi i bez interneta.
   Uvek prvo pokušava da preuzme najnoviju verziju sa interneta,
   a sačuvanu kopiju koristi samo kada interneta nema. */
var CACHE = 'foto-studio-v19';
var FILES = [
  './',
  './index.html',
  './app.js', './desktop-scroll.js',
  './dc-lite.js',
  './upload.js',
  './config.js',
  './manifest.webmanifest',
  './logo.png',
  './paket-1.jpg',
  './paket-2.jpg',
  './paket-3.jpg',
  './paket-4.jpg',
  './icon-192.png',
  './icon-512.png',
  './favicon.png'
];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(FILES); }));
  self.skipWaiting();
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  var path = new URL(e.request.url).pathname;
  if (path.indexOf('/api/') !== -1 || path.indexOf('/admin') !== -1) return; // API i admin se nikad ne keširaju
  e.respondWith(
    // svoje fajlove uvek proveri na serveru (bez stare kopije iz memorije pregledača)
    (new URL(e.request.url).origin === self.location.origin
      ? fetch(e.request.url, { cache: 'no-cache', credentials: 'same-origin' })
      : fetch(e.request)
    ).then(function (res) {
      if (res && res.ok) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(e.request, copy); });
      }
      return res;
    }).catch(function () {
      return caches.match(e.request, { ignoreSearch: true });
    })
  );
});
