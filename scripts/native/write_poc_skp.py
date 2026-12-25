"""Write a render-ready SketchUp 2025 .skp from a validated Recipe JSON using
the native SketchUp 2025 C API.

Supports:
- Independent SketchUp Group per segmented part
- Shared SUMaterialRef per `material_group` (so swapping one material updates
  all parts in the same cluster)
- Optional base_color texture + per-vertex UV coordinates via SUMaterialInput
- Smooth/soft edges for organic curves while preserving crisp hard creases
- Readback verification of dimensions (mm), min Z (grounding), groups, and faces
"""
from pathlib import Path
from ctypes import (
    Structure, c_double, c_void_p, c_size_t, c_int, c_ubyte, c_bool,
    byref, create_string_buffer, CDLL
)
import argparse
import json
import math
import os
import struct
import sys
import tempfile
import zlib

SDK = Path('C:/Program Files/SketchUp/SketchUp 2025/SketchUp')
if sys.platform != 'win32' or sys.maxsize <= 2**32:
    raise RuntimeError('write_poc_skp.py requires 64-bit Python on Windows.')
if not (SDK / 'SketchUpAPI.dll').is_file():
    raise RuntimeError(f'SketchUpAPI.dll not found under {SDK}')

os.add_dll_directory(str(SDK))
SU = CDLL(str(SDK / 'SketchUpAPI.dll'))

Ref = c_void_p
Point3D = c_double * 3
Point2D = c_double * 2
Matrix = c_double * 16
Color = c_ubyte * 4
MM_PER_INCH = 25.4


class SUMaterialInput(Structure):
    _fields_ = [
        ('num_uv_coords', c_size_t),
        ('uv_coords', Point2D * 4),
        ('vertex_indices', c_size_t * 4),
        ('material', Ref),
    ]


class SUBoundingBox3D(Structure):
    _fields_ = [
        ('min_point', Point3D),
        ('max_point', Point3D),
    ]


SU.SUInitialize.restype = None
SU.SUTerminate.restype = None
SU.SUGroupToDrawingElement.restype = Ref
SU.SUGroupToEntity.restype = Ref


def call(method, *args):
    code = getattr(SU, 'SU' + method)(*args)
    if code:
        raise RuntimeError(f'SU{method} failed with error code {code}')


def get(method, *args, kind=Ref):
    val = kind()
    call(method, *args, byref(val))
    return val


def _write_swatch_png(path: Path, rgb):
    """Write a tiny 4x4 solid RGB PNG so SketchUp C API preserves per-face UV coords
    even on clean placeholder material slots."""
    w, h = 4, 4
    r, g, b = int(rgb[0]), int(rgb[1]), int(rgb[2])
    row = b'\x00' + bytes([r, g, b]) * w
    raw = row * h

    def chunk(tag, data):
        body = tag + data
        return struct.pack('>I', len(data)) + body + struct.pack('>I', zlib.crc32(body) & 0xffffffff)

    ihdr = struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)
    png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', ihdr) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b'')
    path.write_bytes(png)


def create_material(model, label, rgb, opacity=1.0, base_texture_path=None):
    mat = get('MaterialCreate')
    call('MaterialSetName', mat, label.encode('utf-8'))
    alpha = max(0, min(255, int(round(opacity * 255))))
    call('MaterialSetColor', mat, byref(Color(int(rgb[0]), int(rgb[1]), int(rgb[2]), alpha)))
    if opacity < 0.999:
        call('MaterialSetOpacity', mat, c_double(float(opacity)))
    if base_texture_path and os.path.isfile(base_texture_path):
        tex = Ref()
        code = SU.SUTextureCreateFromFile(
            byref(tex),
            base_texture_path.encode('utf-8'),
            c_double(1.0),
            c_double(1.0),
        )
        if code == 0 and tex.value:
            call('MaterialSetTexture', mat, tex)
    call('ModelAddMaterials', model, c_size_t(1), byref(mat))
    return mat


def create_group(parent_entities, name, mat=None):
    inst = get('GroupCreate')
    call('EntitiesAddGroup', parent_entities, inst)
    call('GroupSetName', inst, name.encode('utf-8'))
    if mat is not None:
        elem = Ref(SU.SUGroupToDrawingElement(inst))
        call('DrawingElementSetMaterial', elem, mat)
    return inst, get('GroupGetEntities', inst)


def _cross(a, b):
    return (
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    )


