/* Representative cross sections of straight mesh members, in world mm. */
(function(root, factory) {
  if (typeof module === 'object' && module.exports)
    module.exports = factory(require('./model_viewport.js').geometry);
  else root.FrameSections = factory(root.FurnitureGeometry);
})(typeof window === 'undefined' ? globalThis : window, function(G) {
  'use strict';
  const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const sub = (a,b) => a.map((x,i)=>x-b[i]);
  const unit = a => { const n = Math.sqrt(dot(a,a)); return a.map(x=>x/n); };
  const cross = ([a,b,c],[x,y,z]) => [b*z-c*y,c*x-a*z,a*y-b*x];
  const median = a => a.sort((x,y)=>x-y)[1];

  // UV seams can duplicate vertices. Require one connected member after welding.
  function connected(p) {
    const ids = new Map();
    const parent = p.vertices.map((v,i)=>{
      const key = v.join(',');
      if (!ids.has(key)) ids.set(key,i);
      return ids.get(key);
    });
    function find(i) {
      while (parent[i] !== i) i = parent[i] = parent[parent[i]];
      return i;
    }
    for (const [a,b,c] of p.faces) parent[find(a)] = parent[find(b)] = find(c);
    return parent.every(i=>find(i)===find(0));
  }

  function principal(points) {
    const m = [[0,0,0],[0,0,0],[0,0,0]];
    for (const p of points) for (let i=0;i<3;i++)
      for (let j=0;j<3;j++) m[i][j] += p[i]*p[j];
    let axis = m.reduce((a,b)=>dot(a,a)>dot(b,b)?a:b);
    for (let i=0;i<10;i++) axis = unit(m.map(row=>dot(row,axis)));
    return axis;
  }

  function slice(points,faces,axis) {
    const distances = points.map(p=>dot(p,axis));
    let lo = Infinity, hi = -Infinity;
    for (const d of distances) { lo = Math.min(lo,d); hi = Math.max(hi,d); }
    const length = hi-lo;
    const u = unit(cross(Math.abs(axis[2])>.7 ? [0,1,0] : [0,0,1],axis));
    const v = cross(axis,u);
    const cuts = [];
    for (const fraction of [.3,.5,.7]) {
      const level = lo+fraction*length, ring = [];
      let x0=Infinity, x1=-Infinity, y0=Infinity, y1=-Infinity;
      for (const face of faces) {
        const [a,b,c] = face;
        if ((distances[a]<level)===(distances[b]<level) &&
            (distances[a]<level)===(distances[c]<level)) continue;
        for (let i=0;i<3;i++) {
          const j=face[i], k=face[(i+1)%3];
          if ((distances[j]<level)===(distances[k]<level)) continue;
          const t = (level-distances[j])/(distances[k]-distances[j]);
          const p = points[j].map((x,d)=>x+t*(points[k][d]-x));
          const x=dot(p,u), y=dot(p,v);
          ring.push([x,y]);
          x0=Math.min(x0,x); x1=Math.max(x1,x);
          y0=Math.min(y0,y); y1=Math.max(y1,y);
        }
      }
      if (ring.length<6) return null;
      const center = axis.map((a,i)=>a*level+u[i]*(x0+x1)/2+v[i]*(y0+y1)/2);
      cuts.push({ring,center});
    }
    return {cuts,length,u,v};
  }

  // A minimum-area enclosing rectangle has one side on a convex hull edge.
  function rectangle(ring,u,v) {
    ring.sort(([x,y],[a,b])=>x-a || y-b);
    function chain(points) {
      const hull = [];
      for (const p of points) {
        while (hull.length>=2) {
          const [x,y]=hull[hull.length-2], [a,b]=hull[hull.length-1];
          if ((a-x)*(p[1]-y)>(b-y)*(p[0]-x)) break;
          hull.pop();
        }
        hull.push(p);
      }
      hull.pop();
      return hull;
    }
    const hull = chain(ring).concat(chain(ring.reverse()));
    let best = Infinity, dims = [0,0], axes;
    for (let i=0;i<hull.length;i++) {
      const [x,y]=hull[i], [a,b]=hull[(i+1)%hull.length];
      const n=Math.hypot(a-x,b-y), c=(a-x)/n, s=(b-y)/n;
      let l=Infinity,r=-Infinity,t=Infinity,d=-Infinity;
      for (const [X,Y] of hull) {
        const u=c*X+s*Y, v=c*Y-s*X;
        l=Math.min(l,u); r=Math.max(r,u); t=Math.min(t,v); d=Math.max(d,v);
      }
      if ((r-l)*(d-t)<best) {
        best=(r-l)*(d-t);
        dims = [r-l,d-t];
        axes = [u.map((z,j)=>c*z+s*v[j]),u.map((z,j)=>c*v[j]-s*z)];
        if (Math.abs(c)<Math.abs(s)) { dims.reverse(); axes.reverse(); }
      }
    }
    return {dims,axes};
  }

  function measure(p,m,source) {
    const world = p.vertices.map(v=>G.transformPoint(v,p.rotation,p.position,m));
    const mean = [0,0,0];
    for (const v of world) for (let i=0;i<3;i++) mean[i]+=v[i]/world.length;
    const points = world.map(v=>sub(v,mean));
    let axis = principal(points);
    // Refit to section centers so uneven tessellation does not tilt the plane.
    for (let i=0;i<2;i++) {
      const pass = slice(points,p.faces,axis);
      if (!pass) return null;
      axis = unit(sub(pass.cuts[2].center,pass.cuts[0].center));
    }
    const result = slice(points,p.faces,axis);
    if (!result) return null;
    const {cuts,length,u,v} = result;
    const boxes = cuts.map(c=>rectangle(c.ring,u,v));
    if (boxes.some(b=>!b.axes)) return null;
    const axes = boxes[1].axes;
    const sizes = boxes.map(b=>Math.abs(dot(b.axes[0],axes[0]))>.70710678 ?
      b.dims : b.dims.reverse());
    const dims = [0,1].map(i=>median(sizes.map(s=>s[i])));
    const wide = Math.max(...dims), thin = Math.min(...dims);
    if (!(thin>1e-6 && Number.isFinite(wide))) return null;
    if (source) {
      if (length<4*wide || wide>4*thin || sizes.some(s=>s.some((x,i)=>Math.abs(x/dims[i]-1)>.45)))
        return null;
      // Reject bent frames, branches and large end plates outside the central shaft.
      for (const p of points) {
        const v=sub(p,cuts[1].center), h=dot(v,axis);
        if (dot(v,v)-h*h > (1.35*wide)**2) return null;
      }
      if (!connected(p)) return null;
    }
    return {dims,vertical:Math.abs(axis[2]),points,axes};
  }

  // Match width/thickness by corresponding vertex projections. A rigid roll
  // can swap the rectangle axes relative to world up without changing size.
  function matched(src,dst) {
    const score = (a,b)=>{
      let xx=0, yy=0, xy=0;
      for (let i=0;i<src.points.length;i++) {
        const x=dot(src.points[i],a), y=dot(dst.points[i],b);
        xx+=x*x; yy+=y*y; xy+=x*y;
      }
      return Math.abs(xy)/Math.sqrt(xx*yy);
    };
    const [a,b]=src.axes, [c,d]=dst.axes;
    return score(a,c)+score(b,d)>=score(a,d)+score(b,c) ? dst.dims : dst.dims.reverse();
  }

  function compare(beforeRecipe,afterRecipe,root_transform,{seatId,armIds=[]}={}) {
    const parts=[], warnings=[];
    if (beforeRecipe.parts.length!==afterRecipe.parts.length) throw Error('調整前後零件數量不同。');
    for (const [i,p] of beforeRecipe.parts.entries()) {
      const q=afterRecipe.parts[i], id=p.id;
      if (id!==q.id || p.kind!=='mesh' || q.kind!=='mesh' || p.vertices.length!==q.vertices.length ||
          p.faces.length!==q.faces.length || (p.faces!==q.faces && p.faces.some((f,j)=>
            f.length!==3 || q.faces[j].length!==3 || f.some((v,k)=>v!==q.faces[j][k]))))
        throw Error(id+' 的零件順序或三角網格拓撲已改變。');
      if (id===seatId) continue;
      const src=measure(p,root_transform,true);
      if (!src) continue;
      const kind=armIds.includes(id) ? 'arm' : src.vertical>=.7 ? 'leg' : src.vertical<=.4 ? 'rail' : null;
      if (!kind) continue;
      const dst=measure(q,root_transform,false);
      if (!dst) { warnings.push(id+' 調整後無法量測截面。'); continue; }
      const before=src.dims, after=matched(src,dst);
      const change=Math.max(...before.map((x,j)=>Math.abs(after[j]/x-1)));
      parts.push({id,kind,before,after,change});
      if (change>.1+1e-10) {
        const label={arm:'扶手',leg:'腳柱',rail:'橫撐'}[kind];
        warnings.push(label+' '+id+' 的截面寬度或厚度變化達 '+(change*100).toFixed(1)+'%，超過 10%。');
      }
    }
    return {parts,warnings};
  }
  return {compare};
});
