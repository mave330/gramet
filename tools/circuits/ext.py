import os,re,math,json,glob,collections,pickle,sys
from multiprocessing import Pool
import circ,geo
from circ import AD,RWY,kind,near,dlen,ll,xy
SIA=json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'sia.json')))   # position printed on each plate
def inside(b,p,m=0): return b[0]-m<=p[0]<=b[2]+m and b[1]-m<=p[1]<=b[3]+m
def flat(items):
    L=[];cur=None
    for it in items:
        if it[0]=='l': Q=[it[1],it[2]]
        elif it[0]=='c': a,b,c,e=it[1:]; n=max(3,min(10,int(math.dist(a,e)/4)+3)); Q=[tuple((1-t)**3*a[k]+3*(1-t)**2*t*b[k]+3*(1-t)*t*t*c[k]+t**3*e[k] for k in (0,1)) for t in [i/n for i in range(n+1)]]
        else: continue
        if cur and math.dist(cur[-1],Q[0])<.3: cur+=Q[1:]
        else: cur=list(Q); L.append(cur)
    return L
def strips(c): return [r for r in RWY if math.hypot((r[0][0]+r[1][0])/2-c[0],((r[0][1]+r[1][1])/2-c[1])*1.4)<.03]
def drawn(g,D,R):  # how many real runways are drawn where this position says they are; worst offset in metres
    m=1852/g['S']; ok=0;w=[]
    for r in R:
        p,q=xy(g,r[0]),xy(g,r[1]); l=math.dist(p,q)
        if l<10: continue
        u=((q[0]-p[0])/l,(q[1]-p[1])/l); best=None
        for x in D:
            b=x['rect']
            if math.dist((b[0],b[1]),(b[2],b[3]))<l*.7 or not (b[0]-6<(p[0]+q[0])/2<b[2]+6 and b[1]-6<(p[1]+q[1])/2<b[3]+6) or math.dist((b[0],b[1]),(b[2],b[3]))>l*1.6+12: continue
            Z=[z for it in x['items'] for z in (it[1:] if it[0] in 'lc' else it[1] if it[0]=='qu' else [(it[1][0],it[1][1]),(it[1][2],it[1][3])] if it[0]=='re' else [])]
            if len(Z)<2: continue
            t=[(z[0]-p[0])*u[0]+(z[1]-p[1])*u[1] for z in Z]; o=[-(z[0]-p[0])*u[1]+(z[1]-p[1])*u[0] for z in Z]
            if max(o)-min(o)>max(9,l*.16) or not .72<(max(t)-min(t))/l<1.35: continue
            e=math.hypot((max(o)+min(o))/2,max(0,abs((max(t)+min(t))/2-l/2)-abs((max(t)-min(t))-l)/2)); best=e if best is None else min(best,e)
        if best is not None and best<max(4,l*.06): ok+=1; w.append(best*m)
    return ok,(max(w) if w else None)
