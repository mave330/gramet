#!/usr/bin/env python3
"""Serves the Gramet app and fetches one Ogimet chart when someone asks for it.

GET /ogimet?icao=LFPG_LFLL&fl=100&t0=<unix time of departure>&h=<hours>  ->  PNG, or JSON {"error", "icao"}
GET /chart.json  ->  vector chart of France from open flightmaps, rebuilt here when a new 28-day cycle starts
GET /notam.json, /notam/LFLY.json, /traffic?la=45.5&lo=5, /vac.json, /vac/LFLY.pdf  ->  see live.py
GET /day?since=<unix time>  ->  tracks of today's light aircraft that changed since then, see day.py
GET /wx?ids=LFPG,LFLL  ->  JSON {"metar": [...], "taf": [...]} from aviationweather.gov, kept 5 minutes
Charts are kept 30 minutes and requests to Ogimet are spaced out and capped, to stay polite to a free site.
"""
import chart as ofm
import day, live
import concurrent.futures, gzip, http.cookiejar, json, os, re, threading, time, urllib.parse, urllib.request, zlib
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
PUBLIC = {'index.html', 'app.js', 'map.js', 'extra.js', 'trip.js', 'fly.js', 'plate.js', 'log.js', 'alert.js', 'plan.js', 'pdf.min.mjs', 'pdf.worker.min.mjs', 'maplibre-gl.js', 'maplibre-gl.css', 'sw.js', 'airports.txt', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'}
SITE, KEEP, PER_HOUR = 'https://www.ogimet.com', 1800, 60
cache, stamps, lock = {}, [], threading.Lock()


class Refused(Exception):
    def __init__(self, status, error, icao=''):
        self.status, self.error, self.icao = status, error, icao


def chart(icao, fl, t0, h):
    key = (icao, fl, t0, h)
    with lock:  # one request to Ogimet at a time
        now = time.time()
        for k in [k for k, v in cache.items() if now - v[0] > KEEP]: del cache[k]
        if key in cache: return cache[key][1]
        stamps[:] = [s for s in stamps if now - s < 3600]
        if len(stamps) >= PER_HOUR: raise Refused(429, 'busy')
        if stamps and now - stamps[-1] < 1: time.sleep(1)
        stamps.append(time.time())
        q = urllib.parse.urlencode(dict(lang='en', icao=icao, hini=0, tref=t0, hfin=h, fl=fl, submit='submit'))
        # the picture lives on the machine that drew it, which the cookie names
        web = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
        try:
            page = web.open(f'{SITE}/display_gramet.php?{q}', timeout=45).read(500_000).decode('latin-1')
            bad = re.search(r'encontrado datos de (\w+)', page)
            if bad: raise Refused(404, 'unknown', bad[1])
            if 'H+90' in page: raise Refused(404, 'toofar')
            pic = re.search(r'/tmp/gramet_[\w.-]+\.png', page)
            if not pic: raise Refused(502, 'nochart')
            png = web.open(SITE + pic[0], timeout=30).read(5_000_000)
        except OSError: raise Refused(502, 'nochart')
        if not png.startswith(b'\x89PNG'): raise Refused(502, 'nochart')
        cache[key] = (time.time(), png)
        return png


wxcache, wxlock, wxpool = {}, threading.Lock(), concurrent.futures.ThreadPoolExecutor(8)      # never more than 8 questions at once
WX = dict((('metar', ('icaoId', 'obsTime', 'lat', 'lon', 'elev', 'rawOb', 'clouds', 'visib', 'wxString')),
          ('taf', ('icaoId', 'validTimeFrom', 'validTimeTo', 'lat', 'lon', 'elev', 'rawTAF', 'fcsts'))))


def ask(kind, ids):
    q = urllib.request.Request(f'https://aviationweather.gov/api/data/{kind}?format=json&ids={ids}', headers={'User-Agent': 'gramet'})
    raw = urllib.request.urlopen(q, timeout=20).read(5_000_000)
    return [{k: x.get(k) for k in WX[kind]} for x in (json.loads(raw) if raw.strip() else [])]


def first(tries):
    for f in concurrent.futures.as_completed(tries):
        if not f.exception(): return f.result()
    raise tries[0].exception()


def reports(ids):
    now = time.time()
    with wxlock:
        for k in [k for k, v in wxcache.items() if now - v[0] > 300]: del wxcache[k]
        if ids in wxcache: return wxcache[ids][1]
    asked = {k: [wxpool.submit(ask, k, ids)] for k in WX}; concurrent.futures.wait([f[0] for f in asked.values()], 1)
    for k, f in asked.items():      # one answer in four hangs for seconds: ask that one again and keep the first to come
        if not f[0].done(): f.append(wxpool.submit(ask, k, ids))
    try: body = json.dumps({k: first(f) for k, f in asked.items()}).encode()
    except (OSError, ValueError): raise Refused(502, 'noreports')
    with wxlock: wxcache[ids] = (now, body)
    return body


packed = {}


def pack(name):  # text files compressed once and kept
    path = os.path.join(HERE, name); stamp = os.path.getmtime(path)
    if packed.get(name, (0,))[0] != stamp: packed[name] = (stamp, gzip.compress(open(path, 'rb').read(), 6))
    return packed[name][1]


class Chart:
    def __init__(self):
        self.round = pack('circuits.json'); self.checked = json.loads(gzip.decompress(self.round))['cycle']
        path = os.path.join(HERE, 'chart.json'); self.body = pack('chart.json'); self.code = re.search(r'"cycle":"(\d+)"', open(path, encoding='utf8').read(200))[1]

    def keep_fresh(self):
        while True:
            try:
                if ofm.cycle()[0] != self.code:
                    c = ofm.latest(json.loads(gzip.decompress(self.body))); self.body = gzip.compress(json.dumps(c, separators=(',', ':'), ensure_ascii=False).encode(), 6); self.code = c['cycle']
            except Exception as e: print('chart update failed, keeping cycle', self.code, repr(e), flush=True)
            try:
                if ofm.cycle()[0] != self.checked: self.round = live.circuits(self.round); self.checked = ofm.cycle()[0]
            except Exception as e: print('circuits not checked', repr(e), flush=True)
            time.sleep(6 * 3600)


sky = Chart()


class App(SimpleHTTPRequestHandler):
    def __init__(self, *a): super().__init__(*a, directory=HERE)

    def reply(self, status, kind, body):
        self.send_response(status); self.send_header('Content-Type', kind); self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store'); self.end_headers(); self.wfile.write(body)

    def text(self, kind, body):  # compressed, and only sent again when it changed
        tag = f'"{zlib.crc32(body):x}"'
        if self.headers.get('If-None-Match') == tag: self.send_response(304); self.send_header('ETag', tag); return self.end_headers()
        zipped = 'gzip' in self.headers.get('Accept-Encoding', ''); body = body if zipped else gzip.decompress(body)
        self.send_response(200); self.send_header('Content-Type', kind + '; charset=utf-8'); self.send_header('Content-Length', str(len(body))); self.send_header('ETag', tag); self.send_header('Vary', 'Accept-Encoding')
        if zipped: self.send_header('Content-Encoding', 'gzip')
        self.end_headers(); self.wfile.write(body)

    def do_GET(self):
        u = urllib.parse.urlsplit(self.path)
        if u.path == '/circuits.json': return self.text('application/json', sky.round)
        if u.path == '/chart.json': return self.text('application/json', sky.body)
        m = re.fullmatch(r'/(notam|vac)(?:/(LF[A-Z]{2}))?\.(json|pdf)', u.path)
        if m or u.path == '/traffic':
            try:
                if u.path == '/traffic':
                    q = dict(urllib.parse.parse_qsl(u.query)); la, lo = float(q.get('la', 'nan')), float(q.get('lo', 'nan'))
                    if not (40 <= la <= 53 and -7 <= lo <= 12): raise ValueError
                    return self.text('application/json', live.traffic(round(la * 2) / 2, round(lo * 2) / 2))      # half a degree: never an exact position
                if m[1] == 'notam' and m[3] == 'json': return self.text('application/json', live.notams_at(m[2]) if m[2] else live.notams())
                if m[1] == 'vac' and m[3] == 'json' and not m[2]: return self.text('application/json', live.plates())
                if m[1] == 'vac' and m[3] == 'pdf' and m[2] and m[2] in json.loads(gzip.decompress(live.plates()))['ad']: return self.reply(200, 'application/pdf', live.plate(m[2]))
                return self.reply(404, 'application/json', b'{"error":"unknown"}')
            except ValueError: return self.reply(400, 'application/json', b'{"error":"badrequest"}')
            except live.Down: return self.reply(502, 'application/json', b'{"error":"sourcedown"}')
        if u.path == '/day':
            m = re.fullmatch(r'since=(\d{1,10})', u.query)
            return self.text('application/json', day.tracks(int(m[1]))) if m else self.reply(400, 'application/json', b'{"error":"badrequest"}')
        if u.path == '/ogimet':
            q = dict(urllib.parse.parse_qsl(u.query))
            try:
                icao, fl, t0, h = q.get('icao', ''), int(q.get('fl', 100)), int(q.get('t0', 0)) // 3600 * 3600, int(q.get('h', 1))
                if not re.fullmatch(r'[A-Z]{4}(_[A-Z]{4}){0,9}', icao) or not 10 <= fl <= 500 or not 1 <= h <= 96 or abs(t0 - time.time()) > 5 * 86400: raise ValueError
            except ValueError: return self.reply(400, 'application/json', b'{"error":"badrequest"}')
            try: self.reply(200, 'image/png', chart(icao, fl, t0, h))
            except Refused as e: self.reply(e.status, 'application/json', json.dumps({'error': e.error, 'icao': e.icao}).encode())
            return
        if u.path == '/wx':
            ids = dict(urllib.parse.parse_qsl(u.query)).get('ids', '')
            if not re.fullmatch(r'[A-Z]{4}(,[A-Z]{4}){0,39}', ids): return self.reply(400, 'application/json', b'{"error":"badrequest"}')
            try: self.reply(200, 'application/json', reports(ids))
            except Refused as e: self.reply(e.status, 'application/json', json.dumps({'error': e.error}).encode())
            return
        if u.path == '/': self.path = '/index.html'
        if self.path.split('?')[0].lstrip('/') not in PUBLIC: return self.reply(404, 'text/plain', b'Not found')
        kind = {'js': 'text/javascript', 'mjs': 'text/javascript', 'css': 'text/css', 'html': 'text/html', 'txt': 'text/plain'}.get(self.path.split('?')[0].rsplit('.', 1)[-1])
        if kind: return self.text(kind, pack(self.path.split('?')[0].lstrip('/')))
        super().do_GET()

    def do_HEAD(self): self.send_response(200 if self.path == '/' else 405); self.end_headers()

    def end_headers(self):
        self.send_header('X-Content-Type-Options', 'nosniff')
        if getattr(self, 'path', '').split('?')[0] not in ('/ogimet', '/wx'): self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def log_message(self, *a): pass  # keeps routes and positions out of the logs


if __name__ == '__main__':
    threading.Thread(target=sky.keep_fresh, daemon=True).start()
    threading.Thread(target=day.run, daemon=True).start()
    threading.Thread(target=lambda: [pack(n) for n in sorted(PUBLIC) if re.search(r'\.(m?js|css|html|txt)$', n)], daemon=True).start()      # ready before the first visitor
    ThreadingHTTPServer.request_queue_size = 128      # the usual 5 drops files when a phone opens many connections at once
    ThreadingHTTPServer(('', int(os.environ.get('PORT', 8080))), App).serve_forever()
