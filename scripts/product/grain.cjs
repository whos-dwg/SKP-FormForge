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
function sections(triangles, k) {
  const {center, span} = bounds(triangles.flat())[k];
  const rows = [];
  for (let i = -6; i <= 6; ++i) {
    const t = center + i * span / 14;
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
    const dx = h-center(1), dy = w-center(2);
    // Radial intersection with a reference rectangle. Arc distance is linear
    // along each flat side and agrees at all four corners modulo the perimeter.
    const scale = Math.max(Math.abs(dx)/a, Math.abs(dy)/b, 1e-10);
    const X = dx/scale, Y = dy/scale;
    let v;
    if (Math.abs(dx)*b >= Math.abs(dy)*a) v = dx >= 0 ? Y : 2*(a+b)-Y;
    else v = dy >= 0 ? a+b-X : 3*(a+b)+X;
    return [u, v < 0 ? v+perimeter : v];
  }

  return rotated.map(tri => {
    const n = cross(sub(tri[1],tri[0]), sub(tri[2],tri[0]));
    const uv = tri.map(unwrap);
    const vs = uv.map(p => p[1]).sort((s,t) => s-t);
    // Cut the largest empty arc, so triangles straddling zero stay short.
    const gaps = [vs[1]-vs[0], vs[2]-vs[1], perimeter+vs[0]-vs[2]];
    const gap = Math.max(...gaps);
    if (Math.abs(n[0]) > 0.85*Math.hypot(...n)) {
      return tri.map(([,h,w]) => [h/780,w/205]);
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
      return tri.map(p => [p[0]/780,sign*p[side]/205]);
    }
    return mapped.map(([u,v]) => [u/780,v/205]);
  });
}

function project(part) {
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

module.exports = {project};
