import os
import json,sys,zlib
sys.path.insert(0,os.path.join(os.path.dirname(os.path.abspath(__file__)),'../..')); import chart
code,day=chart.cycle()
S=''
d=json.load(open(S+'circuits.json')); d.pop('LFPZ',None)
for a in d: d[a]['s']=zlib.crc32(open(S+f'vac/{a}.pdf','rb').read())
json.dump(dict(cycle=code,start=str(day),f=d),open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'../../circuits.json'),'w'),separators=(',',':')); print(len(d))
