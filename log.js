'use strict';
// Flight recorder: keeps your flights on this phone, draws them on the map and saves them as GPX.
// Uses $, dist, store, zulu, pad from app.js. map.js hands every GPS position to fix().
const Log = window.Log = (() => {
  let X, map, el, rec = null, all = [], base = null, saved = 0, ask = null, wasOff = false, msg = null; const HOUR_ = 36e5, STILL = 30 * 6e4;
  const svg = d => `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const btn = (t, f, l) => { const b = el('button', '', t); b.type = 'button'; b.onclick = f; if (l) b.setAttribute('aria-label', l); return b; }, dur = ms => `${Math.floor(ms / HOUR_)}:${pad(Math.floor(ms / 6e4) % 60)}`, ft = n => Math.round(n / 100) * 100;

  const say = t => { clearTimeout(say.t); msg = t; bar(); say.t = setTimeout(() => { msg = null; bar(); }, 9000); };      // in the recording bar: map notes are wiped by the next position

  // ---------- storage: one record per flight, { id, p: [time, lat, lon, feet, knots, ...] } in one flat list ----------
  const open_ = () => base ??= new Promise((k, x) => { const r = indexedDB.open('gramet', 1); r.onupgradeneeded = () => r.result.createObjectStore('flights', { keyPath: 'id' }); r.onsuccess = () => k(r.result); r.onerror = () => { base = null; x(r.error); }; });
  const act = async (mode, f) => { const d = await open_(); return new Promise((k, x) => { const t = d.transaction('flights', mode), q = f(t.objectStore('flights')); t.oncomplete = () => k(q.result); t.onerror = t.onabort = () => x(t.error); }); };
  const keep = f => act('readwrite', s => s.put(f)), drop = id => act('readwrite', s => s.delete(id));
  const last = f => f.p.length - 5, end = f => f.p.length ? f.p[last(f)] : f.id, each = (f, g) => { for (let i = 0; i < f.p.length; i += 5) g(f.p[i], f.p[i + 1], f.p[i + 2], f.p[i + 3], f.p[i + 4]); };
  const name = f => f.a || f.b ? f.a === f.b ? `Local flight at ${f.a}` : f.a && f.b ? `${f.a} to ${f.b}` : f.a ? `From ${f.a}` : `To ${f.b}` : 'Flight', day = t => new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  function field(la, lo) { let b = '', m = 2; for (const a of X?.chart.ad.features ?? []) if (a.properties.k === 'AD') { const d = dist({ lat: la, lon: lo }, { lon: a.geometry.coordinates[0], lat: a.geometry.coordinates[1] }); if (d < m) { m = d; b = a.properties.c; } } return b; }

  // ---------- recording ----------
  async function start() {
    if (rec) return stopAsk(); rec = { id: Date.now(), p: [], nm: 0, max: null, live: 1, seen: Date.now() };
    try { await keep(rec); } catch { rec = null; return say('This browser cannot keep flights. Private browsing blocks it.'); }
    navigator.storage?.persist?.().catch(() => { }); window.Map_go?.(); const f = X.fix; if (f && Date.now() - f.t < 10000) fix(f); paint(); bar(); draw();
  }
  function fix(f) {
    if (!rec || f.acc > 200) return; const p = rec.p, i = p.length - 5; rec.seen = f.t;
    if (i >= 0) {
      const dt = f.t - p[i], d = dist({ lat: p[i + 1], lon: p[i + 2] }, f), turn = f.trk != null && rec.trk != null && Math.abs((f.trk - rec.trk + 540) % 360 - 180) > 8; if (dt <= 0) return;
      if (d > .03) rec.moved = f.t; else if (rec.nm > 1 && f.t - (rec.moved || p[i]) > STILL) { stop(); return say('Recording stopped: you have not moved for 30 minutes.'); }
      if (d < Math.max(.012, f.acc / 1852 / 3) || dt < (turn ? 1900 : 4900)) return bar(); rec.nm += d;
    } else rec.moved = f.t;
    p.push(f.t, +f.lat.toFixed(5), +f.lon.toFixed(5), f.alt == null ? null : Math.round(f.alt), Math.round(f.gs || 0)); rec.trk = f.trk; if (f.alt != null) rec.max = Math.max(rec.max ?? -1e4, f.alt);
    if (Date.now() - saved > 15000) { saved = Date.now(); keep(rec).catch(() => say('The flight could not be saved: this phone may be full.')); } bar(); draw();
  }
  async function stop() {
    const f = rec; if (!f) return; rec = null; clearTimeout(ask); ask = null; const n = f.p.length; if (n < 25 || f.nm < .3) { await drop(f.id).catch(() => { }); paint(); bar(); draw(); return say('Nothing kept: you have hardly moved.'); }
    delete f.live; delete f.trk; delete f.seen; delete f.moved; f.a = field(f.p[1], f.p[2]); f.b = field(f.p[n - 4], f.p[n - 3]); all.unshift(f); paint(); bar(); draw(); await keep(f).catch(() => say('The flight could not be saved: this phone may be full.')); if (!$('sheet').hidden && $('shin').querySelector('.fls')) list();
  }
  function stopAsk() { if (ask) return stop(); ask = setTimeout(() => { ask = null; bar(); }, 5000); bar(); }      // two taps, so that a bump does not end the recording
  function bar() {
    const b = $('xRec'); if (!X) return; if (!rec) { b.dataset.s = ''; b.replaceChildren(el('span', '', msg || '')); b.hidden = !msg; return; } const n = rec.p.length, t = n ? Math.max(end(rec), rec.seen) - rec.p[0] : 0, dot = el('i', 'dot'), s = btn(ask ? 'Stop now?' : 'Stop', stopAsk, 'Stop recording'); if (ask) s.className = 'bad';
    const tx = msg || (n ? `Recording ${dur(t)}, ${rec.nm.toFixed(rec.nm < 10 ? 1 : 0)} nm${rec.max == null ? '' : `, max ${X.ftxt(ft(rec.max))} ft`}` : 'Recording. Waiting for GPS'); if (b.firstChild && b.dataset.s === String(!!ask)) b.children[1].textContent = tx; else b.replaceChildren(dot, el('span', '', tx), s); b.dataset.s = !!ask; b.hidden = false;
  }
  const paint = () => $('l-rec')?.setAttribute('aria-pressed', !!rec);

  // ---------- on the map ----------
  function draw() {
    if (!map) return; const E = F => ({ type: 'FeatureCollection', features: F }), parts = (f, F = []) => { let c = [], t0 = 0; const cut = () => { if (c.length > 1) F.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: c }, properties: { id: f.id } }); c = []; }; each(f, (t, la, lo) => { if (t - t0 > 6e5) cut(); c.push([lo, la]); t0 = t; }); cut(); return F; };      // a hole of ten minutes is not joined
    const on = all.filter(f => !f.hid), key = on.map(f => f.id).join(); if (draw.key !== key) { draw.key = key; map.getSource('l-old').setData(E([...on].reverse().flatMap(f => parts(f)))); }
    map.getSource('l-now').setData(E(rec ? parts(rec) : []));
  }
  function zoom(f) { const b = new maplibregl.LngLatBounds(); each(f, (t, la, lo) => b.extend([lo, la])); if (f.hid) { delete f.hid; keep(f).catch(() => { }); draw(); } X.close(); map.fire('dragstart'); map.fitBounds(b, { padding: { top: 90, bottom: 130, left: 60, right: 60 }, maxZoom: 13 }); }

  // ---------- list ----------
  function gpx(f) {
    const P = []; each(f, (t, la, lo, h) => P.push(`<trkpt lat="${la}" lon="${lo}">${h == null ? '' : `<ele>${(h / 3.28084).toFixed(1)}</ele>`}<time>${new Date(t).toISOString().slice(0, 19)}Z</time></trkpt>`));
    return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Gramet" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>${name(f)}</name><trkseg>\n${P.join('\n')}\n</trkseg></trk></gpx>\n`;
  }
  async function send(f) {
    const n = `flight_${new Date(f.p[0]).toISOString().slice(0, 16).replace(/[T:]/g, '-')}${f.a ? '_' + f.a : ''}${f.b ? '_' + f.b : ''}.gpx`, file = new File([gpx(f)], n, { type: 'application/gpx+xml' });
    if (matchMedia('(pointer:coarse)').matches && navigator.canShare?.({ files: [file] })) { try { return await navigator.share({ files: [file] }); } catch (e) { if (e.name === 'AbortError') return; } }
    const a = el('a'); a.href = URL.createObjectURL(file); a.download = n; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  function list() {
    window.Extra?.tray(false); X.show(b => {
      b.append(el('h4', 'fls', 'My flights')); const T = all.reduce((s, f) => s + end(f) - f.p[0], 0), N = all.reduce((s, f) => s + f.nm, 0);
      b.append(el('p', 'soft', all.length ? `${all.length} flight${all.length > 1 ? 's' : ''}, ${dur(T)} hours, ${X.ftxt(N)} nm. Kept on this phone only: save the ones you want as GPX.` : 'No flights yet. Tap Record in Tools before you take off. Keep the app open and the screen on: the phone stops GPS when the app is hidden.'));
      if (all.length > 1) { const some = all.some(f => !f.hid), h = btn(some ? 'Take all off the map' : 'Show all on the map', async () => { for (const f of all) { if (some) f.hid = 1; else delete f.hid; await keep(f).catch(() => { }); } draw(); list(); }); h.className = 'lnk'; b.append(h); }
      for (const f of all) {
        const d = el('details', 'asp fl'), m = el('summary'), tx = el('span'), tk = el('label', 'tk'), c = el('input'), g = el('div', 'btns'); tx.append(el('b', '', name(f)), el('small', '', `${day(f.p[0])}, ${zulu(f.p[0])} to ${zulu(end(f))}`), el('small', '', `${dur(end(f) - f.p[0])}, ${f.nm.toFixed(0)} nm${f.max == null ? '' : `, max ${X.ftxt(ft(f.max))} ft`}`));
        c.type = 'checkbox'; c.checked = !f.hid; c.setAttribute('aria-label', 'Show on the map'); c.onchange = () => { if (c.checked) delete f.hid; else f.hid = 1; keep(f).catch(() => { }); draw(); }; tk.onclick = e => e.stopPropagation(); tk.append(c); m.append(tk, tx); d.append(m);
        const del = btn('Delete', async () => { if (del.textContent === 'Delete') { del.textContent = 'Delete for good?'; setTimeout(() => del.textContent = 'Delete', 5000); return; } try { await drop(f.id); } catch { return say('The flight could not be deleted.'); } all = all.filter(q => q !== f); draw(); list(); }); del.className = 'del'; g.append(btn('See it', () => zoom(f)), btn('Save GPX', () => send(f)), del); d.append(g); b.append(d);
      }
    });
  }

  // after the app was closed: go on with a recording that stopped less than three hours ago, else finish it
  const back = (async () => {
    try { all = (await act('readonly', s => s.getAll())).sort((a, b) => b.id - a.id); } catch { all = []; } const L = all.filter(f => f.live); all = all.filter(f => !f.live); const f = L[0]; for (const o of L.slice(1)) finish(o);
    if (f) { if (Date.now() - end(f) < 3 * HOUR_) { rec = f; rec.seen = end(f); rec.moved = Date.now(); wasOff = true; } else finish(f); }
  })();
  function finish(f) { if (f.p.length < 25 || f.nm < .3) return drop(f.id).catch(() => { }); delete f.live; delete f.trk; delete f.seen; delete f.moved; f.late = 1; all.push(f); all.sort((a, b) => b.id - a.id); keep(f).catch(() => { }); }
  document.addEventListener('visibilitychange', () => { if (document.hidden && rec) keep(rec).catch(() => { }); });
  return {
    async ready(o) {
      X = o; map = X.map; el = X.el; const E = { type: 'FeatureCollection', features: [] }, w = (a, b) => ['interpolate', ['linear'], ['zoom'], 6, a, 11, b], cap = { 'line-cap': 'round', 'line-join': 'round' };
      for (const s of ['l-old', 'l-now']) map.addSource(s, { type: 'geojson', data: E }); map.addLayer({ id: 'l-old0', type: 'line', source: 'l-old', layout: cap, paint: { 'line-color': '#fff', 'line-width': w(2.6, 5), 'line-opacity': .8 } }, 'route0'); map.addLayer({ id: 'l-old', type: 'line', source: 'l-old', layout: cap, paint: { 'line-color': '#e8590c', 'line-width': w(1.4, 2.6) } }, 'route0');
      map.addLayer({ id: 'l-now0', type: 'line', source: 'l-now', layout: cap, paint: { 'line-color': '#111', 'line-width': 5.5 } }, 'ahead0'); map.addLayer({ id: 'l-now', type: 'line', source: 'l-now', layout: cap, paint: { 'line-color': '#ff8a1f', 'line-width': 3.2 } }, 'ahead0');
      const T = $('tools'); for (const [k, t, d, f] of [['rec', 'Record', '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4" fill="currentColor"/>', () => { window.Extra?.tray(false); start(); }], ['mine', 'My flights', '<circle cx="5" cy="19" r="2"/><path d="M7 18.500c5-1 2-7 6-8.500 3-1 4 1 6-3M16 7l3.500-1L20 9.500"/>', list]]) { const b = el('button'); b.type = 'button'; b.id = 'l-' + k; b.innerHTML = svg(d); b.append(t); b.onclick = f; T.append(b); }
      await back; for (const f of all) if (f.late) { delete f.late; f.a = field(f.p[1], f.p[2]); f.b = field(f.p[f.p.length - 4], f.p[f.p.length - 3]); keep(f).catch(() => { }); } paint(); bar(); draw(); if (wasOff && rec) say('Recording goes on. The time the app was closed is missing.'); wasOff = false;
    },
    fix, start, stop, list, gpx, back, get on() { return !!rec; }, get state() { return { rec, all }; }
  };
})();