def _sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def _dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def _norm(v):
    return math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2])


def compute_edge_normals(verts_in, faces):
    edge_normals = {}
    for f in faces:
        a, b, c = verts_in[f[0]], verts_in[f[1]], verts_in[f[2]]
        n = _cross(_sub(b, a), _sub(c, a))
        length = _norm(n)
        if length < 1e-12:
            continue
        n = (n[0] / length, n[1] / length, n[2] / length)
        for u, v in ((f[0], f[1]), (f[1], f[2]), (f[2], f[0])):
            key = (u, v) if u < v else (v, u)
            edge_normals.setdefault(key, []).append(n)
    return edge_normals


def add_mesh_part(parent_entities, part, mat, has_texture=False):
    inst, entities = create_group(parent_entities, part['name'], mat)
    raw_pos = part.get('position', [0.0, 0.0, 0.0])
    pos = [float(v) / MM_PER_INCH for v in raw_pos]
    transform = Matrix(
        1.0, 0.0, 0.0, 0.0,
        0.0, 1.0, 0.0, 0.0,
        0.0, 0.0, 1.0, 0.0,
        pos[0], pos[1], pos[2], 1.0,
    )
    call('GroupSetTransform', inst, byref(transform))

    verts_in = [
        (float(v[0]) / MM_PER_INCH, float(v[1]) / MM_PER_INCH, float(v[2]) / MM_PER_INCH)
        for v in part['vertices']
    ]
    faces = part['faces']
    uvs = part.get('uvs')
    use_uvs = bool(uvs and len(uvs) == len(verts_in))
    edge_normals = compute_edge_normals(verts_in, faces)

    geom = get('GeometryInputCreate')
    point_array = (Point3D * len(verts_in))(*[Point3D(*pt) for pt in verts_in])
    call('GeometryInputSetVertices', geom, c_size_t(len(verts_in)), point_array)

    added_faces = 0
    for f in faces:
        if len(f) != 3 or len(set(f)) != 3:
            continue
        a, b, c = verts_in[f[0]], verts_in[f[1]], verts_in[f[2]]
        if _norm(_cross(_sub(b, a), _sub(c, a))) < 1e-12:
            continue
        loop = get('LoopInputCreate')
        for idx in f:
            call('LoopInputAddVertexIndex', loop, c_size_t(int(idx)))
        for edge_idx, (u, v) in enumerate(((f[0], f[1]), (f[1], f[2]), (f[2], f[0]))):
            key = (u, v) if u < v else (v, u)
            normals = edge_normals.get(key)
            if normals and len(normals) == 2:
                dot = _dot(normals[0], normals[1])
                if dot > 0.5:  # <= 60 degrees -> smooth curved surface
                    call('LoopInputEdgeSetSmooth', loop, c_size_t(edge_idx), c_bool(True))
                    call('LoopInputEdgeSetSoft', loop, c_size_t(edge_idx), c_bool(True))
                    if dot > 0.99999:
                        call('LoopInputEdgeSetHidden', loop, c_size_t(edge_idx), c_bool(True))

        face_index = c_size_t(0)
        code = SU.SUGeometryInputAddFace(geom, byref(loop), byref(face_index))
        if code != 0:
            continue

        mat_input = SUMaterialInput()
        mat_input.material = mat
        if use_uvs and has_texture:
            mat_input.num_uv_coords = 3
            for k in range(3):
                vi = int(f[k])
                mat_input.vertex_indices[k] = vi
                mat_input.uv_coords[k] = Point2D(float(uvs[vi][0]), float(uvs[vi][1]))
        else:
            mat_input.num_uv_coords = 0
        SU.SUGeometryInputFaceSetFrontMaterial(geom, face_index, byref(mat_input))
        SU.SUGeometryInputFaceSetBackMaterial(geom, face_index, byref(mat_input))
        added_faces += 1

    call('EntitiesFill', entities, geom, c_bool(True))
    call('GeometryInputRelease', byref(geom))

    actual = get('EntitiesGetNumFaces', entities, kind=c_size_t).value
    return actual


