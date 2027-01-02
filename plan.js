'use strict';
// Route editor on the map: tap to add a point, drag a point to move it, drag the line to bend it. The route itself is the one of the Route tab.
const Plan = window.Plan = (() => {
  let X, map, on = false, add = 'end', sel = -1, past = [], dots = [], mids = [], was = null, moving = false, tapped = 0;
  const box = $('plan'), line = P => P.filter(p => p?.lat != null), fine = (v, n = 1) => v < 100 ? v.toFixed(n) : Math.round(v);
  const at = t => { if (!isMe(t)) return X.spot(t); const h = X.home(); return { ...h, c: X.fix?.gs > 30 ? 'Start position' : 'My position', me: true }; };

  // ---------- which point was meant ----------
  const LAYERS = [['ad', f => f.properties.k === 'AD', 5.5], ['ad', f => f.properties.k !== 'AD', 8.5], ['pts', () => true, 8.8], ['nav', () => true, 7.5]];
  function snap(px) {      // the airfield, reporting point or beacon under the finger, if it is drawn at this zoom
    const z = map.getZoom(), a = map.unproject([px.x - 24, px.y + 24]), b = map.unproject([px.x + 24, px.y - 24]); let m = z < 8 ? 15 : 20, hit = null;
    for (const [id, ok, from] of LAYERS) if (z >= from) for (const f of X.chart[id].features) { const [lon, lat] = f.geometry.coordinates; if (lon < a.lng || lon > b.lng || lat < a.lat || lat > b.lat || !ok(f)) continue; const q = map.project([lon, lat]), d = Math.hypot(q.x - px.x, q.y - px.y) - (id === 'ad' ? 3 : 0); if (d < m) { m = d; hit = { p: f.properties, id, at: { lon, lat } }; } }
    return hit;
  }
  function place(p) {      // a name for a bare spot, from the towns and villages of the map
    let b = null, m = 15; try { for (const f of map.querySourceFeatures('osm', { sourceLayer: 'place', filter: ['match', ['get', 'class'], ['city', 'town', 'village'], true, false] })) { const [lon, lat] = f.geometry.coordinates, d = dist({ lon, lat }, p), n = f.properties['name:latin'] || f.properties.name; if (n && d < m) { m = d; b = { n, lon, lat }; } } } catch { } return !b ? '' : m < .8 ? b.n : `${Math.max(1, Math.round(m))} nm ${wind8(bearing(b, p))} ${b.n}`;
  }
  function code({ p, id, at: q }) {      // what goes in the From, Via and To boxes
    const t = !p ? '' : id === 'pts' ? p.a ? `${p.a}/${p.c}` : '' : id === 'nav' ? `${p.k}/${p.c}` : p.c; if (t && !/\s/.test(t)) { const a = pointOf(t); if (a && dist(a, q) < 3) return t.toUpperCase(); }
    const k = llCode(q), n = p ? p.l || p.n || p.c : place(q); if (n) names[k] = n; return k;
  }
  const who = (t, p) => { if (!p) return [t, 'not known: remove it or correct it in the Route tab']; if (p.me) return [p.c, p.lat == null ? 'waiting for GPS' : '']; if (p.free) return [p.n || p.c, p.n ? llText(p) : '']; const f = X.chart.ad.features.find(f => f.properties.c === p.c), a = /^(VOR|NDB)\/(.+)/.exec(p.c), r = /^(.+)\/(.+)/.exec(p.c); return [f ? f.properties.i || `${p.c} ${f.properties.n}` : a ? `${a[2]} ${a[1]}` : r ? `${r[2]}, ${r[1]}` : p.c, '']; };

  // ---------- changes ----------
  function put(L, s = -1) {
    past.push(tripList()); if (past.length > 60) past.shift(); write(L); sel = s; render(); if (s >= 0) $('plL').children[s]?.scrollIntoView({ block: 'nearest' });
  }
  function write(L) {      // "my position" between two points becomes a fixed one
    const o = L.map((t, i) => { if (!isMe(t) || !i || i === L.length - 1) return t; const h = X.home(); if (!h) return null; const k = llCode(h); names[k] = 'Start position'; return k; }).filter((t, i, a) => t && t !== a[i - 1]); setTrip(o); X.redraw();
  }
  function slot(p, L) {      // on the way: where it makes the trip the least longer
    if (L.length < 2 || add === 'end') return L.length; const P = L.map(at); let b = L.length, m = 1e9; for (let i = 1; i < L.length; i++) { const u = P[i - 1], v = P[i]; if (u?.lat == null || v?.lat == null) continue; const d = dist(u, p) + dist(p, v) - dist(u, v); if (d < m - 1e-6) { m = d; b = i; } } return b;
  }
  function onLine(px, L) {      // tapped on the line itself: that leg, whatever the setting
    const P = L.map(t => { const p = at(t); return p?.lat == null ? null : map.project([p.lon, p.lat]); }); let b = 0, m = 13; for (let i = 1; i < P.length; i++) { const u = P[i - 1], v = P[i]; if (!u || !v) continue; const dx = v.x - u.x, dy = v.y - u.y, t = clamp(((px.x - u.x) * dx + (px.y - u.y) * dy) / (dx * dx + dy * dy || 1), 0, 1), d = Math.hypot(u.x + t * dx - px.x, u.y + t * dy - px.y); if (d < m) { m = d; b = i; } } return b;
  }
  function insert(t, i) { const L = tripList(); if (L[i - 1] === t || L[i] === t) { sel = L[i] === t ? i : i - 1; return render(); } L.splice(i, 0, t); put(L, i); }
  function tap(e) {
    if (e.originalEvent.target.closest?.('.maplibregl-marker') || Date.now() - tapped < 320) return; tapped = Date.now();
    const L = tripList(), q = snap(e.point) || { at: { lon: e.lngLat.lng, lat: e.lngLat.lat } }; insert(code(q), onLine(e.point, L) || slot(q.at, L));
  }

  // ---------- the handles on the map ----------
  function handle(cls, text, label, p, drag) { const b = X.el('button', cls, text); b.type = 'button'; b.setAttribute('aria-label', label); return new maplibregl.Marker({ element: b, draggable: drag }).setLngLat([p.lon, p.lat]).addTo(map); }
  function follow(mk, L, i, fresh) {      // the line and the figures move with the finger
    const P = L.map(at); mk.on('dragstart', () => { moving = true; mk.getElement().classList.add('drag'); if (fresh) mids.forEach(m => m !== mk && m.remove()); });
    mk.on('drag', () => { const q = mk.getLngLat(), s = snap(map.project(q)), p = s ? { ...s.at } : { lon: q.lng, lat: q.lat }, W = [...P]; W.splice(i, fresh ? 0 : 1, { ...p, c: '' }); const ok = line(W); X.paint(ok); head(ok, s ? 'On ' + (s.p.i || s.p.l || s.p.c) : 'Let go to drop it here'); });
    mk.on('dragend', () => { moving = false; tapped = Date.now(); const q = mk.getLngLat(), t = code(snap(map.project(q)) || { at: { lon: q.lng, lat: q.lat } }), N = [...L]; N.splice(i, fresh ? 0 : 1, t); put(N, i); });
  }
  function handles() {
    for (const m of [...dots, ...mids]) m.remove(); dots = []; mids = []; if (!on) return; const L = tripList(), P = L.map(at);
    P.forEach((p, i) => { if (p?.lat == null) return; const m = handle('wpm' + (i === sel ? ' on' : ''), i + 1, `Point ${i + 1}, ${who(L[i], p)[0]}`, p, !p.me); if (!p.me) follow(m, L, i); m.getElement().onclick = () => { if (Date.now() - tapped > 60) pick(i); }; dots.push(m); });
    for (let i = 1; i < P.length; i++) { const a = P[i - 1], b = P[i]; if (a?.lat == null || b?.lat == null) continue; const u = map.project([a.lon, a.lat]), v = map.project([b.lon, b.lat]); if (Math.hypot(u.x - v.x, u.y - v.y) < 84) continue; const c = along(a, bearing(a, b), dist(a, b) / 2), m = handle('wpp', '+', `New point between ${i} and ${i + 1}`, c, true); follow(m, L, i, true); m.getElement().onclick = () => { if (Date.now() - tapped > 60) insert(code({ at: c }), i); }; mids.push(m); }
  }
  function pick(i, go) { sel = i; render(); $('plL').children[i]?.scrollIntoView({ block: 'nearest' }); const p = go && at(tripList()[i]); if (p?.lat != null) map.easeTo({ center: [p.lon, p.lat], duration: 400 }); }

  // ---------- the list ----------
  function head(P, note) {
    const g = +$('tas').value || 110, D = P.length > 1 ? makePath(P).total : 0, a = !note && X.tripWx(); $('plT').replaceChildren(X.el('b', '', D ? `${fine(D)} nm, ${hm(a ? a.t1 - a.t0 : D / g * HOUR)}` : 'Route'), note || (D ? a ? 'with the wind of your gramet' : `at ${g} kt, no wind` : 'Tap the map to add points'));
  }
  const ICON = { up: 'M6 15l6-6 6 6', down: 'M6 9l6 6 6-6', x: 'M6 6l12 12M18 6L6 18' }, btn = (k, label, f, off) => { const b = X.el('button'); b.type = 'button'; b.disabled = !!off; b.setAttribute('aria-label', label); b.innerHTML = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICON[k]}"/></svg>`; b.onclick = f; return b; };
  function render() {
    if (!on || moving) return; const L = tripList(), P = L.map(at), n = L.length, g = +$('tas').value || 110, o = $('plL'), top = o.scrollTop; head(line(P)); $('plA').hidden = n < 2; for (const b of $('plA').querySelectorAll('button')) b.setAttribute('aria-pressed', b.dataset.a === add);
    o.replaceChildren(...L.map((t, i) => {
      const li = X.el('li', i === sel ? 'on' : ''), p = P[i], q = P[i - 1], [a, b] = who(t, p), nm = X.el('button', 'nm'), name = a; nm.type = 'button'; nm.onclick = () => pick(i, true); const d = i && p?.lat != null && q?.lat != null && dist(q, p);
      nm.append(X.el('b', '', a), X.el('small', '', d ? `${X.mag(bearing(q, p), X.varAt(q))}M, ${fine(d)} nm, ${hm(d / g * HOUR)}` : b || (i ? '' : 'Start')));
      const swap = k => () => { const N = [...L]; [N[i], N[i + k]] = [N[i + k], N[i]]; put(N, i + k); }; li.append(X.el('span', 'nb', i + 1), nm, btn('up', `Move ${name} up`, swap(-1), !i), btn('down', `Move ${name} down`, swap(1), i === n - 1), btn('x', `Remove ${name}`, () => put(L.filter((_, k) => k !== i)))); return li;
    }));
    if (n < 2) { const li = X.el('li', 'hint'); li.append(X.el('p', '', n ? 'Now tap the next point: an airfield, a reporting point, a beacon, or any spot on the map.' : 'Tap an airfield, a reporting point, a beacon, or any spot on the map. Drag a point to move it.')); if (!n) { const b = X.el('button', '', 'Start from my position'); b.type = 'button'; b.onclick = () => X.fix ? put(['My location', '']) : X.note('Waiting for a GPS position first.'); li.append(b); } o.append(li); }
    o.scrollTop = top; $('plU').disabled = !past.length; $('plR').disabled = $('plG').disabled = n < 2; $('plC').disabled = !n; $('plB').disabled = n < 2 || L[0] === L[n - 1]; handles();
  }
  async function open(whole) {
    if (!X || on) return; on = true; past = []; sel = -1; X.close(); X.hold(true); was = X.straight(null); if (was && !tripList().length) write(['My location', pointOf(was.c) ? was.c.toUpperCase() : (names[llCode(was)] = was.c, llCode(was))]); add = tripList().length > 1 ? 'way' : 'end';
    $('map').classList.add('edit'); box.hidden = false; map.doubleClickZoom.disable(); map.resize(); const P = line(tripList().map(at)); if (whole && P.length > 1) { const b = new maplibregl.LngLatBounds(); P.forEach(p => b.extend([p.lon, p.lat])); map.fitBounds(b, { padding: { top: $('maptop').offsetHeight + (innerHeight < 500 ? 62 : 34), bottom: 44, left: X.fix && innerHeight >= 500 ? 96 : 50, right: 44 }, maxZoom: 11, duration: 0 }); } render();
  }
  function stop() {
    if (!on) return; on = false; handles(); box.hidden = true; $('map').classList.remove('edit'); map.doubleClickZoom.enable(); map.resize(); if (was && !past.length) X.straight(was); was = null; X.redraw(); X.hold(false); window.Fly?.tick(true);
  }
  for (const b of $('plA').querySelectorAll('button')) b.onclick = () => { add = b.dataset.a; render(); };
  $('plD').onclick = stop; $('plU').onclick = () => { if (past.length) { write(past.pop()); sel = -1; render(); } }; $('plR').onclick = () => put(tripList().reverse()); $('plC').onclick = () => { add = 'end'; put([]); };
  $('plB').onclick = () => { const L = tripList(); put([...L, L[0]], L.length); }; $('plG').onclick = () => { stop(); setTab('route'); scrollTo(0, 0); $('f').requestSubmit(); };

  return {
    ready(o) { X = o; map = X.map; map.on('zoomend', () => { if (on && !moving) handles(); }); },
    open, stop, tap, join(q) { const t = code(q), L = tripList(); open().then(() => { const i = slot(q.at, L); insert(t, i); }); }, get on() { return on; }
  };
})();
