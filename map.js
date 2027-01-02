'use strict';
// Moving map: open flightmaps vector chart over an OpenStreetMap base, with the phone's GPS.
// Uses $, R, HOUR, dist, bearing, along, clamp, lerp, pad, ftxt, findAp, store, zulu, setTab from app.js.
const Map_ = (() => {
  let map, chart, ready, watch = null, fix = null, last = null, trail = [], follow = true, up = 'north', direct = null, wake = null, opened = false, hold = false, osmTiles = 'https://tiles.openfreemap.org/planet/any/{z}/{x}/{y}.pbf';
  const BIG = 9e4, OFMT = 'https://nwy-tiles-api.prod.newaydata.com/tiles/{z}/{x}/{y}', FONT = ['Noto Sans Bold'], REG = ['Noto Sans Regular'];
  const set = Object.assign({ view: 'vector', max: 11500, act: true, relief: true, up: 'north', strip: true, obs: true, sock: true, circ: true, off: null, hide: [] }, store.get('map')); up = set.up; set.off ??= set.act ? [] : ['glider', 'nra'];      // off: kinds of airspace not drawn; hide: single zones not drawn
  const fc = f => ({ type: 'FeatureCollection', features: f }), line = (c, p = {}) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: c }, properties: p }), dot = (c, p = {}) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: c }, properties: p });
  const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const note = t => { $('mapmsg').textContent = t || ''; $('mapmsg').hidden = !t; };

  // airspace groups: [name, line colour, width, dash, [fill colour, opacity] or [pattern for small zones], colour of the soft inner band, words for the list]. Every zone carries its group in "g".
  const NAVY = '#1d2b78', DOTS = [0, 1.7], SMALL = 60;      // DOTS: round ends make a chain of dots. SMALL, in square miles: bigger zones are striped along the edge only
  const groupOf = p => { const t = p.t, c = p.c || ''; if (t === 'NRA') return 'nra'; if (t === 'SIV') return 'siv'; if (/^(GLDR|HPGLDR|PARA|LFA|HTZ|ACT)$/.test(t)) return 'glider'; if (t === 'CTR' && /^[ABCD]$/.test(c)) return 'ctr'; if (/^(TMA|CTA|CTR)$/.test(t)) return c === 'A' ? 'a' : /[BC]/.test(c) ? 'c' : c === 'D' ? 'd' : 'e'; if (t === 'TMZ') return 'tmz'; if (/^(RMZ|ATZ)$/.test(t)) return 'mz'; return t === 'R' ? 'r' : t === 'P' ? 'p' : 'danger'; };
  const ASP = [
    ['nra', '#2e7d32', 1.2, [1, 2], ['#2e7d32', .04], null, 'Nature reserves'], ['siv', '#1f8a3a', 3, [0, 4], null, null, 'Flight information'],
    ['glider', '#4a6c9e', 1.3, null, ['#4a6c9e', .04], null, 'Gliding, parachutes, models'], ['e', '#14602a', 1.4, null, null, '#58b56a', 'Class E'],
    ['d', '#2443a8', 1.6, null, null, '#5a78e0', 'Class D'], ['c', '#5b2a9c', 1.8, null, null, '#8a43b8', 'Class B, C'], ['a', '#a3125f', 1.8, null, null, '#dc4a96', 'Class A'],
    ['tmz', '#f08c8c', 6, DOTS, null, null, 'TMZ'], ['mz', '#2f6fd0', 1.8, [3, 2], ['#2f6fd0', .05], null, 'RMZ, ATZ'],
    ['danger', '#b8481c', 1.2, [4, 2], ['hatD'], null, 'Danger, military'], ['r', '#c21f2e', 1.2, null, ['hatR'], null, 'Restricted'],
    ['ctr', NAVY, 2.4, [5, 2], ['#ff5a5a', .2], '#7446c0', 'CTR'], ['p', '#c21f2e', 2.4, null, ['#c21f2e', .3], null, 'Prohibited'],
  ];

  // small symbols drawn once: airfields, reporting points, navaids, activities, own aircraft
  function icon(n, w, f) { const s = 2, c = document.createElement('canvas'); c.width = c.height = w * s; const x = c.getContext('2d'); x.scale(s, s); x.translate(w / 2, w / 2); x.lineJoin = 'round'; f(x); map.addImage(n, x.getImageData(0, 0, w * s, w * s), { pixelRatio: s }); }
  function icons() {
    const ring = (x, r, col, w = 2) => { x.beginPath(); x.arc(0, 0, r, 0, 7); x.fillStyle = '#fff'; x.fill(); x.lineWidth = w; x.strokeStyle = col; x.stroke(); }, INK = '#2b3350', GRN = '#1d7a45';
    for (const [k, col] of [['t', INK], ['', GRN]]) {      // t: with a tower
      icon('ad1' + k, 22, x => { ring(x, 7, col); x.fillStyle = col; x.fillRect(-1.8, -10.5, 3.6, 21); });
      icon('ad0' + k, 22, x => { ring(x, 7, col); x.fillStyle = '#fff'; x.strokeStyle = col; x.lineWidth = 1.2; x.fillRect(-1.8, -9.5, 3.6, 19); x.strokeRect(-1.8, -9.5, 3.6, 19); });
    }
    icon('ul', 14, x => { ring(x, 4.5, GRN, 1.5); }); icon('tick', 20, x => { x.lineCap = 'round'; for (const [w, c] of [[5, '#111'], [2.4, '#fff']]) { x.beginPath(); x.moveTo(-7, 0); x.lineTo(7, 0); x.lineWidth = w; x.strokeStyle = c; x.stroke(); } });
    for (const [n, c, a] of [['hatR', '#d0202f', .5], ['hatD', '#c8602a', .3]]) icon(n, 8, x => { x.globalAlpha = a; x.strokeStyle = c; x.lineWidth = 1; x.beginPath(); for (const o of [-8, 0, 8]) { x.moveTo(-4 + o - 1, 5); x.lineTo(4 + o + 1, -5); } x.stroke(); });
    icon('heli', 16, x => { ring(x, 6, INK, 1.5); x.fillStyle = INK; x.font = '700 9px system-ui'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('H', 0, .5); });
    for (const k of [0, 1]) icon('rp' + k, 18, x => { const c = k ? NAVY : '#7d86a8'; ring(x, 7, c, 1.6); x.beginPath(); x.moveTo(-2.8, -2.8); x.lineTo(0, 3.2); x.lineTo(2.8, -2.8); x.lineWidth = 1.5; x.strokeStyle = c; x.stroke(); });      // circled V, as on paper charts
    for (const [s, c] of [['', '#3b3f86'], ['R', '#d0102a']]) {      // R: close to your height, or above it
      icon('wt' + s, 26, x => { x.translate(0, -3); for (const [w, k] of [[4, '#ffffffd0'], [1.5, c]]) { x.lineWidth = w; x.strokeStyle = k; x.lineCap = 'round'; x.beginPath(); x.moveTo(0, 0); x.lineTo(0, 13); for (const a of [-1.35, .75, 2.85]) { x.moveTo(0, 0); x.lineTo(8 * Math.cos(a), 8 * Math.sin(a)); } x.stroke(); } });
      icon('mast' + s, 24, x => { for (const [w, k] of [[4, '#ffffffd0'], [1.5, c]]) { x.lineWidth = w; x.strokeStyle = k; x.lineCap = 'round'; x.beginPath(); x.moveTo(-4, 10); x.lineTo(0, -9); x.lineTo(4, 10); x.moveTo(-2.4, 3); x.lineTo(2.4, 3); x.stroke(); } x.beginPath(); x.arc(0, -9, 1.8, 0, 7); x.fillStyle = c; x.fill(); });
    }
    icon('chute', 22, x => { x.beginPath(); x.arc(0, -1, 8, Math.PI, 0); x.closePath(); x.fillStyle = '#fff'; x.fill(); x.lineWidth = 1.4; x.strokeStyle = '#35588c'; x.stroke(); x.beginPath(); x.arc(0, -1, 8, Math.PI * 1.3, Math.PI * 1.7); x.lineTo(0, -1); x.closePath(); x.fillStyle = '#35588c'; x.fill(); x.beginPath(); for (const a of [-8, -3, 3, 8]) { x.moveTo(a, -1); x.lineTo(0, 9); } x.lineWidth = 1; x.stroke(); });
    icon('rose', 104, x => { x.strokeStyle = '#6a6cb0'; x.fillStyle = '#6a6cb0'; x.lineWidth = 1; x.beginPath(); x.arc(0, 0, 46, 0, 7); x.stroke(); for (let a = 0; a < 360; a += 10) { x.save(); x.rotate(a * R); x.beginPath(); x.moveTo(0, -46); x.lineTo(0, a % 30 ? -42 : -38); x.stroke(); if (a % 90 === 0) { x.beginPath(); x.moveTo(-3.500, -38); x.lineTo(3.500, -38); x.lineTo(0, -46); x.closePath(); x.fill(); } x.restore(); } });
    icon('VOR', 18, x => { x.beginPath(); for (let i = 0; i < 6; i++) x.lineTo(7 * Math.cos(i * Math.PI / 3), 7 * Math.sin(i * Math.PI / 3)); x.closePath(); x.fillStyle = '#fff'; x.fill(); x.lineWidth = 1.6; x.strokeStyle = '#333'; x.stroke(); x.fillStyle = '#333'; x.beginPath(); x.arc(0, 0, 1.6, 0, 7); x.fill(); });
    icon('NDB', 16, x => { x.fillStyle = '#8e2a86'; for (const [r, n] of [[3.5, 8], [6, 14]]) for (let i = 0; i < n; i++) { x.beginPath(); x.arc(r * Math.cos(i / n * 6.283), r * Math.sin(i / n * 6.283), .8, 0, 7); x.fill(); } x.beginPath(); x.arc(0, 0, 1.5, 0, 7); x.fill(); });
    for (const [n, t] of [['Model aircraft', 'M'], ['Aerobatics', 'V'], ['Parachuting', 'P'], ['Gliding or winch', 'G'], ['Air activity', '•']]) icon(n, 16, x => { ring(x, 6, '#35588c', 1.3); x.fillStyle = '#35588c'; x.font = '700 9px system-ui'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(t, 0, .5); });
    icon('own', 44, x => { x.beginPath(); for (const [a, b] of [[0, -19], [2.6, -13], [2.8, -5], [19, 3], [19, 7], [2.6, 4], [1.8, 13], [7, 16.5], [7, 19], [0, 17.5]]) x.lineTo(a, b); for (const [a, b] of [[-7, 19], [-7, 16.5], [-1.8, 13], [-2.6, 4], [-19, 7], [-19, 3], [-2.8, -5], [-2.6, -13]]) x.lineTo(a, b); x.closePath(); x.lineWidth = 3.6; x.strokeStyle = '#111'; x.stroke(); x.fillStyle = '#ffe000'; x.fill(); });
    icon('chev', 22, x => { x.beginPath(); x.moveTo(-3, -8); x.lineTo(5, 0); x.lineTo(-3, 8); x.lineWidth = 2.6; x.strokeStyle = '#6b005c'; x.stroke(); });
    icon('here', 28, x => { x.beginPath(); x.arc(0, 0, 9, 0, 7); x.fillStyle = '#ffe000'; x.fill(); x.lineWidth = 3; x.strokeStyle = '#111'; x.stroke(); });
  }

  function slabs() {      // runways at their real size, with the numbers as the pilot reads them
    const F = []; for (const f of chart.rwy.features) {
      const [a, b] = f.geometry.coordinates.map(c => ({ lon: c[0], lat: c[1] })), g = bearing(a, b), h = (f.properties.w || 20) / 2 / 1852, p = f.properties.p, c = (o, s) => { const q = along(o, g + s * 90, h); return [q.lon, q.lat]; }, at = (o, q) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [o.lon, o.lat] }, properties: q }), [m, n] = (f.properties.d || '').split('/'), L = dist(a, b);
      F.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [[c(a, 1), c(b, 1), c(b, -1), c(a, -1), c(a, 1)]] }, properties: { p } }); if (m) F.push(at(a, { n: m, b: g })); if (n) F.push(at(b, { n, b: (g + 180) % 360 })); F.push(at(along(a, g, L * .27), { s: `${Math.round(L * 1852)} x ${Math.round(f.properties.w || 0) || '?'} m`, b: g < 180 ? g - 90 : g - 270 }));
    } return fc(F);
  }
  const towers = () => { const o = chart.obs || [], F = []; for (let i = 0; i < o.length; i += 5) F.push(dot([o[i], o[i + 1]], { t: o[i + 2], h: o[i + 3], k: o[i + 4] & 1, n: o[i + 4] >> 1, s: (Math.ceil(o[i + 2] / 100) / 10).toFixed(1) })); return fc(F); };      // obstacles, labelled in thousands of feet, rounded up
  function style() {
    const o = 'osm', L = [], add = (id, type, src, layer, paint, more = {}) => L.push({ id, type, source: src, ...(layer ? { 'source-layer': layer } : {}), paint, ...more });
    const w = (...z) => ['interpolate', ['exponential', 1.4], ['zoom'], ...z], cl = (...v) => ['match', ['get', 'class'], v, true, false];
    L.push({ id: 'land', type: 'background', paint: { 'background-color': '#f7f7f3' } });
    add('wood', 'fill', o, 'landcover', { 'fill-color': '#cfe2b2' }, { filter: cl('wood') }); add('ice', 'fill', o, 'landcover', { 'fill-color': '#fff' }, { filter: cl('ice') });
    add('town', 'fill', o, 'landuse', { 'fill-color': '#f6cf9c', 'fill-opacity': .8 }, { filter: cl('residential', 'commercial', 'industrial', 'retail') });
    add('shade', 'hillshade', 'dem', null, { 'hillshade-exaggeration': .36, 'hillshade-shadow-color': '#59606b', 'hillshade-highlight-color': '#ffffff', 'hillshade-accent-color': '#8b929c' });
    add('water', 'fill', o, 'water', { 'fill-color': '#a8d2f7' }); add('river', 'line', o, 'waterway', { 'line-color': '#7fc0ee', 'line-width': w(6, .6, 12, 2.4) }, { filter: cl('river', 'canal') });
    add('rail', 'line', o, 'transportation', { 'line-color': '#9a9a9a', 'line-width': .8, 'line-dasharray': [4, 2] }, { minzoom: 8, filter: cl('rail') });
    add('road', 'line', o, 'transportation', { 'line-color': '#d8ccbb', 'line-width': w(7, .5, 12, 2) }, { minzoom: 8, filter: cl('primary', 'trunk', 'secondary') });
    add('mway0', 'line', o, 'transportation', { 'line-color': '#a08a76', 'line-width': w(5, .7, 12, 4.4) }, { filter: cl('motorway') }); add('mway', 'line', o, 'transportation', { 'line-color': '#fbe7c6', 'line-width': w(5, .2, 12, 2.6) }, { minzoom: 8, filter: cl('motorway') });
    const OH = 'osmhi', aw = (...v) => ['match', ['get', 'class'], v, true, false]; add('built', 'fill', OH, 'building', { 'fill-color': '#b9b2a6', 'fill-outline-color': '#8f877a' }, { minzoom: 13 }); add('apron', 'fill', OH, 'aeroway', { 'fill-color': '#cfd3d6' }, { minzoom: 11.5, filter: ['all', ['==', ['geometry-type'], 'Polygon'], aw('apron', 'helipad')] });
    add('taxi', 'line', OH, 'aeroway', { 'line-color': '#8c959c', 'line-width': w(11, .8, 14, 7) }, { minzoom: 11.5, filter: ['all', ['==', ['geometry-type'], 'LineString'], aw('taxiway')] }); add('taxi1', 'line', OH, 'aeroway', { 'line-color': '#f2c400', 'line-width': w(12, .4, 14, 1.2) }, { minzoom: 12.5, filter: ['all', ['==', ['geometry-type'], 'LineString'], aw('taxiway')] });
    add('border', 'line', o, 'boundary', { 'line-color': '#6b6b6b', 'line-width': 1.6, 'line-dasharray': [5, 2, 1, 2] }, { filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]] });
    const city = (id, f, a, z) => add(id, 'symbol', o, 'place', { 'text-color': '#7a4a2c', 'text-halo-color': '#fffd', 'text-halo-width': 1.3 }, { minzoom: z, filter: f, layout: { ...(id === 'city' ? {} : { 'text-variable-anchor': ['left', 'right', 'top', 'bottom'], 'text-radial-offset': .55 }), 'text-field': ['coalesce', ['get', 'name:latin'], ['get', 'name']], 'text-font': REG, 'text-size': a } });
    add('tdot', 'circle', o, 'place', { 'circle-radius': w(8, 2.4, 12, 4.5), 'circle-color': '#ffe600', 'circle-stroke-color': '#7a6a1c', 'circle-stroke-width': .8 }, { minzoom: 8, filter: ['step', ['zoom'], cl('town'), 10.5, cl('town', 'village')] });
    city('village', cl('village'), 11, 10.5); city('towns', cl('town'), 12, 8); city('city', cl('city'), w(5, 11, 10, 16), 4.5);
    const V = [];     // aeronautical layers, hidden when the ready-made chart is shown
    const aero = (...a) => { add(...a); V.push(a[0]); };
    for (const [id, col, wd, dash, fill, band] of ASP) {
      const minzoom = ['ctr', 'a', 'c', 'd', 'p'].includes(id) ? 4 : 6.6, dots = dash?.[0] === 0, stripes = fill && !fill[1];      // the whole-country view stays readable
      if (fill) aero('f-' + id, 'fill', 'asp', null, stripes ? { 'fill-pattern': fill[0] } : { 'fill-color': fill[0], 'fill-opacity': fill[1] }, { minzoom, filter: sieve(id, 'f') });
      if (band || stripes) aero('b-' + id, 'line', 'asp', null, { ...(stripes ? { 'line-pattern': fill[0], 'line-opacity': .9 } : { 'line-color': band, 'line-opacity': .3 }), 'line-width': w(6, 1, 9, stripes ? 5 : 6, 11, stripes ? 8 : 11), 'line-offset': w(6, .5, 9, stripes ? 2.5 : 3, 11, stripes ? 4 : 5.5) }, { minzoom, filter: sieve(id, 'b') });
      aero('l-' + id, 'line', 'asp', null, { 'line-color': col, 'line-width': w(5, wd * .45, 9, wd, 12, wd * 1.4), ...(id === 'tmz' ? { 'line-offset': w(6, 1, 9, 3, 12, 4), 'line-opacity': .8 } : {}), ...(dash ? { 'line-dasharray': dash } : {}) }, { minzoom, filter: sieve(id, 'l'), ...(dots ? { layout: { 'line-cap': 'round' } } : {}) });
    }
    aero('act', 'symbol', 'act', null, {}, { minzoom: 9, layout: { 'icon-image': ['get', 'k'], 'icon-size': .9 } });
    const RS = { minzoom: 10, maxzoom: 12.5, layout: { 'line-sort-key': ['get', 'p'] } }; aero('rwy0', 'line', 'rwy', null, { 'line-color': '#fff', 'line-width': w(10, 3.6, 12.5, 6) }, RS); aero('rwy', 'line', 'rwy', null, { 'line-color': ['case', ['==', ['get', 'p'], 1], '#2b3350', '#6fae3c'], 'line-width': w(10, 2, 12.5, 3.6) }, RS);
    const RZ = { minzoom: 12.5 }, dark = ['==', ['get', 'p'], 1]; aero('rwp', 'fill', 'rwp', null, { 'fill-color': ['case', dark, '#4b5361', '#6fae3c'] }, { ...RZ, filter: ['==', ['geometry-type'], 'Polygon'] }); aero('rwl', 'line', 'rwp', null, { 'line-color': '#fff6a8', 'line-width': 1.4 }, { ...RZ, filter: ['==', ['geometry-type'], 'Polygon'] });
    for (const [id, k, z, s, a] of [['rwn', 'n', 12.8, [13, 11, 16, 22], 'bottom'], ['rws', 's', 14, [14, 10, 16, 14], 'center']]) aero(id, 'symbol', 'rwp', null, { 'text-color': '#fff', 'text-halo-color': '#0008', 'text-halo-width': 1 }, { minzoom: z, filter: ['has', k], layout: { 'text-field': ['get', k], 'text-font': FONT, 'text-size': w(...s), 'text-anchor': a, 'text-rotate': ['get', 'b'], 'text-rotation-alignment': 'map', 'text-allow-overlap': true, 'text-ignore-placement': true } });
    for (const [id, col] of ASP) aero('t-' + id, 'symbol', 'asp', null, { 'text-color': id === 'tmz' ? '#b5383f' : col, 'text-halo-color': '#fff', 'text-halo-width': 1.6 }, { minzoom: id === 'nra' || id === 'glider' ? 9.5 : id === 'siv' ? 7.6 : 8, filter: sieve(id, 't'),
      layout: { 'symbol-placement': 'line', 'symbol-spacing': 320, 'text-font': FONT, 'text-size': 10.5, 'text-offset': [0, 1], 'text-field': id === 'siv' ? ['coalesce', ['get', 'q'], ['get', 'n']] : ['concat', ['get', 'n'], ['case', ['has', 'c'], ['concat', '  ', ['get', 'c']], ''], '  ', ['get', 's'], ['case', ['has', 'also'], ['concat', ', ', ['get', 'also']], '']] } });
    add('taxin', 'symbol', 'osmhi', 'aeroway', { 'text-color': '#111', 'text-halo-color': '#ffe25c', 'text-halo-width': 2.5 }, { minzoom: 13, filter: ['all', ['match', ['get', 'class'], ['taxiway'], true, false], ['has', 'ref']], layout: { 'symbol-placement': 'line', 'text-field': ['get', 'ref'], 'text-font': FONT, 'text-size': 11, 'text-rotation-alignment': 'viewport' } });
    add('hlf', 'fill', 'hl', null, { 'fill-color': '#ffe000', 'fill-opacity': .22 }, { filter: ['==', ['geometry-type'], 'Polygon'] }); add('hl0', 'line', 'hl', null, { 'line-color': '#111', 'line-width': 6 }); add('hl', 'line', 'hl', null, { 'line-color': '#ffe000', 'line-width': 3.4 }); add('hlp', 'circle', 'hl', null, { 'circle-radius': 5, 'circle-color': '#ffe000', 'circle-stroke-color': '#111', 'circle-stroke-width': 2 }, { filter: ['==', ['geometry-type'], 'Point'] });
    const twr = ['in', 'TWR', ['coalesce', ['get', 'f'], '']], lab = { 'text-color': ['case', twr, '#6a2f9c', '#1d7a45'], 'text-halo-color': '#fff', 'text-halo-width': 1.6 }, big = ['==', ['get', 'k'], 'AD'];
    aero('obs', 'symbol', 'obs', null, { 'text-color': '#3b3f86', 'text-halo-color': '#fff', 'text-halo-width': 1.5 }, { minzoom: 8, layout: { 'icon-image': tall(null), 'icon-size': w(8, .6, 10.5, .95), 'icon-anchor': 'bottom', 'icon-allow-overlap': ['step', ['zoom'], false, 10, true], 'icon-padding': 0, 'symbol-sort-key': ['-', 0, ['get', 't']], 'text-field': ['step', ['zoom'], ['get', 's'], 11, ['concat', ['to-string', ['get', 't']], ' ft']], 'text-font': REG, 'text-size': w(8, 9, 11, 11), 'text-anchor': 'top', 'text-offset': [0, .05], 'text-padding': 1, 'text-optional': true } });
    aero('vrose', 'symbol', 'nav', null, { 'icon-opacity': .6 }, { minzoom: 8, filter: ['==', ['get', 'k'], 'VOR'], layout: { 'icon-image': 'rose', 'icon-rotate': ['coalesce', ['get', 'v'], 0], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true } });
    aero('nav', 'symbol', 'nav', null, { 'text-color': '#333', 'text-halo-color': '#fff', 'text-halo-width': 1.5 }, { minzoom: 7.5, layout: { 'icon-image': ['get', 'k'], 'icon-allow-overlap': true, 'text-field': ['step', ['zoom'], '', 8.5, ['concat', ['get', 'c'], ' ', ['get', 'f']]], 'text-font': FONT, 'text-size': 10, 'text-anchor': 'left', 'text-offset': [1, 0], 'text-optional': true } });
    aero('pts', 'symbol', 'pts', null, { 'text-color': '#7a3fa0', 'text-halo-color': '#fff', 'text-halo-width': 1.5 }, { minzoom: 8.8, layout: { 'icon-image': ['concat', 'rp', ['get', 'k']], 'icon-size': w(8.8, .8, 10.5, 1), 'icon-allow-overlap': true, 'text-field': ['step', ['zoom'], '', 9, ['get', 'l']], 'text-font': FONT, 'text-size': 11, 'text-anchor': 'top', 'text-offset': [0, .7], 'text-optional': true } });
    aero('ul', 'symbol', 'ad', null, lab, { minzoom: 8.5, filter: ['!', big], layout: { 'icon-image': ['match', ['get', 'k'], ['AH', 'HP'], 'heli', 'ul'], 'icon-allow-overlap': true, 'text-field': ['step', ['zoom'], '', 10, ['get', 'n']], 'text-font': REG, 'text-size': 10, 'text-anchor': 'top', 'text-offset': [0, .6], 'text-optional': true } });
    const info = ['concat', ['case', ['has', 'i'], '', ['concat', ['get', 'c'], ' ']], ['get', 'n'], '\n', ['case', ['has', 'e'], ['concat', ['to-string', ['get', 'e']], ' ft'], ''], ['case', ['has', 'f1'], ['concat', '  ', ['get', 'f1']], '']], real = (a, b) => [11, ['case', ['==', ['get', 'rw'], 2], a, b], 12, ['case', ['has', 'rw'], a, b]];      // close in, the drawn runways replace the symbol and the name stands below them. Whole zoom levels: names are only laid out again there
    for (const [id, z] of [['adn2', 11], ['adn1', 12]]) aero(id, 'symbol', 'adn', null, lab, { minzoom: z, filter: ['==', ['get', 'rw'], +id[3]], layout: { 'text-field': info, 'text-font': FONT, 'text-size': 11, 'text-anchor': 'top', 'text-offset': [0, .4], 'text-allow-overlap': true } });
    aero('chute', 'symbol', 'ad', null, {}, { minzoom: 8, maxzoom: 12, filter: ['has', 'pj'], layout: { 'icon-image': 'chute', 'icon-offset': [0, -19], 'icon-size': .85, 'icon-allow-overlap': true, 'icon-ignore-placement': true } });
    aero('ad', 'symbol', 'ad', null, { ...lab, 'icon-opacity': ['step', ['zoom'], 1, ...real(0, 1)] }, { minzoom: 5.5, filter: big, layout: { 'icon-image': ['concat', 'ad', ['get', 'p'], ['case', twr, 't', '']], 'icon-rotate': ['coalesce', ['get', 'b'], 0], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': ['step', ['zoom'], false, 7.5, true], 'icon-size': w(6, .55, 9, 1), 'symbol-sort-key': ['-', 0, ['get', 'l']], 'text-font': FONT, 'text-size': 11, 'text-variable-anchor': ['top', 'bottom', 'left', 'right'], 'text-radial-offset': .95, 'text-allow-overlap': ['step', ['zoom'], false, 9, true], 'text-optional': true,
      'text-field': ['step', ['zoom'], '', 7.5, ['coalesce', ['get', 'i'], ['get', 'c']], 9, ['case', ['has', 'i'], ['get', 'i'], ['concat', ['get', 'c'], '\n', ['get', 'n']]], 10, info, ...real('', info)] } });
    add('route0', 'line', 'route', null, { 'line-color': '#6b005c', 'line-width': w(5, 5, 9, 9), 'line-opacity': .8 }); add('route', 'line', 'route', null, { 'line-color': '#ff2ee6', 'line-width': w(5, 3.6, 9, 7) });
    add('routev', 'symbol', 'route', null, {}, { layout: { 'symbol-placement': 'line', 'symbol-spacing': 130, 'icon-image': 'chev', 'icon-allow-overlap': true, 'icon-ignore-placement': true } });
    add('wpc', 'circle', 'wpts', null, { 'circle-radius': w(5, 3, 9, 5), 'circle-color': '#fff', 'circle-stroke-color': '#6b005c', 'circle-stroke-width': 2.2 });
    add('wpt', 'symbol', 'wpts', null, { 'text-color': '#6b005c', 'text-halo-color': '#fff', 'text-halo-width': 2 }, { filter: ['==', ['get', 'f'], 1], layout: { 'text-field': ['get', 'n'], 'text-font': FONT, 'text-size': 12, 'text-anchor': 'top', 'text-offset': [0, .9], 'text-max-width': 8 } });
    const TL = { layout: { 'line-cap': 'round', 'line-join': 'round' } }; add('trail0', 'line', 'trail', null, { 'line-color': '#111', 'line-width': 5 }, TL); add('trail', 'line', 'trail', null, { 'line-color': '#ff9a1f', 'line-width': 2.8 }, TL); add('ahead0', 'line', 'ahead', null, { 'line-color': '#111', 'line-width': 5 }, { layout: { 'line-cap': 'round' } }); add('ahead', 'line', 'ahead', null, { 'line-color': '#fff', 'line-width': 2.6 }, { layout: { 'line-cap': 'round' } });
    add('ahead5', 'symbol', 'ahead', null, { 'text-color': '#111', 'text-halo-color': '#fff', 'text-halo-width': 1.8 }, { filter: ['==', ['geometry-type'], 'Point'], layout: { 'icon-image': 'tick', 'icon-rotate': ['get', 'b'], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'text-field': ['concat', ['get', 'm'], ' min'], 'text-font': FONT, 'text-size': 11, 'text-anchor': 'left', 'text-offset': [1, 0], 'text-optional': true } });
    add('own', 'symbol', 'own', null, {}, { layout: { 'icon-image': ['get', 'i'], 'icon-rotate': ['get', 'b'], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true } });
    const at = L.findIndex(l => l.id === V[0]), ras = (id, k, x) => L.splice(at, 0, { id, type: 'raster', source: id, layout: { visibility: 'none' }, paint: { 'raster-fade-duration': 0 } });
    ras('sat'); ras('ofm'); ras('ofmbase'); style.aero = V;
    const gj = (d, m) => ({ type: 'geojson', data: d, ...m }), E = fc([]), cy = chart.cycle, ra = (k, x) => ({ type: 'raster', tiles: [`${OFMT}.${x}?path=${cy}/${k}/latest`], tileSize: 256, minzoom: 5, maxzoom: 11 });
    return { version: 8, glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf', layers: L, sources: {
      osm: { type: 'vector', tiles: [osmTiles.replace('https:', 'keep:')], maxzoom: 11 }, osmhi: { type: 'vector', tiles: [osmTiles.replace('https:', 'keep:')], minzoom: 11, maxzoom: 14 }, dem: { type: 'raster-dem', tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'], encoding: 'terrarium', tileSize: 256, maxzoom: 10 },
      ofmbase: ra('base', 'jpg'), ofm: ra('aero', 'png'), asp: gj(chart.asp, { tolerance: .2 }), act: gj(chart.act), ad: gj(chart.ad), rwy: gj(chart.rwy), rwp: gj(slabs()), sat: { type: 'raster', tiles: ['https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&FORMAT=image/jpeg'], tileSize: 256, minzoom: 11, maxzoom: 19, bounds: [-5.5, 41.2, 9.8, 51.2] }, pts: gj(chart.pts), obs: gj(towers()), adn: gj(fc(chart.adn)), nav: gj(chart.nav), hl: gj(E), route: gj(E), wpts: gj(E), trail: gj(E), ahead: gj(E), own: gj(E) } };
  }

  const tall = z => { const k = s => ['case', ['==', ['get', 'k'], 1], 'wt' + s, 'mast' + s]; return z == null ? k('') : ['case', ['>', ['get', 't'], z], k('R'), k('')]; };
  function obstacles(alt) {      // red within 500 ft below your height, or above it; only when really in the air
    const z = alt == null ? null : Math.round(alt / 100) * 100 - 500; if (!map || obstacles.z === z) return; obstacles.z = z; map.setLayoutProperty('obs', 'icon-image', tall(z));
  }

  // ---------- what to show ----------
  // The zones to draw: kind ticked, not hidden one by one, starting below the chosen height. A restricted zone with the same shape and heights as a TMA or CTR is drawn once, with it.
  const keyOf = p => p.n + '|' + p.s, planned = () => legs().length > 1 && parseAlt($('alt').value)?.ft || 3000,      // the level of the trip, if there is one
    roof = () => set.max || Math.ceil((Math.max(fix?.gs > 30 && fix.alt || 0, planned()) + 1500) / 500) * 500;
  const shown = p => !set.off.includes(p.g) && !set.hide.includes(keyOf(p)) && p.lf < roof() && !(p.tw && !set.off.includes(p.tw));
  function sieve(id, k) {
    const f = ['all', ['==', ['get', 'g'], id], ['<', ['get', 'lf'], roof()]], bad = set.hide.length ? chart.asp.features.filter(q => set.hide.includes(keyOf(q.properties))).map(q => q.properties.id) : []; if (bad.length) f.push(['!', ['in', ['get', 'id'], ['literal', bad]]]);
    if (id === 'r' || id === 'danger') { f.push(['any', ['!', ['has', 'tw']], ['in', ['get', 'tw'], ['literal', set.off]]]); if (k === 'f') f.push(['<', ['get', 'a'], SMALL]); if (k === 'b') f.push(['>=', ['get', 'a'], SMALL]); } return f;
  }
  function apply() {
    set.act = !set.off.includes('glider'); store.set('map', set); apply.roof = roof(); const vec = set.view === 'vector', vis = (l, v) => map.setLayoutProperty(l, 'visibility', v ? 'visible' : 'none');
    for (const l of style.aero) vis(l, vec); vis('act', vec && set.act); vis('obs', vec && set.obs); vis('ofm', !vec); vis('ofmbase', !vec); vis('shade', vec && set.relief);
    for (const [id] of ASP) for (const k of 'fblt') if (map.getLayer(`${k}-${id}`)) { map.setFilter(`${k}-${id}`, sieve(id, k)); vis(`${k}-${id}`, vec && !set.off.includes(id)); }
    const MAIN = ['p', 'ctr', 'r', 'danger', 'a', 'c', 'd'], gone = ASP.filter(a => MAIN.includes(a[0]) && set.off.includes(a[0])).map(a => a[6]), n = set.hide.length, b = $('xHide'); b.hidden = !vec || !n && !gone.length;      // always say when controlled or restricted airspace is off the map
    if (!b.hidden) { const a = el('button', '', 'Show again'); a.type = 'button'; a.onclick = () => { set.hide = []; set.off = set.off.filter(o => !MAIN.includes(o)); apply(); hud(); }; b.replaceChildren(el('span', '', `Hidden: ${[...(gone.length > 2 ? [gone.length + ' kinds'] : gone), ...(n ? [`${n} zone${n > 1 ? 's' : ''}`] : [])].join(', ')}. Warnings stay on.`), a); } $('bLay').classList.toggle('some', set.off.length > 0); ticks();
  }
  function ticks() {      // the list of kinds in the layers panel
    const box = $('kinds'); box.replaceChildren(...[...ASP].reverse().map(([id, col, , dash, fill, band, t]) => { const l = el('label', 'sw'), i = el('input'), k = el('i', 'kd'); i.type = 'checkbox'; i.checked = !set.off.includes(id); i.onchange = () => { set.off = i.checked ? set.off.filter(o => o !== id) : [...set.off, id]; apply(); hud(); }; k.style.borderColor = col; k.style.borderStyle = dash ? dash[0] === 0 ? 'dotted' : 'dashed' : 'solid'; k.style.background = fill ? fill[1] ? fill[0] + Math.round(Math.max(fill[1], .12) * 255).toString(16).padStart(2, '0') : `repeating-linear-gradient(135deg,${col}88 0 1.5px,#fff 1.5px 5px)` : (band || '#fff') + (band ? '44' : ''); l.append(i, k, t); return l; }));
    $('kindsNote').hidden = set.view === 'vector'; $('kAll').hidden = !set.off.length;
  }

  // ---------- route: the one typed in the Route tab, or a direct-to ----------
  const spot = s => { const a = pointOf(s), f = a && chart.ad.features.find(f => f.properties.c === a.c); return f ? { c: a.c, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] } : a; };      // the chart's own position first
  // "My location" as the start stays where you took off, so that points already passed are behind you
  let home = null; function start0() {
    if (!fix) return home; if (!(fix.gs > 30)) { if (home?.kept) store.set('home', null); return home = { lat: fix.lat, lon: fix.lon, c: 'Start' }; }
    if (!home) { const o = store.get('home'); home = o && Date.now() - o.t < 8 * HOUR ? { lat: o.lat, lon: o.lon, c: 'Start' } : { lat: fix.lat, lon: fix.lon, c: 'Start' }; } if (!home.kept) { home.kept = true; store.set('home', { lat: home.lat, lon: home.lon, t: Date.now() }); } return home;
  }
  const leave = () => { home = null; store.set('home', null); };
  function legs() {
    if (direct) return [direct.from, direct];
    const v = tripList(); if (home && !v.some(isMe)) leave(); if (!$('to').value.trim()) return [];
    const w = v.map(s => isMe(s) ? start0() : spot(s)).filter(Boolean); return w.length > 1 ? w : [];
  }
  // The chart drawn for this same trip, when it is still good: its clouds and its flight time are used on the map
  const tripWx = () => { const g = store.get('last3.route'), a = g && (g.air || g), w = legs(); if (!a?.cols || !a.wp || direct || w.length < 2 || a.wp.length !== w.length || a.wp.some((p, i) => (p.n === 'Me' ? 'Start' : p.n) !== w[i].c || p.n !== 'Me' && p.lat != null && dist(p, w[i]) > 1) || !g.sub.includes(` ${+$('tas').value} kt`) || Date.now() - g.made > 6 * HOUR || a.t1 < Date.now()) return null; return a; };
  function tripPill() {
    const w = legs(), b = $('trip'); drawRoute.wx = tripWx(); drawRoute.on = w.length > 1 && !direct; if (drawRoute.on) { const D = makePath(w).total, a = drawRoute.wx; b.replaceChildren(el('b', '', `${Math.round(D)} nm`), el('b', '', hm(a ? a.t1 - a.t0 : D / (+$('tas').value || 110) * HOUR)), el('small', '', a ? 'with wind' : 'no wind')); }
  }
  function drawRoute() {
    if (map) tripPill();
    if (!map) return; if (!set.max && apply.roof !== roof()) apply(); const w = legs(); paint(w); hud();
  }
  function paint(w) {      // the pink line and its points
    const P = []; for (let i = 1; i < w.length; i++) { const d = dist(w[i - 1], w[i]), n = Math.max(1, Math.round(d / 20)), b = bearing(w[i - 1], w[i]); for (let k = P.length ? 1 : 0; k <= n; k++) { const p = along(w[i - 1], b, d * k / n); P.push([p.lon, p.lat]); } }
    map.getSource('route').setData(fc(P.length ? [line(P)] : [])); map.getSource('wpts').setData(fc(w.length > 1 ? w.map(p => dot([p.lon, p.lat], { n: p.c, f: p.free ? 1 : 0 })) : []));
  }
  function target() {      // the end of the leg you are closest to
    const w = legs(); if (!fix || w.length < 2) return w.length && direct ? direct : null; let b = null, m = 1e9;
    for (let i = 1; i < w.length; i++) { const z = w[i], q = offLeg(fix, w[i - 1], z); if (q <= m + .01) { m = q; b = z; } } return b;
  }
  const varAt = p => { let v = 1.5, m = 150; for (const f of chart.ad.features) if (f.properties.v != null) { const d = dist(p, { lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }); if (d < m) { m = d; v = f.properties.v; } } return v; };
  const mag = (b, v) => pad((Math.round(b - v) + 359) % 360 + 1, 3) + '°';
  function hud() {
    const h = $('hud'); h.replaceChildren(); const cell = (k, v) => { const d = el('div'); d.append(el('span', '', k), el('b', '', v)); h.append(d); }, mv = fix && fix.gs > 3, v = fix ? varAt(fix) : 0, t = target(), d = t && fix && dist(fix, t), g = mv && fix.gs > 20 ? fix.gs : null; h.hidden = !fix;
    if (fix) { cell('GS kt', fix.gs != null ? Math.round(fix.gs) : '–'); if (t) { cell('DIST nm', d < 10 ? d.toFixed(1) : Math.round(d)); cell('ETA', g ? zulu(Date.now() + d / g * HOUR) : '–'); } cell('ALT ft', fix.alt != null ? ftxt(Math.round(fix.alt / 10) * 10) : '–'); }
    $('tgt').hidden = !t; if (t) { $('tgtx').replaceChildren(el('b', '', `Next: ${t.c}`), fix ? `${mag(bearing(fix, t), v)}M${g ? `, ${hm(d / g * HOUR)}` : ''}` : 'waiting for GPS'); $('tgtc').hidden = !direct; }
    compass(mv && fix.gs > 20 && fix.trk != null ? fix.trk - v : null, t && fix ? bearing(fix, t) - v : null);
    const s = $('strip'); hud.fly = !!fix && fix.gs > (hud.fly ? 20 : 30); $('trip').hidden = !drawRoute.on || hud.fly; if (!hud.fly || !set.strip) { s.hidden = true; return; }      // in flight only: on above 30 kt, off again below 20
    const all = spaces([fix.lon, fix.lat]), z = fix.alt ?? 0, gap = p => z < p.lf ? p.lf - z : z > p.uf ? z - p.uf + 1e5 : 0, A = all.filter(p => p.g !== 'siv' && p.g !== 'nra' && shown(p)).sort((a, b) => gap(a) - gap(b) || a.lf - b.lf), f = all.find(p => p.g === 'siv' && p.f && p.lf < z + 500 && p.uf > z), q = f && radioOf(f, fix), n = q ? q.split(' or ').length : 0;      // nearest to your height first
    s.hidden = false; s.replaceChildren(el('b', '', window.Fly?.place(fix) || 'At your position: '), A.length ? A.slice(0, 2).map(p => `${title(p)} ${p.s}`).join(' · ') + (A.length > 2 ? ` · ${A.length - 2} more` : '') : 'no airspace shown here below ' + ftxt(roof()) + ' ft', q ? ` · ${n > 2 ? q.replace(/ [\d.]+ or .*/, `, ${n} frequencies`) : q}` : '');
  }

  function compass(k, to) {      // the part of the rose ahead of you, with the way to your next point in pink
    const c = $('comp'); c.hidden = k == null; if (k == null) return; const O = 92, turn = a => (a - k + 540) % 360 - 180, at = (a, r) => { const q = turn(a) * R; return [(O + r * Math.sin(q)).toFixed(1), (O + 2 - r * Math.cos(q)).toFixed(1)]; }; let o = '';
    for (let a = 0; a < 360; a += 10) { if (Math.abs(turn(a)) > 74) continue; const [x1, y1] = at(a, 90), [x2, y2] = at(a, a % 30 ? 84 : 80); o += `<path d="M${x1} ${y1}L${x2} ${y2}" stroke="#fff" stroke-width="${a % 30 ? 1.2 : 2}"/>`; if (a % 30 === 0) { const [x, y] = at(a, 70), n = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[a]; o += `<text x="${x}" y="${y}" dy="4" font-size="12" fill="${n ? '#ffe14d' : '#fff'}" transform="rotate(${turn(a).toFixed(1)} ${x} ${y})">${n || a / 10}</text>`; } }
    if (to != null && Math.abs(turn(to)) < 74) { const [x, y] = at(to, 86); o += `<circle cx="${x}" cy="${y}" r="5" fill="#ff7ad9" stroke="#111"/>`; }
    c.innerHTML = `<svg width="184" height="62" viewBox="0 0 184 62" role="img" aria-label="Track ${mag(k, 0)}M${to != null ? `, next point ${mag(to, 0)}M` : ''}"><circle cx="${O}" cy="${O + 2}" r="92" fill="#0c0f14f2"/>${o}<path d="M${O - 6} 0h12l-6 11z" fill="#ff7a1a"/><text x="${O}" y="54" font-size="24" font-weight="700" fill="#fff">${mag(k, 0)}</text></svg>`;
  }

  // ---------- airspace under a point ----------
  const ring = new WeakMap(), twin = new WeakMap();      // outline of each airspace; restricted zone that repeats it
  function boxes() { for (const f of chart.asp.features) { const c = f.geometry.coordinates[0], p = f.properties, k = Math.cos(c[0][1] * R) * 1800; let a = 999, b = 999, d = -999, e = -999, s = 0; for (let i = 1; i < c.length; i++) s += c[i - 1][0] * c[i][1] - c[i][0] * c[i - 1][1]; p.a = Math.round(Math.abs(s) * k); p.id = boxes.n = (boxes.n || 0) + 1; p.g = groupOf(p); for (const [x, y] of c) { if (x < a) a = x; if (x > d) d = x; if (y < b) b = y; if (y > e) e = y; } f.box = [a, b, d, e]; ring.set(f.properties, c); }
    const ABC = 'Alpha Bravo Charlie Delta Echo Foxtrot Golf Hotel India Juliett Kilo Lima Mike November Oscar Papa Quebec Romeo Sierra Tango Uniform Victor Whiskey Xray Yankee Zulu'.split(' '); for (const { properties: p } of chart.pts.features) p.l = /^[A-Z]$/.test(p.c) ? ABC[p.c.charCodeAt(0) - 65] : p.c;
    for (const { properties: p } of chart.asp.features) if (p.t === 'SIV' && p.f) p.q = radioOf(p).replaceAll(' or ', ' / ');
    const at = f => ({ lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }), AD = chart.ad.features.filter(f => f.properties.k === 'AD'), find = (q, m) => { let b = null; for (const f of AD) { const g = f.geometry.coordinates; if (Math.abs(g[1] - q.lat) > .06) continue; const d = dist(q, at(f)); if (d < m) { m = d; b = f; } } return b; };
    for (const f of chart.nav.features) if (f.properties.k === 'VOR') f.properties.v = varAt(at(f));
    for (const f of chart.asp.features) if (f.properties.t === 'PARA') { const [a, b, d, e] = f.box, q = find({ lon: (a + d) / 2, lat: (b + e) / 2 }, 3.2); if (q) q.properties.pj = 1; }
    for (const f of chart.act.features) if (f.properties.k === 'Parachuting') { const q = find(at(f), 1.6); if (q) q.properties.pj = 1; }
    const low = new Map(); for (const f of chart.rwy.features) { const [a, b] = f.geometry.coordinates, A = { lon: a[0], lat: a[1] }, B = { lon: b[0], lat: b[1] }, q = find({ lon: (a[0] + b[0]) / 2, lat: (a[1] + b[1]) / 2 }, 1.6); if (!q) continue; const o = low.get(q) || { w: 999, e: -999, s: 99, l: 0 }; o.w = Math.min(o.w, a[0], b[0]); o.e = Math.max(o.e, a[0], b[0]); o.s = Math.min(o.s, a[1], b[1]); o.l = Math.max(o.l, dist(A, B)); low.set(q, o); }
    chart.adn = [...low].map(([f, o]) => { f.properties.rw = o.l > .6 ? 2 : 1; return dot([(o.w + o.e) / 2, o.s], f.properties); });
    const air = new Map(); for (const f of chart.asp.features) if (/^(TMA|CTA|CTR)$/.test(f.properties.t)) { const k = f.properties.lf + '|' + f.properties.uf; air.has(k) ? air.get(k).push(f) : air.set(k, [f]); }
    for (const f of chart.asp.features) { const p = f.properties; if (p.g !== 'r' && p.g !== 'danger') continue; const m = air.get(p.lf + '|' + p.uf)?.find(q => q.box.every((v, i) => Math.abs(v - f.box[i]) < .01) && Math.min(p.a, q.properties.a) >= .97 * Math.max(p.a, q.properties.a)); if (m) { p.tw = m.properties.g; m.properties.also = p.n.split(' ')[0]; twin.set(m.properties, p); } } }
  function spaces([x, y]) {
    const o = []; for (const f of chart.asp.features) { const b = f.box; if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) continue; const c = f.geometry.coordinates[0]; let k = false; for (let i = 0, j = c.length - 1; i < c.length; j = i++) if ((c[i][1] > y) !== (c[j][1] > y) && x < (c[j][0] - c[i][0]) * (y - c[i][1]) / (c[j][1] - c[i][1]) + c[i][0]) k = !k; if (k) o.push(f.properties); }
    return o.sort((a, b) => a.lf - b.lf || a.uf - b.uf);
  }
  const NAME = { SIV: 'Flight information', NRA: 'Nature reserve', GLDR: 'Gliding', HPGLDR: 'Paragliding', PARA: 'Parachuting', ACT: '', D: 'Danger', R: 'Restricted', P: 'Prohibited', LFA: 'Low flying', HTZ: 'Helicopter zone' };
  const title = p => `${p.n}${/^(CTR|TMA|CTA|RMZ|TMZ|ATZ|SIV)$/.test(p.t) ? ' ' + p.t : ''}${p.c ? ' ' + p.c : ''}`;
  const tint = p => /^[RP]$/.test(p.t) ? '#c21f2e' : /^(D|TRA|TSA|CBA)$/.test(p.t) ? '#b8481c' : p.t === 'TMZ' ? '#d0525a' : p.t === 'RMZ' ? '#2f6fd0' : p.t === 'SIV' ? '#1f8a3a' : p.t === 'NRA' ? '#2e7d32' : /^(CTR|TMA|CTA|ATZ)$/.test(p.t) ? p.c === 'A' ? '#b01a6c' : /[BC]/.test(p.c || '') ? '#7d3fb0' : p.c === 'D' ? '#2f49b0' : '#14602a' : '#4a6c9e';
  function shape(p) {      // small drawing of the outline
    const c = ring.get(p), k = Math.cos(c[0][1] * R); let a = 1e9, b = 1e9, d = -1e9, e = -1e9; for (const [x, y] of c) { a = Math.min(a, x * k); d = Math.max(d, x * k); b = Math.min(b, y); e = Math.max(e, y); } const f = Math.min(28 / Math.max(d - a, 1e-6), 20 / Math.max(e - b, 1e-6)), n = Math.max(1, Math.floor(c.length / 60)), t = tint(p);
    return `<svg viewBox="0 0 32 24"><path d="M${c.filter((_, i) => i % n === 0).map(([x, y]) => `${(16 + (x * k - (a + d) / 2) * f).toFixed(1)} ${(12 - (y - (b + e) / 2) * f).toFixed(1)}`).join('L')}Z" fill="${t}" fill-opacity=".18" stroke="${t}" stroke-width="1.8" stroke-linejoin="round"${/^(CTR|TMZ|RMZ|SIV)$/.test(p.t) ? ' stroke-dasharray="4 2.5"' : ''}/></svg>`;
  }
  // Frequency: the airspace's own, or the one of the airfield it is named after
  function radioOf(p, P) {
    if (p.f) { const T = p.f.split(', '), n = T[0].replace(/ [\d.]+$/, ''); return T.length > 1 && T.every(t => t.startsWith(n + ' ') && /^[\d.]+$/.test(t.slice(n.length + 1))) ? `${n} ${T.map(t => t.slice(n.length + 1)).join(' or ')}` : p.f; } const want = { CTR: /^(TWR|AFIS)/, TMA: /^APP/, SIV: /^FIS/ }[p.t]; if (!want) return ''; const flat = t => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase(), W = flat(p.n).split(/[ \/-]+/), w = W[0].length < 4 && W[1] ? W[0] + ' ' + W[1] : W[0]; if (w.length < 4 || w === 'PARIS') return ''; let b = null, m = p.t === 'CTR' ? 20 : 110, hits = 0; const far = m;
    for (const f of chart.ad.features) { const q = f.properties; if (!q.f || !flat(q.n).split(/[ \/-]+/).join(' ').includes(w)) continue; const F = q.f.split(', ').filter(t => want.test(t)), d = dist(P, { lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }); if (F.length && d < far) hits++; if (F.length && d < m) { m = d; b = [q.n, F]; } }
    return b && hits === 1 ? `${b[0]} ${b[1][0].split(' ')[0]} ${b[1].map(t => t.split(' ').slice(1).join(' ')).join(' or ')}` : '';
  }
  async function elevation(P) { const S = 2 ** 11 * 256, x = Math.floor((P.lon + 180) / 360 * S), y = Math.floor((1 - Math.asinh(Math.tan(P.lat * R)) / Math.PI) / 2 * S), d = await tile(11, x >> 8, y >> 8), o = ((y & 255) * 256 + (x & 255)) * 4; return Math.max(0, (d[o] * 256 + d[o + 1] + d[o + 2] / 256 - 32768) * FT); }
  // The air above the point, cut open: controlled classes fill the width, other zones are frames inside
  function slice(box, A, ground) {
    const g = ground ?? 0, W = box.clientWidth, H = box.clientHeight, TOP = 19500, agl = t => /AGL|SFC/.test(t) && !/ or /.test(t), Z = A.map(p => ({ p, lo: p.lo === 'SFC' ? g : Math.max(g, p.lf + (agl(p.lo) ? g : 0)), up: Math.min(TOP, p.uf + (agl(p.up) ? g : 0)) })).filter(z => z.up > z.lo + 20 && z.lo < TOP), CT = z => /^(CTR|TMA|CTA|ATZ)$/.test(z.p.t) && z.p.c;
    const E = [...new Set([g, TOP, ...Z.flatMap(z => [z.lo, z.up])].map(Math.round))].sort((a, b) => a - b), n = E.length - 1, gh = 28, free = Math.max(H - gh - n * 22, 0), wt = E.slice(1).map((e, i) => Math.sqrt(e - E[i])), sum = wt.reduce((a, b) => a + b, 0), Y = [H - gh]; wt.forEach((w, i) => Y.push(Y[i] - 22 - w / sum * free)); const y = z => Y[E.indexOf(Math.round(z))];
    const name = z => { if (z >= TOP) return 'FL195'; for (const { p, lo, up } of Z) { if (Math.round(up) === z && /^FL/.test(p.up)) return p.up; if (Math.round(lo) === z && /^FL/.test(p.lo)) return p.lo; } return ftxt(z); };
    const cls = E.slice(0, -1).map((e, i) => Z.filter(z => CT(z) && z.lo < E[i + 1] - 1 && z.up > e + 1).sort((a, b) => a.p.c < b.p.c ? -1 : 1)[0]?.p || null); let o = '', txt = '';
    for (let i = 0; i < n;) {
      let j = i; while (j + 1 < n && (cls[j + 1]?.c || '') === (cls[i]?.c || '')) j++; const p = cls[i], t = p ? tint(p) : '#8b99a4', y1 = Y[j + 1], y0 = Y[i]; if (p) o += `<rect x="0" y="${y1}" width="${W}" height="${y0 - y1}" fill="${t}" fill-opacity=".16"/><rect x="1" y="${y1 + 1}" width="${W - 2}" height="${y0 - y1 - 2}" fill="none" stroke="${t}" stroke-width="2"/>`;
      let k = i; for (let q = i; q <= j; q++) if (Y[q] - Y[q + 1] > Y[k] - Y[k + 1]) k = q; const h = Y[k] - Y[k + 1]; if (h > 40 || k === i) txt += `<text x="${W / 2}" y="${(Y[k] + Y[k + 1]) / 2 + (h > 44 ? 15 : 7)}" font-size="${h > 70 ? 30 : h > 44 ? 22 : 13}" ${h > 44 ? '' : `dx="${W / 2 - 12}"`} fill="${p ? t : '#74828d'}" class="cl">${p ? p.c : Z.some(z => z.p.t === 'P' && z.lo <= E[k] + 1 && z.up >= E[k + 1] - 1) ? 'P' : 'G'}</text>`; i = j + 1;
    }
    Z.filter(z => !CT(z)).sort((a, b) => (b.up - b.lo) - (a.up - a.lo)).slice(0, 4).forEach((z, i) => { const t = tint(z.p), m = 6 + i * 5; o += `<rect x="${m}" y="${y(z.up) + 2}" width="${W - 2 * m}" height="${y(z.lo) - y(z.up) - 4}" rx="3" fill="${t}" fill-opacity=".1" stroke="${t}" stroke-width="2.5" stroke-dasharray="${/^[RP]$/.test(z.p.t) ? '' : '5 3'}"/>`; });
    for (let i = 1; i <= n; i++) txt += `<text x="${W / 2}" y="${Y[i] + 15}" font-size="12">${name(E[i])}</text>`;
    const at = fix?.alt != null && fix.gs > 30 && fix.alt > g && fix.alt < TOP ? (() => { let i = 1; while (i < n && E[i] < fix.alt) i++; return Y[i - 1] + (Y[i] - Y[i - 1]) * (fix.alt - E[i - 1]) / (E[i] - E[i - 1]); })() : null;
    box.innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="Airspace by height, from the ground up to flight level 195">${o}<rect y="${H - gh}" width="${W}" height="${gh}" fill="#8cc63f"/>${txt}<text x="${W / 2}" y="${H - 9}" font-size="13" font-weight="600">${ground == null ? 'ground' : ftxt(ground) + ' ft'}</text>${at ? `<path d="M0 ${at - 6}l10 6-10 6zM${W} ${at - 6}l-10 6 10 6z" fill="#c2187a"/><path d="M8 ${at}H${W - 8}" stroke="#c2187a" stroke-width="1.5"/>` : ''}</svg>`;
  }
  function sheet(e) {
    const s = $('sheet'), b = $('shin'); b.replaceChildren(); const q = [[e.point.x - 16, e.point.y - 16], [e.point.x + 16, e.point.y + 16]], ll = e.lngLat, P = { lat: ll.lat, lon: ll.lng };
    const seen = new Set(), near = map.queryRenderedFeatures(q, { layers: ['ad', 'adn2', 'adn1', 'ul', 'pts', 'nav', 'act', 'obs'].filter(l => map.getLayoutProperty(l, 'visibility') !== 'none') }).map(f => ({ p: f.properties, id: f.layer.id.replace(/^adn./, 'ad'), at: { lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] } })).filter(f => { const k = f.id + f.p.c + f.p.n; return !seen.has(k) && seen.add(k); }).sort((x, y) => dist(x.at, P) - dist(y.at, P)).slice(0, 4);
    if (set.view !== 'vector') { const r = 14 / 2 ** (map.getZoom() - 9) * 1.1; let m = r, k; for (const f of chart.ad.features) { const at = { lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }, d = dist(at, P); if (d < m) { m = d; k = { p: f.properties, id: 'ad', at }; } } if (k) near.push(k); }
    s.classList.add('tall'); b.className = 'in whats'; $('sht').hidden = false; const col = el('div', 'slice'), list = el('div', 'found'); b.append(col, list); const sec = (t, i) => { const h = el('h4', 'sec', t); if (i) h.id = i; list.append(h); };
    if (fix) { const d = dist(fix, P), g = fix.gs > 30 ? fix.gs : +$('tas').value || 110; list.append(el('p', 'from', `${d < 10 ? d.toFixed(1) : Math.round(d)} nm, ${mag(bearing(fix, P), varAt(fix))}M, ${hm(d / g * HOUR)} from you`)); }
    const plus = f => { const b = el('button', '', 'Add to route'); b.type = 'button'; b.onclick = () => { close(); Plan.join(f); }; return b; };
    if (window.Plan) { const g = el('div', 'btns plain'), b = plus({ at: P }); b.textContent = tripList().length ? 'Add this spot to the route' : 'Start a route from this spot'; g.append(b); list.append(g); }
    if (near.length) sec('Waypoints');
    near.forEach(({ p, id, at }, i) => {
      const d = el('details', 'item'), m = el('summary'), tx = el('span'); d.open = !i && (id === 'ad' || id === 'ul'); tx.append(el('b', '', id === 'obs' ? p.k ? 'Wind turbine' : 'Mast, tower or building' : id === 'act' ? p.k : id === 'pts' ? `${p.c}${p.n !== p.c ? ' ' + p.n : ''}` : p.i || `${p.c} ${p.n}`));
      const L = id === 'ad' || id === 'ul' ? [[p.k === 'UL' ? 'Microlight field' : p.k === 'AH' || p.k === 'HP' ? 'Heliport' : 'Airfield', p.e != null ? `${ftxt(p.e)} ft` : ''].filter(Boolean).join(', '), p.R, p.f] : id === 'pts' ? [`${p.k ? 'Compulsory' : 'On request'} VFR reporting point${p.a ? ' for ' + p.a : ''}`] : id === 'nav' ? [`${p.k} ${p.f}`] : id === 'obs' ? [`Top ${ftxt(p.t)} ft, ${ftxt(p.h)} ft above ground`, `${p.n ? 'Lit at night' : 'Not lit at night'}. Official SIA list, good to 50 m sideways and 100 ft in height.`] : [p.n, p.s, p.r];
      tx.append(el('small', '', L[0] || '')); const ic = el('i', 'ic'); ic.innerHTML = { pts: `<svg viewBox="0 0 24 24"><path d="M12 4 21 20H3z" fill="${p.k ? NAVY : 'none'}" stroke="${NAVY}" stroke-width="2"/></svg>`, nav: '<svg viewBox="0 0 24 24"><path d="M7 4h10l5 8-5 8H7l-5-8z" fill="none" stroke="#0e1f2e" stroke-width="2"/><circle cx="12" cy="12" r="2"/></svg>', obs: '<svg viewBox="0 0 24 24"><path d="M12 10v12M12 10 13.500 2M12 10l7 4M12 10l-7 4" fill="none" stroke="#3b3f86" stroke-width="2" stroke-linecap="round"/></svg>', act: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="none" stroke="#6a4fb3" stroke-width="2"/></svg>' }[id] || '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="none" stroke="#17304a" stroke-width="2"/><path d="m8 21 8-18" stroke="#17304a" stroke-width="3"/></svg>'; m.append(ic, tx); d.append(m);
      for (const t of L.slice(1)) if (t) d.append(el('p', '', t)); if (fix) d.append(el('p', 'soft', `${dist(fix, at).toFixed(1)} nm, ${mag(bearing(fix, at), varAt(fix))}M from you`));
      const c = id === 'act' || id === 'obs' ? 'Point' : p.i || p.c, g = el('div', 'btns'), k = el('button', '', 'Direct to'); k.onclick = () => { if (!fix) return note('Waiting for a GPS position first.'); direct = { ...at, c, from: { lat: fix.lat, lon: fix.lon, c: 'Start' } }; close(); drawRoute(); }; g.append(k); if (window.Plan && id !== 'act' && id !== 'obs') g.append(plus({ p, id, at }));
      if (/^[A-Z]{4}$/.test(p.c || '') && findAp(p.c)) { const m = el('button', '', 'Gramet to here'); m.onclick = () => { leave(); setTrip(['My location', p.c]); direct = null; close(); setTab('route'); scrollTo(0, 0); }; g.append(m); } d.append(g); list.append(d);
    });
    const raw = spaces([ll.lng, ll.lat]), pair = new Set(raw.map(p => twin.get(p)).filter(Boolean)), A = raw.filter(p => !pair.has(p)), radio = A.filter(p => p.t === 'SIV'), other = A.filter(p => /^(NRA|ACT|LFA)$/.test(p.t)), main = A.filter(p => !radio.includes(p) && !other.includes(p));
    const row = p => {
      const d = el('details', 'asp'), m = el('summary'), tx = el('span'), w = twin.get(p), f = radioOf(p, P), ic = el('i', 'ic'); ic.innerHTML = shape(p); if (p.c) ic.append(el('em', '', p.c));
      tx.append(el('b', '', `${p.n}${/^(CTR|TMA|CTA|RMZ|TMZ|ATZ)$/.test(p.t) ? ' ' + p.t : ''}`), el('small', '', `${NAME[p.t] && p.t !== 'SIV' ? NAME[p.t] + ', ' : ''}${p.lo === 'SFC' ? 'Surface' : / or /.test(p.lo) ? p.s.split(' – ')[0] : p.lo} – ${/ or /.test(p.up) ? p.s.split(' – ')[1] : p.up}`)); const many = f.split(' or ').length; if (f) tx.append(el('small', 'fq', many > 2 ? f.replace(/ [\d.]+ or .*/, `, ${many} frequencies`) : f)); if (w) tx.append(el('small', 'rz', `Also restricted: ${w.n.split(' ')[0]}`));
      const tk = el('label', 'tk'), cb = el('input'), mark = () => { cb.checked = !set.hide.includes(keyOf(p)) && !set.off.includes(p.g); d.classList.toggle('gone', !cb.checked); }; cb.type = 'checkbox'; cb.setAttribute('aria-label', `Show ${p.n} on the map`); tk.append(cb); tk.onclick = e => e.stopPropagation(); mark();
      cb.onchange = () => { const K = keyOf(p); if (cb.checked) { set.hide = set.hide.filter(k => k !== K); if (set.off.includes(p.g)) set.off = set.off.filter(o => o !== p.g); } else set.hide = [...set.hide, K]; apply(); hud(); list.dispatchEvent(new Event('marks')); }; list.addEventListener('marks', mark);
      m.append(ic, tx, tk); d.append(m); d.addEventListener('toggle', () => { if (d.open) { for (const o of list.querySelectorAll('.asp[open]')) if (o !== d) o.open = false; glow(p, P); } else if (!list.querySelector('.asp[open]')) glow(null, P); });
      const T = [many > 2 ? `${f}. Check the notes or the SIA chart for the right one.` : '', f && !p.f ? 'Frequency taken from the airfield, not from the zone itself: check it on the SIA chart.' : '', p.k || '', p.h ? 'Hours: ' + p.h : '', w ? `${w.n}, same shape and heights.${w.h ? ' Hours: ' + w.h + '.' : ''}${w.r ? '\n' + w.r : ''}` : '', / or /.test(p.lo + p.up) ? `From ${p.lo} to ${p.up}` : '', p.r].filter(Boolean); for (const t of T.length ? T : ['No other details in the chart.']) d.append(el('p', '', t)); list.append(d);
    };
    glow(null, P); sec('Airspace', 'airH'); { const b = el('button', 'lnk', 'Choose kinds'); b.type = 'button'; b.onclick = () => { close(); $('layers').hidden = false; }; $('airH').append(b); } if (main.length) list.append(el('p', 'soft hint', 'Untick a zone to take it off the map. Tap it to see its outline.')); if (main.length) main.forEach(row); else list.append(el('p', 'soft', 'None listed here.'));
    if (radio.length) { sec('Radio services'); radio.forEach(row); } if (other.length) { sec('Other'); other.forEach(row); }
    window.Extra?.tapped(list, near, ll, e.point, dot => map.queryRenderedFeatures(q, dot)); s.hidden = false; $('layers').hidden = true;
    slice(col, main, null); const my = slice.n = (slice.n || 0) + 1; elevation(P).then(g => { if (slice.n === my && !s.hidden) slice(col, main, g); }).catch(() => { });
  }
  const glow = (p, P) => map.getSource('hl').setData(fc([...(p ? [{ type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring.get(p)] }, properties: {} }] : []), ...(P ? [dot([P.lon, P.lat])] : [])]));      // the zone being read, and the tapped point
  const close = () => { $('sheet').hidden = true; $('layers').hidden = true; map?.getSource('hl')?.setData(fc([])); };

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
    const l = trail[trail.length - 1]; if (!l || Math.hypot(l[0] - n.lon, l[1] - n.lat) > .0008) { trail.push([n.lon, n.lat]); if (trail.length > 4000) trail.shift(); } window.Log?.fix(fix); Alert.fix(fix); place(); if ($('map').hidden) { window.Extra?.moved(); if (!window.Log?.on && !Alert.armed()) { navigator.geolocation.clearWatch(watch); watch = null; wake?.release().catch(() => { }); wake = null; } }
  }
  function place() {
    if (!map?.getSource('own') || !fix || $('map').hidden) return; const mv = fix.gs > 3 && fix.trk != null, p = [fix.lon, fix.lat]; map.getSource('own').setData(fc([dot(p, { i: mv ? 'own' : 'here', b: mv ? fix.trk : 0 })])); map.getSource('trail').setData(fc(trail.length > 1 ? [line(trail)] : []));
    const go = mv && fix.gs > 20, on = m => { const q = along(fix, fix.trk, fix.gs * m / 60); return [q.lon, q.lat]; }; map.getSource('ahead').setData(fc(go ? [line([p, on(10)]), ...[2, 5, 10].map(m => dot(on(m), { m, b: fix.trk }))] : []));      // ten minutes ahead
    window.Extra?.moved(); window.Fly?.moved(fix); if (follow) map.easeTo({ center: p, zoom: Math.max(map.getZoom(), place.done ? 0 : 9.5), bearing: up === 'track' && mv ? fix.trk : up === 'track' ? map.getBearing() : 0, padding: (H => { const t = Math.min($('maptop').offsetHeight, H * .6); return { top: up === 'track' && mv ? t + (H - t) * .3 : t, bottom: 40, left: 0, right: 0 }; })(map.getContainer().clientHeight), duration: 600 }); place.done = true; if (!set.max && apply.roof !== roof()) apply(); hud();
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

  let libGot; const lib = () => libGot ??= new Promise((k, x) => {
    const css = el('link'); css.rel = 'stylesheet'; css.href = 'maplibre-gl.css'; document.head.append(css);
    const s = el('script'); s.src = 'maplibre-gl.js'; s.onload = k; s.onerror = () => { libGot = null; x(Error('The map could not be loaded. Try again with signal.')); }; document.head.append(s);
  });
  addEventListener('load', () => setTimeout(() => (window.requestIdleCallback || setTimeout)(() => { lib().catch(() => { }); setTimeout(() => chartData().catch(() => { }), 700); }), 1500));      // ready before you tap Map
  async function init() {
    note('Loading the chart…');
    const base = fetch('https://tiles.openfreemap.org/planet').then(r => r.json()).then(j => osmTiles = j.tiles[0]).catch(() => { });
    [, chart] = await Promise.all([lib(), chartData(), base]); boxes();
    // base map pieces are fetched by the page, not by the map's worker, so that saved ones are found without signal
    maplibregl.addProtocol('keep', async (q, stop) => { const r = await fetch(q.url.replace('keep:', 'https:'), { signal: stop.signal }); if (!r.ok) throw Error('tile ' + r.status); return { data: await r.arrayBuffer() }; });
    const v = store.get('mapview'); map = new maplibregl.Map({ container: 'mapc', style: style(), attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false, maxZoom: 16, minZoom: 4, ...(v ? { center: v.c, zoom: v.z } : { bounds: [[-5.2, 42.2], [8.3, 51.2]] }) });
    map.touchZoomRotate.disableRotation(); map.addControl(new maplibregl.ScaleControl({ unit: 'nautical', maxWidth: 110 }), 'bottom-left'); map.on('error', e => console.warn(e.error?.message || e)); await new Promise(k => map.once('style.load', k)); icons(); apply(); note(''); const share = { map, chart, tripWx: () => drawRoute.wx, icon, el, note, mag, varAt, close, ftxt, get fix() { return fix; }, set, show: f => { const b = $('shin'); b.replaceChildren(); b.className = 'in'; $('sheet').classList.remove('tall'); $('sht').hidden = true; slice.n = (slice.n || 0) + 1; b.onclick = null; f(b); $('sheet').hidden = false; $('layers').hidden = true; b.scrollTop = 0; }, legs, target, spot, paint, home: start0, leave, redraw: drawRoute, straight: d => { const o = direct; direct = d; drawRoute(); return o; }, hold: v => { if (v) { hold = follow; follow = false; } else if (hold) { follow = true; place(); } buttons(); }, spaces, shown, radioOf, tint, obstacles, direct: (at, c) => { direct = { ...at, c, from: { lat: fix.lat, lon: fix.lon, c: 'Start' } }; close(); drawRoute(); } }; window.Extra?.ready(share); window.Fly?.ready(share); window.Log?.ready(share); Alert.ready(share); window.Plan?.ready(share);
    map.on('resize', () => { if (follow && fix) setTimeout(place, 50); });
    map.on('click', e => window.Plan?.on ? Plan.tap(e) : sheet(e)); const sat = () => { const b = $('bSat'), z = map.getZoom() >= 11.5 && set.view === 'vector'; b.hidden = !z || !$('comp').hidden; b.setAttribute('aria-pressed', !!sat.on); map.setLayoutProperty('sat', 'visibility', sat.on && z ? 'visible' : 'none'); map.setPaintProperty('rwp', 'fill-opacity', sat.on ? 0 : 1); $('cred').textContent = `© open flightmaps, OpenStreetMap${sat.on && z ? ', IGN' : ''}`; }; map.on('zoomend', sat); map.on('moveend', sat); $('bSat').onclick = () => { sat.on = !sat.on; sat(); }; sat(); map.on('dragstart', () => { follow = false; buttons(); }); map.on('moveend', () => { const c = map.getCenter(); store.set('mapview', { c: [c.lng, c.lat], z: map.getZoom() }); });
    const old = Date.now() > Date.parse(chart.end) + 864e5; $('cyc').textContent = `Chart cycle ${chart.cycle}, valid ${new Date(chart.start).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })} to ${new Date(Date.parse(chart.end) - 864e5).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}.`; if (old) { $('cyc').textContent += ' OUT OF DATE: open the app with signal to update.'; $('cyc').className = 'bad'; note('This chart is out of date.'); }
  }

  $('bLoc').onclick = () => { follow = true; buttons(); start(); place(); };
  $('bUp').onclick = () => { up = set.up = up === 'north' ? 'track' : 'north'; store.set('map', set); follow = true; buttons(); if (fix) place(); else map?.easeTo({ bearing: 0 }); };
  $('trip').onclick = () => window.Plan ? Plan.open(true) : setTab('route'); $('zIn').onclick = () => map?.zoomIn(); $('zOut').onclick = () => map?.zoomOut();
  $('bLay').onclick = () => { const h = $('layers').hidden; close(); $('layers').hidden = !h; $('saved').textContent = ''; };
  document.querySelectorAll('#map .x').forEach(b => b.onclick = close); $('tgtc').onclick = () => { direct = null; drawRoute(); }; $('strip').onclick = () => { if (fix) sheet({ point: map.project([fix.lon, fix.lat]), lngLat: { lng: fix.lon, lat: fix.lat } }); };
  $('sView').value = set.view; $('sMax').value = set.max; $('sRel').checked = set.relief; $('sCirc').checked = set.circ; $('sCirc').onchange = e => { set.circ = e.target.checked; apply(); window.Extra?.circuits(); }; $('sSock').checked = set.sock; $('sSock').onchange = e => { set.sock = e.target.checked; apply(); map?.setLayoutProperty('x-sock', 'visibility', set.sock ? 'visible' : 'none'); window.Extra?.socks(); }; $('sObs').checked = set.obs; $('sObs').onchange = e => { set.obs = e.target.checked; apply(); }; $('sPos').checked = set.strip; $('sPos').onchange = e => { set.strip = e.target.checked; apply(); hud(); };
  $('sView').onchange = e => { set.view = e.target.value; apply(); }; $('sMax').onchange = e => { set.max = +e.target.value; apply(); hud(); }; $('kAll').onclick = () => { set.off = []; apply(); hud(); }; $('sRel').onchange = e => { set.relief = e.target.checked; apply(); };
  $('bSave').onclick = () => save().catch(() => { $('saved').textContent = 'Saving needs a signal. Try again later.'; });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && (window.Log?.on || opened && !$('map').hidden)) { navigator.wakeLock?.request('screen').then(l => wake = l).catch(() => { }); } });
  addEventListener('load', () => { if (!window.Alert && !sessionStorage.getItem('again')) { sessionStorage.setItem('again', 1); location.reload(); } });      // a new version arrived while this page was loading: half old, half new
  buttons(); window.Map_go = start; window.Log?.back.then(() => { if (Log.on) start(); });      // a recording that was cut short goes on, whatever the tab

  return {
    async open() {
      $('map').hidden = false; opened = true; try { await (ready ??= init()); } catch (e) { ready = null; console.error(e); return note(e.message); }
      map.resize(); window.Extra?.open(); await apReady; drawRoute(); window.Fly?.open(); if (!$('map').hidden) { start(); if (fix) place(); } if (!fix && !store.get('mapview')) { const c = map.getSource('route'); const w = legs(); if (w.length) { const b = new maplibregl.LngLatBounds(); w.forEach(p => b.extend([p.lon, p.lat])); map.fitBounds(b, { padding: 60, duration: 0 }); } }
    },
    close() { window.Plan?.stop(); $('map').hidden = true; close(); window.Extra?.close(); window.Fly?.close(); if (window.Log?.on || Alert.armed()) return; if (watch != null) { navigator.geolocation.clearWatch(watch); watch = null; } wake?.release().catch(() => { }); wake = null; },
    get map() { return map; }, onFix, spaces: p => spaces(p), get chart() { return chart; }
  };
})();
