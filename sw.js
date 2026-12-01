/* Service worker: čuva aplikaciju za rad bez interneta.
   Kad menjate fajlove, povećajte broj verzije da bi telefoni preuzeli novu verziju. */
var CACHE = 'foto-studio-v2';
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
  }));
  self.clients.claim();
});

self.addEventListener('fetch', function (e) {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    caches.match(e.request).then(function (hit) {
      var net = fetch(e.request).then(function (res) {
        if (res && res.ok && (e.request.url.indexOf(self.location.origin) === 0 || e.request.url.indexOf('fonts.g') !== -1)) {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(e.request, copy); });
        }
        return res;
      }).catch(function () { return hit; });
      return hit || net;
    })
  );
});