def byrunway(a,D,R,c):  # lays the drawn runway on the real one; the minute marks of the frame must then fall on round minutes
    V,Hh,_,_=geo.labels([],D,c); k=circ.ratio(c[1]); best=None
    for b in geo.frames(D)[:3]:
        x0,y0,x1,y1=b; h=sorted({v for v,x in Hh if near(x,x0,7)}|{v for v,x in Hh if near(x,x1,7)}); v=sorted({u for u,y in V if near(y,y0,9)})
        if len(h)<3 or len(v)<3: continue
        ph=collections.Counter(round(q-p,1) for p,q in zip(h,h[1:]) if q-p>8).most_common(1); pv=collections.Counter(round(q-p,1) for p,q in zip(v,v[1:]) if q-p>8).most_common(1)
        if not ph or not pv: continue
        ph,pv=ph[0][0],pv[0][0]
        for u in (1,.5,.25,1/6,2):
            for w in (1,.5,.25,1/6,2):
                S=ph/u
                if not 34<S<900 or abs(pv/w/k/S-1)>.02: continue
                for r in R:
                    L=math.hypot((r[1][0]-r[0][0])*60*k,(r[1][1]-r[0][1])*60)*S; th=math.atan2(-(r[1][1]-r[0][1]),(r[1][0]-r[0][0])*k)
                    if L<14: continue
                    for x in D:
                        q=x['rect']; d=math.dist(q[:2],q[2:])
                        if not .7*L<d<1.35*L or not inside(b,((q[0]+q[2])/2,(q[1]+q[3])/2)): continue
                        Z=[z for it in x['items'] for z in (it[1:] if it[0] in 'lc' else it[1] if it[0]=='qu' else [(it[1][0],it[1][1]),(it[1][2],it[1][3])] if it[0]=='re' else [])]
                        if len(Z)<2: continue
                        tt=[z[0]*math.cos(th)+z[1]*math.sin(th) for z in Z]; oo=[-z[0]*math.sin(th)+z[1]*math.cos(th) for z in Z]
                        if max(oo)-min(oo)>max(6,L*.12) or abs((max(tt)-min(tt))/L-1)>.1: continue
                        mt,mo=(max(tt)+min(tt))/2,(max(oo)+min(oo))/2; X0,Y0=mt*math.cos(th)-mo*math.sin(th),mt*math.sin(th)+mo*math.cos(th)
                        g=dict(S=S,k=k,c=(c[0]*60,c[1]*60),X=X0-((r[0][0]+r[1][0])*30-c[0]*60)*S*k,Y=Y0+((r[0][1]+r[1][1])*30-c[1]*60)*S)
                        f=lambda vals,un,pt:sorted(abs(z/un-round(z/un))*un*pt for z in vals)[int(len(vals)*.7)]
                        eh=f([ll(g,(0,y))[1]*60 for y in h],u,S); ev=f([ll(g,(x_,0))[0]*60 for x_ in v],w,S*k); e=max(eh,ev)
                        if e<2.2 and (best is None or e<best['e']): best=dict(g,e=e,box=b,ph=ph,pv=pv,n=None)
    if best:      # snap to the marks: they are more exact than the runway drawing
        g=best; b=g['box']; h=[y for y,x in Hh if near(x,b[0],7)]; 
        if not (min(g['ph'],g['pv'])>14): return None
        g['al2']=drawn(g,D,R); g['rw']=True
    return best
def arrows(D,k,box):
    A=[]
    for x in D:
        if x['type']!='f' or not x['fill'] or kind(x['fill'])!=k: continue
        b=x['rect']; s=max(b[2]-b[0],b[3]-b[1])
        if 5<s<12 and [i[0] for i in x['items']]==['l']*4 and inside(box,(b[0],b[1])):
            V=[i[1] for i in x['items']]; dd=[math.dist(v,w) for v in V for w in V if v!=w]
            if not dd or not 2.8<max(dd)/min(dd)<3.6: continue
            cx,cy=sum(v[0] for v in V)/4,sum(v[1] for v in V)/4; tip=max(V,key=lambda v:sum(math.dist(v,w) for w in V)); h=math.dist(tip,(cx,cy)) or 1; A.append(((b[0]+b[2])/2,(b[1]+b[3])/2,s,(tip[0]-cx)/h,(tip[1]-cy)/h))
    return A
def heights(T,box,elev):
    N=[];seen=set()
    for t in T:
        if not inside(box,t['p']) or not kind(t['c']): continue
        key=(t['t'],round(t['p'][0]),round(t['p'][1]))
        if key in seen: continue
        seen.add(key); N.append(t)
    O=[];used=set()
    for t in N:
        m=re.fullmatch(r'(\d{3,5})(?: ?\((\d{3,4})\))?',re.sub(r'\s+',' ',t['t']))
        if not m: continue
        if m[2]: O.append((int(m[1]),int(m[2]),t['p'],kind(t['c']),t['d'])); continue
        q=[u for u in N if re.fullmatch(r'\( ?\d{3,4} ?\)?',u['t']) and kind(u['c'])==kind(t['c']) and u['d'][0]*t['d'][0]+u['d'][1]*t['d'][1]>.9 and math.dist(u['p'],t['p'])<30 and id(u) not in used]
        q=[u for u in q if abs(int(m[1])-int(re.sub(r'\D','',u['t']))-elev)<=160]
        if q: u=min(q,key=lambda u:math.dist(u['p'],t['p'])); used.add(id(u)); O.append((int(m[1]),int(re.sub(r'\D','',u['t'])),((t['p'][0]+u['p'][0])/2,(t['p'][1]+u['p'][1])/2),kind(t['c']),t['d']))
    lone=[t['t'] for t in N if re.fullmatch(r'\(\d{3,4}\)',t['t']) and id(t) not in used]
    return O,lone
def seg(p,a,b):
    dx,dy=b[0]-a[0],b[1]-a[1]; t=max(0,min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/((dx*dx+dy*dy) or 1))); return math.dist(p,(a[0]+t*dx,a[1]+t*dy))
