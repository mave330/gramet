import pickle,json,math,re,collections
from circ import AD,ll,xy,dlen
R=[q for q in pickle.load(open('ext.pkl','rb')) if 'why' not in q]
EYE={'LFIP'}   # looked at: the runway is in place, the final is drawn beside it
def good(q): return q['a'] in EYE or q['how'] in('runway','approaches') or q['fit'][0]*2<=sum(any(z['e']) for z in q['paths'] if z['k']=='A') and (q['fit'][1] is None or q['fit'][1]<130) and (q['dr'][0]>0 or (q['al'] and q['al'][0]<=60) or (q['agree'] and q['n'] and sum(q['n'])>=4))
def dp(l,e):
    if len(l)<3: return l
    a,b=l[0],l[-1]; L=math.dist(a,b); d=[(abs((p[0]-a[0])*(b[1]-a[1])-(p[1]-a[1])*(b[0]-a[0]))/L if L>.01 else math.dist(p,a)) for p in l[1:-1]]; m=max(d)
    if m<e: return [a,b]
    i=d.index(m)+1; return dp(l[:i+1],e)[:-1]+dp(l[i:],e)
F=collections.defaultdict(list); bad=[]
for q in R: (F[q['a']] if good(q) else bad).append(q)
print('rejected',[(q['a'],q['p']) for q in bad]); print('two pages',[(a,[(q['p'],q['S'],len(q['paths']),len(q['hh']),q['dr'][0]) for q in v]) for a,v in F.items() if len(v)>1])
def style(d): n=[float(v) for v in re.findall(r'[\d.]+',d)]; return 0 if not n else 1 if len(n)==2 else 2
FIX={('LFGQ',1500,500):'M',('LFNJ',3400,650):'A'}   # read by eye
out={};st=collections.Counter()
import pickle as pk
for a,v in sorted(F.items()):
    P=[];N=[]
    for q in v:
        g=q['g']; m=1852/g['S']; boxes=[]
        D=pk.load(open(f'pk/{a}.pkl','rb'))[q['p']][1]
        for x in D:
            b=x['rect']
            if x['type']!='f' and 35<b[2]-b[0]<220 and 9<b[3]-b[1]<75 and all(it[0] in('re','l','qu') for it in x['items']) and len(x['items']) in (1,4,5): boxes.append(b)
        for z in q['paths']:
            l=z['l']
            if any(all(b[0]-1<p[0]<b[2]+1 and b[1]-1<p[1]<b[3]+1 for p in l) for b in boxes) and not any(z['e']): st['legend']+=1; continue
            if dlen(l)*m<120 and not any(z['e']): st['short']+=1; continue
            bx=max(max(p[i] for p in l)-min(p[i] for p in l) for i in (0,1))
            if dlen(l)>2.2*bx and bx<16 and not any(z['e']): st['zigzag']+=1; continue
            w=[[round(c,5) for c in ll(g,p)] for p in dp(l,.25)]
            if any(o[0]==('D' if z['k']=='U' else z['k']) and all(min(math.hypot((p[0]-s[0])*.7,p[1]-s[1]) for s in o[3])*111000<70 for p in (w[0],w[-1],w[len(w)//2])) and abs(len(o[3])-len(w))<4 for o in P if o[4]!=q['p']): st['dup']+=1; continue
            P.append(['D' if z['k']=='U' else z['k'],z['sd'],z['e'][0]+2*z['e'][1],w,q['p']])
        for h in q['hh']:
            if h[0]%10 or h[1]%10 or h[1]<250: st['obstacle']+=1; continue
            if any(o is not h and o[3]==h[3] and o[:2]!=h[:2] and math.dist(o[2],h[2])<2 for o in q['hh'][q['hh'].index(h)+1:]): st['covered']+=1; continue      # an old altitude left under the new one
            k=h[3]; n=h[5][0] if h[5] else None
            if k=='A' and n: k={('M',1):'M',('A',1):'G',('A',2):'S'}.get(n[1:],'A')
            k=FIX.get((a,h[0],h[1]),k); h=(h[0],h[1],h[2],k)
            p=[round(c,5) for c in ll(g,h[2])]
            if any(o[:3]==[h[3],h[0],h[1]] and math.hypot((p[0]-o[3][0])*.7,p[1]-o[3][1])*111000<250 for o in N): st['dup h']+=1; continue
            N.append([h[3],h[0],h[1],p])
    if P: out[a]=dict(p=[z[:4] for z in P],h=N)
json.dump(out,open('circuits.json','w'),separators=(',',':'))
import gzip; b=open('circuits.json','rb').read(); print(len(out),'fields',sum(len(v['p']) for v in out.values()),'lines',sum(len(v['h']) for v in out.values()),'heights',st,len(b),len(gzip.compress(b)))
print('no height',sum(not v['h'] for v in out.values()),'kinds',collections.Counter((z[0],z[1]) for v in out.values() for z in v['p'])); print('LFAV' in out,out['LFAV']['h'])
