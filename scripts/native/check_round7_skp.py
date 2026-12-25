"""C API readback of the two SKPs the extension saved: geometry, slots, textures and every face UV."""
from pathlib import Path
from ctypes import c_size_t,c_bool,byref
import json,sys
sys.path.insert(0,str(Path(__file__).resolve().parent))
import numpy as np
from sample_skp import SU,Ref,Point,call,get,groups,name,Matrix
out=Path(__file__).resolve().parents[2]/'outputs/product-7/final'
for case in ('Calicut','Morton'):
    recipe=json.loads((out/case/'final.json').read_text('utf8'));charts=json.loads((out/case/'final-grain.json').read_text('utf8'))
    SU.SUInitialize();model=Ref()
    try:
        call('ModelCreateFromFile',byref(model),str((out/'native'/case/'result.skp').resolve()).encode('utf8'))
        matrix=lambda g:np.array(get('GroupGetTransform',g,kind=Matrix)).reshape(4,4)
        chair,=groups(get('ModelGetEntities',model))
        spec={p['name']:p for p in recipe['parts']};faces_total=0;worst=0;allpts=[];slots={};textured=0;lost=0
        for group in groups(get('GroupGetEntities',chair)):
            p=spec.pop(name(group));world=matrix(group)@matrix(chair)
            xyz=np.array(p['vertices'])+p['position']
            mapping={tuple(sorted(f)):dict(zip(f,uv)) for f,uv in zip(p['faces'],charts[p['id']])} if p.get('finish') else None
            ent=get('GroupGetEntities',group);n=get('EntitiesGetNumFaces',ent,kind=c_size_t)
            faces=(Ref*n.value)();get('EntitiesGetFaces',ent,n,faces,kind=c_size_t)
            faces_total+=n.value;lost+=len(p['faces'])-n.value
            for face in faces:
                corners=(Ref*3)();assert get('FaceGetVertices',Ref(face),c_size_t(3),corners,kind=c_size_t).value==3
                pts=[get('VertexGetPosition',Ref(i),kind=Point) for i in corners]
                pos=np.array([[*v,1] for v in pts])@world;mm=pos[:,:3]*25.4/pos[:,3:];allpts.extend(mm)
                mat=get('FaceGetFrontMaterial',Ref(face));slots.setdefault(p['material_group'],mat.value);assert slots[p['material_group']]==mat.value
                if mapping is None:continue
                near=[int(np.argmin(((xyz-v)**2).sum(1))) for v in mm];assert max(np.linalg.norm(xyz[i]-v) for i,v in zip(near,mm))<.01
                keys=near;ref=mapping[tuple(sorted(keys))]
                helper=get('FaceGetUVHelper',Ref(face),c_bool(True),c_bool(True),Ref());textured+=1
                for side in ('Front','Back'):
                    for v,k in zip(pts,keys):
                        u,t,q=get('UVHelperGet'+side+'UVQ',helper,byref(v),kind=Point)
                        worst=max(worst,abs(u/q-ref[k][0]),abs(t/q-ref[k][1]))
                call('UVHelperRelease',byref(helper))
        assert not spec
        size=np.ptp(np.array(allpts),axis=0)
        result=dict(parts=len(recipe['parts']),faces=faces_total,lost_faces=lost,textured_faces=textured,max_uv_error=worst,
                    bounds_mm=size.round(4).tolist(),min_z_mm=round(float(np.array(allpts)[:,2].min()),5),slots=sorted(slots),separate_slots=len(set(slots.values()))==len(slots))
        print(case,result);(out/'native'/case/'readback.json').write_text(json.dumps(result,indent=1,ensure_ascii=False),encoding='utf8')
        call('ModelRelease',byref(model));model=Ref()
    finally:
        if model.value:call('ModelRelease',byref(model))
        SU.SUTerminate()
