'use strict';
// Gramet: vertical cross-section drawn on the phone from Open-Meteo pressure-level data.
const $ = id => document.getElementById(id);
const R = Math.PI / 180, FT = 3.28084, HOUR = 3600e3;
const LEVELS = [1000, 975, 950, 925, 900, 850, 800, 700, 600, 500, 400, 300, 250, 200, 150];
const PVARS = ['temperature', 'relative_humidity', 'wind_speed', 'wind_direction', 'geopotential_height'];
// Every level where each model publishes cloud cover: GFS each 25 hPa, the others are coarser
const CLOUD = {
  gfs_seamless: Array.from({ length: 35 }, (_, i) => 1000 - 25 * i),
  meteofrance_seamless: [1000, 950, 925, 900, 850, 800, 750, 700, 650, 600, 550, 500, 450, 400, 350, 300, 275, 250, 225, 200, 175, 150],
  icon_seamless: LEVELS, ecmwf_ifs025: [1000, 925, 850, 700, 600, 500, 400, 300, 250, 200, 150],
};
const SVARS = ['temperature_2m', 'relative_humidity_2m', 'wind_speed_10m', 'wind_direction_10m', 'wind_gusts_10m', 'surface_pressure', 'precipitation', 'weather_code', 'is_day', 'cape', 'shortwave_radiation'];
const clamp = (x, a, b) => Math.max(a, Math.min(b, x)), lerp = (a, b, f) => a + (b - a) * f;
const pad = (n, w = 2) => String(Math.round(n)).padStart(w, '0');
const ftxt = n => Math.round(n).toLocaleString('en-US');
const zulu = t => { const d = new Date(t); return pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + 'Z'; };
const day = t => new Date(t).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', timeZone: 'UTC' });
const iso = t => new Date(t).toISOString().slice(0, 16);

let mode = 'here', G = null, cur = null, airports = [], fixes = {};

let chartGot; const chartData = () => chartGot ??= fetch('chart.json').then(r => { if (!r.ok) throw Error('The chart could not be loaded.'); return r.json(); }).then(c => { indexChart(c); return c; }).catch(e => { chartGot = null; throw e; });      // 4 MB: read once

// ---------- airports ----------
const apReady = fetch('airports.txt').then(r => r.text()).then(t => {
  airports = t.split('\n').map(l => { const [c, i, n, la, lo, e, big] = l.split('|'); return { big: !!big, c, i, n, lat: +la, lon: +lo, e: e === '' ? null : +e, s: n.toLowerCase() }; });
}).catch(() => { });
const findAp = q => { q = q.trim().toUpperCase(); return airports.find(a => a.c === q) || (q.length === 3 && airports.find(a => a.i === q)); };
function search(q) {
  q = q.trim().toLowerCase(); if (q.length < 2) return [];
  const Q = q.toUpperCase(), a = [], b = [], c = [];
  for (const p of airports) {
    if (p.c.startsWith(Q)) a.push(p); else if (p.i === Q) a.unshift(p); else if (p.s.startsWith(q)) b.push(p); else if (q.length > 2 && p.s.includes(q)) c.push(p);
  }
  return [...a, ...b, ...c].slice(0, 5);
}

// ---------- geometry ----------
function dist(a, b) {
  const h = Math.sin((b.lat - a.lat) * R / 2) ** 2 + Math.cos(a.lat * R) * Math.cos(b.lat * R) * Math.sin((b.lon - a.lon) * R / 2) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(h))) * 3440.065;
}
const bearing = (a, b) => (Math.atan2(Math.sin((b.lon - a.lon) * R) * Math.cos(b.lat * R), Math.cos(a.lat * R) * Math.sin(b.lat * R) - Math.sin(a.lat * R) * Math.cos(b.lat * R) * Math.cos((b.lon - a.lon) * R)) / R + 360) % 360;
function along(p, brg, d) {
  const s = d / 3440.065, la = p.lat * R, b = brg * R;
  const l2 = Math.asin(Math.sin(la) * Math.cos(s) + Math.cos(la) * Math.sin(s) * Math.cos(b));
  const o = p.lon * R + Math.atan2(Math.sin(b) * Math.sin(s) * Math.cos(la), Math.cos(s) - Math.sin(la) * Math.sin(l2));
  return { lat: l2 / R, lon: ((o / R + 540) % 360) - 180 };
}
function makePath(w) {
  const at = [0]; for (let i = 1; i < w.length; i++) at.push(at[i - 1] + dist(w[i - 1], w[i]));
  return { at, total: at[at.length - 1], pos(d) {
    let i = 1; while (i < w.length - 1 && d > at[i]) i++;
    const rest = at[i] - d, p = along(w[i - 1], bearing(w[i - 1], w[i]), d - at[i - 1]);
    p.brg = rest > .5 ? bearing(p, w[i]) : bearing(w[i - 1], w[i]); return p;
  } };
}

const offLeg = (p, a, b) => { const g = bearing(a, b), s = clamp(dist(a, p) * Math.cos((bearing(a, p) - g) * R), 0, dist(a, b)); return dist(along(a, g, s), p); };      // how far a point is from a leg
const wind8 = b => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(b / 45) % 8];

