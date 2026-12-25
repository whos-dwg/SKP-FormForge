/* Both recipes are validated triangle meshes in the same root frame. */
(function(root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./model_viewport.js').geometry, require('./mesh_contact.js'));
  } else root.SeatGuard = factory(root.FurnitureGeometry, root.MeshContact);
})(typeof window === 'undefined' ? globalThis : window, function(G, M) {
  'use strict';
  const sameRows = (a,b) => a === b || (a && b && a.length === b.length &&
    a.every((row,i) => row.length === b[i].length && row.every((v,j) => v === b[i][j])));
  const sameMap = (a,b) => a === b || (a && b && Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every(k => a[k] === b[k]));
  const sub = (a,b) => [a[0]-b[0],a[1]-b[1],a[2]-b[2]];
  const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const cross = ([a,b,c],[x,y,z]) => [b*z-c*y,c*x-a*z,a*y-b*x];

  function checkPart(p,q,m,warnings) {
    if (p.id !== q.id) throw Error(p.id+' 的零件編號或順序已改變。');
    if (p.kind !== 'mesh' || q.kind !== 'mesh' || p.vertices.length !== q.vertices.length ||
        !sameRows(p.faces,q.faces)) throw Error(p.id+' 的網格頂點數或面索引已改變。');
    if (!sameRows(p.uvs,q.uvs)) throw Error(p.id+' 的 UV 座標已改變。');
    if (p.material_group !== q.material_group || p.finish !== q.finish || p.opacity !== q.opacity ||
        !sameMap(p.color,q.color) || !sameMap(p.pbr_textures,q.pbr_textures))
      throw Error(p.id+' 的材質或貼圖已改變。');

    const world = part => part.vertices.map(v => G.transformPoint(v,part.rotation,part.position,m));
    const src = world(p), dst = world(q);
    let shortest = Infinity, longest = 0;
    for (let i=0; i<p.faces.length; i++) {
      const [a,b,c] = p.faces[i];
      const ab = sub(src[b],src[a]), ac = sub(src[c],src[a]);
      const AB = sub(dst[b],dst[a]), AC = sub(dst[c],dst[a]);
      const u = cross(ab,ac), v = cross(AB,AC);
      const area = dot(u,u), next = dot(v,v);
      if (!(area>0 && next>0 && Number.isFinite(area+next)))
        throw Error(p.id+' 第 '+(i+1)+' 面退化或座標異常。');
      if (dot(u,v)<=0) throw Error(p.id+' 第 '+(i+1)+' 面翻面或法向偏轉達 90 度。');
      // Squared double areas, as in SpecSize.
      if (next<area*.04 || next>area*6.25)
        throw Error(p.id+' 第 '+(i+1)+' 面面積超出原面積的 20% 至 250%。');
      const bc = sub(src[c],src[b]), BC = sub(dst[c],dst[b]);
      const x = dot(AB,AB)/dot(ab,ab), y = dot(AC,AC)/dot(ac,ac), z = dot(BC,BC)/dot(bc,bc);
      shortest = Math.min(shortest,x,y,z);
      longest = Math.max(longest,x,y,z);
    }
    if (shortest<.75**2 || longest>1.25**2)
      warnings.push(p.id+' 局部邊長變化超過 25%（原長的 '+Math.round(Math.sqrt(shortest)*100)+
        '% 至 '+Math.round(Math.sqrt(longest)*100)+'%），請檢查形狀與貼圖拉伸。');

    // Build each tree only when a candidate pair needs it.
    let before, after;
    const unchanged = sameRows(src,dst);
    const original = () => before ||= M.mesh(src,p.faces).tree;
    return {id:p.id, src, dst, faces:p.faces, box:M.bounds(src), bottom:M.bounds(dst).lo[2],
      before:original, after:unchanged ? original : () => after ||= M.mesh(dst,p.faces).tree};
  }

  function check(beforeRecipe,afterRecipe,root_transform,inspectJoints) {
    const warnings = [];
    if (beforeRecipe.parts.length !== afterRecipe.parts.length) throw Error('調整前後零件數量不同。');
    const parts = beforeRecipe.parts.map((p,i) => checkPart(p,afterRecipe.parts[i],root_transform,warnings));
    const floor = Math.min(...parts.map(p => p.box.lo[2]));
    if (!(Math.abs(Math.min(...parts.map(p => p.bottom))-floor)<=1e-6))
      throw Error('調整後家具底部的世界座標高度已改變。');
    let contacts = 0;
    for (let i=0; i<parts.length; i++) for (let j=0; j<i; j++) {
      const a = parts[i], b = parts[j];
      if (M.separation(a.box,b.box)>1e-6 || !M.contact(a.before(),b.before(),.001)) continue;
      if (!M.contact(a.after(),b.after(),1.2+1e-9))
        throw Error(a.id+' 和 '+b.id+' 原本相接，調整後間距超過 1.2 mm。請縮小調整量。');
      contacts++;
    }
    // Pass the already-built trees only for the duration of this trial.
    return inspectJoints?{contacts,warnings,joints:inspectJoints(parts)}:{contacts,warnings};
  }
  return {check};
});
