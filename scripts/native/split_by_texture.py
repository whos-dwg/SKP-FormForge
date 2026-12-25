"""Texture-guided, crease-aware material splitter for high-detail textured GLB/Recipe meshes.

Given a high-detail Recipe JSON with `uvs` and `pbr_textures.base_color`:
1. Samples each triangle's true baseColor texture RGB at its UV coordinates.
2. Clusters triangles into K true material groups (e.g. Wood vs. Leather) via deterministic K-means++.
3. Applies dihedral-angle-weighted neighborhood smoothing (preserving sharp creases as
   clean material boundaries) and removes tiny speckle islands.
4. Emits clean per-material (or per-connected-component) Recipe JSONs with preserved
   Smart UVs, representative RGB swatches, and optional PBR base_color texture.
"""
from pathlib import Path
import argparse
import json
import math
import os
import subprocess
import tempfile


def load_image_rgb(image_path: Path):
    """Load PNG/JPEG/WebP into (width, height, bytes_rgb) using Pillow if present,
    or Windows System.Drawing.Bitmap fallback (zero pip dependencies)."""
    try:
        from PIL import Image
        im = Image.open(image_path).convert('RGB')
        return im.width, im.height, im.tobytes()
    except Exception:
        pass

    with tempfile.NamedTemporaryFile(suffix='.rgb', delete=False) as tmp:
        raw_out = Path(tmp.name)
    try:
        ps = (
            "Add-Type -AssemblyName System.Drawing; "
            f"$bmp = New-Object System.Drawing.Bitmap('{str(image_path).replace(chr(39), chr(39)*2)}'); "
            "$w = $bmp.Width; $h = $bmp.Height; "
            "$rect = New-Object System.Drawing.Rectangle(0, 0, $w, $h); "
            "$data = $bmp.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb); "
            "$stride = [Math]::Abs($data.Stride); "
            "$buf = New-Object byte[] ($stride * $h); "
            "[System.Runtime.InteropServices.Marshal]::Copy($data.Scan0, $buf, 0, $buf.Length); "
            "$bmp.UnlockBits($data); $bmp.Dispose(); "
            "$out = New-Object byte[] ($w * $h * 3); "
            "for ($y = 0; $y -lt $h; $y++) { "
            "  $rowOff = $y * $stride; $dstOff = $y * $w * 3; "
            "  for ($x = 0; $x -lt $w; $x++) { "
            "    $out[$dstOff + $x*3] = $buf[$rowOff + $x*3 + 2]; "
            "    $out[$dstOff + $x*3 + 1] = $buf[$rowOff + $x*3 + 1]; "
            "    $out[$dstOff + $x*3 + 2] = $buf[$rowOff + $x*3]; "
            "  } "
            "} "
            f"[System.IO.File]::WriteAllBytes('{str(raw_out).replace(chr(39), chr(39)*2)}', $out); "
            "Write-Output \"$w,$h\""
        )
        res = subprocess.run(
            ['powershell', '-NoProfile', '-Command', ps],
            capture_output=True, text=True, check=True
        )
        line = res.stdout.strip().splitlines()[-1]
        w, h = map(int, line.split(','))
        data = raw_out.read_bytes()
        return w, h, data
    finally:
        if raw_out.exists():
            raw_out.unlink()


def rgb_to_features(r, g, b):
    """Chroma/saturation-dominant features so shadowed warm wood (high saturation, R>G>B)
    separates cleanly from achromatic dark leather/metal (near-zero saturation),
    instead of confusing wood shadows with black leather."""
    rf, gf, bf = r / 255.0, g / 255.0, b / 255.0
    mx = max(rf, gf, bf)
    mn = min(rf, gf, bf)
    sat = (mx - mn) / (mx + 0.04)  # shadow-invariant saturation!
    lum = 0.299 * rf + 0.587 * gf + 0.114 * bf
    warmth = (rf - bf) / (mx + 0.06)  # warm brown/wood vs neutral black/gray
    return (sat * 2.6, warmth * 2.2, lum * 0.45)


