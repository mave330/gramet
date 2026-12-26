"""Tracks of today's light aircraft over France, collected all day and forgotten at midnight.

The free feeds only tell where an aircraft is now, so this asks them every 30 seconds (every 2 minutes when nobody flies) and joins the dots.
Light aircraft: aeroplanes under 7 tonnes, helicopters, gliders, microlights, paragliders and balloons. Anything seen fast or high once is left out for the day.
No registration and no name is kept: only the kind, the place, the height and the time.
"""
import array, gzip, json, math, os, threading, time, urllib.request
import live

BOX, SPOTS, REACH = (41.2, 51.3, -5.4, 9.8), ((43.5, 6), (45.5, -2), (48, 3)), 235      # south, north, west, east; three circles that cover France, in nautical miles
FAST, HIGH, GAP = 230, 20000, 360      # knots, feet, seconds without news that end a track
SLOW = {3, 6, 7, 11}      # helicopters, hang gliders, paragliders, balloons may fly very slowly


def nm(a, b, c, d): return 60 * math.hypot(a - c, (b - d) * math.cos(math.radians(a)))
def today(t): return int((t + 3600) // 86400)      # midnight in France, winter time


class Track:
    __slots__ = ('id', 'k', 'x', 'y', 'h', 't', 'skip', 'box')

    def __init__(self, id, k): self.id, self.k, self.x, self.y, self.h, self.t, self.skip, self.box = id, k, array.array('i'), array.array('i'), array.array('h'), array.array('i'), [], None

    def put(self, y, x, h, t, tol=80):      # straight stretches keep only their ends: tol is the largest error, in metres
        p = (round(y * 1e4), round(x * 1e4), round(h / 100), int(t)); b = self.box; self.box = (min(b[0], p[0]), min(b[1], p[1]), max(b[2], p[0]), max(b[3], p[1])) if b else (p[0], p[1], p[0], p[1])
        if len(self.t) > 1 and len(self.skip) < 12:
            q = (self.y[-1], self.x[-1], self.h[-1], self.t[-1]); a = (self.y[-2], self.x[-2], self.h[-2], self.t[-2]); k = math.cos(math.radians(y)); m = tol / 11.1; T = max(1, p[3] - a[3])
            dy, dx = p[0] - a[0], (p[1] - a[1]) * k; L = math.hypot(dx, dy)
            def near(c):
                cy, cx = c[0] - a[0], (c[1] - a[1]) * k; s = 0 if not L else max(0, min(1, (cy * dy + cx * dx) / L / L))
                return math.hypot(cy - s * dy, cx - s * dx) <= m and abs(c[2] - a[2] - (p[2] - a[2]) * (c[3] - a[3]) / T) <= 3
            if near(q) and all(near(c) for c in self.skip): self.skip.append(q); self.y[-1], self.x[-1], self.h[-1], self.t[-1] = p; return
        self.skip = []; self.y.append(p[0]); self.x.append(p[1]); self.h.append(p[2]); self.t.append(p[3])

    def real(self): b = self.box; return len(self.t) > 1 and nm(b[0] / 1e4, b[1] / 1e4, b[2] / 1e4, b[3] / 1e4) > .8      # not an aircraft that stands still

    def flat(self):
        o, a = [], (0, 0, 0, self.t[0])
        for p in zip(self.y, self.x, self.h, self.t): o += [p[0] - a[0], p[1] - a[1], p[2] - a[2], p[3] - a[3]]; a = p
        return [self.id, self.k, self.t[0], o]


class Day:
    def __init__(self): self.lock = threading.Lock(); self.clear(time.time())

    def clear(self, t): self.day, self.since, self.seen, self.name = today(t), int(t), 0, int(t * 1000); self.tracks, self.open, self.big, self.n, self.points = {}, {}, set(), 0, 0

    def take(self, planes, now):
        """planes: rows of live.adsb and live.ogn. Returns how many light aircraft were flying."""
        n = 0
        with self.lock:
            if today(now) != self.day: self.clear(now)
            self.seen = int(now); tol = 80 if self.points < 150_000 else 200 if self.points < 300_000 else 500
            for a in planes:
                x, k, h, g, la, lo = a['x'], a['k'], a['h'], a['g'], a['y'], a['z']
                if h is None or x in self.big: continue
                if k == 9 or g > FAST or h > HIGH:      # a jet, or as fast as one: its whole day goes
                    self.big.add(x); i = self.open.pop(x, None)
                    for j in [j for j, s in self.tracks.items() if i is not None and j == i]: self.points -= len(self.tracks.pop(j).t)
                    continue
                if not a.get('light') or not (BOX[0] <= la <= BOX[1] and BOX[2] <= lo <= BOX[3]) or g < (3 if k in SLOW else 15) or k in (1, 6, 7) and g > 160: continue
                n += 1; t = now - a['s']; s = self.tracks.get(self.open.get(x))
                if s:
                    dt = t - s.t[-1]
                    if dt < 8: continue
                    if dt > GAP or nm(la, lo, s.y[-1] / 1e4, s.x[-1] / 1e4) > dt / 3600 * 300 + .4: s = None
                if not s:
                    if self.points > 450_000: continue
                    self.n += 1; s = self.tracks[self.n] = Track(self.n, k); self.open[x] = self.n
                c = len(s.t); s.put(la, lo, h, t, tol); self.points += len(s.t) - c
        return n

    def give(self, since):      # the tracks that changed after "since"
        with self.lock:
            T = [s.flat() for s in self.tracks.values() if s.t[-1] > since and s.real()]
            return gzip.compress(json.dumps({'id': self.name, 't': self.seen, 'from': self.since, 's': T}, separators=(',', ':')).encode(), 5)

    def refill(self, j):      # what the previous version of this server had collected today
        with self.lock:
            if self.tracks or today(j['from']) != self.day: return 0
            for i, k, t, o in j['s']:
                s = Track(int(i), int(k)); a = [0, 0, 0, int(t)]
                for q in range(0, len(o), 4): a = [u + int(v) for u, v in zip(a, o[q:q + 4])]; s.y.append(a[0]); s.x.append(a[1]); s.h.append(a[2]); s.t.append(a[3])
                if len(s.t) > 1: s.box = (min(s.y), min(s.x), max(s.y), max(s.x)); self.tracks[s.id] = s; self.points += len(s.t)
            self.n = max(self.tracks, default=0); self.since = int(j['from']); self.name = int(time.time() * 1000); return len(self.tracks)


log = Day()


def look(spots=SPOTS, box=BOX):
    out, ok = {}, 0
    for f, a in [(live.ogn, (box[1], box[0], box[3], box[2]))] + [(live.adsb, (*s, REACH)) for s in spots]:
        try:
            for p in f(*a):
                if p['x'] not in out or p['s'] < out[p['x']]['s']: out[p['x']] = {**p, 'light': p['light'] or out.get(p['x'], {}).get('light', False)}
            ok += 1
        except (live.Down, ValueError, KeyError, TypeError) as e: print('day', f.__name__, repr(e)[:100], flush=True)
    return list(out.values()), ok


def run():
    old = [h for h in os.environ.get('NF_HOSTS', '').replace(' ', '').split(',') if h][:1]
    if old:      # a new version takes over the day from the one it replaces
        try: print('day: taken over', log.refill(json.loads(gzip.decompress(urllib.request.urlopen(urllib.request.Request(f'https://{old[0]}/day?since=0', headers={'Accept-Encoding': 'gzip'}), timeout=15).read(20_000_000)))), 'tracks', flush=True)
        except Exception as e: print('day: nothing taken over', repr(e)[:100], flush=True)
    while True:
        t = time.time(); n = 9
        try: planes, ok = look(); n = log.take(planes, time.time()) if ok else 9
        except Exception as e: print('day', repr(e)[:200], flush=True)
        time.sleep(max(5, (30 if n > 4 else 120) - (time.time() - t)))


tracks = live.Kept(log.give, 25, 25, 12)
