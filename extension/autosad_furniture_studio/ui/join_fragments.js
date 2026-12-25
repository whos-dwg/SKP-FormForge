(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports)
    module.exports = factory(require('./workspace.js'), require('./model_viewport.js').geometry, require('./mesh_contact.js'));
  else root.JoinFragments = factory(root.CanvasData, root.FurnitureGeometry, root.MeshContact);
})(typeof window === 'undefined' ? globalThis : window, function (Data, G, M) {
  'use strict';
  // Distances in transformed millimetres. A small gap alone is insufficient.
  const TOUCH = 1e-5, FIT = 0.30;
  const same = (a,b) => M.norm(M.sub(a,b)) <= TOUCH;

  function prepare(p, matrix) {
    const mesh = p.kind === 'mesh' ? p : G.meshForPart(p);
    const world = mesh.vertices.map(v => G.transformPoint(v,p.rotation,p.position,matrix));
    const box = M.bounds(world);
    const tiny = p.kind === 'mesh' && p.faces.length <= 4 && M.norm(M.sub(box.hi,box.lo)) <= 2;
    return {p, world, box, faces:mesh.faces, tiny};
  }

  function connected({faces,world}) {
    const reached = new Set(faces[0]);
    for (let pass=1; pass<faces.length; pass++) {
      for (const face of faces) {
        if (face.filter(i=>reached.has(i)).length >= 2) face.forEach(i=>reached.add(i));
      }
    }
    return reached.size === world.length;
  }

  function sharesEdge(a,b) {
    for (const f of a.faces) for (let i=0;i<3;i++) {
      const x=a.world[f[i]], y=a.world[f[(i+1)%3]];
      for (const g of b.faces) {
        if (g.some(j=>same(x,b.world[j])) && g.some(j=>same(y,b.world[j]))) return true;
      }
    }
    return false;
  }

  function contact(a,b) {
    if (M.separation(a.box,b.box)>FIT*FIT) return null;
    if (!b.tree) b.tree=M.mesh(b.world,b.faces).tree;
    const distance = v => M.nearest(v,b.tree,FIT)?.distance ?? Infinity;
    const samples = a.world.slice();
    for (const f of a.faces) {
      const [x,y,z]=f.map(i=>a.world[i]);
      samples.push(M.mul(M.add(M.add(x,y),z),1/3));
      f.forEach((j,i)=>samples.push(M.mul(M.add(a.world[j],a.world[f[(i+1)%3]]),0.5)));
    }
    const distances=samples.map(distance);
    if (Math.min(...distances)>TOUCH) return null;
    // Even a point contact with another body makes attribution uncertain.
    return {body:b, fits:Math.max(...distances)<=FIT || sharesEdge(a,b)};
  }

  function compatible(a,b) {
    const x=a.pbr_textures || {}, y=b.pbr_textures || {};
    return a.finish===b.finish && !!a.uvs===!!b.uvs && (a.opacity ?? 1)===(b.opacity ?? 1) &&
      Object.keys({...x,...y}).every(k=>x[k]===y[k]);
  }

  function append(a,b) {
    // Both parts share the root. Invert only the target's orthogonal rotation.
    const axes=[[1,0,0],[0,1,0],[0,0,1]].map(v=>G.transformPoint(v,b.rotation));
    const added=a.vertices.map(v=>{
      const delta=M.sub(G.transformPoint(v,a.rotation,a.position),b.position);
      return axes.map(axis=>M.dot(axis,delta));
    });
    const offset=b.vertices.length, vertices=b.vertices.concat(added);
    const faces=b.faces.concat(a.faces.map(f=>f.map(i=>offset+i)));
    // The workspace centres meshes on validation. Compensate in parent space.
    const {center}=G.bounds(vertices);
    const position=G.transformPoint(center,b.rotation,b.position);
    const part={...b,position,vertices:vertices.map(v=>M.sub(v,center)),faces};
    if (b.uvs) part.uvs=b.uvs.concat(a.uvs);
    return part;
  }

  function apply(recipe,root_transform=null) {
    const data=Data.validate(recipe,root_transform);
    const states=data.recipe.parts.map(p=>prepare(p,data.root_transform));
    // Use original geometry for all contacts, never propagate through a join.
    const bodies=states.filter(s=>!s.tiny);
    const parts=new Map(states.map(s=>[s.p.id,s.p]));
    const merged=[], skipped=[], warnings=[];
    for (const a of states.filter(s=>s.tiny)) {
      const {id}=a.p;
      const skip=reason=>{ skipped.push(id); warnings.push('保留碎片 '+id+'，'+reason+'。'); };
      if (!connected(a)) { skip('網格不連通'); continue; }
      const hits=bodies.map(b=>contact(a,b)).filter(Boolean);
      if (hits.length>1) { skip('接觸多個主體'); continue; }
      if (!hits[0]?.fits) { skip('未找到密合或共邊的主體'); continue; }
      const b=parts.get(hits[0].body.p.id);
      if (b.kind!=='mesh') { skip('相鄰零件不是網格'); continue; }
      if (!compatible(a.p,b)) { skip('貼圖、UV 或透明度不相容'); continue; }
      const candidate=append(a.p,b);
      try {
        Data.validate({...data.recipe,parts:[candidate]},data.root_transform);
      } catch {
        skip('合併後超出網格限制或幾何無效'); continue;
      }
      parts.set(b.id,candidate);
      parts.delete(id);
      merged.push({id,into:b.id});
    }
    data.recipe.parts=Array.from(parts.values());
    return {...data,merged,skipped,warnings};
  }
  return {apply};
});
