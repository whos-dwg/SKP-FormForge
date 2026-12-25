(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./model_viewport.js').geometry, require('./mesh_contact.js'), require('./workspace.js'));
  } else root.LocalShape = factory(root.FurnitureGeometry, root.MeshContact, root.CanvasData);
})(typeof window !== 'undefined' ? window : globalThis, function (G, M, Data) {
  'use strict';
  const {sub, add, mul, cross, dot} = M;
  const smooth = x => x <= 0 ? 0 : x >= 1 ? 1 : x*x*(3-2*x);

  // Invert the combined linear map, excluding both translations.
  function localAxis(rotation, matrix, axis) {
    const linear = matrix && [...matrix.slice(0,12),0,0,0,1];
    const basis = [[1,0,0],[0,1,0],[0,0,1]];
    const [a,b,c] = basis.map(v => G.transformPoint(v,rotation,null,linear));
    const det = dot(a,cross(b,c));
    if (Math.abs(det)<1e-12) throw Error('模型變換無法反算。');
    return [cross(b,c),cross(c,a),cross(a,b)].map(row => row[axis]/det);
  }

  function checkFaces(before, after, faces) {
    for (const [a,b,c] of faces) {
      const normal = v => cross(sub(v[b],v[a]),sub(v[c],v[a]));
      const n = normal(before), next = normal(after);
      if (!(dot(n,next) >= .25*dot(n,n)) || dot(next,next)>4*dot(n,n)) {
        throw Error('修形會翻面或過度拉伸三角面，請減少偏移量或加大影響範圍。');
      }
    }
  }

  function apply(recipe, root_transform, {id,axis,side,delta,depth} = {}) {
    if (![0,1,2].includes(axis) || ![1,-1].includes(side) ||
        !Number.isFinite(depth) || depth<.2 || depth>.8 || !Number.isFinite(delta) || !delta)
      throw Error('請指定軸向、端點、非零偏移量及 20% 至 80% 的影響範圍。');
    const result = Data.validate(recipe,root_transform);
    const part = result.recipe.parts.find(p => p.id===id);
    if (!part || part.kind!=='mesh') throw Error('請選取一個網格零件。');
    const matrix = result.root_transform;
    const direction = localAxis(part.rotation,matrix,axis);
    const world = (p,v) => G.transformPoint(v,p.rotation,p.position,matrix);
    const points = part.vertices.map(v => world(part,v));
    const bounds = G.bounds(points);
    const end = side===1 ? bounds.max[axis] : bounds.min[axis];
    const span = depth*bounds.size[axis];
    const limit = Math.min(30,span/4);
    if (Math.abs(delta)>limit) throw Error('偏移量過大，本次上限為 '+limit.toFixed(2)+' mm。');

    // A smooth clearance ramp keeps displacement below the available gap.
    const ramp = 3*Math.abs(delta);
    const radius = 2+ramp;
    const trees = [];
    const box = M.bounds(points);
    for (const p of result.recipe.parts) {
      if (p===part) continue;
      const mesh = G.meshForPart(p);
      const vertices = mesh.vertices.map(v => world(p,v));
      if (M.separation(box,M.bounds(vertices))<=radius*radius)
        trees.push(M.mesh(vertices,mesh.faces).tree);
    }
    let moved = 0, locked = 0;
    const vertices = points.map((p,i) => {
      let clearance = p[2]-.2;
      for (const tree of trees) {
        if (clearance<=0) break;
        const hit = M.nearest(p,tree,radius);
        if (hit) clearance = Math.min(clearance,hit.distance-2);
      }
      if (clearance<=0) locked++;
      const weight = Math.min(smooth(clearance/ramp),smooth(1-side*(end-p[axis])/span));
      const shift = side*delta*weight;
      if (Math.abs(shift)<1e-9) return part.vertices[i];
      moved++;
      return add(part.vertices[i],mul(direction,shift));
    });
    if (!moved) throw Error('影響範圍內沒有可移動的頂點，請調整端點或範圍。');
    checkFaces(part.vertices,vertices,part.faces);
    checkFaces(points,vertices.map(v => world(part,v)),part.faces);
    // CanvasData and Ruby center mesh coordinates on import. Compensate in
    // parent space so even a rotated part keeps its fixed points in place.
    const center = G.bounds(vertices).center;
    part.vertices = vertices.map(v => sub(v,center));
    part.position = add(part.position,G.transformPoint(center,part.rotation));
    const warnings = locked ? ['已固定落地或距其他零件表面 2 mm 內的頂點。'] : [];
    return {...Data.validate(result.recipe,matrix),stats:{moved,locked},warnings};
  }
  return {apply};
});
