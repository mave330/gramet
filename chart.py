#!/usr/bin/env python3
"""Turns the open flightmaps database for France (OFMX) into chart.json, the vector chart the map draws.

python3 chart.py            downloads the current 28-day cycle and writes chart.json
python3 chart.py file.zip   uses a file you already have
Data: open flightmaps association, free to use when it is named as the source. Obstacles and the frequency of each flight
information sector come from the French AIP (SIA), which open flightmaps leaves out.
"""
import datetime, html, io, json, math, os, re, sys, unicodedata, urllib.request, zipfile
import xml.etree.ElementTree as ET

URL = 'https://snapshots.openflightmaps.org/live/{0}/ofmx/lf/latest/ofmx_lf.zip'
KEEP = {'CTR', 'TMA', 'CTA', 'P', 'R', 'D', 'D-OTHER', 'RMZ', 'TMZ', 'GLDR', 'HPGLDR', 'PARA', 'TRA', 'TSA', 'CBA', 'LFA', 'ATZ', 'HTZ', 'NRA', 'SECTOR'}


def cycle(day=None):  # -> ('2613', date it starts)
    day = day or datetime.datetime.now(datetime.timezone.utc).date()
    d0 = datetime.date(2026, 12, 24); start = d0 + datetime.timedelta(days=(day - d0).days // 28 * 28)
    return f'{start:%y}{(start.timetuple().tm_yday - 1) // 28 + 1:02d}', start


def items(z, name):  # one top-level record at a time, to stay small in memory
    root, depth = None, 0
    for ev, e in ET.iterparse(z.open(name), ('start', 'end')):
        if ev == 'start':
            if root is None: root = e
            depth += 1
        else:
            depth -= 1
            if depth == 1: yield e; root.clear()


def g(e, path): return re.sub(r'[ \t\r\n]+', ' ', e.findtext(path) or '').strip()


def mid(e, path): x = e.find(path); return x.get('mid') if x is not None else None


def deg(s): return round(float(s[:-1]) * (-1 if s[-1] in 'SW' else 1), 5)


def num(s):
    try: return float(s)
    except ValueError: return None


def limit(a, which):  # -> (text, rough height in ft above sea level)
    v, unit, ref = num(g(a, 'valDistVer' + which)), g(a, 'uomDistVer' + which), g(a, 'codeDistVer' + which)
    if v is None: return None
    if ref == 'HEI':  # above ground; a few records say "FL" here by mistake
        ft = v * 3.28084 if unit == 'M' else v
        return ('SFC' if v == 0 else f'{ft:.0f} ft AGL'), ft
    if unit == 'FL' or ref == 'STD': return ('UNL' if v >= 660 else f'FL{v:03.0f}'), v * 100
    ft = v * 3.28084 if unit == 'M' else v
    return f'{ft:.0f} ft', ft


def activity(name, remark):
    r = remark.lower(); n = re.match(r'\d+', name); n = int(n[0]) if n else 0
    if re.search(r'radioco|a[ée]romod', r): return 'Model aircraft'
    if re.search(r'voltige|aerobatic', r): return 'Aerobatics'
    if re.search(r'parachut(?!isme ascens)', r): return 'Parachuting'
    if re.search(r'treuil|winch|plan(eur|[ée])|vol libre|glid', r): return 'Gliding or winch'
    return 'Model aircraft' if n >= 8000 else 'Aerobatics' if 6000 <= n < 7000 else 'Air activity'


def feat(geo, xy, **p): return {'type': 'Feature', 'geometry': {'type': geo, 'coordinates': xy}, 'properties': {k: v for k, v in p.items() if v not in (None, '')}}


def build(data, code, start):
    z = zipfile.ZipFile(io.BytesIO(data)); names = [i for i in z.namelist() if '/embedded/' in i]  # France plus what touches it across the border
    main, shapes = next(i for i in names if i.rsplit('/', 1)[1] in ('ofmx_lf', 'ofmx_lf.ofmx')), next(i for i in names if i.endswith('ShapeExtension.xml'))
    if sum(z.getinfo(i).file_size for i in (main, shapes)) > 120e6: raise ValueError('unexpectedly large')
    shape = {}
    for a in items(z, shapes):
        p = [[round(float(c), 5) for c in t.split(',')[:2]] for t in (a.findtext('gmlPosList') or '').split()]
        if len(set(map(tuple, p))) < 3: shape[a.get('mid')] = p[:1]  # a site without outline
        elif len(p) > 2: shape[a.get('mid')] = p + ([p[0]] if p[0] != p[-1] else [])
    asp, sites, same, ad, rwy, ends, freq, serv, unit, radio, pts, nav = [], [], {}, {}, {}, {}, {}, [], {}, {}, [], []
    for e in items(z, main):
        t = e.tag
        if t == 'Ase':
            kind = g(e, 'AseUid/codeType')
            if kind not in KEEP and kind != 'CLASS': continue
            rem = (e.findtext('txtRmk') or '').replace('#', '\n').strip()
            asp.append(dict(m=mid(e, 'AseUid'), t=kind, n=g(e, 'txtName') or g(e, 'AseUid/codeId'), c=g(e, 'codeClass'), lo=limit(e, 'Lower'), up=limit(e, 'Upper'),
                            hi=limit(e, 'Max'), mn=limit(e, 'Mnm'), h=g(e, 'Att/codeWorkHr'), r=re.sub(r'\s*\n\s*', '\n', re.sub(r'[ \t]+', ' ', rem))[:500]))
        elif t == 'Adg': same[mid(e, 'AdgUid/AseUid')] = mid(e, 'AseUidSameExtent')
        elif t == 'Ahp':
            c = g(e, 'AhpUid/codeId'); el = num(g(e, 'valElev')); el = el and el * (3.28084 if g(e, 'uomDistVer') == 'M' else 1)
            ad[c] = dict(xy=[deg(g(e, 'geoLong')), deg(g(e, 'geoLat'))], c=g(e, 'codeIcao') or c, n=g(e, 'txtName').title(), k=g(e, 'codeType'), e=None if el is None else round(el), v=num(g(e, 'valMagVar')))
        elif t == 'Rwy': rwy.setdefault(g(e, 'RwyUid/AhpUid/codeId'), []).append(dict(d=g(e, 'RwyUid/txtDesig'), l=num(g(e, 'valLen')) or 0, w=num(g(e, 'valWid')) or 0, s=g(e, 'codeComposition')))
        elif t == 'Rdn': ends.setdefault((g(e, 'RdnUid/RwyUid/AhpUid/codeId'), g(e, 'RdnUid/RwyUid/txtDesig')), []).append((g(e, 'geoLong'), g(e, 'geoLat'), num(g(e, 'valTrueBrg'))))
        elif t == 'Uni': unit[mid(e, 'UniUid')] = g(e, 'AhpUid/codeId')
        elif t == 'Fqy':
            s = e.find('FqyUid/SerUid'); f = num(g(e, 'FqyUid/valFreqTrans'))
            if f: freq.setdefault(s.get('mid'), []).append((mid(s, 'UniUid'), g(s, 'codeType'), g(e, 'Cdl/txtCallSign'), f'{f:.3f}'))
        elif t == 'Sae': serv.append((mid(e, 'SaeUid/AseUid'), mid(e, 'SaeUid/SerUid')))
        elif t == 'Aha' and g(e, 'AhaUid/codeType') == 'RADIO' and num(g(e, 'txtAddress')): radio[g(e, 'AhaUid/AhpUid/codeId')] = f"{num(g(e, 'txtAddress')):.3f}"
        elif t == 'Dpn': pts.append(feat('Point', [deg(g(e, 'DpnUid/geoLong')), deg(g(e, 'DpnUid/geoLat'))], c=g(e, 'DpnUid/codeId'), n=g(e, 'txtName'), k=int(g(e, 'codeType') == 'VFR-MRP'), a=g(e, 'AhpUidAssoc/codeId')))
        elif t in ('Vor', 'Ndb'): nav.append(feat('Point', [deg(g(e, f'{t}Uid/geoLong')), deg(g(e, f'{t}Uid/geoLat'))], c=g(e, f'{t}Uid/codeId'), n=g(e, 'txtName').title(), k=t.upper(), f=f"{num(g(e, 'valFreq')) or 0:g} {g(e, 'uomFreq').replace('HZ', 'Hz')}"))
    by, calls = {a['m']: a for a in asp}, {}
    for a, s in serv: calls.setdefault(a, []).extend(f'{c or k} {f}' for _, k, c, f in freq.get(s, []))
    parts, out, lost = set(same.values()), [], 0
    for a in asp:
        p = by.get(same.get(a['m'])); ring = shape.get(a['m']) or shape.get(same.get(a['m']))
        if a['t'] == 'CLASS':
            if not p: continue
            a['t'], a['n'] = p['t'], p['n']
        if not a['lo'] and not a['up'] and a['m'] in parts: continue  # its class layers are listed separately
        if not ring: lost += 1; continue
        lo, up = a['lo'] or ('floor not given', 0), a['up'] or ('top not given', 99900)
        kind = activity(a['n'], a['r']) if a['t'] == 'D-OTHER' else None
        if kind is None and a['t'] in ('PARA', 'GLDR', 'HPGLDR') and len(ring) == 1: kind = 'Parachuting' if a['t'] == 'PARA' else 'Gliding or winch'
        if len(ring) == 1 and not kind: lost += 1; continue
        geo = ('Point', ring[0]) if len(ring) == 1 else ('Polygon', [ring])
        (sites if len(ring) == 1 else out).append(feat(*geo, t='ACT' if kind else 'SIV' if a['t'] == 'SECTOR' else a['t'], k=kind, n=a['n'], c=a['c'],
                        lo=lo[0] + (f" or {a['mn'][0]}, the higher" if a['mn'] else ''), up=up[0] + (f" or {a['hi'][0]}, the higher" if a['hi'] else ''), lf=round(lo[1]), uf=round(up[1]),
                        s=f"{lo[0].removesuffix(' ft') if up[0].endswith(' ft') else lo[0]} – {up[0]}", h=a['h'], r=a['r'], f=', '.join(dict.fromkeys(calls.get(a['m'], []) + (calls.get(p['m'], []) if p else [])))))
    talk = {}
    for s in freq.values():
        for u, k, c, f in s:
            if unit.get(u): talk.setdefault(unit[u], []).append((('AFIS', 'TWR', 'ATIS', 'APP', 'SMC').index(k) if k in ('AFIS', 'TWR', 'ATIS', 'APP', 'SMC') else 9, k, f))
    fields, strips = [], []
    for c, a in ad.items():
        rs = sorted(rwy.get(c, []), key=lambda r: -r['l']); brg = None
        for r in rs:
            e = [x for x in ends.get((c, r['d']), []) if x[0] and x[1]]
            if brg is None: brg = next((x[2] for x in ends.get((c, r['d']), []) if x[2] is not None), None)
            if len(e) == 2:
                q = [[deg(x), deg(y)] for x, y, _ in e]
                if .02 < math.dist(q[0], q[1]) * 60 < 4: strips.append(feat('LineString', q, d=r['d'], p=int(r['s'] in ('ASPH', 'CONC', 'BITUM', 'MACADAM')), w=r['w'] or 20))
        if brg is None and rs and re.match(r'\d\d', rs[0]['d']): brg = int(rs[0]['d'][:2]) * 10
        T = [f'{k} {f}' for _, k, f in sorted(set(talk.get(c, [])))]
        if not T and c in radio: T = ['Radio ' + radio[c]]
        fields.append(feat('Point', a['xy'], c=a['c'], i=a['n'] if re.search(r'\d', a['c']) else None, n=a['n'], k=a['k'], e=a['e'], v=a['v'], b=brg, p=int(any(r['s'] in ('ASPH', 'CONC', 'BITUM', 'MACADAM') for r in rs)),
                           l=round(rs[0]['l']) if rs else 0, R='; '.join(f"{r['d']} {r['l']:.0f} m {r['s'].lower()}".strip() for r in rs), f=', '.join(T), f1=T[0].split()[-1] if T else None))
    if len(out) < 1200 or len(sites) < 500 or len(fields) < 500 or lost > 60: raise ValueError(f'chart looks incomplete: {len(out)} airspaces, {len(sites)} sites, {len(fields)} airfields, {lost} without outline')
    fc = lambda f: {'type': 'FeatureCollection', 'features': f}
    return {'cycle': code, 'start': str(start), 'end': str(start + datetime.timedelta(days=28)), 'asp': fc(out), 'act': fc(sites), 'ad': fc(fields), 'rwy': fc(strips), 'pts': fc(pts), 'nav': fc(nav)}


def add_missing(c, extra):  # airfields open flightmaps leaves out (nearly all between Lyon, the Alps and the Ardeche), read from the SIA's plates; its own entry wins as soon as it has one
    have = {f['properties']['c'] for f in c['ad']['features']}
    for a in extra:
        if a['c'] in have: continue
        R = sorted(a['rwy'], key=lambda r: -r['l'])
        c['ad']['features'].append(feat('Point', a['xy'], c=a['c'], n=a['n'], k='AD', e=a['e'], v=a['v'], b=R[0]['b'] if R else None, p=int(any(r['p'] for r in R)), l=R[0]['l'] if R else 0,
                                        R='; '.join(f"{r['d']} {r['l']} m {'asph' if r['p'] else 'grass'}" for r in R), f=a['f'], f1=a['f'].split()[-1]))
        c['rwy']['features'] += [feat('LineString', r['xy'], d=r['d'], p=r['p'], w=r['w']) for r in R]
    return c


# open flightmaps against the SIA's plates, all 419 compared on 2027-01-02: field -> (its frequencies then, the plate's, other properties, position). Frequencies give way as soon as its own change.
FIX = {'LFAK': (None, 'Radio 123.500', {}, [2.54889, 51.03944]), 'LFKG': (None, 'TWR 118.350, APP 119.900', {'v': 3}, None), 'LFOX': ('Radio 119.055', 'Radio 119.050', {}, None),
       'LFPE': ('TWR 120.150, TWR 126.725', 'TWR 120.155, ATIS 126.730', {}, None), 'LFPN': ('TWR 119.305, TWR 120.755, ATIS 127.480, SMC 122.130, FIS 119.305', 'TWR 120.755, ATIS 127.480, SMC 122.130, FIS 119.305', {}, None),
       'LFPX': ('TWR 125.275, TWR 129.525, SMC 121.900', 'TWR 129.530, ATIS 125.280, SMC 121.905', {}, None), 'LFPZ': ('TWR 118.000, TWR 131.025, SMC 121.950', 'TWR 118.005, ATIS 131.030, SMC 121.955', {}, None),
       'LFRS': ('TWR 118.650,', 'TWR 118.655,', {}, None), 'LFST': ('TWR 119.255,', 'TWR 119.250,', {}, None), 'LFYG': (None, None, {'e': 324}, None),
       'LFXA': ('TWR 122.100', 'Radio 129.755, TWR 122.100', {'n': 'Amberieu', 'v': 3}, [5.33778, 45.97972])}


def correct(c):
    for f in c['ad']['features']:
        p = f['properties']; was, now, more, xy = FIX.get(p['c'], (None, None, {}, None)); p.update(more)
        if xy: f['geometry']['coordinates'] = xy
        if now and (was is None and not p.get('f') or was and was.endswith(',') and p.get('f', '').startswith(was) or was and p.get('f') == was):
            p['f'] = p['f'].replace(was, now, 1) if was else now; p['f1'] = p['f'].split(', ')[0].split()[-1]
    return c


AIP = 'https://www.sia.aviation-civile.gouv.fr/media/dvd/eAIP_{0}/FRANCE/'


def fetch(url, most=40_000_000):
    with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'gramet'}), timeout=90) as r: return r.read(most)


