/* Load after model_viewport.js and mesh_contact.js. All distances in world mm. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports)
    module.exports = factory(require('./model_viewport.js').geometry, require('./mesh_contact.js'));
  else root.LegSegments = factory(root.FurnitureGeometry, root.MeshContact);
})(globalThis, function (geometry, mesh) {
  'use strict';
  const {sub, add, mul, norm, unit, dot} = mesh;
  const clearance = 4;

  // Intersect edges, so sparse boxes and dense scanned parts use the same sections.
  function section(vertices, faces, z) {
    const lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
    for (const face of faces) for (let i = 0; i < 3; i++) {
      const a = vertices[face[i]], b = vertices[face[(i+1)%3]];
      if ((a[2] < z) === (b[2] < z)) continue;
      const t = (z-a[2])/(b[2]-a[2]);
      for (let k = 0; k < 2; k++) {
        const x = a[k]+t*(b[k]-a[k]);
        lo[k] = Math.min(lo[k],x);
        hi[k] = Math.max(hi[k],x);
      }
    }
    return {center:[(lo[0]+hi[0])/2,(lo[1]+hi[1])/2,z], size:sub(hi,lo)};
  }

  function support(part, vertices, faces) {
    const bottom = part.bounds.min[2], top = part.bounds.max[2], height = top-bottom;
    if (height < 60) return;
    const [low, mid, high] = [.2,.5,.8].map(t => section(vertices,faces,bottom+t*height));
    const sizes = [low,mid,high].flatMap(s => s.size);
    const width = Math.max(...sizes), thin = Math.min(...sizes);
    if (thin < 4 || width > thin*3 || height < width*2) return;
    const slope = mul(sub(high.center,low.center),1/(height*.6));
    const at = z => add(low.center,mul(slope,z-low.center[2]));
    if (unit(slope)[2] < .72 || norm(sub(mid.center,at(mid.center[2]))) > thin*.3) return;
    let tree;
    return {id:part.id,bottom,top,height,low,high,slope,at,vertices,faces,
      tree:() => tree ||= mesh.mesh(vertices,faces).tree};
  }

  function seam(a,b) {
    const overlap = a.top-b.bottom;
    if (overlap < -clearance || overlap > .25*Math.min(a.height,b.height) ||
        dot(unit(a.slope),unit(b.slope)) < .98) return;
    const z = (a.top+b.bottom)/2, p = a.at(z), q = b.at(z);
    const span = a.high.size.map((s,k) => Math.min(s,b.low.size[k]));
    if (span.some((s,k) => Math.max(a.high.size[k],b.low.size[k]) > 1.5*s ||
        Math.abs(p[k]-q[k]) > .28*s)) return;

    // Scans often have open ends. Measure the spread of near-contact vertices
    // relative to the axis, including rims cut obliquely across the shaft.
    const lo = [Infinity,Infinity], hi = [-Infinity,-Infinity];
    for (const [src,dst] of [[a,b],[b,a]]) {
      const used = new Set(src.faces.flat());
      for (const i of used) {
        const v = src.vertices[i];
        if (v[2] < b.bottom-clearance || v[2] > a.top+clearance) continue;
        if (!mesh.nearest(v,dst.tree(),clearance+1e-6)) continue;
        const offset = sub(v,src.at(v[2]));
        for (let k = 0; k < 2; k++) {
          lo[k] = Math.min(lo[k],offset[k]);
          hi[k] = Math.max(hi[k],offset[k]);
        }
      }
    }
    if (span.some((s,k) => hi[k]-lo[k] < .5*s)) return;
    if (mesh.contact(a.tree(),b.tree(),1e-6)) return 0;
    return mesh.gap(a.tree(),b.tree(),clearance+1e-6)?.distance;
  }

  function analyze(recipe, root_transform) {
    const segments = [], warnings = [];
    const scene = geometry.buildRecipe(recipe,root_transform);
    if (!scene.parts.length || scene.warnings.length)
      return {segments,warnings:['配方、網格或座標轉換不完整，無法判讀分段。']};
    const faces = new Map(scene.parts.map(p => [p.id,[]]));
    for (const t of scene.triangles) faces.get(t.partId).push(t.indices);
    const rods = scene.parts.map(p => support(p,scene.vertices,faces.get(p.id)))
      .filter(Boolean).sort((a,b) => a.bottom-b.bottom);
    const next = new Map(), previous = new Map();
    for (const a of rods) for (const b of rods) {
      if (b.bottom <= a.bottom || b.top <= a.top) continue;
      const gap = seam(a,b);
      if (gap == null) continue;
      next.set(a,next.has(a) ? null : {b,gap});
      previous.set(b,previous.has(b) ? null : a);
    }
    for (const [a,edge] of next) {
      if (!edge || previous.get(edge.b) !== a) {
        next.delete(a);
        warnings.push(a.id+' 的接面有多個候選，請人工確認。');
      }
    }
    for (const start of next.keys()) {
      if (next.has(previous.get(start))) continue;
      const ids = [start.id];
      let gap = 0;
      for (let edge = next.get(start); edge; edge = next.get(edge.b)) {
        ids.push(edge.b.id);
        gap = Math.max(gap,edge.gap);
      }
      const joint = gap ? '有小縫，最大'+(gap<.01?'不足 0.01':'約 '+gap.toFixed(2))+' mm' : '網格接觸或相交';
      segments.push({ids,gap,reason:'軸線延續、端部截面相近，'+joint+'，疑似同一支腳分段。'});
    }
    return {segments,warnings};
  }
  return {analyze};
});

