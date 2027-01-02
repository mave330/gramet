"""Live extras for the map, fetched only when someone asks and kept for a while so that the free sources are not overloaded.

notams()       every en-route NOTAM of the five French FIRs, from SOFIA-Briefing (DGAC, Licence Ouverte 2.0), kept 20 minutes
notams_at(ad)  NOTAM of one airfield, kept 20 minutes
traffic(la,lo) aircraft around a point: Open Glider Network (gliders, FLARM, SafeSky users who share), read live from its stream, or from its web page when the stream is down
               + adsb.fi (ADS-B and MLAT), or adsb.lol when it is down. Kept 3 seconds. Heights are above sea level
plates()       airfields that have a VFR plate;  plate(ad) the SIA's own PDF, unchanged
"""
import http.client, chart as ofm
import concurrent.futures, datetime, gzip, http.cookiejar, json, math, random, re, socket, statistics, threading, time, urllib.error, urllib.parse, urllib.request, uuid, zlib

SOFIA, SIA = 'https://sofia-briefing.aviation-civile.gouv.fr/sofia', 'https://www.sia.aviation-civile.gouv.fr/media/dvd'
FIRS = ['LFBB', 'LFEE', 'LFFF', 'LFMM', 'LFRR']
UA = {'User-Agent': 'Mozilla/5.0 (gramet web app)'}


class Down(Exception): pass


def get(url, limit=5_000_000, wait=20):
    try: return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=wait).read(limit)
    except (OSError, http.client.HTTPException) as e: raise Down(repr(e)[:120])


class Kept:
    """Answers kept for a time; one fetch at a time per answer; an old answer is better than none."""
    def __init__(self, make, life, old, most=60): self.make, self.life, self.old, self.most, self.have, self.locks, self.lock = make, life, old, most, {}, {}, threading.Lock()

    def __call__(self, *k):
        with self.lock: lock = self.locks.setdefault(k, threading.Lock())
        with lock:
            t, v = self.have.get(k, (0, None))
            if time.time() - t < self.life: return v
            try: n = self.make(*k)
            except Down as e:
                print('source down', self.make.__name__, e, flush=True)
                if v is not None and time.time() - t < self.old: return v
                raise
            with self.lock:
                self.have[k] = (time.time(), n)
                if len(self.have) > self.most:
                    for o in sorted(self.have, key=lambda o: self.have[o][0])[:len(self.have) - self.most]: self.have.pop(o); self.locks.pop(o, None)
            return n


# ---------- NOTAM ----------
def sofia(op, extra):  # the same three steps as the public page
    web = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
    web.addheaders = [*UA.items(), ('Accept', 'application/json'), ('X-Requested-With', 'XMLHttpRequest')]
    now = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(minutes=5)
    d = [('valid_from', now.strftime('%Y-%m-%dT%H:%M:%SZ')), ('duration', '2400'), ('traffic', 'V'), ('fl_lower', '0'), ('fl_upper', '195'), ('uuid', str(uuid.uuid4())), ('isFromSofia', 'true')] + extra
    def post(q):
        try: raw = web.open(SOFIA, urllib.parse.urlencode(q).encode(), timeout=40).read(9_000_000)
        except urllib.error.HTTPError as e: raw = e.read()
        return json.loads(raw)
    try:
        web.open(SOFIA + '/pages/notamsearcharea.html', timeout=20).read()
        post([(':operation', 'postsaveinsessionprepa'), ('operation', op), ('target', '#x'), ('href', '/sofia/pages/notamarea.html'), ('typeVol', ''), ('departure_date', now.strftime('%Y-%m-%d')), ('departure_time', now.strftime('%H:%M')), ('lang', 'en'), ('routeVal', 'false')] + d)
        j = json.loads(post([(':operation', op)] + d)['status.message'])
    except (OSError, ValueError, KeyError, TypeError) as e: raise Down(repr(e)[:120])
    if 'pibUid' not in j: raise Down(str(j)[:120])
    return j


