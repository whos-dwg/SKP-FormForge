"""Silhouette overlap against the maker's photos with cameras solved from the photos alone.
Each model may only slide as a rigid body (at most 15 mm); it is never scaled or reshaped."""
# Usage: photo_match.py [--case DIR] [--out DIR] [name ...]
# Cameras and models are read from the case folder; scores and overlays go to the out folder.
import argparse,json
from pathlib import Path
import numpy as np
from PIL import Image,ImageDraw
root=Path(__file__).resolve().parents[2]
ap=argparse.ArgumentParser();ap.add_argument('names',nargs='*')
ap.add_argument('--case',default=str(root/'outputs/product-6'));ap.add_argument('--out')
args=ap.parse_args();case=Path(args.case);out=Path(args.out or args.case);out.mkdir(parents=True,exist_ok=True)
cam=json.loads((case/'cameras.json').read_text());K=cam['scale'];S=2
def view(c):
    az,el,D,f,cx,cy=c;d=np.array([-np.sin(az)*np.cos(el),np.cos(az)*np.cos(el),-np.sin(el)]);r=np.array([np.cos(az),np.sin(az),0]);return d,r,np.cross(r,d),D,f,cx,cy
def load(p):
    P=[];F=[];n=0
    for q in json.loads(p.read_text(encoding='utf8'))['parts']:
        v=np.array(q['vertices'])+q['position'];P.append(v);F+=[[i+n for i in f] for f in q['faces']];n+=len(v)
    return np.vstack(P),np.array(F)
def mask(P,F,c,shift):
    d,r,u,D,f,cx,cy=view(c);q=(P+shift)/K-(np.array([0,0,400])-d*D);z=q@d
    xy=np.stack([cx+f*(q@r)/z,cy-f*(q@u)/z],1)/S
    im=Image.new('1',(1500//S,1500//S));g=ImageDraw.Draw(im)
    for t in xy[F].reshape(-1,6):g.polygon(t.tolist(),fill=1)
    return np.asarray(im)
photos={}
for k,n in cam['photos'].items():
    a=np.asarray(Image.open(root/n).convert('L').resize((1500//S,1500//S),Image.BOX))
    photos[k]=a<150  # ground shadow is lighter than this
iou=lambda a,b:float((a&b).sum()/(a|b).sum())
res={}
for name in args.names or ['original','final']:
    P,F=load(Path(name) if name.endswith('.json') else case/(name+'.json'));name=Path(name).stem;s=np.zeros(3)
    score=lambda s:np.mean([iou(photos[k],mask(P,F,cam['cameras'][k],s)) for k in photos])
    best=score(s)
    for step in (6,2):
        for i in range(3):
            for sign in (1,-1):
                while True:
                    t=s.copy();t[i]+=sign*step
                    if abs(t[i])>15:break
                    b=score(t)
                    if b<=best:break
                    s,best=t,b
    res[name]={'shift_mm':s.tolist(),'mean':best}
    for k in photos:
        m=mask(P,F,cam['cameras'][k],s);res[name][k]=iou(photos[k],m)
        o=np.full(m.shape+(3,),255,'uint8');o[photos[k]&m]=(70,75,80);o[photos[k]&~m]=(230,70,50);o[~photos[k]&m]=(50,120,230)
        Image.fromarray(o).save(out/f'overlay-{name}-{k}.png')
(out/'photo-match.json').write_text(json.dumps(res,indent=1));print(json.dumps(res,indent=1))
