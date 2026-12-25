"""Exercise actual SKP write and reload against the local SketchUp 2025 C API.

This is an independent native model check. It doesn't exercise UI::HtmlDialog
or the live Ruby host. No existing model files or settings are used.
"""
from pathlib import Path
from ctypes import (c_double, c_void_p, c_size_t, c_int, c_ubyte, c_bool,
                    byref, create_string_buffer, CDLL)
import argparse
import hashlib
import json
import os
import subprocess
import sys
import numpy as np

HERE=Path(__file__).resolve().parent
UI=HERE.parents[1]/'extension/autosad_furniture_studio/ui'
SDK=Path('C:/Program Files/SketchUp/SketchUp 2025/SketchUp')
if not __debug__:
    raise RuntimeError('Test checks require a normal Python run without -O.')
if sys.platform!='win32' or sys.maxsize<=2**32:
    raise RuntimeError('The sample verifier requires 64-bit Python on Windows.')
DLL_SEARCH=os.add_dll_directory(str(SDK))
SU=CDLL(str(SDK/'SketchUpAPI.dll'))
Ref=c_void_p
Point=c_double*3
Matrix=c_double*16
Color=c_ubyte*4
SU.SUInitialize.restype=SU.SUTerminate.restype=SU.SUGetAPIVersion.restype=None
SU.SUGroupToDrawingElement.restype=Ref
EYE_MM = [1530, -2170, 1550]
TARGET_MM = [0, 0, 390]
HEIGHT_MM = 1250

def call(method,*args):
    code=getattr(SU,'SU'+method)(*args)
    if code:
        raise RuntimeError(f"{method} error {code}")

def get(method,*args,kind=Ref):
    val=kind()
    call(method,*args,byref(val))
    return val

def groups(entities):
    n=get('EntitiesGetNumGroups', entities, kind=c_size_t)
    refs=(Ref*n.value)()
    count=get('EntitiesGetGroups', entities,n,refs,kind=c_size_t)
    assert count.value==n.value
    return list(map(Ref,refs))

def group(parent, name, mat=None):
    inst=get('GroupCreate')
    call('EntitiesAddGroup',parent,inst)
    call('GroupSetName',inst,name.encode())
    if mat is not None:
        elem=Ref(SU.SUGroupToDrawingElement(inst))
        call('DrawingElementSetMaterial',elem,mat)
    return inst, get('GroupGetEntities',inst)

def name(inst):
    s=get('StringCreate')
    try:
        call('GroupGetName',inst,byref(s))
        buf=create_string_buffer(1024)
        get('StringGetUTF8',s,c_size_t(len(buf)),buf,kind=c_size_t)
        return buf.value.decode()
    finally:
        call('StringRelease',byref(s))

def material(model,color):
    mat=get('MaterialCreate')
    call('MaterialSetName',mat,('Autosad '+''.join(f'{n:02X}' for n in color)).encode())
    call('MaterialSetColor',mat,byref(Color(*color,255)))
    call('ModelAddMaterials',model,c_size_t(1),byref(mat))
    return mat

def add_mesh(parent,part,mat):
    assert part['kind']=='mesh' and part['rotation']==[0]*3
    inst,entities=group(parent,part['name'],mat)
    position=np.array(part['position'])/25.4
    # No hidden scaling. Each local group is at 1:1 in the sample file.
    transform=Matrix(1,0,0,0,0,1,0,0,0,0,1,0,*position,1)
    call('GroupSetTransform',inst,byref(transform))
    vi=np.asarray(part['vertices'],dtype=np.float64)/25.4
    faceidx=part['faces']
    triangles=vi[np.array(faceidx)]
    normals=np.cross(triangles[:,1]-triangles[:,0],triangles[:,2]-triangles[:,0])
    normals/=np.linalg.norm(normals,axis=1)[:,None]
    edge_normals={}
    for f,normal in zip(faceidx,normals):
        for a,b in zip(f,f[1:]+f[:1]):
            edge_normals.setdefault(tuple(sorted((a,b))),[]).append(normal)
    assert all(len(n)==2 for n in edge_normals.values())
    data=get('GeometryInputCreate')
    call('GeometryInputSetVertices',data,c_size_t(len(vi)),vi.ctypes.data_as(Ref))
    for f in faceidx:
        loop=get('LoopInputCreate')
        for i in f:
            call('LoopInputAddVertexIndex',loop,c_size_t(i))
        for j,(a,b) in enumerate(zip(f,f[1:]+f[:1])):
            dot=np.dot(*edge_normals[tuple(sorted((a,b)))])
            if dot>.5:
                call('LoopInputEdgeSetSmooth',loop,c_size_t(j),c_bool(1))
                call('LoopInputEdgeSetSoft',loop,c_size_t(j),c_bool(1))
                if dot>.99999:
                    call('LoopInputEdgeSetHidden',loop,c_size_t(j),c_bool(1))
        get('GeometryInputAddFace',data,byref(loop),kind=c_size_t)
    call('EntitiesFill',entities,data,c_bool(True))
    call('GeometryInputRelease',byref(data))
    num=get('EntitiesGetNumFaces',entities,kind=c_size_t)
    assert num.value==len(faceidx),(part['name'],num.value,len(faceidx))
    faces=(Ref*num.value)()
    get('EntitiesGetFaces',entities,num,faces,kind=c_size_t)
    for face in faces:
        call('FaceSetFrontMaterial',Ref(face),mat)
        call('FaceSetBackMaterial',Ref(face),mat)
    return num.value