def items(o):
    if isinstance(o, dict):
        if 'itemE' in o: yield o
        else:
            for v in o.values(): yield from items(v)
    elif isinstance(o, list):
        for v in o: yield from items(v)


def short(n):
    q = n.get('qLine') or {}; o = {'i': f"{n.get('nof', '')} {n.get('series', '')}{n.get('number', 0):04d}/{n.get('year', 0):02d}".strip(), 'q': q.get('code23', '') + q.get('code45', ''), 'a': n.get('itemA', ''), 'b': n.get('startValidity', ''), 'c': n.get('endValidity') or 'PERM', 'e': (n.get('itemE') or '').strip()}
    for k, s in (('d', 'itemD'), ('f', 'itemF'), ('g', 'itemG')):
        if n.get(s): o[k] = n[s]
    m = re.fullmatch(r'(\d\d)(\d\d)([NS])(\d{3})(\d\d)([EW])', n.get('coordinates') or '')
    if m: o['p'] = [round((int(m[4]) + int(m[5]) / 60) * (-1 if m[6] == 'W' else 1), 4), round((int(m[1]) + int(m[2]) / 60) * (-1 if m[3] == 'S' else 1), 4)]; o['r'] = n.get('radius') or 0
    o['lf'], o['uf'] = (q.get('lower') or 0) * 100, (q.get('upper') or 999) * 100
    return o


def squeeze(lists, t):
    seen = {}
    for j in lists:
        for n in items(j): seen[n.get('id') or json.dumps(n)] = short(n)
    return gzip.compress(json.dumps({'t': int(t), 'n': list(seen.values())}, ensure_ascii=False, separators=(',', ':')).encode(), 6)


def _notams():
    with concurrent.futures.ThreadPoolExecutor(5) as ex: return squeeze(ex.map(lambda f: sofia('postAreaPibRequest', [('fir[]', f)]), FIRS), time.time())      # all five or none: a partial list would mislead


def _notams_at(ad): return squeeze([sofia('postAeroPibRequest', [('aero[]', ad)])], time.time())


# ---------- traffic ----------
_next, _turn, _last = [0], threading.Lock(), {}      # _last: the newest good answer of each source, per area


GEOID = 160      # feet: over France the ellipsoid, which transponders measure from, lies 45 to 54 m under sea level
BEACON = re.compile(r'^[^>]+>([^,:]+),.*?:/(\d\d)(\d\d)(\d\d)h(\d\d)([\d.]+)([NS]).(\d{3})([\d.]+)([EW]).(?:(\d{3})/(\d{3}))?/?A=(-?\d+)(?: !W(.)(.)!)?.*? id([0-9A-F]{2})([0-9A-F]{6})\b(?: ([+-]\d+)fpm)?')