// ---------- terrain: highest ground within 2.5 nm of track ----------
const tiles = new Map();
function tile(z, x, y) {
  const k = `${z}/${x}/${y}`;
  if (!tiles.has(k)) {
    const p = new Promise((ok, no) => {
      const im = new Image(); im.crossOrigin = 'anonymous';
      im.onload = () => { const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0); ok(g.getImageData(0, 0, 256, 256).data); };
      im.onerror = () => no(new Error('terrain')); im.src = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${k}.png`;
    });
    p.catch(() => tiles.delete(k)); tiles.set(k, p);
  }
  return tiles.get(k);
}
async function terrain(path) {
  const N = 180, pts = [];
  for (let i = 0; i < N; i++) for (let s = 0; s < 6; s++) {
    const p = path.pos(path.total * Math.min(1, (i + s / 6) / (N - 1)));
    for (let k = -6; k <= 6; k++) { const q = k ? along(p, p.brg + 90, k * 2.5 / 6) : p; pts.push([i, q.lat, q.lon]); }
  }
  let z = 10, need, px;
  do {
    z--; need = new Set(); const S = 2 ** z * 256;
    px = pts.map(([i, la, lo]) => {
      const x = clamp(Math.floor((lo + 180) / 360 * S), 0, S - 1), y = clamp(Math.floor((1 - Math.asinh(Math.tan(la * R)) / Math.PI) / 2 * S), 0, S - 1);
      need.add((x >> 8) + '/' + (y >> 8)); return [i, x, y];
    });
  } while (need.size > 26 && z > 4);
  const T = {}; await Promise.all([...need].map(async k => { const [x, y] = k.split('/'); T[k] = await tile(z, x, y); }));
  const h = new Array(N).fill(0);
  for (const [i, x, y] of px) { const d = T[(x >> 8) + '/' + (y >> 8)], o = ((y & 255) * 256 + (x & 255)) * 4; h[i] = Math.max(h[i], (d[o] * 256 + d[o + 1] + d[o + 2] / 256 - 32768) * FT); }
  return h;
}

// ---------- weather ----------
const heard = [];
async function weather(pts, t0, t1, model, top, wait = true) {
  const lv = LEVELS.filter((p, i) => i < 3 || altOfP(LEVELS[i - 1]) < top + 1500);
  const gfs = model === 'gfs_seamless', cl = CLOUD[model].filter(p => p >= lv[lv.length - 1] && (wait || lv.includes(p)));      // behind an Ogimet chart, fewer levels are enough
  const hourly = [...lv.flatMap(p => PVARS.map(v => `${v}_${p}hPa`)), ...cl.map(p => `cloud_cover_${p}hPa`), ...(gfs ? cl.filter(p => !lv.includes(p)).map(p => `relative_humidity_${p}hPa`) : []), ...SVARS].join(',');
  // ICON's European run has more real low levels than the 2 km one that "seamless" picks first
  if (model === 'icon_seamless' && t1 - Date.now() < 110 * HOUR && pts.every(p => p.lat > 30 && p.lat < 70 && p.lon > -23 && p.lon < 45)) model = 'icon_eu';
  const u = `https://api.open-meteo.com/v1/forecast?latitude=${pts.map(p => p.lat.toFixed(2))}&longitude=${pts.map(p => p.lon.toFixed(2))}&hourly=${hourly}&models=${model}&start_hour=${iso(t0)}&end_hour=${iso(t1)}&wind_speed_unit=kn&timezone=GMT`;
  const old = heard.find(h => h.u === u && Date.now() - h.t < 9e5); if (old) return old.v;      // same trip at another level: nothing to ask again
  let r; for (let go = 0; ; go++) {
    try { r = await fetch(u); } catch { throw Error('No connection to the weather server. Try again when you have signal.'); }
    if (r.status !== 429 || go || !wait) break;
    // free limit is per minute: wait for the next one, once
    const reset = +r.headers.get('x-ratelimit-reset') * 1000 - Date.now(), end = Date.now() + (reset > 0 && reset < 61000 ? reset : 60000) + 1000;
    while (Date.now() < end) { say(`Too many charts in a minute for the free weather service. Drawing in ${Math.ceil((end - Date.now()) / 1000)} s…`); await new Promise(k => setTimeout(k, 500)); }
    say('Getting the forecast…');
  }
  const j = await r.json().catch(() => null);
  if (r.status === 429) throw Error(wait ? 'The free weather service limit is reached. Try again later.' : 'The free weather service is busy: draw again in a few minutes.');
  if (!r.ok || !j) throw Error('Weather server: ' + (j && j.reason || r.status));
  const v = (Array.isArray(j) ? j : [j]).map(d => ({ d, lv, cl, gfs })); heard.unshift({ u, t: Date.now(), v }); heard.length = Math.min(heard.length, 3); return v;
}
const altOfP = p => 145366.45 * (1 - (p / 1013.25) ** .190284);   // ISA pressure altitude, ft
const pOfAlt = a => 1013.25 * (1 - a / 145366.45) ** 5.25588;
const uv = (s, d) => [-s * Math.sin(d * R), -s * Math.cos(d * R)];

// One vertical profile (surface first, going up) from hour index k
function profile({ d, lv, cl, gfs }, k) {
  const h = d.hourly, g = v => { const a = h[v]; return a && a[k] != null ? a[k] : null; };
  const elev = d.elevation * FT, ps = g('surface_pressure'), L = [];
  for (const p of lv) {
    const [T, H, S, D, Z] = PVARS.map(v => g(`${v}_${p}hPa`));
    if (T == null || Z == null || S == null || D == null) continue;
    const z = Z * FT; if (z < elev + 60 || (ps && p > ps)) continue;
    const [u, v] = uv(S, D); L.push({ z, p, T, H: H ?? 0, u, v });
  }
  if (L.length < 3) return null;
  const code = g('weather_code'), T = g('temperature_2m') ?? L[0].T, [u, v] = uv(g('wind_speed_10m') ?? 0, g('wind_direction_10m') ?? 0);
  L.unshift({ z: elev, p: ps ?? pOfAlt(elev), T, H: g('relative_humidity_2m') ?? L[0].H, u, v });
  // cloud slabs: each level stands for the air halfway to its neighbours, at most 1,000 ft into clear air
  const zp = p => { let i = 1; while (i < L.length - 1 && L[i].p > p) i++; const a = L[i - 1], b = L[i]; return a.z + (b.z - a.z) * Math.log(a.p / p) / Math.log(a.p / b.p); };
  const K = []; for (const p of cl) { let c = g(`cloud_cover_${p}hPa`); if (c == null || p >= L[0].p) continue;
    // GFS cloud cover misses many low stratus layers (70 % of METAR ceilings found, 88 % with this rule, 25 Dec 2026, 188 reports)
    if (gfs) c = Math.max(c, clamp(((g(`relative_humidity_${p}hPa`) ?? 0) - 88) * 10, 0, 100)); K.push({ z: zp(p), c }); }
  K.forEach((q, i) => {
    const n = K[i + 1], m = K[i - 1], edge = (o, s) => { const h = Math.abs(o.z - q.z) / 2; return q.z + s * (o.c < 30 ? Math.min(h, 1000) : h); };
    q.hi = n ? edge(n, 1) : q.z + 500; q.lo = m ? edge(m, -1) : Math.max(elev, q.z - 500);
  });
  if (code === 45 || code === 48) K.unshift({ z: elev, lo: elev, hi: elev + 300, c: 100 });
  return { L, K, elev, gust: g('wind_gusts_10m'), rain: g('precipitation') ?? 0, code, day: g('is_day'), cape: g('cape'), sun: g('shortwave_radiation') };
}
function at(P, z) {      // interpolate a profile at altitude z (ft AMSL)
  const L = P.L; let i = 1; while (i < L.length - 1 && L[i].z < z) i++;
  const a = L[i - 1], b = L[i], f = clamp((z - a.z) / (b.z - a.z), 0, 1);
  return { T: lerp(a.T, b.T, f), H: lerp(a.H, b.H, f), C: cloudAt(P, z), u: lerp(a.u, b.u, f), v: lerp(a.v, b.v, f) };
}
function cloudAt(P, z) { for (const q of P.K) if (z >= q.lo && z < q.hi) return q.c; return 0; }
const spd = q => Math.hypot(q.u, q.v), dirn = q => (Math.atan2(-q.u, -q.v) / R + 360) % 360;
function heightOf(P, A) {      // flight level -> true altitude in this air mass
  if (!A.fl) return A.ft;
  const p = pOfAlt(A.ft), L = P.L; let i = 1; while (i < L.length - 1 && L[i].p > p) i++;
  const a = L[i - 1], b = L[i]; return a.z + (b.z - a.z) * Math.log(a.p / p) / Math.log(a.p / b.p);
}
const parseAlt = s => { const m = /^\s*(FL)?\s*(\d{1,5})\s*(FT)?\s*$/i.exec(s); if (!m) return null; const n = +m[2], fl = !!m[1] || (!m[3] && n < 500); return n ? { fl, ft: fl ? n * 100 : n, txt: fl ? 'FL' + pad(n, 3) : ftxt(n) + ' ft' } : null; };
const iced = q => q.T <= 0 && q.T >= -20 && q.C >= 40;
const cover = c => c < 10 ? 'clear' : c < 31 ? 'FEW' : c < 56 ? 'SCT' : c < 94 ? 'BKN' : 'OVC';
const wx = c => c == null ? '' : c >= 95 ? 'TS' : c >= 85 ? 'SHSN' : c >= 80 ? 'SHRA' : c >= 71 ? 'SN' : c === 66 || c === 67 ? 'FZRA' : c >= 61 ? 'RA' : c === 56 || c === 57 ? 'FZDZ' : c >= 51 ? 'DZ' : c === 45 || c === 48 ? 'FG' : '';
const RANK = ['', 'DZ', 'RA', 'SHRA', 'SN', 'SHSN', 'FG', 'FZDZ', 'FZRA', 'TS'];
function base(P, top) { for (let z = P.elev; z < top; z += 100) if (at(P, z).C >= 55) return z; return null; }
function freezing(P) { let r = null; for (let i = 1; i < P.L.length; i++) { const a = P.L[i - 1], b = P.L[i]; if (a.T > 0 && b.T <= 0) r = lerp(a.z, b.z, a.T / (a.T - b.T)); } return r ?? (P.L[0].T <= 0 ? P.elev : null); }

// ---------- build ----------
async function resolve(id) {
  const v = $(id).value.trim(); await apReady;
  if (!v || /^my location$/i.test(v)) return locate();
  const a = await findPoint(v) || (v.length > 4 && search(v)[0]);
  if (!a) throw Error(`I don't know the airport "${v}". Type its code or part of its name.`);
  $(id).value = a.id || a.c; return { ...a, name: a.c };
}
function locate() {
  return new Promise((ok, no) => {
    if (!navigator.geolocation) return no(Error('This browser gives no location. Type an airport instead.'));
    say('Finding your location…');
    navigator.geolocation.getCurrentPosition(g => {
      const p = { lat: g.coords.latitude, lon: g.coords.longitude, name: 'My location', here: true };
      let b = null, m = 1e9; for (const a of airports) { const d = dist(a, p); if (d < m) { m = d; b = a; } }
      if (b) p.near = m < 1.5 ? `at ${b.c}, ${b.n}` : `${Math.round(m)} nm ${wind8(bearing(b, p))} of ${b.c}, ${b.n}`;
      ok(p);
    }, e => no(Error(e.code === 1 ? 'Location is blocked for this page. Allow it in the browser settings, or type an airport.' : 'Your location could not be found. Try again, or type an airport.')), { timeout: 15000, maximumAge: 300000 });
  });
}
// the whole trip, every point found
async function tripPoints() {
  if (!$('to').value.trim()) throw Error('Where are you going? Fill in To.'); const w = [await resolve('from')];
  for (const v of vias()) { const a = await findPoint(v); if (!a) throw Error(`I don't know the point "${v}".`); w.push({ ...a, name: a.c }); }
  w.push(await resolve('to')); return w;
}
// ---------- METAR and TAF ----------
const ORANGE = '#ff8a00', PINK = '#ff5cc8', HIDE = 6000;      // ceilings above 6,000 ft are left out
const ceil = (cl, vv) => { const b = (cl || []).filter(c => /BKN|OVC|OVX/.test(c.cover) && c.base != null).map(c => c.base); if (vv != null) b.push(vv < 60 ? vv * 100 : vv); return b.length ? Math.min(...b) : null; };
const skyTxt = cl => (cl || []).filter(c => c.base != null).map(c => `${c.cover} ${ftxt(c.base)} ft`).join(', ') || 'no significant cloud';
function metarAt(m) {
  const vv = /\bVV(\d{3})\b/.exec(m.rawOb.split(/ (?:TEMPO|BECMG|RMK) /)[0]);
  return { src: 'METAR', t: m.obsTime * 1000, c: ceil(m.clouds, vv ? +vv[1] * 100 : null), sky: vv && !(m.clouds || []).some(c => c.base != null) ? `sky obscured, vertical visibility ${+vv[1] * 100} ft` : skyTxt(m.clouds), wx: m.wxString || '' };
}
function tafAt(f, t) {      // prevailing state at time t, plus the lowest TEMPO or PROB ceiling
  t /= 1000; if (t < f.validTimeFrom || t >= f.validTimeTo) return null;
  let cl = [], vv = null, wx = '', low = null, ltx = '';
  const temp = (x, k) => { const c = ceil(x.clouds, x.vertVis); if (c != null && (low == null || c < low)) { low = c; ltx = `${k} ${skyTxt(x.clouds)}`; } };
  for (const x of f.fcsts || []) {
    const set = () => { if ((x.clouds || []).length || x.vertVis != null) { cl = x.clouds; vv = x.vertVis; } if (x.wxString) wx = x.wxString; };
    if (/TEMPO|PROB/.test(x.fcstChange || '')) { if (t >= x.timeFrom && t < x.timeTo) temp(x, x.probability ? `PROB${x.probability}` : 'TEMPO'); }
    else if (x.fcstChange === 'BECMG') { if (t >= (x.timeBec ?? x.timeFrom)) set(); else if (t >= x.timeFrom) temp(x, 'becoming'); }
    else if (t >= x.timeFrom) set();
  }
  const c = ceil(cl, vv); return { src: 'TAF', t: t * 1000, c, low: low != null && (c == null || low < c) ? low : null, sky: skyTxt(cl), ltx, wx: wx === 'NSW' ? '' : wx };
}
const wxHeard = new Map();
function getWx(ids) {      // the same fields asked twice within two minutes share one answer
  const k = ids.join(','), o = wxHeard.get(k); if (o && Date.now() - o.t < 12e4) return o.p;
  const p = fetch('wx?ids=' + k).then(r => { if (!r.ok) throw Error('wx'); return r.json(); }); wxHeard.set(k, { t: Date.now(), p }); p.catch(() => wxHeard.delete(k)); if (wxHeard.size > 8) wxHeard.delete(wxHeard.keys().next().value); return p;
}
function wxNear(m, w) {      // the airports whose reports go on the chart
  if (m !== 'route') { const p = w[0]; return airports.filter(a => a.big || a.c === p.c).map(a => ({ a, d: dist(a, p) })).filter(q => q.d < 45).sort((a, b) => a.d - b.d).slice(0, 12); }
  const path = makePath(w), S = Array.from({ length: 240 }, (_, i) => path.pos(path.total * i / 239)), near = [];
  for (const a of airports) if (a.big || w.some(p => p.c === a.c)) { let m = 13, k = -1; S.forEach((p, i) => { if (Math.abs(p.lat - a.lat) < .3) { const d = dist(p, a); if (d < m) { m = d; k = i; } } }); if (k >= 0) near.push({ a, x: k / 239, m, end: w.some(p => p.c === a.c) }); }
  return near.sort((p, q) => q.end - p.end || p.m - q.m).slice(0, 40);
}
const wxEarly = w => { const N = wxNear(mode, w); if (N.length) getWx(N.map(q => q.a.c)); };      // asked while the forecast is on its way
// g.rep = { marks: [{x, id, e, ...state}], line: [{x0, x1, c, low}] (Here), raw: [text] }
let later = null;      // METAR and TAF still on their way: the chart is shown without waiting for them
async function addReports(g, w) {
  try {
    if (g.mode === 'route') {
      const pick = wxNear('route', w); if (!pick.length) return;
      const j = await getWx(pick.map(p => p.a.c)), marks = [], raw = [];
      for (const { a, x, end } of pick) {
        const t = g.t0 + (g.t1 - g.t0) * x, M = j.metar.find(m => m.icaoId === a.c), T = j.taf.find(f => f.icaoId === a.c);
        const s = M && Math.abs(t - M.obsTime * 1000) < 75 * 6e4 ? metarAt(M) : T && tafAt(T, t); if (!s) continue;
        marks.push({ ...s, x, id: a.c, e: (M || T).elev != null ? (M || T).elev * FT : a.e ?? 0, end, at: t }); raw.push(s.src === 'METAR' ? M.rawOb : T.rawTAF);
      }
      const o = marks.map((_, i) => i).sort((a, b) => marks[a].x - marks[b].x); g.rep = { marks: o.map(i => marks[i]), raw: o.map(i => raw[i]) };
    } else {
      const N = wxNear('here', w); if (!N.length) return;
      const j = await getWx(N.map(q => q.a.c)), get = (L) => { for (const { a, d } of N) { const f = L.find(m => m.icaoId === a.c); if (f) return { f, a, d }; } };
      const M = get(j.metar), T = get(j.taf), marks = [], line = [], raw = [], who = [];
      if (M && Date.now() - M.f.obsTime * 1000 < 2 * HOUR) { marks.push({ ...metarAt(M.f), x: clamp((Date.now() - g.t0) / (g.t1 - g.t0), 0, 1), id: M.a.c, e: (M.f.elev ?? 0) * FT, end: true, at: Date.now() }); raw.push(M.f.rawOb); who.push(M); }
      if (T) { raw.push(T.f.rawTAF); who.push(T); for (let t = g.t0; t < g.t1; t += HOUR / 2) { const s = tafAt(T.f, t + HOUR / 4); if (s) line.push({ ...s, x0: (t - g.t0) / (g.t1 - g.t0), x1: Math.min(1, (t + HOUR / 2 - g.t0) / (g.t1 - g.t0)), id: T.a.c, e: (T.f.elev ?? 0) * FT }); } }
      g.rep = { marks, line, raw, far: [...new Set(who.filter(q => q.d > 2).map(q => `${q.a.c} is ${Math.round(q.d)} nm away`))].join(', ') };
    }
  } catch (e) { console.warn(e); g.rep = { fail: true, marks: [], raw: [] }; }
}
// px = { X(0..1), Y(ft AMSL), x0, x1, y0, y1 }
function overlay(c, px) {
  const Q = G.rep; if (!Q || !$('rep').checked) return;
  const bar = (x0, x1, z, col, dash) => { const y = px.Y(z); if (y < px.y0) return null; for (const [w, k] of [[7, '#000'], [4, col]]) { c.beginPath(); c.setLineDash(dash ? [6, 5] : []); c.moveTo(x0, y); c.lineTo(x1, y); c.lineWidth = w; c.strokeStyle = k; c.stroke(); } c.setLineDash([]); return y; };
  const text = (s, x, y, col, al = 'center') => { c.font = '700 12px system-ui'; c.textAlign = al; c.textBaseline = 'middle'; c.lineJoin = 'round'; c.lineWidth = 4; c.strokeStyle = '#000'; c.strokeText(s, x, y); c.fillStyle = col; c.fillText(s, x, y); };
  c.save(); c.lineCap = 'butt';
  for (const k of ['c', 'low']) for (let i = 0, L = Q.line || []; i < L.length;) { let j = i; while (j + 1 < L.length && L[j + 1][k] === L[i][k]) j++; if (L[i][k] != null && L[i][k] <= HIDE) bar(px.X(L[i].x0), px.X(L[j].x1), L[i].e + L[i][k], PINK, k === 'low'); i = j + 1; }
  let end = -99, prev; for (const l of Q.line || []) { if (l.c !== prev && l.c != null && l.c <= HIDE && px.X(l.x0) > end) { const x = clamp(px.X(l.x0) + 2, px.x0 + (Q.marks.length ? 34 : 2), px.x1 - 26); text(pad(l.c / 100, 3), x, px.Y(l.e + l.c) - 11, PINK, 'left'); end = x + 34; } prev = l.c; }
  const used = [], put = [...Q.marks].sort((a, b) => b.end - a.end);
  for (const m of put) {
    const col = m.src === 'METAR' ? ORANGE : PINK, x = clamp(px.X(m.x), px.x0 + 13, px.x1 - 13), g = px.Y(m.e), ok = m.c != null && m.c <= HIDE;
    if (used.some(u => Math.abs(u - x) < 32)) continue; used.push(x);
    c.beginPath(); c.moveTo(x, g); c.lineTo(x, ok ? px.Y(m.e + m.c) : g - 9); for (const [w, k] of [[4, '#000'], [1.8, col]]) { c.lineWidth = w; c.strokeStyle = k; c.stroke(); }
    if (m.low != null && m.low <= HIDE) bar(x - 12, x + 12, m.e + m.low, col, true);
    const y = ok ? bar(x - 13, x + 13, m.e + m.c, col) : null; if (y != null) text(pad(m.c / 100, 3), x, y - 11, col); else { c.beginPath(); c.arc(x, g - 11, 4, 0, 7); c.fillStyle = '#000'; c.fill(); c.beginPath(); c.arc(x, g - 11, 2.8, 0, 7); c.fillStyle = col; c.fill(); }
  }
  c.restore();
}
// The Ogimet picture: its height scale is read from the grid lines drawn in it
let OG = null;
function readOgimet() {
  const im = $('pic'), c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0);
  const W = c.width, D = x.getImageData(0, 0, W, 416).data, at = (i, j) => (j * W + i) * 4, grey = o => Math.abs(D[o] - 130) < 7 && Math.abs(D[o + 1] - 130) < 7 && Math.abs(D[o + 2] - 130) < 7;
  OG = null; if (W !== 896) return; const skip = new Set(); for (let i = 66; i < 831; i++) { let n = 0; for (let j = 33; j < 416; j++) n += grey(at(i, j)); if (n > 150) skip.add(i); }
  const R = []; for (let j = 33; j < 416; j++) { let n = 0; for (let i = 66; i < 831; i++) if (!skip.has(i)) n += grey(at(i, j)); if (n > 90) R.push(j); }
  R.splice(11); if (R.length < 11 || R.some((v, i) => i > 1 && v - R[i - 1] < R[i - 1] - R[i - 2])) return;      // 550 to 50, wider and wider; flat ground can look like one more line below
  const lo = G.mode === 'here' ? G.elev : 0, a = 5000 - lo, b = 10000 - lo, p = (416 - R[10]) / a, q = (416 - R[9]) / b, k2 = (q - p) / (b - a), k1 = p - k2 * a, ft = z => k1 * (z - lo) + k2 * (z - lo) ** 2;
  const Y = z => { if (z <= 5000) return 416 - ft(z); const i = Math.min(10, Math.ceil(z / 5000)); return lerp(R[11 - i + 1], R[11 - i], (z - (i - 1) * 5000) / 5000); };
  const cloudy = (i, j) => { const o = at(i, j), m = Math.min(D[o], D[o + 1], D[o + 2]); return m >= 185 && Math.max(D[o], D[o + 1], D[o + 2]) - m <= 6; };
  OG = { X: f => 64 + f * 768, Y, base(f, e) {      // lowest cloud painted over most of a 28 px wide strip
    const m = Math.round(64 + f * 768), A = Math.max(66, m - 14), B = Math.min(831, m + 14), top = Math.round(Y(e + HIDE)); for (let j = 415; j > top; j--) { let n = 0; for (let i = A; i < B; i++) n += cloudy(i, j); if (n >= (B - A) / 2) { let z = lo; while (Y(z) > j) z += 50; return Math.max(0, z - e); } } return null; } };
}
function drawOgi() {
  const cv = $('ov'), im = $('pic'); if (!G || !G.img || !im.clientWidth) return; const w = im.clientWidth, h = im.clientHeight, d = Math.min(devicePixelRatio || 1, 3), k = w / 896;
  cv.width = w * d; cv.height = h * d; cv.style.width = w + 'px'; cv.style.height = h + 'px'; if (!OG) return; const c = cv.getContext('2d'); c.scale(d, d);
  overlay(c, { X: f => OG.X(f) * k, Y: z => OG.Y(z) * k, x0: 64 * k, x1: 832 * k, y0: 32 * k, y1: 416 * k });
}
function reports() {
  const Q = G.rep, box = $('reps'), on = Q && (Q.marks.length || (Q.line || []).length); $('repbox').hidden = !on; box.replaceChildren();
  if (!on) { if (Q) box.textContent = Q.fail ? 'METAR and TAF could not be loaded.' : 'No METAR or TAF along here.'; return; }
  const chart = (x, e) => G.img ? OG && OG.base(x, e) : (() => { const P = near(x), b = base(P, e + HIDE); return b == null ? null : Math.max(0, b - e); })();
  const list = [...Q.marks]; for (const l of Q.line || []) { const p = list[list.length - 1]; if (l.src === 'TAF' && (!p || p.src !== 'TAF' || p.sky !== l.sky || p.ltx !== l.ltx)) list.push({ ...l, x: (l.x0 + l.x1) / 2, at: l.t - HOUR / 4 }); }
  let yes = 0, n = 0;
  for (const m of list) {
    const li = document.createElement('li'), a = document.createElement('b'), t = document.createElement('div'), v = document.createElement('div'); a.textContent = m.id; a.className = m.src === 'METAR' ? 'm' : 't';
    t.textContent = `${m.src} ${m.src === 'METAR' ? zulu(m.t) : 'from ' + (G.mode === 'here' ? day(m.at) + ' ' : '') + zulu(m.at)}: ${m.sky}${m.wx ? ', ' + m.wx : ''}${m.low != null ? `. ${m.ltx[0].toUpperCase() + m.ltx.slice(1)}` : ''}`;
    if (m.src === 'TAF' && G.mode === 'route') t.textContent = t.textContent.replace('from', 'for');
    if (!G.img || OG) {
      const b = chart(m.x, m.e), c = m.c != null && m.c <= HIDE ? m.c : null, r = b == null ? 0 : Math.round(b / 100) * 100; let good = false, s;
      if (c == null && b == null) { good = true; s = 'Chart agrees'; } else if (c == null) s = `Chart shows cloud from ${ftxt(r)} ft`; else if (b == null) s = 'Chart shows no low cloud'; else { good = Math.abs(b - c) <= 500; s = `Chart ${good ? 'agrees' : b > c ? 'is too high' : 'is lower'}: ${ftxt(r)} ft`; }
      n++; yes += good; v.textContent = s; v.className = good ? 'ok' : 'bad';
    }
    const d = document.createElement('div'); d.append(t, v); li.append(a, d); box.append(li);
  }
  const h = document.createElement('p'); h.className = 'note'; h.textContent = `${n ? `The chart agrees with ${yes} of ${n} reports. ` : 'The height scale of this chart could not be read, so nothing is drawn on it. '}Heights are above the airport; "agrees" means within 500 ft, or no cloud below 6,000 ft in both.${Q.far ? ' ' + Q.far + '.' : ''}`; box.append(h);
  const D = document.createElement('details'), S = document.createElement('summary'); S.textContent = 'Full text'; D.append(S); for (const t of Q.raw) { const p = document.createElement('p'); p.textContent = t; D.append(p); } box.append(D);
}

// ---------- the real Ogimet chart, fetched by server.py ----------
const gsOf = (q, brg, tas) => { const b = brg * R, tail = q.u * Math.sin(b) + q.v * Math.cos(b), x = q.u * Math.cos(b) - q.v * Math.sin(b); return { gs: Math.max(20, Math.sqrt(Math.max(0, tas * tas - x * x)) + tail), tail }; };
const hm = ms => { const m = Math.round(ms / 6e4); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${pad(m % 60)}`; };
const toMin = t => Math.round(t / 6e4) * 6e4;
const windTxt = k => Math.abs(k) < 1 ? 'no wind component' : `${Math.round(Math.abs(k))} kt ${k > 0 ? 'tailwind' : 'headwind'}`;
// flight time for the Ogimet chart, with GFS wind at cruise level (a small request)
async function flight(path, dep, A, tas) {
  const plain = { ms: path.total / tas * HOUR, tail: null };
  try {
    const P = pOfAlt(A.ft), i = clamp(LEVELS.findIndex(l => l <= P), 1, LEVELS.length - 1), lv = [LEVELS[i - 1], LEVELS[i]], q = clamp(Math.log(lv[0] / P) / Math.log(lv[0] / lv[1]), 0, 1);
    const n = clamp(Math.round(path.total / 20) + 1, 4, 24), pts = Array.from({ length: n }, (_, k) => path.pos(path.total * (k + .5) / n)), hrs = Math.min(60, Math.ceil(path.total / tas * 1.6) + 2);
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${pts.map(p => p.lat.toFixed(2))}&longitude=${pts.map(p => p.lon.toFixed(2))}&hourly=${lv.flatMap(p => [`wind_speed_${p}hPa`, `wind_direction_${p}hPa`])}&models=gfs_seamless&start_hour=${iso(dep)}&end_hour=${iso(dep + hrs * HOUR)}&wind_speed_unit=kn&timezone=GMT`, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) return plain; const d = [].concat(await r.json()); let t = 0, sum = 0;
    for (let k = 0; k < n; k++) {
      const H = d[k].hourly, f = clamp(t, 0, hrs - .001), a = Math.floor(f), uv = (l, j) => { const w = H[`wind_speed_${l}hPa`][j], g = H[`wind_direction_${l}hPa`][j]; if (w == null || g == null) throw Error('gap'); return [-w * Math.sin(g * R), -w * Math.cos(g * R)]; };
      const c = [0, 1].map(m => lerp(lerp(uv(lv[0], a)[m], uv(lv[0], a + 1)[m], f - a), lerp(uv(lv[1], a)[m], uv(lv[1], a + 1)[m], f - a), q)), g = gsOf({ u: c[0], v: c[1] }, pts[k].brg, tas);
      t += path.total / n / g.gs; sum += g.tail / n;
    }
    return { ms: t * HOUR, tail: sum };
  } catch { return plain; }
}

