/* Geometric distance and contact on closed triangle meshes. Units are those of the input vertices. */
(function (root) {
  'use strict';
  const sub = (a, b) => a.map((x, i) => x - b[i]);
  const add = (a, b) => a.map((x, i) => x + b[i]);
  const mul = (a, s) => a.map(x => x * s);
  const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
  const cross = ([x,y,z], [a,b,c]) => [y*c-z*b,z*a-x*c,x*b-y*a];
  const norm = a => Math.hypot(...a);
  const unit = a => mul(a, 1/(norm(a) || 1));
  const clamp = (x, low, high) => Math.max(low, Math.min(high, x));

  function bounds(points) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (const p of points) for (let i = 0; i < 3; i++) {
      lo[i] = Math.min(lo[i], p[i]);
      hi[i] = Math.max(hi[i], p[i]);
    }
    return {lo, hi};
  }

  function separation(a, b) {
    let distance = 0;
    for (let i = 0; i < 3; i++) distance += Math.max(0, a.lo[i]-b.hi[i], b.lo[i]-a.hi[i])**2;
    return distance;
  }

  function squared(p, box) {
    return separation({lo:p, hi:p}, box);
  }

  function bvh(faces) {
    if (!faces.length) return null;
    const lo = [Infinity,Infinity,Infinity], hi = [-Infinity,-Infinity,-Infinity];
    for (const face of faces) for (let k=0;k<3;k++) {
      lo[k] = Math.min(lo[k], face.lo[k]);
      hi[k] = Math.max(hi[k], face.hi[k]);
    }
    if (faces.length <= 8) return {lo,hi,faces};
    const width = sub(hi,lo), axis = width.indexOf(Math.max(...width));
    faces.sort((a,b) => a.lo[axis]+a.hi[axis]-b.lo[axis]-b.hi[axis]);
    const middle = faces.length >> 1;
    return {lo, hi, children:[bvh(faces.slice(0,middle)),bvh(faces.slice(middle))]};
  }

  function mesh(vertices, faces) {
    const triangles = faces.map(f => {
      const p = f.map(i => vertices[i]);
      return {...bounds(p), p, indices:f};
    });
    return {vertices, triangles, tree:bvh(triangles.slice())};
  }

  function nearestSegment(p, a, b) {
    const direction = sub(b,a);
    return add(a, mul(direction, clamp(dot(sub(p,a),direction)/(dot(direction,direction)||1),0,1)));
  }

  function nearestTriangle(p, tri) {
    const [a,b,c] = tri.p;
    const ab=sub(b,a), ac=sub(c,a), n=cross(ab,ac), det=dot(n,n);
    if (det>1e-16) {
      const v=sub(p,a), s=dot(cross(v,ac),n)/det, t=dot(cross(ab,v),n)/det;
      if (s>=0 && t>=0 && s+t<=1) return add(a,add(mul(ab,s),mul(ac,t)));
    }
    const onEdges=[nearestSegment(p,a,b),nearestSegment(p,b,c),nearestSegment(p,c,a)];
    return onEdges.reduce((best,q)=>norm(sub(p,q))<norm(sub(p,best))?q:best);
  }

  function nearest(p, tree, radius = Infinity) {
    let hit = null, d2 = radius*radius;
    function visit(node) {
      if (!node || squared(p,node) > d2) return;
      if (node.faces) {
        for (const tri of node.faces) {
          if (squared(p,tri) > d2) continue;
          const q=nearestTriangle(p,tri), v=sub(q,p), score=dot(v,v);
          if (score<=d2) { d2=score; hit=q; }
        }
        return;
      }
      const [a,b]=node.children;
      if (squared(p,a)<squared(p,b)) { visit(a); visit(b); }
      else { visit(b); visit(a); }
    }
    visit(tree);
    return hit && {point:hit, distance:Math.sqrt(d2)};
  }

  function rayBox(origin, direction, box, end) {
    let low=0, high=end;
    for (let k=0;k<3;k++) {
      if (Math.abs(direction[k])<1e-10) {
        if(origin[k] < box.lo[k]-1e-8 || origin[k] > box.hi[k]+1e-8) return false;
        continue;
      }
      const a=(box.lo[k]-origin[k])/direction[k], b=(box.hi[k]-origin[k])/direction[k];
      low=Math.max(low,Math.min(a,b)); high=Math.min(high,Math.max(a,b));
      if(high+1e-8<low)return false;
    }
    return true;
  }

  function rayTriangle(origin, direction, tri) {
    const [a,b,c]=tri.p, e1=sub(b,a), e2=sub(c,a);
    const h=cross(direction,e2), det=dot(e1,h);
    if(Math.abs(det)<1e-12)return Infinity;
    const off=sub(origin,a), u=dot(off,h)/det;
    if(u< -1e-8 || u>1+1e-8)return Infinity;
    const perpendicular=cross(off,e1), v=dot(direction,perpendicular)/det;
    if(v< -1e-8 || u+v>1+1e-8)return Infinity;
    return dot(e2,perpendicular)/det;
  }

  function hits(point, direction, tree, length) {
    const result=[];
    function visit(node) {
      if (!node || !rayBox(point,direction,node,length)) return;
      if (node.faces) {
        for (const tri of node.faces) {
          const t=rayTriangle(point,direction,tri);
          if (t>1e-6 && t<length+1e-6) result.push(t);
        }
      } else node.children.forEach(visit);
    }
    visit(tree);
    return result.sort((a,b)=>a-b).filter((v,i,a)=>!i||v-a[i-1]>1e-5);
  }

  const cast=unit([.743,.551,.384]);
  function inside(p, tree) {
    return !!tree && squared(p,tree)<1e-12 && hits(p,cast,tree,Infinity).length%2===1;
  }

  function nearestEdges(a,b,c,d) {
    const p=sub(b,a), q=sub(d,c), r=sub(a,c);
    const A=dot(p,p), B=dot(p,q), C=dot(q,q), D=dot(p,r), E=dot(q,r);
    const den=A*C-B*B;
    let s=den>1e-12 ? clamp((B*E-C*D)/den,0,1) : 0;
    let t=(B*s+E)/(C||1);
    if(t<0||t>1) { t=clamp(t,0,1); s=clamp((B*t-D)/(A||1),0,1); }
    const from=add(a,mul(p,s)),to=add(c,mul(q,t));
    return {from,to,distance:norm(sub(from,to))};
  }

  function triangleContact(a, b, clearance) {
    for (const [src,dst] of [[a,b],[b,a]]) {
      for(let i=0;i<3;i++) {
        const p=src.p[i],edge=sub(src.p[(i+1)%3],p);
        if(norm(sub(nearestTriangle(p,dst),p))<=clearance)return p;
        const crossing=rayTriangle(p,edge,dst);
        if(crossing>=0 && crossing<=1)return add(p,mul(edge,crossing));
      }
    }
    for(let i=0;i<3;i++)for(let j=0;j<3;j++) {
      const edge=nearestEdges(a.p[i],a.p[(i+1)%3],b.p[j],b.p[(j+1)%3]);
      if(edge.distance<=clearance)return edge.from;
    }
    return null;
  }

  // First provable contact within the stated clearance. Bounding boxes only cull.
  function contact(a,b,clearance,region=null) {
    if(!a||!b||separation(a,b)>clearance**2)return null;
    if(region&&(squared(region.point,a)>region.radius**2||squared(region.point,b)>region.radius**2))return null;
    if (a.faces && b.faces) {
      for (const x of a.faces) for (const y of b.faces) {
        if(separation(x,y)>clearance**2)continue;
        const match=triangleContact(x,y,clearance);
        if(match&&(!region||norm(sub(match,region.point))<=region.radius))return match;
      }
      return null;
    }
    const splitA=!a.faces && (b.faces || norm(sub(a.hi,a.lo))>=norm(sub(b.hi,b.lo)));
    for(const child of (splitA?a:b).children) {
      const match=splitA?contact(child,b,clearance,region):contact(a,child,clearance,region);
      if(match)return match;
    }
    return null;
  }

  // Closest points on disjoint face pairs, with a finite search range.
  function gap(a,b,maximum,accept=()=>true) {
    let score=maximum**2, result=null;
    function offer(from,to,distance) {
      const measure=distance??norm(sub(from,to));
      if(measure**2>=score||!accept(from,to))return;
      score=measure**2;result={from,to,distance:measure};
    }
    function search(x,y) {
      if(!x||!y||separation(x,y)>=score)return;
      if(x.faces&&y.faces) {
        for(const left of x.faces)for(const right of y.faces) {
          if(separation(left,right)>=score)continue;
          for(const p of left.p)offer(p,nearestTriangle(p,right));
          for(const p of right.p)offer(nearestTriangle(p,left),p);
          for(let i=0;i<3;i++)for(let j=0;j<3;j++){
            const e=nearestEdges(left.p[i],left.p[(i+1)%3],right.p[j],right.p[(j+1)%3]);
            offer(e.from,e.to,e.distance);
          }
        }
        return;
      }
      const splitLeft=!x.faces&&(y.faces||norm(sub(x.hi,x.lo))>=norm(sub(y.hi,y.lo)));
      const branch=splitLeft?x.children:y.children, leaf=splitLeft?y:x;
      const order=separation(branch[0],leaf)<=separation(branch[1],leaf)?branch:[branch[1],branch[0]];
      for(const child of order) {
        if(splitLeft)search(child,y);
        else search(x,child);
      }
    }
    search(a,b);
    return result;
  }

  const api={sub,add,mul,dot,cross,norm,unit,bounds,separation,mesh,bvh,nearest,hits,inside,contact,gap};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.MeshContact=api;
})(globalThis);
