"""Read the rebuilt Calicut SKP through the C API, independently of its embedded recipe."""
from pathlib import Path
from ctypes import c_size_t,byref
import json
import numpy as np
from sample_skp import SU,Ref,call,get,groups,name
from check_cleanup_skp import read,transform,signature

folder=Path(__file__).resolve().parents[2]/'outputs/product-6'
recipe=json.loads((folder/'final.json').read_text(encoding='utf8'))

def check(model):
    [chair]=groups(get('ModelGetEntities',model))
    parts=groups(get('GroupGetEntities',chair));expected={p['name']:p for p in recipe['parts']}
    assert len(parts)==len(expected)==len(recipe['parts'])
    slots={};pts={};faces=0
    for part in parts:
        spec=expected.pop(name(part));points,material=read(part,transform(chair))
        assert slots.setdefault(spec['material_group'],material)==material
        want=(np.array(spec['vertices'])+spec['position'])[np.array(spec['faces'])]
        assert signature(points)==signature(want),name(part)
        pts[spec['id']]=points.reshape(-1,3);faces+=len(points)
    assert len(set(slots.values()))==len(slots)==4
    assert get('MaterialGetTexture',Ref(slots['炭黑布'])).value
    xyz=np.concatenate(list(pts.values()));size=np.ptp(xyz,axis=0)
    assert np.allclose(size,[698.5,660.4,850.9],rtol=0,atol=.001)
    feet=[float(xyz[(x*xyz[:,0]>0)&(y*xyz[:,1]>0),2].min()) for x in (-1,1) for y in (-1,1)]
    assert max(map(abs,feet))<.001
    seat=pts['soft_seat']
    return dict(parts=len(parts),slots=sorted(slots),faces=faces,bounds_mm=size.tolist(),feet_z_mm=feet,
                seat_mm=[*np.ptp(seat,axis=0)[:2].tolist(),float(seat[:,2].max())])

if __name__=='__main__':
    SU.SUInitialize();model=Ref()
    try:
        call('ModelCreateFromFile',byref(model),str(folder/'Calicut.skp').encode('utf8'))
        result=check(model);print(result)
        (folder/'readback.json').write_text(json.dumps(result,indent=2,ensure_ascii=False),encoding='utf8')
    finally:
        if model.value:call('ModelRelease',byref(model))
        SU.SUTerminate()