async function ogimet() {
  let w, t0 = Math.floor(Date.now() / HOUR) * HOUR, h, fl = 100, A, tas, nm = 0, F, air = null, airFail = '', side; const swaps = [];
  const no = new Set(), pick = (p, soft) => {      // Ogimet only knows bigger airports
    let b = null, m = 60; for (const a of airports) if (a.big && !no.has(a.c)) { const d = dist(a, p); if (d < m) { m = d; b = a; } }
    if (!b && !soft) throw Error('Ogimet knows no airport near ' + (p.here ? 'you' : p.c) + '. Choose another chart.');
    return b;
  };
  // Ogimet draws between bigger airports only, ten at most. Any other point goes to the nearest one, or is left out when the straight line passes closer to it.
  let use, src; const out = [], fit = w => {
    const L = w.map(p => ({ p, u: /^[A-Z]{4}$/.test(p.c) && !p.here && findAp(p.c) ? p : null })), last = L.length - 1, drop = i => out.push(L.splice(i, 1)[0].p.c);
    for (const q of [L[0], L[last]]) q.u ||= pick(q.p); for (let i = last - 1; i > 0; i--) if (!L[i].u) { const q = L[i], a = L[i - 1].u || L[i - 1].p, u = pick(q.p, true); if (!u || offLeg(q.p, a, L[i + 1].u) <= dist(u, q.p)) drop(i); else q.u = u; }
    while (L.length > 10) { let b = 1, m = 1e9; for (let i = 1; i < L.length - 1; i++) { const d = offLeg(L[i].p, L[i - 1].u, L[i + 1].u); if (d < m) { m = d; b = i; } } drop(b); } use = L.map(q => q.u); src = L.map(q => q.p); out.reverse();
  };
  if (mode === 'here') { w = [await resolve('place')]; h = Math.min(+$('span').value, 87);
    side = (async () => { try {      // the forecast for turbulence, while Ogimet draws
      const [q] = await weather([w[0]], t0, t0 + h * HOUR, 'gfs_seamless', 18000, false), cols = []; for (let k = 0; k <= h; k++) { const P = profile(q, k); if (P) cols.push({ ...P, t: t0 + k * HOUR, x: k / h }); } if (cols.length < 4) throw Error('No forecast here.');
      air = { mname: 'GFS', cols, ter: [cols[0].elev, cols[0].elev], top: 18000, t0, t1: t0 + h * HOUR }; air.noRel = !await Trip.addTurb(cols, [w[0]]);
    } catch (e) { console.warn(e); air = null; airFail = 'The turbulence forecast could not be loaded. ' + e.message; } })();
  }
  else {
    A = parseAlt($('alt').value); tas = +$('tas').value;
    if (!A || A.ft > 50000 || A.ft < 1000) throw Error('Give an altitude such as 5500 or FL095.');
    if (!(tas >= 30 && tas <= 700)) throw Error('Give a true airspeed between 30 and 700 kt.');
    w = await tripPoints(); const path = makePath(w); fit(w); nm = path.total; if (nm < 3) throw Error('Departure and destination are the same place. Use the Here tab.');
    say('Working out the flight time…'); wxEarly(use); t0 = Math.max(+$('dep').value, t0); 
    try {
      const top = airTop(A), r = await along3(path, t0, A, tas, 'gfs_seamless', 'GFS', 18000, false); F = { ms: r.t - t0, tail: r.hw };
      air = { mname: 'GFS', cols: r.cols, ter: r.ter || r.cols.map(c => c.elev), top, A, total: nm, t0, t1: r.t, wp: w.map((p, i) => ({ x: path.at[i] / nm, n: p.here ? 'Me' : p.c, lat: p.lat, lon: p.lon })) }; await addAir(air, r, A, tas);
    } catch (e) { console.warn(e); air = null; airFail = 'The best level and turbulence could not be worked out. ' + e.message; }
    F ||= await flight(path, t0, A, tas); h = Math.max(1, Math.round(F.ms / HOUR)); fl = Math.round(A.ft / 100);
  }
  if (side) { fit(w); wxEarly(use); }
  for (let go = 0; ; go++) {
    const codes = use.map(p => p.c).filter((c, i, a) => c !== a[i - 1]);
    if (mode === 'route' && codes.length < 2) throw Error('This trip starts and ends at the same Ogimet airport. Choose one of the "My chart" options: they follow your exact route.');
    say('Asking Ogimet for the chart…');
    let r; try { r = await fetch(`ogimet?icao=${codes.join('_')}&fl=${fl}&t0=${t0 / 1000}&h=${h}`); } catch { throw Error('No connection. Try again when you have signal.'); }
    if (r.ok && r.headers.get('content-type') === 'image/png') {
      const b = await r.blob(), img = await new Promise(k => { const f = new FileReader(); f.onload = () => k(f.result); f.readAsDataURL(b); });
      use.forEach((p, i) => { const w = src; if (p.c !== w[i].c) swaps.push(w[i].here ? `your position is shown as ${p.c} (${p.n}), ${Math.round(dist(p, w[i]))} nm away` : `${w[i].c} is not in Ogimet, so ${p.c} (${p.n}), ${Math.round(dist(p, w[i]))} nm away, is used`); }); if (out.length) swaps.push(`Ogimet flies straight past ${out.join(', ')}`); if (mode === 'route' && swaps.length) swaps.push('for the exact route, choose one of the "My chart" options');
      say('Finishing the chart…'); await side; const t1 = t0 + h * HOUR, s = swaps.join('; ');
      const g = { mode, img, air, airFail, t0, t1, elev: use[0].e ?? 0, made: Date.now(), title: w.map(p => p.here ? 'My location' : p.c).join(' → '),
        sub: mode === 'here' ? `From ${day(t0)} ${zulu(t0)} to ${day(t1)} ${zulu(t1)}` : `${day(t0)}, off ${zulu(t0)}, arriving ${zulu(toMin(t0 + F.ms))}. ${Math.round(nm)} nm in ${hm(F.ms)} at ${tas} kt, ${A.txt}, ${F.tail == null ? 'wind not included' : windTxt(F.tail)}. Ogimet draws whole hours, so its chart runs ${zulu(t0)} to ${zulu(t1)}.`,
        short: s ? s[0].toUpperCase() + s.slice(1) + '.' : '' };
      later = addReports(g, use); return g;
    }
    if (!(r.headers.get('content-type') || '').includes('json')) throw Error('This copy of the app has no Ogimet server. Choose one of the "My chart" options.');
    const e = await r.json().catch(() => ({})), i = use.findIndex(p => p.c === e.icao);
    if (e.error === 'unknown' && i >= 0 && go < 6) { no.add(e.icao); use[i] = pick(src[i]); continue; }
    throw Error({ toofar: 'Ogimet stops about 90 hours ahead. Choose an earlier departure or another chart.', busy: 'Too many Ogimet charts in the last hour. Try later or choose another chart.' }[e.error] || 'Ogimet did not give a chart. Try again, or choose another chart.');
  }
}
// weather over the trip: one column every few miles, each at the time it is passed
async function along3(path, dep, A, tas, model, mname, top, wait = true) {
  const n = wait ? clamp(Math.round(path.total / 8) + 1, 8, 28) : clamp(Math.round(path.total / 11) + 1, 8, 18), pts = Array.from({ length: n }, (_, i) => { const d = path.total * i / (n - 1); return { ...path.pos(d), d }; }), hrs = Math.min(40, Math.ceil(path.total / tas * 1.6) + 2);
  const [ws, ter] = await Promise.all([weather(pts, dep, dep + hrs * HOUR, model, Math.max(top, A.ft, +$('maxalt').value), wait), terrain(path).catch(() => null)]);
  const memo = new Map(), one = (i, k) => { const m = i * 100 + k; if (!memo.has(m)) memo.set(m, profile(ws[i], k)); return memo.get(m); };
  const col = (i, tt) => {      // blend the two hours around the time overhead
    const f = clamp((tt - dep) / HOUR, 0, hrs), k = Math.min(Math.floor(f), hrs - 1), a = one(i, k), b = one(i, k + 1), q = f - k;
    if (!a || !b) throw Error(`${mname} does not cover this route at that time. Choose another model or an earlier departure.`);
    const near = q < .5 ? a : b; if (a.L.length !== b.L.length || a.K.length !== b.K.length) return { ...near };
    const mixAll = (A, B) => A.map((l, j) => { const o = {}; for (const m in l) o[m] = lerp(l[m], B[j][m], q); return o; });
    return { ...near, gust: a.gust == null || b.gust == null ? near.gust : lerp(a.gust, b.gust, q), L: mixAll(a.L, b.L), K: mixAll(a.K, b.K) };
  };
  let t = dep, hw = 0; const cols = [];
  for (let i = 0; i < n; i++) {
    if (i) t += (pts[i].d - pts[i - 1].d) / cols[i - 1].gs * HOUR;
    const P = col(i, t), z = heightOf(P, A); cols.push({ ...P, ...gsOf(at(P, z), pts[i].brg, tas), t, x: i / (n - 1), d: pts[i].d, zc: z }); hw += cols[i].tail / n;
  }
  const near = new Map(), prof = (i, tt) => { const m = i + '/' + Math.round((tt - dep) / 9e5); if (!near.has(m)) near.set(m, col(i, tt)); return near.get(m); };      // to the quarter hour
  return { cols, ter, t, hw, D: { pts, total: path.total, dep, prof } };
}
const airTop = A => [10000, 18000, 30000, 45000].find(v => v * .95 >= Math.max(A.ft, Math.min(+$('maxalt').value, A.ft + 8000))) || 45000;
async function addAir(g, r, A, tas) { g.noRel = !await Trip.addTurb(g.cols, r.D.pts); g.lv = await Trip.levels(r.D, g.cols, g.ter, A, tas, +$('maxalt').value, $('rules').value === 'ifr'); }
async function build() {
  if ($('source').value === 'ogimet') return ogimet();
  const top = +$('top').value, model = $('source').value, mname = $('source').selectedOptions[0].text.replace('My chart: ', '');
  const g = { mode, top, mname, made: Date.now(), south: false };
  if (mode === 'here') {
    const p = await resolve('place'); say('Getting the forecast…'); wxEarly([p]); Trip.relief([p]).catch(() => { });
    const n = +$('span').value, t0 = Math.floor(Date.now() / HOUR) * HOUR;
    g.south = p.lat < 0; const [w] = await weather([p], t0, t0 + n * HOUR, model, top);
    g.cols = []; for (let k = 0; k <= n; k++) { const P = profile(w, k); if (P) g.cols.push({ ...P, t: t0 + k * HOUR }); }
    if (g.cols.length < 4) throw Error(`${mname} has no data here. Choose another model.`);
    const e = g.cols[g.cols.length - 1].t; g.cols.forEach(c => c.x = (c.t - t0) / (e - t0));
    g.t0 = t0; g.t1 = e; g.title = p.here ? 'My location' : `${p.c} ${p.n}`;
    g.sub = `${p.near ? p.near[0].toUpperCase() + p.near.slice(1) + '. ' : ''}From ${day(t0)} ${zulu(t0)}, ${mname}`;
    if (e < t0 + n * HOUR) g.short = `${mname} stops at ${day(e)} ${zulu(e)}.`;
    g.ter = [g.cols[0].elev, g.cols[0].elev]; g.noRel = !await Trip.addTurb(g.cols, [p]); later = addReports(g, [p]);
  } else {
    const A = parseAlt($('alt').value), tas = +$('tas').value;
    if (!A || A.ft > 51000) throw Error('Give an altitude such as 5500 or FL095.');
    if (!(tas >= 30 && tas <= 700)) throw Error('Give a true airspeed between 30 and 700 kt.');
    const w = await tripPoints(); g.south = w[0].lat < 0;
    const path = makePath(w); if (path.total < 3) throw Error('Departure and destination are the same place. Use the Here tab.');
    say('Getting the forecast and terrain…'); wxEarly(w);
    const dep = Math.max(+$('dep').value, Math.floor(Date.now() / HOUR) * HOUR), { cols, ter, t, hw, D } = await along3(path, dep, A, tas, model, mname, top); g.cols = cols;
    g.ter = ter || g.cols.map(c => c.elev); if (!ter) g.short = 'Terrain tiles did not load: the ground shown is the coarse model ground, without peaks.';
    g.A = A; g.total = path.total; g.t0 = dep; g.t1 = t; g.tail = hw;
    g.wp = w.map((p, i) => ({ x: path.at[i] / path.total, n: p.here ? 'Me' : p.c, lat: p.lat, lon: p.lon }));
    g.title = w.map(p => p.here ? 'My location' : p.c).join(' → ');
    g.tbTop = airTop(A); await addAir(g, { D }, A, tas);
    g.sub = `${day(dep)}, off ${zulu(dep)}, arriving ${zulu(toMin(t))}. ${Math.round(path.total)} nm, ${A.txt}, ${tas} kt. ${mname}`;
    later = addReports(g, w);
    if (w.length === 2 && w.every(p => !p.here && findAp(p.c)?.big)) g.ogi = `https://www.ogimet.com/display_gramet.php?lang=en&hini=${Math.max(0, Math.round((dep - Date.now()) / HOUR))}&tref=${Math.floor(Date.now() / 1000)}&hfin=${Math.max(1, Math.round((t - Date.now()) / HOUR))}&fl=${Math.max(100, Math.round(top / 100))}&hl=3000&aero=yes&wmo=${w[0].c}_${w[1].c}&submit=submit`;
  }
  return g;
}

