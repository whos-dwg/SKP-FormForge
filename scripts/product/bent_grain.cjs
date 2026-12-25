'use strict';

const grain = require('./grain.cjs');

// POANG side elevation in mm, relative to the upright and mid-height.
// Cubic spans run from the runner tip up to the rear of the arm.
function spine(sy, sz) {
  const points = [[640,-304]];
  function span(a,b,c) {
    const start = points.at(-1);
    for (let i=1; i<=48; i++) {
      const t=i/48, r=1-t;
      points.push(start.map((v,k)=>r**3*v+3*r*r*t*a[k]+3*r*t*t*b[k]+t**3*c[k]));
    }
  }
  span([450,-304],[215,-307],[82,-307]);
  span([35,-307],[19,-294],[10,-225]);
  span([0,-160],[-5,35],[5,95]);
  span([11,131],[33,144],[78,151]);
  span([192,168],[389,194],[465,205]);
  span([542,216],[548,271],[604,333]);

  let u=0;
  const path = points.map(([y,z])=>[y*sy,z*sz]);
  return path.map(([y,z],i)=>{
    const prev=path[Math.max(0,i-1)], next=path[Math.min(i+1,path.length-1)];
    u+=Math.hypot(y-prev[0],z-prev[1]);
    const dy=next[0]-prev[0], dz=next[1]-prev[1], len=Math.hypot(dy,dz);
    return {y,z,u,ty:dy/len,tz:dz/len};
  });
}

function station(path,y,z) {
  let nearest=0, best=Infinity;
  path.forEach((p,i)=>{
    const d=(p.y-y)**2+(p.z-z)**2;
    if (d<best) {best=d; nearest=i;}
  });
  const along=p=>(y-p.y)*p.ty+(z-p.z)*p.tz;
  const across=p=>(z-p.z)*p.ty-(y-p.y)*p.tz;
  const a=path[nearest], da=along(a);
  const b=path[nearest+(da<0?-1:1)];
  if (!b) return [a.u+da,across(a)];
  const t=Math.min(1,Math.abs(da)/(Math.abs(da)+Math.abs(along(b)) || 1));
  return [a.u+t*(b.u-a.u),across(a)*(1-t)+across(b)*t];
}

function project(part) {
  if (!['part_03','part_04'].includes(part.id)) return grain.project(part);
  const {vertices,faces}=part;
  const range=values=>[Math.min(...values),Math.max(...values)];
  const [lo,hi]=range(vertices.map(p=>p[2]));
  const mid=(lo+hi)/2, sz=(hi-lo)/640;
  const shaft=vertices.filter(p=>Math.abs(p[2]-mid)<30*sz);
  if (!shaft.length) return grain.project(part);
  // Ignore isolated scan bumps on the upright.
  const xs=shaft.map(p=>p[0]).sort((a,b)=>a-b);
  const trim=Math.floor(xs.length*0.05);
  const left=xs[trim], right=xs[xs.length-1-trim];
  const [front,back]=range(shaft.map(p=>p[1]));
  const cx=(left+right)/2, cy=(front+back)/2;
  const sy=(Math.max(...vertices.map(p=>p[1]))-cy)/609;
  const a=(right-left)/2, b=13.5*sz;
  if (!(a>24 && a<40 && sy>0.9 && sy<1.15 && sz>0.9 && sz<1.1))
    return grain.project(part);
  const path=spine(sy,sz), perimeter=4*(a+b);
  const uv=vertices.map(([x,y,z])=>{
    const [u,h]=station(path,y-cy,z-mid);
    const w=x-cx;
    // Unroll the rectangular section, placing the cut on a narrow edge.
    const scale=Math.max(Math.abs(w)/a,Math.abs(h)/b,1e-9);
    let v;
    if (Math.abs(w)*b>=Math.abs(h)*a) v=w>=0?h/scale:2*(a+b)-h/scale;
    else v=h>=0?a+b-w/scale:3*(a+b)+w/scale;
    return [u,v<0?v+perimeter:v];
  });
  const branch=[], result=faces.map((face,i)=>{
    if (Math.abs(face.reduce((s,j)=>s+vertices[j][0]-cx,0)/3)>a+5) {
      branch.push(i);
      return null;
    }
    const wrap=Math.max(...face.map(j=>uv[j][1]))-Math.min(...face.map(j=>uv[j][1]))>perimeter/2;
    return face.map(j=>{
      const [u,v]=uv[j];
      // The renderer samples at y = -v, as in grain.cjs.
      return [u/780,(wrap && v<perimeter/2?v+perimeter:v)/205];
    });
  });
  grain.project({vertices,faces:branch.map(i=>faces[i])}).forEach((tri,i)=>{result[branch[i]]=tri;});
  return result;
}

module.exports={project};


