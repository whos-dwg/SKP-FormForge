"""Read an isolated KRYLBO or EKENASET test SKP independently of its embedded recipe."""
from pathlib import Path
from collections import Counter
import json
import sys
import numpy as np
from sample_skp import SU, Point, Matrix, Ref, call, get, groups, name, c_size_t, byref

assist = '--assist' in sys.argv
workshop = assist or '--workshop' in sys.argv
poang = workshop or '--poang' in sys.argv
product = poang or '--product' in sys.argv
studio = '--studio' in sys.argv
frame = product or '--frame' in sys.argv
seat = frame or '--seat' in sys.argv
structure = seat or '--structure' in sys.argv
folder = Path(__file__).resolve().parents[2] / 'outputs' / ('v1.6.0' if frame else 'v1.5.0' if seat else 'v1.4.0' if structure else 'v1.3.0')
source = folder / ('native-01/EKENASET-seat.skp' if seat else 'native-02/EKENASET-650.skp' if structure else 'native-01/KRYLBO-clean.skp')
if frame:
    source = folder / 'native-01/EKENASET-frame.skp'
if product:
    folder = folder.parent / ('product-5' if assist else 'product-4' if workshop else 'product-3' if poang else 'product-2' if '--refined' in sys.argv else 'product-1')
    source = folder / (('POAENG' if poang else 'EKENASET') + ('-Studio.skp' if studio else '.skp'))
recipe = json.loads((folder / ('final.json' if product else 'EKENASET.recipe.json' if structure else 'KRYLBO.recipe.json')).read_text(encoding='utf8'))

def transform(group):
    return np.array(get('GroupGetTransform', group, kind=Matrix)).reshape(4, 4)

def read(part, parent):
    matrix = transform(part) @ parent
    entities = get('GroupGetEntities', part)
    n = get('EntitiesGetNumFaces', entities, kind=c_size_t)
    faces = (Ref*n.value)()
    assert get('EntitiesGetFaces', entities, n, faces, kind=c_size_t).value == n.value
    positions = {}
    triangles = []
    colors = set()
    for face in faces:
        corners = (Ref*3)()
        assert get('FaceGetVertices', Ref(face), c_size_t(3), corners, kind=c_size_t).value == 3
        for index in corners:
            if index not in positions:
                xyz = get('VertexGetPosition', Ref(index), kind=Point)
                point = np.array([*xyz, 1]) @ matrix
                positions[index] = point[:3] * (25.4 / point[3])
        triangles.append([positions[x] for x in corners])
        colors.add(get('FaceGetFrontMaterial', Ref(face)).value)
    assert len(colors) == 1
    return np.array(triangles), colors.pop()

def signature(a):
    return Counter(tuple(sorted(tuple(row) for row in face)) for face in np.rint(a*10000).astype(np.int64))

def check(model):
    roots = groups(get('ModelGetEntities', model))
    assert len(roots)==(2 if product and studio else 1)
    [chair] = [g for g in roots if name(g)!='Studio']
    parts = groups(get('GroupGetEntities', chair))
    expected = {p['name']:p for p in recipe['parts']}
    assert len(parts) == len(expected) == (33 if poang else 15 if structure else 11)
    samples, slots, by_id = [], {}, {}
    for part in parts:
        spec = expected.pop(name(part))
        points, material = read(part, transform(chair))
        assert slots.setdefault(spec['material_group'],material) == material
        assert not any(spec['rotation'])
        reference = (np.array(spec['vertices']) + spec['position'])[np.array(spec['faces'])]
        assert signature(points) == signature(reference), name(part)
        samples.append(points.reshape(-1, 3))
        by_id[spec['id']] = samples[-1]
    assert len(set(slots.values())) == len(slots) == (4 if poang else 3 if product else 2)
    if product:
        kinds=('樺木','炭黑布') if workshop else ('Wood','Upholstery')
        textures = [get('MaterialGetTexture',Ref(slots[k])).value for k in kinds]
        assert all(textures) and len(set(textures))==2
    xyz = np.concatenate(samples)
    # The four feet of this particular fixture are in separate quadrants.
    floors = [float(xyz[(x*xyz[:,0]>0)&(y*xyz[:,1]>0),2].min()) for x in (-1,1) for y in (-1,1)]
    if poang:
        assert max(map(abs,floors))<.025 and max(map(abs,floors[1::2]))<.001
    else:
        assert max(map(abs,floors)) < .001
    if structure:
        assert np.allclose(np.ptp(xyz,axis=0),[680,820,1000] if poang else [650,740,750],rtol=0,atol=.001)
    result = dict(parts=len(parts), slots=len(slots), faces=len(xyz)//3, bounds_mm=np.ptp(xyz,axis=0).tolist(), feet_z_mm=floors)
    if seat:
        floor = xyz[:,2].min()
        dims = np.ptp(by_id['part_02'],axis=0)[:2].tolist()
        dims.extend(float(by_id[k][:,2].max()-floor) for k in ('part_02','part_03' if poang else 'part_05','part_04'))
        expected=[560,500,420,652.93749,653.18899] if workshop else [560,500,420,642.93749,643.18899] if poang else [550,520,440,620,620]
        assert np.allclose(dims,expected,rtol=0,atol=.001)
        result.update(seat_width_depth_height_mm=dims[:3])
        result['frame_tops_left_right_mm' if poang else 'arms_left_right_mm']=dims[3:]
    return result

if __name__ == '__main__':
    if not __debug__:
        raise RuntimeError('Validation requires assertions enabled')
    SU.SUInitialize()
    model=Ref()
    try:
        call('ModelCreateFromFile',byref(model),str(source).encode('utf8'))
        result = check(model)
        print(result)
        source.with_name('studio-readback.json' if product and studio else 'readback.json').write_text(json.dumps(result,indent=2), encoding='utf8')
    finally:
        if model.value:
            call('ModelRelease',byref(model))
        SU.SUTerminate()