def plain(s): return unicodedata.normalize('NFD', s).encode('ascii', 'ignore').decode().upper()


def same_name(s): return re.sub(r'[^A-Z0-9.]+', ' ', re.sub(r'\bPARTIE\b|^SIV\b', ' ', plain(s))).strip()


def sectors(page):  # AIP ENR 2.2 -> {'LILLE 3': [(top in ft, 'LILLE INFO 129.360', remark)]}, one per layer
    cell = lambda c: re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>', ' ', c))).strip(); out, name = {}, None
    for r in re.finditer(r'<tr\b[^>]*>(.*?)</tr>', page, re.S):
        c = [cell(x) for x in re.findall(r'<t[dh]\b[^>]*>(.*?)</t[dh]>', r[1], re.S)]
        if c and c[0].startswith('SIV '): name = same_name(c[0]); continue
        if not name or len(c) < 3: continue
        top = re.match(r'(FL )?(\d+)', c[1]); top = top and int(top[2]) * (100 if top[1] else 1)
        F = []
        for who, kind, fs in re.findall(r"([A-Z][A-Z' -]*?) (INFO|APPRO)(?:RMATION|CHE|ACH)?((?:(?:(?!INFO|APPRO)\D){0,40}?1[123]\d\.\d{1,3})+)", plain(c[2])):
            w = re.sub(r'^(APP|ACC|FIC|TWR) ', '', who.strip()).split(); h = len(w) // 2; own = re.sub(r' [\d.].*', '', name).split()
            k = next((own[:n] for n in range(len(own), 0, -1) if w[-n:] == own[:n]), None)      # "MELUN SEINE" for the sector SEINE 3 is SEINE
            if k: w = k
            elif h and len(w) % 2 == 0 and w[:h] == w[h:]: w = w[h:]
            F += [f"{' '.join(w)} {'INFO' if kind == 'INFO' else 'APP'} {float(f):.3f}" for f in re.findall(r'1[123]\d\.\d+', fs)]
        if F: out.setdefault(name, []).append((top, ', '.join(dict.fromkeys(F)), c[3] if len(c) > 3 else ''))
    return out


