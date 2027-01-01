import circ,pickle,glob,fitz
from multiprocessing import Pool
def go(f):
    d=fitz.open(f); out=[]
    for i in range(min(4,len(d))):
        p=d[i]; D=p.get_drawings(); E=[]
        for x in D:
            r=x['rect']
            E.append(dict(type=x['type'],color=x['color'],fill=x.get('fill'),width=x['width'],dashes=x['dashes'],rect=tuple(r),items=[(it[0],)+tuple(tuple(q) if hasattr(q,'x') else q if isinstance(q,(int,float)) else (q.ul,q.ur,q.ll,q.lr) and tuple((z.x,z.y) for z in (q.ul,q.ur,q.ll,q.lr)) if hasattr(q,'ul') else tuple(q) for q in it[1:]) for it in x['items']],closed=x.get('closePath')))
        out.append((p.rect.height,E,circ.texts(d,p)))
    pickle.dump(out,open('pk/'+f[4:8]+'.pkl','wb'))
if __name__=='__main__': Pool(8).map(go,sorted(glob.glob('vac/*.pdf')),3)