def configure(model,recipe):
    call('ModelSetName',model,recipe['name'].encode())
    options=get('ModelGetOptionsManager',model)
    units=get('OptionsManagerGetOptionsProviderByName',options,b'UnitsOptions')
    value=get('TypedValueCreate')
    for k,n in [(b'LengthFormat',0),(b'LengthUnit',2),(b'LengthPrecision',1)]:
        call('TypedValueSetInt32',value,c_int(n))
        call('OptionsProviderSetValue',units,k,value)
    call('TypedValueRelease',byref(value))
    cam=get('CameraCreate')
    target=np.array(TARGET_MM)/25.4
    eye=np.array(EYE_MM)/25.4
    direction=target-eye
    up=np.cross(np.cross(direction,[0,0,1]),direction)
    up/=np.linalg.norm(up)
    call('CameraSetOrientation',cam,byref(Point(*eye)),byref(Point(*target)),byref(Point(*up)))
    call('CameraSetPerspective',cam,c_bool(False))
    call('CameraSetOrthographicFrustumHeight',cam,c_double(HEIGHT_MM/25.4))
    call('ModelSetCamera',model,byref(cam))

def check_transform(group_instance,position):
    matrix=get('GroupGetTransform',group_instance,kind=Matrix)
    expected=np.eye(4)
    expected[3,:3]=np.array(position)/25.4
    assert np.allclose(np.array(matrix).reshape(4,4), expected, rtol=0, atol=1e-9)

def verify_vertices(faces,part):
    # Compare triangles by geometry, independent of native entity order.
    def key(points):
        return tuple(sorted(tuple(round(mm,6) for mm in vertex) for vertex in points))
    expected=set()
    for f in part['faces']:
        expected.add(key(part['vertices'][j] for j in f))
    assert len(expected)==len(faces)
    seen={}
    for face in faces:
        vertices=(Ref*3)()
        count=get('FaceGetVertices',Ref(face),c_size_t(3),vertices,kind=c_size_t)
        assert count.value==3
        for vertex in vertices:
            if vertex not in seen:
                pos=get('VertexGetPosition', Ref(vertex),kind=Point)
                seen[vertex]=[a*25.4 for a in pos]
        expected.remove(key(seen[vertex] for vertex in vertices))
    assert not expected and len(seen)==len(part['vertices'])
    return len(seen)

def inspect(model,recipe):
    ents=get('ModelGetEntities',model)
    [chair]=groups(ents)
    assert name(chair)==recipe['name']
    check_transform(chair,[0,0,0])
    boxes=c_double*6
    box=get('EntitiesGetBoundingBox',ents,kind=boxes)
    dims=np.array(box).reshape(2,3)*25.4
    size=dims[1]-dims[0]
    assert np.allclose(size,[720,750,790],rtol=0,atol=0.001),size
    assert np.allclose(dims[0],[-360,-375,0],rtol=0,atol=0.001)
    pieces=groups(get('GroupGetEntities',chair))
    parts={p['name']:p for p in recipe['parts']}
    assert len(parts)==len(pieces)==len(recipe['parts'])
    n_faces,n_edges,n_verts,soft=0,0,0,0
    for piece in pieces:
        part=parts.pop(name(piece))
        check_transform(piece,part['position'])
        entities=get('GroupGetEntities',piece)
        n=get('EntitiesGetNumFaces',entities,kind=c_size_t)
        assert n.value==len(part['faces'])
        n_faces+=n.value
        faces=(Ref*n.value)()
        get('EntitiesGetFaces',entities,n,faces,kind=c_size_t)
        n_verts+=verify_vertices(faces,part)
        for f in faces:
            for side in ('Front','Back'):
                m=get('FaceGet'+side+'Material',Ref(f))
                color=get('MaterialGetColor',m,kind=Color)
                assert list(color)==part['color']+[255]
        n=get('EntitiesGetNumEdges',entities,c_bool(False),kind=c_size_t)
        edges=(Ref*n.value)()
        count=get('EntitiesGetEdges',entities,c_bool(False),n,edges,kind=c_size_t)
        assert count.value==n.value and n.value*2==len(part['faces'])*3
        for edge in edges:
            assert get('EdgeGetNumFaces',Ref(edge),kind=c_size_t).value==2
            if get('EdgeGetSoft',Ref(edge),kind=c_bool).value:
                assert get('EdgeGetSmooth',Ref(edge),kind=c_bool).value
                soft+=1
        n_edges+=n.value
    assert not parts and soft>0
    units=get('OptionsManagerGetOptionsProviderByName',get('ModelGetOptionsManager',model),b'UnitsOptions')
    value=get('TypedValueCreate')
    call('OptionsProviderGetValue',units,b'LengthUnit',byref(value))
    assert get('TypedValueGetInt32',value,kind=c_int).value==2
    call('TypedValueRelease',byref(value))
    cam=get('ModelGetCamera',model)
    assert abs(get('CameraGetOrthographicFrustumHeight',cam,kind=c_double).value*25.4-HEIGHT_MM)<0.001
    assert not get('CameraGetPerspective',cam,kind=c_bool).value
    eye,target,up=Point(),Point(),Point()
    call('CameraGetOrientation',cam,byref(eye),byref(target),byref(up))
    assert np.allclose(np.array(eye)*25.4,EYE_MM,rtol=0,atol=0.001)
    assert np.allclose(np.array(target)*25.4,TARGET_MM,rtol=0,atol=0.001)
    assert up[2]>.8
    return {
        'root':name(chair),
        'named_groups':len(pieces),
        'vertices':n_verts,
        'faces':n_faces,
        'two_sided_colors':'pass',
        'colors':len({tuple(p['color']) for p in recipe['parts']}),
        'closed_edges':n_edges,
        'soft_smooth_edges':soft,
        'size_mm':size.round(4).tolist(),
        'group_scale':'1:1',
        'units':'mm',
        'camera':'orthographic',
        'eye_mm':EYE_MM,
        'target_mm':TARGET_MM,
        'frustum_height_mm':HEIGHT_MM,
    }