def obstacles(data):  # the SIA's workbook -> flat list: lon, lat, top ft above sea level, ft above ground, 1 = wind turbine + 2 = lit at night
    z = zipfile.ZipFile(io.BytesIO(data)); ns = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'
    if sum(i.file_size for i in z.infolist()) > 90e6: raise ValueError('unexpectedly large')
    words = [''.join(t.text or '' for t in s.iter(ns + 't')) for s in ET.fromstring(z.read('xl/sharedStrings.xml')).iter(ns + 'si')]
    big = max((i for i in z.infolist() if i.filename.startswith('xl/worksheets/')), key=lambda i: i.file_size).filename; col, out = None, []
    for _, e in ET.iterparse(z.open(big)):
        if e.tag != ns + 'row': continue
        r = {re.match('[A-Z]+', c.get('r'))[0]: (words[int(c.findtext(ns + 'v'))] if c.get('t') == 's' else c.findtext(ns + 'v')) for c in e if c.findtext(ns + 'v')}; e.clear()
        if col is None: col = {v: k for k, v in r.items()}; continue
        v = lambda k: r.get(col[k], '')
        try: out += [round(float(v('LONGITUDE DECIMALE')), 4), round(float(v('LATITUDE DECIMALE')), 4), round(float(v('ALTITUDE AU SOMMET'))), round(float(v('HAUTEUR HORS SOL'))), (v('TYPE') == 'Eolienne') + 2 * ('nuit' in v('BALISAGE'))]
        except ValueError: continue
    if len(out) < 8000 * 5: raise ValueError(f'only {len(out) // 5} obstacles')
    return out


