// Keeps the app opening without signal: newest files when online, saved ones otherwise.
const C = 'gramet-v32', TILES = 'gramet-tiles-1', APP = ['./', 'app.js', 'map.js', 'extra.js', 'trip.js', 'fly.js', 'plate.js', 'log.js', 'maplibre-gl.js', 'maplibre-gl.css', 'chart.json', 'airports.txt', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'];
const HOSTS = ['tiles.openfreemap.org', 'nwy-tiles-api.prod.newaydata.com', 's3.amazonaws.com'];
self.addEventListener('install', e => e.waitUntil(caches.open(C).then(c => c.addAll(APP.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('gramet-') && n !== C && n !== TILES).map(n => caches.delete(n)))).then(() => self.clients.claim())));
// Map pieces: saved copy first. The base map changes name every week, so its date is left out of the saved name.
let count = 0;
async function tile(req) {
  const c = await caches.open(TILES), key = req.url.replace(/planet\/\d+_\d+_\w+/, 'planet/any'), had = await c.match(key), index = req.url.endsWith('/planet');
  if (had && !index) return had;
  try {
    const r = await fetch(req); if (r.ok) { await c.put(key, r.clone()).catch(() => { }); if (++count % 200 === 0) { const k = await c.keys(); for (const o of k.slice(0, Math.max(0, k.length - 6000))) await c.delete(o); } } return r;
  } catch (x) { if (had) return had; throw x; }
}
// Plates: the copy of this 28-day cycle first, and only that one is kept.
async function plate(req) {
  const c = await caches.open(TILES), had = await c.match(req); if (had) return had;
  const r = await fetch(req); if (r.ok) { for (const o of await c.keys()) if (new URL(o.url).pathname === new URL(req.url).pathname) await c.delete(o); await c.put(req, r.clone()).catch(() => { }); } return r;
}
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET') return;
  if (HOSTS.includes(u.host)) return e.respondWith(tile(e.request));
  if (u.origin !== location.origin || /\/(ogimet|wx|traffic|day)\?/.test(e.request.url)) return;
  if (/\/vac\/LF..\.pdf$/.test(u.pathname)) return e.respondWith(plate(e.request));
  const saved = () => caches.match(e.request, { ignoreSearch: true });
  if (/(airports\.txt|maplibre-gl\.(js|css)|pdf(\.worker)?\.min\.mjs)$/.test(u.pathname)) return e.respondWith(saved().then(r => r || fetch(e.request).then(r => { if (r.ok) { const k = r.clone(); caches.open(C).then(c => c.put(e.request, k)); } return r; })));
  e.respondWith(fetch(e.request).then(r => { if (r.ok) { const k = r.clone(); caches.open(C).then(c => c.put(e.request, k)); } return r; }).catch(() => saved()));
});