def write(skp,recipe):
    if skp.exists():
        raise FileExistsError('Choose a fresh SKP destination.')
    model=get('ModelCreate')
    try:
        entities=get('ModelGetEntities',model)
        assert not groups(entities)
        _,root=group(entities,recipe['name'])
        materials={}
        for p in recipe['parts']:
            color=tuple(p['color'])
            if color not in materials:
                materials[color]=material(model,color)
            add_mesh(root,p,materials[color])
        configure(model,recipe)
        pre_save=inspect(model,recipe)
        call('ModelSaveToFile',model,str(skp).encode())
        return pre_save
    finally:
        call('ModelRelease',byref(model))

def verify(skp,recipe):
    model=Ref()
    call('ModelCreateFromFile',byref(model),str(skp).encode())
    try:
        version=[c_int(),c_int(),c_int()]
        call('ModelGetVersion',model,*[byref(n) for n in version])
        return {'model_version':'.'.join(str(n.value) for n in version),'readback':inspect(model,recipe)}
    finally:
        call('ModelRelease',byref(model))

def run(skp,read_only):
    if skp.suffix.lower()!='.skp':
        raise ValueError('An SKP path is required.')
    major,minor=c_size_t(),c_size_t()
    SU.SUGetAPIVersion(byref(major),byref(minor))
    assert major.value==13,'Install SketchUp 2025'
    report={'sdk_version':f'{major.value}.{minor.value}','sample_sha256':hashlib.sha256((UI/'sample.js').read_bytes()).hexdigest()}
    raw=subprocess.check_output(['node','-e',"process.stdout.write(JSON.stringify(require('./sample.js')()))"],cwd=UI)
    recipe=json.loads(raw)
    if read_only:
        report.update(verify(skp,recipe))
    else:
        report['pre_save']=write(skp,recipe)
        # Fully independent Python + native runtime for re-open checks.
        command=[sys.executable, str(Path(__file__).resolve()), str(skp),'--verify']
        checked=json.loads(subprocess.check_output(command,env=dict(os.environ,PYTHONUTF8='1')))
        assert checked['status']=='pass' and checked['sample_sha256']==report['sample_sha256']
        assert checked['readback']==report['pre_save']
        assert checked['skp_sha256']==hashlib.sha256(skp.read_bytes()).hexdigest()
        report.update(checked)
        report['fresh_process_readback']=True
    report['skp_sha256']=hashlib.sha256(skp.read_bytes()).hexdigest()
    report['status']='pass'
    return report

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('skp',type=Path)
    parser.add_argument('--verify',action='store_true',help='Check the existing sample only.')
    parser.add_argument('--report',type=Path,help='Optional new JSON report path.')
    args=parser.parse_args()
    SU.SUInitialize()
    try:
        report=run(args.skp.resolve(),args.verify)
        data=json.dumps(report,ensure_ascii=False,indent=2)
        if args.report:
            with args.report.open('x',encoding='utf8') as f:
                f.write(data+'\n')
        sys.stdout.buffer.write((data+'\n').encode())
    finally:
        SU.SUTerminate()