// column data at any x (0..1), blended between neighbours
function locX(x) { const C = G.cols; let i = 1; while (i < C.length - 1 && C[i].x < x) i++; return [C[i - 1], C[i], clamp((x - C[i - 1].x) / (C[i].x - C[i - 1].x), 0, 1)]; }
function mix(x, z) { const [a, b, f] = locX(x), p = at(a, z), q = at(b, z), o = {}; for (const k in p) o[k] = lerp(p[k], q[k], f); return o; }
const near = x => { const [a, b, f] = locX(x); return f < .5 ? a : b; };
const val = (k, x) => { const [a, b, f] = locX(x); return lerp(a[k], b[k], f); };
const ground = x => { const n = G.ter.length - 1, i = Math.min(Math.floor(x * n), n - 1); return lerp(G.ter[i], G.ter[i + 1], x * n - i); };

// ---------- facts ----------
function facts() {
  const C = G.cols, F = [], range = a => { const lo = Math.round(Math.min(...a) / 100) * 100, hi = Math.round(Math.max(...a) / 100) * 100; return hi - lo < 300 ? `${ftxt(lo)} ft` : `${ftxt(lo)} to ${ftxt(hi)} ft`; };
  const when = i => G.mode === 'here' ? `${day(C[i].t)} ${zulu(C[i].t)}` : `${Math.round(C[i].d)} nm`;
  const runs = ok => { const r = []; C.forEach((c, i) => { if (ok(c)) { const l = r[r.length - 1]; l && l[1] === i - 1 ? l[1] = i : r.push([i, i]); } }); return r.slice(0, 3).map(([a, b]) => a === b ? `near ${when(a)}` : `${when(a)} to ${when(b)}`).join(', ') + (r.length > 3 ? ` and ${r.length - 3} more` : ''); };
  if (G.mode === 'route') {
    F.push(['Flight time', `${hm(G.t1 - G.t0)}, average ${windTxt(G.tail)}`]);
    const cl = runs(c => at(c, c.zc).C >= 55), ic = runs(c => iced(at(c, c.zc)));
    F.push([`At ${G.A.txt}`, (cl ? `in cloud ${cl}` : 'clear of BKN/OVC cloud') + (ic ? `; icing risk ${ic}` : '; no icing expected'), !!ic]);
    let gap = 1e9, gx = 0, hi = 0, hx = 0; G.ter.forEach((h, i) => { const x = i / (G.ter.length - 1), d = val('zc', x) - h; if (h > hi) { hi = h; hx = x; } if (x > .06 && x < .94 && d < gap) { gap = d; gx = x; } });
    F.push(['Terrain', `highest about ${ftxt(Math.round(hi / 100) * 100)} ft at ${Math.round(hx * G.total)} nm; ${gap < 0 ? 'your altitude is below the ground' : `least clearance about ${ftxt(Math.round(gap / 100) * 100)} ft`} at ${Math.round(gx * G.total)} nm`, gap < 1000]);
  }
  const fz = C.map(freezing).filter(z => z != null); F.push(['0 °C level', fz.length ? range(fz) : 'above the chart']);
  const bs = C.map(c => base(c, G.top)), have = bs.filter(b => b != null);
  F.push(['BKN/OVC base', have.length ? `lowest ${ftxt(Math.round(Math.min(...have) / 100) * 100)} ft AMSL${have.length < C.length ? `, ${runs(c => base(c, G.top) != null)}` : ''}` : `none below ${ftxt(G.top)} ft`]);
  const by = {}; C.forEach(c => { const k = wx(c.code); if (k) by[k] = 1; });
  F.push(['Weather', Object.keys(by).length ? Object.keys(by).map(k => `${k} ${runs(c => wx(c.code) === k)}`).join('; ') : 'none significant', !!(by.TS || by.FZRA || by.FZDZ)]);
  const gu = C.filter(c => c.gust != null); if (gu.length) { const m = gu.reduce((a, b) => b.gust > a.gust ? b : a); F.push(['Strongest gust', `${Math.round(m.gust)} kt at the surface, ${when(C.indexOf(m))}`]); }
  $('facts').replaceChildren(...F.map(([a, b, bad]) => { const li = document.createElement('li'), s = document.createElement('span'), v = document.createElement('div'); s.textContent = a; v.textContent = b; if (bad) v.className = 'bad'; li.append(s, v); return li; }));
}

