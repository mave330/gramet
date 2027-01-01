"""Live extras for the map, fetched only when someone asks and kept for a while so that the free sources are not overloaded.

notams()       every en-route NOTAM of the five French FIRs, from SOFIA-Briefing (DGAC, Licence Ouverte 2.0), kept 20 minutes
notams_at(ad)  NOTAM of one airfield, kept 20 minutes
traffic(la,lo) aircraft around a point: Open Glider Network (gliders, FLARM, SafeSky users who share) + adsb.fi (ADS-B), kept 5 seconds
plates()       airfields that have a VFR plate;  plate(ad) the SIA's own PDF, unchanged
"""
import http.client, chart as ofm
import concurrent.futures, datetime, gzip, http.cookiejar, json, re, threading, time, urllib.error, urllib.parse, urllib.request, uuid, zlib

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
_turn, _last = threading.Lock(), {}      # _last: the newest good answer of each source, per area


def ogn(n, s, e, w):      # Open Glider Network, by the edges of an area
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
            out.append(dict(x=f[12].upper() if f[12] != '0' else f[13], y=float(f[0]), z=float(f[1]), h=round(int(f[4]) * 3.28084), g=round(int(f[8]) / 1.852), d=int(f[7]), v=round(float(f[9]) * 196.85, -1), c='' if f[3] == f[13] else f[3], k=kind, s=age, o='SafeSky' if sky else 'OGN', light=kind in (1, 2, 3, 5, 6, 7, 8, 11, 12) or sky and kind == 0))
        except (ValueError, IndexError): continue
    return out


def adsb(la, lo, reach):      # adsb.fi, around a point
    with _turn: raw = get(f'https://opendata.adsb.fi/api/v3/lat/{la}/lon/{lo}/dist/{reach}', wait=8); time.sleep(1.05)      # one a second is their limit
    out = []
    for a in json.loads(raw).get('ac') or []:
        if 'lat' not in a or a.get('seen_pos', 0) > 60 or a.get('alt_baro') == 'ground': continue
        h = a.get('alt_geom', a.get('alt_baro')); cat = a.get('category') or ''
        out.append(dict(x=a['hex'].upper().lstrip('~'), y=round(a['lat'], 5), z=round(a['lon'], 5), h=h, g=round(a.get('gs') or 0), d=round(a.get('track') or 0), v=a.get('geom_rate', a.get('baro_rate')) or 0, c=(a.get('r') or a.get('flight') or '').strip(), m=a.get('t', ''), k=3 if cat == 'A7' else 1 if cat == 'B1' else 9 if cat in ('A2', 'A3', 'A4', 'A5') else 8, s=round(a.get('seen_pos', 0)), o='ADS-B', light=cat in ('', 'A0', 'A1', 'A7', 'B1', 'B2', 'B4')))
    return out


def _traffic(la, lo):
    out, src, bad = {}, [], []
    with concurrent.futures.ThreadPoolExecutor(2) as ex:
        for name, job in [(n, ex.submit(f)) for n, f in (('OGN', lambda: ogn(la + 1.3, la - 1.3, lo + 1.8, lo - 1.8)), ('ADS-B', lambda: adsb(la, lo, 80)))]:
            k, now = (name, la, lo), time.time()
            try: got = job.result(); _last[k] = (now, got); src.append(name)
            except (Down, ValueError, KeyError) as e:      # a short gap: go on with the last positions, older by that much; say so only when it lasts
                print('traffic', name, repr(e)[:100], flush=True); t, had = _last.get(k, (0, []))
                got = [{**a, 's': a['s'] + round(now - t)} for a in had if a['s'] + now - t <= 60]; (src if now - t < 40 else bad).append(name)
            for a in got:
                if a['h'] is not None and (a['x'] not in out or a['s'] < out[a['x']]['s']): out[a['x']] = a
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
traffic = Kept(_traffic, 5, 20, 30)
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
