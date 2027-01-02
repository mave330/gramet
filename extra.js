'use strict';
// Side panel of the map: rain radar, VFR plates, NOTAM and live traffic. Each one loads only when it is switched on.
// Uses $, dist, bearing, store, findAp, zulu from app.js and Plate from plate.js.
const Extra = window.Extra = (() => {
  let X, map, el, shown = false, live = [];
  const on = Object.assign({ rain: false, plate: false, notam: false, traf: false, day: false, wx: true }, store.get('extra')), E = { type: 'FeatureCollection', features: [] }, FONT = ['Noto Sans Bold'];
  const svg = d => `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const TOOLS = { plate: ['Plates', svg('<path d="M6 3h9l4 4v14H6zM14.500 3v5H19M9.500 17.500l6-6"/>')], traf: ['Traffic', svg('<path d="M12 2.500v6L3 14v2l9-2.500V19l-2.500 1.500V22L12 21l2.500 1V20.500L12 19v-5.500l9 2.500v-2l-9-5.500"/>')], day: ['Tracks', svg('<path d="M2 17c5 1 6-9 11-8s4 6 9 4M3 8c4-4 7 1 10 6s6 5 8 5M12 3c-1 6 3 8 9 5" stroke-width="1.300"/>')] };
  const get = async (u, ms = 45000) => { const r = await fetch(u, { signal: AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined }); if (!r.ok) throw Error(r.status); return r.json(); };
  const busy = (k, v) => $('x-' + (k === 'rain' ? 'wx' : k))?.classList.toggle('busy', v), bar = (id, ...c) => { const b = $(id); b.replaceChildren(...c.filter(Boolean)); b.hidden = false; }, btn = (t, f, label) => { const b = el('button', '', t); b.type = 'button'; b.onclick = f; if (label) b.setAttribute('aria-label', label); return b; };
  const pt = f => ({ lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }), hz = t => zulu(t);
  const point = (c, p) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: c }, properties: p });

  function tray(open) { $('tray').dataset.open = open; $('pull').setAttribute('aria-expanded', open); }
  function toggle(k) { on[k] = !on[k]; if (k === 'traf' && on.traf) window.Alert?.unlock(); store.set('extra', on); paint(); FN[k](on[k]); }
  function paint() { for (const k of ['plate', 'traf', 'notam', 'day']) $('x-' + k)?.setAttribute('aria-pressed', on[k]); $('x-wx').setAttribute('aria-pressed', on.wx || on.rain); }

  // ---------- rain radar ----------
  let frames = [], at = 0, play = null, rainT = 0;
  async function rain(v) {
    clearInterval(play); play = null; if (!v) { for (const f of frames) if (map.getLayer(f.id)) { map.removeLayer(f.id); map.removeSource(f.id); } frames = []; $('xRain').hidden = true; return; }
    busy('rain', true);
    try {
      const j = await get('https://api.rainviewer.com/public/weather-maps.json', 15000); if (!on.rain) return; rainT = Date.now();
      const N = j.radar.past.slice(-7).map(p => ({ id: 'rain' + p.time, t: p.time * 1000, u: `${j.host}${p.path}/256/{z}/{x}/{y}/2/1_1.png` })), keep = frames.length && at < frames.length - 1 ? frames[at].t : 0;
      for (const f of frames) if (!N.some(n => n.id === f.id) && map.getLayer(f.id)) { map.removeLayer(f.id); map.removeSource(f.id); }
      for (const f of N) if (!map.getSource(f.id)) { map.addSource(f.id, { type: 'raster', tiles: [f.u], tileSize: 256, maxzoom: 7 }); map.addLayer({ id: f.id, type: 'raster', source: f.id, layout: { visibility: 'none' }, paint: { 'raster-opacity': 0, 'raster-opacity-transition': { duration: 0 }, 'raster-fade-duration': 0 } }, 'f-nra'); }
      frames = N; at = Math.max(0, keep ? N.findIndex(f => f.t === keep) : N.length - 1); if (keep && at < 0) at = N.length - 1; rainBar(); step(at);
    } catch { if (on.rain) frames.length ? null : bar('xRain', el('span', 'bad', 'No rain radar without signal.'), btn('Retry', () => rain(true))); } finally { busy('rain', false); }
  }
  function rainBar() {
    const s = el('input'), p = btn('Play', () => { if (play) { clearInterval(play); play = null; p.textContent = 'Play'; return; } p.textContent = 'Stop'; for (const f of frames) map.setLayoutProperty(f.id, 'visibility', 'visible'); play = setInterval(() => step((at + 1) % frames.length), 700); });
    s.type = 'range'; s.min = 0; s.max = frames.length - 1; s.id = 'rainAt'; s.setAttribute('aria-label', 'Radar time'); s.oninput = () => step(+s.value); bar('xRain', p, s, el('span', '', '')); $('xRain').lastChild.id = 'rainTx';
  }
  function step(i) {
    at = i; frames.forEach((f, k) => { if (!map.getLayer(f.id)) return; if (k === i || !play) map.setLayoutProperty(f.id, 'visibility', k === i || play ? 'visible' : 'none'); map.setPaintProperty(f.id, 'raster-opacity', k === i ? .65 : 0); });
    const s = $('rainAt'), m = Math.round((Date.now() - frames[i].t) / 6e4); if (s) s.value = i; if ($('rainTx')) { $('rainTx').textContent = `Rain ${hz(frames[i].t)}, ${m} min ago`; $('rainTx').className = i === frames.length - 1 && m > 25 ? 'bad' : ''; }
  }

  // ---------- VFR plates ----------
  let has = null, pdf = null, now = null, coming = null, chosen = null, turn = 0, shownFits = []; const docs = new Map();
  const field = c => { const f = X.chart.ad.features.find(f => f.properties.c === c); if (f) return { c, ...pt(f), n: f.properties.n }; const a = findAp(c); return a && { ...a, n: '' }; };
  const strips = p => X.chart.rwy.features.map(f => f.geometry.coordinates).filter(([a, b]) => dist(p, { lon: (a[0] + b[0]) / 2, lat: (a[1] + b[1]) / 2 }) < 1.6);
  const list = async () => has ??= await get('vac.json').then(j => { store.set('vac', j); return new Set(j.ad); }).catch(() => { const j = store.get('vac'); if (j) return new Set(j.ad); throw Error('list'); });
  const link = c => `vac/${c}.pdf?c=${X.chart.cycle}`;
  async function doc(c) {
    if (docs.has(c)) return docs.get(c); pdf ??= import('./pdf.min.mjs').then(p => { p.GlobalWorkerOptions.workerSrc = 'pdf.worker.min.mjs'; return p; }).catch(e => { pdf = null; throw e; });
    const p = await pdf, r = await fetch(link(c)); if (!r.ok) throw Error(r.status); const d = await p.getDocument({ data: new Uint8Array(await r.arrayBuffer()) }).promise, o = { d, p };
    docs.set(c, o); for (const [k, v] of docs) if (docs.size > 4 && k !== c) { docs.delete(k); v.d.destroy(); } return o;
  }
  async function draw(pg, box, wide) {      // a page, or the framed part of it, as a picture
    const w = box[2] - box[0], h = box[3] - box[1], H = pg.view[3], s = wide / w, c = document.createElement('canvas'); c.width = Math.round(w * s); c.height = Math.round(h * s);
    await pg.render({ intent: 'print', canvasContext: c.getContext('2d', { alpha: false }), viewport: pg.getViewport({ scale: s, offsetX: -box[0] * s, offsetY: -(H - box[3]) * s }) }).promise; return c;
  }
  async function place(c) {
    const o = await doc(c); if (o.fits) return o.fits; const p = field(c), a = { ...p, rwy: strips(p) }, F = [], off = (await traced().catch(() => null))?.f[c]?.o || {};      // off: plates whose own degree marks are wrong
    for (let i = 1; i <= Math.min(4, o.d.numPages); i++) { const s = off[i - 1]; if (s === null) continue; const pg = await o.d.getPage(i), r = Plate.fit(await pg.getOperatorList(), o.p.OPS, a); if (r && s) r.corners = r.corners.map(p => [p[0] + s[0], p[1] + s[1]]); if (r && !F.some(f => f.unit > 2 === r.unit > 2)) F.push({ ...r, pg }); }
    return o.fits = F;
  }
  function unplate() { for (const k of ['plA', 'plB']) if (map.getLayer(k)) { map.removeLayer(k); map.removeSource(k); } now = null; }
  async function plate(v) {
    if (!v) { turn++; coming = null; unplate(); chosen = null; busy('plate', false); $('xPlate').hidden = true; return; } let me = turn;
    try {
      const L = await list(); if (me !== turn || !on.plate) return; const m = map.getCenter(), P = { lon: m.lng, lat: m.lat }; let c = chosen, best = 30;
      if (!c) { if (map.getZoom() < 8) { turn++; coming = null; if (now) unplate(); return bar('xPlate', el('span', '', 'Plates: zoom in to an airfield')); } for (const f of X.chart.ad.features) if (L.has(f.properties.c)) { const d = dist(P, pt(f)); if (d < best) { best = d; c = f.properties.c; } } }
      if (!c) { turn++; coming = null; unplate(); return bar('xPlate', el('span', '', 'No VFR plate near here')); }
      if (c === coming) return; if (c === now) { turn++; coming = null; busy('plate', false); return plateBar(c, shownFits); }      // already on its way, or there
      me = ++turn; coming = c; busy('plate', true); bar('xPlate', el('span', '', `Loading the ${c} plate…`));
      const F = await place(c); if (me !== turn) return;       const G = F.map(f => [f.unit > 2 ? 'plA' : 'plB', f]).sort((a, b) => a[0] < b[0] ? -1 : 1); let shot = [];
      for (const [k, f] of G) shot.push([k, f, await draw(f.pg, f.box, 1300)]); if (me !== turn) return; const urls = await Promise.all(shot.map(([, , cv]) => new Promise(r => cv.toBlob(b => r(URL.createObjectURL(b)), 'image/png')))); if (me !== turn) return; unplate(); now = c; coming = null; shownFits = F;
      const two = shot.length > 1;
      shot.forEach(([k, f], i) => { const u = urls[i]; map.addSource(k, { type: 'image', url: u, coordinates: f.corners }); map.addLayer({ id: k, type: 'raster', source: k, minzoom: k === 'plB' ? two ? 11.8 : 10.5 : NEAR, ...(two && k === 'plA' ? { maxzoom: 11.8 } : {}), paint: { 'raster-opacity': .95, 'raster-fade-duration': 0, 'raster-resampling': 'linear' } }, 'x-low'); setTimeout(() => URL.revokeObjectURL(u), 20000); });
      plateBar(c, F);
    } catch (e) { if (me === turn) { coming = null; console.warn('plate', e); bar('xPlate', el('span', 'bad', 'The plate did not load.'), btn('Retry', () => plate(true))); } } finally { if (me === turn) busy('plate', false); }
  }
  const NEAR = 9.2;      // further out a plate only hides the map
  function plateBar(c, F) { const z = map.getZoom(), far = F.length && z < (F.some(f => f.unit > 2) ? NEAR : 10.5); bar('xPlate', el('span', '', F.length ? far ? `${c} plate: zoom in to see it` : `${c} plate${F.length > 1 && z < 11.8 ? ', zoom in for landing' : ''}` : `${c} plate: cannot be placed on the map`), btn('Open', () => paper(c)), chosen && btn('Nearest', () => { chosen = null; plate(true); }, 'Show the nearest airfield instead'), btn('✕', () => toggle('plate'), 'Take the plate off the map')); }
  async function paper(c) {      // every page, unchanged
    const f = field(c), g = $('pages'); $('paperT').textContent = `${c} ${f?.n || ''}`; $('paperL').href = link(c); g.replaceChildren(el('p', '', 'Loading…')); $('paper').hidden = false; $('paperX').focus(); const me = paper.n = (paper.n || 0) + 1;
    try { const o = await doc(c); g.replaceChildren(el('p', '', `VFR chart © SIA, cycle ${X.chart.cycle}. Not for navigation: check the SIA before you fly.`)); for (let i = 1; i <= o.d.numPages; i++) { const pg = await o.d.getPage(i), cv = await draw(pg, pg.view, Math.min(1500, innerWidth * Math.min(3, devicePixelRatio * 1.3))); if (paper.n !== me || $('paper').hidden) return; cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', `${c} plate, page ${i} of ${o.d.numPages}`); g.append(cv); } }
    catch (e) { console.warn('paper', e); if (paper.n === me) g.replaceChildren(el('p', '', 'The plate did not load. Try again with signal.')); }
  }

  // ---------- NOTAM ----------
  let nots = null, notT = 0; const ZONE = n => /^[RW]/.test(n.q), OBST = n => /^O[BL]/.test(n.q), nm = 1852 / 6371008.8;
  const ring = ([lo, la], r) => { const o = []; for (let i = 0; i <= 48; i++) { const b = i / 24 * Math.PI, d = r * nm, p = la * Math.PI / 180, y = Math.asin(Math.sin(p) * Math.cos(d) + Math.cos(p) * Math.sin(d) * Math.cos(b)), x = lo * Math.PI / 180 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p), Math.cos(d) - Math.sin(p) * Math.sin(y)); o.push([x * 180 / Math.PI, y * 180 / Math.PI]); } return o; };
  const when = t => t === 'PERM' || !Date.parse(t) ? 'permanent' : new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + 'Z', active = n => !(Date.parse(n.b) > Date.now()) && !(Date.parse(n.c) < Date.now());
  async function notam(v) {
    if (!v) { map.getSource('x-not').setData(E); $('xNotam').hidden = true; return; } busy('notam', true); if (!nots) bar('xNotam', el('span', '', 'Loading NOTAM for France…'));
    try { const j = await get('notam.json'); notT = Date.now(); nots = j; } catch { if (!nots) { if (on.notam) bar('xNotam', el('span', 'bad', 'NOTAM did not load.'), btn('Retry', () => notam(true))); return; } } finally { busy('notam', false); }
    if (!on.notam) return; const F = []; nots.n.forEach((n, i) => { if (!n.p || n.r > 60 || n.lf >= 19500) return; const p = { i, z: ZONE(n) ? 1 : 0, o: OBST(n) ? 1 : 0, a: active(n) ? 1 : 0, n: n.f || n.g ? `${n.f || 'SFC'} – ${n.g || ''}` : '' }; if (!p.o) F.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring(n.p, Math.max(n.r, .6))] }, properties: p }); F.push(point(n.p, p)); });
    map.getSource('x-not').setData({ type: 'FeatureCollection', features: F }); notBar();
  }
  function notBar() { const old = Date.now() - nots.t * 1000 > 2 * 36e5; bar('xNotam', el('span', old ? 'bad' : '', `NOTAM at ${hz(nots.t * 1000)}${old ? ', old' : ''}`), btn('List', () => { const b = map.getBounds(), c = map.getCenter(), P = { lon: c.lng, lat: c.lat }, R = dist(P, { lon: b.getEast(), lat: b.getNorth() }); notList('NOTAM in this view', nots.n.filter(n => !n.p || (dist(P, { lon: n.p[0], lat: n.p[1] }) < R + n.r)), nots.t); }), btn('Hide', () => toggle('notam'), 'Hide NOTAM')); }
  async function notTab() {      // the list opens at once, and fills in when the NOTAM arrive
    tray(false); let w; X.show(b => b.append(el('h4', '', 'NOTAM'), w = el('p', 'soft', 'Loading NOTAM for France…'))); if (!on.notam) { on.notam = true; store.set('extra', on); paint(); await notam(true); } else if (!nots) await notam(true);
    if (!w.isConnected || $('sheet').hidden) return; if (nots && on.notam) $('xNotam').querySelector('button').click(); else w.textContent = 'NOTAM did not load. Try again in a few minutes.';
  }
  function item(n) {
    const d = el('details', 'nt' + (ZONE(n) ? ' z' : '')), s = el('summary'), t = n.e.replace(/\s*\n\s*/g, ' '); s.append(el('b', '', `${n.i.replace(/^LFFA /, '')}  ${n.f || n.g ? `${n.f || 'SFC'} – ${n.g || ''}  ` : ''}${active(n) ? '' : 'from ' + when(n.b)}`), t.length > 130 ? t.slice(0, 130).replace(/\s\S*$/, '') + '…' : t); d.append(s);
    d.append(el('pre', '', `${n.a}\nFrom ${when(n.b)} to ${when(n.c)}${n.d ? '\nTimes: ' + n.d : ''}\n\n${n.e}`)); return d;
  }
  function notList(title, N, t) {
    const rank = n => ZONE(n) ? 0 : OBST(n) ? 2 : 1; N = [...N].sort((a, b) => rank(a) - rank(b) || (a.r ?? 999) - (b.r ?? 999));
    X.show(b => { b.append(el('h4', '', title)); b.append(el('p', 'soft', `Source: SOFIA-Briefing, DGAC, ${hz(t * 1000)}. Next 24 hours${/^NOTAM for/.test(title) ? '' : ', below FL195. Airfield NOTAM: tap the airfield'}.`)); if (!N.length) b.append(el('p', '', 'None listed.')); let k = -1; for (const n of N) { const r = rank(n); if (r !== k) { k = r; b.append(el('h4', '', `${['Zones and warnings', 'Airspace and services', 'Obstacles'][r]} (${N.filter(n => rank(n) === r).length})`)); } b.append(item(n)); } });
  }
  async function notAt(c, b) { b.disabled = true; b.textContent = 'Loading…'; try { const j = await get(`notam/${c}.json`); notList(`NOTAM for ${c}`, j.n, j.t); } catch { b.disabled = false; b.textContent = 'NOTAM: retry'; } }

  // ---------- live traffic ----------
  let traf = null, timer = null, seenT = 0; const KIND = { 1: 'Glider', 2: 'Tow plane', 3: 'Helicopter', 4: 'Parachutist', 5: 'Drop plane', 6: 'Hang glider', 7: 'Paraglider', 8: 'Aeroplane', 9: 'Jet or airliner', 11: 'Balloon', 12: 'Airship', 13: 'Drone' };
  const shift = a => { const s = Math.min(45, age(a)), d = a.g * s / 3600 / 60, r = a.d * Math.PI / 180; return [a.z + d * Math.sin(r) / Math.cos(a.y * Math.PI / 180), a.y + d * Math.cos(r)]; };
  const cell = (la, lo) => `la=${(Math.round(la * 2) / 2).toFixed(1)}&lo=${(Math.round(lo * 2) / 2).toFixed(1)}`, age = a => a.s + (Date.now() - seenT) / 1000;
  async function ask(q) {      // the answer may have waited a little on the server: that is added to the age of each position
    const r = await fetch('traffic?' + q, { signal: AbortSignal.timeout ? AbortSignal.timeout(Alert.armed() ? 9000 : 15000) : undefined }); if (!r.ok) throw Error(r.status); const j = await r.json(), late = clamp(Date.parse(r.headers.get('date')) / 1000 + .5 - j.t || 0, 0, 20); for (const a of j.a) a.s += late; return j;
  }
  let blink = null, lit = 0;
  function flash(n) {      // the mark around a dangerous aircraft goes on and off
    if (!n === !blink) return; clearInterval(blink); blink = null; if (!n) return; blink = setInterval(() => { lit ^= 1; map.setPaintProperty('x-tra', 'circle-stroke-opacity', lit ? 1 : .15); map.setPaintProperty('x-tra', 'circle-opacity', lit ? .35 : 0); }, 300);
  }
  async function traffic(v) {
    clearTimeout(timer); if (!v) { traf = null; map.getSource('x-trf').setData(E); $('xTraf').hidden = true; flash(0); return; } if (!(shown || Alert.armed()) || document.hidden) return; if (!traf) { busy('traf', true); bar('xTraf', el('span', '', 'Looking for traffic…')); }
    const c = map.getCenter(), armed = Alert.armed(), f = X.fix, mid = cell(c.lat, c.lng), me = armed ? cell(f.lat, f.lon) : mid;      // in flight the aircraft around you come first, then those around the middle of the map
    try { const [j, k] = await Promise.all([ask(me), me !== mid && shown ? ask(mid).catch(() => null) : null]); if (!on.traf) return; if (k) { const had = new Set(j.a.map(a => a.x)); j.a.push(...k.a.filter(a => !had.has(a.x))); } traf = j; seenT = Date.now(); } catch { } busy('traf', false); if (!on.traf) return; plot(); clearTimeout(timer); timer = setTimeout(() => traffic(true), armed ? 3500 : 6000);
  }
  function plot() {
    if (!on.traf || !map) return; const armed = Alert.armed(), old = !traf || Date.now() - seenT > (armed ? 25000 : 45000); if (old) { map.getSource('x-trf').setData(E); flash(0); Alert.look([], shift, age, 0); return bar('xTraf', el('span', 'bad', armed ? 'No live traffic data now: no traffic alerts' : 'No live traffic data now')); } const level = Alert.look(traf.a, shift, age, seenT);
    const f = X.fix, F = []; let near = null, n = 0, hit = 0;
    for (const a of traf.a) {
      const p = shift(a), P = { lon: p[0], lat: p[1] }; if (a.h > 13500 && !(f?.alt != null && Math.abs(a.h - f.alt) < 4000)) continue; n++; const d = f && dist(f, P), dh = f?.alt != null && f.gs > 30 ? a.h - f.alt : null;
      const lv = level.get(a.x), self = lv === -1 || lv == null && f && d < .25 && Math.abs((a.g || 0) - (f.gs || 0)) < 15 && (dh == null || Math.abs(dh) < 300) && (!(f.gs > 30) || Math.abs(((a.d - f.trk + 540) % 360) - 180) < 25), hot = !self && dh != null && d < 4 && Math.abs(dh) < 1000; if (hot && (!near || d < near.d)) near = { a, d, dh, P };
      const alt = dh == null ? `${Math.round(a.h / 100) * 100} ft` : `${dh < 0 ? '−' : '+'}${String(Math.round(Math.abs(dh) / 100)).padStart(2, '0')}`; F.push(point(p, { x: a.x, d: a.d, w: lv > 1 ? lv : 0, i: self ? 'tfg' : lv === 3 ? 'tfr' : lv === 2 ? 'tfo' : a.g < 5 && a.k !== 3 ? 'tf0' : [1, 6, 7].includes(a.k) ? 'tfw' : 'tf', t: self ? 'you?' : `${alt}${a.v > 300 ? '↑' : a.v < -300 ? '↓' : ''}${a.c ? '\n' + a.c : ''}`, h: lv > 1 ? 2 : hot ? 1 : 0, s: age(a) > 25 ? .55 : 1 })); if (lv > 1) hit++;
    }
    map.getSource('x-trf').setData({ type: 'FeatureCollection', features: F });
    flash(hit); if (!Alert.heard) return bar('xTraf', el('span', 'bad', 'Touch the screen once to turn the traffic alert sound on.'));
    if (near) bar('xTraf', el('span', 'bad', `Traffic ${near.d.toFixed(1)} nm, ${X.mag(bearing(f, near.P), X.varAt(f))}M, ${Math.abs(Math.round(near.dh / 100) * 100)} ft ${near.dh < 0 ? 'below' : 'above'} you`)); else bar('xTraf', el('span', '', `${n} aircraft around here${armed ? ', alert on' : ''}. Not all aircraft are shown.${traf.bad.length ? (traf.bad[0] === 'OGN' ? ' Gliders and SafeSky missing for now.' : ' Transponder traffic missing for now.') : ''}`));
  }

  // ---------- tracks of today's light aircraft: the whole list once, then only what changed ----------
  let dayT = 0, tr = new Map(), dj = null, dayTimer = null, dayBusy = false;
  async function dayTracks(v) {
    clearTimeout(dayTimer); if (!v) { tr.clear(); dj = null; dayT = 0; map.getSource('x-day').setData(E); $('xDay').hidden = true; return; } if (!shown || document.hidden) return; dayTimer = setTimeout(() => dayTracks(true), 60000); if (dayBusy) return; dayBusy = true; if (!dj) { busy('day', true); bar('xDay', el('span', '', 'Loading today\u2019s tracks\u2026')); }
    try {
      let j = await get(`day?since=${dj ? Math.max(0, dj.t - 90) : 0}`, 40000); if (dj && j.id !== dj.id) { j = await get('day?since=0', 40000); tr.clear(); } if (!on.day) return; dj = j; dayT = Date.now();      // another id: a new day, or the server started again
      for (const [i, k, t0, o] of j.s) { const c = [], h = []; let y = 0, x = 0, a = 0, t = t0; for (let n = 0; n < o.length; n += 4) { y += o[n]; x += o[n + 1]; a += o[n + 2]; t += o[n + 3]; c.push([x / 1e4, y / 1e4]); h.push([a * 100, t]); } tr.set(i, { k, c, h }); }
      if (j.s.length || !dayTracks.done) { map.getSource('x-day').setData({ type: 'FeatureCollection', features: [...tr].map(([i, q]) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: q.c }, properties: { i } })) }); dayTracks.done = true; }
    } catch { } finally { dayBusy = false; busy('day', false); } if (!on.day) return; const old = Date.now() - dayT > 3e5;
    bar('xDay', el('span', old ? 'bad' : '', !dj ? 'Today\u2019s tracks need a signal' : !tr.size && !old ? `No light aircraft seen since ${zulu(dj.from * 1000)}` : `${X.ftxt(tr.size)} light aircraft track${tr.size === 1 ? '' : 's'} since ${zulu(dj.from * 1000)}${old ? `, last news ${zulu(dj.t * 1000)}` : ', some missing'}`));
  }
  function dayHere(P, ids) {      // the tapped tracks: what flew there, how high and when
    const L = []; for (const i of new Set(ids)) { const q = tr.get(i); if (!q) continue; let m = 1e9, b = 0; const k = Math.cos(P.lat * Math.PI / 180); let h = 0, t = 0; for (let n = 1; n < q.c.length; n++) { const [ax, ay] = q.c[n - 1], [bx, by] = q.c[n], dx = (bx - ax) * k, dy = by - ay, l = dx * dx + dy * dy, s = l ? Math.max(0, Math.min(1, ((P.lon - ax) * k * dx + (P.lat - ay) * dy) / l)) : 0, d = Math.hypot((P.lon - ax) * k - s * dx, P.lat - ay - s * dy); if (d < m) { m = d; h = q.h[n - 1][0] + s * (q.h[n][0] - q.h[n - 1][0]); t = q.h[n - 1][1] + s * (q.h[n][1] - q.h[n - 1][1]); } } L.push({ q, h, t }); }
    return L.sort((a, b) => b.t - a.t);
  }

  // ---------- airfield weather: a letter on every airfield that sends a METAR ----------
  let wxm = new Map(), wxT = 0, wxBusy = false; const GRADE = { V: 'ceiling above 3,000 ft and more than 8 km', M: 'ceiling 1,000 to 3,000 ft, or 5 to 8 km', I: 'below that' };
  const fresh = m => m && Date.now() - m.obsTime * 1000 < 2 * 36e5;
  function grade(m) { const c = metarAt(m).c, v = m.visib == null ? null : /\+/.test(m.visib) ? 99 : parseFloat(m.visib); if (c == null && v == null) return null; return c != null && c < 1000 || v != null && v < 3 ? 'I' : c != null && c <= 3000 || v != null && v <= 5 ? 'M' : 'V'; }
  const wxDraw = () => map.getSource('x-wxs').setData({ type: 'FeatureCollection', features: on.wx ? X.chart.ad.features.filter(f => fresh(wxm.get(f.properties.c)?.m)).map(f => [f, grade(wxm.get(f.properties.c).m)]).filter(q => q[1]).map(([f, g]) => point(f.geometry.coordinates, { i: 'wx' + g, r: g === 'I' ? 0 : g === 'M' ? 1 : 2 })) : [] });
  async function wx(v) {
    if (!v) return wxDraw(); if (wxBusy || Date.now() - wxT < 6e5) return wxDraw(); wxBusy = true; const A = X.chart.ad.features.filter(f => /^[A-Z]{4}$/.test(f.properties.c) && /TWR|AFIS|ATIS/.test(f.properties.f || '')).map(f => f.properties.c).sort(); let ok = 0;
    try { for (let i = 0; i < A.length; i += 40) { try { const j = await getWx(A.slice(i, i + 40)); ok++; for (const m of j.metar) wxm.set(m.icaoId, { m, t: j.taf.find(t => t.icaoId === m.icaoId) }); wxDraw(); } catch { } } } finally { wxBusy = false; } if (ok) wxT = Date.now(); wx.bad = !ok; if (wx.list) wx.list();
  }
  const badge = g => { const b = el('span', 'bdg ' + g, g); return b; };
  function wxTab() {
    tray(false); const c = map.getCenter(), P = X.fix || { lat: c.lat, lon: c.lng }; X.show(b => {
      const sw = (k, t) => { const l = el('label', 'sw'), i = el('input'); i.type = 'checkbox'; i.checked = on[k]; i.onchange = () => toggle(k); l.append(i, t); return l; }, box = el('div'), key = el('p', 'wxk');
      b.append(el('h4', '', 'Weather'), sw('rain', 'Rain radar'), sw('wx', 'Airfield weather on the map')); for (const g in GRADE) key.append(badge(g), GRADE[g], el('br')); b.append(key, box);
      wx.list = () => { if (!box.isConnected && box.childNodes.length) { wx.list = null; return; } const L = X.chart.ad.features.filter(f => fresh(wxm.get(f.properties.c)?.m)).map(f => ({ p: f.properties, d: dist(P, pt(f)), ...wxm.get(f.properties.c) })).sort((a, b) => a.d - b.d).slice(0, 10); box.replaceChildren(el('h4', '', `Nearest reports${X.fix ? '' : ' to the middle of the map'}`));
        if (!L.length) box.append(el('p', 'soft', wx.bad ? 'Weather reports need a signal.' : 'Loading…')); for (const q of L) { const d = el('div', 'wxr'), g = grade(q.m), h = el('div'); if (g) h.append(badge(g)); h.append(el('b', '', `${q.p.c} ${q.p.n}`), `  ${Math.round(q.d)} nm`); d.append(h, el('code', '', q.m.rawOb)); if (q.t) { const t = el('details', 'nt'); t.style.border = 0; t.append(el('summary', '', 'Forecast (TAF)'), el('pre', '', q.t.rawTAF)); d.append(t); } box.append(d); } };
      wx.list(); if (!wxm.size) wx(true);
    });
  }

  // ---------- windsocks: the airfield's own report when it has one, else the Meteo-France wind of this quarter of an hour ----------
  const WIND = new Map(), SOCK = 9.5; let sockBusy = false, sockAgain = false;
  function reported(c) {      // from the METAR, if it is less than 75 minutes old
    const m = wxm.get(c)?.m, w = m && Date.now() - m.obsTime * 1000 < 45e5 && /\s(\d{3}|VRB)P?(\d{2,3})(?:GP?(\d{2,3}))?(KT|MPS)\b/.exec(m.rawOb); if (!w) return null; const k = w[4] === 'MPS' ? 1.94384 : 1; return { d: w[1] === 'VRB' ? null : +w[1], s: Math.round(w[2] * k), g: w[3] ? Math.round(w[3] * k) : 0, real: 1, t: m.obsTime * 1000 };
  }
  const windAt = c => reported(c) || (q => q && Date.now() - q.t < 36e5 ? q : null)(WIND.get(c));
  const windText = w => w.s < 1 ? 'Calm' : `${w.d == null ? 'VRB' : String(Math.round(w.d / 10) * 10 || 360).padStart(3, '0') + '°'} ${w.s}${w.g > w.s + 4 ? 'G' + w.g : ''} kt`;
  function inView() { const b = map.getBounds(), c = map.getCenter(), ul = map.getZoom() >= 10.5; return X.chart.ad.features.filter(f => (f.properties.k === 'AD' || ul && f.properties.k === 'UL') && b.contains(f.geometry.coordinates)).sort((p, q) => dist(pt(p), { lon: c.lng, lat: c.lat }) - dist(pt(q), { lon: c.lng, lat: c.lat })).slice(0, 40); }
  function sockDraw(F) { map.getSource('x-sock').setData({ type: 'FeatureCollection', features: F.map(f => [f, windAt(f.properties.c)]).filter(q => q[1]).map(([f, w]) => point(f.geometry.coordinates, { i: `sock${w.real ? '' : 'f'}${w.d == null || w.s < 1 ? 0 : Math.min(5, Math.max(1, Math.round(w.s / 3)))}`, b: w.d == null ? 0 : (w.d + 180) % 360, t: windText(w), up: +(w.d == null || Math.cos(w.d * Math.PI / 180) > -.5) })) }); }
  async function socks() {
    if (!map || !shown) return; const go = X.set.sock && map.getZoom() >= SOCK; if (!go) return; if (sockBusy) { sockAgain = true; return; } sockBusy = true; const F = inView(); sockDraw(F);
    try {
      const S = F.map(f => f.properties).filter(p => /^[A-Z]{4}$/.test(p.c) && /TWR|AFIS|ATIS/.test(p.f || '') && !(Date.now() - (socks.asked.get(p.c) || wxT) < 6e5)).map(p => p.c).sort(); if (S.length) { try { const j = await getWx(S); for (const c of S) socks.asked.set(c, Date.now()); for (const m of j.metar) wxm.set(m.icaoId, { m, t: j.taf.find(t => t.icaoId === m.icaoId) }); sockDraw(F); } catch { } }
      const N = F.filter(f => !reported(f.properties.c) && !(Date.now() - (WIND.get(f.properties.c)?.t || 0) < 9e5));
      if (N.length) { const j = await get(`https://api.open-meteo.com/v1/forecast?latitude=${N.map(f => pt(f).lat.toFixed(2))}&longitude=${N.map(f => pt(f).lon.toFixed(2))}&current=wind_speed_10m,wind_direction_10m,wind_gusts_10m&models=meteofrance_seamless&wind_speed_unit=kn&timezone=GMT`, 12000); [].concat(j).forEach((q, i) => { const w = q.current; if (w?.wind_speed_10m != null && w.wind_direction_10m != null) WIND.set(N[i].properties.c, { d: w.wind_direction_10m, s: Math.round(w.wind_speed_10m), g: Math.round(w.wind_gusts_10m || 0), t: Date.now() }); }); }
    } catch (e) { console.warn('windsocks', e.message); } finally { sockBusy = false; } sockDraw(F); if (sockAgain) { sockAgain = false; socks(); }
  }
  socks.asked = new Map();
  function sockIcons() {      // seen from above, blowing away from the mast: one band for each 3 knots, five bands are 15 or more
    for (const [k, col, edge] of [['', '#ff5a00', '#7a2500'], ['f', '#7d8ca3', '#3c4859']]) for (let n = 0; n <= 5; n++) X.icon(`sock${k}${n}`, 92, x => {
      const W = i => 7.5 - i * .9, Y = i => -3 - i * 7.6, band = (i, fill, a) => { x.globalAlpha = a; x.beginPath(); x.moveTo(-W(i), Y(i)); x.lineTo(W(i), Y(i)); x.lineTo(W(i + 1), Y(i + 1)); x.lineTo(-W(i + 1), Y(i + 1)); x.closePath(); x.fillStyle = fill; x.fill(); x.globalAlpha = 1; };
      if (n) { x.beginPath(); x.moveTo(-W(0), Y(0)); x.lineTo(W(0), Y(0)); x.lineTo(W(n), Y(n)); x.lineTo(-W(n), Y(n)); x.closePath(); x.lineWidth = 5; x.strokeStyle = '#ffffffd8'; x.stroke(); for (let i = 0; i < n; i++) band(i, i % 2 ? '#fff' : col, 1); x.lineWidth = 1.5; x.strokeStyle = edge; x.stroke(); x.beginPath(); x.moveTo(-W(0), Y(0)); x.lineTo(W(0), Y(0)); x.lineTo(W(n), Y(n)); x.lineTo(-W(n), Y(n)); x.closePath(); x.stroke(); }
      else { x.beginPath(); x.arc(0, 0, 8, 0, 7); x.fillStyle = col; x.fill(); x.lineWidth = 1.5; x.strokeStyle = edge; x.stroke(); }
      x.beginPath(); x.arc(0, 0, 3.4, 0, 7); x.fillStyle = '#fff'; x.fill(); x.lineWidth = 2; x.strokeStyle = '#111'; x.stroke();
    });
  }

  // ---------- circuits, traced from the SIA's VFR plates into circuits.json ----------
  const TYPE = { A: ['Aeroplanes', '#111'], G: ['Gliders', '#111'], M: ['Microlights', '#a34700'], H: ['Helicopters', '#00803c'], S: ['Special use', '#111'], D: ['Departures', '#8a1f9c'] }, LINES = ['x-ci0', 'x-ci', 'x-cid', 'x-cis', 'x-cia', 'x-cih'], CZ = 10.5; let rounds = null, roundsT = 0, drawn = false;
  const traced = async () => rounds ||= await get('circuits.json', 30000);
  async function circuits() {
    if (!map || !shown || !map.getLayer('x-ci')) return; for (const l of LINES) map.setLayoutProperty(l, 'visibility', X.set.circ ? 'visible' : 'none');
    if (!X.set.circ || drawn || map.getZoom() < CZ - 1 || Date.now() - roundsT < 15000) return; roundsT = Date.now();
    try { await traced(); } catch (e) { console.warn('circuits', e.message); return; } const L = [], A = [], H = [], n = v => v.toLocaleString('en-US');
    for (const a in rounds.f) { const q = rounds.f[a]; for (const [k, s, e, l] of q.p) { L.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: l }, properties: { k, s } }); for (const [bit, z, y] of [[1, l[0], l[1]], [2, l[l.length - 1], l[l.length - 2]]]) if (e & bit) A.push(point(z, { i: 'ci' + k, b: bearing({ lon: y[0], lat: y[1] }, { lon: z[0], lat: z[1] }) })); } for (const [k, alt, hgt, p] of q.h) H.push(point(p, { k, t: `${n(alt)}\n(${n(hgt)})` })); }
    for (const [s, F] of [['x-cil', L], ['x-cia', A], ['x-cih', H]]) map.getSource(s).setData({ type: 'FeatureCollection', features: F }); drawn = true;
  }
  function roundText(c) {      // 'Aeroplanes 1,200 ft (1,000 above the field) or 700 ft (500)'
    const q = rounds?.f[c]; if (!q || !q.h.length) return ''; return Object.keys(TYPE).map(k => { const S = new Map(q.h.filter(h => h[0] === k).map(h => [h[1], h[2]])); return S.size ? `${TYPE[k][0].toLowerCase()} ${[...S].sort((a, b) => b[0] - a[0]).map(([a, h]) => `${a.toLocaleString('en-US')} ft (${h.toLocaleString('en-US')})`).join(' or ')}` : ''; }).filter(Boolean).join('; ');
  }
  function circuitLayers(below) {
    for (const k in TYPE) X.icon('ci' + k, 18, x => { x.beginPath(); x.moveTo(0, -7); x.lineTo(5, 6); x.lineTo(0, 3.500); x.lineTo(-5, 6); x.closePath(); x.lineWidth = 2.500; x.strokeStyle = '#fff'; x.stroke(); x.fillStyle = TYPE[k][1]; x.fill(); });
    for (const s of ['x-cil', 'x-cia', 'x-cih']) map.addSource(s, { type: 'geojson', data: E }); const col = ['match', ['get', 'k'], 'M', TYPE.M[1], 'D', TYPE.D[1], 'H', TYPE.H[1], TYPE.A[1]], w = ['interpolate', ['linear'], ['zoom'], 10.5, 1.2, 13, 2.4, 15, 3.2], vis = { visibility: X.set.circ ? 'visible' : 'none' };
    map.addLayer({ id: 'x-ci0', type: 'line', source: 'x-cil', minzoom: CZ, layout: { ...vis, 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#fff', 'line-opacity': .75, 'line-width': ['interpolate', ['linear'], ['zoom'], 10.5, 2.800, 13, 5, 15, 6.500] } }, below);
    for (const [id, s, d] of [['x-ci', 0], ['x-cid', 1, [3.5, 2]], ['x-cis', 2, [5, 1.6, .8, 1.6]]]) map.addLayer({ id, type: 'line', source: 'x-cil', minzoom: CZ, filter: ['==', ['get', 's'], s], layout: { ...vis, 'line-join': 'round' }, paint: { 'line-color': col, 'line-width': w, ...(d ? { 'line-dasharray': d } : {}) } }, below);
    map.addLayer({ id: 'x-cia', type: 'symbol', source: 'x-cia', minzoom: CZ, layout: { ...vis, 'icon-image': ['get', 'i'], 'icon-rotate': ['get', 'b'], 'icon-rotation-alignment': 'map', 'icon-size': ['interpolate', ['linear'], ['zoom'], 10.5, .6, 13, 1, 15, 1.300], 'icon-allow-overlap': true, 'icon-ignore-placement': true } }, below);
    map.addLayer({ id: 'x-cih', type: 'symbol', source: 'x-cih', minzoom: 11, layout: { ...vis, 'text-field': ['get', 't'], 'text-font': FONT, 'text-size': ['interpolate', ['linear'], ['zoom'], 11, 10, 14, 13], 'text-line-height': 1.050, 'text-padding': 0, 'symbol-sort-key': ['match', ['get', 'k'], 'A', 0, 1] }, paint: { 'text-color': col, 'text-halo-color': '#fff', 'text-halo-width': 2 } }, below);
  }

  const FN = { rain, plate, notam, traf: traffic, day: dayTracks, wx };
  function icons() {
    const plane = (x, fill, edge) => { x.beginPath(); for (const [a, b] of [[0, -11], [8, 9], [0, 5], [-8, 9]]) x.lineTo(a, b); x.closePath(); x.lineWidth = 4; x.strokeStyle = '#fff'; x.lineJoin = 'round'; x.stroke(); x.fillStyle = fill; x.fill(); x.lineWidth = 1.2; x.strokeStyle = edge; x.stroke(); };
    X.icon('tf', 28, x => plane(x, '#0b7f8c', '#053d44')); X.icon('tfw', 28, x => plane(x, '#fff', '#0b7f8c')); X.icon('tfr', 28, x => plane(x, '#e0101f', '#5a0008')); X.icon('tfo', 28, x => plane(x, '#ff9a00', '#5a3200')); X.icon('tfg', 28, x => plane(x, '#aaa', '#666')); X.icon('tf0', 16, x => { x.beginPath(); x.arc(0, 0, 4.5, 0, 7); x.fillStyle = '#0b7f8c'; x.fill(); x.lineWidth = 2; x.strokeStyle = '#fff'; x.stroke(); });
    X.icon('ntz', 20, x => { x.beginPath(); x.moveTo(0, -8); x.lineTo(8.500, 7); x.lineTo(-8.500, 7); x.closePath(); x.fillStyle = '#c8102e'; x.fill(); x.lineWidth = 1.5; x.strokeStyle = '#fff'; x.stroke(); x.fillStyle = '#fff'; x.fillRect(-1, -3.500, 2, 5); x.fillRect(-1, 3, 2, 2); });
    for (const [g, c] of [['V', '#2f8a1a'], ['M', '#d07c00'], ['I', '#c21f2e']]) X.icon('wx' + g, 26, x => { x.beginPath(); x.arc(0, 0, 10, 0, 7); x.fillStyle = c; x.fill(); x.lineWidth = 2; x.strokeStyle = '#fff'; x.stroke(); x.fillStyle = '#fff'; x.font = '700 13px system-ui'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(g, 0, .8); });
    for (const [g, c, e] of [['V', '#7fc41c', '#35600a'], ['M', '#f7c600', '#a06a00'], ['I', '#e0061f', '#6d000e']]) X.icon('dwx' + g, 16, x => { x.beginPath(); x.arc(0, 0, 6, 0, 7); x.fillStyle = c; x.fill(); x.lineWidth = 1.4; x.strokeStyle = e; x.stroke(); });      // plain dots on the whole-country view
    X.icon('nto', 14, x => { x.beginPath(); x.moveTo(-4, 5); x.lineTo(0, -5); x.lineTo(4, 5); x.lineWidth = 4; x.strokeStyle = '#fff'; x.stroke(); x.lineWidth = 1.8; x.strokeStyle = '#a05a00'; x.stroke(); });
  }
  return {
    ready(o) {
      X = o; map = X.map; el = X.el; const below = 'route0'; icons(); sockIcons();
      map.addLayer({ id: 'x-low', type: 'background', paint: { 'background-opacity': 0 }, layout: { visibility: 'none' } }, below);      // plates and rain go under this line, NOTAM and traffic above
      map.addSource('x-not', { type: 'geojson', data: E }); map.addSource('x-trf', { type: 'geojson', data: E }); const g = t => ['==', ['geometry-type'], t], P = k => ['==', ['get', k], 1];
      map.addSource('x-day', { type: 'geojson', data: E, tolerance: .5 }); for (const [i, w, o, b] of [['x-day0', 4, .3, 3], ['x-day', 1, .95, 0]]) map.addLayer({ id: i, type: 'line', source: 'x-day', layout: { 'line-join': 'round' }, paint: { 'line-color': '#b514ff', 'line-width': ['interpolate', ['linear'], ['zoom'], 5, .7 * w, 8, w, 12, 1.6 * w], 'line-opacity': o, 'line-blur': b } }, 'act');      // fluo purple with a soft glow
      map.addSource('x-wxs', { type: 'geojson', data: E }); map.addLayer({ id: 'x-wxl', type: 'symbol', source: 'x-wxs', minzoom: 4, layout: { 'icon-image': ['step', ['zoom'], ['concat', 'd', ['get', 'i']], 7.5, ['get', 'i']], 'icon-offset': ['step', ['zoom'], ['literal', [0, 0]], 7.5, ['literal', [0, -24]]], 'icon-size': ['step', ['zoom'], .8, 6, 1, 7.5, .8, 9, .95], 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'symbol-sort-key': ['get', 'r'] } }, below);
      circuitLayers(below); const AT = [44, -34]; map.addSource('x-sock', { type: 'geojson', data: E }); map.addLayer({ id: 'x-sock', type: 'symbol', source: 'x-sock', minzoom: SOCK, layout: { visibility: X.set.sock ? 'visible' : 'none', 'icon-image': ['get', 'i'], 'icon-rotate': ['get', 'b'], 'icon-rotation-alignment': 'map', 'icon-size': ['interpolate', ['linear'], ['zoom'], 9.5, .6, 12, 1, 15, 1.3], 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'text-field': ['get', 't'], 'text-font': FONT, 'text-size': 11.5, 'text-anchor': ['case', ['==', ['get', 'up'], 1], 'bottom', 'top'], 'text-offset': ['case', ['==', ['get', 'up'], 1], ['literal', [0, -.7]], ['literal', [0, .7]]], 'text-allow-overlap': true, 'text-ignore-placement': true }, paint: { 'icon-translate': AT, 'icon-translate-anchor': 'viewport', 'text-translate': AT, 'text-translate-anchor': 'viewport', 'text-color': '#111', 'text-halo-color': '#fff', 'text-halo-width': 2 } }, 'own');      // beside the field, clear of its runways
      map.on('moveend', () => { clearTimeout(socks.p); socks.p = setTimeout(() => { socks(); circuits(); }, 350); });
      map.addLayer({ id: 'n-f', type: 'fill', source: 'x-not', filter: ['all', g('Polygon'), P('z')], paint: { 'fill-color': '#c8102e', 'fill-opacity': ['case', P('a'), .1, .03] } }, below);
      map.addLayer({ id: 'n-l', type: 'line', source: 'x-not', filter: ['all', g('Polygon'), P('z')], paint: { 'line-color': '#c8102e', 'line-width': 2, 'line-dasharray': [2, 1.500], 'line-opacity': ['case', P('a'), 1, .5] } }, below);
      map.addLayer({ id: 'n-i', type: 'symbol', source: 'x-not', minzoom: 6, filter: ['all', g('Point'), P('z')], layout: { 'icon-image': 'ntz', 'icon-allow-overlap': true, 'icon-size': .85, 'text-field': ['step', ['zoom'], '', 9, ['get', 'n']], 'text-font': FONT, 'text-size': 10.5, 'text-offset': [0, 1], 'text-anchor': 'top', 'text-optional': true }, paint: { 'text-color': '#c8102e', 'text-halo-color': '#fff', 'text-halo-width': 1.6, 'icon-opacity': ['case', P('a'), 1, .55] } }, below);
      map.addLayer({ id: 'n-o', type: 'symbol', source: 'x-not', minzoom: 9, filter: ['all', g('Point'), P('o')], layout: { 'icon-image': 'nto', 'icon-allow-overlap': true } }, below);
      map.addLayer({ id: 'x-tra', type: 'circle', source: 'x-trf', filter: ['>', ['get', 'w'], 1], paint: { 'circle-radius': 21, 'circle-color': ['match', ['get', 'w'], 3, '#e0101f', '#ff9a00'], 'circle-opacity': .35, 'circle-stroke-width': 4, 'circle-stroke-color': ['match', ['get', 'w'], 3, '#e0101f', '#ff9a00'], 'circle-opacity-transition': { duration: 0 }, 'circle-stroke-opacity-transition': { duration: 0 } } }, 'own');
      map.addLayer({ id: 'x-tr', type: 'symbol', source: 'x-trf', layout: { 'icon-image': ['get', 'i'], 'icon-rotate': ['get', 'd'], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'symbol-sort-key': ['-', 0, ['get', 'h']], 'text-field': ['step', ['zoom'], '', 7.5, ['get', 't']], 'text-font': FONT, 'text-size': 11, 'text-anchor': 'left', 'text-offset': [1.2, 0], 'text-justify': 'left', 'text-optional': true }, paint: { 'icon-opacity': ['get', 's'], 'text-color': ['match', ['get', 'h'], 2, '#c00515', 1, '#111', '#064e57'], 'text-halo-color': '#fff', 'text-halo-width': 1.8 } }, 'own');
      const T = $('tools'); for (const k in TOOLS) { const b = el('button'); b.type = 'button'; b.id = 'x-' + k; b.innerHTML = TOOLS[k][1]; b.append(TOOLS[k][0]); b.onclick = () => toggle(k); T.append(b); } paint();
      $('x-notam').onclick = notTab; $('x-wx').onclick = wxTab;
      $('pull').onclick = () => tray($('tray').dataset.open !== 'true'); $('paperX').onclick = () => { $('paper').hidden = true; $('pages').replaceChildren(); }; map.on('moveend', () => { clearTimeout(live.p); live.p = setTimeout(() => { if (on.plate && shown) plate(true); }, 700); });
      document.addEventListener('visibilitychange', () => { if (document.hidden) return; if (shown) this.open(); else if (on.traf && Alert.armed()) traffic(true); });
      setInterval(() => { if (shown && !document.hidden) socks(); }, 60000); setInterval(() => { if (document.hidden) return; if (on.traf && traf && (shown || Alert.armed() || Alert.state.scene)) plot(); if (!shown) return; if (on.rain && Date.now() - rainT > 3e5 && !play) rain(true); if (on.notam && Date.now() - notT > 12e5) notam(true); if (on.wx && Date.now() - wxT > 6e5 && Date.now() - (wx.t || 0) > 6e4) { wx.t = Date.now(); wx(true); } }, 3000);
    },
    open() { shown = true; if (!map) return; for (const k in FN) if (on[k] && !(k === 'plate' && now)) FN[k](true); socks(); circuits(); },
    close() { shown = false; if (!Alert.armed()) clearTimeout(timer); clearTimeout(dayTimer); clearInterval(play); if (play) { play = null; } },
    moved() { if (on.traf && traf) plot(); },
    // adds plates, NOTAM and traffic to what a tap on the map shows
    tapped(b, near, ll, _p, hits) {
      const P = { lon: ll.lng, lat: ll.lat };
      if (on.traf && traf) for (const h of hits({ layers: ['x-tr'] }).slice(0, 2)) { const a = traf.a.find(a => a.x === h.properties.x); if (!a) continue; const d = el('div', 'item plain'), f = X.fix, p = shift(a); d.append(el('h4', '', a.c || KIND[a.k] || 'Aircraft')); for (const t of [[KIND[a.k], a.m].filter(Boolean).join(', '), `${X.ftxt(a.h)} ft, ${a.g} kt, ${Math.abs(a.v) > 100 ? `${a.v > 0 ? 'climbing' : 'descending'} ${X.ftxt(Math.abs(Math.round(a.v / 50) * 50))} ft/min` : 'level'}`, `Seen ${Math.round(age(a))} s ago by ${a.o}${a.q ? '. Height from standard pressure: may be hundreds of feet off' : ''}`, f && `${dist(f, { lon: p[0], lat: p[1] }).toFixed(1)} nm, ${X.mag(bearing(f, { lon: p[0], lat: p[1] }), X.varAt(f))}M from you`]) if (t) d.append(el('p', '', t)); b.prepend(d); }
      if (on.day) { const H = dayHere(P, hits({ layers: ['x-day'] }).map(h => h.properties.i)); if (H.length) { const d = el('div', 'item plain'); d.append(el('h4', '', `Flown here today (${H.length})`)); for (const { q, h, t } of H.slice(0, 6)) d.append(el('p', '', `${zulu(t * 1000)}: ${KIND[q.k] || 'Aircraft'}, ${X.ftxt(Math.round(h / 100) * 100)} ft`)); if (H.length > 6) d.append(el('p', 'soft', `and ${H.length - 6} more`)); b.prepend(d); } }
      near.forEach((n, i) => { const w = wxm.get(n.p.c), box = b.querySelectorAll('.item'), g = w && fresh(w.m) && grade(w.m), at = box[box.length - near.length + i]; if (!w || !fresh(w.m) || !at || n.id !== 'ad') return; const p = el('p', '', w.m.rawOb); if (g) p.prepend(badge(g)); at.querySelector('.btns').before(p); });
      near.forEach((n, i) => { const t = n.id === 'ad' && roundText(n.p.c), box = b.querySelectorAll('.item'), at = box[box.length - near.length + i]; if (t && at) at.querySelector('.btns').before(el('p', '', `Circuit: ${t}. In brackets: above the field. From the VFR plate of ${rounds.start}.`)); });
      near.forEach((n, i) => { const w = (n.id === 'ad' || n.id === 'ul') && windAt(n.p.c), box = b.querySelectorAll('.item'), at = box[box.length - near.length + i]; if (w && !w.real && at) at.querySelector('.btns').before(el('p', '', `Wind about ${windText(w)}${w.g > w.s + 4 ? ' (G: gusts)' : ''}, from true north. Météo-France model for now: no report from this field.`)); });
      const items = b.querySelectorAll('.item'), ads = near.filter(n => n.id === 'ad' || n.id === 'ul'); near.forEach((n, i) => { const c = n.p.c, box = items[items.length - near.length + i]?.querySelector('.btns'); if (!ads.includes(n) || !/^LF[A-Z]{2}$/.test(c || '') || !box) return; const nb = btn('NOTAM', () => notAt(c, nb)); box.append(nb); list().then(L => { if (L.has(c)) box.append(btn('VFR plate', () => paper(c)), btn('Plate on map', () => { chosen = c; on.plate = true; store.set('extra', on); paint(); X.close(); const a = field(c); if (a && map.getZoom() < 10) { map.fire('dragstart'); map.easeTo({ center: [a.lon, a.lat], zoom: 10.3 }); } plate(true); })); }).catch(() => { }); });
      if (on.notam && nots) { const N = nots.n.filter(n => n.p && n.r <= 60 && dist(P, { lon: n.p[0], lat: n.p[1] }) <= Math.max(n.r, 1.5) && (ZONE(n) || (OBST(n) && map.getZoom() >= 9))).sort((x, y) => ZONE(y) - ZONE(x) || x.r - y.r); if (N.length) { const g = el('div'); g.append(el('h4', 'sec', `NOTAM here (${N.length})`)); N.slice(0, 15).forEach(n => g.append(item(n))); const h = b.querySelector('#airH'); h ? b.insertBefore(g, h) : b.append(g); } }
    },
    get state() { return { on, now, frames, nots, traf, docs, wxm }; }, place, tray, paper, grade, socks, circuits
  };
})();
