'use strict';
// Places the SIA's VFR plates on the map. A plate has no position data, only degree marks around its frame. The marks are read
// from the drawing, and their labels are decoded with the field's own latitude and longitude, printed on the same page.
const Plate = (() => {
  const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
  const at = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  // straight lines, boxes and lettering of a page, in page points
  function read(o, OPS) {
    let m = [1, 0, 0, 1, 0, 0], tm = m, st = [], col = '', font = '', lead = 0; const seg = [], box = [], txt = [], soft = [], fill = [];
    for (let i = 0; i < o.fnArray.length; i++) {
      const f = o.fnArray[i], a = o.argsArray[i];
      if (f === OPS.save) st.push([m, col]); else if (f === OPS.paintFormXObjectBegin) { st.push([m, col]); if (a[0]) m = mul(m, a[0]); }
      else if (f === OPS.restore || f === OPS.paintFormXObjectEnd) { if (st.length) [m, col] = st.pop(); }
      else if (f === OPS.transform) m = mul(m, a); else if (f === OPS.setStrokeRGBColor) col = a;
      else if (f === OPS.beginText) tm = [1, 0, 0, 1, 0, 0]; else if (f === OPS.setTextMatrix) tm = Array.from(a.length === 1 ? a[0] : a);
      else if (f === OPS.moveText || f === OPS.setLeadingMoveText) { tm = mul(tm, [1, 0, 0, 1, a[0], a[1]]); if (f === OPS.setLeadingMoveText) lead = -a[1]; } else if (f === OPS.setLeading) lead = -a[0]; else if (f === OPS.nextLine) tm = mul(tm, [1, 0, 0, 1, 0, -Math.abs(lead)]); else if (f === OPS.setFont) font = a[0];
      else if (f === OPS.showText) { const M = mul(m, tm), g = a[0].filter(q => q && q.originalCharCode != null).map(q => q.originalCharCode); if (g.length) txt.push({ g, font, x: M[4], y: M[5] }); }
      else if (f === OPS.constructPath) {
        const nx = o.fnArray[i + 1], s = nx === OPS.stroke || nx === OPS.closeStroke; const c = a[1]; if (!s) { if (a[0].length === 1 && a[0][0] === OPS.rectangle) { const p = at(m, c[0], c[1]), q = at(m, c[0] + c[2], c[1] + c[3]); soft.push([Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])]); continue; } } let k = 0, x, y, sx, sy;
        const put = (X, Y) => { (s ? seg : fill).push([...at(m, x, y), ...at(m, X, Y), col]); x = X; y = Y; };
        for (const op of a[0]) {
          if (op === OPS.moveTo) { x = sx = c[k++]; y = sy = c[k++]; } else if (op === OPS.lineTo) { k += 2; put(c[k - 2], c[k - 1]); } else if (op === OPS.closePath) { if (sx !== x || sy !== y) put(sx, sy); }
          else if (op === OPS.rectangle) { const p = at(m, c[k], c[k + 1]), q = at(m, c[k] + c[k + 2], c[k + 1] + c[k + 3]), e = at(m, c[k] + c[k + 2], c[k + 1]), h = at(m, c[k], c[k + 1] + c[k + 3]); fill.push([...p, ...e], [...p, ...h]); k += 4; if (s) box.push([Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])]); }
          else if (op === OPS.curveTo) { k += 6; x = c[k - 2]; y = c[k - 1]; } else if (op === OPS.curveTo2 || op === OPS.curveTo3) { k += 4; x = c[k - 2]; y = c[k - 1]; }
        }
      }
    }
    return { seg, box, txt, soft, fill };
  }
  const near = (a, b, e) => Math.abs(a - b) < e;
  function frame({ seg, box, soft }) {      // the largest drawn box, or four long lines
    const size = (p, q) => (q[2] - q[0]) * (q[3] - q[1]) - (p[2] - p[0]) * (p[3] - p[1]); let b = box.filter(b => b[2] - b[0] > 200 && b[3] - b[1] > 150).sort(size);
    const h = seg.filter(s => near(s[1], s[3], .3) && Math.abs(s[2] - s[0]) > 200).map(s => [Math.min(s[0], s[2]), s[1], Math.max(s[0], s[2])]), v = seg.filter(s => near(s[0], s[2], .3) && Math.abs(s[3] - s[1]) > 150).map(s => [s[0], Math.min(s[1], s[3]), Math.max(s[1], s[3])]);
    if (!b.length) for (const l of v) for (const r of v) if (r[0] - l[0] > 200 && near(l[1], r[1], 1.5) && near(l[2], r[2], 1.5) && h.some(q => near(q[0], l[0], 1.5) && near(q[2], r[0], 1.5))) b.push([l[0], l[1], r[0], l[2]]);
    if (!b.length) { const k = new Set(); b = soft.filter(b => b[2] - b[0] > 200 && b[2] - b[0] < 375 && b[3] - b[1] > 150 && b[3] - b[1] < 520).filter(b => { const n = b.map(Math.round).join(); return !k.has(n) && k.add(n); }); }
    // a table can share the box: the map then ends at a line across it
    b = b.sort(size).slice(0, 2); for (const f of b.slice()) for (const y of new Set(h.filter(q => near(q[0], f[0], 2) && near(q[2], f[2], 2) && q[1] > f[1] + 20 && q[1] < f[3] - 150).map(q => Math.round(q[1] * 10) / 10))) b.push([f[0], y, f[2], f[3]]);
    return b;
  }
  function marks(seg, [x0, y0, x1, y1]) {      // the degree marks, on each side
    const T = { L: [], R: [], B: [], T: [] }, put = (k, v) => { const o = T[k].find(o => near(o.v, v, .6)); if (o) o.l = Math.max(o.l, l); else T[k].push({ v, l }); }; let l;
    for (const [a, b, c, d, col] of seg) {
      l = Math.hypot(c - a, d - b); if (l < 4 || l > 13.5 || !(col[2] > 150 && col[0] < 60)) continue; const e = 1.6;
      if (near(b, d, .5)) { if (near(Math.min(a, c), x0, e)) put('L', (b + d) / 2); if (near(Math.max(a, c), x1, e)) put('R', (b + d) / 2); }
      if (near(a, c, .5)) { if (near(Math.min(b, d), y0, e)) put('B', (a + c) / 2); if (near(Math.max(b, d), y1, e)) put('T', (a + c) / 2); }
    }
    return T;
  }
  const close = (l, v, e, far = e) => { let b = null, m = 99; for (const o of l) { const d = Math.abs(o.v - v) - (o.l > 8.5 ? 100 : 0); if (Math.abs(o.v - v) < (o.l > 8.5 ? far : e) && (b == null || d < m)) { b = o.v; m = d; } } return b; };
  // labels down the left side ("45°" over "50'", sometimes over "30''") and along the bottom ("004° 50'"), each tied to its mark
  function labels(txt, [x0, y0, , y1], T) {
    const A = [], O = [], c = [], sp = txt.find(t => t.y > y0 && t.y < y0 + 10 && t.g.length === 9 && t.g[4] === t.g[5])?.g[4], trim = g => { g = g.slice(); while (g.length > 3 && g[0] === sp) g.shift(); while (g.length > 3 && g[g.length - 1] === sp) g.pop(); return g; };
    for (const u of txt) { const t = u.g.length > 3 && u.g.length < 6 ? { ...u, g: trim(u.g) } : u; if (t.g.length === 3 && t.x > x0 && t.x < x0 + 14 && t.y > y0 - 2 && t.y < y1 && !c.some(o => near(o.y, t.y, 1) && near(o.x, t.x, 2))) c.push(t); }
    c.sort((p, q) => q.y - p.y); for (let i = 0; i < c.length; i++) { const g = [c[i]]; for (let j = i + 1; j < c.length && g.length < 3; j++) { const z = g[g.length - 1], d = z.y - c[j].y; if (d > 6 && d < 11 && near(z.x, c[j].x, 3.5) && z.font === c[j].font) g.push(c[j]); } if (g.length < 2) continue; const v = close(T.L, g[0].y - (g.length === 2 ? 1.5 : 7.5), 4, 5.5); if (v != null) A.push({ v, w: close(T.R, v, 5) ?? v, font: g[0].font, g: g.slice(0, 2).map(t => t.g), half: g.length === 3 }); i += g.length - 1; }
    for (const t of txt) if (t.y > y0 && t.y < y0 + 10 && (t.g.length === 18 || (t.g.length >= 7 && t.g.length < 11))) { const v = close(T.B, t.x + 13, 5, 9); if (v != null && !O.some(o => o.v === v)) O.push({ v, w: close(T.T, v, 5) ?? v, font: t.font, g: t.g.length === 18 ? t.g.slice(0, 9) : t.g }); }
    return { A, O };
  }
  function ladders(p) {      // evenly spaced runs, longest first
    const all = []; for (let i = 0; i < p.length; i++) for (let j = 0; j < p.length; j++) { const s = p[j].v - p[i].v; if (s < 40) continue; const r = p.map(q => ({ ...q, n: (q.v - p[i].v) / s })).filter(o => near(o.n, Math.round(o.n), .025)).map(o => ({ ...o, n: Math.round(o.n) })); if (!all.some(o => near(o.s, s, 1) && o.r.length >= r.length)) all.push({ r, s }); }
    return all.sort((a, b) => b.r.length - a.r.length || a.s - b.s).slice(0, 6);
  }
  const two = n => String(n).padStart(2, '0');
  // field = { lat, lon }; returns { unit (minutes between marks), corners [[lon,lat] x4 from top left, clockwise], box } or null
  function fit(o, OPS, field) {
    const d = read(o, OPS); for (const box of frame(d).slice(0, 12)) { const r = solve(d, box, field); if (r) return r; } return null;
  }
  // Labels two minutes apart can be odd (17', 19', 21'), so every minute is tried; even ones alone (16', 18') only when that leaves a doubt.
  function solve(d, box, field) { return solve1(d, box, field, 1) || solve1(d, box, field, 2); }
  function solve1({ seg, txt, fill }, box, field, step) {
    const [x0, y0, x1, y1] = box, { A, O } = labels(txt, box, marks(seg, box)), cos = Math.cos(field.lat * Math.PI / 180), LA = ladders(A), LO = ladders(O), U = [20, 10, 5, 2, 1, .5], sets = [];
    for (const a of LA) for (const o of LO) for (const u of U) for (const w of U) if (Math.abs(o.s / w / (a.s / u) / cos - 1) < .02) sets.push([a, o, u, w]);
    if (!LA.length && LO.length) for (const a of A) for (const w of U) sets.push([{ r: [{ ...a, n: 0 }], s: LO[0].s / cos }, LO[0], w, w]); if (!LO.length && LA.length) for (const o of O) for (const w of U) sets.push([LA[0], { r: [{ ...o, n: 0 }], s: LA[0].s * cos }, w, w]);
    if (!sets.length) return null;      // both scales must agree
    // digits known from the printed position, "LAT : 45 43 46 N", letter by letter
    const D = new Map(), known = (font, s, g) => { const k = new Map(); for (let i = 0; i < s.length; i++) { if (k.has(g[i]) && k.get(g[i]) !== s[i]) return; k.set(g[i], s[i]); } if (new Set(k.values()).size === k.size) for (const [a, b] of k) D.set(font + a, b); };
    const dm = v => { const a = Math.abs(v), m = Math.round(a * 3600); return [Math.floor(m / 3600), Math.floor(m / 60) % 60]; }, [a1, a2] = dm(field.lat), [o1, o2] = dm(field.lon), hd = txt.filter(t => t.y > 500 && t.x > 260 && t.g.length > 9 && t.g.length < 22);
    const tail = (t, n) => { const g = t.g; for (let i = 0; i + n + 6 < g.length + 1; i++) { const sp = g[i + n]; if (g[i + n + 3] === sp && g[i + n + 6] === sp && ![0, 1].some(k => g[i + k] === sp) && g[i - 1] !== undefined) return [...g.slice(i, i + n), ...g.slice(i + n + 1, i + n + 3)]; } return null; };
    for (const p of hd) for (const q of hd) if (p.font === q.font && p.y > q.y + 5 && p.y < q.y + 18) { const g = tail(p, 2), h = tail(q, 3); if (g && h) known(p.font, two(a1) + two(a2) + String(o1).padStart(3, '0') + two(o2), [...g, ...h]); }
    const good = [];
    for (const [lat, lon, u, w] of sets) {
      const py = lat.s / u, px = lon.s / w, su = u === 2 ? step : u, sw = w === 2 ? step : w;      // points per minute
      for (let n = Math.ceil(-90); n < 90; n++) {
        const la0 = Math.floor(field.lat * 60 / su) * su + n * su, y = lat.r[0].v + (field.lat * 60 - la0) * py - lat.r[0].n * lat.s; if (y < y0 || y > y1) continue;
        for (let k = -90; k < 90; k++) {
          const lo0 = Math.floor(field.lon * 60 / sw) * sw + k * sw, x = lon.r[0].v + (field.lon * 60 - lo0) * px - lon.r[0].n * lon.s; if (x < x0 || x > x1) continue;
          const M = new Map(D), back = new Map(); for (const [g, v] of M) back.set(g.split('#')[0] + '|' + v, g); let hits = 0, miss = 0;
          const B = new Map(); const test = (font, g, s) => { const key = font + g, f = M.get(key); if (f != null) { f === s ? hits++ : miss++; return; } for (const [q, v] of M) if (v === s && q.startsWith(font) && q !== key) { miss++; return; } M.set(key, s); };
          const deg = v => { const A = Math.abs(v); return [Math.floor(A / 60), two(Math.floor(A % 60)), A % 1 > .2]; };
          for (const q of lat.r) { const [d, m, h] = deg(la0 + q.n * u), s = two(d); if (h !== q.half) { miss += 2; continue; } for (const i of [0, 1]) { test(q.font, q.g[0][i], s[i]); test(q.font, q.g[1][i], m[i]); } }
          for (const q of lon.r) { const [d, m, h] = deg(lo0 + q.n * w), s = String(d).padStart(3, '0'), g = q.g; if (h) { miss += 2; continue; } for (let i = 0; i < 3; i++) test(q.font, g[i], s[i]); test(q.font, g[g.length - 3], m[0]); test(q.font, g[g.length - 2], m[1]); }
          good.push({ lat, lon, u, w, la0, lo0, score: hits - 3 * miss, hits, miss, off: Math.hypot((x - (x0 + x1) / 2) / (x1 - x0), (y - (y0 + y1) / 2) / (y1 - y0)) });
        }
      }
    }
    // second, independent check on large-scale plates: is the runway drawn where the chart data says it is?
    const px = (g, lo, la) => [g.lon.r[0].v + ((lo * 60 - g.lo0) / g.w - g.lon.r[0].n) * g.lon.s, g.lat.r[0].v + ((la * 60 - g.la0) / g.u - g.lat.r[0].n) * g.lat.s];
    const strip = g => {      // pieces along the expected runway, side by side, must cover most of it and little beyond it
      let n = 0; for (const [a, b] of field.rwy || []) {
        const p = px(g, ...a), q = px(g, ...b), l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (l < 12) continue; const ux = (q[0] - p[0]) / l, uy = (q[1] - p[1]) / l, lim = Math.max(4, l * .07); let hit = false;
        for (const S of [seg, fill]) { const hot = new Uint8Array(40); for (const s of S) { const k = Math.hypot(s[2] - s[0], s[3] - s[1]); if (k < 3 || Math.abs((s[2] - s[0]) * uy - (s[3] - s[1]) * ux) / k > .05) continue; const o = (s[0] - p[0]) * uy - (s[1] - p[1]) * ux; if (Math.abs(o) > lim) continue; let u = ((s[0] - p[0]) * ux + (s[1] - p[1]) * uy) / l, v = ((s[2] - p[0]) * ux + (s[3] - p[1]) * uy) / l; if (u > v) [u, v] = [v, u]; if (v - u > 1.7 || u < -.45 || v > 1.45) continue; for (let i = Math.max(0, Math.round(u * 40)); i < Math.min(40, v * 40); i++) hot[i] = 1; } if (hot.reduce((x, y) => x + y) >= 28) hit = true; 
          const mx = (p[0] + q[0]) / 2, my = (p[1] + q[1]) / 2; if (S.some(s => { const k = Math.hypot(s[2] - s[0], s[3] - s[1]); return k > l * .55 && k < l * 1.7 && Math.abs((s[2] - s[0]) * uy - (s[3] - s[1]) * ux) / k < .05 && Math.hypot((s[0] + s[2]) / 2 - mx, (s[1] + s[3]) / 2 - my) < Math.max(5, l * .12) + Math.abs(l - k) / 2; })) hit = true; }
        if (hit) n++;
      } return n; };
    good.sort((p, q) => q.score - p.score); if (!good.length) return null; const top = good.filter(g => g.score > good[0].score - 6 && g.hits >= 4 && g.miss <= g.hits / 5); if (!top.length) return null;
    const same = (p, q) => { const a = px(p, field.lon, field.lat), o = px(q, field.lon, field.lat), e = px(p, field.lon + .02, field.lat + .02), h = px(q, field.lon + .02, field.lat + .02); return Math.hypot(a[0] - o[0], a[1] - o[1]) < 3 && Math.hypot(e[0] - h[0], e[1] - h[1]) < 4; };
    let b = top[0], c = good.find(g => !same(g, b)), sure = !c || b.score - c.score > 2;
    if (Math.min(b.u, b.w) <= 2) { for (const g of top) g.strip = strip(g); const m = Math.max(...top.map(g => g.strip)), w = m && top.filter(g => g.strip === m); if (w && !w.some(g => g !== w[0] && g.score > w[0].score - 2 && !same(g, w[0]))) { b = w[0]; sure = true; } else if (!b.strip && (field.rwy || []).length) sure = D.size > 4 && !b.miss && (!c || b.score - c.score > 3); }      // without a drawn runway: only when the printed position settles it
    const [fx, fy] = px(b, field.lon, field.lat), ix = (fx - x0) / (x1 - x0), iy = (fy - y0) / (y1 - y0); if (!sure || b.hits < (b.strip ? 4 : 6) || (!b.strip && Math.min(ix, 1 - ix, iy, 1 - iy) < .1)) return null;      // unsure: not placed at all
    // straight-line fit along each side, then the four corners
    const side = (L, k, v0, u) => { if (L.r.length === 1) return z => v0 + (z - L.r[0][k]) * u / L.s; const n = L.r.length, sx = L.r.reduce((s, r) => s + r[k], 0) / n, v = L.r.map(r => v0 + r.n * u), sv = v.reduce((s, q) => s + q, 0) / n; let p = 0, q = 0; L.r.forEach((r, i) => { p += (r[k] - sx) * (v[i] - sv); q += (r[k] - sx) ** 2; }); return z => sv + (z - sx) * p / q; };
    const { lat, lon } = b, lL = side(lat, 'v', b.la0, b.u), lR = side(lat, 'w', b.la0, b.u), oB = side(lon, 'v', b.lo0, b.w), oT = side(lon, 'w', b.lo0, b.w);
    const corners = [[oT(x0), lL(y1)], [oT(x1), lR(y1)], [oB(x1), lR(y0)], [oB(x0), lL(y0)]].map(p => p.map(v => v / 60));
    return { unit: b.u, corners, box, score: b.score, next: c ? c.score : null, strip: b.strip };
  }
  return { fit, read };
})();
if (typeof module !== 'undefined') module.exports = Plate;
