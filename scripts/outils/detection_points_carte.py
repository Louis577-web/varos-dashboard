"""Outil de l'étape 2 : détection automatique des pastilles de station sur la carte réseau.

Prérequis : rendre la carte en PNG 100 dpi, par exemple
    pdftoppm -png -r 100 "Carte réseau.pdf" /tmp/work/img/c100
Principe : pour chaque couleur de ligne, on isole le trait (distance de couleur < 45),
on bouche les trous ; les « trous » ronds de 40 à 300 px sont les pastilles blanches.
Les cercles « C » (correspondance) et les losanges du busway sont traités à part.
Les pastilles sont ensuite ordonnées par distance géodésique le long du trait depuis
le terminus de départ (skimage.graph.MCP_Geometric).
Sortie brute : /tmp/work/ordered.json, nettoyée à la main -> data/processed/positions_carte_ordre.json
(chemins de travail à adapter).
"""
import numpy as np, json
from PIL import Image
from scipy import ndimage as ndi
from skimage.graph import MCP_Geometric
im=np.array(Image.open('/tmp/work/img/c100-1.png').convert('RGB')).astype(int)
H,W,_=im.shape
cols={'T1':(225,127,46),'T2':(232,226,52),'T3':(159,81,114),'T4':(100,148,190),'BW1':(48,112,48),'BW2':(112,184,88),'C':(40,48,120)}
def mask(c,t=45): return np.sqrt(((im-np.array(c))**2).sum(2))<t
# markers
markers=[]
for k,c in cols.items():
    m=ndi.binary_closing(mask(c),iterations=1)
    holes=ndi.binary_fill_holes(m)&~m
    lab,n=ndi.label(holes)
    for i,sl in enumerate(ndi.find_objects(lab)):
        h=sl[0].stop-sl[0].start; w=sl[1].stop-sl[1].start
        area=(lab[sl]==i+1).sum()
        if area<40 or area>300 or not (0.7<h/w<1.4): continue
        fill=area/(h*w)
        if k in ('T1','T2','T3','T4') and fill<0.65: continue
        if k in ('BW1','BW2') and fill<0.4: continue
        markers.append(dict(y=(sl[0].start+sl[0].stop)/2,x=(sl[1].start+sl[1].stop)/2,src=k,area=int(area)))
# drop letter clusters
pts=np.array([[m['y'],m['x']] for m in markers])
keep=[]
for i,m in enumerate(markers):
    d=np.hypot(*(pts-pts[i]).T)
    if (d<28).sum()-1<2: keep.append(m)
markers=keep
print('markers',len(markers))
term={'T1':((1160,3392),(1856,1236)),'T2':((1072,1206),(780,3152)),'T3':((894,1964),(1684,2822)),
      'T4':((1100,1786),(1394,3142)),'BW1':((1852,2734),(1750,1256)),'BW2':((1318,1534),(2100,210))}
out={}
for L in term:
    m0=mask(cols[L])
    for mk in markers:
        y,x=int(mk['y']),int(mk['x'])
        mk.setdefault('near',{})[L]=int(m0[max(0,y-14):y+15,max(0,x-14):x+15].sum())
yy,xx=np.mgrid[0:H,0:W]
for L,(s,e) in term.items():
    m=mask(cols[L])
    m=ndi.binary_fill_holes(ndi.binary_closing(m,iterations=2))
    for mk in markers:
        if mk['near'][L]>15:
            y,x=int(mk['y']),int(mk['x'])
            r=24 if mk['src']=='C' else 12
            m[max(0,y-r):y+r+1,max(0,x-r):x+r+1]=True
    m=ndi.binary_dilation(m,iterations=18 if L.startswith('BW') else 9)
    cost=np.where(m,1.0,np.inf)
    mcp=MCP_Geometric(cost)
    # snap start to mask
    cm=[mk for mk in markers if mk['near'][L]>15]; mk0=min(cm,key=lambda q:(q['y']-s[0])**2+(q['x']-s[1])**2); st=(int(mk0['y']),int(mk0['x'])); print(L,'start',st)
    dist,_=mcp.find_costs([st])
    cand=[]
    for mk in markers:
        if mk['y']>2300: continue
        sc={k:v-(25 if k=='T4' else 0) for k,v in mk['near'].items()}
        best=max(sc,key=sc.get)
        ok = (mk['src']==L and not L.startswith('BW')) or (mk['src']=='C' and best==L and sc[L]>=15) or (L.startswith('BW') and mk['src'] in('BW1','BW2') and ((mk['near']['BW2']>15)==(L=='BW2')))
        if ok:
            y,x=int(mk['y']),int(mk['x'])
            d=dist[y,x]
            if not np.isfinite(d): print('  unreach',L,mk['x'],mk['y'],mk['src'])
            if np.isfinite(d): cand.append((float(d),mk['x'],mk['y'],mk['src']))
    cand.sort()
    np.save(f'/tmp/work/reach_{L}.npy',np.isfinite(dist)[::4,::4])
    out[L]=cand
    print(L,len(cand))
json.dump(markers,open('/tmp/work/markers.json','w'))
json.dump(out,open('/tmp/work/ordered.json','w'))
# debug
for L in term:
    print(L,'near>15:',sum(1 for mk in markers if mk['near'][L]>15))
