import re,math,json,glob,collections,pickle
from multiprocessing import Pool
import circ
from circ import AD,RWY,FIT,kind,near,dlen,ll,xy,jsfit,solve
P=lambda s:re.sub(r'\s+',' ',s)
def frames(D):
    B=set()
    for x in D:
        for it in x['items']:
            if it[0]=='re': r=it[1]
            elif it[0]=='qu': q=it[1]; r=(min(z[0] for z in q),min(z[1] for z in q),max(z[0] for z in q),max(z[1] for z in q))
            else: continue
            if r[2]-r[0]>200 and r[3]-r[1]>120: B.add(tuple(round(v,1) for v in r))
        r=x['rect']
        if x['type']!='f' and len(x['items'])<6 and r[2]-r[0]>200 and r[3]-r[1]>120: B.add(tuple(round(v,1) for v in r))
    return sorted(B,key=lambda b:-(b[2]-b[0])*(b[3]-b[1]))
def labels(T,D,c):  # -> ticks, labels [(minutes from the field, x, y)]
    V=set();Hh=set()
    for x in D:
        if x['type']=='f' or not x['color'] or not (x['color'][2]>.55 and x['color'][0]<.3): continue
        for it in x['items']:
            if it[0]=='l' and 3<math.dist(it[1],it[2])<16:
                a,b=it[1:3]
                if near(a[0],b[0],.3): V.add((round((a[0]+b[0])/2,2),round((a[1]+b[1])/2)))
                if near(a[1],b[1],.3): Hh.add((round((a[1]+b[1])/2,2),round((a[0]+b[0])/2)))
    la={};lo={}; sg=-1 if c[0]<0 else 1; Q=r"(?: ?(\d\d(?:[.,]\d)?) ?(?:''|\"|”|’’|‘‘|´´)?)?"
    val=lambda m:int(m[1].replace('O','0'))*60+int(m[2])+(float(m[3].replace(',','.'))/60 if m[3] else 0)
    for t in T:
        if t['d'][0]<.99: continue
        s=P(t['t']); m=re.fullmatch(r"(\d\d) ?° ?(\d\d) ?['’‘´`]"+Q,s)
        if m and abs(int(m[1])-c[1])<2: la[(val(m),round(t['p'][1]))]=(val(m)-c[1]*60,t['p'][0],t['p'][1])
        m=re.fullmatch(r"([0O]\d\d) ?° ?(\d\d) ?['’‘´`]"+Q,s)
        if m and abs(int(m[1].replace('O','0'))-abs(c[0]))<2:
            for sgn in ((1,-1) if abs(c[0])<.6 else (sg,)): lo[(sgn*val(m),round(t['p'][0]))]=(sgn*val(m)-c[0]*60,t['p'][0],t['p'][1])
    return V,Hh,list(la.values()),list(lo.values())
def solve2(V,H,la,lo,c,boxes):  # the scale and position that put the most labels exactly on a mark
    k=circ.ratio(c[1]); best=None
    B=[]
    for x0,y0,x1,y1 in boxes:      # a field diagram can share the frame: the map then ends under its own row of longitudes
        for y in sorted({round(q[2]) for q in lo if y0+80<q[2]<y1+4}): B.append((x0,y0,x1,y1 if y1-18<y else y+4.5))
    for b in dict.fromkeys(B):
        x0,y0,x1,y1=b; A=[q for q in la if x0-2<q[1]<x0+28 and y0-3<q[2]<y1+3]; O=[q for q in lo if y1-18<q[2]<y1+4 and x0-3<q[1]<x1+3]
        h=sorted({v for v,x in H if near(x,x0,10) or near(x,x1,10)}); v=sorted({u for u,y in V if near(y,y0,10) or near(y,y1,10)})
        if not A or not O or not h or not v: continue
        cA=[(q[0],z) for q in A for z in h if abs(z-q[2])<9]; cO=[(q[0],z) for q in O for z in v if abs(z-q[1])<10]
        if not cA or not cO: continue
        S=[(m[1]-n[1])/(n[0]-m[0]) for m in cA for n in cA if n[0]-m[0]>.05]+[(n[1]-m[1])/(n[0]-m[0])/k for m in cO for n in cO if n[0]-m[0]>.05]; S=sorted(s for s in S if 2<s<900)
        seen=set()
        for s in S:
            if round(s,1) in seen: continue
            seen.add(round(s,1)); rA=max(((len({r for r,w in cA if abs(w-(z+(q-r)*s))<1.3}),-sum(min([abs(w-(z+(q-r)*s)) for r2,w in cA if r2==r] or [9]) for r in {r for r,_ in cA}),z+q*s) for q,z in cA)); rO=max(((len({r for r,w in cO if abs(w-(z+(r-q)*s*k))<1.3}),-sum(min([abs(w-(z+(r-q)*s*k)) for r2,w in cO if r2==r] or [9]) for r in {r for r,_ in cO}),z-q*s*k) for q,z in cO))
            n=rA[0]+rO[0]; tot=len({r for r,_ in cA})+len({r for r,_ in cO}); sc=(n,rA[1]+rO[1])
            if n>=3 and (best is None or sc>best['sc']): best=dict(S=s,X=rO[2],Y=rA[2],k=k,c=(c[0]*60,c[1]*60),n=(rA[0],rO[0]),tot=tot,sc=sc,box=b,er=0)
    return best
def nst(D): return sum(1 for x in D if x['type']!='f' and x['color'] and x['width'] and 1.27<x['width']<1.46 and kind(x['color']))
def place(a,i,H,D,T):
    c=AD[a]['geometry']['coordinates']; js=next((jsfit(r,H,c) for r in FIT[a]['fit'] if r['p']==i),None); V,Hh,la,lo=labels(T,D,c)
    F=frames(D)[:8]; g=solve2(V,Hh,la,lo,c,([js['box']] if js else [])+F)
    return js,g,la,lo
def one(a):
    R=[]; c=AD[a]['geometry']['coordinates']
    for i,(H,D,T) in enumerate(pickle.load(open(f'pk/{a}.pkl','rb'))):
        n=nst(D)
        if not n: continue
        js,g,la,lo=place(a,i,H,D,T); off=js and g and max(math.dist(xy(js,q),xy(g,q)) for q in (c,(c[0]+.01,c[1]+.01)))
        R.append(dict(p=i,n=n,js=bool(js),own=bool(g),unit=js and js['unit'],S=(g or js or {}).get('S'),off=off,er=g and g['er'],nn=g and g['n'],la=len(la),lo=len(lo)))
    return a,R
if __name__=='__main__':
    L=[a for a in sorted(f[3:7] for f in glob.glob('pk/*.pkl')) if a in AD]; R=Pool(8).map(one,L,3); C=collections.Counter()
    for a,r in R:
        for q in r: C[('js' if q['js'] else '-','own' if q['own'] else '-')]+=1; C['off>3']+=bool(q['off'] and q['off']>3); C['off ok']+=bool(q['off'] is not None and q['off']<=3)
    print(len(L),C); json.dump(dict(R),open('r2.json','w'))
    print('differ',[(a,q['p'],round(q['off'],1),q['unit'],round(q['er'],1),q['nn']) for a,r in R for q in r if q['off'] and q['off']>3][:40])
    print('er>2',[(a,q['p'],round(q['er'],1),q['nn']) for a,r in R for q in r if q['er'] and q['er']>2][:40])
    print('neither',[(a,q['p'],q['la'],q['lo']) for a,r in R for q in r if not q['js'] and not q['own']])
