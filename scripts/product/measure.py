"""Measure occupied silhouettes. Do not retouch photos, change viewpoint or fit axes separately."""
from pathlib import Path
from PIL import Image
import numpy as np
import json,sys

workshop='--workshop' in sys.argv
poang=workshop or '--poang' in sys.argv
folder=Path(__file__).resolve().parents[2]/'outputs'/('product-4' if workshop else 'product-3' if poang else 'product-2')
def load(p):
    with Image.open(p) as im:
        return np.asarray(im.convert('RGB'))

def normalized(mask):
    y,x=np.nonzero(mask)
    h,w=np.ptp(y)+1,np.ptp(x)+1
    step=h/900
    xx=np.rint((np.arange(1200)-599.5)*step+(x.max()+x.min())/2).astype(int)
    yy=np.rint((np.arange(900)-449.5)*step+(y.max()+y.min())/2).astype(int)
    outside=(xx<0)|(xx>=mask.shape[1])
    sampled=mask[yy.clip(0,mask.shape[0]-1)[:,None],xx.clip(0,mask.shape[1]-1)]
    sampled[:,outside]=False
    return sampled, float(w/h)

source=load(folder.parent/('v1.7.0-blind/poaeng/0.jpg' if poang else 'v1.3.0-blind/ekenaeset/0.jpg')).min(axis=2)<225
cache=folder.parents[1]/'work/ff-render'
cache.mkdir(exist_ok=True,parents=True)
source.astype('uint8').tofile(cache/('poang.bin' if poang else 'ref.bin'))
ref,ratio=normalized(source)
results={'reference_aspect':ratio}
for k in (['final'] if workshop else (['original'] if poang else [])+['before','sized','wood','final']):
    raw=load(folder/(k+'-mask.png'))[:,:,0]>=128
    if k=='sized':
        fixed=raw
    if not workshop and k in ('wood','final'):
        assert np.array_equal(raw,fixed)
    m,aspect=normalized(raw)
    results[k]={'iou':float((ref&m).sum()/(ref|m).sum()),'aspect':aspect}
if not poang and (folder/'reference-mask.png').exists():
    calibrated=load(folder/'reference-mask.png')[:,:,0]>=128
    source=np.pad(source,50)
    assert not calibrated[[0,-1]].any() and not calibrated[:,[0,-1]].any()
    results['calibrated']=float((source&calibrated).sum()/(source|calibrated).sum())
print(results)
(folder/'silhouette.json').write_text(json.dumps(results,indent=2),encoding='utf8')