class Stream:
    """The Open Glider Network as it is sent, one or two seconds old (its web page: two to eight). Transponders are left out: adsb.fi has them all.
    Keeps the wishes in its device list: nothing of those who do not want to be tracked, no registration of those who do not want to be named."""
    HOST, AREA = ('aprs.glidernet.org', 14580), (52.5, -7.5, 40.5, 12)      # north, west, south, east

    def __init__(self): self.have, self.lock, self.names, self.no, self.ddb, self.up, self.last, self.on = {}, threading.Lock(), {}, set(), 0, 0, 0, False

    def start(self):
        with self.lock:
            if self.on: return
            self.on = True
        threading.Thread(target=self.run, daemon=True).start()

    def devices(self):
        d = json.loads(get('https://ddb.glidernet.org/download/?j=1', 20_000_000, 40))['devices']
        if len(d) < 5000: raise ValueError('device list')
        self.no = {a['device_id'].upper() for a in d if a['tracked'] != 'Y'}; self.names = {a['device_id'].upper(): (a['registration'].strip(), a['aircraft_model'].strip()) for a in d if a['tracked'] == 'Y' == a['identified'] and a['registration'].strip()}; self.ddb = time.time()

    def take(self, line, now):
        m = BEACON.match(line)
        if not m: return
        b, x = int(m[16], 16), m[17]; kind = b >> 2 & 15
        if b & 0xC0 or x in self.no or kind == 15: return      # asked not to be shown
        t = now - ((now - int(m[2]) * 3600 - int(m[3]) * 60 - int(m[4]) + 43200) % 86400 - 43200)
        if not -5 < now - t < 60: return
        la, lo = int(m[5]) + (float(m[6]) + int(m[14] if (m[14] or '').isdigit() else 0) / 1000) / 60, int(m[8]) + (float(m[9]) + int(m[15] if (m[15] or '').isdigit() else 0) / 1000) / 60; sky = m[1] == 'OGNSKY'; name = self.names.get(x, ('', ''))
        a = dict(x=x, y=round(-la if m[7] == 'S' else la, 5), z=round(-lo if m[10] == 'W' else lo, 5), h=int(m[13]), g=int(m[12] or 0), d=int(m[11] or 0) % 360, v=int(m[18] or 0), c=name[0], k=kind, o='SafeSky' if sky else 'OGN', light=kind in (1, 2, 3, 5, 6, 7, 8, 11, 12) or sky and kind == 0)
        if name[1] and name[1] != 'Unknown': a['m'] = name[1]
        with self.lock:
            if x not in self.have or self.have[x][0] <= t: self.have[x] = (min(t, now), a)

    def run(self):
        wait = 5
        while True:
            try:
                if time.time() - self.ddb > 86400:
                    try: self.devices()
                    except (Down, ValueError, KeyError, TypeError):
                        if not self.ddb: raise Down('device list')      # without the list their wishes are not known
                with socket.create_connection(self.HOST, timeout=15) as c:
                    c.sendall(('user GRM%05d pass -1 vers gramet 1 filter a/%s/%s/%s/%s -u/OGADSB/OGNSDR/OGNDVS\r\n' % (random.randrange(100000), *self.AREA)).encode()); c.settimeout(60); self.up, rest, began = time.time(), b'', time.time()
                    while time.time() - began < 86400:      # once a day: again, with a fresh list
                        got = c.recv(65536)
                        if not got: break
                        now = self.last = time.time(); wait = 5; *L, rest = (rest + got).split(b'\n')
                        for l in L: self.take(l.decode('utf8', 'replace'), now)
                        if len(self.have) > 400:
                            with self.lock: self.have = {k: v for k, v in self.have.items() if now - v[0] < 90}
            except (OSError, Down, http.client.HTTPException) as e: print('glider stream', repr(e)[:100], flush=True)
            self.up = 0; time.sleep(wait); wait = min(wait * 2, 300)

    def area(self, n, s, e, w):      # None: not ready, ask the web page
        now = time.time(); self.start()
        if not self.up or now - self.up < 40 or now - self.last > 30: return None
        with self.lock: return [{**a, 's': round(now - t, 1)} for t, a in self.have.values() if now - t < 60 and s < a['y'] < n and w < a['z'] < e]


stream = Stream()


def ogn(n, s, e, w):      # Open Glider Network, by the edges of an area
    got = stream.area(n, s, e, w); return page(n, s, e, w) if got is None else got


def page(n, s, e, w):
    u, out = f'https://live.glidernet.org/lxml.php?a=0&b={n}&c={s}&d={e}&e={w}&z=2', []
    try: raw = get(u, wait=4)
    except Down: time.sleep(.5); raw = get(u, wait=4)
    raw = raw.decode('utf8', 'replace')
    if '<markers' not in raw: raise Down('not a traffic list')
    for a in re.findall(r'<m a="([^"]*)"', raw):
        f = a.split(',')
        try:
            age, kind, sky = int(f[6]), int(f[10]) & 15, f[11] == 'SafeSky'
            if age > 60 or kind == 15: continue
            out.append(dict(x=f[12].upper() if f[12] != '0' else f[13], y=float(f[0]), z=float(f[1]), h=round(int(f[4]) * 3.28084), g=round(int(f[8]) / 1.852), d=int(f[7]), v=round(float(f[9]) * 196.85, -1), c='' if f[3] == f[13] else f[3], k=kind, s=age, o='SafeSky' if sky else 'OGN', light=kind in (1, 2, 3, 5, 6, 7, 8, 11, 12) or sky and kind == 0, w=1))      # w: from the web page, where transponders have made-up numbers
        except (ValueError, IndexError): continue
    return out