def from_aip(c, old=None):  # adds both; keeps the previous ones when the SIA does not answer
    d = datetime.date.fromisoformat(c['start']); root = AIP.format(d.strftime('%d_%b_%Y').upper())
    try: c['obs'] = obstacles(fetch(f'{root}ObstaclesDataZone1MFRANCE_{d:%Y%m%d}.xlsx')); c['obsd'] = str(d)
    except Exception as e: print('obstacles not read:', repr(e), file=sys.stderr, flush=True); c['obs'], c['obsd'] = (old or {}).get('obs', []), (old or {}).get('obsd', '')
    try:
        S = sectors(fetch(f'{root}AIRAC-{d}/html/eAIP/FR-ENR-2.2-fr-FR.html').decode('utf8'))
        if len(S) < 60: raise ValueError(f'only {len(S)} sectors')
        c['siv'] = S
    except Exception as e: print('sector frequencies not read:', repr(e), file=sys.stderr, flush=True); c['siv'] = (old or {}).get('siv', {})
    for f in c['asp']['features']:
        p = f['properties']; s = p['t'] == 'SIV' and c['siv'].get(same_name(p['n'])); s = s and (s[0] if len(s) == 1 else next((x for x in s if x[0] == p['uf']), None))
        if s: p['f'] = s[1]; p['r'] = '\n'.join(x for x in (s[2], p.get('r', '')) if x)[:600]
    return c


def missing(): return json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fields.json'), encoding='utf8'))


def latest(old=None):
    code, start = cycle()
    return from_aip(correct(add_missing(build(fetch(URL.format(code)), code, start), missing())), old)


if __name__ == '__main__':
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'chart.json'); old = json.load(open(path, encoding='utf8')) if os.path.exists(path) else None
    c = from_aip(correct(add_missing(build(open(sys.argv[1], 'rb').read(), *cycle()), missing())), old) if len(sys.argv) > 1 else latest(old)
    with open(path, 'w') as f: json.dump(c, f, separators=(',', ':'), ensure_ascii=False)
    print(c['cycle'], c['start'], {k: len(v['features']) for k, v in c.items() if k not in ('obs', 'siv') and isinstance(v, dict)}, len(c['obs']) // 5, 'obstacles', len(c['siv']), 'sectors')
