"""Write a case to SKP with the SketchUp C API (no SketchUp window), then read every face
corner's UV back and compare it with the charts the panel sends to SketchUp.

Usage: python -B scripts/product/rope_skp.py [FOLDER] [--textures DIR] [--name NAME]
FOLDER holds final.json and final-grain.json. The file is NOT produced by the extension:
the plugin recipe attributes are absent."""
from pathlib import Path
from ctypes import c_size_t,c_bool,c_double,byref
import argparse,json,sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'native'))
import write_poc_skp as w
from write_poc_skp import SU,call,get,Ref
from sample_skp import Point,Matrix,groups,name
import numpy as np

root=Path(__file__).resolve().parents[2]
parser=argparse.ArgumentParser()
parser.add_argument('folder',nargs='?',default=str(root/'outputs/product-7/rope'))
parser.add_argument('--textures',default=str(root/'extension/autosad_furniture_studio/ui/finishes'))
parser.add_argument('--name',default='Calicut-capi')
args=parser.parse_args()
folder,textures=Path(args.folder).resolve(),Path(args.textures).resolve()
# Keeps short edges above SketchUp's tolerance; undone by the group transform. At 100 the C API
# drops one sliver of this case's seat cushion, at 10 every face survives.
SCALE=10.0
# Texture size in mm and file, as preview.rb applies them.
def finish_texture(finish):
    if finish.startswith('cord_'):return finish,(8,8)
    kind=finish.split('_')[0]
    return kind,(780,205) if kind in ('birch','walnut','blackash') else (226,226)

def material(model,part):
    finish=part.get('finish')
    mat=get('MaterialCreate')
    label=('FF · ' if finish else 'Autosad · ')+part['material_group']
    call('MaterialSetName',mat,label.encode('utf8'))
    call('MaterialSetColor',mat,byref(w.Color(*part['color'],255)))
    if finish:
        kind,size=finish_texture(finish);png=str(textures/(kind+'.png')).encode('utf8')
        tex=Ref();call('TextureCreateFromFile',byref(tex),png,c_double(1),c_double(1))
        pixels=[c_size_t(),c_size_t()];s,t=c_double(),c_double()
        call('TextureGetDimensions',tex,byref(pixels[0]),byref(pixels[1]),byref(s),byref(t))
        SU.SUTextureRelease(byref(tex));tex=Ref()
        scale=[c_double(mm/w.MM_PER_INCH/n.value) for mm,n in zip(size,pixels)]
        call('TextureCreateFromFile',byref(tex),png,*scale)
        call('MaterialSetTexture',mat,tex)
    call('ModelAddMaterials',model,c_size_t(1),byref(mat))
    return mat

def add(parent,part,mat,chart):
    inst,ent=w.create_group(parent,part['name'],mat)
    k=1/SCALE;x,y,z=(v/w.MM_PER_INCH for v in part['position'])
    call('GroupSetTransform',inst,byref(w.Matrix(k,0,0,0,0,k,0,0,0,0,k,0,x,y,z,1)))
    pts=[tuple(c*SCALE/w.MM_PER_INCH for c in v) for v in part['vertices']]
    normals=w.compute_edge_normals(pts,part['faces'])
    geom=get('GeometryInputCreate')
    call('GeometryInputSetVertices',geom,c_size_t(len(pts)),(w.Point3D*len(pts))(*[w.Point3D(*p) for p in pts]))
    for n,f in enumerate(part['faces']):
        loop=get('LoopInputCreate')
        for i in f:call('LoopInputAddVertexIndex',loop,c_size_t(i))
        for e in range(3):
            a,b=f[e],f[(e+1)%3];pair=normals[(min(a,b),max(a,b))]
            if len(pair)==2 and w._dot(*pair)>.5:
                for m in ('Smooth','Soft'):call('LoopInputEdgeSet'+m,loop,c_size_t(e),c_bool(True))
        face=c_size_t()
        call('GeometryInputAddFace',geom,byref(loop),byref(face))
        inp=w.SUMaterialInput();inp.material=mat
        if chart:
            inp.num_uv_coords=3
            for c in range(3):
                inp.vertex_indices[c]=f[c];inp.uv_coords[c]=w.Point2D(*chart[n][c])
        for side in ('Front','Back'):call(f'GeometryInputFaceSet{side}Material',geom,face,byref(inp))
    call('EntitiesFill',ent,geom,c_bool(True))
    call('GeometryInputRelease',byref(geom))
    count=get('EntitiesGetNumFaces',ent,kind=c_size_t).value
    assert count==len(part['faces']),(part['name'],count,len(part['faces']))

