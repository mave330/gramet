import os
import sys,io,re,math,json,glob,collections
sys.path.insert(0,'pylib'); import fitz
from fontTools.cffLib import CFFFontSet
from multiprocessing import Pool
FIT=json.load(open('fits.json'))
CHART=json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'../../chart.json'))); AD={f['properties']['c']:f for f in CHART['ad']['features']}; RWY=[f['geometry']['coordinates'] for f in CHART['rwy']['features']]
def texts(d,p):
    T=collections.defaultdict(list)
    for x in p.get_fonts(full=True):
        try: n,ext,_,b=d.extract_font(x[0])
        except Exception: continue
        if ext!='cff': continue
        F=CFFFontSet(); F.decompile(io.BytesIO(b),None); cs=list(F[0].charset); k=(('Obl' in x[3]),('Bold' in x[3])); T[k].append(cs)
    out=[]
    for s in p.get_texttrace():
        cs=T.get((bool(s['flags']&2),bool(s['flags']&16)))
        if not cs or 'Gen_' not in s['font']: continue
        t=''
        for c in s['chars']:
            g=cs[0][c[1]] if c[1]<len(cs[0]) else '?'; m=re.fullmatch(r'MT(\d+)',g); t+=bytes([int(m[1])]).decode('cp1252','replace') if m and int(m[1])<256 else '?'
        a=s['chars'][0][2]; b=s['chars'][-1][2]; dx,dy=s['dir']; w=s['size']*.42; e=(b[0]+dx*w,b[1]+dy*w); u=s['size']*.33
        out.append(dict(t=t.strip(),i=bool(s['flags']&2),b=bool(s['flags']&16),p=((a[0]+e[0])/2+dy*u,(a[1]+e[1])/2-dx*u),a=a,e=e,d=(dx,dy),z=s['size'],c=s['color'],amb=len(cs)>1))
    return out
KIND={(.14,.12,.13):'A',(.11,.11,.11):'A',(0,0,0):'A',(0,.65,.32):'H',(.57,.15,.56):'U'}
def kind(c): 
    for k,v in KIND.items():
        if all(abs(a-b)<.035 for a,b in zip(k,c)): return v
def flat(items):  # path pieces -> polylines
    L=[];cur=None
    for it in items:
        if it[0]=='l': P=[it[1],it[2]]
        elif it[0]=='c':
            a,b,c,e=it[1:]; n=8; P=[fitz.Point(*[(1-t)**3*a[k]+3*(1-t)**2*t*b[k]+3*(1-t)*t*t*c[k]+t**3*e[k] for k in (0,1)]) for t in [i/n for i in range(n+1)]]
        elif it[0]=='re': r=it[1]; P=[r.tl,r.tr,r.br,r.bl,r.tl]
        else: continue
        if cur and math.dist(cur[-1],P[0])<.3: cur+=P[1:]
        else: cur=list(P); L.append(cur)
    return [[(q[0],q[1]) for q in l] for l in L]
def dlen(l): return sum(math.dist(a,b) for a,b in zip(l,l[1:]))
def frames(D):
    B=[]
    for x in D:
        if x['type']=='f' and not x['color']: pass
        for it in x['items']:
            if it[0]=='re' and it[1].width>200 and it[1].height>120: B.append(tuple(it[1]))
        r=x['rect']
        if x['type']!='f' and len(x['items']) in (1,3,4) and r.width>200 and r.height>120: B.append(tuple(r))
    return sorted(set(tuple(round(v,1) for v in b) for b in B),key=lambda b:-(b[2]-b[0])*(b[3]-b[1]))
def near(a,b,e): return abs(a-b)<e
def own(T,D,c):  # position from the printed degree labels -> (pt per minute of latitude, x of lon, y of lat) candidates per frame
    tk=[]
    for x in D:
        if x['type']=='f' or not x['color'] or not (x['color'][2]>.55 and x['color'][0]<.25): continue
        for it in x['items']:
            if it[0]=='l' and 3.5<math.dist(it[1],it[2])<14: tk.append((it[1],it[2]))
    V=sorted({round((a[0]+b[0])/2,2) for a,b in tk if near(a[0],b[0],.3)}); H=sorted({round((a[1]+b[1])/2,2) for a,b in tk if near(a[1],b[1],.3)})
    blue=[t for t in T if t['d'][0]>.99]
    la=[];lo=[]
    M=lambda t:re.fullmatch(r"(\d{1,2})\s*['’´]",t['t'])
    for t in blue:
        m=re.fullmatch(r'(\d\d)\s*°',t['t'])
        if m:
            q=[u for u in blue if M(u) and 3<u['p'][1]-t['p'][1]<12 and abs(u['p'][0]-t['p'][0])<7]
            if q:
                v=int(m[1])*60+int(M(q[0])[1]); s=[u for u in blue if re.fullmatch(r"(\d\d)\s*(''|\"|”|’’)",u['t']) and 3<u['p'][1]-q[0]['p'][1]<12 and abs(u['p'][0]-q[0]['p'][0])<8]
                y=(t['p'][1]+q[0]['p'][1])/2
                if s: v+=int(re.match(r'\d\d',s[0]['t'])[0])/60; y=q[0]['p'][1]
                n=[h for h in H if abs(h-y)<4.5]; la.append((v,min(n,key=lambda h:abs(h-y)) if n else None,y,t['p'][0]))
        m=re.fullmatch(r"(\d{3})\s*°\s*(\d\d)\s*['’´](?:\s*(\d\d)\s*(?:''|\"|”|’’))?",t['t'])
        if m: lo.append((int(m[1])*60+int(m[2])+(int(m[3])/60 if m[3] else 0),t))
        m=re.fullmatch(r"(\d{3})\s*°",t['t'])
        if m:
            q=[u for u in blue if M(u) and 2<u['p'][0]-t['p'][0]<22 and abs(u['p'][1]-t['p'][1])<2]
            if q: lo.append((int(m[1])*60+int(M(q[0])[1]),dict(p=((t['p'][0]+q[0]['p'][0])/2,t['p'][1]))))
    sg=-1 if c[0]<0 else 1; LO=[]
    for v,t in lo:
        n=[h for h in V if abs(h-t['p'][0])<7]; LO.append((sg*v,min(n,key=lambda h:abs(h-t['p'][0])) if n else None,t['p'][0],t['p'][1]))
    return la,LO
