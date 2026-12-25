/* Load after model_viewport.js. All contact tests and tolerances use world mm. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./model_viewport.js').geometry);
  else root.LevelFeet = factory(root.FurnitureGeometry);
})(globalThis, function (geometry) {
  'use strict';
  const depth = 40, cell = 12, epsilon = 1e-6;
  const vector = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
  const sub = (a,b) => a.map((x,i) => x-b[i]);
  const cross = ([x,y,z],[a,b,c]) => [y*c-z*b,z*a-x*c,x*b-y*a];
  const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const normal = ([a,b,c]) => cross(sub(b,a),sub(c,a));

  function prepare(part, matrix) {
    const {vertices,faces,position,rotation} = part;
    if (part.kind !== 'mesh' || !vertices?.length || !faces?.length ||
        !vertices.every(vector) || !vector(position) || !vector(rotation)) throw Error();
    const world = v => geometry.transformPoint(v,rotation,position,matrix);
    // Third column of the inverse composite linear transform.
    const axes = [[1,0,0],[0,1,0],[0,0,1]].map(v => geometry.transformPoint(v,rotation,null));
    const rows = [0,1,2].map(i => axes.map(a => matrix ?
      matrix[i]*a[0]+matrix[i+4]*a[1]+matrix[i+8]*a[2] : a[i]));
    const up = cross(rows[0],rows[1]), det = dot(up,rows[2]);
    if (!Number.isFinite(det) || Math.abs(det)<=1e-9) throw Error();
    const points = vertices.map(world);
    if (!points.every(p=>vector(p) && p.every(x=>Math.abs(x)<=1e9))) throw Error();
    return {part,world,points,vertical:up.map(x=>x/det)};
  }

  // Join low edges even on sparse meshes. Nearby cells weld UV seams and
  // separate caps. Include edge intersections at the cut in footprint bounds.
  function supports(meshes,cut) {
    const cells = new Map(), nodes = new Map();
    function find(n) {
      while (n.parent !== n) { n.parent = n.parent.parent; n = n.parent; }
      return n;
    }
    function join(a,b) { find(a).parent = find(b); }
    for (const {points,part} of meshes) {
      const used = new Set();
      for (const face of part.faces) {
        if (!Array.isArray(face) || face.length!==3 || !face.every(i=>Number.isInteger(i)&&points[i])) throw Error();
        for (const i of face) used.add(i);
        for (const i of face) {
          const p = points[i];
          if (p[2] >= cut) continue;
          if (!nodes.has(p)) {
            const x = Math.floor(p[0]/cell), y = Math.floor(p[1]/cell);
            const n = {rim:[]};
            n.parent = n;
            nodes.set(p,n);
            for (let a=x-1;a<=x+1;a++) for (let b=y-1;b<=y+1;b++) {
              const other = cells.get(a+','+b);
              if (other) join(n,other);
            }
            cells.set(x+','+y,n);
          }
          const n = nodes.get(p);
          for (const j of face) {
            const q = points[j];
            if (nodes.has(q)) join(n,nodes.get(q));
            else if (q[2]>=cut) {
              const t = (cut-p[2])/(q[2]-p[2]);
              n.rim.push([p[0]+t*(q[0]-p[0]),p[1]+t*(q[1]-p[1])]);
            }
          }
        }
      }
      if (used.size !== points.length) return [];
    }
    const groups = new Map();
    for (const [p,n] of nodes) {
      const g = find(n);
      if (!groups.has(g)) groups.set(g,{points:[],rim:[],min:Infinity});
      const foot = groups.get(g);
      foot.points.push(p);
      foot.min = Math.min(foot.min,p[2]);
      for (const q of n.rim) foot.rim.push(q);
    }
    const feet = [...groups.values()];
    if (feet.length!==4) return [];
    for (const f of feet) {
      if (!f.rim.length || f.points.length<3) return [];
      const lo=[Infinity,Infinity], hi=[-Infinity,-Infinity];
      for (const p of f.points.concat(f.rim)) for (let i=0;i<2;i++) {
        lo[i]=Math.min(lo[i],p[i]); hi[i]=Math.max(hi[i],p[i]);
      }
      f.center=lo.map((x,i)=>(x+hi[i])/2);
      f.width=Math.hypot(...sub(hi,lo));
      if (f.width>120 || Math.min(...sub(hi,lo))<2) return [];
    }
    const center=[0,1].map(i=>feet.reduce((s,f)=>s+f.center[i],0)/4);
    const angle=f=>Math.atan2(f.center[1]-center[1],f.center[0]-center[0]);
    feet.sort((a,b)=>angle(a)-angle(b));
    for (let i=0;i<4;i++) {
      const a=feet[i], b=feet[(i+1)%4], c=feet[(i+2)%4];
      const u=sub(b.center,a.center), v=sub(c.center,b.center);
      if (Math.hypot(...u)<Math.max(90,2*a.width,2*b.width) ||
          u[0]*v[1]-u[1]*v[0]<0.25*Math.hypot(...u)*Math.hypot(...v)) return [];
    }
    return feet;
  }

  function apply(recipe,root_transform=null) {
    let before=[];
    const skip = message => ({recipe,root_transform,before,after:before.slice(),changed:false,warnings:message?[message]:[]});
    try {
      const m=root_transform;
      if (m !== null && (!Array.isArray(m)||m.length!==16||!m.every(Number.isFinite)||
          m[3]||m[7]||m[11]||m[15]!==1)) throw Error();
      const meshes=recipe.parts.map(p=>prepare(p,m));
      let bottom=Infinity;
      for (const mesh of meshes) for (const p of mesh.points) bottom=Math.min(bottom,p[2]);
      const cut=bottom+depth, feet=supports(meshes,cut);
      if (!feet.length) return skip('無法確認四個獨立足端，已保留原模型。');
      before=feet.map(f=>f.min);
      if (Math.abs(bottom)>1 || Math.max(...before)-bottom>2 || before.some(z=>Math.abs(z)>2))
        return skip('足端離地或落差過大，請手動確認。');
      if (before.every(z=>Math.abs(z)<=epsilon)) return skip();
      const owners=new Map();
      for (const f of feet) {
        f.after=Infinity;
        for (const p of f.points) owners.set(p,f);
      }
      const parts=meshes.map(({part,points,world,vertical})=>{
        if (!points.some(p=>owners.has(p))) return part;
        const next=points.slice();
        const vertices=part.vertices.map((v,i)=>{
          const p=points[i], f=owners.get(p);
          if (!f) return v;
          const t=(cut-p[2])/(cut-f.min);
          const dz=-f.min*t*t*(3-2*t);
          const moved=v.map((x,k)=>x+vertical[k]*dz);
          const q=next[i]=world(moved);
          if (!vector(q)||Math.hypot(q[0]-p[0],q[1]-p[1],q[2]-p[2]-dz)>epsilon) throw Error();
          f.after=Math.min(f.after,q[2]);
          return moved;
        });
        for (const face of part.faces) {
          if (!face.some(i=>owners.has(points[i]))) continue;
          const a=normal(face.map(i=>points[i])), b=normal(face.map(i=>next[i]));
          if (!(dot(a,b)>0.5*dot(a,a)) || dot(b,b)>2.25*dot(a,a)) throw Error();
        }
        // Both JS and Ruby recenter meshes on validation. Compensate now so
        // validation, staging and reopening keep the same world coordinates.
        const center=geometry.bounds(vertices).center;
        const position=geometry.transformPoint(center,part.rotation,part.position);
        return {...part,position,vertices:vertices.map(v=>sub(v,center))};
      });
      const after=feet.map(f=>f.after);
      if (after.some(z=>Math.abs(z)>epsilon)) throw Error();
      return {recipe:{...recipe,parts},root_transform,before,after,changed:true,warnings:[]};
    } catch {
      return skip('網格、變換或面向檢查未通過，已保留原模型。');
    }
  }
  return {apply};
});

