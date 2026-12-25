(function(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WoodPath = factory();
})(typeof window === 'undefined' ? globalThis : window, function() {
'use strict';

// Work in mm. Cyclic coordinate permutations keep the transverse frame right handed.
const median = a => a.sort((x, y) => x - y)[a.length >> 1];
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
const sub = (a, b) => a.map((x, i) => x - b[i]);
const cross = (a, b) => a.map((_, i) =>
  a[(i+1)%3]*b[(i+2)%3] - a[(i+2)%3]*b[(i+1)%3]);
const unit = a => a.map(x => x / Math.hypot(...a));
const axes = [0, 1, 2];

function bounds(points) {
  return axes.map(i => {
    let lo = Infinity, hi = -Infinity;
    for (const p of points) {
      lo = Math.min(lo, p[i]);
      hi = Math.max(hi, p[i]);
    }
    return {center: (lo + hi)/2, span: hi - lo};
  });
}

// Section planes avoid bias from dense bevels or uneven triangle subdivisions.
function sections(triangles, k, count=13) {
  const {center, span} = bounds(triangles.flat())[k];
  const rows = [];
  for (let i = -(count>>1); i <= count>>1; ++i) {
    const t = center + i * span / (count+1);
    const points = [];
    for (const tri of triangles) {
      for (let j = 0; j < 3; ++j) {
        const a = tri[j], b = tri[(j+1)%3];
        if ((a[k] < t) === (b[k] < t)) continue;
        const f = (t-a[k]) / (b[k]-a[k]);
        points.push(a.map((x, d) => x + f*(b[d]-x)));
      }
    }
    if (points.length) rows.push({t, box: bounds(points)});
  }
  return rows;
}

// Radially project to a rectangular section, then walk its perimeter.
// The cut lies halfway along one side, away from the rounded corners.
function around(dx,dy,a,b) {
  const scale=Math.max(Math.abs(dx)/a,Math.abs(dy)/b,1e-10);
  const x=dx/scale, y=dy/scale;
  let v;
  if (Math.abs(dx)*b>=Math.abs(dy)*a) v=dx>=0?y:2*(a+b)-y;
  else v=dy>=0?a+b-x:3*(a+b)+x;
  return v<0?v+4*(a+b):v;
}
function frame(triangles, k) {
  const rows = sections(triangles, k);
  // Median pairwise slopes tolerate angled ends and a joint near one end.
  const direction = unit(axes.map(d => {
    if (d === k) return 1;
    const slopes = rows.flatMap((a, i) => rows.slice(i+1).map(b =>
      (b.box[d].center-a.box[d].center)/(b.t-a.t)));
    return median(slopes) || 0;
  }));
  const x = unit(cross(axes.map(i => +(i === (k+2)%3)), direction));
  const y = cross(direction, x);
  const local = p => [dot(p, direction), dot(p, x), dot(p, y)];
  const rotated = triangles.map(tri => tri.map(local));
  const slices = sections(rotated, 0);
  const box = bounds(rotated.flat());
  if (!slices.length) slices.push({t:box[0].center, box});
  const [a,b] = [1,2].map(i => Math.max(0.01, median(slices.map(s => s.box[i].span))/2));
  const perimeter = 4*(a+b);

  function unwrap([u, h, w]) {
    let j = slices.findIndex(s => s.t >= u);
    if (j < 0) j = slices.length;
    const l = slices[Math.max(0,j-1)], r = slices[Math.min(j,slices.length-1)];
    const f = l === r ? 0 : (u-l.t)/(r.t-l.t);
    const center = i => (1-f)*l.box[i].center + f*r.box[i].center;
    return [u, around(h-center(1),w-center(2),a,b)];
  }

  return rotated.map(tri => {
    const n = cross(sub(tri[1],tri[0]), sub(tri[2],tri[0]));
    const uv = tri.map(unwrap);
    const vs = uv.map(p => p[1]).sort((s,t) => s-t);
    // Cut the largest empty arc, so triangles straddling zero stay short.
    const gaps = [vs[1]-vs[0], vs[2]-vs[1], perimeter+vs[0]-vs[2]];
    const gap = Math.max(...gaps);
    if (Math.abs(n[0]) > 0.85*Math.hypot(...n)) {
      return tri.map(([,h,w]) => [h,w]);
    }
    const start = vs[(gaps.indexOf(gap)+1)%3];
    const mapped = uv.map(([u,v]) => [u, v < start ? v+perimeter : v]);
    const [du,dv] = sub(mapped[1],mapped[0]);
    const [su,sv] = sub(mapped[2],mapped[0]);
    const ratio = Math.abs(du*sv-dv*su)/Math.hypot(...n);
    // Near a hole, joint or truncated end the radial map can be singular.
    // Preserve the longitudinal coordinate and project onto the local side.
    if (gap < perimeter/2 || ratio < 0.05 || ratio > 5) {
      const side = Math.abs(n[1]) > Math.abs(n[2]) ? 2 : 1;
      const sign = Math.sign(side === 2 ? n[1] : -n[2]) || 1;
      return tri.map(p => [p[0],sign*p[side]]);
    }
    return mapped;
  });
}

function straight(part) {
  const triangles = part.faces.map(face => face.map(i => part.vertices[i]));
  if (!triangles.length) return [];
  const box = bounds(triangles.flat());
  const [k,d] = [...axes].sort((a,b) => box[b].span-box[a].span);
  // Separate a pronounced transverse branch only if most sections form
  // a narrow shaft. Leave modest taper and curved rails in a single chart.
  if (box[d].span > 0.45*box[k].span) {
    const rows = sections(triangles,k);
    const width = median(rows.map(r => r.box[d].span));
    const shaft = rows.filter(r => r.box[d].span < 1.6*width);
    if (width > 0 && shaft.length >= 8 && box[d].span > 4*width) {
      const first = shaft[0], last = shaft[shaft.length-1];
      const slope = (last.box[d].center-first.box[d].center)/(last.t-first.t);
      const groups = [[],[]], result = [];
      triangles.forEach((tri,i) => {
        const offset = tri.reduce((s,p) => s+p[d]-first.box[d].center-slope*(p[k]-first.t),0)/3;
        groups[+(Math.abs(offset) > 0.65*width)].push(i);
      });
      if (groups.every(g => g.length >= 4)) {
        groups.forEach((g,j) => frame(g.map(i => triangles[i]), j ? d : k)
          .forEach((uv,i) => { result[g[i]] = uv; }));
        return result;
      }
    }
  }
  return frame(triangles,k);
}



// Fit a U-shaped side frame in local YZ. At mid-height there must be
// just one narrow upright. Its X interval excludes transverse rails.
function infer(part) {
  const triangles = part.faces.map(face => face.map(i => part.vertices[i]));
  const [,Y,Z] = bounds(triangles.flat());
  const size = Math.min(Y.span,Z.span);
  if (!(size > 0) || Math.max(Y.span,Z.span) > 3*size) return null;
  const rows = sections(triangles,2).filter(s => Math.abs(s.t-Z.center)<0.15*Z.span);
  if (rows.length < 4) return null;
  const typical = f => median(rows.map(r => f(r.box)));
  const cx = typical(box => box[0].center), a = typical(box => box[0].span)/2;
  const b = typical(box => box[1].span)/2;
  const front = typical(box => box[1].center);
  if (!(a>0 && a<size*.2 && b>0 && b<size*.09 && Math.abs(front-Y.center)>.25*Y.span)) return null;
  const sign = Math.sign(Y.center-front);
  const oy = Y.center+sign*.26*Y.span, oz = Z.center-.1*Z.span;
  const included = p => Math.abs(p[0]-cx) <= a*1.2;
  const edges = [];
  for (const tri of triangles) for (let j=0;j<3;j++) {
    const p=tri[j], q=tri[(j+1)%3];
    if (included(p) && included(q)) edges.push([p,q]);
  }

  // Sweep from the lower tip around the upright to the upper tip.
  // Intersect edges, not just vertices, to include long unsplit faces.
  const samples=[];
  for (let i=-120; i<=120; i++) {
    const theta=i*Math.PI/120, dy=-sign*Math.cos(theta), dz=Math.sin(theta);
    let lo=Infinity, hi=-Infinity;
    for (const [p,q] of edges) {
      const h=(p[2]-oz)*dy-(p[1]-oy)*dz, k=(q[2]-oz)*dy-(q[1]-oy)*dz;
      if ((h<0)===(k<0)) continue;
      const t=h/(h-k);
      const r=(p[1]-oy+t*(q[1]-p[1]))*dy+(p[2]-oz+t*(q[2]-p[2]))*dz;
      if (r>0) { lo=Math.min(lo,r); hi=Math.max(hi,r); }
    }
    if (hi<lo) continue;
    if (lo<size*.1 || hi-lo>6*b) continue;
    const radius=(lo+hi)/2;
    samples.push({i,y:oy+dy*radius,z:oz+dz*radius});
  }
  if (samples.length<120 || samples[0].i>=-64 || samples.at(-1).i<=64) return null;
  const smooth=samples.map((point,i)=>{
    const near=samples.slice(Math.max(0,i-2),i+3);
    const mean=d=>near.reduce((s,p)=>s+p[d],0)/near.length;
    return {y:mean('y'),z:mean('z')};
  });
  let u=0;
  const path=[];
  for (let i=0;i<smooth.length;i++) {
    const {y,z}=smooth[i], prev=smooth[Math.max(0,i-1)], next=smooth[Math.min(i+1,smooth.length-1)];
    const dy=next.y-prev.y,dz=next.z-prev.z,len=Math.hypot(dy,dz);
    const step=Math.hypot(y-prev.y,z-prev.z);
    if (!len || step>size*.12 || (i && samples[i].i-samples[i-1].i>4)) return null;
    u+=step;
    path.push({y,z,u,ty:dy/len,tz:dz/len});
  }
  return {cx,a,b,path};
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


function bent(part) {
  const fit=infer(part);
  if (!fit) return null;
  const {cx,a,b,path}=fit, perimeter=4*(a+b);
  const {vertices,faces}=part;
  const uv=vertices.map(([x,y,z])=>{
    const [u,h]=station(path,y,z), w=x-cx;
    return [u,around(w,h,a,b)];
  });
  const branch=[], result=faces.map((face,i)=>{
    if (Math.abs(face.reduce((s,j)=>s+vertices[j][0]-cx,0)/3)>a*1.16) {
      branch.push(i);
      return null;
    }
    const vs=face.map(j=>uv[j][1]);
    const wrap=Math.max(...vs)-Math.min(...vs)>perimeter/2;
    return face.map(j=>{
      const [u,v]=uv[j];
      return [u,wrap && v<perimeter/2?v+perimeter:v];
    });
  });
  straight({vertices,faces:branch.map(i=>faces[i])}).forEach((tri,i)=>{result[branch[i]]=tri;});
  return result;
}

// Wide parts that one swept section cannot describe: a solid board, a loop or U of rails seen
// from above, and a rail bowed in plan. Grain runs along the texture's U, so what shows is the
// direction of constant V; each rule keeps those lines on the part's own run.
function faceData(part) {
  return part.faces.map(face => {
    const tri = face.map(i => part.vertices[i]);
    const n = cross(sub(tri[1],tri[0]), sub(tri[2],tri[0]));
    const area = Math.hypot(...n)/2;
    return {tri, area, n:area ? n.map(x => x/(2*area)) : [0,0,1],
      centre:axes.map(i => (tri[0][i]+tri[1][i]+tri[2][i])/3)};
  });
}

// Area-weighted principal axes, longest first (Jacobi rotations of the covariance).
function principal(faces) {
  const total = faces.reduce((s,f) => s+f.area,0);
  const mean = axes.map(i => faces.reduce((s,f) => s+f.area*f.centre[i],0)/total);
  const c = axes.map(i => axes.map(j => faces.reduce((s,f) =>
    s+f.area*(f.centre[i]-mean[i])*(f.centre[j]-mean[j]),0)));
  const v = axes.map(i => axes.map(j => +(i===j)));
  for (let sweep=0; sweep<24; sweep++) for (const [p,q] of [[0,1],[0,2],[1,2]]) {
    const t = Math.atan2(2*c[p][q],c[q][q]-c[p][p])/2, cs=Math.cos(t), sn=Math.sin(t);
    for (const m of [c,v]) for (const row of m) [row[p],row[q]] = [cs*row[p]-sn*row[q],sn*row[p]+cs*row[q]];
    [c[p],c[q]] = [axes.map(k => cs*c[p][k]-sn*c[q][k]),axes.map(k => sn*c[p][k]+cs*c[q][k])];
  }
  return axes.map(i => ({weight:c[i][i], axis:v.map(row => row[i])})).sort((a,b) => b.weight-a.weight).map(e => {
    const t = faces.flatMap(f => f.tri.map(p => dot(p,e.axis)));
    return {axis:e.axis, span:Math.max(...t)-Math.min(...t)};
  });
}

// Each rule returns, per face, the UV in mm and the direction the grain should take.
function board(faces,[first,second,third]) {
  // A clearly longer side wins; a near-square board runs across the piece's width (X).
  let D = first.axis;
  if (first.span < 1.15*second.span) {
    const n = third.axis, x = [1,0,0].map((a,i) => a-n[0]*n[i]);
    if (Math.hypot(...x) > .7) D = unit(x);
  }
  const N = unit(sub(third.axis, D.map(a => a*dot(D,third.axis))));
  const E = cross(N,D);
  return faces.map(f => {
    const w = [D,E,N].map(a => Math.abs(dot(f.n,a)));
    const [U,V] = w[2] >= Math.max(w[0],w[1]) ? [D,E] : w[1] >= w[0] ? [D,N] : [E,N];
    return {uv:f.tri.map(p => [dot(p,U),dot(p,V)]), want:D};
  });
}

function walls(faces) {
  const upright = faces.filter(f => Math.abs(f.n[2]) < .7);
  const nearest = f => {
    let best, d = Infinity;
    for (const w of upright) {
      const q = (w.centre[0]-f.centre[0])**2+(w.centre[1]-f.centre[1])**2;
      if (q < d) {d = q; best = w;}
    }
    return best;
  };
  return faces.map(f => {
    const wall = Math.abs(f.n[2]) < .7;
    const n = wall ? f.n : nearest(f).n;
    const d = Math.abs(n[0]) > Math.abs(n[1]) ? [0,1,0] : [1,0,0];
    const across = d[0] ? 1 : 0;
    return {uv:f.tri.map(p => [dot(p,d),p[wall ? 2 : across]]), want:d};
  });
}

function bowed(faces,box) {
  const k = box[0].span >= box[1].span ? 0 : 1, o = 1-k;
  const rows = sections(faces.map(f => f.tri),k,39);
  if (rows.length < 6) return null;
  const centre = rows.map((r,i) => {
    const near = rows.slice(Math.max(0,i-2),i+3);
    return near.reduce((s,q) => s+q.box[o].center,0)/near.length;
  });
  const slope = rows.map((r,i) => {
    const a = Math.max(0,i-3), b = Math.min(rows.length-1,i+3);
    return (centre[b]-centre[a])/(rows[b].t-rows[a].t);
  });
  const rise = median(rows.flatMap((a,i) => rows.slice(i+1).map(b => (b.box[2].center-a.box[2].center)/(b.t-a.t))));
  const along = [0];
  for (let i=1; i<rows.length; i++) along.push(along[i-1]+Math.hypot(rows[i].t-rows[i-1].t,centre[i]-centre[i-1]));
  // Spine under a point: position, plan slope, distance travelled.
  const at = t => {
    let i = 0;
    while (i < rows.length-2 && t > rows[i+1].t) i++;
    const step = rows[i+1].t-rows[i].t, f = Math.max(0,Math.min(1,(t-rows[i].t)/step));
    const m = slope[i]+(slope[i+1]-slope[i])*f;
    // Past the end slices the spine continues straight along its last slope.
    const beyond = t-(rows[i].t+f*step);
    return {m, c:centre[i]+(centre[i+1]-centre[i])*f+m*beyond,
      s:along[i]+f*(along[i+1]-along[i])+beyond*Math.hypot(1,m)};
  };
  return faces.map(f => {
    const {m} = at(f.centre[k]);
    const T = [0,0,0]; T[k] = 1; T[o] = m; T[2] = rise;
    const want = unit(T), end = Math.abs(dot(f.n,want)) > .7;
    const flat = Math.abs(f.n[2]) >= .7;
    return {uv:f.tri.map(p => {
      const q = at(p[k]), across = (p[o]-q.c)/Math.hypot(1,q.m), up = p[2]-rise*p[k];
      return end ? [across,up] : [q.s,flat ? across : up];
    }), want};
  });
}

function wide(part) {
  const faces = faceData(part);
  if (faces.some(f => !(f.area > 0))) return null;
  const box = bounds(faces.flatMap(f => f.tri));
  const [w,d,h] = box.map(b => b.span);
  const total = faces.reduce((s,f) => s+f.area,0);
  const inner = faces.reduce((s,f) => s+(Math.abs(f.centre[0]-box[0].center) < .2*w &&
    Math.abs(f.centre[1]-box[1].center) < .2*d ? f.area : 0),0);
  const sum = list => list.reduce((s,f) => s+f.area,0);
  const upright = faces.filter(f => Math.abs(f.n[2]) < .7);
  // Flat and broad in plan, and either empty in the middle or mostly upright walls: rails, not a board.
  if (h < .5*Math.min(w,d) && Math.min(w,d) > .3*Math.max(w,d) && upright.length &&
      (inner < .03*total || sum(upright) > .35*total)) {
    const square = upright.filter(f => Math.max(Math.abs(f.n[0]),Math.abs(f.n[1]))/Math.hypot(f.n[0],f.n[1]) > .985);
    return sum(square) > .7*sum(upright) ? walls(faces) : bowed(faces,box);
  }
  const frames = principal(faces);
  // A board fills its own outline; a bent strip is thin and broad in its box but mostly empty.
  if (frames[2].span < .35*frames[1].span && frames[1].span > 60 &&
      total > .9*frames[0].span*frames[1].span) return board(faces,frames);
  return null;
}

// Area-weighted median and 90th percentile, in degrees, of the grain's deviation from `wanted`.
function deviation(part,mapping,wanted) {
  const list = [];
  faceData(part).forEach((f,i) => {
    const want = wanted[i];
    if (!f.area || Math.abs(dot(want,f.n)) > .7) return;
    const [a,b,c] = mapping[i], e = sub(f.tri[1],f.tri[0]), g = sub(f.tri[2],f.tri[0]);
    const dv = [b[1]-a[1],c[1]-a[1]], du = [b[0]-a[0],c[0]-a[0]];
    const det = du[0]*dv[1]-du[1]*dv[0];
    const flow = e.map((x,k) => (x*dv[1]-g[k]*dv[0])/det);
    const flat = want.map((x,k) => x-f.n[k]*dot(want,f.n));
    const cos = Math.abs(dot(flow,flat))/(Math.hypot(...flow)*Math.hypot(...flat));
    list.push([det && Number.isFinite(cos) ? Math.acos(Math.min(1,cos))*180/Math.PI : 90, f.area]);
  });
  if (!list.length) return {median:0,p90:0};
  list.sort((a,b) => a[0]-b[0]);
  const total = list.reduce((s,x) => s+x[1],0);
  const at = q => {let sum=0; for (const [angle,area] of list) if ((sum+=area) >= q*total) return angle; return list.at(-1)[0];};
  return {median:at(.5), p90:at(.9)};
}
const passes = d => d.median <= 5 && d.p90 <= 20;

// The swept mapping stays wherever it already follows the part; only a failing one is replaced.
function follow(part,mapping) {
  const rule = wide(part);
  if (!rule) return mapping;
  const wanted = rule.map(f => f.want);
  const before = deviation(part,mapping,wanted);
  if (passes(before)) return mapping;
  const next = rule.map(f => f.uv);
  const after = deviation(part,next,wanted);
  return after.p90 < before.p90 && after.median <= before.median+1 ? next : mapping;
}

// Returns null for an invalid mesh or unrecognised bend. No implicit mode change.
function project(part,{mode='straight',length=780,width=205}={}) {
  if (![length,width].every(n=>Number.isFinite(n)&&n>0) ||
      !['bent','straight'].includes(mode) || !Array.isArray(part?.vertices) ||
      !Array.isArray(part.faces) || !part.faces.length ||
      !part.vertices.every(p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite)) ||
      !part.faces.every(f=>Array.isArray(f)&&f.length===3&&f.every(j=>Number.isInteger(j)&&part.vertices[j]))) return null;
  const mapping=mode==='bent'?bent(part):follow(part,straight(part));
  if (!mapping) return null;
  for (let i=0;i<mapping.length;i++) {
    const [a,b,c]=part.faces[i].map(j=>part.vertices[j]);
    const n=cross(sub(b,a),sub(c,a)), area=Math.hypot(...n);
    if (!(area>0)) return null;
    const [p,q,r]=mapping[i];
    const [x,y]=sub(q,p),[s,t]=sub(r,p);
    const ratio=Math.abs(x*t-y*s)/area;
    // End caps and re-entrant joints can collapse onto a single UV line.
    if (!(ratio>.05 && ratio<5)) {
      const axis=axes.reduce((k,j)=>Math.abs(n[j])>Math.abs(n[k])?j:k);
      mapping[i]=[a,b,c].map(v=>[v[(axis+1)%3],v[(axis+2)%3]]);
    }
    mapping[i]=mapping[i].map(([u,v])=>[u/length,v/width]);
    if (!mapping[i].every(pair=>pair.every(Number.isFinite))) return null;
  }
  return mapping;
}
return {project};
});
