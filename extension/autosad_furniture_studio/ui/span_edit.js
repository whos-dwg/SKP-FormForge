/* World-space span edit. Load after model_viewport.js and workspace.js. */
(function(root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./model_viewport.js').geometry, require('./workspace.js'));
  } else root.SpanEdit = factory(root.FurnitureGeometry, root.CanvasData);
})(typeof window === 'undefined' ? globalThis : window, function(G, Data) {
  'use strict';
  const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const cross = ([a,b,c],[x,y,z]) => [b*z-c*y,c*x-a*z,a*y-b*x];
  const sub = (a,b) => a.map((n,i) => n-b[i]);
  const basis = [[1,0,0],[0,1,0],[0,0,1]];
  const world = (p,m) => p.vertices.map(v => G.transformPoint(v,p.rotation,p.position,m));

  // Solve M d = unit axis for a displacement (translation excluded).
  function direction(m,axis) {
    if (!m) return basis[axis];
    const rows = basis.map((_,i) => [m[i],m[i+4],m[i+8]]);
    const v = cross(rows[(axis+1)%3],rows[(axis+2)%3]);
    const det = dot(rows[axis],v);
    return v.map(n => n/det);
  }

  function checkFaces(faces,before,after) {
    for (const [a,b,c] of faces) {
      const normal = vs => cross(sub(vs[b],vs[a]),sub(vs[c],vs[a]));
      const u = normal(before), v = normal(after);
      const area = dot(u,u), next = dot(v,v);
      if (Math.min(area,next)<1e-18 || dot(u,v)<=0 || next<area*.04 || next>area*25) {
        throw Error('偵測到退化、翻面或面積劇變，請縮小調整量。');
      }
    }
  }

  function apply(recipe,root_transform,options) {
    const {axis,target,protect=.25} = options || {};
    if (![0,1].includes(axis) || !Number.isFinite(target) || target<1 || target>10000)
      throw Error('請指定寬或深，目標需為 1 至 10000 mm。');
    if (!Number.isFinite(protect) || protect<.1 || protect>.4)
      throw Error('每端保護比例需介於 0.1 與 0.4。');
    const clean = Data.validate(recipe,root_transform);
    const parts = clean.recipe.parts, m = clean.root_transform;
    if (parts.some(p => p.kind!=='mesh')) throw Error('請先把所有零件轉為網格。');
    const points = parts.map(p => world(p,m));
    const bounds = G.bounds(points.flat());
    const span = bounds.size[axis], delta = target-span;
    const half = span*(.5-protect), center = bounds.center[axis];
    if (span<1e-8 || Math.abs(delta)>half+1e-9)
      throw Error('中央區伸縮超過 50% 或跨度不足，請縮小調整量。');
    const stats = {moved:0,protected:0}, warnings = [];
    const dir = direction(m,axis);
    let upright = false, crossing = false;
    const movements = parts.map((p,i) => {
      const vs = points[i], b = G.bounds(vs);
      const shifts = vs.map(v => {
        const x = v[axis]-center;
        if (Math.abs(x)>=half-1e-9) stats.protected++;
        const shift = Math.max(-1,Math.min(1,x/half))*delta/2;
        if (Math.abs(shift)>1e-9) stats.moved++;
        return shift;
      });
      if (Math.abs(delta)<1e-9) return shifts;
      if (b.max[axis]>center-half && b.min[axis]<center+half &&
          (b.size[2]>b.size[axis] || b.min[2]<=bounds.min[2]+1) && b.size[2]>.25*bounds.size[2]) upright = true;
      // A triangle crossing a breakpoint interpolates between mapped vertices.
      for (const edge of [center-half,center+half]) {
        if (p.faces.some(f => f.some(j=>vs[j][axis]<edge) && f.some(j=>vs[j][axis]>edge))) crossing = true;
      }
      // Inverse rotation is the transpose. Compensate for recipe recentering.
      const local = basis.map(e => dot(G.transformPoint(e,p.rotation),dir));
      const vertices = p.vertices.map((v,j) => v.map((n,k) => n+local[k]*shifts[j]));
      const offset = G.bounds(vertices).center;
      p.position = G.transformPoint(offset,p.rotation,p.position);
      p.vertices = vertices.map(v => sub(v,offset));
      return shifts;
    });
    const result = Data.validate(clean.recipe,m);
    result.recipe.parts.forEach((p,i) => {
      const actual = world(p,m), original = points[i];
      if (actual.some((v,j) => v.some((n,k) => Math.abs(n-original[j][k]-(k===axis ? movements[i][j] : 0))>1e-6)))
        throw Error('變換精度不足，無法維持接點。');
      checkFaces(p.faces,original,actual);
    });
    if (upright) warnings.push('高直或落地零件進入伸縮區，斜腳或端板可能變形，請核對落地與接點。');
    if (crossing) warnings.push('三角面橫跨保護邊界，面內接點可能偏移，請檢查接縫。');
    if (Math.abs(delta)>.5*half) warnings.push('中央區伸縮超過 25%，請檢查外形及貼圖拉伸。');
    return {...result,stats,warnings};
  }
  return {apply};
});