def adsb(la, lo, reach):      # adsb.fi, around a point; adsb.lol is the spare
    try:
        with _turn:      # one a second is their limit
            time.sleep(max(0, _next[0] - time.time())); _next[0] = time.time() + 1.05; raw = json.loads(get(f'https://opendata.adsb.fi/api/v3/lat/{la}/lon/{lo}/dist/{reach}', wait=6))
    except (Down, ValueError): raw = json.loads(get(f'https://api.adsb.lol/v2/point/{la}/{lo}/{reach}', wait=8))
    L, out = [a for a in raw.get('ac') or [] if 'lat' in a and a.get('seen_pos', 0) <= 60 and a.get('alt_baro') != 'ground'], []
    gap = [a['alt_geom'] - a['alt_baro'] for a in L if 'alt_geom' in a and a.get('alt_baro', 99999) < 12000]; gap = statistics.median(gap) if len(gap) > 1 else None      # what the day's pressure adds to a transponder's height, told by the aircraft that send both
    for a in L:
        h, cat = a.get('alt_geom'), a.get('category') or ''
        if h is None and 'alt_baro' in a: h = a['alt_baro'] + (GEOID if gap is None else gap)
        r = dict(x=a['hex'].upper().lstrip('~'), y=round(a['lat'], 5), z=round(a['lon'], 5), h=None if h is None else round(h - GEOID), g=round(a.get('gs') or 0), d=round(a.get('track') or 0), v=a.get('geom_rate', a.get('baro_rate')) or 0, c=(a.get('r') or a.get('flight') or '').strip(), m=a.get('t', ''), k=3 if cat == 'A7' else 1 if cat == 'B1' else 9 if cat in ('A2', 'A3', 'A4', 'A5') else 8, s=round(a.get('seen_pos', 0), 1), o='ADS-B', light=cat in ('', 'A0', 'A1', 'A7', 'B1', 'B2', 'B4'))
        if 'alt_geom' not in a and gap is None: r['q'] = 1      # height above the standard pressure level: may be hundreds of feet off
        out.append(r)
    return out


def twin(a, near, loose):      # is this aircraft already in the list from the other source, under another number?
    for b in near:
        if a['h'] is None or b['h'] is None: continue
        lag, k = b['s'] - a['s'], math.cos(math.radians(a['y'])); go = b['g'] * lag / 3600 / 60; r = math.radians(b['d'])      # b brought to the moment of a
        far = 60 * math.hypot(a['y'] - b['y'] - go * math.cos(r), (a['z'] - b['z']) * k - go * math.sin(r)); turn = abs((a['d'] - b['d'] + 540) % 360 - 180)
        if far < (.25 + a['g'] * 6 / 3600 if loose else .08) and abs(a['h'] - b['h']) < (500 if loose else 200) + abs(b['v'] * lag / 60) and abs(a['g'] - b['g']) < (40 if loose else 12) and (turn < (40 if loose else 15) or a['g'] < 15): return True
    return False


