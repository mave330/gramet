'use strict';
// Moving map: open flightmaps vector chart over an OpenStreetMap base, with the phone's GPS.
// Uses $, R, HOUR, dist, bearing, along, clamp, lerp, pad, ftxt, findAp, store, zulu, setTab from app.js.
const Map_ = (() => {
  let map, chart, ready, watch = null, fix = null, last = null, trail = [], follow = true, up = 'north', direct = null, wake = null, opened = false, osmTiles = 'https://tiles.openfreemap.org/planet/any/{z}/{x}/{y}.pbf';
  const BIG = 9e4, OFMT = 'https://nwy-tiles-api.prod.newaydata.com/tiles/{z}/{x}/{y}', FONT = ['Noto Sans Bold'], REG = ['Noto Sans Regular'];
  const set = Object.assign({ view: 'vector', max: 11500, act: true, relief: true, up: 'north' }, store.get('map')); up = set.up;
  const fc = f => ({ type: 'FeatureCollection', features: f }), line = (c, p = {}) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: c }, properties: p }), dot = (c, p = {}) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: c }, properties: p });
  const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const note = t => { $('mapmsg').textContent = t || ''; $('mapmsg').hidden = !t; };

  // airspace groups: [name, filter on the "t" and "c" properties, colour, width, dash, fill opacity]
  const T = ['get', 't'], C = ['get', 'c'], is = (...v) => ['in', T, ['literal', v]], cls = (...v) => ['in', ['coalesce', C, ''], ['literal', v]];
  const ASP = [
    ['nra', is('NRA'), '#2e7d32', 1.2, [1, 2], .03], ['glider', is('GLDR', 'HPGLDR', 'PARA', 'LFA', 'HTZ'), '#6a4fb3', 1.2, [3, 2], .04],
    ['e', ['all', is('TMA', 'CTA', 'CTR'), ['!', cls('A', 'B', 'C', 'D')]], '#3f86b5', 1.2, [4, 2], 0],
    ['d', ['all', is('TMA', 'CTA'), cls('D')], '#1c56b0', 1.8, null, 0], ['c', ['all', is('TMA', 'CTA'), cls('A', 'B', 'C')], '#8e2a86', 2, null, 0],
    ['mz', is('RMZ', 'TMZ', 'ATZ'), '#00798c', 1.8, [2, 1.5], .05], ['ctr', ['all', is('CTR'), cls('A', 'B', 'C', 'D')], '#1c56b0', 2.4, [5, 2], .12],
    ['danger', is('D', 'TRA', 'TSA', 'CBA'), '#d2601a', 1.5, [4, 2], .05], ['r', is('R'), '#c8202f', 1.6, null, .07], ['p', is('P'), '#c8202f', 2.4, null, .28],
  ];

  // small symbols drawn once: airfields, reporting points, navaids, activities, own aircraft
  function icon(n, w, f) { const s = 2, c = document.createElement('canvas'); c.width = c.height = w * s; const x = c.getContext('2d'); x.scale(s, s); x.translate(w / 2, w / 2); x.lineJoin = 'round'; f(x); map.addImage(n, x.getImageData(0, 0, w * s, w * s), { pixelRatio: s }); }
  function icons() {
    const ring = (x, r, col, w = 2) => { x.beginPath(); x.arc(0, 0, r, 0, 7); x.fillStyle = '#fff'; x.fill(); x.lineWidth = w; x.strokeStyle = col; x.stroke(); }, INK = '#15324f';
    icon('ad1', 22, x => { ring(x, 7, INK); x.fillStyle = INK; x.fillRect(-1.8, -10.5, 3.6, 21); });
    icon('ad0', 22, x => { ring(x, 7, INK); x.fillStyle = '#fff'; x.strokeStyle = INK; x.lineWidth = 1.2; x.fillRect(-1.8, -9.5, 3.6, 19); x.strokeRect(-1.8, -9.5, 3.6, 19); });
    icon('ul', 14, x => { ring(x, 4.5, '#5b6b78', 1.5); });
    icon('heli', 16, x => { ring(x, 6, INK, 1.5); x.fillStyle = INK; x.font = '700 9px system-ui'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('H', 0, .5); });
    for (const k of [0, 1]) icon('rp' + k, 14, x => { x.beginPath(); x.moveTo(0, -5); x.lineTo(5, 4); x.lineTo(-5, 4); x.closePath(); x.fillStyle = k ? '#1c56b0' : '#fff'; x.fill(); x.lineWidth = 1.5; x.strokeStyle = '#1c56b0'; x.stroke(); });
    icon('VOR', 18, x => { x.beginPath(); for (let i = 0; i < 6; i++) x.lineTo(7 * Math.cos(i * Math.PI / 3), 7 * Math.sin(i * Math.PI / 3)); x.closePath(); x.fillStyle = '#fff'; x.fill(); x.lineWidth = 1.6; x.strokeStyle = '#333'; x.stroke(); x.fillStyle = '#333'; x.beginPath(); x.arc(0, 0, 1.6, 0, 7); x.fill(); });
    icon('NDB', 16, x => { x.fillStyle = '#8e2a86'; for (const [r, n] of [[3.5, 8], [6, 14]]) for (let i = 0; i < n; i++) { x.beginPath(); x.arc(r * Math.cos(i / n * 6.283), r * Math.sin(i / n * 6.283), .8, 0, 7); x.fill(); } x.beginPath(); x.arc(0, 0, 1.5, 0, 7); x.fill(); });
    for (const [n, t] of [['Model aircraft', 'M'], ['Aerobatics', 'V'], ['Parachuting', 'P'], ['Gliding or winch', 'G'], ['Air activity', '•']]) icon(n, 16, x => { ring(x, 6, '#6a4fb3', 1.3); x.fillStyle = '#6a4fb3'; x.font = '700 9px system-ui'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(t, 0, .5); });
    icon('own', 44, x => { x.beginPath(); for (const [a, b] of [[0, -19], [2.6, -13], [2.8, -5], [19, 3], [19, 7], [2.6, 4], [1.8, 13], [7, 16.5], [7, 19], [0, 17.5]]) x.lineTo(a, b); for (const [a, b] of [[-7, 19], [-7, 16.5], [-1.8, 13], [-2.6, 4], [-19, 7], [-19, 3], [-2.8, -5], [-2.6, -13]]) x.lineTo(a, b); x.closePath(); x.lineWidth = 4; x.strokeStyle = '#fff'; x.stroke(); x.fillStyle = '#d3007a'; x.fill(); });
    icon('here', 28, x => { x.beginPath(); x.arc(0, 0, 9, 0, 7); x.fillStyle = '#d3007a'; x.fill(); x.lineWidth = 3.5; x.strokeStyle = '#fff'; x.stroke(); });
  }

  function style() {
    const o = 'osm', L = [], add = (id, type, src, layer, paint, more = {}) => L.push({ id, type, source: src, ...(layer ? { 'source-layer': layer } : {}), paint, ...more });
    const w = (...z) => ['interpolate', ['exponential', 1.4], ['zoom'], ...z], cl = (...v) => ['match', ['get', 'class'], v, true, false];
    L.push({ id: 'land', type: 'background', paint: { 'background-color': '#f6f3e6' } });
    add('wood', 'fill', o, 'landcover', { 'fill-color': '#d3e6bd' }, { filter: cl('wood') }); add('ice', 'fill', o, 'landcover', { 'fill-color': '#fff' }, { filter: cl('ice') });
    add('town', 'fill', o, 'landuse', { 'fill-color': '#f3cf7a', 'fill-opacity': .75 }, { filter: cl('residential', 'commercial', 'industrial', 'retail') });
    add('shade', 'hillshade', 'dem', null, { 'hillshade-exaggeration': .38, 'hillshade-shadow-color': '#5b4a33', 'hillshade-highlight-color': '#fffdf5', 'hillshade-accent-color': '#8a795c' });
    add('water', 'fill', o, 'water', { 'fill-color': '#a9d4ee' }); add('river', 'line', o, 'waterway', { 'line-color': '#6fb4de', 'line-width': w(6, .6, 12, 2.4) }, { filter: cl('river', 'canal') });
    add('rail', 'line', o, 'transportation', { 'line-color': '#7a7a7a', 'line-width': 1, 'line-dasharray': [4, 2] }, { minzoom: 8, filter: cl('rail') });
    add('road', 'line', o, 'transportation', { 'line-color': '#c9a27a', 'line-width': w(7, .5, 12, 2) }, { minzoom: 8, filter: cl('primary', 'trunk', 'secondary') });
    add('mway0', 'line', o, 'transportation', { 'line-color': '#8f4a2b', 'line-width': w(5, 1, 12, 5) }, { filter: cl('motorway') }); add('mway', 'line', o, 'transportation', { 'line-color': '#f0a35e', 'line-width': w(5, .4, 12, 2.6) }, { minzoom: 8, filter: cl('motorway') });
    add('border', 'line', o, 'boundary', { 'line-color': '#6b6b6b', 'line-width': 1.6, 'line-dasharray': [5, 2, 1, 2] }, { filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]] });
    const city = (id, f, a, z) => add(id, 'symbol', o, 'place', { 'text-color': '#3c3c3c', 'text-halo-color': '#fffc', 'text-halo-width': 1.4 }, { minzoom: z, filter: f, layout: { 'text-field': ['coalesce', ['get', 'name:latin'], ['get', 'name']], 'text-font': REG, 'text-size': a } });
    city('village', cl('village'), 11, 10.5); city('towns', cl('town'), 12, 8); city('city', cl('city'), w(5, 11, 10, 16), 4.5);
    const V = [];     // aeronautical layers, hidden when the ready-made chart is shown
    const aero = (...a) => { add(...a); V.push(a[0]); };
    for (const [id, f, col, wd, dash, op] of ASP) {
      const minzoom = ['ctr', 'c', 'd', 'p'].includes(id) ? 4 : 6.6;      // the whole-country view stays readable
      if (op) aero('f-' + id, 'fill', 'asp', null, { 'fill-color': col, 'fill-opacity': op }, { minzoom, filter: f });
      if (id !== 'e' && id !== 'nra' && id !== 'glider') aero('b-' + id, 'line', 'asp', null, { 'line-color': col, 'line-opacity': .2, 'line-width': w(6, 1, 11, 9), 'line-offset': w(6, .5, 11, 4.5) }, { minzoom, filter: f });
      aero('l-' + id, 'line', 'asp', null, { 'line-color': col, 'line-width': w(5, wd * .45, 9, wd, 12, wd * 1.4), ...(dash ? { 'line-dasharray': dash } : {}) }, { minzoom, filter: f });
    }
    aero('act', 'symbol', 'act', null, {}, { minzoom: 9, layout: { 'icon-image': ['get', 'k'], 'icon-size': .9 } });
    aero('rwy0', 'line', 'rwy', null, { 'line-color': '#15324f', 'line-width': w(10, 3.4, 13, 9) }, { minzoom: 10 }); aero('rwy', 'line', 'rwy', null, { 'line-color': ['case', ['==', ['get', 'p'], 1], '#15324f', '#fff'], 'line-width': w(10, 1.6, 13, 6.4) }, { minzoom: 10 });
    for (const [id, , col] of ASP) aero('t-' + id, 'symbol', 'asp', null, { 'text-color': col, 'text-halo-color': '#fff', 'text-halo-width': 1.6 }, { minzoom: id === 'nra' || id === 'glider' ? 9.5 : 8, filter: ASP.find(a => a[0] === id)[1],
      layout: { 'symbol-placement': 'line', 'symbol-spacing': 320, 'text-font': FONT, 'text-size': 10.5, 'text-offset': [0, 1], 'text-field': ['concat', ['get', 'n'], ['case', ['has', 'c'], ['concat', '  ', ['get', 'c']], ''], '  ', ['get', 's']] } });
    const lab = { 'text-color': '#15324f', 'text-halo-color': '#fff', 'text-halo-width': 1.6 }, big = ['==', ['get', 'k'], 'AD'];
    aero('nav', 'symbol', 'nav', null, { 'text-color': '#333', 'text-halo-color': '#fff', 'text-halo-width': 1.5 }, { minzoom: 7.5, layout: { 'icon-image': ['get', 'k'], 'icon-allow-overlap': true, 'text-field': ['step', ['zoom'], '', 8.5, ['concat', ['get', 'c'], ' ', ['get', 'f']]], 'text-font': FONT, 'text-size': 10, 'text-anchor': 'left', 'text-offset': [1, 0], 'text-optional': true } });
    aero('pts', 'symbol', 'pts', null, { 'text-color': '#1c56b0', 'text-halo-color': '#fff', 'text-halo-width': 1.5 }, { minzoom: 9.5, layout: { 'icon-image': ['concat', 'rp', ['get', 'k']], 'icon-allow-overlap': true, 'text-field': ['get', 'c'], 'text-font': FONT, 'text-size': 11, 'text-anchor': 'top', 'text-offset': [0, .5], 'text-optional': true } });
    aero('ul', 'symbol', 'ad', null, lab, { minzoom: 8.5, filter: ['!', big], layout: { 'icon-image': ['match', ['get', 'k'], ['AH', 'HP'], 'heli', 'ul'], 'icon-allow-overlap': true, 'text-field': ['step', ['zoom'], '', 10, ['get', 'n']], 'text-font': REG, 'text-size': 10, 'text-anchor': 'top', 'text-offset': [0, .6], 'text-optional': true } });
    aero('ad', 'symbol', 'ad', null, lab, { minzoom: 5.5, filter: big, layout: { 'icon-image': ['concat', 'ad', ['get', 'p']], 'icon-rotate': ['coalesce', ['get', 'b'], 0], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': ['step', ['zoom'], false, 7.5, true], 'icon-size': w(6, .55, 9, 1), 'symbol-sort-key': ['-', 0, ['get', 'l']], 'text-font': FONT, 'text-size': 11, 'text-variable-anchor': ['top', 'bottom', 'left', 'right'], 'text-radial-offset': .95, 'text-allow-overlap': ['step', ['zoom'], false, 9, true], 'text-optional': true,
      'text-field': ['step', ['zoom'], '', 7.5, ['coalesce', ['get', 'i'], ['get', 'c']], 9, ['case', ['has', 'i'], ['get', 'i'], ['concat', ['get', 'c'], '\n', ['get', 'n']]], 10, ['concat', ['case', ['has', 'i'], '', ['concat', ['get', 'c'], ' ']], ['get', 'n'], '\n', ['case', ['has', 'e'], ['concat', ['to-string', ['get', 'e']], ' ft'], ''], ['case', ['has', 'f1'], ['concat', '  ', ['get', 'f1']], '']]] } });
    add('route0', 'line', 'route', null, { 'line-color': '#fff', 'line-width': 6 }); add('route', 'line', 'route', null, { 'line-color': '#d3007a', 'line-width': 3.2 });
    add('trail', 'line', 'trail', null, { 'line-color': '#111', 'line-width': 1.8, 'line-dasharray': [1, 2] }); add('ahead', 'line', 'ahead', null, { 'line-color': '#111', 'line-width': 2 }); add('ahead5', 'circle', 'ahead', null, { 'circle-radius': 3.5, 'circle-color': '#fff', 'circle-stroke-width': 2, 'circle-stroke-color': '#111' }, { filter: ['==', ['geometry-type'], 'Point'] });
    add('own', 'symbol', 'own', null, {}, { layout: { 'icon-image': ['get', 'i'], 'icon-rotate': ['get', 'b'], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true } });
    const at = L.findIndex(l => l.id === V[0]), ras = (id, k, x) => L.splice(at, 0, { id, type: 'raster', source: id, layout: { visibility: 'none' }, paint: { 'raster-fade-duration': 0 } });
    ras('ofm'); ras('ofmbase'); style.aero = V;
    const gj = (d, m) => ({ type: 'geojson', data: d, ...m }), E = fc([]), cy = chart.cycle, ra = (k, x) => ({ type: 'raster', tiles: [`${OFMT}.${x}?path=${cy}/${k}/latest`], tileSize: 256, minzoom: 5, maxzoom: 11 });
    return { version: 8, glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf', layers: L, sources: {
      osm: { type: 'vector', tiles: [osmTiles.replace('https:', 'keep:')], maxzoom: 11 }, dem: { type: 'raster-dem', tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'], encoding: 'terrarium', tileSize: 256, maxzoom: 10 },
      ofmbase: ra('base', 'jpg'), ofm: ra('aero', 'png'), asp: gj(chart.asp, { tolerance: .2 }), act: gj(chart.act), ad: gj(chart.ad), rwy: gj(chart.rwy), pts: gj(chart.pts), nav: gj(chart.nav), route: gj(E), trail: gj(E), ahead: gj(E), own: gj(E) } };
  }

  // ---------- what to show ----------
  function apply() {
    store.set('map', set); const vec = set.view === 'vector', vis = (l, v) => map.setLayoutProperty(l, 'visibility', v ? 'visible' : 'none');
    for (const l of style.aero) vis(l, vec); vis('act', vec && set.act); vis('ofm', !vec); vis('ofmbase', !vec); vis('shade', vec && set.relief);
    for (const [id, f] of ASP) for (const k of 'fblt') if (map.getLayer(`${k}-${id}`)) map.setFilter(`${k}-${id}`, ['all', f, ['<', ['get', 'lf'], set.max]]);
    for (const l of ['f-glider', 'l-glider', 't-glider', 'f-nra', 'l-nra', 't-nra']) if (map.getLayer(l)) vis(l, vec && set.act);
  }

  // ---------- route: the one typed in the Route tab, or a direct-to ----------
  const spot = s => { const a = findAp(s), f = a && chart.ad.features.find(f => f.properties.c === a.c); return f ? { c: a.c, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] } : a; };      // the chart's own position first
  function legs() {
    if (direct) return [direct.from, direct];
    const v = [$('from').value, ...$('via').value.split(/[\s,]+/), $('to').value].map(s => s.trim()).filter(Boolean); if (!$('to').value.trim()) return [];
    const w = v.map(s => /^my loc/i.test(s) ? fix && { lat: fix.lat, lon: fix.lon, c: 'Start' } : spot(s)).filter(Boolean); return w.length > 1 ? w : [];
  }
  function drawRoute() {
    if (!map) return; const w = legs(), P = []; for (let i = 1; i < w.length; i++) { const d = dist(w[i - 1], w[i]), n = Math.max(1, Math.round(d / 20)), b = bearing(w[i - 1], w[i]); for (let k = P.length ? 1 : 0; k <= n; k++) { const p = along(w[i - 1], b, d * k / n); P.push([p.lon, p.lat]); } }
    map.getSource('route').setData(fc(P.length ? [line(P)] : [])); hud();
  }
  function target() {      // the end of the leg you are closest to
    const w = legs(); if (!fix || w.length < 2) return w.length && direct ? direct : null; let b = null, m = 1e9;
    for (let i = 1; i < w.length; i++) { const a = w[i - 1], z = w[i], d = dist(a, fix), t = (bearing(a, fix) - bearing(a, z)) * R, s = clamp(d * Math.cos(t), 0, dist(a, z)), q = dist(along(a, bearing(a, z), s), fix); if (q <= m + .01) { m = q; b = z; } } return b;
  }
  const varAt = p => { let v = 1.5, m = 150; for (const f of chart.ad.features) if (f.properties.v != null) { const d = dist(p, { lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }); if (d < m) { m = d; v = f.properties.v; } } return v; };
  const mag = (b, v) => pad((Math.round(b - v) + 359) % 360 + 1, 3) + '°';
  function hud() {
    const h = $('hud'); h.replaceChildren(); const cell = (k, v) => { const d = el('div'); d.append(el('span', '', k), el('b', '', v)); h.append(d); };
    const mv = fix && fix.gs > 3, v = fix ? varAt(fix) : 0; cell('GS kt', fix && fix.gs != null ? Math.round(fix.gs) : '–'); cell('Track °M', mv && fix.trk != null ? mag(fix.trk, v) : '–'); cell('GPS alt ft', fix && fix.alt != null ? ftxt(Math.round(fix.alt / 10) * 10) : '–');
    const t = target(); $('tgt').hidden = !t; if (t) { const d = fix && dist(fix, t), g = mv && fix.gs > 20 ? fix.gs : null; $('tgtx').textContent = fix ? `${t.c}  ${d < 10 ? d.toFixed(1) : Math.round(d)} nm  ${mag(bearing(fix, t), v)}M${g ? `  ${hm(d / g * HOUR)}  at ${zulu(Date.now() + d / g * HOUR)}` : ''}` : `${t.c}  waiting for GPS`; $('tgtc').hidden = !direct; }
    const s = $('strip'); if (!fix) { s.hidden = true; return; } const A = spaces([fix.lon, fix.lat]).filter(p => p.lf < set.max && p.t !== 'SIV' && p.t !== 'NRA'), f = spaces([fix.lon, fix.lat]).filter(p => p.t === 'SIV' && p.f && p.lf < (fix.alt ?? 3000) + 500)[0];
    s.hidden = false; s.replaceChildren(el('b', '', 'At your position: '), A.length ? A.slice(0, 3).map(p => `${title(p)} ${p.s}`).join(' · ') + (A.length > 3 ? ` · ${A.length - 3} more` : '') : 'no airspace listed below ' + (set.max >= BIG ? 'any level' : ftxt(set.max) + ' ft'), f ? ` · ${f.f}` : '');
  }

  // ---------- airspace under a point ----------
  function boxes() { for (const f of chart.asp.features) { const c = f.geometry.coordinates[0]; let a = 999, b = 999, d = -999, e = -999; for (const [x, y] of c) { if (x < a) a = x; if (x > d) d = x; if (y < b) b = y; if (y > e) e = y; } f.box = [a, b, d, e]; } }
  function spaces([x, y]) {
    const o = []; for (const f of chart.asp.features) { const b = f.box; if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) continue; const c = f.geometry.coordinates[0]; let k = false; for (let i = 0, j = c.length - 1; i < c.length; j = i++) if ((c[i][1] > y) !== (c[j][1] > y) && x < (c[j][0] - c[i][0]) * (y - c[i][1]) / (c[j][1] - c[i][1]) + c[i][0]) k = !k; if (k) o.push(f.properties); }
    return o.sort((a, b) => a.lf - b.lf || a.uf - b.uf);
  }
  const NAME = { SIV: 'Flight information', NRA: 'Nature reserve', GLDR: 'Gliding', HPGLDR: 'Paragliding', PARA: 'Parachuting', ACT: '', D: 'Danger', R: 'Restricted', P: 'Prohibited', LFA: 'Low flying', HTZ: 'Helicopter zone' };
  const title = p => `${p.n}${/^(CTR|TMA|CTA|RMZ|TMZ|ATZ|SIV)$/.test(p.t) ? ' ' + p.t : ''}${p.c ? ' ' + p.c : ''}`;
  function sheet(e) {
    const s = $('sheet'), b = $('shin'); b.replaceChildren(); const q = [[e.point.x - 16, e.point.y - 16], [e.point.x + 16, e.point.y + 16]], ll = e.lngLat, P = { lat: ll.lat, lon: ll.lng };
    const seen = new Set(), near = map.queryRenderedFeatures(q, { layers: ['ad', 'ul', 'pts', 'nav', 'act'].filter(l => map.getLayoutProperty(l, 'visibility') !== 'none') }).map(f => ({ p: f.properties, id: f.layer.id, at: { lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] } })).filter(f => { const k = f.id + f.p.c + f.p.n; return !seen.has(k) && seen.add(k); }).sort((x, y) => dist(x.at, P) - dist(y.at, P)).slice(0, 4);
    if (set.view !== 'vector') { const r = 14 / 2 ** (map.getZoom() - 9) * 1.1; let m = r, k; for (const f of chart.ad.features) { const at = { lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }, d = dist(at, P); if (d < m) { m = d; k = { p: f.properties, id: 'ad', at }; } } if (k) near.push(k); }
    for (const { p, id, at } of near) {
      const d = el('div', 'item'); d.append(el('h4', '', id === 'act' ? p.k : id === 'pts' ? `${p.c}${p.n !== p.c ? ' ' + p.n : ''}` : p.i || `${p.c} ${p.n}`));
      const L = id === 'ad' || id === 'ul' ? [[p.k === 'UL' ? 'Microlight field' : p.k === 'AH' || p.k === 'HP' ? 'Heliport' : 'Airfield', p.e != null ? `${ftxt(p.e)} ft` : ''].filter(Boolean).join(', '), p.R, p.f] : id === 'pts' ? [`${p.k ? 'Compulsory' : 'On request'} VFR reporting point${p.a ? ' for ' + p.a : ''}`] : id === 'nav' ? [`${p.k} ${p.f}`] : [p.n, p.s, p.r];
      for (const t of L) if (t) d.append(el('p', '', t)); if (fix) d.append(el('p', 'soft', `${dist(fix, at).toFixed(1)} nm, ${mag(bearing(fix, at), varAt(fix))}M from you`));
      const c = id === 'act' ? 'Point' : p.i || p.c, g = el('div', 'btns'), k = el('button', '', 'Direct to'); k.onclick = () => { if (!fix) return note('Waiting for a GPS position first.'); direct = { ...at, c, from: { lat: fix.lat, lon: fix.lon, c: 'Start' } }; close(); drawRoute(); }; g.append(k);
      if (/^[A-Z]{4}$/.test(p.c || '') && findAp(p.c)) { const m = el('button', '', 'Gramet to here'); m.onclick = () => { $('from').value = 'My location'; $('via').value = ''; $('to').value = p.c; direct = null; close(); setTab('route'); scrollTo(0, 0); }; g.append(m); } d.append(g); b.append(d);
    }
    const A = spaces([ll.lng, ll.lat]); b.append(el('h4', '', A.length ? `Airspace here, lowest first` : 'No airspace listed here'));
    for (const p of A) { const d = el('details', 'asp'), m = el('summary'); m.append(el('i', 'k-' + p.t + (p.c ? ' c-' + p.c : '')), el('span', '', `${title(p)}`), el('em', '', p.s)); d.append(m); for (const t of [[NAME[p.t] ?? '', p.k || '', p.h ? 'Hours: ' + p.h : ''].filter(Boolean).join('. '), / or /.test(p.lo + p.up) ? `From ${p.lo} to ${p.up}` : '', p.f, p.r]) if (t) d.append(el('p', '', t)); b.append(d); }
    window.Extra?.tapped(b, near, ll, e.point, dot => map.queryRenderedFeatures(q, dot)); s.hidden = false; $('layers').hidden = true; b.scrollTop = 0;
  }
  const close = () => { $('sheet').hidden = true; $('layers').hidden = true; };

  // ---------- GPS ----------
  function start() {
    if (watch != null) return; if (!navigator.geolocation) return note('This phone gives no position.'); if (!fix) note('Looking for your position…');
    watch = navigator.geolocation.watchPosition(onFix, e => { if (e.code === 1) { note('Location is off for this app. Allow it in the phone settings, then tap the arrow button.'); navigator.geolocation.clearWatch(watch); watch = null; } else if (!fix || Date.now() - fix.t > 15000) note('No GPS signal. The aircraft shows your last position.'); }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
    navigator.wakeLock?.request('screen').then(l => wake = l).catch(() => { });
  }
  function onFix(g) {
    const c = g.coords, n = { lat: c.latitude, lon: c.longitude, t: g.timestamp, acc: c.accuracy, alt: c.altitude == null ? null : c.altitude * 3.28084, gs: c.speed == null ? null : c.speed * 1.943844, trk: c.heading == null || isNaN(c.heading) ? null : c.heading };
    if (last && n.t > last.t && (n.gs == null || n.trk == null)) { const d = dist(last, n), h = (n.t - last.t) / HOUR; if (d * 1852 > Math.max(12, n.acc / 2)) { n.gs ??= d / h; n.trk ??= bearing(last, n); last = n; } else if (n.t - last.t < 8000 && fix) { n.gs ??= fix.gs; n.trk ??= fix.trk; } else { n.gs ??= 0; last = n; } } else last = n;
    if (n.trk == null && fix) n.trk = fix.trk; fix = n; note(n.acc > 500 ? `Position is only good to ${Math.round(n.acc / 1852 * 10) / 10} nm.` : '');
    const l = trail[trail.length - 1]; if (!l || Math.hypot(l[0] - n.lon, l[1] - n.lat) > .0008) { trail.push([n.lon, n.lat]); if (trail.length > 4000) trail.shift(); } place();
  }
  function place() {
    if (!map || !fix) return; const mv = fix.gs > 3 && fix.trk != null, p = [fix.lon, fix.lat]; map.getSource('own').setData(fc([dot(p, { i: mv ? 'own' : 'here', b: mv ? fix.trk : 0 })])); map.getSource('trail').setData(fc(trail.length > 1 ? [line(trail)] : []));
    const q = mv && fix.gs > 20 && along(fix, fix.trk, fix.gs / 12); map.getSource('ahead').setData(fc(q ? [line([p, [q.lon, q.lat]]), dot([q.lon, q.lat])] : []));      // five minutes ahead
    window.Extra?.moved(); if (follow) map.easeTo({ center: p, zoom: Math.max(map.getZoom(), place.done ? 0 : 9.5), bearing: up === 'track' && mv ? fix.trk : up === 'track' ? map.getBearing() : 0, padding: { top: up === 'track' && mv ? map.getContainer().clientHeight * .3 : 0, bottom: 0, left: 0, right: 0 }, duration: 600 }); place.done = true; hud();
  }
  function buttons() { $('bLoc').setAttribute('aria-pressed', follow); $('bUp').textContent = up === 'north' ? 'N up' : 'TRK up'; $('bUp').setAttribute('aria-label', up === 'north' ? 'North up. Tap for track up' : 'Track up. Tap for north up'); }

  // ---------- keep an area for flying without signal ----------
  async function save() {
    const b = map.getBounds(), S = [], tx = (lo, z) => Math.floor((lo + 180) / 360 * 2 ** z), ty = (la, z) => Math.floor((1 - Math.asinh(Math.tan(la * R)) / Math.PI) / 2 * 2 ** z), out = $('saved'), t = await (await fetch('https://tiles.openfreemap.org/planet')).json();
    const each = (z, f) => { for (let x = tx(b.getWest(), z); x <= tx(b.getEast(), z); x++) for (let y = ty(b.getNorth(), z); y <= ty(b.getSouth(), z); y++) S.push(f.replace('{z}', z).replace('{x}', x).replace('{y}', y)); };
    for (let z = 5; z <= 11; z++) { if (set.view === 'vector') each(z, t.tiles[0]); else for (const k of ['ofm', 'ofmbase']) each(z, map.getStyle().sources[k].tiles[0]); } if (set.view === 'vector' && set.relief) for (let z = 5; z <= 10; z++) each(z, map.getStyle().sources.dem.tiles[0]);
    if (S.length > 1500) { out.textContent = `This view needs ${ftxt(S.length)} map pieces. Zoom in until your flight just fits, then try again.`; return; }
    let n = 0, bad = 0; const job = async () => { while (S.length) { const u = S.pop(); try { const r = await fetch(u); if (!r.ok && r.status !== 404) bad++; } catch { bad++; } out.textContent = `Saving… ${Math.round(100 * ++n / (n + S.length))} %`; } }; await Promise.all(Array.from({ length: 6 }, job));
    out.textContent = !navigator.serviceWorker?.controller ? 'This browser did not keep the map. Reload the app and try again.' : bad ? `${bad} pieces did not load. Try again with a better signal.` : 'Saved. This area now opens without signal.';
  }

  async function init() {
    note('Loading the chart…');
    const css = el('link'); css.rel = 'stylesheet'; css.href = 'maplibre-gl.css'; document.head.append(css);
    const lib = new Promise((k, x) => { const s = el('script'); s.src = 'maplibre-gl.js'; s.onload = k; s.onerror = () => x(Error('The map could not be loaded. Try again with signal.')); document.head.append(s); });
    const data = fetch('chart.json').then(r => { if (!r.ok) throw Error('The chart could not be loaded.'); return r.json(); }); const base = fetch('https://tiles.openfreemap.org/planet').then(r => r.json()).then(j => osmTiles = j.tiles[0]).catch(() => { });
    [, chart] = await Promise.all([lib, data, base]); boxes();
    // base map pieces are fetched by the page, not by the map's worker, so that saved ones are found without signal
    maplibregl.addProtocol('keep', async (q, stop) => { const r = await fetch(q.url.replace('keep:', 'https:'), { signal: stop.signal }); if (!r.ok) throw Error('tile ' + r.status); return { data: await r.arrayBuffer() }; });
    const v = store.get('mapview'); map = new maplibregl.Map({ container: 'mapc', style: style(), attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false, maxZoom: 14, minZoom: 4, ...(v ? { center: v.c, zoom: v.z } : { bounds: [[-5.2, 42.2], [8.3, 51.2]] }) });
    map.touchZoomRotate.disableRotation(); map.addControl(new maplibregl.ScaleControl({ unit: 'nautical', maxWidth: 110 }), 'bottom-left'); map.on('error', e => console.warn(e.error?.message || e)); await new Promise(k => map.once('style.load', k)); icons(); apply(); note(''); window.Extra?.ready({ map, chart, icon, el, note, mag, varAt, close, ftxt, get fix() { return fix; }, set, show: f => { const b = $('shin'); b.replaceChildren(); f(b); $('sheet').hidden = false; $('layers').hidden = true; b.scrollTop = 0; } });
    map.on('click', sheet); map.on('dragstart', () => { follow = false; buttons(); }); map.on('moveend', () => { const c = map.getCenter(); store.set('mapview', { c: [c.lng, c.lat], z: map.getZoom() }); });
    const old = Date.now() > Date.parse(chart.end) + 864e5; $('cyc').textContent = `Chart cycle ${chart.cycle}, valid ${new Date(chart.start).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })} to ${new Date(Date.parse(chart.end) - 864e5).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}.`; if (old) { $('cyc').textContent += ' OUT OF DATE: open the app with signal to update.'; $('cyc').className = 'bad'; note('This chart is out of date.'); }
  }

  $('bLoc').onclick = () => { follow = true; buttons(); start(); place(); };
  $('bUp').onclick = () => { up = set.up = up === 'north' ? 'track' : 'north'; store.set('map', set); follow = true; buttons(); if (fix) place(); else map?.easeTo({ bearing: 0 }); };
  $('bLay').onclick = () => { const h = $('layers').hidden; close(); $('layers').hidden = !h; $('saved').textContent = ''; };
  document.querySelectorAll('#map .x').forEach(b => b.onclick = close); $('tgtc').onclick = () => { direct = null; drawRoute(); }; $('strip').onclick = () => { if (fix) sheet({ point: map.project([fix.lon, fix.lat]), lngLat: { lng: fix.lon, lat: fix.lat } }); };
  $('sView').value = set.view; $('sMax').value = set.max; $('sAct').checked = set.act; $('sRel').checked = set.relief;
  $('sView').onchange = e => { set.view = e.target.value; apply(); }; $('sMax').onchange = e => { set.max = +e.target.value; apply(); hud(); }; $('sAct').onchange = e => { set.act = e.target.checked; apply(); }; $('sRel').onchange = e => { set.relief = e.target.checked; apply(); };
  $('bSave').onclick = () => save().catch(() => { $('saved').textContent = 'Saving needs a signal. Try again later.'; });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && opened && !$('map').hidden) { navigator.wakeLock?.request('screen').then(l => wake = l).catch(() => { }); } });
  buttons();

  return {
    async open() {
      $('map').hidden = false; opened = true; try { await (ready ??= init()); } catch (e) { ready = null; console.error(e); return note(e.message); }
      map.resize(); window.Extra?.open(); await apReady; drawRoute(); if (!$('map').hidden) start(); if (!fix && !store.get('mapview')) { const c = map.getSource('route'); const w = legs(); if (w.length) { const b = new maplibregl.LngLatBounds(); w.forEach(p => b.extend([p.lon, p.lat])); map.fitBounds(b, { padding: 60, duration: 0 }); } }
    },
    close() { $('map').hidden = true; close(); window.Extra?.close(); if (watch != null) { navigator.geolocation.clearWatch(watch); watch = null; } wake?.release().catch(() => { }); wake = null; },
    get map() { return map; }, onFix, spaces: p => spaces(p), get chart() { return chart; }
  };
})();
