/* Paired cantilever runners, world mm, front toward -Y. */
(function(root, factory) {
  if (typeof module === 'object' && module.exports)
    module.exports = factory(require('./model_viewport.js').geometry, require('./workspace.js'), require('./mesh_contact.js'));
  else root.RunnerFeet = factory(root.FurnitureGeometry, root.CanvasData, root.MeshContact);
})(typeof window === 'undefined' ? globalThis : window, function(G, Data, M) {
  'use strict';
  const clamp = t => Math.max(0, Math.min(1,t));
  const world = (p,m) => p.vertices.map(v => G.transformPoint(v,p.rotation,p.position,m));
  function touching(a,b) {
    const tree = item => item.tree ||= M.mesh(item.points,item.part.faces).tree;
    return !!M.contact(tree(a),tree(b),.001);
  }

  function apply(recipe,root_transform=null) {
    const skip = {recipe,root_transform,before:[],after:[],changed:false,warnings:[]};
    if (!recipe?.parts?.length || recipe.parts.some(p => p.kind!=='mesh' || p.faces.some(f=>f.length!==3))) return skip;
    const {recipe:copy,root_transform:m} = Data.validate(recipe,root_transform);
    if (m && ([1,2,4,6,8,9].some(i=>m[i]!==0) || [0,5,10].some(i=>m[i]<=0))) return skip;
    const pieces = copy.parts.map(part => {
      const points = world(part,m);
      return {part,points,box:G.bounds(points)};
    });
    const all = () => pieces.flatMap(p=>p.points);
    const box = G.bounds(all()), [cx,cy] = box.center, [w,d,h] = box.size;
    if (Math.abs(box.min[2])>1e-6 || h<400 || d<400 || w<300) return skip;
    const x = v => (v[0]-cx)/w, y = v => (v[1]-cy)/d;
    // Front left, front right, rear left, rear right.
    function minima() {
      const z = Array(4).fill(Infinity);
      for (const v of all()) {
        const i = (x(v)>=0?1:0)+(y(v)>=0?2:0);
        z[i] = Math.min(z[i],v[2]);
      }
      return z;
    }
    const low = pieces.filter(p=>p.box.min[2]<80);
    if (low.length!==5) return skip;
    const before = minima();
    if (before.some((z,i)=>i<2 ? z>.25 : !(z>=1 && z<=10))) return skip;
    const bars = low.filter(({box:b})=>b.size[0]>.6*w && b.max[2]<60 && y(b.min)>.3);
    if (bars.length!==1) return skip;
    const bar = bars[0], runners = [], drops = [];
    // Smooth descent ends just before the rear joint. Keep the entire
    // cross-section at each Y together, including the upper skin.
    const weight = v => {
      const t = clamp((y(v)-.08)/(y(bar.box.min)-.08));
      return t*t*(3-2*t);
    };
    for (const side of [-1,1]) {
      const pads = low.filter(({box:b})=>side*x(b.center)>.3 && y(b.max)<-.2 &&
        b.min[2]<=.25 && b.max[2]<40 && b.size[0]<.12*w && b.size[1]<.15*d);
      const rails = low.filter(({box:b})=>b.size[1]>.65*d && b.max[2]>.35*h &&
        b.min[2]>1 && side*x(b.center)>0);
      if (pads.length!==1 || rails.length!==1) return skip;
      const rail = rails[0], base = rail.points.filter(v=>v[2]<80);
      if (!base.length || base.some(v=>side*x(v)<.3) || G.bounds(base).size[0]>.16*w ||
          rail.points.some(v=>y(v)>0 && v[2]>=60 && v[2]<160)) return skip;
      // Require a densely sampled, nearly level strip between the ends.
      // Two legs sharing a part and bounding box are insufficient.
      for (let i=-5;i<8;i++) {
        const strip = base.filter(v=>Math.floor(y(v)*20)===i);
        if (strip.length<6) return skip;
        const b = G.bounds(strip);
        if (b.min[2]>12 || b.size[2]<10 || b.size[2]>45 || b.size[0]<.04*w) return skip;
      }
      if (rail.part.faces.some(f=>f.some(i=>rail.points[i][2]<80 && weight(rail.points[i])>0) &&
          f.some(i=>rail.points[i][2]>=80))) return skip;
      if (!touching(rail,pads[0]) || !touching(rail,bar)) return skip;
      // Largest descent without penetration. Reject mid-run obstructions.
      let drop = Infinity, anchor;
      for (const v of base) {
        const limit = v[2]/weight(v);
        if (limit<drop) { drop=limit; anchor=v; }
      }
      if (!(drop>=1 && drop<=10 && y(anchor)>.3)) return skip;
      runners.push(rail);
      drops.push(drop);
    }
    if (Math.abs(drops[0]-drops[1])>1) return skip;
    for (const item of [...runners,bar]) {
      const {part,points} = item;
      // The bar interpolates between the two side offsets, with constant
      // displacement over each joint. No movement above the clear gap.
      const delta = points.map(v=>v[2]>=80 ? 0 :
        weight(v)*(drops[0]+(drops[1]-drops[0])*clamp((x(v)+.3)/.6)));
      if (part.rotation.some(n=>n!==0)) return skip;
      const vertices = part.vertices.map((v,i)=>[v[0],v[1],v[2]-delta[i]/(m?m[10]:1)]);
      const offset = G.bounds(vertices).center;
      part.position = M.add(part.position,offset);
      part.vertices = vertices.map(v=>M.sub(v,offset));
      item.points = world(part,m);
      item.tree = null;
      for (const [a,b,c] of part.faces) {
        const normal = vs=>M.cross(M.sub(vs[b],vs[a]),M.sub(vs[c],vs[a]));
        if (!(M.dot(normal(points),normal(item.points))>0)) return skip;
      }
    }
    const after = minima(), actual = G.bounds(all());
    if (after.slice(2).some(z=>Math.abs(z)>1e-6) ||
        actual.size.some((n,i)=>Math.abs(n-box.size[i])>1e-6) ||
        runners.some(r=>!touching(r,bar))) return skip;
    return {recipe:copy,root_transform:m,before,after,changed:true,warnings:[]};
  }
  return {apply};
});
