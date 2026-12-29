// Keeps the app opening while offline. Pages come from the network first so updates arrive at once;
// fingerprinted assets never change, so they come from the cache first. Audio is never touched.
const CACHE = 'jaskier-1';

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(['./', './icons/sprite.svg', './icons/icon-192.png', './icons/jaskier.svg']))
      .then(() => self.skipWaiting()),
  );
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});
const store = (req, res) => {
  if (res.ok && res.type === 'basic') {
    const copy = res.clone();
    caches.open(CACHE).then((c) => c.put(req, copy));
  }
  return res;
};
self.addEventListener('fetch', (e) => {
  const { request } = e;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin || request.headers.has('range')) return;
  const scope = new URL(self.registration.scope).pathname;
  const path = url.pathname.slice(scope.length);
  if (path.endsWith('.apk')) return; // the app itself goes straight to the browser's downloads
  if (path.startsWith('assets/')) {
    e.respondWith(caches.match(request).then((hit) => hit ?? fetch(request).then((r) => store(request, r))));
  } else if (request.mode === 'navigate' || /^(icons\/|catalog\/index|manifest)/.test(path)) {
    e.respondWith(
      fetch(request)
        .then((r) => store(request, r))
        .catch(() => caches.match(request).then((hit) => hit ?? caches.match('./'))),
    );
  }
});