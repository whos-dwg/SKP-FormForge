/* Local endpoint collapses. Each pass edits disjoint sets of triangles. */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports)
    module.exports = factory(require('./workspace.js'), require('./model_viewport.js').geometry);
  else root.MeshReduce = factory(root.CanvasData, root.FurnitureGeometry);
})(typeof window === 'undefined' ? globalThis : window, function (Data, G) {
  'use strict';
  const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const sub = (a,b) => [a[0]-b[0],a[1]-b[1],a[2]-b[2]];
  function normal(v,[i,j,k]) {
    const a=sub(v[j],v[i]), b=sub(v[k],v[i]);
    return [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  }
  function area(uv,[i,j,k]) {
    const a=uv[i], b=uv[j], c=uv[k];
    return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
  }

  function prepare(p,matrix) {
    const world=p.vertices.map(v=>G.transformPoint(v,p.rotation,p.position,matrix));
    const fixed=new Set(), positions=new Map();
    p.vertices.forEach((v,i)=>{
      const key=v.join(',');
      if (positions.has(key)) { fixed.add(i); fixed.add(positions.get(key)); }
      else positions.set(key,i);
    });
    // Keep witnesses for both bounding boxes, including the world floor.
    let span=0;
    for (const points of [p.vertices,world]) for (let d=0;d<3;d++) {
      let lo=0, hi=0;
      for (let i=1;i<points.length;i++) {
        if (points[i][d]<points[lo][d]) lo=i;
        if (points[i][d]>points[hi][d]) hi=i;
      }
      fixed.add(lo); fixed.add(hi);
      if (points===world) span=Math.max(span,points[hi][d]-points[lo][d]);
    }
    return {p,world,fixed,tolerance:Math.min(0.6,span*0.0015),removed:new Set()};
  }

  function candidates(state, queue) {
    const {p,world,fixed,tolerance}=state, {faces,uvs}=p;
    const stars=world.map(()=>[]), normals=[], edges=new Map(), count=world.length;
    state.blocked=new Set();
    state.added=new Set();
    faces.forEach((f,i)=>{
      const n=normal(world,f), length=Math.sqrt(dot(n,n));
      normals.push(n.map(x=>x/length));
      for (let j=0;j<3;j++) {
        const a=f[j], b=f[(j+1)%3], key=Math.min(a,b)*count+Math.max(a,b);
        stars[a].push(i);
        const e=edges.get(key);
        if (!e) edges.set(key,{a,b,i,total:1});
        else if (++e.total>2 || e.a===a || !(dot(normals[i],normals[e.i])>0.82)) {
          fixed.add(a); fixed.add(b);
        }
      }
    });
    for (const e of edges.values()) if (e.total!==2) { fixed.add(e.a); fixed.add(e.b); }

    stars.forEach((star,a)=>{
      if (fixed.has(a) || star.length<3 || star.length>24) return;
      // A UV fold or transition to a collapsed chart is a seam too.
      if (uvs) {
        const sign=Math.sign(area(uvs,faces[star[0]]));
        if (star.some(i=>Math.sign(area(uvs,faces[i]))!==sign)) return;
      }
      // The link must be one oriented cycle, excluding bow-tie vertices.
      const next=new Map();
      for (const i of star) {
        const f=faces[i], j=f.indexOf(a);
        next.set(f[(j+1)%3],f[(j+2)%3]);
      }
      const start=next.keys().next().value;
      let cur=start;
      for (let j=1;j<=star.length;j++) {
        cur=next.get(cur);
        if (cur===undefined || (cur===start)!==(j===star.length)) return;
      }
      let best=Infinity, target;
      for (const b of next.keys()) {
        if (stars[b].length>32) continue;
        const delta=sub(world[b],world[a]);
        let error=0;
        for (const i of star) error=Math.max(error,Math.abs(dot(delta,normals[i])));
        const score=error*error+0.001*dot(delta,delta);
        if (error>tolerance || !(score<best)) continue;
        // Only the two edge-opposite neighbours may be shared. Also reject
        // tetrahedron caps where contraction would duplicate a triangle.
        let valid=true;
        for (const i of stars[b]) {
          const f=faces[i];
          if (f.includes(a)) continue;
          let common=0;
          for (const c of f) if (c!==b && next.has(c)) {
            if (++common===2 || (next.get(c)!==b && next.get(b)!==c)) valid=false;
          }
          if (!valid) break;
        }
        if (!valid) continue;
        for (const i of star) {
          const f=faces[i];
          if (f.includes(b)) continue;
          const g=f.map(x=>x===a?b:x), n=normal(world,g), size=Math.sqrt(dot(n,n));
          const local=normal(p.vertices,g);
          if (!(dot(n,normals[i])>0.97*size) || dot(local,local)<4e-12 ||
              size<0.15*dot(normal(world,f),normals[i]) ||
              Math.abs(dot(n,delta))>tolerance*size) { valid=false; break; }
          if (uvs) {
            const old=area(uvs,f), updated=area(uvs,g);
            const stretch=updated/old*dot(normal(world,f),normals[i])/size;
            if (old===0 ? updated!==0 : !(stretch>0.5 && stretch<2)) { valid=false; break; }
          }
        }
        if (valid) { best=score; target=b; }
      }
      if (target!==undefined) queue.push({state,a,b:target,star,score:best});
    });
  }

  function compact({p,removed}) {
    const indices=[];
    let size=0;
    p.vertices=p.vertices.filter((v,i)=>{
      if (removed.has(i)) return false;
      indices[i]=size++;
      return true;
    });
    if (p.uvs) p.uvs=p.uvs.filter((v,i)=>!removed.has(i));
    p.faces=p.faces.filter(Boolean).map(f=>f.map(i=>indices[i]));
  }

  function apply(recipe,root_transform=null,{ratio=0.75}={}) {
    if (!Number.isFinite(ratio) || ratio<0.5 || ratio>0.95) throw new Error('剩餘面數比例須介於 0.5 與 0.95。');
    const data=Data.validate(recipe,root_transform);
    if (data.recipe.parts.some(p=>p.kind!=='mesh')) throw new Error('減面前請先將所有零件轉為網格。');
    const states=data.recipe.parts.map(p=>prepare(p,data.root_transform));
    const before=states.reduce((n,s)=>n+s.p.faces.length,0), goal=Math.ceil(before*ratio);
    let after=before;
    for (let pass=0;pass<3 && after-2>=goal;pass++) {
      const queue=[];
      for (const s of states) candidates(s,queue);
      if (!queue.length) break;
      queue.sort((x,y)=>x.score-y.score);
      for (const {state,a,b,star} of queue) {
        if (after-2<goal) break;
        const {p,fixed,removed}=state;
        if (state.blocked.has(a) || removed.has(b)) continue;
        // An earlier disjoint fan may have added a chord between two
        // vertices of this link. Recheck against all newly created edges.
        const keys=[];
        for (const i of star) {
          const f=p.faces[i];
          if (f.includes(b)) continue;
          for (const c of f) if (c!==a) keys.push(Math.min(b,c)*p.vertices.length+Math.max(b,c));
        }
        if (keys.some(key=>state.added.has(key))) continue;
        for (const key of keys) state.added.add(key);
        // Freeze neighbours so no other contraction changes this fan or
        // creates a new shared edge in its link during the same pass.
        for (const i of star) {
          const f=p.faces[i];
          for (const v of f) state.blocked.add(v);
          p.faces[i]=f.includes(b)?null:f.map(v=>v===a?b:v);
        }
        fixed.add(b);
        removed.add(a);
        after-=2;
      }
      for (const s of states) s.p.faces=s.p.faces.filter(Boolean);
    }
    for (const s of states) compact(s);
    const warnings=after>goal?['為保留外框、接縫、銳邊及網格結構，已保留 '+after+' 面，未達目標 '+goal+' 面。']:[];
    return {...Data.validate(data.recipe,data.root_transform),stats:{before,after},warnings};
  }
  return {apply};
});