def target(D,p):  # the small circle with a cross drawn at the published position, near p
    C=[];L=[]
    for x in D:
        if x['type']=='f' or not x['color'] or sum(x['color'])>.6: continue
        b=x['rect']; w,h=b[2]-b[0],b[3]-b[1]
        if 2.5<w<9 and abs(w-h)<.6 and sum(i[0]=='c' for i in x['items'])>=4: C.append(((b[0]+b[2])/2,(b[1]+b[3])/2,w))
        L+=[(i[1],i[2]) for i in x['items'] if i[0]=='l' and 3<math.dist(i[1],i[2])<16]
    O=[]
    for cx,cy,w in C:
        k=[s for s in L if math.hypot((s[0][0]+s[1][0])/2-cx,(s[0][1]+s[1][1])/2-cy)<.7 and math.dist(*s)>w*.9]
        if any(abs((s[1][0]-s[0][0])*(z[1][0]-z[0][0])+(s[1][1]-s[0][1])*(z[1][1]-z[0][1]))<.15*math.dist(*s)*math.dist(*z) for i,s in enumerate(k) for z in k[i+1:]): O.append((cx,cy))
    return min(O,key=lambda o:math.dist(o,p),default=None)
def shifts(q,D,R):  # from each real runway to the drawn shapes that have its length, direction and a runway's width
    O=[]
    for r in R:
        p,z=xy(q,r[0]),xy(q,r[1]); L=math.dist(p,z)
        if L<14: continue
        u=((z[0]-p[0])/L,(z[1]-p[1])/L); m=((p[0]+z[0])/2,(p[1]+z[1])/2); far=300/1852*q['S']
        for x in D:
            b=x['rect']
            if math.dist(((b[0]+b[2])/2,(b[1]+b[3])/2),m)>far: continue
            V=[v for i in x['items'] for v in (i[1:] if i[0] in 'lc' else i[1] if i[0]=='qu' else [(i[1][0],i[1][1]),(i[1][2],i[1][3])] if i[0]=='re' else [])]
            if len(V)<2: continue
            t=[(v[0]-m[0])*u[0]+(v[1]-m[1])*u[1] for v in V]; o=[-(v[0]-m[0])*u[1]+(v[1]-m[1])*u[0] for v in V]; l,w=max(t)-min(t),max(o)-min(o)
            if .9<l/L<1.1 and w<max(6,L*.16) and (w>.8 or x['width'] and x['width']>1.5): mt,mo=(max(t)+min(t))/2,(max(o)+min(o))/2; O.append((mt*u[0]-mo*u[1],mt*u[1]+mo*u[0]))
    return O
def finals(q,P,c,R):  # aeroplane arrows that point along a runway: metres to its side, metres still to fly to its start
    O=[]; M=1852/q['S']
    for z in P:
        if z['k']!='A' or z['sd']: continue
        for n in (0,1):
            if not z['e'][n]: continue
            A,B=(z['l'][1],z['l'][0]) if n==0 else (z['l'][-2],z['l'][-1]); h=math.atan2(B[1]-A[1],B[0]-A[0]); best=None
            for r in R:
                for s,e in (r,r[::-1]):
                    s,e=xy(q,s),xy(q,e); t=math.atan2(e[1]-s[1],e[0]-s[0])
                    if math.dist(s,e)*M<150 or abs((h-t+math.pi)%(2*math.pi)-math.pi)>.16: continue
                    o=(abs(-(B[0]-s[0])*math.sin(t)+(B[1]-s[1])*math.cos(t))*M,-((B[0]-s[0])*math.cos(t)+(B[1]-s[1])*math.sin(t))*M)
                    if o[0]<1500 and -4000-math.dist(s,e)*M<o[1]<5000 and (best is None or o[0]<best[0]): best=o
            if best: O.append(best)
    return O