def feat_dist_sq(a, b):
    return (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2


def kmeans_pp(features, k, iters=20):
    n = len(features)
    if k <= 1 or n <= k:
        return [0] * n
    # Deterministic seed: darkest point first, then farthest-point seeding
    centers = [min(features, key=lambda f: f[0])]
    while len(centers) < k:
        best_pt = max(features, key=lambda f: min(feat_dist_sq(f, c) for c in centers))
        centers.append(best_pt)

    labels = [0] * n
    for _ in range(iters):
        changed = 0
        sums = [[0.0, 0.0, 0.0] for _ in range(k)]
        counts = [0] * k
        for i, f in enumerate(features):
            best_c = min(range(k), key=lambda c: feat_dist_sq(f, centers[c]))
            if labels[i] != best_c:
                labels[i] = best_c
                changed += 1
            s = sums[best_c]
            s[0] += f[0]; s[1] += f[1]; s[2] += f[2]
            counts[best_c] += 1
        for c in range(k):
            if counts[c] > 0:
                centers[c] = (sums[c][0] / counts[c], sums[c][1] / counts[c], sums[c][2] / counts[c])
        if changed == 0:
            break
    return labels


def _cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def _sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def _norm(v):
    return math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2])


def _dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def build_face_adjacency(verts, faces):
    normals = []
    edge_to_faces = {}
    for fi, f in enumerate(faces):
        a, b, c = verts[f[0]], verts[f[1]], verts[f[2]]
        n = _cross(_sub(b, a), _sub(c, a))
        l = _norm(n) or 1.0
        normals.append((n[0] / l, n[1] / l, n[2] / l))
        for u, v in ((f[0], f[1]), (f[1], f[2]), (f[2], f[0])):
            key = (u, v) if u < v else (v, u)
            edge_to_faces.setdefault(key, []).append(fi)

    adj = [[] for _ in range(len(faces))]
    for flist in edge_to_faces.values():
        if len(flist) == 2:
            f0, f1 = flist
            d = _dot(normals[f0], normals[f1])
            # Smooth continuous surfaces get high weight; sharp creases (<60 deg -> dot<0.5) get tiny weight
            if d > 0.80:
                w = 3.5
            elif d > 0.50:
                w = 1.5
            else:
                w = 0.15
            adj[f0].append((f1, w))
            adj[f1].append((f0, w))
    return adj


def smooth_labels(labels, adj, k, passes=6):
    cur = list(labels)
    for _ in range(passes):
        nxt = list(cur)
        for fi, neighbors in enumerate(adj):
            if not neighbors:
                continue
            scores = [0.0] * k
            scores[cur[fi]] += 1.0
            for nb, w in neighbors:
                scores[cur[nb]] += w
            nxt[fi] = max(range(k), key=lambda c: scores[c])
        cur = nxt
    return cur


def absorb_small_islands(labels, adj, min_faces):
    n = len(labels)
    visited = [False] * n
    cur = list(labels)
    for start in range(n):
        if visited[start]:
            continue
        lbl = cur[start]
        stack = [start]
        visited[start] = True
        comp = []
        border_counts = {}
        while stack:
            u = stack.pop()
            comp.append(u)
            for nb, w in adj[u]:
                if cur[nb] == lbl:
                    if not visited[nb]:
                        visited[nb] = True
                        stack.append(nb)
                else:
                    border_counts[cur[nb]] = border_counts.get(cur[nb], 0.0) + w
        if len(comp) < min_faces and border_counts:
            new_lbl = max(border_counts.items(), key=lambda kv: kv[1])[0]
            for u in comp:
                cur[u] = new_lbl
    return cur


