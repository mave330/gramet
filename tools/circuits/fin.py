import os
import json,sys,zlib
sys.path.insert(0,os.path.join(os.path.dirname(os.path.abspath(__file__)),'../..')); import chart
code,day=chart.cycle()
S=''
d=json.load(open(S+'circuits.json')); d.pop('LFPZ',None)
# "o": plates whose own degree marks are off. Page -> [east, north] in degrees to slide the plate on the map, or null where it cannot be placed.
import math,pickle; from circ import AD,xy,jsfit
import ext
F=json.load(open('fits.json')); O={}
def put(a,i,u,v,c,S):
    e,n=(u[0]-v[0])/S/60,-(u[1]-v[1])/S/60
    if math.hypot(e,n)*60*1852>40: O.setdefault(a,{})[str(i)]=[round(e/math.cos(math.radians(c[1])),6),round(n,6)]
def app(a,i):
    r=next((r for r in F.get(a,{}).get('fit',[]) if r['p']==i),None); H,D,_=pickle.load(open(f'pk/{a}.pkl','rb'))[i]; return r and jsfit(r,H,AD[a]['geometry']['coordinates']),D
for q in pickle.load(open('ext.pkl','rb')):
    if 'why' in q: continue
    c=AD[q['a']]['geometry']['coordinates']; j,_=app(q['a'],q['p'])
    if j: put(q['a'],q['p'],xy(j,c),xy(q['g'],c),c,q['S'])
for a,i in (('LFRO',0),):      # no approach drawn on it: the target alone, looked at
    c=AD[a]['geometry']['coordinates']; j,D=app(a,i); u=xy(j,c); put(a,i,u,ext.target(D,u),c,j['S'])
O['LFRL']={'0':None}            # a transit map without the airfield
for a in O:
    if a!='LFPZ': d.setdefault(a,dict(p=[],h=[]))['o']=O[a]
print('plates to slide',O)
for a in d: d[a]['s']=zlib.crc32(open(S+f'vac/{a}.pdf','rb').read())
json.dump(dict(cycle=code,start=str(day),f=d),open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'../../circuits.json'),'w'),separators=(',',':')); print(len(d))