def ratio(la): s=math.sin(math.radians(la))**2; return math.cos(math.radians(la))*(1-.00669438*s)/(1-.00669438)
def solve(la,lo,c,T,box):  # position measured from the field itself
    x0,y0,x1,y1=box; k=ratio(c[1]); a0,o0=c[1]*60,c[0]*60
    la=[(q[0]-a0,)+q[1:] for q in la if x0-2<q[3]<x0+25 and y0-3<q[2]<y1+3 and q[1] is not None]; lo=[(q[0]-o0,)+q[1:] for q in lo if y1-16<q[3]<y1+3 and x0-3<q[2]<x1+3 and q[1] is not None]
    A=list({round(q[0],3):q for q in la}.values()); O=list({round(q[0],3):q for q in lo}.values())
    if not A or not O: return None
    s=[]
    if len(A)>1: a,b=min(A),max(A); s.append((b[0]-a[0],(a[1]-b[1])/(b[0]-a[0])))
    if len(O)>1: a,b=min(O),max(O); s.append(((b[0]-a[0])*k,(b[1]-a[1])/(b[0]-a[0])/k))
    if not s: return None
    if len(s)==2 and abs(s[0][1]/s[1][1]-1)>.02: return None
    S=sum(w*v for w,v in s)/sum(w for w,_ in s)
    if S<=0: return None
    X=sum(q[1]-q[0]*S*k for q in O)/len(O); Y=sum(q[1]+q[0]*S for q in A)/len(A)
    er=max([abs(q[1]-(X+q[0]*S*k)) for q in O]+[abs(q[1]-(Y-q[0]*S)) for q in A])
    return dict(S=S,X=X,Y=Y,k=k,er=er,n=(len(A),len(O)),c=(o0,a0))
def ll(g,p): return ((g['c'][0]+(p[0]-g['X'])/g['S']/g['k'])/60,(g['c'][1]+(g['Y']-p[1])/g['S'])/60)
def xy(g,q): return (g['X']+(q[0]*60-g['c'][0])*g['S']*g['k'],g['Y']-(q[1]*60-g['c'][1])*g['S'])
def jsfit(r,H,c):
    (a,b),(c1,_),(_,d)=r['corners'][0],r['corners'][1],r['corners'][2]; x0,y0,x1,y1=r['box']; S=(y1-y0)/((b-d)*60); Sx=(x1-x0)/((c1-a)*60); o0,a0=c[0]*60,c[1]*60
    return dict(S=S,X=x0+(o0-a*60)*Sx,Y=(H-y1)+(b*60-a0)*S,k=Sx/S,c=(o0,a0),box=(x0,H-y1,x1,H-y0),unit=r['unit'])
def page(a,d,i):
    p=d[i]; D=p.get_drawings(); H=p.rect.height; T=texts(d,p); c=AD[a]['geometry']['coordinates']; F=FIT[a]; js=next((jsfit(r,H,c) for r in F['fit'] if r['p']==i),None)
    la,lo=own(T,D,c); g=None
    for b in ([js['box']] if js else [])+frames(D):
        g=solve(la,lo,c,T,b)
        if g: g['box']=b; break
    return D,T,js,g,la,lo
def one(f):
    a=f[4:8]
    if a not in AD: return a,None
    d=fitz.open(f); R=[]
    for i in range(min(4,len(d))):
        p=d[i]; n=sum(1 for x in p.get_drawings() if x['type']!='f' and x['color'] and x['width'] and 1.37<x['width']<1.46 and kind(x['color']))
        if not n: continue
        D,T,js,g,la,lo=page(a,d,i); c=AD[a]['geometry']['coordinates']; off=None
        if js and g:
            off=max(math.dist(xy(js,q),xy(g,q)) for q in (c,(c[0]+.01,c[1]+.01)))
        R.append(dict(p=i,n=n,js=bool(js),own=bool(g),unit=js and js['unit'],S=(g or js or {}).get('S'),off=off,er=g and g['er'],la=len(la),lo=len(lo),h=[t['t'] for t in T if re.search('ATT|APP',t['t'])][:3]))
    return a,R
if __name__=='__main__':
    L=sorted(glob.glob('vac/*.pdf')); R=Pool(8).map(one,L,3); C=collections.Counter(); 
    for a,r in R:
        for q in r or []: C[(q['js'],q['own'])]+=1; C['off>3']+=bool(q['off'] and q['off']>3); C['off ok']+=bool(q['off'] is not None and q['off']<=3)
    print(C); json.dump(dict(R),open('r1.json','w'))
    print('bad',[(a,q['p'],round(q['off'],1),q['unit'],q['er'] and round(q['er'],1)) for a,r in R for q in r or [] if q['off'] and q['off']>3][:30])
    print('neither',[(a,q['p'],q['la'],q['lo']) for a,r in R for q in r or [] if not q['js'] and not q['own']])