def verify(model,recipe,charts):
    spec={p['name']:p for p in recipe['parts']}
    matrix=lambda g:np.array(get('GroupGetTransform',g,kind=Matrix)).reshape(4,4)
    key=lambda point:tuple(np.rint(point*10000).astype(np.int64))
    chair,=[g for g in groups(get('ModelGetEntities',model))]
    results={}
    for group in groups(get('GroupGetEntities',chair)):
        p=spec[name(group)]
        if not p.get('finish'):continue
        world=matrix(group)@matrix(chair)
        xyz=[key(a) for a in np.array(p['vertices'])+p['position']]
        mapping={}
        for indices,uv in zip(p['faces'],charts[p['id']],strict=True):
            keys=[xyz[i] for i in indices]
            mapping[tuple(sorted(keys))]=dict(zip(keys,uv))
        ent=get('GroupGetEntities',group)
        n=get('EntitiesGetNumFaces',ent,kind=c_size_t)
        faces=(Ref*n.value)()
        get('EntitiesGetFaces',ent,n,faces,kind=c_size_t)
        max_error=0
        for face in faces:
            corners=(Ref*3)()
            assert get('FaceGetVertices',Ref(face),c_size_t(3),corners,kind=c_size_t).value==3
            pts=[get('VertexGetPosition',Ref(i),kind=Point) for i in corners]
            position=np.array([[*v,1] for v in pts])@world
            keys=[key(v[:3]*25.4/v[3]) for v in position]
            ref=mapping.pop(tuple(sorted(keys)))
            helper=get('FaceGetUVHelper',Ref(face),c_bool(True),c_bool(True),Ref())
            try:
                for side in ['Front','Back']:
                    for v,k in zip(pts,keys):
                        u,t,q=get('UVHelperGet'+side+'UVQ',helper,byref(v),kind=Point)
                        max_error=max(max_error,abs(u/q-ref[k][0]),abs(t/q-ref[k][1]))
            finally:
                call('UVHelperRelease',byref(helper))
        assert not mapping
        results[p['id']]={'finish':p['finish'],'faces':n.value,'max_error':max_error}
    assert len(results)==len(charts)
    return results

if __name__=='__main__':
    if not __debug__:raise ValueError('enable assertions')
    out=folder/(args.name+'.skp')
    recipe=json.loads((folder/'final.json').read_text('utf8'))
    charts=json.loads((folder/'final-grain.json').read_text('utf8'))
    SU.SUInitialize();model=Ref()
    try:
        call('ModelCreate',byref(model))
        _,ent=w.create_group(get('ModelGetEntities',model),recipe['name'])
        mats={}
        for p in recipe['parts']:
            key=(p['material_group'],p.get('finish'))
            if key not in mats:mats[key]=material(model,p)
            add(ent,p,mats[key],charts[p['id']] if p.get('finish') else None)
        w.configure_model(model,recipe['name'])
        call('ModelSaveToFile',model,str(out).encode('utf8'))
        call('ModelRelease',byref(model));model=Ref()
        call('ModelCreateFromFile',byref(model),str(out).encode('utf8'))
        results=verify(model,recipe,charts)
    finally:
        if model.value:call('ModelRelease',byref(model))
        SU.SUTerminate()
    worst=max(v['max_error'] for v in results.values())
    (folder/(args.name+'-uv.json')).write_text(json.dumps(results,indent=2),encoding='utf8')
    print(out,out.stat().st_size,'faces',sum(v['faces'] for v in results.values()),'max UV error',worst)
    assert worst<1e-6
