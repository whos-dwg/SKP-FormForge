/* World-space seat surface estimate. Load after model_viewport.js. */
(function(root, factory) {
  if (typeof module === 'object' && module.exports)
    module.exports = factory(require('./model_viewport.js').geometry);
  else root.SeatSurface = factory(root.FurnitureGeometry);
})(typeof window === 'undefined' ? globalThis : window, function(G) {
  'use strict';

  // Each cell represents 1% of each projected cushion dimension.
  const N = 100;
  function raster(model, seatId, x0, y0, dx, dy) {
    const top = new Float64Array(N*N).fill(-Infinity);
    const other = new Float64Array(N*N).fill(-Infinity);
    const points = model.vertices.map(([x,y,z]) => [(x-x0)/dx-.5, (y-y0)/dy-.5, z]);
    // Bound work even for many overlapping, full-width triangles.
    let budget = 12000000;
    for (const {partId,indices} of model.triangles) {
      const a = points[indices[0]], b = points[indices[1]], c = points[indices[2]];
      const bx = b[0]-a[0], by = b[1]-a[1], cx = c[0]-a[0], cy = c[1]-a[1];
      const det = bx*cy-by*cx;
      if (Math.abs(det) < 1e-10) {
        // An upright mesh panel may have no projected area. Trace its
        // edges inside the grid so the upper silhouette still blocks cells.
        if (partId !== seatId) for (const [p,q] of [[a,b],[b,c],[c,a]]) {
          const axis = Math.abs(q[0]-p[0]) >= Math.abs(q[1]-p[1]) ? 0 : 1;
          const delta = q[axis]-p[axis];
          if (!delta) continue;
          const start = Math.max(0,Math.ceil(Math.min(p[axis],q[axis])));
          const end = Math.min(N-1,Math.floor(Math.max(p[axis],q[axis])));
          for (let k=start; k<=end; k++) {
            const t = (k-p[axis])/delta;
            const j = Math.round(p[1-axis]+t*(q[1-axis]-p[1-axis]));
            if (j<0 || j>=N) continue;
            const i = axis ? k*N+j : j*N+k;
            other[i] = Math.max(other[i],p[2]+t*(q[2]-p[2]));
          }
        }
        continue;
      }
      const left = Math.max(0, Math.ceil(Math.min(a[0],b[0],c[0])));
      const right = Math.min(N-1, Math.floor(Math.max(a[0],b[0],c[0])));
      const first = Math.max(0, Math.ceil(Math.min(a[1],b[1],c[1])));
      const last = Math.min(N-1, Math.floor(Math.max(a[1],b[1],c[1])));
      if (left > right || first > last) continue;
      budget -= (right-left+1)*(last-first+1);
      if (budget < 0) return null;
      const field = partId === seatId ? top : other;
      for (let y=first; y<=last; y++) for (let x=left; x<=right; x++) {
        const u = ((x-a[0])*cy-(y-a[1])*cx)/det;
        const v = ((y-a[1])*bx-(x-a[0])*by)/det;
        if (u < -1e-9 || v < -1e-9 || u+v > 1+1e-9) continue;
        const i = y*N+x;
        field[i] = Math.max(field[i], a[2]+u*(b[2]-a[2])+v*(c[2]-a[2]));
      }
    }
    return {top, other};
  }

  // Largest all-valid rectangle via a monotone stack of column heights.
  function largest(valid) {
    const heights = new Uint16Array(N+1);
    let best = null, area = 0;
    for (let y=0; y<N; y++) {
      const stack = [-1];
      for (let x=0; x<=N; x++) {
        heights[x] = x<N && valid(x,y) ? heights[x]+1 : 0;
        while (stack.length>1 && heights[stack[stack.length-1]] > heights[x]) {
          const h = heights[stack.pop()], left = stack[stack.length-1]+1;
          const w = x-left;
          if (w>=.3*N && h>=.3*N && w*h>area) {
            best = [left,y+1-h,x,y+1];
            area = w*h;
          }
        }
        stack.push(x);
      }
    }
    return area >= .2*N*N ? best : null;
  }

  function estimate(recipe, root_transform, selection) {
    if (!selection || !selection.seatId) return null;
    const model = G.buildRecipe(recipe, root_transform);
    const seat = model.parts.find(p => p.id === selection.seatId);
    if (!seat || model.warnings.length) return null;
    const {min:[x0,y0], size:[w,d]} = seat.bounds;
    const dx = w/N, dy = d/N;
    if (!(dx>0 && dy>0)) return null;
    // All non-seat parts, including unlabelled arms and backs, can obstruct.
    const fields = raster(model, seat.id, x0, y0, dx, dy);
    if (!fields) return null;
    const {top,other} = fields;
    // Compare adjacent samples for steps and holes. Estimate slope over a
    // wider baseline to avoid rejecting small facets on textured meshes.
    function slope(i, stride, pos, spacing) {
      let lo = 0, hi = 0;
      while (lo<2 && lo<pos && Number.isFinite(top[i-(lo+1)*stride])) lo++;
      while (hi<2 && hi<N-1-pos && Number.isFinite(top[i+(hi+1)*stride])) hi++;
      if (!lo && !hi) return Infinity;
      if ((lo && Math.abs(top[i]-top[i-stride]) > spacing) ||
          (hi && Math.abs(top[i]-top[i+stride]) > spacing)) return Infinity;
      return (top[i+hi*stride]-top[i-lo*stride])/((hi+lo)*spacing);
    }
    const rect = largest((x,y) => {
      const i = y*N+x;
      if (!Number.isFinite(top[i]) || other[i] > top[i]+1e-6) return false;
      const sx = slope(i,1,x,dx), sy = slope(i,N,y,dy);
      return sx*sx+sy*sy <= .36;
    });
    if (!rect) return null;
    const [l,b,r,t] = rect, samples = [];
    for (let y=b; y<t; y++) for (let x=l; x<r; x++) samples.push(top[y*N+x]);
    samples.sort((a,b) => a-b);
    const mid = samples.length >> 1;
    const height = (samples[mid]+samples[(samples.length-1)>>1])/2-model.bounds.min[2];
    return {width:(r-l)*dx, depth:(t-b)*dy, height,
      rect:[x0+l*dx,y0+b*dy,x0+r*dx,y0+t*dy]};
  }
  return {estimate};
});
