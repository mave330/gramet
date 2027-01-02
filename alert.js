'use strict';
// Traffic alert: looks a minute ahead at every aircraft that Traffic receives, then warns by sound, by a flashing mark on the map and by a radar screen.
// It never says where to go: the positions are seconds old and many aircraft send nothing. Uses $, R, dist, bearing, store, clamp from app.js.
const Alert = window.Alert = (() => {
  const on = Object.assign({ on: true, sound: true, reg: '' }, store.get('alert')), SLOW = [3, 4, 6, 7, 11, 12, 13], FLY = 30;      // kinds that may fly slower than 10 kt; below 30 kt you are on the ground
  let X = null, hist = [], fields = null, shots = new Map(), mine = new Map(), quiet = new Map(), curl = new Map(), scene = null, demo = null, loop = null, seenAt = 0;
  const turn = d => ((d + 540) % 360) - 180, reg = t => (t || '').toUpperCase().replace(/[^A-Z0-9]/g, ''), save = () => store.set('alert', on);
  const fresh = f => f && Date.now() - f.t < 20000, flying = f => fresh(f) && f.gs > FLY && f.trk != null, armed = () => on.on && !!X && flying(X.fix) && !!window.Extra?.state.on.traf;

  // ---------- you ----------
  function fix(f) { hist.push({ t: f.t, lat: f.lat, lon: f.lon, alt: f.alt, gs: f.gs, trk: f.trk }); while (hist.length && f.t - hist[0].t > 120000) hist.shift(); }
  function climb() {      // ft/min over the last ten seconds or so
    const b = hist[hist.length - 1], a = b && hist.find(h => b.t - h.t <= 12000); return !a || a.alt == null || b.alt == null || b.t - a.t < 4000 ? 0 : clamp((b.alt - a.alt) / (b.t - a.t) * 6e4, -3000, 3000);
  }
  const bends = () => { const b = hist[hist.length - 1], a = b && hist.find(h => b.t - h.t <= 6000); return !!a && a.trk != null && b.trk != null && b.t - a.t > 2500 && Math.abs(turn(b.trk - a.trk)) / (b.t - a.t) * 1000 > 2.5; };      // you are turning
  const ahead = (f, s) => { const d = f.gs * s / 3600 / 60, r = f.trk * R; return { ...f, lat: f.lat + d * Math.cos(r), lon: f.lon + d * Math.sin(r) / Math.cos(f.lat * R) }; };
  function own() { const f = X.fix; if (!flying(f)) return null; const s = clamp((Date.now() - f.t) / 1000, 0, 5), vs = climb(); return { ...ahead(f, s), vs, bends: bends(), alt: f.alt == null ? null : f.alt + vs * s / 60 }; }
  const was = t => { let a = null; if (hist.length && t < hist[0].t) return hist[0].t - t < 20000 && hist[0].gs != null && hist[0].trk != null ? ahead(hist[0], (t - hist[0].t) / 1000) : null; for (const h of hist) { if (h.t > t) { if (!a) return null; const k = (t - a.t) / (h.t - a.t); return h.t - a.t > 15000 ? null : { ...h, lat: a.lat + (h.lat - a.lat) * k, lon: a.lon + (h.lon - a.lon) * k }; } a = h; } return a && t - a.t < 3000 && a.gs != null && a.trk != null ? ahead(a, (t - a.t) / 1000) : null; };
  // Your own FLARM, SafeSky or transponder comes back in the lists, seconds late. A report from where you were at that very moment is you; one that was seen elsewhere first has to match four times.
  function learn(list, got) {
    if (!X || !flying(X.fix) || seenAt === got) return; seenAt = got;
    for (const [k, c] of curl) if (got - c.t > 90000) curl.delete(k);
    for (const a of list) {
      const t = got - a.s * 1000, m = mine.get(a.x), c = curl.get(a.x), P = { lat: a.y, lon: a.z }; if (!c || t - c.t > 900) curl.set(a.x, { t, d: a.d, on: !!c && t - c.t < 25000 && a.g > 10 && Math.abs(turn(a.d - c.d)) > Math.min(60, 5 * (t - c.t) / 1000) });      // a circling glider
      if (on.reg && reg(a.c) === reg(on.reg)) { mine.set(a.x, { n: 9, t }); continue; }
      if (dist(X.fix, P) > 1.5) { mine.delete(a.x); continue; } if (m && t - m.t < 900) continue; const w = was(t); if (!w) continue;
      const ok = dist(w, P) < .05 + w.gs * 2 / 3600 && (w.alt == null || a.q || Math.abs(a.h - w.alt) < 300) && Math.abs(a.g - w.gs) < 20 && Math.abs(turn(a.d - w.trk)) < 30;
      const n = m?.n || 0; mine.set(a.x, ok ? { n: Math.min(9, n + 1), t, other: m?.other } : { n: n > 4 ? n - 2 : 0, t, other: n > 4 ? m.other : true });
    }
  }
  const self = x => { const m = mine.get(x); return !!m && m.n >= (m.other ? 4 : 1); };

  // ---------- how dangerous ----------
  function field(P, far) {      // height of the nearest airfield
    fields ??= (X.chart?.ad.features || []).filter(f => f.properties.e != null).map(f => [f.geometry.coordinates[0], f.geometry.coordinates[1], f.properties.e]); let m = far, e = null; const k = Math.cos(P.lat * R);
    for (const q of fields) { const dy = (q[1] - P.lat) * 60; if (dy > m || dy < -m) continue; const d = Math.hypot(dy, (q[0] - P.lon) * 60 * k); if (d < m) { m = d; e = q[2]; } } return e;
  }
  function judge(f, a, p, s) {      // f: you now, p: where the other one is now, s: age of its last report, seconds
    const k = Math.cos(f.lat * R), dx = (p[0] - f.lon) * 60 * k, dy = (p[1] - f.lat) * 60, d = Math.hypot(dx, dy), h = a.h + a.v * Math.min(s, 30) / 60, dh = f.alt == null || a.h == null ? null : h - f.alt, rough = a.q ? 500 : 0;
    const vx = (a.g * Math.sin(a.d * R) - f.gs * Math.sin(f.trk * R)) / 3600, vy = (a.g * Math.cos(a.d * R) - f.gs * Math.cos(f.trk * R)) / 3600, vv = vx * vx + vy * vy, still = vv < (12 / 3600) ** 2, rv = dx * vx + dy * vy;
    const t = still || rv >= 0 ? 0 : Math.min(90, -rv / vv), miss = Math.hypot(dx + vx * t, dy + vy * t), vz = (a.v - f.vs) / 60, z1 = (dh || 0) + vz * Math.max(0, t - 8), z2 = (dh || 0) + vz * (t + 8), near = dh == null ? 0 : z1 * z2 < 0 ? 0 : Math.min(Math.abs(z1), Math.abs(z2)), apart = dh == null ? 0 : Math.abs(dh), gone = !still && rv >= 0, u = Math.min(.25, s * .01), short = f.bends || curl.get(a.x)?.on, T2 = short ? 25 : 60, T3 = short ? 15 : 35;      // in a turn a straight line is soon wrong
    let lv = d < 4 && apart < 1200 + rough ? 1 : 0;
    if (d < (gone ? .5 : .8) && apart < 600 + rough || !gone && t <= T2 && miss < .6 + u && near < 750 + rough && apart < 3000) lv = 2;
    if (d < (gone ? .2 : .3) && apart < 300 + rough || !gone && t <= T3 && miss < .25 + u && near < 450 + rough && apart < 2000) lv = 3;
    if (lv === 3 && (s > 25 || rough || dh == null)) lv = 2;      // too old or too vague for the red one
    return { a, x: a.x, lv, d, dh, t, miss, gone, s, p, vx, vy, b: (Math.atan2(dx, dy) / R + 360) % 360, h };
  }
  // list: what Traffic holds; at(a): its place now; age(a): seconds since it was seen. Gives back the level of each one near you
  function look(list, at, age, got) {
    learn(list, got); const T = Date.now(), L = new Map(), f = X && on.on && own(); if (!f) { if (!demo) drop(); shots.clear(); return L; }
    const g = f.alt == null ? null : field(f, 2), low = g != null && f.alt < g + 300, all = [];
    for (const a of list) {
      const p = at(a), P = { lat: p[1], lon: p[0] }; if (Math.abs(P.lat - f.lat) > .12 || dist(f, P) > 6) continue; if (self(a.x)) { L.set(a.x, -1); continue; } const s = age(a); if (s > 45 || a.k === 14 || a.g < 10 && !SLOW.includes(a.k) || f.alt == null && a.h > 5000) continue;
      const q = judge(f, a, p, s); if (q.lv > 1) { const e = field(P, 1.5); if (low || e != null && a.h < e + 150) q.lv = Math.min(1, q.lv); }      // near the ground yourself, or the other one is on an airfield
      const o = shots.get(a.x), real = q.lv; if (o && o.lv > real && T - o.t < 6000 && !low) q.lv = o.lv; else shots.set(a.x, { lv: real, t: T });      // a level stays for six seconds: no flicker
      L.set(a.x, q.lv); all.push(q);
    }
    for (const [k, o] of shots) if (T - o.t > 60000) shots.delete(k); act(f, all, false); return L;
  }
  function act(f, all, test) {
    const T = Date.now(), hot = all.filter(q => q.lv > 1 && !(quiet.get(q.x)?.until > T && quiet.get(q.x).lv >= q.lv)).sort((a, b) => b.lv - a.lv || (a.t || 0) + a.d * 30 - (b.t || 0) - b.d * 30);
    if (demo && !test) { if (!hot.length) return; stopTest(); } if (!hot.length) { if (scene && T - scene.last > 3500) drop(); else if (scene) { scene.f = f; scene.all = all; scene.t = T; } return; }
    const q = hot[0], first = !scene, s = scene ??= { said: new Map(), test }; Object.assign(s, { f, all, q, t: T, last: T, test }); const v = s.said.get(q.x), up = !v || q.lv > v.lv; if (first) show();
    if (up || q.lv === 3 && !q.gone && T - v.t > 9000) { s.said.set(q.x, { lv: Math.max(q.lv, v?.lv || 0), t: T }); sound(q); } words(); paint();
  }
  function drop() { if (!scene) return; scene = null; clearInterval(loop); loop = null; $('tcas').hidden = true; window.speechSynthesis?.cancel(); }

  // ---------- sound ----------
  let ctx = null;
  function unlock() { if (!on.sound) return; try { ctx ??= new (window.AudioContext || window.webkitAudioContext)(); if (ctx.state !== 'running') ctx.resume().catch(() => { }); } catch { } if (!unlock.v && window.speechSynthesis) { unlock.v = true; const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } }      // phones stay silent until the first touch
  const ready_ = () => !on.on || !on.sound || ctx?.state === 'running';
  function beeps(red) {
    if (!ctx) return; if (ctx.state !== 'running') ctx.resume().catch(() => { }); const t0 = ctx.currentTime + .03, L = red ? [0, .13, .26, .5, .63, .76].map((t, i) => [t, i % 3 === 1 ? 1050 : 1400, .1]) : [[0, 880, .17], [.2, 1175, .26]];
    for (const [t, hz, len] of L) { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'square'; o.frequency.value = hz; g.gain.setValueAtTime(0, t0 + t); g.gain.linearRampToValueAtTime(.5, t0 + t + .01); g.gain.setValueAtTime(.5, t0 + t + len - .02); g.gain.linearRampToValueAtTime(0, t0 + t + len); o.connect(g).connect(ctx.destination); o.start(t0 + t); o.stop(t0 + t + len + .02); }
  }
  const clock = q => Math.round(((q.b - scene.f.trk + 360) % 360) / 30) || 12, high = q => q.dh == null ? 'height unknown' : Math.abs(q.dh) < 150 ? 'same height' : `${Math.round(Math.abs(q.dh) / 100) * 100} feet ${q.dh < 0 ? 'below' : 'above'}`;
  function sound(q) {
    navigator.vibrate?.(q.lv === 3 ? [200, 100, 200, 100, 200] : [200]); if (!on.sound) return;
    try { if (navigator.audioSession) { navigator.audioSession.type = 'playback'; clearTimeout(sound.t); sound.t = setTimeout(() => navigator.audioSession.type = 'auto', 9000); } } catch { }      // iPhone: also with the ring switch on silent
    beeps(q.lv === 3); if (!window.speechSynthesis) return; const far = q.d < .25 ? 'very close' : q.d < .75 ? 'half a mile' : `${q.d < 1.25 ? 1 : q.d.toFixed(1).replace('.0', '')} mile${q.d < 1.25 ? '' : 's'}`, u = new SpeechSynthesisUtterance(`${q.lv === 3 ? 'Traffic! Traffic!' : 'Traffic,'} ${clock(q)} o'clock, ${far}, ${high(q)}`);
    u.lang = 'en-GB'; u.rate = 1.08; setTimeout(() => { if (!scene) return; speechSynthesis.cancel(); speechSynthesis.speak(u); }, q.lv === 3 ? 900 : 520);
  }

  // ---------- the radar screen ----------
  const AMBER = '#ffb000', RED = '#ff2b2b', CYAN = '#58d6ff';
  function show() { const b = $('tcas'); b.hidden = false; clearInterval(loop); loop = setInterval(paint, 100); }
  function words() {
    const { q, f, all, test } = scene, b = $('tcas'), n = all.filter(o => o.lv > 1).length - 1; b.classList.toggle('red', q.lv === 3); const put = (i, t) => { if ($(i).textContent !== t) $(i).textContent = t; };
    put('tcH', `${test ? 'TEST: ' : ''}TRAFFIC${q.lv === 3 ? ' CLOSE' : ''}`); put('tcB', `${clock(q)} o\u2019clock`); put('tcD', `${q.d.toFixed(1)} nm, ${q.dh == null ? 'height unknown' : Math.abs(q.dh) < 50 ? 'same height' : `${Math.round(Math.abs(q.dh) / 50) * 50} ft ${q.dh < 0 ? 'below' : 'above'}`}${q.a.v > 300 ? ', climbing' : q.a.v < -300 ? ', descending' : ''}`);
    put('tcC', q.gone ? 'Moving away' : q.t < 3 ? 'Close to you now' : `Closest in ${Math.round(q.t / 5) * 5 || 5} s: ${q.miss < .1 ? 'straight at you' : `about ${q.miss.toFixed(1)} nm`}`); put('tcI', [[q.a.c, q.a.m].filter(Boolean).join(' '), `seen ${Math.round(q.s)} s ago by ${q.a.o}`, n > 0 ? `${n} more close` : ''].filter(Boolean).join(', '));
  }
  function paint() {
    if (!scene) return; const c = $('tcR'), w = c.clientWidth, h = c.clientHeight, D = Math.min(3, devicePixelRatio || 1); if (!w || !h) return; if (c.width !== Math.round(w * D) || c.height !== Math.round(h * D)) { c.width = Math.round(w * D); c.height = Math.round(h * D); }
    const g = c.getContext('2d'), { f, all, q, t } = scene, dt = (Date.now() - t) / 1000, r = Math.min(w, h) / 2 - 16, cx = w / 2, cy = h / 2, R0 = [1, 2, 4, 6].find(v => q.d * 1.15 < v) || 6, k = r / R0, on_ = Date.now() % 500 < 330; g.setTransform(D, 0, 0, D, 0, 0); g.clearRect(0, 0, w, h); g.lineJoin = 'round';
    g.strokeStyle = '#8fa3b5'; g.fillStyle = '#8fa3b5'; g.lineWidth = 1.5; for (let i = 0; i < 12; i++) { const a = i * 30 * R, s = Math.sin(a), o = -Math.cos(a), L = i % 3 ? 7 : 13; g.beginPath(); g.moveTo(cx + s * r, cy + o * r); g.lineTo(cx + s * (r - L), cy + o * (r - L)); g.stroke(); g.beginPath(); g.arc(cx + s * r / 2, cy + o * r / 2, 1.8, 0, 7); g.fill(); }
    g.globalAlpha = .6; g.beginPath(); g.arc(cx, cy, r, 0, 7); g.stroke(); g.globalAlpha = 1; g.font = '600 13px system-ui'; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(`${R0} nm`, cx + r * .72, cy + r * .78); g.fillText(R0 / 2, cx + r * .38, cy + r * .4);
    g.strokeStyle = '#fff'; g.lineWidth = 3; g.beginPath(); for (const [a, b, e, l] of [[0, -11, 0, 11], [-11, -2, 11, -2], [-5, 9, 5, 9]]) { g.moveTo(cx + a, cy + b); g.lineTo(cx + e, cy + l); } g.stroke();
    for (const o of [...all].sort((a, b) => a.lv - b.lv)) {
      const dx = Math.sin(o.b * R) * o.d + o.vx * dt, dy = Math.cos(o.b * R) * o.d + o.vy * dt, a = -f.trk * R, x = cx + (dx * Math.cos(a) + dy * Math.sin(a)) * k, y = cy - (dy * Math.cos(a) - dx * Math.sin(a)) * k, d = Math.hypot(x - cx, y - cy); if (d > r + 4) continue; const big = o.lv > 1, col = o.lv === 3 ? RED : o.lv === 2 ? AMBER : CYAN, z = big ? 11 : 7;
      if (big) { const v = Math.hypot(o.vx, o.vy) || 1, L = Math.min(v * 20 * k, 70), m = Math.atan2(o.vx, o.vy) - f.trk * R; g.strokeStyle = col; g.lineWidth = 2; g.setLineDash([5, 4]); g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.sin(m) * L, y - Math.cos(m) * L); g.stroke(); g.setLineDash([]); }      // where it goes, seen from you, in 20 seconds
      if (!big || on_ || o.x !== q.x) { g.fillStyle = g.strokeStyle = col; g.lineWidth = 2; g.beginPath(); if (o.lv === 3) g.rect(x - z, y - z, 2 * z, 2 * z); else if (o.lv === 2) g.arc(x, y, z, 0, 7); else { g.moveTo(x, y - z); g.lineTo(x + z, y); g.lineTo(x, y + z); g.lineTo(x - z, y); g.closePath(); } o.lv ? g.fill() : g.stroke(); }
      if (o.dh != null) { g.fillStyle = col; g.font = `700 ${big ? 17 : 13}px system-ui`; g.textAlign = 'center'; const n = Math.round(Math.abs(o.dh) / 100); g.fillText(`${o.dh < 0 ? '\u2212' : '+'}${String(n).padStart(2, '0')}${o.a.v > 300 ? '\u2191' : o.a.v < -300 ? '\u2193' : ''}`, clamp(x, 24, w - 24), o.dh < 0 ? y + z + 13 : y - z - 12); }
    }
  }
  function hush() { const T = Date.now(); if (scene?.test) { stopTest(); return drop(); } for (const q of scene?.all || []) if (q.lv > 1) quiet.set(q.x, { until: T + 60000, lv: q.lv }); drop(); }

  // ---------- a made-up aircraft, to see and hear it ----------
  function stopTest() { clearInterval(demo?.i); demo = null; if (scene?.test) drop(); }
  function test() {
    stopTest(); drop(); unlock(); X?.close(); const t0 = Date.now(), f0 = { lat: 48.75, lon: 2.1, alt: 2500, gs: 100, trk: 0, vs: 0 }, o = along(along(f0, 55, 1.5), 0, .12), a = { x: 'TEST', g: 110, d: 283, h: 2750, v: -250, c: 'F-TEST', m: '', k: 8, o: 'nobody' };
    const step = () => { const s = (Date.now() - t0) / 1000; if (s > 60 || s > 45 && !scene) return stopTest(); const f = ahead(f0, s), p = ahead({ ...o, gs: a.g, trk: a.d }, s), q = judge(f, { ...a, h: a.h + a.v * s / 60 }, [p.lon, p.lat], 2); q.lv = Math.max(q.lv, s < 4 ? 2 : 0); act(f, [q], true); }; demo = { i: setInterval(step, 500) }; step();
  }

  return {
    ready(o) {
      X = o; $('tcX').onclick = hush; $('sAl').checked = on.on; $('sAl').onchange = e => { on.on = e.target.checked; save(); if (!on.on) drop(); window.Extra?.moved(); }; $('sAs').checked = on.sound; $('sAs').onchange = e => { on.sound = e.target.checked; save(); unlock(); }; $('sReg').value = on.reg; $('sReg').onchange = e => { on.reg = e.target.value.trim().toUpperCase(); e.target.value = on.reg; save(); mine.clear(); }; $('bTest').onclick = test;
      document.addEventListener('visibilitychange', () => { if (!document.hidden && ctx) ctx.resume?.().catch(() => { }); });
    },
    fix, learn, look, armed, flying, test, judge, unlock, get heard() { return ready_(); }, get state() { return { on, mine, curl, shots, quiet, scene, demo, hist, ctx }; }
  };
})();
addEventListener('click', () => { if (window.Extra?.state.on.traf) Alert.unlock(); }, true);