def split_recipe_by_texture(recipe_path: Path, output_pbr_json: Path, output_clean_json: Path, clusters: int = 2):
    recipe = json.loads(recipe_path.read_text(encoding='utf-8'))
    # Merge all textured parts (typically 1 part from Tripo detailed PBR) into world space
    verts = []
    uvs = []
    faces = []
    base_tex = None
    pbr_textures = None
    for part in recipe['parts']:
        pos = part.get('position', [0.0, 0.0, 0.0])
        offset = len(verts)
        for v in part['vertices']:
            verts.append([v[0] + pos[0], v[1] + pos[1], v[2] + pos[2]])
        part_uvs = part.get('uvs') or [[0.0, 0.0]] * len(part['vertices'])
        uvs.extend(part_uvs)
        for f in part['faces']:
            faces.append([f[0] + offset, f[1] + offset, f[2] + offset])
        pt = part.get('pbr_textures') or {}
        if pt.get('base_color') and not base_tex:
            base_tex = Path(pt['base_color'])
            pbr_textures = pt

    if not base_tex or not base_tex.is_file():
        raise RuntimeError('Recipe does not have a valid pbr_textures.base_color image for texture-guided split.')

    img_w, img_h, img_rgb = load_image_rgb(base_tex)

    def sample_uv(u, v):
        # GlbParser flipped V to SketchUp bottom-left; convert back to image top-left
        u_wrap = u - math.floor(u)
        v_img = 1.0 - (v - math.floor(v))
        px = min(img_w - 1, max(0, int(round(u_wrap * (img_w - 1)))))
        py = min(img_h - 1, max(0, int(round(v_img * (img_h - 1)))))
        idx = (py * img_w + px) * 3
        return img_rgb[idx], img_rgb[idx + 1], img_rgb[idx + 2]

    face_rgbs = []
    features = []
    for a, b, c in faces:
        ua, va = uvs[a]; ub, vb = uvs[b]; uc, vc = uvs[c]
        ucen = (ua + ub + uc) / 3.0
        vcen = (va + vb + vc) / 3.0
        r, g, bl = sample_uv(ucen, vcen)
        face_rgbs.append((r, g, bl))
        features.append(rgb_to_features(r, g, bl))

    labels = kmeans_pp(features, clusters)
    adj = build_face_adjacency(verts, faces)
    labels = smooth_labels(labels, adj, clusters, passes=6)
    min_island = max(40, int(len(faces) * 0.008))
    labels = absorb_small_islands(labels, adj, min_island)

    # Compute mean RGB per material cluster
    cluster_rgb_sum = [[0, 0, 0, 0] for _ in range(clusters)]
    for fi, lbl in enumerate(labels):
        r, g, b = face_rgbs[fi]
        s = cluster_rgb_sum[lbl]
        s[0] += r; s[1] += g; s[2] += b; s[3] += 1

    cluster_colors = []
    for lbl in range(clusters):
        s = cluster_rgb_sum[lbl]
        if s[3] > 0:
            cluster_colors.append([int(round(s[0] / s[3])), int(round(s[1] / s[3])), int(round(s[2] / s[3]))])
        else:
            cluster_colors.append([180, 180, 180])

    # Extract connected components per material label so each physical part is its own Group
    visited = [False] * len(faces)
    raw_groups = []
    for start in range(len(faces)):
        if visited[start]:
            continue
        lbl = labels[start]
        stack = [start]
        visited[start] = True
        comp_faces = []
        while stack:
            u = stack.pop()
            comp_faces.append(u)
            for nb, _w in adj[u]:
                if not visited[nb] and labels[nb] == lbl:
                    visited[nb] = True
                    stack.append(nb)
        raw_groups.append((lbl, comp_faces))

    # Merge tiny disconnected shards (< 0.5% faces) into the largest component of the same material
    by_lbl = {}
    for lbl, cf in raw_groups:
        by_lbl.setdefault(lbl, []).append(cf)
    final_groups = []
    for lbl, comps in sorted(by_lbl.items()):
        comps.sort(key=len, reverse=True)
        major = [comps[0]]
        for c in comps[1:]:
            if len(c) >= max(100, int(len(faces) * 0.015)):
                major.append(c)
            else:
                major[0].extend(c)
        for c in major:
            final_groups.append((lbl, c))

    # Sort material labels by total face count descending (largest = 材質 01)
    lbl_totals = {lbl: sum(len(c) for l, c in final_groups if l == lbl) for lbl in range(clusters)}
    ordered_lbls = sorted([l for l in range(clusters) if lbl_totals[l] > 0], key=lambda l: -lbl_totals[l])
    lbl_to_slot = {lbl: f'材質 {idx + 1:02d}' for idx, lbl in enumerate(ordered_lbls)}

    pbr_parts = []
    clean_parts = []
    for p_idx, (lbl, comp_face_indices) in enumerate(final_groups):
        old_to_new = {}
        new_verts = []
        new_uvs = []
        new_faces = []
        for fi in comp_face_indices:
            tri = []
            for vi in faces[fi]:
                if vi not in old_to_new:
                    old_to_new[vi] = len(new_verts)
                    new_verts.append(verts[vi])
                    new_uvs.append(uvs[vi])
                tri.append(old_to_new[vi])
            new_faces.append(tri)

        xs = [v[0] for v in new_verts]; ys = [v[1] for v in new_verts]; zs = [v[2] for v in new_verts]
        cx = (min(xs) + max(xs)) / 2.0
        cy = (min(ys) + max(ys)) / 2.0
        cz = (min(zs) + max(zs)) / 2.0
        local_verts = [[v[0] - cx, v[1] - cy, v[2] - cz] for v in new_verts]

        slot = lbl_to_slot[lbl]
        rgb = cluster_colors[lbl]
        base_part = {
            'id': f'part_{p_idx + 1:02d}',
            'name': f'{slot} · 部件 {p_idx + 1:02d}',
            'kind': 'mesh',
            'position': [cx, cy, cz],
            'rotation': [0.0, 0.0, 0.0],
            'color': rgb,
            'material_group': slot,
            'vertices': local_verts,
            'faces': new_faces,
            'uvs': new_uvs,
        }
        clean_parts.append(dict(base_part))
        pbr_part = dict(base_part)
        if pbr_textures:
            pbr_part['pbr_textures'] = pbr_textures
        pbr_parts.append(pbr_part)

    pbr_recipe = {'version': 1, 'unit': 'mm', 'name': recipe['name'] + ' (PBR)', 'parts': pbr_parts}
    clean_recipe = {'version': 1, 'unit': 'mm', 'name': recipe['name'], 'parts': clean_parts}
    output_pbr_json.write_text(json.dumps(pbr_recipe, ensure_ascii=False), encoding='utf-8')
    output_clean_json.write_text(json.dumps(clean_recipe, ensure_ascii=False), encoding='utf-8')

    summary = {
        'total_faces': len(faces),
        'material_slots': [
            {'slot': lbl_to_slot[l], 'faces': lbl_totals[l], 'rgb': cluster_colors[l]}
            for l in ordered_lbls
        ],
        'groups': [{'name': p['name'], 'slot': p['material_group'], 'faces': len(p['faces'])} for p in clean_parts],
    }
    print(json.dumps(summary, ensure_ascii=False, indent=2))


def main():
    parser = argparse.ArgumentParser(description='Split textured Recipe mesh by real baseColor texture material clusters')
    parser.add_argument('input_recipe', type=Path)
    parser.add_argument('output_pbr_recipe', type=Path)
    parser.add_argument('output_clean_recipe', type=Path)
    parser.add_argument('--clusters', type=int, default=2)
    args = parser.parse_args()
    split_recipe_by_texture(args.input_recipe, args.output_pbr_recipe, args.output_clean_recipe, clusters=args.clusters)


if __name__ == '__main__':
    main()
