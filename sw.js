// Opens the app from the saved copy, with or without signal. Every version has its own name here (C): change it at each release, that is what brings new files to phones.
const C = 'gramet-v40', TILES = 'gramet-tiles-1', APP = ['./', 'app.js', 'map.js', 'extra.js', 'trip.js', 'fly.js', 'plate.js', 'log.js', 'alert.js', 'plan.js', 'maplibre-gl.js', 'maplibre-gl.css', 'chart.json', 'circuits.json', 'airports.txt', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'];
const HOSTS = ['tiles.openfreemap.org', 'nwy-tiles-api.prod.newaydata.com', 's3.amazonaws.com'];
self.addEventListener('install', e => e.waitUntil(caches.open(C).then(c => c.addAll(APP.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('gramet-') && n !== C && n !== TILES).map(n => caches.delete(n)))).then(() => self.clients.claim())));
// Data that changes: the newest, but the saved copy when the network needs more than 2 seconds. The late answer is still kept for next time.
function newest(req, c, had) {
  const net = fetch(req).then(async r => { if (r.ok) await c.put(req, r.clone()).catch(() => { }); return r; }); net.catch(() => { });
  return Promise.race([net.then(r => r.ok ? r : had), new Promise(k => setTimeout(() => k(had), 2000))]).catch(() => had);
}
// Map pieces: saved copy first. The base map changes name every week, so its date is left out of the saved name.
let count = 0;
async function tile(req) {
  const c = await caches.open(TILES), key = req.url.replace(/planet\/\d+_\d+_\w+/, 'planet/any'), had = await c.match(key), index = req.url.endsWith('/planet');
  if (had && !index) return had;
  if (had) return newest(req, c, had);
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
  e.respondWith(caches.open(C).then(async c => {
    const had = await c.match(u.pathname === '/' || u.pathname === '/index.html' ? './' : e.request, { ignoreSearch: true });
    const notam = /\/notam(\.json|\/)/.test(u.pathname);      // always asked again, however long it takes; the saved ones only without network
    if (had && !notam) return /\/(chart|vac|circuits)\.json$/.test(u.pathname) ? newest(e.request, c, had) : had;
    try { const r = await fetch(e.request); if (r.ok) c.put(e.request, r.clone()).catch(() => { }); return r; } catch (x) { if (had) return had; throw x; }
  }));
});
