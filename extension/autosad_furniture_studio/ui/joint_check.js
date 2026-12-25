/* Advisory check for validated meshes with unchanged face and vertex indexing. */
(function(root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./model_viewport.js').geometry, require('./mesh_contact.js'));
  } else root.JointCheck = factory(root.FurnitureGeometry, root.MeshContact);
})(typeof window === 'undefined' ? globalThis : window, function(G, M) {
  'use strict';

  const band = 1.5; // world mm
  function prepare(p, q, root) {
    const world = part => part.vertices.map(v => G.transformPoint(v,part.rotation,part.position,root));
    const src = world(p), dst = world(q);
    let before, after;
    return {id:p.id, src, dst, faces:p.faces, box:M.bounds(src),
      before:() => before ||= M.mesh(src,p.faces).tree,
      after:() => after ||= M.mesh(dst,p.faces).tree};
  }

  // One witness per 6 mm cell in each direction limits the influence of dense seams.
  function sample(a,b) {
    const seen = new Set();
    let total = 0, lost = 0;
    function probe(p, moved) {
      if (M.separation({lo:p,hi:p},b.box)>band*band) return;
      const key = p.map(x => Math.floor(x/6)).join(',');
      if (seen.has(key)) return;
      const hit = M.nearest(p,b.before(),band);
      if (!hit) return;
      seen.add(key);
      total++;
      if (!M.nearest(moved(),b.after(),hit.distance+4)) lost++;
    }
    for (let i=0;i<a.src.length;i++) probe(a.src[i],()=>a.dst[i]);
    // Include edge interiors on sparsely tessellated rails and supports.
    if (total<12) {
      const midpoint = (v,i,j) => M.mul(M.add(v[i],v[j]),.5);
      for (const face of a.faces) for (let k=0;k<3;k++) {
        const i=face[k], j=face[(k+1)%3];
        if (M.norm(M.sub(a.src[i],a.src[j]))<12) continue;
        probe(midpoint(a.src,i,j),()=>midpoint(a.dst,i,j));
      }
    }
    return {total,lost};
  }

  function compare(beforeRecipe,afterRecipe,root_transform,roles) {
    const parts = beforeRecipe.parts.map((p,i)=>prepare(p,afterRecipe.parts[i],root_transform));
    return inspect(parts,roles);
  }
  function inspect(parts,{seatId,armIds=[]}={}) {
    const arms = new Set(armIds);
    const warnings = [];
    let checked = 0, samples = 0;
    for (let i=0;i<parts.length;i++) for (let j=0;j<i;j++) {
      const a = parts[i], b = parts[j];
      if (M.separation(a.box,b.box)>band*band) continue;
      const ab = sample(a,b), ba = sample(b,a);
      const total = ab.total+ba.total, lost = ab.lost+ba.lost;
      if (total<4 || Math.max(ab.total,ba.total)<3) continue;
      checked++;
      samples += total;
      if (lost>=3 && lost>=total*.35) {
        const label = arms.has(a.id)||arms.has(b.id) ? '扶手' :
          a.id===seatId||b.id===seatId ? '座面' : '支架';
        warnings.push(label+'附近的 '+a.id+' 和 '+b.id+' 可能錯位，原接合區有 '+
          lost+'／'+total+' 個樣點離對方表面的距離增加超過 4 mm，請檢查。');
      }
    }
    return {checked,samples,warnings};
  }
  return {compare,inspect};
});
