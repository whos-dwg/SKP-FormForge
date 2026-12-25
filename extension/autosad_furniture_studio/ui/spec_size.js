/* World-space furniture dimensions. Load after model_viewport.js and workspace.js. */
(function(root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./model_viewport.js').geometry, require('./workspace.js'),require('./mesh_contact.js'));
  } else root.SpecSize = factory(root.FurnitureGeometry, root.CanvasData,root.MeshContact);
})(typeof window === 'undefined' ? globalThis : window, function(G, Data, M) {
  'use strict';
  const axes = ['width','depth','height'];
  const basis = [[1,0,0],[0,1,0],[0,0,1]];
  const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const cross = ([a,b,c],[x,y,z]) => [b*z-c*y,c*x-a*z,a*y-b*x];
  const sub = (a,b) => a.map((n,i) => n-b[i]);
  const world = (p,m) => p.vertices.map(v => G.transformPoint(v,p.rotation,p.position,m));

  // Columns of the inverse linear part, including shear and reflection.
  function inverse(m) {
    if (!m) return basis;
    const rows = basis.map((_,i) => [m[i],m[i+4],m[i+8]]);
    return rows.map((row,i) => {
      const cofactor = cross(rows[(i+1)%3],rows[(i+2)%3]);
      const det = dot(row,cofactor);
      if (!Number.isFinite(det) || !det) throw Error('根變換不可逆。');
      return cofactor.map(n => n/det);
    });
  }

  // Smooth displacement agrees at coincident vertices, but long triangles
  // interpolate differently. Reject a lost contact between previously touching pieces.
  function checkContacts(parts,original,actual){
    const pieces=parts.map((p,i)=>{
      let oldTree,newTree;
      return {id:p.id,box:M.bounds(original[i]),
        before:()=>oldTree ||= M.mesh(original[i],p.faces).tree,
        after:()=>newTree ||= M.mesh(actual[i],p.faces).tree};
    });
    let count=0;
    for(let i=0;i<pieces.length;i++)for(let j=0;j<i;j++){
      const a=pieces[i],b=pieces[j];
      if(M.separation(a.box,b.box)>1e-6 || !M.contact(a.before(),b.before(),.001))continue;
      if(!M.contact(a.after(),b.after(),1.2))
        throw Error(a.id+' 和 '+b.id+' 原本相接，校正後間距超過 1.2 mm。請縮小調整量。');
      count++;
    }
    return count;
  }
  function apply(recipe,root_transform,targets) {
    if (!targets || !Object.keys(targets).length || Object.keys(targets).some(k =>
      !axes.includes(k) || !Number.isFinite(targets[k]) || targets[k]<1 || targets[k]>10000))
      throw Error('請指定一至三個尺寸，每項須為 1 至 10000 mm。');
    const clean = Data.validate(recipe,root_transform);
    const parts = clean.recipe.parts, m = clean.root_transform;
    if (parts.some(p => p.kind!=='mesh') || recipe.parts.some(p => p.faces.some(f => f.length!==3)))
      throw Error('請先把所有零件轉為三角網格。');
    const original = parts.map(p => world(p,m));
    const bounds = G.bounds(original.flat()), before = bounds.size;
    const delta = axes.map((k,i) => Object.prototype.hasOwnProperty.call(targets,k) ? targets[k]-before[i] : 0);
    if (delta.some((d,i) => Math.abs(d)>.2*before[i]+1e-9))
      throw Error('單軸校正量超過原尺寸的 20%，請核對原廠尺寸與模型方向。');

    // Keep outer fifths rigid. Smoothstep gives continuous slope at both
    // transitions and bounds local axial scale to [0.5,1.5] for ±20%.
    function shift(n,i) {
      if (!delta[i]) return 0;
      const t = Math.min(1,Math.max(0,((n-bounds.min[i])/before[i]-.2)/.6));
      return delta[i]*(t*t*(3-2*t)-(i===2 ? 0 : .5));
    }
    const inv = inverse(m);
    parts.forEach((p,j) => {
      const local = basis.map(e => {
        const axis = G.transformPoint(e,p.rotation);
        return inv.map(col => dot(axis,col));
      });
      const vertices = p.vertices.map((v,k) => {
        const movement = original[j][k].map(shift);
        return v.map((n,i) => n+dot(local[i],movement));
      });
      // CanvasData centers each local mesh. Transfer the offset to its origin.
      const offset = G.bounds(vertices).center;
      p.position = G.transformPoint(offset,p.rotation,p.position);
      p.vertices = vertices.map(v => sub(v,offset));
    });

    const result = Data.validate(clean.recipe,m);
    let coarse = false;
    const actual = result.recipe.parts.map((p,j) => {
      const src = original[j], dst = world(p,m);
      if (src.some((v,k) => v.some((n,i) => !(Math.abs(dst[k][i]-n-shift(n,i))<1e-6))))
        throw Error('根變換或重新置中精度不足，無法維持接點。');
      for (const [a,b,c] of p.faces) {
        const normal = vs => cross(sub(vs[b],vs[a]),sub(vs[c],vs[a]));
        const u = normal(src), v = normal(dst);
        const area = dot(u,u), next = dot(v,v);
        if (!(area>0 && dot(u,v)>0 && next>=area*.04 && next<=area*6.25))
          throw Error('校正造成退化、翻面或面積劇變，請核對網格與尺寸。');
        // A flat triangle interpolates vertex displacements linearly.
        if (!coarse) coarse = delta.some((d,i) => {
          if (!d) return false;
          const mean = vs => (vs[a][i]+vs[b][i]+vs[c][i])/3;
          return Math.abs(mean(dst)-mean(src)-shift(mean(src),i))>.5;
        });
      }
      return dst;
    });
    const after = G.bounds(actual.flat()).size;
    if (after.some((n,i) => !(Math.abs(n-before[i]-delta[i])<1e-6)))
      throw Error('校正後尺寸與目標不一致。');
    const warnings = [];
    const contacts=coarse?checkContacts(parts,original,actual):null;
    if (coarse) warnings.push('部分面內插值偏差超過 0.5 mm，請檢查接縫。');
    if (delta.some((d,i) => Math.abs(d)>.1*before[i]))
      warnings.push('校正量超過 10%，請核對中央區的腳徑、厚度與貼圖。');
    return {...result,before,after,contacts,warnings};
  }
  return {apply};
});
