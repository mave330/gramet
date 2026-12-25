// Keeps the app opening without signal: newest files when online, saved ones otherwise.
const C = 'gramet-v10', APP = ['./', 'app.js', 'airports.txt', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(C).then(c => c.addAll(APP.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('gramet-') && n !== C).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin || /\/(ogimet|wx)\?/.test(e.request.url)) return;
  const saved = () => caches.match(e.request, { ignoreSearch: true });
  if (e.request.url.endsWith('airports.txt')) return e.respondWith(saved().then(r => r || fetch(e.request)));
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const k = r.clone(); caches.open(C).then(c => c.put(e.request, k)); } return r; }).catch(() => saved()));
});
