'use strict';
// In-flight help on the map: terrain colours, glide range, side view ahead, warnings, nearest airfields, radio list, ruler.
// Uses app.js helpers and what map.js hands over in ready().
const Fly = window.Fly = (() => {
  let X, map, el, shown = false, busy = false, vs = 0, hist = [], S = null, seen = new Map(), ends = [], refAlt = null, lastRun = 0, voiceOK = false;
  const on = Object.assign({ terr: false, glide: false, prof: false, voice: true, ratio: 9 }, store.get('fly')), save = () => store.set('fly', on), E = { type: 'FeatureCollection', features: [] };
  const svg = d => `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const TOOLS = { terr: ['Terrain', '<path d="m2 20 7-13 4 7 2.500-4L22 20z"/>'], glide: ['Glide', '<circle cx="12" cy="12" r="9" stroke-dasharray="4 3"/><path d="M12 7v9M7.500 11h9M10 16h4"/>'], prof: ['Ahead', '<path d="M2 20h20M3 17l5-6 4 4 4-7 5 9M3 5h11m-3-3 3 3-3 3"/>'], plan: ['Route', '<circle cx="5" cy="19" r="2"/><circle cx="19" cy="5" r="2"/><path d="M7 19h8a4 4 0 0 0 0-8H9a4 4 0 0 1 0-8h8"/>'], ruler: ['Ruler', '<path d="m3 16 13-13 5 5L8 21zM7 12l2 2M10 9l2 2M13 6l2 2"/>'] };
  const flying = () => X.fix && X.fix.gs > 30 && X.fix.trk != null && Date.now() - X.fix.t < 30000, tas = () => +$('tas').value || 110, plan = () => parseAlt($('alt').value)?.ft ?? 3000;
  const bar = (id, ...c) => { const b = $(id); b.replaceChildren(...c.filter(Boolean)); b.hidden = false; }, btn = (t, f, l) => { const b = el('button', '', t); b.type = 'button'; b.onclick = f; if (l) b.setAttribute('aria-label', l); return b; };
  const line = (c, p = {}) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: c }, properties: p }), SIDE = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
  const here = () => X.fix || (() => { const c = map.getCenter(); return { lat: c.lat, lon: c.lng, map: true }; })();

  // ---------- ground heights: the pieces are loaded once, then read directly ----------
  const Z = 9, SZ = 2 ** Z * 256, ready = new Map(), px = (lon, lat) => [Math.floor((lon + 180) / 360 * SZ), Math.floor((1 - Math.asinh(Math.tan(lat * R)) / Math.PI) / 2 * SZ)];
  async function load(P) { const need = new Set(); for (const p of P) { const [x, y] = px(p.lon, p.lat); need.add((x >> 8) + '/' + (y >> 8)); } await Promise.race([new Promise(k => setTimeout(() => { for (const n of need) if (!ready.has(n)) tiles.delete(`${Z}/${n}`); k(); }, 5000)), Promise.all([...need].filter(k => !ready.has(k)).map(async k => { const [x, y] = k.split('/'); ready.set(k, await tile(Z, x, y)); }))]); while (ready.size > 60) ready.delete(ready.keys().next().value); }
  const ground = (lon, lat) => { const [x, y] = px(lon, lat), d = ready.get((x >> 8) + '/' + (y >> 8)); if (!d) return null; const o = ((y & 255) * 256 + (x & 255)) * 4; return Math.max(0, (d[o] * 256 + d[o + 1] + d[o + 2] / 256 - 32768) * FT); };

  // ---------- terrain colours against your height ----------
  function terrain() {
    if (!map) return; map.setLayoutProperty('terr', 'visibility', on.terr ? 'visible' : 'none'); if (!on.terr) { $('xTerr').hidden = true; refAlt = null; return; }
    const live = flying() && X.fix.alt != null, a = live ? X.fix.alt : plan(); if (refAlt == null || Math.abs(refAlt - a) > 60) { refAlt = a; const m = f => (a + f) / FT, z = 'rgba(0,0,0,0)'; map.setPaintProperty('terr', 'color-relief-color', ['interpolate', ['linear'], ['elevation'], -500, z, m(-1000), z, m(-999), 'rgba(255,214,10,.55)', m(-500), 'rgba(255,214,10,.55)', m(-499), 'rgba(240,120,20,.62)', m(-100), 'rgba(240,120,20,.62)', m(-99), 'rgba(205,20,35,.66)', m(40000), 'rgba(205,20,35,.66)']); }
    const k = (c, t) => { const s = el('span', 'sw2'); const i = el('i'); i.style.background = c; s.append(i, t); return s; }; bar('xTerr', el('span', '', `Ground at ${ftxt(Math.round(a / 100) * 100)} ft${live ? '' : ' (planned)'}:`), k('#ffd60a', '1,000'), k('#f07814', '500'), k('#cd1423', 'at or above'));
  }

  // ---------- glide range in still air, stopped by the ground ----------
  async function glide() {
    if (!on.glide) { map.getSource('f-gl').setData(E); $('xGlide').hidden = true; return; } const f = X.fix, set = d => { on.ratio = clamp(on.ratio + d, 4, 60); save(); glide(); }, ctl = [btn('−', () => set(-1), 'Lower glide ratio'), btn('+', () => set(1), 'Higher glide ratio')];
    if (!f || f.alt == null || Date.now() - f.t > 30000) { on.reach = null; map.getSource('f-gl').setData(E); return bar('xGlide', el('span', '', `Glide 1:${on.ratio}. Waiting for GPS height.`), ...ctl); }
    const far = Math.min(40, f.alt / 6076.1 * on.ratio), P = []; for (let b = 0; b < 360; b += 30) for (const k of [0, .35, .7, 1]) P.push(along(f, b, far * k)); try { await load(P); } catch { } const C = []; let miss = false, min = 1e9, max = 0;
    for (let b = 0; b <= 360; b += 5) { let d = 0; const step = Math.max(.12, far / 160); while (d < far) { const q = along(f, b, d + step), g = ground(q.lon, q.lat); if (g == null) miss = true; if (f.alt - (d + step) * 6076.1 / on.ratio < (g ?? 0)) break; d += step; } const q = along(f, b, d); C.push([q.lon, q.lat]); min = Math.min(min, d); max = Math.max(max, d); }
    if (!on.glide) return; map.getSource('f-gl').setData({ type: 'FeatureCollection', features: max > .3 ? [line(C)] : [] }); on.reach = q => { const b = bearing(f, q), c = C[Math.round(b / 5)]; return dist(f, q) <= dist(f, { lon: c[0], lat: c[1] }); };
    bar('xGlide', el('span', '', max > .3 ? `Glide 1:${on.ratio}: ${min.toFixed(1)} to ${max.toFixed(1)} nm, no wind${miss ? ', hills not loaded' : ''}` : `Glide 1:${on.ratio}: on the ground`), ...ctl);
  }

  // ---------- what lies ahead ----------
  const lim = (p, g) => { const agl = t => /AGL/.test(t) && !/ or /.test(t); return [p.lo === 'SFC' ? 0 : p.lf + (agl(p.lo) ? g : 0), p.uf + (agl(p.up) ? g : 0)]; }, title = p => `${p.n}${/^(CTR|TMA|CTA|RMZ|TMZ|ATZ)$/.test(p.t) ? ' ' + p.t : ''}`;
  const keep = p => !/^(SIV|NRA|LFA|ACT|HTZ)$/.test(p.t), alert = p => /^(R|P|D|TRA|TSA|CBA|TMZ|RMZ|ATZ)$/.test(p.t) || /^(CTR|TMA|CTA)$/.test(p.t) && /^[ABCD]$/.test(p.c || '');
  function course() {      // the route when you are on it, otherwise straight on; the whole route before take-off
    const f = X.fix, w = X.legs(); if (flying()) {
      const t = X.target(), i = t ? w.findIndex(p => p.lat === t.lat && p.lon === t.lon) : -1, off = i > 0 ? Math.abs((bearing(f, t) - f.trk + 540) % 360 - 180) : 180, D = clamp(f.gs / 6, 5, 80), a = { lat: f.lat, lon: f.lon };
      if (off < 25 && dist(f, t) > 1) { const p = makePath([a, ...w.slice(i)]); return { live: true, path: p, D: Math.min(D, p.total), wp: w.slice(i).map((q, k) => ({ d: p.at[k + 1], c: q.c })), route: true }; }
      const p = makePath([a, along(f, f.trk, D)]); return { live: true, path: p, D, wp: [] };
    }
    if (w.length < 2) return null; const p = makePath(w); return { live: false, path: p, D: p.total, wp: w.map((q, k) => ({ d: p.at[k], c: q.c })), route: true };
  }
  async function scan(c, n = 130) { const P = Array.from({ length: n }, (_, i) => { const d = c.D * i / (n - 1); return { ...c.path.pos(d), d }; }); try { await load(P); } catch { } for (const p of P) { p.g = ground(p.lon, p.lat); p.sp = X.spaces([p.lon, p.lat]).filter(keep); } return P; }

  // obstacles within half a mile of the track, each at its distance along it
  function towers(c, P) {
    const o = X.chart.obs || []; if (!X.set.obs || !o.length) return []; const key = c.live ? null : [P[0].lat, P[0].lon, P[P.length - 1].lat, P[P.length - 1].lon, c.D].join(); if (key && towers.key === key) return towers.had; const L = []; let w = 999, e = -999, s = 99, n = -99; for (const p of P) { w = Math.min(w, p.lon); e = Math.max(e, p.lon); s = Math.min(s, p.lat); n = Math.max(n, p.lat); }
    for (let i = 0; i < o.length; i += 5) { const lo = o[i], la = o[i + 1]; if (lo < w - .02 || lo > e + .02 || la < s - .01 || la > n + .01) continue; const k = Math.cos(la * R) * 60; let m = .5, d = null; for (let j = 1; j < P.length; j++) { const a = P[j - 1], b = P[j]; if (Math.min(a.lat, b.lat) > la + .01 || Math.max(a.lat, b.lat) < la - .01) continue; const dx = (b.lon - a.lon) * k, dy = (b.lat - a.lat) * 60, px = (lo - a.lon) * k, py = (la - a.lat) * 60, t = clamp((px * dx + py * dy) / (dx * dx + dy * dy || 1), 0, 1), q = Math.hypot(px - t * dx, py - t * dy); if (q < m) { m = q; d = lerp(a.d, b.d, t); } } if (d != null) L.push({ d, t: o[i + 2], h: o[i + 3], k: o[i + 4] & 1 }); }
    towers.key = key; return towers.had = L;
  }
  function villages(P) {      // names of places under the track, from the map pieces already loaded
    const S = new Map(); try { for (const f of map.querySourceFeatures('osm', { sourceLayer: 'place', filter: ['match', ['get', 'class'], ['town', 'village', 'city'], true, false] })) { const [lon, lat] = f.geometry.coordinates, n = f.properties['name:latin'] || f.properties.name; if (!n || S.has(n)) continue; let m = .7, q = null; for (const p of P) if (Math.abs(p.lat - lat) < .012) { const d = dist(p, { lon, lat }); if (d < m) { m = d; q = p; } } if (q) S.set(n, { n, q, big: f.properties.class !== 'village' }); } } catch { } return [...S.values()].sort((a, b) => b.big - a.big || a.q.d - b.q.d);
  }

  function draw(c, P) {
    const cv = $('prof'), W = cv.clientWidth, H = cv.clientHeight; if (!W) return; const dpr = Math.min(devicePixelRatio || 1, 3); cv.width = W * dpr; cv.height = H * dpr; const x = cv.getContext('2d'); x.scale(dpr, dpr); x.lineJoin = 'round'; x.font = '600 11px system-ui'; x.textBaseline = 'middle';
    if (!c) { x.fillStyle = '#f7f9fb'; x.fillRect(0, 0, W, H); x.fillStyle = '#50626f'; x.textAlign = 'center'; x.fillText('Side view: plan a route, or start flying.', W / 2, H / 2); return; }
    const f = X.fix, alt = c.live ? f.alt ?? plan() : plan(), hi = Math.max(...P.map(p => p.g ?? 0)), top = Math.max(alt + 2500, hi + 1500, 4000), x0 = 34, y1 = H - 17, pw = W - x0 - 4, ph = y1 - 4, Xp = d => x0 + d / c.D * pw, Y = z => y1 - clamp(z / top, 0, 1.02) * ph, end = c.live ? Math.max(0, alt + clamp(vs, -2500, 2500) * c.D / f.gs * 60) : alt;
    const sky = x.createLinearGradient(0, 0, 0, y1); sky.addColorStop(0, '#4f9ae8'); sky.addColorStop(1, '#d6ebfd'); x.fillStyle = sky; x.fillRect(0, 0, W, H); x.save(); x.beginPath(); x.rect(x0, 4, pw, ph); x.clip();
    if (!c.live && c.route) clouds(x, Xp, Y, top);
    const runs = new Map(); P.forEach((p, i) => p.sp.filter(s => X.shown(s)).forEach(s => { const r = runs.get(s) || []; const l = r[r.length - 1]; l && l[1] === i - 1 ? l[1] = i : r.push([i, i]); runs.set(s, r); })); const lab = [];
    for (const [s, r] of [...runs].sort((a, b) => (b[0].uf - b[0].lf) - (a[0].uf - a[0].lf))) for (const [a, b] of r) {
      const col = X.tint(s), hard = /^(R|P|D|TRA|TSA|CBA)$/.test(s.t), m = P[(a + b) >> 1], [lo, up] = lim(s, m.g ?? 0); if (lo > top) continue; const xa = Xp(P[a].d), xb = Math.max(xa + 3, Xp(P[Math.min(b + 1, P.length - 1)].d)), ya = Y(up), yb = Y(lo);
      x.globalAlpha = hard ? .3 : s.t === 'CTR' ? .3 : /^[ABCD]$/.test(s.c || '') ? .2 : .1; x.fillStyle = s.t === 'CTR' ? '#ff5a5a' : col; x.fillRect(xa, ya, xb - xa, yb - ya); x.globalAlpha = 1; x.strokeStyle = col; x.lineWidth = 1.5; x.setLineDash(/MZ$/.test(s.t) ? [4, 3] : []); x.strokeRect(xa, ya, xb - xa, yb - ya); x.setLineDash([]); lab.push([s, xa, xb, ya, yb, col]);
    }
    x.beginPath(); x.moveTo(x0, y1 + 2); P.forEach(p => x.lineTo(Xp(p.d), Y(p.g ?? 0))); x.lineTo(x0 + pw, y1 + 2); x.closePath(); { const g = x.createLinearGradient(0, Y(hi), 0, y1); g.addColorStop(0, '#7cc136'); g.addColorStop(1, '#4b9120'); x.fillStyle = g; } x.fill(); x.strokeStyle = '#8a6a3c'; x.lineWidth = 2; x.stroke();
    const T = towers(c, P), busy_ = field(c, P, x, Xp, Y, x0 + pw, y1); x.lineCap = 'round'; for (const o of T) { const X_ = Xp(o.d), a = Y(o.t - o.h), b = Y(o.t); x.lineWidth = T.length > 80 ? .8 : 1.3; x.strokeStyle = '#33377c'; x.beginPath(); x.moveTo(X_, a); x.lineTo(X_, b); if (o.k && T.length <= 80) for (const r of [-1.35, .75, 2.85]) { x.moveTo(X_, b); x.lineTo(X_ + 4.5 * Math.cos(r), b + 4.5 * Math.sin(r)); } x.stroke(); } x.lineCap = 'butt';
    const used = [[W - 22, 20, 46]], fis = X.spaces([P[0].lon, P[0].lat]).find(p => p.t === 'SIV' && p.f && p.uf > alt && p.lf <= alt), ft_ = fis && X.radioOf(fis, P[0]); x.textAlign = 'center';      // the speaker button, then the information service
    if (ft_) { const w = x.measureText(ft_).width + 10, cx = W - 46 - w / 2; used.push([cx, 16, w]); x.fillStyle = '#fffffff0'; x.fillRect(cx - w / 2, 8, w, 17); x.lineWidth = 1.3; x.strokeStyle = '#1f8a3a'; x.strokeRect(cx - w / 2, 8, w, 17); x.fillStyle = '#14602a'; x.fillText(ft_, cx, 16.5); }
    for (const [s, xa, xb, ya, yb, col] of lab) { const t = `${/^[A-G]$/.test(s.c || '') ? s.c + ' ' : ''}${s.n.replace(/^LF-/, '')}`, w = x.measureText(t).width, cx = (Math.max(xa, x0) + Math.min(xb, x0 + pw)) / 2, cy0 = clamp((Math.max(ya, 4) + Math.min(yb, y1)) / 2, 12, y1 - 8), hit = y => used.some(u => Math.abs(u[0] - cx) < (u[2] + w) / 2 && Math.abs(u[1] - y) < 16), cy = [0, 17, 34, -17].map(k => cy0 + k).find(y => y > Math.max(ya, 4) + 7 && y < Math.min(yb, y1) - 7 && !hit(y)) ?? cy0, short = s.c && xb - xa < w + 6 ? s.c : t; if (xb - xa < (short === t ? w + 6 : 12) || yb - ya < 13 || hit(cy)) continue; used.push([cx, cy, w]); const bw = x.measureText(short).width + 8; x.fillStyle = '#ffffffe6'; x.fillRect(cx - bw / 2, cy - 7.5, bw, 15); x.lineWidth = 1; x.strokeStyle = col; x.strokeRect(cx - bw / 2, cy - 7.5, bw, 15); x.fillStyle = col; x.fillText(short, cx, cy); }
    for (const w of c.wp) if (w.d <= c.D + .01) { x.strokeStyle = '#a8005f'; x.lineWidth = 1; x.setLineDash([2, 3]); x.beginPath(); x.moveTo(Xp(w.d), 4); x.lineTo(Xp(w.d), y1); x.stroke(); x.setLineDash([]); }
    if (c.live && c.route) { x.setLineDash([6, 4]); x.strokeStyle = '#d3007a'; x.lineWidth = 1.5; x.beginPath(); x.moveTo(x0, Y(plan())); x.lineTo(x0 + pw, Y(plan())); x.stroke(); x.setLineDash([]); }
    const hp = P.reduce((a, p) => (p.g ?? 0) > (a.g ?? 0) ? p : a, P[0]), up = !c.live && c.route ? Math.max(0, alt - (P[0].g ?? 0)) / 500 / 60 * tas() * .75 : 0, dn = !c.live && c.route ? Math.max(0, alt - (P[P.length - 1].g ?? 0)) / 500 / 60 * tas() : 0, climb = up + dn > 0 && up + dn < c.D;      // 500 ft a minute, slower while climbing
    if (hp.g > 300) { const hx = Xp(hp.d), hy = Y(hp.g); x.beginPath(); x.arc(hx, hy, 3, 0, 7); x.fillStyle = '#111'; x.fill(); x.textAlign = 'center'; x.lineWidth = 3; x.strokeStyle = '#ffffffd0'; const t = ftxt(Math.round(hp.g)), q = clamp(hx, x0 + 20, x0 + pw - 20); x.strokeText(t, q, hy - 10); x.fillText(t, q, hy - 10); }
    if (climb) { x.lineJoin = 'round'; for (const [w, k] of [[7, '#6b005c'], [4.6, '#ff2ee6']]) { x.lineWidth = w; x.strokeStyle = k; x.beginPath(); x.moveTo(x0, Y(P[0].g ?? 0)); x.lineTo(Xp(up), Y(alt)); x.lineTo(Xp(c.D - dn), Y(alt)); x.lineTo(x0 + pw, Y(P[P.length - 1].g ?? 0)); x.stroke(); } x.textAlign = 'center'; for (const [t, d] of [['TOC', up], ['TOD', c.D - dn]]) { const q = clamp(Xp(d), x0 + 14, x0 + pw - 14); x.lineWidth = 3; x.strokeStyle = '#ffffffd0'; x.strokeText(t, q, Y(alt) - 12); x.fillStyle = '#14225a'; x.fillText(t, q, Y(alt) - 12); } }
    else for (const [w, k] of c.live ? [[5, '#111'], [2.6, '#fff']] : [[7, '#6b005c'], [4.6, '#ff2ee6']]) { x.lineWidth = w; x.strokeStyle = k; x.beginPath(); x.moveTo(x0, Y(alt)); if (c.live) { const m = Math.min(c.D, f.gs / 20); x.lineTo(Xp(m), Y(lerp(alt, end, m / c.D))); x.lineTo(x0 + pw, Y(lerp(alt, end, m / c.D))); } else x.lineTo(x0 + pw, Y(alt)); x.stroke(); }
    if (c.live && c.D < 45) { x.textAlign = 'center'; for (const v of villages(P)) { const X_ = Xp(v.q.d), w = x.measureText(v.n).width / 2 + 4, y = Y(v.q.g ?? 0) + 8; if (X_ - w < x0 + 36 || X_ + w > x0 + pw || busy_.some(u => Math.abs(u[0] - X_) < u[1] + w)) continue; busy_.push([X_, w]); x.lineWidth = 3; x.strokeStyle = '#ffffffd8'; const Y_ = Math.min(y, y1 - 7); x.strokeText(v.n, X_, Y_); x.fillStyle = '#6b3d1e'; x.fillText(v.n, X_, Y_); } }
    if (c.live) {      // minute marks, then the aircraft
      const yAt = d => Y(lerp(alt, end, Math.min(1, d / Math.min(c.D, f.gs / 20)) * Math.min(c.D, f.gs / 20) / c.D)); for (const m of [2, 5, 10]) { const d = m * f.gs / 60; if (d > c.D) break; for (const [w, k] of [[5, '#111'], [2.4, '#fff']]) { x.lineWidth = w; x.strokeStyle = k; x.lineCap = 'round'; x.beginPath(); x.moveTo(Xp(d), yAt(d) - 7); x.lineTo(Xp(d), yAt(d) + 7); x.stroke(); } x.lineCap = 'butt'; }
      x.translate(x0 + 2, Y(alt)); x.beginPath(); for (const [a, b] of [[0, -9], [4, -9], [9, -3], [15, -4], [18, -7], [24, -7], [28, -2.5], [33, -1], [33, 2], [28, 4], [10, 3], [0, -1]]) x.lineTo(a, b); x.closePath(); x.fillStyle = '#ffe000'; x.fill(); x.lineWidth = 1.4; x.strokeStyle = '#111'; x.stroke();
    } x.restore();
    if (P.some(p => p.g == null)) { x.fillStyle = '#b3001b'; x.textAlign = 'left'; x.fillText('Ground height not loaded', x0 + 6, y1 - 10); }
    x.fillStyle = '#14225a'; x.fillRect(0, y1, W, H - y1); x.fillStyle = '#d9ecfd'; x.fillRect(0, 0, x0, y1); x.fillStyle = '#14225a'; x.textAlign = 'right'; x.font = '600 10.5px system-ui'; const st = top > 12000 ? 5000 : top > 6000 ? 2000 : 1000; for (let z = 0; z < top; z += st) x.fillText(z ? ftxt(z) : '0', x0 - 3, clamp(Y(z), 9, y1 - 7)); x.textAlign = 'center'; x.fillStyle = '#fff';
    let lx = -99; const marks = c.live && !c.wp.some(w => w.d <= c.D) ? [2, 5, 10].map(m => ({ d: m * f.gs / 60, c: m + ' min' })).filter(m => m.d < c.D * .97) : c.wp; marks.forEach((w, i) => { const t = tag(w.c), hw = x.measureText(t).width / 2 + 2, q = clamp(Xp(w.d), x0 + hw, W - hw - 2); if (w.d > c.D + .01 || q - lx < hw * 2 + 8) return; lx = q; x.fillText(t, q, H - 8); });
  }

  function clouds(x, Xp, Y, top) {      // from the chart drawn for this trip
    const a = X.tripWx(), C = a?.cols; if (!C?.length) return; const D = a.total, x0 = Xp(0), x1 = Xp(D), n = Math.ceil((x1 - x0) / 9);
    for (let i = 0; i <= n; i++) { const f = i / n; let j = 1; while (j < C.length - 1 && C[j].x < f) j++; const p = C[j - 1], q = C[j], r = clamp((f - p.x) / (q.x - p.x), 0, 1), K = p.K, M = q.K.length === K.length ? q.K : K;
      K.forEach((k, m) => { const z = lerp(k.z, M[m].z, r), v = lerp(k.c, M[m].c, r); if (v < 40 || z > top) return; const lo = m ? (z + K[m - 1].z) / 2 : z - 400, hi = K[m + 1] ? (z + K[m + 1].z) / 2 : z + 600, h = Math.max(4, (Y(lo) - Y(hi)) * .6), cx = x0 + f * (x1 - x0) + (i * 7 + m * 5) % 5 - 2, cy = (Y(lo) + Y(hi)) / 2 + (i * 5 + m * 3) % 4 - 2; const s = x.createRadialGradient(0, 0, 0, 0, 0, 1), e = clamp(v / 100, .4, 1) * .6; s.addColorStop(0, `rgba(255,255,255,${e})`); s.addColorStop(.5, `rgba(250,251,253,${e * .7})`); s.addColorStop(1, 'rgba(250,251,253,0)'); x.save(); x.translate(cx, cy); x.scale(24, h * 1.7); x.fillStyle = s; x.fillRect(-1, -1, 2, 2); x.restore(); }); }
  }

  function field(c, P, x, Xp, Y, right, y1) {      // airfields close to the track, standing on the ground; gives back where names stand
    let end = -99; const had = []; const L = []; for (const a of X.chart.ad.features) { if (a.properties.k !== 'AD') continue; const [lon, lat] = a.geometry.coordinates; let m = 1.6, q = null; for (const p of P) if (Math.abs(p.lat - lat) < .03 && Math.abs(p.lon - lon) < .05) { const d = dist(p, { lon, lat }); if (d < m) { m = d; q = p; } } if (q && !c.wp.some(w => Math.abs(w.d - q.d) < 1.6)) L.push([q, a.properties]); }
    x.textAlign = 'center'; for (const [q, p] of L.sort((a, b) => a[0].d - b[0].d)) { const X_ = Xp(q.d), y = Y(q.g ?? 0), w = x.measureText(p.n).width / 2, cx = clamp(X_, 36 + w, right - w - 2); x.beginPath(); x.arc(X_, y, 3.6, 0, 7); x.fillStyle = '#fff'; x.fill(); x.lineWidth = 1.5; x.strokeStyle = '#14602a'; x.stroke(); if (cx - w < end + 6) continue; end = cx + w; had.push([cx, w]); x.lineWidth = 3; x.strokeStyle = '#ffffffe0'; x.strokeText(p.n, cx, y - 11); x.fillStyle = '#14602a'; x.fillText(p.n, cx, y - 11); } return had;
  }

  // ---------- warnings: the next few minutes at your present climb or descent ----------
  const say_ = t => { if (!on.voice || !voiceOK || !window.speechSynthesis) return; const u = new SpeechSynthesisUtterance(t); u.lang = 'en-GB'; u.rate = 1.02; speechSynthesis.speak(u); };
  const spoken = s => s.toLowerCase().replace(/\btma\b/g, 'T M A').replace(/\bctr\b/g, 'C T R').replace(/\bcta\b/g, 'C T A').replace(/\btmz\b/g, 'T M Z').replace(/\brmz\b/g, 'R M Z').replace(/\b0(\d)\b/g, '$1');
  const strip = q => X.chart.ad.features.some(a => { const [x, y] = a.geometry.coordinates; return Math.abs(y - q.lat) < .04 && a.properties.e != null && q.g < a.properties.e + 250 && dist(q, { lon: x, lat: y }) < 2; });      // coming in to land is not a hill
  function warn(P, f) {
    const L = [], z = d => f.alt + clamp(vs, -2000, 2000) * Math.min(d / f.gs * 60, 3), min = d => d / f.gs * 60, inside = (p, q) => { const [lo, up] = lim(p, q.g ?? 0), h = z(q.d); return h >= lo - 100 && h <= up + 100; }, now = new Set(P[0].sp.filter(p => inside(p, P[0])));
    const need = P[0].g != null && f.alt - P[0].g < 700 ? 200 : 500;      // already low: only ground that really rises
    const sunk = P[0].g != null && f.alt < P[0].g - 200;      // below the ground: the height is wrong, not the hill
    if (sunk) L.push({ id: 'sunk', lv: 1, d: 0, t: 'No terrain warnings: GPS height is below the ground', v: '' });
    if (!sunk) for (const q of P) { const m = min(q.d); if (m > 3) break; if (q.g != null && z(q.d) - q.g < need && !strip(q)) { L.push({ id: 'ground', gap: 2e4, soon: m < 1, lv: 3, d: q.d, t: `Terrain ahead: ${ftxt(Math.round(q.g / 100) * 100)} ft in ${m < 1 ? 'less than a minute' : Math.round(m) + ' min'}`, v: 'Terrain ahead' }); break; } }
    if (P.some(q => min(q.d) <= 3 && q.g == null)) L.push({ id: 'blind', lv: 1, d: 0, t: 'No terrain warnings: ground heights not loaded', v: '' });
    const met = new Set(); for (const q of P) { const m = min(q.d); if (m > 5) break; for (const p of q.sp) if (!met.has(p) && !now.has(p) && alert(p) && inside(p, q)) { met.add(p); const r = X.radioOf(p, q), n = title(p), hard = /^(P|R)$/.test(p.t); L.push({ id: 'a' + n + p.lf, lv: hard ? 2.5 : p.c && /[ABC]/.test(p.c) ? 2 : 1.5, d: q.d, t: `${n}${p.c ? ', class ' + p.c : ''} in ${m < 1 ? 'under 1' : Math.round(m)} min, ${p.s}${/^(R|D|TRA|TSA|CBA)$/.test(p.t) ? '. Check if active' : ''}`, r: hard ? '' : r, v: `${hard ? (p.t === 'P' ? 'Prohibited' : 'Restricted') + ' area' : 'Airspace'} ahead. ${spoken(n)}${p.c ? ', class ' + p.c : ''}, in ${m < 1 ? 'less than one minute' : Math.round(m) + (Math.round(m) === 1 ? ' minute' : ' minutes')}` }); } }
    const N = window.Extra?.state; if (N?.on.notam && N.nots) for (const n of N.nots.n) { if (!/^[RW]/.test(n.q) || !n.p || n.r > 60 || Date.parse(n.b) > Date.now() || Date.parse(n.c) < Date.now()) continue; const c = { lon: n.p[0], lat: n.p[1] }; if (dist(f, c) <= n.r || dist(f, c) > n.r + f.gs / 12) continue; const q = P.find(q => min(q.d) <= 5 && dist(q, c) <= n.r && z(q.d) >= n.lf - 100 && z(q.d) <= n.uf + 100); if (q) L.push({ id: 'n' + n.i, lv: 2.2, d: q.d, t: `NOTAM zone ${n.i.replace(/^LFFA /, '')} in ${Math.max(1, Math.round(min(q.d)))} min, ${n.f || 'SFC'} – ${n.g}. See the list`, v: 'NOTAM zone ahead' }); }
    const T = Date.now(); for (const w of L) { const s = seen.get(w.id) || {}; if (!s.said || T - s.last > (w.gap || 12e4) || w.soon && !s.soon) { s.said = T; s.off = false; if (w.v) say_(w.v); } s.last = T; s.soon = w.soon; seen.set(w.id, s); } for (const [k, s] of seen) if (T - s.last > 3e5) seen.delete(k);
    const s = L.filter(w => !seen.get(w.id).off).sort((a, b) => b.lv - a.lv || a.d - b.d)[0]; if (!s) { $('xWarn').hidden = true; return; } const more = L.filter(w => !seen.get(w.id).off).length - 1, t = el('span'); t.append(el('b', '', s.t), s.r ? el('span', 'call', `Call ${s.r}`) : '', more ? el('small', '', `${more} more ahead`) : ''); $('xWarn').className = s.lv >= 2.5 ? 'hot' : ''; bar('xWarn', t, btn('OK', () => { seen.get(s.id).off = true; $('xWarn').hidden = true; tick(true); }, 'Dismiss this warning'));
  }

  // ---------- destination: extended centrelines and a short briefing ----------
  function arrive() {
    const f = X.fix, t = X.target(), a = t && X.chart.ad.features.find(q => q.properties.c === t.c), d = a && f ? dist(f, t) : 99; if (!a || d > 15 || !flying()) { if (ends.length) map.getSource('f-cl').setData(E); ends = []; $('xDest').hidden = true; return; }
    if (ends[0] !== t.c) { const L = []; for (const r of X.chart.rwy.features) { const [p, q] = r.geometry.coordinates.map(c => ({ lon: c[0], lat: c[1] })); if (dist(t, { lon: (p.lon + q.lon) / 2, lat: (p.lat + q.lat) / 2 }) > 1.6) continue; const b = bearing(q, p), [e1, e2] = (r.properties.d || '/').split('/'); for (const [o, h, n] of [[p, b, e1], [q, (b + 180) % 360, e2]]) { const z = along(o, h, 5); L.push(line([[o.lon, o.lat], [z.lon, z.lat]]), { type: 'Feature', geometry: { type: 'Point', coordinates: [z.lon, z.lat] }, properties: { n } }); } } map.getSource('f-cl').setData({ type: 'FeatureCollection', features: L }); ends = [t.c]; }
    const p = a.properties; bar('xDest', el('span', '', `${p.c} ${p.f1 || ''}${p.e != null ? `, ${ftxt(p.e)} ft` : ''}${p.R ? `, ${p.R.split(';')[0]}` : ''}`), btn('Plate', () => Extra.paper(p.c), `Open the plate of ${p.c}`));
  }

  // ---------- lists ----------
  function nearest() {
    const o = here(), F = X.chart.ad.features.filter(f => f.properties.k === 'AD').map(f => { const at = { lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }; return { p: f.properties, at, d: dist(o, at) }; }).sort((a, b) => a.d - b.d).slice(0, 15), v = X.varAt(o), g = flying() ? X.fix.gs : tas();
    X.show(b => { b.append(el('h4', '', 'Nearest airfields'), el('p', 'soft', o.map ? 'From the middle of the map: no GPS position.' : `Times at ${Math.round(g)} kt${on.glide && on.reach ? '. Green means inside your glide range, without wind' : ''}.`));
      for (const { p, at, d } of F) { const r = el('div', 'nr'), t = el('div'), ok = on.glide && on.reach && !o.map && on.reach(at); t.append(el('b', ok ? 'ok' : '', p.i || `${p.c} ${p.n}`), el('small', '', `${d.toFixed(1)} nm, ${X.mag(bearing(o, at), v)}M, ${Math.max(1, Math.round(d / g * 60))} min${ok ? ', can glide' : ''}`), el('small', '', [p.R?.split(';').slice(0, 2).join(';') || 'runway not known', p.e != null ? ftxt(p.e) + ' ft' : '', p.f1].filter(Boolean).join(', '))); r.append(t, btn('Direct', () => { if (!X.fix) return X.note('Waiting for a GPS position first.'); X.direct(at, p.i || p.c); }, `Direct to ${p.c}`)); b.append(r); } });
  }
  async function radio() {
    const o = here(), f = X.fix, A = X.spaces([o.lon, o.lat]), alt = f?.alt ?? plan(), R_ = [], add = (h, n, fr) => { if (fr && !R_.some(r => r[1] === n && r[2] === fr)) R_.push([h, n, fr]); };
    for (const p of A) { const [lo, up] = lim(p, 0); if (p.t !== 'SIV' && alert(p) && alt >= lo - 300 && alt <= up + 300) add('Airspace here', title(p), X.radioOf(p, o)); } for (const p of A) if (p.t === 'SIV') { const [lo, up] = lim(p, 0); if (alt >= lo - 300 && alt <= up + 300) add('Flight information', p.n, X.radioOf(p, o)); }
    if (flying()) { const q = await scan(course(), 60); for (const s of q) for (const p of s.sp) { const [lo, up] = lim(p, s.g ?? 0); if (alert(p) && !A.includes(p) && alt >= lo - 500 && alt <= up + 500) add('Next on your track', `${title(p)}, ${Math.max(1, Math.round(s.d / f.gs * 60))} min`, X.radioOf(p, s)); } }
    const near = X.chart.ad.features.filter(a => a.properties.f).map(a => ({ p: a.properties, at: { lon: a.geometry.coordinates[0], lat: a.geometry.coordinates[1] } })).map(a => ({ ...a, d: dist(o, a.at) })).sort((a, b) => a.d - b.d), t = X.legs().at(-1), de = t && near.find(a => a.p.c === t.c); if (de) add('Destination', de.p.i || `${de.p.c} ${de.p.n}`, de.p.f);
    near.slice(0, 5).forEach(a => add('Nearest airfields', `${a.p.c} ${a.p.n}, ${Math.round(a.d)} nm`, a.p.f)); near.filter(a => /ATIS/.test(a.p.f) && a.d < 60).slice(0, 3).forEach(a => add('ATIS', `${a.p.c}, ${Math.round(a.d)} nm`, a.p.f.split(', ').filter(t => /^ATIS/.test(t)).join(', ').replace('ATIS ', '')));
    X.show(b => { b.append(el('h4', '', 'Radio'), el('p', 'soft', `${o.map ? 'For the middle of the map: no GPS position. ' : ''}At ${ftxt(Math.round(alt / 100) * 100)} ft.`)); const q = el('p', 'qnh', 'Pressure: loading…'); b.append(q); let h = ''; for (const [k, n, r] of R_) { if (k !== h) b.append(el('h4', 'sec', h = k)); const d = el('div', 'fr'); d.append(el('span', '', n), el('b', '', r)); b.append(d); } b.append(el('p', 'soft', 'Many zones have no frequency in the open data. Check the SIA chart.'));
      (async () => { try { const N = airports.filter(a => a.big).map(a => ({ a, d: dist(a, o) })).filter(a => a.d < 80).sort((a, b) => a.d - b.d).slice(0, 10), j = await getWx(N.map(a => a.a.c)); let m; for (const { a, d } of N) { m = j.metar.find(m => m.icaoId === a.c && /\bQ\d{4}\b/.test(m.rawOb)); if (m) { q.textContent = `QNH ${/\bQ(\d{4})\b/.exec(m.rawOb)[1].replace(/^0/, '')} hPa at ${a.c}, ${Math.round(d)} nm away, ${zulu(m.obsTime * 1000)}`; break; } } if (!m) q.textContent = 'No pressure report near here.'; } catch { q.textContent = 'Pressure needs a signal.'; } })(); });
  }

  // ---------- ruler ----------
  let mk = null;
  function ruler() {
    if (mk) { mk.forEach(m => m.remove()); mk = null; map.getSource('f-ru').setData(E); $('xRuler').hidden = true; $('f-ruler').setAttribute('aria-pressed', false); return; } $('f-ruler').setAttribute('aria-pressed', true); map.fire('dragstart');      // the map stays still while measuring
    const W = map.getContainer().clientWidth, H = map.getContainer().clientHeight, one = (x, y) => { const d = el('div', 'grip'); d.setAttribute('aria-label', 'Drag to measure'); return new maplibregl.Marker({ element: d, draggable: true }).setLngLat(map.unproject([W * x, H * y])).addTo(map); }; mk = [one(.42, .62), one(.75, .42)]; mk.forEach(m => m.on('drag', upd)); upd();
  }
  function upd() { const [a, b] = mk.map(m => { const l = m.getLngLat(); return { lon: l.lng, lat: l.lat }; }), d = dist(a, b), v = X.varAt(a), n = 24, br = bearing(a, b), g = flying() ? X.fix.gs : tas(); map.getSource('f-ru').setData({ type: 'FeatureCollection', features: [line(Array.from({ length: n + 1 }, (_, i) => { const q = along(a, br, d * i / n); return [q.lon, q.lat]; }))] }); bar('xRuler', el('span', '', `${d.toFixed(1)} nm, ${X.mag(br, v)}M / ${X.mag(br + 180, v)}M, ${hm(d / g * HOUR)} at ${Math.round(g)} kt`), btn('Done', ruler)); }

  // ---------- where you are, in words ----------
  function place(f) {
    let b = null, m = 60; for (const a of X.chart.ad.features) { const p = a.properties; if (p.k !== 'AD' || !p.f) continue; const at = { lon: a.geometry.coordinates[0], lat: a.geometry.coordinates[1] }, d = dist(f, at); if (d < m) { m = d; b = { p, at }; } } if (!b) return ''; const n = b.p.n; return `${m < 1.2 ? `Overhead ${n}` : `${Math.round(m)} nm ${SIDE[Math.round(bearing(b.at, f) / 45) % 8]} of ${n}`}${f.alt != null ? `, ${ftxt(Math.round(f.alt / 100) * 100)} ft` : ''}. `;
  }

  async function tick(force) {
    if (!shown || !map || document.hidden || busy || !force && Date.now() - lastRun < 1800) return; busy = true; lastRun = Date.now();
    try { terrain(); arrive(); if (on.glide) await glide(); const c = on.prof || flying() ? course() : null, P = c && await scan(c); if (on.prof) draw(c, P); X.obstacles(c?.live && X.fix.alt != null && P[0].g != null && X.fix.alt - P[0].g > 250 ? X.fix.alt : null); if (c?.live && X.fix.alt != null) { const st = c.route ? await scan({ path: makePath([X.fix, along(X.fix, X.fix.trk, clamp(X.fix.gs / 10, 4, 60))]), D: clamp(X.fix.gs / 10, 4, 60) }, 90) : P; warn(st, X.fix); } else $('xWarn').hidden = true; } catch (e) { console.warn('fly', e); } finally { busy = false; }
  }
  function toggle(k) {
    if (k === 'plan') { fold(); return window.Plan?.open(); } if (k === 'near') { fold(); return nearest(); } if (k === 'radio') { fold(); return radio(); } if (k === 'ruler') { fold(); return ruler(); } on[k] = !on[k]; save(); paint(); if (k === 'glide') { on.reach = null; glide(); } tick(true); setTimeout(() => tick(true), 300);
  }
  const fold = () => Extra.tray(false);
  function paint() { for (const k of ['terr', 'glide', 'prof']) $('f-' + k).setAttribute('aria-pressed', on[k]); $('map').classList.toggle('side', on.prof); $('profbox').hidden = !on.prof; $('voice').setAttribute('aria-pressed', on.voice); $('voice').setAttribute('aria-label', 'Spoken warnings'); $('voice').innerHTML = svg(`<path d="M4 9h4l5-4v14l-5-4H4z"/>${on.voice ? '<path d="M16.500 9a4 4 0 0 1 0 6M19 6.500a8 8 0 0 1 0 11"/>' : '<path d="m17 9.500 5 5m0-5-5 5"/>'}`).replace('width="24" height="24"', 'width="20" height="20"'); map?.resize(); }
  return {
    ready(o) {
      X = o; map = X.map; el = X.el; const first = 'f-nra';
      map.addLayer({ id: 'terr', type: 'color-relief', source: 'dem', layout: { visibility: 'none' }, paint: { 'color-relief-color': ['interpolate', ['linear'], ['elevation'], 0, 'rgba(0,0,0,0)', 9000, 'rgba(0,0,0,0)'] } }, first);
      for (const s of ['f-gl', 'f-cl', 'f-ru']) map.addSource(s, { type: 'geojson', data: E });
      map.addLayer({ id: 'f-cl', type: 'line', source: 'f-cl', filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': '#15324f', 'line-width': 2, 'line-dasharray': [5, 3] } }, 'route0'); map.addLayer({ id: 'f-cn', type: 'symbol', source: 'f-cl', filter: ['==', ['geometry-type'], 'Point'], layout: { 'text-field': ['get', 'n'], 'text-font': ['Noto Sans Bold'], 'text-size': 13, 'text-allow-overlap': true }, paint: { 'text-color': '#15324f', 'text-halo-color': '#fff', 'text-halo-width': 2 } }, 'route0');
      map.addLayer({ id: 'f-gl0', type: 'line', source: 'f-gl', paint: { 'line-color': '#fff', 'line-width': 5, 'line-opacity': .7 } }, 'route0'); map.addLayer({ id: 'f-gl', type: 'line', source: 'f-gl', paint: { 'line-color': '#0a6cff', 'line-width': 2.6 } }, 'route0');
      map.addLayer({ id: 'f-ru0', type: 'line', source: 'f-ru', paint: { 'line-color': '#fff', 'line-width': 6 } }); map.addLayer({ id: 'f-ru', type: 'line', source: 'f-ru', paint: { 'line-color': '#111', 'line-width': 2.6 } });
      const T = $('tools'); for (const k in TOOLS) { const b = el('button'); b.type = 'button'; b.id = 'f-' + k; b.innerHTML = svg(TOOLS[k][1]); b.append(TOOLS[k][0]); if (k === 'ruler') b.setAttribute('aria-pressed', false); b.onclick = () => toggle(k); T.append(b); } for (const k of ['near', 'radio']) $('f-' + k).onclick = () => toggle(k); $('voice').onclick = () => { on.voice = !on.voice; voiceOK = true; save(); paint(); if (on.voice) say_('Voice on'); else speechSynthesis?.cancel(); }; paint();
      document.addEventListener('click', () => { if (on.voice && !voiceOK && window.speechSynthesis) { voiceOK = true; speechSynthesis.speak(new SpeechSynthesisUtterance(' ')); } });      // phones only speak after a first touch
      addEventListener('resize', () => tick(true)); setInterval(() => tick(), 4000);
    },
    open() { shown = true; if (map) { paint(); tick(true); } }, close() { shown = false; if (mk) ruler(); },
    moved(f) { if (f.alt != null) { hist.push([f.t, f.alt]); while (hist.length > 1 && f.t - hist[0][0] > 15000) hist.shift(); const dt = (f.t - hist[0][0]) / 6e4; vs = dt > .08 ? (f.alt - hist[0][1]) / dt : 0; if (Math.abs(vs) < 120) vs = 0; } tick(); },
    place, tick, get state() { return { on, vs, seen }; }
  };
})();
