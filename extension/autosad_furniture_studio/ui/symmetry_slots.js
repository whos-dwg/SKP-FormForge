// Load after model_viewport.js and mesh_contact.js.
(function (root, factory) {
  if (typeof module === 'object' && module.exports)
    module.exports = factory(require('./model_viewport.js').geometry, require('./mesh_contact.js'));
  else root.SymmetrySlots = factory(root.FurnitureGeometry, root.MeshContact);
})(globalThis, function (geometry, mesh) {
  'use strict';
  const plain = p => p?.kind === 'mesh' && !p.finish && !Object.keys(p.pbr_textures || {}).length;
  const rgb = c => Array.isArray(c) && c.length === 3 &&
    c.every(n => Number.isFinite(n) && n >= 0 && n <= 255);
  const compatible = (a,b) => plain(a) && plain(b) && (a.opacity ?? 1) === (b.opacity ?? 1) &&
    b.material_group && rgb(b.color);

  function agrees(sample, other) {
    const delta = sample.map((v,i) => v-other[i]);
    const light = delta.reduce((a,b) => a+b,0)/3;
    return Math.abs(light) <= 52 && delta.every(v => Math.abs(v-light) <= 21);
  }

  // Sample in proportion to face area so dense seams cannot dominate the vote.
  function mirroredSamples(item, twiceMid) {
    let area = 0;
    const triangles = item.part.faces.map(face => {
      const [a,b,c] = face.map(i => item.points[i]);
      area += mesh.norm(mesh.cross(mesh.sub(b,a), mesh.sub(c,a)));
      return {a,b,c,end:area};
    });
    const samples = [];
    if (!(area > 0)) return samples;
    for (let i=0, j=0; i<128; i++) {
      while (triangles[j].end < area*(i+.5)/128) j++;
      const {a,b,c} = triangles[j];
      const u = Math.sqrt(((i+.5)*.618033989)%1), v = ((i+.5)*.414213562)%1;
      const p = a.map((x,k) => (1-u)*x + u*((1-v)*b[k]+v*c[k]));
      p[0] = twiceMid-p[0];
      samples.push(p);
    }
    return samples;
  }

  function suggest(recipe, rootTransform, partColors = {}) {
    const links = [], warnings = [], result = {links,warnings};
    const items = recipe.parts.filter(p => p.kind === 'mesh' && p.vertices?.length && p.faces?.length)
      .map(part => {
        const points = part.vertices.map(v => geometry.transformPoint(v,part.rotation,part.position,rootTransform));
        return {part,points,...mesh.bounds(points)};
      });
    if (!items.length) return result;
    const {lo,hi} = mesh.bounds(items.flatMap(p => [p.lo,p.hi]));
    const width = hi[0]-lo[0], height = hi[2]-lo[2], mid = (lo[0]+hi[0])/2;
    const tolerance = Math.min(width,height)*.018;
    if (!(tolerance > 0)) return result;
    const sides = items.filter(p => {
      const w = p.hi[0]-p.lo[0], d = p.hi[1]-p.lo[1], h = p.hi[2]-p.lo[2];
      p.side = Math.sign(p.lo[0]+p.hi[0]-2*mid);
      return w <= width*.2 && Math.max(d,h) >= Math.max(w*2,height*.15) &&
        (p.lo[0] > mid+width*.2 || p.hi[0] < mid-width*.2);
    });
    // Establish direction independently of the mirror match. Require a common
    // slot on both sides at floor level, supported by other frame members.
    const feet = sides.filter(p => p.lo[2] <= lo[2]+height*.04 && plain(p.part));
    const slot = feet.map(p => p.part.material_group).find(group => {
      const anchors = feet.filter(p => p.part.material_group === group);
      return anchors.length >= feet.length*.75 && new Set(anchors.map(p => p.side)).size === 2;
    });
    if (!slot) return result;
    const frame = sides.filter(p => plain(p.part) && p.part.material_group === slot);
    if (frame.length < 3 || frame.length <= sides.length/2) return result;

    for (const target of sides) {
      const a = target.part;
      if (!a.material_group || a.material_group === slot || !plain(a)) continue;
      const samples = mirroredSamples(target,2*mid);
      if (!samples.length) continue;
      const matches = [];
      for (const source of sides) {
        if (source.side === target.side || [1,2].some(k =>
          source.lo[k] > target.hi[k]+tolerance || source.hi[k] < target.lo[k]-tolerance)) continue;
        source.tree ||= mesh.mesh(source.points,source.part.faces).tree;
        const hits = samples.filter(p => mesh.nearest(p,source.tree,tolerance)).length;
        if (hits >= samples.length*.65) matches.push({source,hits});
      }
      if (matches.length !== 1 || matches[0].hits < samples.length*.88) continue;
      const b = matches[0].source.part;
      if (b.material_group !== slot || !compatible(a,b)) continue;
      const x = partColors[a.id], y = partColors[b.id];
      if ((x != null && !rgb(x)) || (y != null && !rgb(y)) ||
          (x && !agrees(x,y || b.color))) {
        warnings.push(a.id+' 的照片色樣與對側不符或無法判讀，保留原槽。');
        continue;
      }
      links.push({id:a.id,source:b.id,reason:'鏡像取樣點有 '+Math.round(100*matches[0].hits/samples.length)+
        '% 貼合對側件，對側材質與兩側主要落地支撐一致。'});
    }
    return result;
  }

  function apply(recipe,links) {
    const byId = new Map(recipe.parts.map(p => [p.id,p]));
    const sources = new Map(links.map(link => [link.id,byId.get(link.source)]));
    return {...recipe,parts:recipe.parts.map(p => {
      const source = sources.get(p.id);
      if (!compatible(p,source) || sources.has(source.id)) return p;
      return {...p,material_group:source.material_group,color:source.color.slice()};
    })};
  }
  return {suggest,apply};
});