// ---------- drawing ----------
let box = null;
let snap = null;
function draw() {
  if (!G || G.img) return;
  const cv = $('cv'), W = cv.parentElement.clientWidth, land = innerWidth > innerHeight, H = Math.round(land ? clamp(innerHeight - 20, 300, 640) : clamp(innerHeight * .62, 380, 600)), dpr = Math.min(devicePixelRatio || 1, 3);
  cv.width = W * dpr; cv.height = H * dpr; cv.style.height = H + 'px';
  const c = cv.getContext('2d'); c.scale(dpr, dpr);
  const css = getComputedStyle(document.body), ink = css.color, bg = css.backgroundColor, soft = getComputedStyle($('sub')).color;
  const x0 = 36, x1 = W - 10, y0 = 8, y1 = H - 92, pw = x1 - x0, ph = y1 - y0, top = G.top;
  const X = f => x0 + f * pw, Y = z => y1 - z / top * ph; box = { x0, x1, y0, y1, pw, ph };
  c.fillStyle = bg; c.fillRect(0, 0, W, H);
  c.save(); c.beginPath(); c.rect(x0, y0, pw, ph); c.clip();
  let g = c.createLinearGradient(0, y0, 0, y1); g.addColorStop(0, '#4b8ac4'); g.addColorStop(1, '#94c3e6'); c.fillStyle = g; c.fillRect(x0, y0, pw, ph);

  clouds(c, x0, y0, pw, ph, top, dpr);
  // field grid, bottom row first
  const NX = Math.round(pw / 3), NZ = Math.round(ph / 3), T = [], ice = document.createElement('canvas'); ice.width = NX; ice.height = NZ;
  const im2 = new ImageData(NX, NZ);
  for (let i = 0; i < NX; i++) for (let j = 0; j < NZ; j++) {
    const q = mix(i / (NX - 1), j / (NZ - 1) * top), o = ((NZ - 1 - j) * NX + i) * 4; (T[i] ||= [])[j] = q.T;
    if (iced(q)) im2.data.set([122, 31, 162, 255], o);
  }
  // icing hatch
  ice.getContext('2d').putImageData(im2, 0, 0);
  const ho = document.createElement('canvas'); ho.width = pw * dpr; ho.height = ph * dpr; const hc = ho.getContext('2d'); hc.scale(dpr, dpr);
  hc.drawImage(ice, 0, 0, pw, ph); hc.globalCompositeOperation = 'source-in';
  const pt = document.createElement('canvas'); pt.width = ho.width; pt.height = ho.height; const pc = pt.getContext('2d'); pc.scale(dpr, dpr); pc.fillStyle = 'rgba(122,31,162,.12)'; pc.fillRect(0, 0, pw, ph); pc.strokeStyle = 'rgba(122,31,162,.75)'; pc.lineWidth = 1.2; pc.beginPath(); for (let s = -ph; s < pw; s += 8) { pc.moveTo(s, ph); pc.lineTo(s + ph, 0); } pc.stroke();
  hc.drawImage(pt, 0, 0, pw, ph); c.drawImage(ho, x0, y0, pw, ph);

  // rain and snow
  for (let x = 4, i = 0; x < pw; x += 7, i++) {
    const f = x / pw, n = near(f); if (n.rain < .05) continue;
    const zb = base(n, top) ?? n.elev + 5000, step = n.rain > 2 ? 9 : n.rain > .5 ? 14 : 22;
    for (let y = Y(Math.min(zb, top)) + (i * 5 % step); y < y1; y += step) {
      const warm = mix(f, (y1 - y) / ph * top).T > 0; c.strokeStyle = c.fillStyle = '#0b3f9e'; c.lineWidth = 1.3;
      c.beginPath(); if (warm) { c.moveTo(x0 + x, y); c.lineTo(x0 + x - 2, y + 6); c.stroke(); } else { c.arc(x0 + x, y, 1.5, 0, 7); c.fill(); }
    }
  }
  // isotherms
  const gx = i => x0 + i / (NX - 1) * pw, gy = j => y1 - j / (NZ - 1) * ph, dT = top <= 18000 ? 5 : 10, labels = [];
  for (let t = -80; t <= 45; t += dT) {
    c.beginPath(); let any = false;
    for (let i = 0; i < NX - 1; i++) for (let j = 0; j < NZ - 1; j++) {
      const v = [T[i][j] - t, T[i + 1][j] - t, T[i + 1][j + 1] - t, T[i][j + 1] - t], P = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]], cr = [];
      for (let e = 0; e < 4; e++) { const a = v[e], b = v[(e + 1) % 4]; if ((a > 0) !== (b > 0)) { const f = a / (a - b), p = P[e], q = P[(e + 1) % 4]; cr.push([gx(lerp(p[0], q[0], f)), gy(lerp(p[1], q[1], f))]); } }
      for (let e = 0; e + 1 < cr.length; e += 2) { c.moveTo(...cr[e]); c.lineTo(...cr[e + 1]); any = true; }
    }
    if (!any) continue;
    c.strokeStyle = t ? 'rgba(20,50,80,.55)' : '#c8102e'; c.lineWidth = t ? 1 : 2.6; c.stroke();
    const i = Math.round(NX * .93); for (let j = NZ - 2; j > 0; j--) if ((T[i][j] > t) !== (T[i][j + 1] > t)) { labels.push([gx(i), gy(j), t]); break; }
  }
  // terrain
  c.beginPath(); c.moveTo(x0, y1 + 2); G.ter.forEach((h, i) => c.lineTo(X(i / (G.ter.length - 1)), Math.min(Y(h), y1 - 1))); c.lineTo(x1, y1 + 2); c.closePath(); c.fillStyle = '#5d4a37'; c.fill(); c.strokeStyle = '#2f2419'; c.lineWidth = 1; c.stroke();
  // wind barbs
  const nb = Math.max(4, Math.floor(pw / 44)), nr = Math.max(5, Math.floor(ph / 46));
  for (let i = 0; i < nb; i++) for (let j = 0; j < nr; j++) { const f = (i + .5) / nb, z = (j + .5) / nr * top; if (z > ground(f) + top * .025) { const q = mix(f, z); barb(c, X(f), Y(z), spd(q), dirn(q), G.south); } }
  // labels on isotherms
  c.font = '600 11px system-ui'; c.textAlign = 'center'; c.textBaseline = 'middle'; let ly = -99;
  for (const [x, y, t] of labels.sort((a, b) => (a[2] === 0 ? -1 : b[2] === 0 ? 1 : a[1] - b[1]))) { if (labels.some(l => l.done && Math.abs(l[1] - y) < 14)) continue; labels.find(l => l[2] === t).done = 1; if (y < y0 + 7) continue; halo(c, t + '°', x, y, t ? '#14324f' : '#a80c24'); }
  // planned altitude
  if (G.mode === 'route') {
    c.beginPath(); G.cols.forEach((k, i) => i ? c.lineTo(X(k.x), Y(k.zc)) : c.moveTo(X(k.x), Y(k.zc))); c.strokeStyle = '#fff'; c.lineWidth = 5; c.stroke(); c.strokeStyle = '#111'; c.lineWidth = 2.4; c.stroke();
    if (G.cols[0].zc < top) { c.textAlign = 'left'; halo(c, G.A.txt, x0 + 6, Y(G.cols[0].zc) - 11, '#111'); }
  }
  for (const k of G.cols) if (k.code >= 95) { const x = X(k.x), y = y0 + 6; c.beginPath(); [[2, 0], [-5, 12], [0, 12], [-3, 22], [6, 8], [1, 8], [5, 0]].forEach(([a, b], i) => i ? c.lineTo(x + a, y + b) : c.moveTo(x + a, y + b)); c.closePath(); c.fillStyle = '#ffd400'; c.fill(); c.strokeStyle = '#111'; c.lineWidth = 1; c.stroke(); }
  overlay(c, { X, Y, x0, x1, y0, y1 });
  c.restore();

  // altitude axis
  c.font = '12px system-ui'; c.fillStyle = soft; c.textAlign = 'right'; c.textBaseline = 'middle';
  const dz = top <= 10000 ? 1000 : top <= 18000 ? 2000 : 5000;
  for (let z = 0; z <= top; z += dz) { c.fillStyle = soft; c.fillText(z ? z / 1000 : 'ft', x0 - 5, clamp(Y(z), y0 + 5, y1 - 2)); if (z && z < top) { c.fillStyle = 'rgba(255,255,255,.28)'; c.fillRect(x0, Y(z), pw, 1); } }
  c.save(); c.translate(8, (y0 + y1) / 2); c.rotate(-Math.PI / 2); c.textAlign = 'center'; c.fillStyle = soft; c.font = '11px system-ui'; c.fillText('1,000 ft AMSL', 0, 0); c.restore();
  // night bar
  for (let i = 0; i < pw; i++) if (near(i / pw).day === 0) { c.fillStyle = '#16263a'; c.fillRect(x0 + i, y1 + 1, 1.5, 4); } else if (near(i / pw).day === 1) { c.fillStyle = '#f2c14e'; c.fillRect(x0 + i, y1 + 1, 1.5, 4); }
  // bottom rows
  const row = (y, l) => { c.textAlign = 'left'; c.fillStyle = soft; c.font = '11px system-ui'; c.fillText(l, 3, y); };
  const n = Math.max(4, Math.floor(pw / 48)); c.textBaseline = 'middle';
  row(y1 + 50, 'Wx'); row(y1 + 66, 'Sfc'); row(y1 + 81, 'kt');
  for (let i = 0; i < n; i++) {
    const f = (i + .5) / n, k = near(f), s = k.L[0]; c.textAlign = 'center'; c.fillStyle = ink; c.font = '600 12px system-ui';
    const w = G.cols.filter(q => q.x >= i / n && q.x <= (i + 1) / n).concat(k).map(q => wx(q.code)).sort((a, b) => RANK.indexOf(b) - RANK.indexOf(a))[0]; c.fillText(w || '·', X(f), y1 + 50); c.font = '12px system-ui';
    c.fillText(pad((Math.round(dirn(s) / 10) * 10) || 360, 3) + '°', X(f), y1 + 66); c.fillText(Math.round(spd(s)) + (k.gust > spd(s) + 9 ? 'G' + Math.round(k.gust) : ''), X(f), y1 + 81);
  }
  c.fillStyle = ink; c.font = '600 12px system-ui';
  if (G.mode === 'route') {
    let last = -99; const W2 = [...G.wp]; W2.forEach((p, i) => { const x = X(p.x), e = i === W2.length - 1; if (!e && (x - last < 50 || (i && x1 - x < 50))) return; last = x; c.textAlign = i === 0 ? 'left' : e ? 'right' : 'center'; c.fillText(tag(p.n), x, y1 + 15); c.font = '12px system-ui'; c.fillText(zulu(val('t', p.x)), x, y1 + 30); c.font = '600 12px system-ui'; });
    c.font = '12px system-ui'; c.fillStyle = soft; c.textAlign = 'center'; for (const f of [.25, .5, .75]) if (G.wp.every(p => Math.abs(p.x - f) * pw > 48)) { c.fillText(Math.round(f * G.total) + ' nm', X(f), y1 + 15); c.fillText(zulu(val('t', f)), X(f), y1 + 30); }
  } else {
    const hrs = (G.t1 - G.t0) / HOUR, st = [1, 2, 3, 6, 12, 24].find(s => pw / hrs * s > 36) || 24; let first = true;
    for (let t = Math.ceil(G.t0 / HOUR / st) * st * HOUR; t <= G.t1; t += st * HOUR) { const x = X((t - G.t0) / (G.t1 - G.t0)), h = new Date(t).getUTCHours(); if (x > x1 - 8) continue; c.textAlign = 'center'; c.font = '12px system-ui'; c.fillStyle = ink; c.fillText(pad(h) + 'Z', x, y1 + 15); if (h < st || first) { c.font = '600 12px system-ui'; c.textAlign = first && x < x0 + 20 ? 'left' : 'center'; if (!first || new Date(t).getUTCHours() < 20) c.fillText(day(t), x, y1 + 31); } first = false; }
  }
  snap = document.createElement('canvas'); snap.width = cv.width; snap.height = cv.height; snap.getContext('2d').drawImage(cv, 0, 0);
  if (cur) cross(c);
}
function mark() { const cv = $('cv'), c = cv.getContext('2d'); c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.drawImage(snap, 0, 0); c.restore(); if (cur) cross(c); }
// Cloud cover drawn as broken puffs: the share of the area painted white equals the forecast cover (100 % is solid).
let NOISE = null; const NW = 512, NH = 256;
function noise() {
  if (NOISE) return NOISE; let s = 7; const rnd = () => (s = s * 16807 % 2147483647) / 2147483647, f = new Float32Array(NW * NH);
  for (const [cx, cy, w] of [[32, 32, 1], [64, 64, .55], [128, 128, .22]]) {
    const g = Float32Array.from({ length: cx * cy }, rnd), e = t => t * t * (3 - 2 * t);
    for (let y = 0; y < NH; y++) for (let x = 0; x < NW; x++) { const X = x / NW * cx, Y = y / NH * cy, i = X | 0, j = Y | 0, u = e(X - i), v = e(Y - j), i2 = (i + 1) % cx, j2 = (j + 1) % cy; f[y * NW + x] += w * lerp(lerp(g[j * cx + i], g[j * cx + i2], u), lerp(g[j2 * cx + i], g[j2 * cx + i2], u), v); }
  }
  const o = Array.from(f.keys()).sort((a, b) => f[a] - f[b]); NOISE = new Float32Array(f.length); o.forEach((k, i) => NOISE[k] = i / f.length); return NOISE;
}
function clouds(c, x0, y0, pw, ph, top, dpr) {
  const q = Math.min(dpr, 2), W = Math.round(pw * q), H = Math.round(ph * q), N = noise(), im = new ImageData(W, H), D = im.data;
  const F = G.cols.map(P => Float32Array.from({ length: H }, (_, j) => cloudAt(P, (H - .5 - j) / H * top) / 100));
  const hit = new Uint8Array(W * H), at = (x, y) => N[(Math.floor(y * 2 / q) % NH) * NW + Math.floor(x * 1.1 / q) % NW];
  for (let x = 0, i = 1; x < W; x++) {
    const f = x / (W - 1); while (i < G.cols.length - 1 && G.cols[i].x < f) i++;
    const a = F[i - 1], b = F[i], k = clamp((f - G.cols[i - 1].x) / (G.cols[i].x - G.cols[i - 1].x), 0, 1);
    for (let y = 0; y < H; y++) { const v = lerp(a[y], b[y], k); if (v > .06 && (v > .97 || v > at(x, y))) hit[y * W + x] = 1; }
  }
  const e = Math.round(1.5 * q);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (hit[y * W + x]) {
    const under = y + e < H && !hit[(y + e) * W + x], s = under ? 176 : 255 - 34 * Math.max(0, at(x + 90, y + 40) - .45) / .55; D.set([s, s + 1, s + 5, 255], (y * W + x) * 4);
  }
  const off = document.createElement('canvas'); off.width = W; off.height = H; off.getContext('2d').putImageData(im, 0, 0); c.drawImage(off, x0, y0, pw, ph);
}
function halo(c, s, x, y, col) { c.lineWidth = 3.5; c.lineJoin = 'round'; c.strokeStyle = 'rgba(255,255,255,.9)'; c.strokeText(s, x, y); c.fillStyle = col; c.fillText(s, x, y); }
function barb(c, x, y, kt, dir, south) {
  c.save(); c.translate(x, y); c.strokeStyle = c.fillStyle = '#0c2236'; c.lineWidth = 1.3; let n = Math.round(kt / 5) * 5;
  if (n < 5) { c.beginPath(); c.arc(0, 0, 2.5, 0, 7); c.stroke(); c.restore(); return; }
  c.rotate(dir * R); if (south) c.scale(-1, 1); c.beginPath(); c.moveTo(0, 9); c.lineTo(0, -11); c.stroke(); let p = n < 10 ? -8 : -11;
  for (; n >= 50; n -= 50) { c.beginPath(); c.moveTo(0, p); c.lineTo(8, p); c.lineTo(0, p + 4); c.fill(); p += 5; }
  c.beginPath(); for (; n >= 10; n -= 10) { c.moveTo(0, p); c.lineTo(8, p - 3); p += 3.2; } if (n >= 5) { c.moveTo(0, p); c.lineTo(4, p - 1.5); } c.stroke();
  c.beginPath(); c.arc(0, 9, 1.5, 0, 7); c.fill(); c.restore();
}
function cross(c) {
  const x = box.x0 + cur.x * box.pw, y = box.y1 - cur.z / G.top * box.ph;
  for (const [w, s] of [[3, 'rgba(255,255,255,.7)'], [1, '#111']]) { c.strokeStyle = s; c.lineWidth = w; c.beginPath(); c.moveTo(x, box.y0); c.lineTo(x, box.y1); c.moveTo(box.x0, y); c.lineTo(box.x1, y); c.stroke(); }
  c.beginPath(); c.arc(x, y, 6, 0, 7); c.fillStyle = '#fff'; c.fill(); c.lineWidth = 2.5; c.strokeStyle = '#111'; c.stroke();
}
function readout() {
  const r = $('read'); if (!cur) { r.textContent = 'Touch the chart to read the weather at any point.'; return; }
  const q = mix(cur.x, cur.z), t = val('t', cur.x), g = ground(cur.x), b = document.createElement('b');
  b.textContent = `${ftxt(Math.round(cur.z / 100) * 100)} ft, ${G.mode === 'route' ? Math.round(cur.x * G.total) + ' nm, ' : day(t) + ' '}${zulu(t)}`;
  const s = cur.z < g ? `Below the ground (${ftxt(g)} ft)` : `${pad((Math.round(dirn(q) / 5) * 5) || 360, 3)}°/${Math.round(spd(q))} kt, ${Math.round(q.T)} °C, humidity ${Math.round(q.H)} %, cloud ${cover(q.C)}${iced(q) ? ', icing risk' : ''}${G.cols[0].tb ? ', ' + Trip.words(cur.x, cur.z) : ''}`;
  r.replaceChildren(b, s);
}
function point(e) { const r = $('cv').getBoundingClientRect(); cur = { x: clamp((e.clientX - r.left - box.x0) / box.pw, 0, 1), z: clamp((box.y1 - (e.clientY - r.top)) / box.ph, 0, 1) * G.top }; tick(); }
let raf = 0; const tick = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { mark(); readout(); }); };
$('cv').addEventListener('pointerdown', e => { point(e); });
$('cv').addEventListener('pointermove', e => { if (e.buttons || e.pointerType === 'mouse') point(e); });
$('cv').addEventListener('keydown', e => { const m = { ArrowLeft: [-.02, 0], ArrowRight: [.02, 0], ArrowUp: [0, 500], ArrowDown: [0, -500] }[e.key]; if (!m) return; e.preventDefault(); cur ||= { x: .5, z: G.top / 3 }; cur = { x: clamp(cur.x + m[0], 0, 1), z: clamp(cur.z + m[1], 0, G.top) }; tick(); });

