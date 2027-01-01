#!/bin/sh
# Traces the circuits of the SIA's VFR plates again and writes circuits.json. Needs about 600 MB in the folder given, python3 and node.
# sh tools/circuits/run.sh /some/empty/folder
set -e
T=$(cd "$(dirname "$0")" && pwd); mkdir -p "$1/vac" "$1/pk" "$1/fj" "$1/pdfjs"; cd "$1"; export PYTHONDONTWRITEBYTECODE=1
[ -d pylib ] || python3 -m pip install --target pylib pymupdf fonttools
[ -d pdfjs/package ] || (cd pdfjs && npm pack pdfjs-dist@4.10.38 && tar xzf pdfjs-dist-*.tgz)
python3 - "$T/../.." <<'P'
import sys, json, gzip, os; sys.path.insert(0, sys.argv[1]); import live
from concurrent.futures import ThreadPoolExecutor
def one(a):
    f = f'vac/{a}.pdf'
    if not os.path.exists(f): b = live.get(f'{live.book()}/PDF_AIPparSSection/VAC/AD/AD-2.{a}.pdf', 12_000_000, 60); open(f, 'wb').write(b)
list(ThreadPoolExecutor(4).map(one, json.loads(gzip.decompress(live.plates()))['ad']))
P
ls vac | cut -c1-4 | xargs -P 8 -n 27 sh -c 'node "$0" fj/$1.json "$@" 2>/dev/null' "$T/fits.mjs"
python3 -c "import json,glob; F={}; [F.update(json.load(open(f))) for f in glob.glob('fj/*.json')]; json.dump(F,open('fits.json','w'))"
for s in cache ext mk fin; do python3 "$T/$s.py"; done