def _traffic(la, lo):
    out, src, bad, later = {}, [], [], []
    with concurrent.futures.ThreadPoolExecutor(2) as ex:
        for name, job in [(n, ex.submit(lambda f=f: (f(), time.time()))) for n, f in (('OGN', lambda: ogn(la + 1.3, la - 1.3, lo + 1.8, lo - 1.8)), ('ADS-B', lambda: adsb(la, lo, 80)))]:
            k, now = (name, la, lo), time.time()
            try: got, when = job.result(); _last[k] = (when, got); src.append(name)
            except (Down, ValueError, KeyError) as e:      # a short gap: go on with the last positions, older by that much; say so only when it lasts
                print('traffic', name, repr(e)[:100], flush=True); when, got = _last.get(k, (0, [])); (src if now - when < 40 else bad).append(name)
            end = time.time(); got = [{**a, 's': round(a['s'] + end - when, 1)} for a in got if a['s'] + end - when <= 60]
            if name == 'OGN': later, at = got, end; continue
            for a in later: a['s'] = round(a['s'] + end - at, 1)
            for a in got:
                if a['h'] is not None and (a['x'] not in out or a['s'] < out[a['x']]['s']): out[a['x']] = a
    squares = {}      # the transponders by squares of a quarter of a degree, to find doubles fast
    for b in out.values(): squares.setdefault((b['y'] // .25, b['z'] // .25), []).append(b)
    for a in later:
        if a['h'] is None or a['h'] > 60000 or a['x'] in out and a['s'] >= out[a['x']]['s']: continue
        i, j = a['y'] // .25, a['z'] // .25; web = a.pop('w', 0)
        if a['x'] in out or not twin(a, [b for p in (-1, 0, 1) for q in (-1, 0, 1) for b in squares.get((i + p, j + q), ())], web): out[a['x']] = a
    for k in [k for k, v in list(_last.items()) if time.time() - v[0] > 300]: _last.pop(k, None)
    if not src: raise Down('no traffic source')
    return gzip.compress(json.dumps({'t': time.time(), 'src': src, 'bad': bad, 'a': list(out.values())}, ensure_ascii=False, separators=(',', ':')).encode(), 3)


# ---------- VFR plates ----------
def book(): return f"{SIA}/eAIP_{ofm.cycle()[1].strftime('%d_%b_%Y').upper()}/Atlas-VAC"


def _plates(code):
    m = re.search(r'vaerosoussection\s*=\s*new Array\(([^)]*)\)', get(book() + '/Javascript/AeroArraysVac.js').decode('utf8', 'replace')); a = sorted(set(re.findall(r'"(LF[A-Z]{2})"', m[1]))) if m else []
    if len(a) < 200: raise Down('plate list')
    return gzip.compress(json.dumps({'cycle': code, 'ad': a}).encode())


def _plate(code, ad):
    raw = get(f'{book()}/PDF_AIPparSSection/VAC/AD/AD-2.{ad}.pdf', 12_000_000, 40)
    if not raw.startswith(b'%PDF'): raise Down('not a plate')
    return raw


notams, notams_at = Kept(_notams, 1200, 6 * 3600), Kept(_notams_at, 1200, 6 * 3600)
traffic = Kept(_traffic, 3, 20, 30)
_list, _pdf = Kept(_plates, 86400, 30 * 86400, 2), Kept(_plate, 7 * 86400, 30 * 86400, 14)
def circuits(body):  # a new cycle: keeps only the circuits whose plate is still the very same file (about 80 MB to read, once per cycle)
    c = json.loads(gzip.decompress(body))
    def same(a):
        for n in (1, 2, 3):
            try:
                with urllib.request.urlopen(urllib.request.Request(f'{book()}/PDF_AIPparSSection/VAC/AD/AD-2.{a}.pdf', headers=UA), timeout=40) as r: return zlib.crc32(r.read(12_000_000)) == c['f'][a]['s']
            except urllib.error.HTTPError as e:
                if e.code == 404: return False
            except (OSError, http.client.HTTPException): pass
            time.sleep(3 * n)
        raise Down('circuit plates')
    with concurrent.futures.ThreadPoolExecutor(3) as p: keep = dict(zip(c['f'], p.map(same, c['f'])))
    print('circuits: plates unchanged', sum(keep.values()), 'of', len(keep), flush=True); c['f'] = {a: v for a, v in c['f'].items() if keep[a]}
    return gzip.compress(json.dumps(c, separators=(',', ':')).encode(), 6)
def plates(): return _list(ofm.cycle()[0])
def plate(ad): return _pdf(ofm.cycle()[0], ad)
