/* Service worker: aplikacija radi i bez interneta.
   Uvek prvo pokušava da preuzme najnoviju verziju sa interneta,
   a sačuvanu kopiju koristi samo kada interneta nema. */
var CACHE = 'foto-studio-v3';
var FILES = [
  './',
  './index.html',
  './app.js',
  './dc-lite.js',
  './manifest.webmanifest',
  './logo.png',
  './paket-1.jpg',
  './paket-2.jpg',
  './paket-3.jpg',
  './paket-4.jpg',
  './digitalna-bajka.jpg',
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
  e.respondWith(
    fetch(e.request).then(function (res) {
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
