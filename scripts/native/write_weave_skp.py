"""Write Calicut-capi.skp with the SketchUp C API when no SketchUp window may be started.

Same geometry, slots, softened edges and per-corner fabric UVs as the extension's
candidate, but NOT produced by the extension: the plugin recipe attributes are absent.
"""
from pathlib import Path
from ctypes import c_size_t,c_bool,c_double,byref
import json,sys
import write_poc_skp as w
from write_poc_skp import SU,call,get,Ref

root=Path(__file__).resolve().parents[2]
folder=root/'outputs/product-6'
SCALE=100.0  # keeps short edges above SketchUp's tolerance; undone by the group transform
TILE=226.0/w.MM_PER_INCH

def material(model,part):
    kind=(part.get('finish') or '').split('_')[0]
    mat=get('MaterialCreate')
    call('MaterialSetName',mat,(('FF · ' if kind else 'Autosad · ')+part['material_group']).encode('utf8'))
    call('MaterialSetColor',mat,byref(w.Color(*part['color'],255)))
    if kind:
        tex=Ref();png=root/f'extension/autosad_furniture_studio/ui/finishes/{kind}.png'
        call('TextureCreateFromFile',byref(tex),str(png).encode('utf8'),c_double(1),c_double(1))
        size=[c_size_t(),c_size_t()];s,t=c_double(),c_double()
        call('TextureGetDimensions',tex,byref(size[0]),byref(size[1]),byref(s),byref(t))
        SU.SUTextureRelease(byref(tex));tex=Ref()
        call('TextureCreateFromFile',byref(tex),str(png).encode('utf8'),c_double(TILE/size[0].value),c_double(TILE/size[1].value))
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
            dot=w._dot(*pair) if len(pair)==2 else 0
            if dot>.5:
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

if __name__=='__main__':
    out=folder/'Calicut-capi.skp'
    if out.exists() and '--force' not in sys.argv:raise SystemExit(f'{out} exists; use --force')
    recipe=json.loads((folder/'final.json').read_text('utf8'))
    charts=json.loads((folder/'final-grain.json').read_text('utf8'))
    SU.SUInitialize();model=Ref()
    try:
        call('ModelCreate',byref(model))
        _,ent=w.create_group(get('ModelGetEntities',model),recipe['name'])
        mats={}
        for p in recipe['parts']:
            g=p['material_group']
            if g not in mats:mats[g]=material(model,p)
            add(ent,p,mats[g],charts[p['id']] if p.get('finish') else None)
        w.configure_model(model,recipe['name'])
        call('ModelSaveToFile',model,str(out).encode('utf8'))
    finally:
        if model.value:call('ModelRelease',byref(model))
        SU.SUTerminate()
    print(out,out.stat().st_size)
