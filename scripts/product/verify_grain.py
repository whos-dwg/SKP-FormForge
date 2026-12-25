"""Read actual SketchUp UVs per face corner, including faces with split UVs."""
from pathlib import Path
from ctypes import c_bool,byref
import json,sys
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'native'))
from sample_skp import SU,get,call,Ref,Point,Matrix,groups,c_size_t,name

weave='--weave' in sys.argv
assist=weave or '--assist' in sys.argv
workshop=assist or '--workshop' in sys.argv
poang=workshop or '--poang' in sys.argv
folder=Path(__file__).resolve().parents[2]/('outputs/product-6' if weave else 'outputs/product-5' if assist else 'outputs/product-4' if workshop else 'outputs/product-3' if poang else 'outputs/product-2')
spec={p['name']:p for p in json.loads((folder/'final.json').read_text('utf8'))['parts']}
chart=json.loads((folder/'final-grain.json').read_text('utf8'))
def matrix(g):
    return np.array(get('GroupGetTransform',g,kind=Matrix)).reshape(4,4)
def key(point):
    return tuple(np.rint(point*10000).astype(np.int64))
def verify(model):
    chair,=[g for g in groups(get('ModelGetEntities',model)) if name(g)!='Studio']
    results={}
    for group in groups(get('GroupGetEntities',chair)):
        p=spec[name(group)]
        if (not p.get('finish') if workshop else p['material_group']!='Wood'):
            continue
        world=matrix(group)@matrix(chair)
        xyz=[key(a) for a in np.array(p['vertices'])+p['position']]
        mapping={}
        for indices,uv in zip(p['faces'],chart[p['id']],strict=True):
            keys=[xyz[i] for i in indices]
            mapping[tuple(sorted(keys))]=dict(zip(keys,uv))
        ent=get('GroupGetEntities',group)
        n=get('EntitiesGetNumFaces',ent,kind=c_size_t)
        faces=(Ref*n.value)()
        get('EntitiesGetFaces',ent,n,faces,kind=c_size_t)
        max_error=0
        for face in faces:
            corners=(Ref*3)()
            count=get('FaceGetVertices',Ref(face),c_size_t(3),corners,kind=c_size_t)
            assert count.value==3
            pts=[get('VertexGetPosition',Ref(i),kind=Point) for i in corners]
            w=np.array([[*v,1] for v in pts])@world
            keys=[key(v[:3]*25.4/v[3]) for v in w]
            ref=mapping.pop(tuple(sorted(keys)))
            helper=get('FaceGetUVHelper',Ref(face),c_bool(True),c_bool(True),Ref())
            try:
                for side in ['Front','Back']:
                    for v,k in zip(pts,keys):
                        u,t,q=get('UVHelperGet'+side+'UVQ',helper,byref(v),kind=Point)
                        delta=max(abs(u/q-ref[k][0]),abs(t/q-ref[k][1]))
                        max_error=max(max_error,delta)
            finally:
                call('UVHelperRelease',byref(helper))
        assert not mapping
        results[p['id']]={'faces':n.value,'max_error':max_error}
    return results

if __name__=='__main__':
    if not __debug__:raise ValueError('enable assertions')
    SU.SUInitialize()
    try:
        prefix='Calicut' if weave else 'POAENG' if poang else 'EKENASET'
        for f in ((prefix,) if workshop else (prefix,prefix+'-Studio')):
            model=Ref()
            try:
                call('ModelCreateFromFile',byref(model),str(folder/(f+'.skp')).encode())
                results=verify(model)
                assert len(results)==(2 if weave else 25 if workshop else 13 if poang else 12)
                print(f,sum(v['faces'] for v in results.values()),max(v['max_error'] for v in results.values()))
                assert max(v['max_error'] for v in results.values()) < 1e-6
                (folder/(f+'-uv.json')).write_text(json.dumps(results,indent=2),encoding='utf8')
            finally:
                if model.value:call('ModelRelease',byref(model))
    finally:SU.SUTerminate()
