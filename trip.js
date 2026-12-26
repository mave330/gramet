'use strict';
// Turbulence forecast and best cruise level for wind. Uses the helpers of app.js.
// Every weather column gets tb = [index at 0, 500, 1000 ft ...]: 1 = light, 2 = moderate, 3 = severe, for a light aircraft.
const Trip = (() => {
  const DZ = 500, WORD = ['smooth', 'light', 'moderate', 'severe'], COL = ['', '#ffd84d', '#f0862a', '#c4162a'], WHY = ['', 'wind shear', 'gusty wind near the ground', 'thermals', 'strong wind over hills', 'thunderstorms', 'showers'];
  const ramp = (x, a) => { if (x <= 0) return 0; let p = 0; for (let i = 0; i < a.length; i++) { if (x < a[i]) return i + (x - p) / (a[i] - p); p = a[i]; } return a.length; };
  const cls = v => v >= 2.5 ? 3 : v >= 1.5 ? 2 : v >= .8 ? 1 : 0;

  // highest and lowest ground within 14 nm of each point
  async function relief(pts) {
    const Z = 8, S = 2 ** Z * 256, px = [], need = new Set();
    pts.forEach((p, i) => { for (let b = 0; b < 360; b += 22.5) for (const r of [1.5, 4, 7, 10.5, 14]) { const q = along(p, b, r), x = clamp(Math.floor((q.lon + 180) / 360 * S), 0, S - 1), y = clamp(Math.floor((1 - Math.asinh(Math.tan(q.lat * R)) / Math.PI) / 2 * S), 0, S - 1), k = (x >> 8) + '/' + (y >> 8); need.add(k); px.push([i, k, ((y & 255) * 256 + (x & 255)) * 4]); } });
    if (need.size > 40) return pts.map(() => null);
    const T = {}; await Promise.all([...need].map(async k => { const [x, y] = k.split('/'); T[k] = await tile(Z, x, y); }));
    const o = pts.map(() => ({ hi: -1e9, lo: 1e9 })); for (const [i, k, n] of px) { const d = T[k], h = Math.max(0, (d[n] * 256 + d[n + 1] + d[n + 2] / 256 - 32768) * FT); o[i].hi = Math.max(o[i].hi, h); o[i].lo = Math.min(o[i].lo, h); } return o;
  }

  function turb(P, rel) {
    const L = P.L, e = P.elev, top = L[L.length - 1].z, tb = [], why = [], th = l => (l.T + 273.15) * (1000 / l.p) ** .286;
    // free air: wind shear against stability (Richardson number), layer by layer
    const S = []; for (let i = 1; i < L.length; i++) { const a = L[i - 1], b = L[i], dz = (b.z - a.z) / FT; if (dz < 60) continue; const sh = Math.hypot(b.u - a.u, b.v - a.v), kt = sh / (b.z - a.z) * 1000, s = sh * .5144 / dz, n2 = 9.81 / th(a) * (th(b) - th(a)) / dz, ri = n2 / Math.max(s * s, 1e-7); S.push({ z: (a.z + b.z) / 2, v: ramp(kt * clamp(Math.sqrt(dz / 900), .5, 1), [4.5, 8.5, 14]) * clamp(1.5 - ri * clamp(900 / dz, 1, 2.5) / 4, .1, 1.15) }); }      // thin layers: little room for big eddies, and their stability is better known
    const shear = z => { if (!S.length) return 0; let i = 1; while (i < S.length - 1 && S[i].z < z) i++; if (S.length < 2) return S[0].v; const a = S[i - 1], b = S[i]; return lerp(a.v, b.v, clamp((z - a.z) / (b.z - a.z), 0, 1)); };
    // mixed layer: how high a warm bubble from the ground rises, and how strong the sun drives it
    let ml = e; const t0 = th(L[0]) + .6; for (let i = 1; i < L.length; i++) { const a = th(L[i - 1]), b = th(L[i]); if (b > t0) { ml = lerp(L[i - 1].z, L[i].z, clamp((t0 - a) / Math.max(b - a, .01), 0, 1)); break; } ml = L[i].z; }
    ml = Math.min(ml, e + 14000); const depth = (ml - e) / FT, w = Math.cbrt(9.81 / 290 * .3 * Math.max(0, P.sun || 0) / 1200 * Math.max(0, depth)), thermal = ramp(w, [1.3, 2.6, 4.5]);
    const g = Math.max(P.gust ?? 0, spd(L[0]) * 1.3), mech = ramp(g, [19, 33, 50]), mtop = Math.max(ml, e + 1500 + g * 40);
    // hills: wind at ridge height; strongest from the ridge down to its lee, fading 6,000 ft above
    const rise = rel ? rel.hi - rel.lo : 0, ridge = rel ? rel.hi : 0, wr = rise > 800 ? spd(at(P, Math.max(ridge, e + 1000))) : 0, wave = ramp(wr, [22, 38, 58]) * clamp((rise - 800) / 2500, 0, 1);
    const storm = P.code >= 95, shower = P.code >= 80 && P.code <= 86, ctop = Math.max(...P.K.filter(k => k.c >= 40).map(k => k.hi), e + (storm ? 25000 : 8000));
    for (let z = 0; z <= top + DZ; z += DZ) {
      const h = Math.max(z, e), c = [0, shear(h), mech * clamp((mtop - h) / (mtop - e) * 1.6, 0, 1), h < ml ? thermal * clamp((ml - h) / Math.max(ml - e, 1) * 4, 0, 1) : 0, wave * (h <= ridge + 1500 ? 1 : clamp(1 - (h - ridge - 1500) / 6000, 0, 1)), storm && h < ctop ? 3 : 0, shower && h < ctop ? ((P.cape || 0) > 300 ? 2 : 1.2) : 0];
      let k = 1; for (let i = 2; i < 7; i++) if (c[i] > c[k]) k = i; const rest = c.reduce((s, v, i) => i === k ? s : s + v * v, 0); tb.push(Math.round(Math.min(3, Math.sqrt(c[k] ** 2 + .25 * rest)) * 10) / 10); why.push(k);
    }
    return { tb, why };
  }
  const read = (P, z) => { const i = clamp(z / DZ, 0, P.tb.length - 1), a = Math.floor(i), b = Math.min(a + 1, P.tb.length - 1); return lerp(P.tb[a], P.tb[b], i - a); };
  const cause = (P, z) => WHY[P.why[clamp(Math.round(z / DZ), 0, P.why.length - 1)]];
  async function addTurb(cols, pts) {
    let rel; try { rel = await relief(pts); } catch { rel = null; }
    cols.forEach((c, i) => Object.assign(c, turb(c, rel && rel[Math.min(i, rel.length - 1)]))); return !!rel;
  }

  // ---------- best level ----------
  // Fly the trip at one level, climb and descent included. Airspeed stays the same at every level.
  const perf = tas => tas <= 150 ? { up: 500, dn: 500 } : tas <= 250 ? { up: 1000, dn: 1000 } : { up: 1800, dn: 1800 };
  function fly(D, A, tas) {
    const { pts, total, dep, prof } = D, N = 160, ds = total / N, v = perf(tas), last = prof(pts.length - 1, dep), eB = last.elev; let z = prof(0, dep).elev, t = dep, level = 0, down = false, reached = false, wind = 0;
    for (let i = 0; i < N; i++) {
      const d = (i + .5) * ds, x = d / total * (pts.length - 1), a = Math.min(Math.floor(x), pts.length - 2), f = x - a, P = prof(a, t), Q = prof(a + 1, t), brg = pts[f < .5 ? a : a + 1].brg, zc = lerp(heightOf(P, A), heightOf(Q, A), f);
      const w = h => { const p = at(P, h), q = at(Q, h); return { u: lerp(p.u, q.u, f), v: lerp(p.v, q.v, f) }; };
      wind += gsOf(w(zc), brg, tas).tail / N; let sp = tas, vz = 0; const g0 = gsOf(w(z), brg, tas).gs;
      if (down || (z - eB) / v.dn / 60 * g0 >= total - d) { down = true; vz = -v.dn; } else if (z < zc - 20) { sp = tas * .75; vz = v.up; } else { z = zc; reached = true; level += ds; }
      const hrs = ds / gsOf(w(z), brg, sp).gs; t += hrs * HOUR; if (vz > 0) z = Math.min(zc, z + vz * hrs * 60); else if (vz < 0) z = Math.max(eB, z + vz * hrs * 60);
    }
    return { ms: t - dep, wind, share: reached ? level / total : 0 };
  }
  let vary = null;      // magnetic variation from the airfields of the chart
  const variation = async p => { vary ??= fetch('chart.json').then(r => r.json()).then(j => j.ad.features.filter(f => f.properties.v != null).map(f => [f.geometry.coordinates[0], f.geometry.coordinates[1], f.properties.v])).catch(() => []); let v = 1.5, m = 150; for (const [lon, lat, k] of await vary) { const d = dist(p, { lon, lat }); if (d < m) { m = d; v = k; } } return v; };
  const mk = z => z > 5000 ? { fl: true, ft: z, txt: 'FL' + pad(z / 100, 3) } : { fl: false, ft: z, txt: ftxt(z) + ' ft' };

  async function levels(D, cols, ter, A, tas, max, ifr) {
    const { pts, total } = D, n = pts.length, east = []; for (const i of [0, n >> 2, n >> 1, n * 3 >> 2, n - 1]) { const p = pts[Math.min(i, n - 1)]; east.push((p.brg - await variation(p) + 360) % 360 < 180); }
    const odd = east.filter(Boolean).length > 2, mixed = east.some(e => e !== odd), mid = ter.filter((_, i) => { const x = i / (ter.length - 1); return x > .06 && x < .94; }), peak = Math.max(...mid), low = Math.min(...ter), list = [];
    for (let k = 1; k * 1000 <= 45000; k++) { const z = ifr ? k * 1000 : k * 1000 + 500, free = !ifr && z <= low + 3000; if (z > max) break; if (ifr && z < 3000) continue; if (free || (k % 2 === 1) === odd) list.push(mk(z)); if (!ifr && k > 1 && k * 1000 <= Math.min(low + 3000, max)) list.push(mk(k * 1000)); }
    if (!list.some(l => l.ft === A.ft)) list.push({ ...A }); list.sort((a, b) => a.ft - b.ft);
    const runs = ok => { const r = []; cols.forEach((c, i) => { if (ok(c)) { const l = r[r.length - 1]; l && l[1] === i - 1 ? l[1] = i : r.push([i, i]); } }); return r; };
    const where = r => r.length === 1 && r[0][0] === 0 && r[0][1] === cols.length - 1 ? 'all the way' : r.slice(0, 2).map(([a, b]) => a === b ? `near ${Math.round(cols[a].d)} nm` : `${Math.round(cols[a].d)} to ${Math.round(cols[b].d)} nm`).join(', ') + (r.length > 2 ? ', more' : '');
    const out = []; let under = 0;
    for (const l of list) {
      const f = fly(D, l, tas), mine = l.ft === A.ft && l.fl === A.fl || Math.abs(l.ft - A.ft) < 1, zs = c => heightOf(c, l), inn = c => c.x > .03 && c.x < .97, no = [], also = [];
      if (f.share < .3 && !mine) continue;      // too high for so short a trip
      if (peak > l.ft && !mine) { under++; continue; }
      if (peak > l.ft - 1000) no.push(peak > l.ft ? 'below the terrain' : 'less than 1,000 ft above terrain'); const low = no.length > 0;
      const thick = (c, z) => at(c, z).C >= 55, cl = runs(c => inn(c) && thick(c, zs(c))), ic = runs(c => inn(c) && iced(at(c, zs(c)))); if (ic.length) no.push(`icing risk ${where(ic)}`); else if (cl.length) (ifr ? also : no).push(`in cloud ${where(cl)}`);
      if (!ifr) {      // VFR: stay 1,000 ft above or below cloud, and have a clear way up and down
        const close = runs(c => { const z = zs(c); return inn(c) && z > 3000 && z > c.elev + 1000 && !thick(c, z) && [-900, -450, 450, 900].some(d => thick(c, z + d)); }); if (close.length && !cl.length) no.push(`less than 1,000 ft from cloud ${where(close)}`);
        const shut = c => { for (let h = c.elev + 200; h <= zs(c); h += 200) if (thick(c, h)) return true; return false; }, ends = [shut(cols[0]) && 'climb', shut(cols[cols.length - 1]) && 'descent'].filter(Boolean); if (ends.length) no.push(`cloud in the way of the ${ends.join(' and ')}`);
      }
      const over = runs(c => { const z = zs(c); if (!inn(c)) return false; for (let h = c.elev + 200; h < z - 200; h += 300) if (at(c, h).C >= 55) return at(c, z).C < 55; return false; }); if (!ifr && over.length) also.push(`cloud below you ${where(over)}`);
      const tm = runs(c => inn(c) && cls(read(c, zs(c))) >= 2), tl = runs(c => inn(c) && cls(read(c, zs(c))) >= 1), worst = Math.max(...cols.filter(inn).map(c => cls(read(c, zs(c)))), 0);
      if (tm.length) no.push(`${WORD[worst]} turbulence ${where(tm)}`); else if (tl.length) also.push(`light turbulence ${where(tl)}`);
      out.push({ ...l, ms: f.ms, wind: f.wind, mine, low, no, also });
    }
    const ok = out.filter(l => !l.no.length), pickOf = L => { if (!L.length) return null; const b = Math.max(...L.map(l => l.wind)), near = L.filter(l => b - l.wind < 1.5), m = near.find(l => l.mine); return m || near[0]; };      // most tailwind or least headwind; if equal, yours or the lowest
    return { list: out, tail: true, best: pickOf(ok)?.txt ?? null, blown: (pickOf(out.filter(l => !l.low)) || pickOf(out))?.txt ?? null, quick: ok.length ? ok.reduce((a, b) => b.ms < a.ms ? b : a).txt : null, mixed, ifr, odd, tas, under: under ? Math.ceil(peak / 100) * 100 : 0, max, up: perf(tas).up };
  }

  // ---------- display ----------
  const el = (t, c, s) => { const e = document.createElement(t); if (c) e.className = c; if (s != null) e.textContent = s; return e; };
  let D = null, bx = null, tip = null;
  const pairT = x => { const C = D.cols; let i = 1; while (i < C.length - 1 && C[i].x < x) i++; return [C[i - 1], C[i], clamp((x - C[i - 1].x) / (C[i].x - C[i - 1].x), 0, 1)]; };
  const tbAt = (x, z) => { const [a, b, f] = pairT(x); return lerp(read(a, z), read(b, z), f); };
  const words = (x, z) => { const [a, b, f] = pairT(x), k = cls(tbAt(x, z)); return k ? `${WORD[k]} turbulence (${cause(f < .5 ? a : b, z)})` : 'smooth'; };

  function draw() {
    const cv = $('tb'); if (!D || $('air').hidden) return; const W = cv.parentElement.clientWidth; if (!W) return; const H = 210, dpr = Math.min(devicePixelRatio || 1, 3); cv.width = W * dpr; cv.height = H * dpr; cv.style.height = H + 'px';
    const c = cv.getContext('2d'); c.scale(dpr, dpr); const ink = getComputedStyle(document.body).color, soft = getComputedStyle($('sub')).color, dark = matchMedia('(prefers-color-scheme:dark)').matches, x0 = 36, x1 = W - 10, y0 = 8, y1 = H - 36, pw = x1 - x0, ph = y1 - y0, top = D.top, X = f => x0 + f * pw, Y = z => y1 - z / top * ph; bx = { x0, x1, y0, y1, pw, ph };
    c.save(); c.beginPath(); c.rect(x0, y0, pw, ph); c.clip(); c.fillStyle = dark ? '#1a2833' : '#eef2f5'; c.fillRect(x0, y0, pw, ph);
    for (let x = 0; x < pw; x += 2) for (let y = 0; y < ph; y += 2) { const k = cls(tbAt((x + 1) / pw, (ph - y - 1) / ph * top)); if (k) { c.fillStyle = COL[k]; c.fillRect(x0 + x, y0 + y, 2, 2); } }
    c.beginPath(); c.moveTo(x0, y1 + 2); D.ter.forEach((h, i) => c.lineTo(X(i / (D.ter.length - 1)), Math.min(Y(h), y1 - 1))); c.lineTo(x1, y1 + 2); c.closePath(); c.fillStyle = '#5d4a37'; c.fill();
    if (D.A) { c.beginPath(); D.cols.forEach((k, i) => c[i ? 'lineTo' : 'moveTo'](X(k.x), Y(k.zc))); for (const [w, s] of [[5, '#fff'], [2.4, '#111']]) { c.lineWidth = w; c.strokeStyle = s; c.stroke(); } }
    if (tip) { c.beginPath(); c.arc(X(tip.x), Y(tip.z), 6, 0, 7); c.fillStyle = '#fff'; c.fill(); c.lineWidth = 2.5; c.strokeStyle = '#111'; c.stroke(); } c.restore();
    c.font = '12px system-ui'; c.textBaseline = 'middle'; c.textAlign = 'right'; c.fillStyle = soft; const dz = top <= 10000 ? 2000 : top <= 18000 ? 3000 : 10000; for (let z = 0; z <= top; z += dz) c.fillText(z ? z / 1000 : 'ft', x0 - 5, clamp(Y(z), y0 + 5, y1 - 2));
    c.fillStyle = ink; if (D.wp) { let last = -99; D.wp.forEach((p, i) => { const x = X(p.x), e = i === D.wp.length - 1; if (!e && (x - last < 50 || (i && x1 - x < 50))) return; last = x; c.textAlign = i === 0 ? 'left' : e ? 'right' : 'center'; c.fillText(p.n, x, y1 + 14); }); }
    else for (const f of [0, .25, .5, .75, 1]) { const t = D.t0 + (D.t1 - D.t0) * f; c.textAlign = f === 0 ? 'left' : f === 1 ? 'right' : 'center'; c.fillText(zulu(t), X(f), y1 + 14); if (f === 0 || f === 1) c.fillText(day(t), X(f), y1 + 28); }
  }
  function tell() { const r = $('tbread'); if (!tip) { r.textContent = 'Touch the turbulence chart to read any point.'; return; } const t = D.t0 + (D.t1 - D.t0) * tip.x, [a, b, f] = pairT(tip.x), g = D.ter[Math.round(tip.x * (D.ter.length - 1))]; r.textContent = `${ftxt(Math.round(tip.z / 100) * 100)} ft, ${D.wp ? Math.round(tip.x * D.total) + ' nm, ' + zulu(lerp(a.t, b.t, f)) : day(t) + ' ' + zulu(t)}: ${tip.z < g ? 'below the ground' : words(tip.x, tip.z)}`; }
  function summary() {
    const C = D.cols, F = [], when = i => D.wp ? `${Math.round(C[i].d)} nm` : `${day(C[i].t)} ${zulu(C[i].t)}`, at = z => { const r = []; C.forEach((c, i) => { const h = z(c), k = cls(read(c, h)); if (!k) return; const l = r[r.length - 1], y = cause(c, h); l && l.b === i - 1 && l.k === k ? l.b = i : r.push({ a: i, b: i, k, y }); }); r.sort((p, q) => q.k - p.k || (q.b - q.a) - (p.b - p.a)); return r.slice(0, 3).map(s => `${WORD[s.k]} ${s.a === s.b ? 'near ' + when(s.a) : when(s.a) + ' to ' + when(s.b)} (${s.y})`).join('; ') || 'smooth'; };
    if (D.A) F.push([`At ${D.A.txt}`, at(c => c.zc)]); else for (const h of [2000, 5000]) F.push([`${ftxt(h)} ft above ground`, at(c => c.elev + h)]);
    $('tbfacts').replaceChildren(...F.map(([a, b]) => { const li = el('li'); li.append(el('span', '', a), el('div', /moderate|severe/.test(b) ? 'bad' : '', b[0].toUpperCase() + b.slice(1))); return li; }));
  }
  function table(L) {
    const box = $('lv'), topb = $('lvtop'); box.replaceChildren(); topb.replaceChildren(); topb.hidden = !L; if (!L) return;
    const find = t => L.list.find(l => l.txt === t), mine = L.list.find(l => l.mine), best = find(L.best), blown = find(L.blown), quick = find(L.quick), gain = l => { const m = Math.round((mine.ms - l.ms) / 6e4); return m > 0 ? `${m} min faster` : m < 0 ? `${-m} min slower` : 'same time'; };
    const top = best || blown, p = el('p', 'pick'); p.append(el('b', '', `Best wind: ${top.txt}, ${windTxt(top.wind)}`), top === mine ? 'This is the level you chose.' : `Your ${mine.txt} has ${windTxt(mine.wind)}. ${gain(top) === 'same time' ? 'Both take the same time' : `${top.txt} is ${gain(top)}`}, climb included.`); topb.append(p);
    if (!best) topb.append(el('p', 'bad', `${L.ifr ? 'No level is free of trouble' : 'Not good VFR weather at any level'}. At ${top.txt}: ${top.no.join('; ')}.`));
    if (best && blown.wind - best.wind >= 1.5) topb.append(el('p', 'note', `${blown.txt} has better wind (${windTxt(blown.wind)}), but: ${blown.no.join('; ')}.`));
    if (best && quick !== best && best.ms - quick.ms >= 9e4) topb.append(el('p', 'note', `${quick.txt} gets you there ${Math.round((best.ms - quick.ms) / 6e4)} min sooner, because the climb is shorter.`));
    const big = Math.max(10, ...L.list.map(l => Math.abs(l.wind)));
    const u = el('ul'); for (const l of [...L.list].reverse()) { const li = el('li', l === top ? 'best' : ''), b = el('button', '', ''), n = el('div'), w = el('span', 'w' + (l.wind < 0 ? ' hd' : ''), windTxt(l.wind)), bar = el('i'); bar.style.width = Math.abs(l.wind) / big * 100 + '%'; w.append(bar); b.type = 'button'; b.append(el('b', '', l.txt), w, el('span', '', l.mine ? 'your level' : gain(l))); b.setAttribute('aria-label', `Use ${l.txt}`); b.disabled = l.mine; b.onclick = () => { $('alt').value = l.txt.replace(' ft', '').replace(',', ''); $('f').requestSubmit(); };
      if (l.no.length) n.append(el('span', 'bad', l.no.join('; '))); if (l.also.length) n.append(`${l.no.length ? '; ' : ''}${l.also.join('; ')}`); li.append(b); if (n.childNodes.length) li.append(n); u.append(li); } box.append(u);
    box.append(el('p', 'note', `Tap a level to use it. ${L.ifr ? 'IFR' : 'VFR'} levels for ${L.odd ? 'an eastbound' : 'a westbound'} magnetic track${L.mixed ? ' (part of this route goes the other way, so the rule changes along it)' : ''}, up to ${ftxt(L.max)} ft${L.under ? `; lower ones are left out because the ground rises to about ${ftxt(L.under)} ft` : ''}. Counts the climb and descent at ${ftxt(L.up)} ft/min, with ${L.tas} kt true airspeed at every level; the engine and fuel are not counted. The best one has the most tailwind or the least headwind${L.ifr ? '' : ', keeps you out of cloud and 1,000 ft from it, and leaves the climb and descent clear'}. If winds are within 1.5 kt, it picks yours, or else the lowest. Airspace and oxygen are not checked.`));
  }
  function show(G) {
    D = G.air || (G.cols?.[0]?.tb ? { ...G, top: Math.min(G.top, G.tbTop || 45000) } : null); tip = null; $('air').hidden = !D && !G.airFail; $('airfail').textContent = G.airFail || ''; $('airok').hidden = !D; if (!D) { table(null); return; }
    { const L = D.lv?.tail ? D.lv : null; $('lvbox').hidden = !L; table(L); } draw(); tell(); summary();
    $('tbnote').textContent = `Worked out by this app from ${D.mname} winds, temperatures, sun, gusts and hills, for a light aircraft. It is an estimate: check the official SIGMET and turbulence charts. Compared with 80 pilot reports over the USA on 26 Dec 2026, mostly airliners, it told rough air from smooth fairly well but missed about two rough reports in five. ${D.noRel ? 'Hills could not be loaded, so turbulence over them is missing.' : ''}`;
  }
  const move = e => { const r = $('tb').getBoundingClientRect(); tip = { x: clamp((e.clientX - r.left - bx.x0) / bx.pw, 0, 1), z: clamp((bx.y1 - (e.clientY - r.top)) / bx.ph, 0, 1) * D.top }; requestAnimationFrame(() => { draw(); tell(); }); };
  $('tb').addEventListener('pointerdown', move); $('tb').addEventListener('pointermove', e => { if (e.buttons || e.pointerType === 'mouse') move(e); });
  $('tb').addEventListener('keydown', e => { const m = { ArrowLeft: [-.02, 0], ArrowRight: [.02, 0], ArrowUp: [0, 500], ArrowDown: [0, -500] }[e.key]; if (!m || !D) return; e.preventDefault(); tip ||= { x: .5, z: D.top / 3 }; tip = { x: clamp(tip.x + m[0], 0, 1), z: clamp(tip.z + m[1], 0, D.top) }; draw(); tell(); });
  return { addTurb, levels, show, draw, words, fly, turb, relief, read, cls };
})();
