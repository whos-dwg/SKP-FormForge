/* World-space seat and armrest measurements. Load after model_viewport.js. */
(function(root, factory) {
  if (typeof module === 'object' && module.exports)
    module.exports = factory(require('./model_viewport.js').geometry);
  else root.SeatAnchors = factory(root.FurnitureGeometry);
})(typeof window === 'undefined' ? globalThis : window, function(G) {
  'use strict';

  function measure(recipe, root_transform, selection = {}) {
    const model = G.buildRecipe(recipe, root_transform);
    const boxes = new Map(model.parts.map(p => [p.id, p.bounds]));
    const seat = boxes.get(selection.seatId);
    const aboveFloor = box => box ? box.max[2] - model.bounds.min[2] : null;
    const ids = Array.isArray(selection.armIds) ? selection.armIds : [];
    const armHeights = ids.map(id => aboveFloor(boxes.get(id)));
    const [width, depth, height] = model.bounds?.size || [null, null, null];
    return {
      width, depth, height,
      seatWidth: seat?.size[0] ?? null, seatDepth: seat?.size[1] ?? null,
      seatHeight: aboveFloor(seat),
      armHeight: armHeights.length && armHeights.every(Number.isFinite)
        ? armHeights.reduce((a,b) => a+b, 0) / armHeights.length : null,
      armHeights
    };
  }

  // Project near-horizontal upper triangles onto XY. A piping loop or open
  // frame can have the same bounding box as a cushion but little surface.
  function upperAreas(model) {
    const cutoff = new Map(model.parts.map(p => [p.id, p.bounds.max[2] - p.bounds.size[2]/3]));
    const areas = new Map();
    for (const {partId, indices, normal} of model.triangles) {
      if (Math.abs(normal[2]) < .7) continue;
      const [a,b,c] = indices.map(i => model.vertices[i]);
      if ((a[2]+b[2]+c[2])/3 < cutoff.get(partId)) continue;
      const area = Math.abs((b[0]-a[0])*(c[1]-a[1]) - (b[1]-a[1])*(c[0]-a[0]))/2;
      areas.set(partId, (areas.get(partId) || 0) + area);
    }
    return areas;
  }

  function detect(recipe, root_transform) {
    const model = G.buildRecipe(recipe, root_transform);
    const manual = () => ({seatId:null, armIds:[], warnings:['無法確認單一座面，請手動選取座墊與扶手。']});
    if (!model.bounds || model.warnings.length) return manual();
    const {size:[W,D,H], center:[cx,cy], min:[,,floor]} = model.bounds;
    const areas = upperAreas(model);
    const parts = model.parts.map(({id,bounds:b}) => ({
      id, x:b.center[0]-cx, y:b.center[1]-cy, w:b.size[0], d:b.size[1],
      h:b.size[2], top:b.max[2]-floor, bottom:b.min[2]-floor
    }));
    // Require evidence of a back above the seat. It may wrap around both
    // sides or consist of two pieces, neither of which is an isolated arm.
    const seats = parts.filter(s =>
      s.w >= .55*W && s.d >= .48*D && Math.abs(s.x) <= .13*W && Math.abs(s.y) <= .25*D &&
      s.bottom >= .15*H && s.top >= .35*H && s.top <= .74*H && s.h <= .45*Math.min(s.w,s.d) &&
      areas.get(s.id) >= .35*s.w*s.d &&
      parts.some(b => b.w >= .48*W && b.top >= .86*H && b.top >= s.top+.16*H &&
        b.h >= .09*H && (Math.abs(b.y-s.y) >= .23*s.d ||
          (b.d >= .65*D && !(areas.get(b.id) >= .35*b.w*b.d))))
    ).sort((a,b) => b.top-a.top);
    const seat = seats[0];
    if (!seat || (seats[1] && seat.top-seats[1].top < .03*H)) return manual();

    const arms = parts.filter(a =>
      Math.abs(a.x-seat.x) >= .40*seat.w && a.w <= .24*W &&
      a.d >= .48*seat.d && a.d >= 1.6*a.w && Math.abs(a.y-seat.y) <= .42*seat.d &&
      a.bottom >= seat.top-.06*H && a.top >= seat.top+.10*H &&
      a.h <= .36*a.d && areas.get(a.id) >= .18*a.w*a.d
    ).sort((a,b) => a.x-b.x);
    const [left,right] = arms;
    if(!arms.length){
      // A pair of continuous side frames reaches from long floor runners
      // to the arms. A shared back rail may extend across the centreline.
      const sides=[];
      for(const [i,p] of parts.entries()){
        if(p.bottom>.025*H||p.top<seat.top+.11*H||p.top>.8*H||p.d<.62*D)continue;
        const part=recipe.parts[i];
        if(part.kind!=='mesh')continue;
        const vs=part.vertices.map(v=>G.transformPoint(v,part.rotation,part.position,root_transform));
        const low=vs.filter(v=>v[2]-floor<.055*H);
        if(low.length<30)continue;
        const b=G.bounds(low), sign=Math.sign(b.center[0]-cx);
        if(b.size[0]>.18*W||b.size[1]<.58*D||Math.abs(b.center[0]-cx)<.34*W)continue;
        const strip=vs.filter(v=>sign*(v[0]-cx)>.34*W);
        const high=strip.filter(v=>v[2]-floor>seat.top+.04*H);
        const bins=new Set(low.map(v=>Math.floor(20*(v[1]-cy)/D)));
        if(bins.size<12||high.length<20||G.bounds(high).size[1]<.45*D)continue;
        sides.push({...p,sign});
      }
      sides.sort((a,b)=>a.sign-b.sign);
      if(sides.length===2&&sides[0].sign<0&&sides[1].sign>0&&
         Math.abs(sides[0].top-sides[1].top)<.025*H&&Math.abs(sides[0].y-sides[1].y)<.05*D)
        return {seatId:seat.id,armIds:sides.map(p=>p.id),integrated:true,warnings:['連續側框以整件最高點量測，並非扶手前緣。']};
    }
    if (arms.length !== 2 || left.x >= seat.x || right.x <= seat.x ||
        Math.abs(left.x+right.x-2*seat.x) > .12*W || Math.abs(left.y-right.y) > .12*D ||
        Math.abs(left.top-right.top) > .08*H || Math.abs(left.d-right.d) > .18*D)
      return {seatId:seat.id, armIds:[], warnings:['未辨識到成對的獨立扶手。如有扶手，請手動選取。']};
    return {seatId:seat.id, armIds:[left.id,right.id], warnings:[]};
  }
  return {detect, measure};
});