function show() {
  $('out').hidden = false; $('ttl').textContent = G.title; $('sub').textContent = G.sub; cur = null;
  const O = !!G.img; $('ogi').hidden = !O; for (const e of document.querySelectorAll('#wrap,#read,.key,#facts')) e.hidden = O;
  Trip.show(G);
  if (O) {
    $('ogi').classList.remove('big'); OG = null; $('ov').width = 0; const g = G; $('pic').onload = () => { if (G !== g) return; readOgimet(); drawOgi(); reports(); }; $('pic').src = G.img;
    $('note').textContent = `${G.short ? G.short + ' ' : ''}Tap the chart to enlarge it. Drawn ${day(G.made)} ${zulu(G.made)}. `;
    const a = document.createElement('a'); a.href = 'https://www.ogimet.com/gramet_aero.phtml.en'; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Chart © Ogimet, G. Ballester Valor'; $('note').append(a); return;
  }
  draw(); readout(); facts(); reports();
  document.querySelectorAll('.key .route').forEach(e => e.hidden = G.mode !== 'route');
  const n = $('note'); n.textContent = `${G.short ? G.short + ' ' : ''}Drawn ${day(G.made)} ${zulu(G.made)}. ${G.mode === 'route' ? 'Each point shows the weather at the time you pass it. Terrain is the highest ground within 2.5 nm of track. ' : ''}Icing risk means cloud between 0 and −20 °C. The white area matches the forecast cloud cover: solid is overcast, broken is partial. The shape of each puff is only drawing. Cloud and icing come from the model, not from observations, and the real cloud base is often 500 ft or more away: check the METAR.`;
  if (G.ogi) { const a = document.createElement('a'); a.href = G.ogi; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Compare with Ogimet'; n.append(' ', a); }
}

$('pic').onclick = e => { const o = $('ogi'), f = e.offsetX / $('pic').clientWidth; if (o.classList.toggle('big')) o.scrollLeft = f * $('pic').clientWidth - o.clientWidth / 2; drawOgi(); };
$('rep').onchange = () => { draw(); drawOgi(); };

// ---------- form ----------
const FIELDS = ['place', 'span', 'from', 'to', 'via', 'alt', 'tas', 'maxalt', 'rules', 'top', 'source'];
const store = { get(k) { try { return JSON.parse(localStorage.getItem('gramet.' + k)); } catch { return null; } }, set(k, v) { try { localStorage.setItem('gramet.' + k, JSON.stringify(v)); } catch { } } };
// ---------- points of a route ----------
// An airport (LFLY), another airfield of the chart (LF3854), a reporting point (LFLY/E), a beacon (VOR/LSE), or any place on the map (453012N0051230E).
const names = store.get('names') || {}, LL = /^(\d\d)(\d\d)(\d\d)?([NS])(\d{3})(\d\d)(\d\d)?([EW])$/;
const llCode = p => { const f = (v, n, s) => { const t = Math.round(Math.abs(v) * 3600); return pad(Math.floor(t / 3600), n) + pad(Math.floor(t / 60) % 60) + pad(t % 60) + s[v < 0 ? 1 : 0]; }; return f(p.lat, 2, 'NS') + f(p.lon, 3, 'EW'); };
const llText = p => { const f = (v, s) => { const t = Math.round(Math.abs(v) * 60); return `${Math.floor(t / 60)}°${pad(t % 60)}′${s[v < 0 ? 1 : 0]}`; }; return `${f(p.lat, 'NS')} ${f(p.lon, 'EW')}`; };
function llPoint(s) { const m = LL.exec(s); if (!m) return null; const f = (d, a, b, k) => (+d + a / 60 + (b || 0) / 3600) * (/[SW]/.test(k) ? -1 : 1), p = { lat: f(...m.slice(1, 5)), lon: f(...m.slice(5, 9)) }; return Math.abs(p.lat) > 89 || Math.abs(p.lon) > 180 ? null : { ...p, c: names[s] || llText(p), n: names[s] || '', id: s, free: true }; }
let charted = null;      // the points of the chart by name, once it is loaded
function indexChart(c) {
  const M = new Map(), two = new Set(), put = (k, f, n) => { if (/\s/.test(k)) return; if (M.has(k)) two.add(k); M.set(k, { c: k, n, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }); };
  for (const f of c.ad.features) put(f.properties.c.toUpperCase(), f, f.properties.n); for (const f of c.pts.features) if (f.properties.a) put(`${f.properties.a}/${f.properties.c}`.toUpperCase(), f, f.properties.n); for (const f of c.nav.features) put(`${f.properties.k}/${f.properties.c}`, f, f.properties.n);
  for (const k of two) M.delete(k); charted = M;
}
const pointOf = s => { s = s.trim().toUpperCase(); return findAp(s) || llPoint(s) || charted?.get(s) || null; };
const findPoint = async s => { await apReady; return pointOf(s) || (/^[A-Z0-9]{5,}$|\//i.test(s.trim()) && await chartData().then(() => pointOf(s), () => null)) || null; };
const vias = () => $('via').value.split(/[\s,]+/).filter(Boolean), isMe = s => /^my loc/i.test(s);
const tripList = () => { const a = $('from').value.trim(), b = $('to').value.trim(); return [a || (b ? 'My location' : ''), ...vias(), b].filter(Boolean); };      // empty From: where you are, as for the chart
const tag = s => { s = s.replace(/^\d+ nm [NSEW]+ /, ''); return s.length > 10 ? s.slice(0, 9).trim() + '…' : s; };      // short enough for under a chart
const saveForm = () => store.set('form', { mode, ...Object.fromEntries(FIELDS.map(i => [i, $(i).value])) });
function setTrip(L) {      // from the map: first, between, last
  $('from').value = L[0] || ''; $('to').value = L.length > 1 ? L[L.length - 1] : ''; $('via').value = L.slice(1, -1).join(' '); const keep = {}; for (const k of Object.keys(names).slice(-80)) keep[k] = names[k]; store.set('names', keep); saveForm(); tripNote();
}
function tripNote() { const L = tripList(), o = $('vtx'); o.hidden = !L.some(t => LL.test(t.toUpperCase())); if (!o.hidden) o.textContent = L.map(t => llPoint(t.toUpperCase())?.c || t.toUpperCase().replace('MY LOCATION', 'My location')).join(' → '); }
function say(t, err) { $('msg').textContent = t; $('msg').className = err ? 'err' : ''; }
function setMode(m) {
  mode = m;
  document.querySelectorAll('form .here').forEach(e => e.hidden = m !== 'here'); document.querySelectorAll('form .route').forEach(e => e.hidden = m !== 'route');
  $('sug').hidden = true; say(''); srcUI();
  G = store.get('last3.' + m); if (G) show(); else $('out').hidden = true;
}
function srcUI() { $('topbox').hidden = $('source').value === 'ogimet'; }
function fillDep() {
  const t0 = Math.floor(Date.now() / HOUR) * HOUR, keep = $('dep').value; $('dep').textContent = ''; let d = '', og;
  for (let k = 0; k < 92; k++) { const t = t0 + k * HOUR, l = day(t); if (l !== d) { og = document.createElement('optgroup'); og.label = d = l; $('dep').append(og); } og.append(new Option(`${l}, ${zulu(t)} (${new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} local)`, t)); }
  $('dep').value = +keep >= t0 ? keep : t0 + HOUR;
}
let cleared = 0;
$('reset').onclick = () => { cleared++;      // empty the trip, and forget its last chart
  for (const i of ['from', 'to', 'via']) $(i).value = ''; for (const i of ['alt', 'tas']) $(i).value = $(i).defaultValue; $('maxalt').value = 11500; $('rules').value = 'vfr'; $('dep').value = ''; fillDep();
  saveForm(); tripNote(); store.set('last3.route', null); G = null; cur = null; $('out').hidden = true; $('sug').hidden = true; say('Trip cleared.');
};
$('source').onchange = srcUI;
function setTab(t) {      // here, route or map
  store.set('tab', t); for (const [i, k] of [['mHere', 'here'], ['mRoute', 'route'], ['mMap', 'map']]) if (k === t) $(i).setAttribute('aria-current', 'page'); else $(i).removeAttribute('aria-current');
  $('sug').hidden = true; if (t === 'map') return Map_.open(); Map_.close(); if (t !== mode) setMode(t); else { draw(); drawOgi(); Trip.draw(); }
}
$('mHere').onclick = () => setTab('here'); $('mRoute').onclick = () => setTab('route'); $('mMap').onclick = () => setTab('map');
$('f').addEventListener('submit', async e => {
  e.preventDefault(); $('sug').hidden = true; document.activeElement?.blur(); $('go').disabled = true; const m = mode, was = cleared;
  saveForm(); tripNote();
  try {
    const A = m === 'route' && $('source').value !== 'ogimet' && parseAlt($('alt').value); if (A && A.ft > +$('top').value * .95) $('top').value = [18000, 30000, 45000].find(v => v * .95 >= A.ft) || 45000;
    later = null; const g = await build(), rep = later, gone = () => m === 'route' && was !== cleared; if (gone()) return say('Trip cleared.'); store.set('last3.' + m, g);
    const add = 'Adding METAR and TAF…'; rep?.then(() => { if ($('msg').textContent === add) say(''); if (gone()) return; if (store.get('last3.' + m)?.made === g.made) store.set('last3.' + m, g); if (G === g) { draw(); drawOgi(); reports(); } });
    if (m === mode) { G = g; say(rep && !g.rep ? add : ''); show(); $('ttl').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); }
  } catch (x) { console.error(x); say(x.message, true); } finally { $('go').disabled = false; }
});
document.querySelectorAll('[data-for]').forEach(b => { b.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg>'; b.onclick = () => { $(b.dataset.for).value = 'My location'; }; });
for (const id of ['place', 'from', 'to']) {
  const el = $(id); el.addEventListener('focus', () => el.select());
  el.addEventListener('input', () => {
    const r = search(el.value), s = $('sug'); s.hidden = !r.length; if (!r.length) return; const b = el.getBoundingClientRect();
    s.style.cssText = `left:12px;right:12px;top:${b.bottom + scrollY + 4}px`;
    s.replaceChildren(...r.map(a => { const k = document.createElement('button'); k.type = 'button'; k.textContent = `${a.c}  ${a.n}`; k.onpointerdown = e => e.preventDefault(); k.onclick = () => { el.value = a.c; s.hidden = true; el.blur(); }; return k; }));
  });
  el.addEventListener('blur', () => setTimeout(() => $('sug').hidden = true, 150));
}
const sv = store.get('form') || {}; for (const i of FIELDS) if (sv[i] != null) $(i).value = sv[i]; tripNote(); for (const i of ['from', 'via', 'to']) $(i).addEventListener('change', tripNote);
$('onmap').onclick = async () => { await setTab('map'); window.Plan?.open(true); };
if (!sv.top) $('top').value = 18000; if (!$('maxalt').value) $('maxalt').value = 11500;
fillDep(); addEventListener('DOMContentLoaded', () => { setMode(sv.mode || 'here'); setTab(store.get('tab') || mode); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) fillDep(); });
const redraw = () => requestAnimationFrame(() => { draw(); drawOgi(); Trip.draw(); }); addEventListener('resize', redraw); matchMedia('(prefers-color-scheme:dark)').addEventListener('change', redraw);
if ('serviceWorker' in navigator) {      // opens from the saved copy; a new version is fetched behind and shown at once if you have not touched anything yet
  let had = !!navigator.serviceWorker.controller, used = false; for (const k of ['pointerdown', 'keydown']) addEventListener(k, () => used = true, { once: true, capture: true });
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had && !used && !window.Log?.on) location.reload(); had = true; });
  navigator.serviceWorker.register('sw.js').catch(() => { });
}