def aside(q,P,c,R):  # both ends of the runways miss by the same amount to the same side: that common offset, in page points
    V=[]
    for z in P:
        if z['k']!='A' or z['sd']: continue
        for n in (0,1):
            if not z['e'][n]: continue
            A,B=(z['l'][1],z['l'][0]) if n==0 else (z['l'][-2],z['l'][-1]); h=math.atan2(B[1]-A[1],B[0]-A[0]); best=None
            for r in R:
                for s,e in (r,r[::-1]):
                    s,e=xy(q,s),xy(q,e); t=math.atan2(e[1]-s[1],e[0]-s[0])
                    if math.dist(s,e)*1852/q['S']<150 or abs((h-t+math.pi)%(2*math.pi)-math.pi)>.16: continue
                    o=-(B[0]-s[0])*math.sin(t)+(B[1]-s[1])*math.cos(t)
                    if best is None or abs(o)<abs(best[0]): best=(o,t)
            if best: V.append((-best[0]*math.sin(best[1]),best[0]*math.cos(best[1]),best[1]))
    if len(V)<2 or not any(math.cos(a[2]-b[2])<-.95 for a in V for b in V) or any(abs(math.cos(a[2]-b[2]))<.95 for a in V for b in V): return None
    m=(sum(v[0] for v in V)/len(V),sum(v[1] for v in V)/len(V)); return m if all(math.dist(v[:2],m)*1852/q['S']<28 for v in V) else None