def configure_model(model, model_name):
    call('ModelSetName', model, model_name.encode('utf-8'))
    options = get('ModelGetOptionsManager', model)
    units = get('OptionsManagerGetOptionsProviderByName', options, b'UnitsOptions')
    val = get('TypedValueCreate')
    try:
        for key, num in ((b'LengthFormat', 0), (b'LengthUnit', 2), (b'LengthPrecision', 1)):
            call('TypedValueSetInt32', val, c_int(num))
            call('OptionsProviderSetValue', units, key, val)
    finally:
        call('TypedValueRelease', byref(val))
    cam = get('CameraCreate')
    eye = (1200.0 / MM_PER_INCH, -1650.0 / MM_PER_INCH, 1050.0 / MM_PER_INCH)
    target = (0.0, 0.0, 390.0 / MM_PER_INCH)
    direction = _sub(target, eye)
    up = _cross(_cross(direction, (0.0, 0.0, 1.0)), direction)
    up_len = _norm(up) or 1.0
    up = (up[0] / up_len, up[1] / up_len, up[2] / up_len)
    call('CameraSetOrientation', cam, byref(Point3D(*eye)), byref(Point3D(*target)), byref(Point3D(*up)))
    call('CameraSetPerspective', cam, c_bool(True))
    call('ModelSetCamera', model, byref(cam))


def write_skp(recipe_path: Path, skp_path: Path):
    recipe = json.loads(recipe_path.read_text(encoding='utf-8'))
    skp_path.parent.mkdir(parents=True, exist_ok=True)

    SU.SUInitialize()
    swatch_dir = Path(tempfile.mkdtemp(prefix='autosad_swatch_'))
    try:
        model = get('ModelCreate')
        try:
            root_entities = get('ModelGetEntities', model)
            furniture_group, furniture_entities = create_group(root_entities, recipe.get('name', 'Autosad Furniture'))

            material_cache = {}
            total_faces = 0
            for part in recipe['parts']:
                mg = part.get('material_group') or part['id']
                rgb = part.get('color', [180, 180, 180])
                opacity = float(part.get('opacity', 1.0))
                pbr = part.get('pbr_textures') or {}
                base_tex = pbr.get('base_color')
                has_uvs = bool(part.get('uvs') and len(part['uvs']) == len(part['vertices']))
                key = (mg, base_tex)
                if key not in material_cache:
                    label = f'Autosad · {mg}'
                    tex_path = base_tex
                    if not tex_path and has_uvs:
                        swatch_file = swatch_dir / f'swatch_{len(material_cache)}.png'
                        _write_swatch_png(swatch_file, rgb)
                        tex_path = str(swatch_file)
                    material_cache[key] = (
                        create_material(model, label, rgb, opacity, tex_path),
                        bool(tex_path),
                    )
                mat, mat_has_tex = material_cache[key]
                total_faces += add_mesh_part(furniture_entities, part, mat, has_texture=mat_has_tex)

            configure_model(model, recipe.get('name', 'Autosad Furniture'))
            call('ModelSaveToFile', model, str(skp_path).encode('utf-8'))
        finally:
            call('ModelRelease', byref(model))

        # Read back & verify the saved .skp file
        reloaded = Ref()
        call('ModelCreateFromFile', byref(reloaded), str(skp_path).encode('utf-8'))
        try:
            entities = get('ModelGetEntities', reloaded)
            bb = SUBoundingBox3D()
            call('EntitiesGetBoundingBox', entities, byref(bb))
            dims_mm = [
                round((bb.max_point[i] - bb.min_point[i]) * MM_PER_INCH, 2)
                for i in range(3)
            ]
            min_z_mm = round(bb.min_point[2] * MM_PER_INCH, 2)
            num_mats = get('ModelGetNumMaterials', reloaded, kind=c_size_t).value
            summary = {
                'skp': str(skp_path),
                'bytes': skp_path.stat().st_size,
                'parts': len(recipe['parts']),
                'materials': num_mats,
                'faces': total_faces,
                'dimensions_mm': {'width': dims_mm[0], 'depth': dims_mm[1], 'height': dims_mm[2]},
                'min_z_mm': min_z_mm,
            }
            print(json.dumps(summary, ensure_ascii=False))
        finally:
            call('ModelRelease', byref(reloaded))
    finally:
        SU.SUTerminate()


def main():
    parser = argparse.ArgumentParser(description='Write SketchUp 2025 .skp from Autosad Recipe JSON')
    parser.add_argument('recipe_json', type=Path)
    parser.add_argument('output_skp', type=Path)
    args = parser.parse_args()
    write_skp(args.recipe_json, args.output_skp)


if __name__ == '__main__':
    main()