def cost(O):
    L=sorted(min(o[0],300) for o in O); n=len(L); return (sum(o[1]<-60 for o in O),(L[n//2]+L[(n-1)//2])/2,n) if n else (0,None,0)
def one(a):
    c=AD[a]['geometry']['coordinates']; el=AD[a]['properties']['e'] or 0; R=strips(c); out=[]
    for i,(H,D,T) in enumerate(pickle.load(open(f'pk/{a}.pkl','rb'))):
        if not geo.nst(D): continue
        js,g,la,lo=geo.place(a,i,H,D,T); C=[q for q in (js,g) if q]
        if not C:
            z=byrunway(a,D,R,c)
            if z: C=[z]
        if not C: out.append(dict(a=a,p=i,why='no position')); continue
        for q in C: q['dr']=drawn(q,D,R)
        agree=js and g and max(math.dist(xy(js,q),xy(g,q)) for q in (c,(c[0]+.01,c[1]+.01)))<=3
        q=max(C,key=lambda q:(q['dr'][0],-(q['dr'][1] or 0),q is g)); b=q['box']
        if q['S']<34: out.append(dict(a=a,p=i,why='area',S=q['S'])); continue
        L=[]
        for x in D:
            if x['type']=='f' or not x['color'] or not x['width'] or not 1.27<x['width']<1.46: continue
            k=kind(x['color'])
            if not k: continue
            nn=re.findall(r'[\d.]+',x['dashes'].split(']')[0]); d=0 if not nn else 1 if len(nn)==2 else 2
            for l in flat(x['items']):
                if dlen(l)>7 and sum(inside(b,z,1) for z in l)>len(l)*.6: L.append([k,d,l])
        for x in D:      # microlight circuits: thin, dashed 4 on 2 off
            if x['type']=='f' or not x['color'] or not x['width'] or not .53<x['width']<.75 or kind(x['color'])!='A': continue
            nn=[float(v) for v in re.findall(r'[\d.]+',x['dashes'].split(']')[0])]
            if len(nn)!=2 or not 3.5<nn[0]<6.5 or not 1.7<nn[0]/nn[1]<2.3: continue
            for l in flat(x['items']):
                if dlen(l)>7 and sum(inside(b,z,1) for z in l)>len(l)*.6: L.append(['M',1,l])
        L=[v for n,v in enumerate(L) if not any(w[0]==v[0] and len(w[2])==len(v[2]) and math.dist(w[2][0],v[2][0])<.4 and math.dist(w[2][-1],v[2][-1])<.4 for w in L[:n])]
        AR={k:arrows(D,k,b) for k in 'AHU'}; AR['M']=AR['A']; hh,lone=heights(T,b,el)
        P=[]
        for k,d,l in L:
            e=[0,0]
            for n,(z,y) in enumerate(((l[0],l[1]),(l[-1],l[-2]))): h=math.dist(z,y) or 1; e[n]=int(any(math.dist(z,(x,w))<s*.75+1 and (z[0]-y[0])/h*ux+(z[1]-y[1])/h*uy>.85 for x,w,s,ux,uy in AR[k]))
            P.append(dict(k=k,sd=d,l=l,e=e))
        # whose altitude it is: the nearest line of its colour
        hh=[h+(sorted((min(seg(h[2],u,w) for u,w in zip(z['l'],z['l'][1:])),z['k'],z['sd']) for z in P if (z['k']=='M' and h[3]=='A') or z['k']==h[3]),) for h in hh]
        P=[z for z in P if z['k']!='M' or any(z['e']) or any(h[3]=='A' and min(seg(h[2],u,w) for u,w in zip(z['l'],z['l'][1:]))<30 for h in hh)]
        # the placement whose final approaches meet the real runways best; the drawn target may correct a grid that is slightly off (old datum)
        W=[('now',q)]+[('app' if z is js else 'labels',z) for z in C if z is not q]
        for n_,z in list(W):
            s=target(D,xy(z,SIA.get(a,c))); w=s and math.dist(s,xy(z,SIA.get(a,c)))*1852/z['S']
            if s and 20<w<260: y=dict(z); y['X']+=s[0]-xy(z,SIA.get(a,c))[0]; y['Y']+=s[1]-xy(z,SIA.get(a,c))[1]; W.append((n_+'+target',y))
        K=[(cost(finals(z,P,c,R)),n_,z) for n_,z in W]; k0=K[0]
        if k0[0][1] is not None:
            kb=min((z for z in K if z[0][2]>=k0[0][2]),key=lambda z:z[0][:2]); 
            if kb[0][0]<k0[0][0] or kb[0][1]<k0[0][1]-8: k0=kb
        if k0[0][1] is not None and k0[0][1]>35:      # the plate's own grid is off: lay its drawn runway on the real one, if the approaches then meet it
            Y=[]
            for s in shifts(k0[2],D,R): y=dict(k0[2]); y['X']+=s[0]; y['Y']+=s[1]; Y.append((cost(finals(y,P,c,R)),'runway',y,math.hypot(*s)))
            Y=[z for z in Y if z[0][2]>=k0[0][2] and z[0][0]<=k0[0][0] and z[0][1]<min(25,k0[0][1]-15)]
            s=aside(k0[2],P,c,R)
            if not Y and s: y=dict(k0[2]); y['X']+=s[0]; y['Y']+=s[1]; k0=(cost(finals(y,P,c,R)),'approaches',y)
            if Y: k0=min(Y,key=lambda z:z[0][1]+z[3]*1852/k0[2]['S']*.1)[:3]
        fit,how,q=k0; q=dict(q); q.setdefault('dr',(0,None))
        # arrows along the runway line
        al=[]
        for z in P:
            for n in (0,1):
                if z['e'][n]:
                    A,B=(z['l'][1],z['l'][0]) if n==0 else (z['l'][-2],z['l'][-1]); h=math.atan2(B[1]-A[1],B[0]-A[0])
                    for r in R:
                        p,s=xy(q,r[0]),xy(q,r[1]); t=math.atan2(s[1]-p[1],s[0]-p[0]); df=abs((h-t+math.pi/2)%math.pi-math.pi/2)
                        if df<.14 and math.dist(p,s)>5: al.append((abs((B[0]-p[0])*math.sin(t)-(B[1]-p[1])*math.cos(t))*1852/q['S']))
        out.append(dict(fit=fit,how=how,rw=q.get('rw'),e=q.get('e'),a=a,p=i,S=round(q['S'],1),agree=bool(agree),both=bool(js and g),n=q.get('n'),dr=q['dr'],nr=len(R),paths=P,hh=hh,lone=lone,el=el,al=sorted(al)[:3],g=q))
    return out
if __name__=='__main__':
    L=[a for a in sorted(f[3:7] for f in glob.glob('pk/*.pkl')) if a in AD]; R=[q for r in Pool(8).map(one,L,3) for q in r]; pickle.dump(R,open('ext.pkl','wb'))
    print(len(L),collections.Counter(q.get('why','ok') for q in R)); G=[q for q in R if 'why' not in q]; print('fields ok',len({q['a'] for q in G}),'runway drawn in place',sum(q['dr'][0]>0 for q in G),'agree',sum(q['agree'] for q in G))
    print('S',sorted(round(q['S']) for q in G)[::20],'area S',sorted(round(q['S']) for q in R if q.get('why')=='area')[-8:])
    print('paths',sum(len(q['paths']) for q in G),'with arrow',sum(any(z['e']) for q in G for z in q['paths']),'heights',sum(len(q['hh']) for q in G),'fields w/o height',sum(not q['hh'] for q in G),'lone',sum(len(q['lone']) for q in G))
    print('alt-hgt-elev',collections.Counter(round((h[0]-h[1]-q['el'])/50)*50 for q in G for h in q['hh']))
    print('by runway',[(q['a'],q['p'],round(q['S']),round(q['e'],1),q['dr'][0],q['nr'],[round(v) for v in q['al']],len(q['hh'])) for q in G if q['rw']])
    0 and print('neither',[(q['a'],q['p'],q['both'],q['n'],q['nr'],[round(v) for v in q['al']]) for q in G if not q['dr'][0]])
