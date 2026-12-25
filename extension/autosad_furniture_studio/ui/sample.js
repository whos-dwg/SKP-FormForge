/* Offline reference model, in millimetres. All parts are real closed meshes, not image assets. */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.CanvasSample = factory;
})(typeof window === 'object' ? window : globalThis, function CanvasSample() {
  'use strict';
  const parts = [];
  const linen = [250, 231, 199], cord = [201, 169, 127];
  const oak = [189, 129, 83], grain = [172, 111, 70], end = [139, 83, 48];
  const turn = Math.PI / 2;
  const mm = n => Math.round(n * 1000) / 1000;

  // CCW rounded contours. Equal sample counts let us join profiles of varying radii.
  function outline(w, d, radius, divisions = 2, steps = 1) {
    const points = [];
    const x = w / 2 - radius, y = d / 2 - radius;
    const corners = [[x,y],[-x,y],[-x,-y],[x,-y]];
    corners.forEach(([u,v],i) => {
      for (let j=0; j<=divisions; ++j) {
        const angle = turn * (i + j / divisions);
        points.push([u + radius*Math.cos(angle), v + radius*Math.sin(angle)]);
      }
      const [a,b] = corners[(i+1)%4];
      const [p,q] = points[points.length-1];
      for (let j=1; j<steps; ++j) points.push([p + (a-u)*j/steps, q + (b-v)*j/steps]);
    });
    return points;
  }

  // Connect successive cross-sections with outward winding. A welt closes on
  // itself, whereas the cushions and frame end with two capped contours.
  function loft(id, name, color, rings, loop = false) {
    const n = rings[0].length, vertices = rings.flat(), faces = [];
    const rows = loop ? rings.length : rings.length - 1;
    for (let i=0; i<rows; ++i) {
      const a = i*n, b = (i+1)%rings.length*n;
      for (let j=0; j<n; ++j) {
        const k = (j+1)%n;
        faces.push([a+j,a+k,b+k],[a+j,b+k,b+j]);
      }
    }
    if (!loop) {
      for (const start of [0,(rings.length-1)*n]) {
        const opposite = start+n/2;
        const middle = vertices.push(vertices[start].map((u,i) => (u+vertices[opposite][i])/2))-1;
        for (let j=0; j<n; ++j) {
          const p = start+j, q = start+(j+1)%n;
          faces.push(start ? [middle,p,q] : [middle,q,p]);
        }
      }
    }
    parts.push({id, name, kind:'mesh', color:color.slice(), vertices, faces});
  }

  function cushion(id, name, width, depth, y, z, degrees) {
    const a = degrees * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    const ring = (inset,h,r=52) =>
      outline(width-2*inset, depth-2*inset, r, 5, 4).map(([u,v]) =>
        [u, y + c*v - s*h, z + s*v + c*h]);
    const profile = [
      [92,-64], [38,-63], [19,-58], [8,-49], [2,-35], [0,-12],
      [0,16], [2,32], [5,42], [11,50], [22,57], [38,61], [80,67], [130,70]
    ];
    loft(id, name, linen, profile.map(([inset,h]) => ring(inset,h)));
    const welt = Array.from({length:8}, (_,i) => {
      const angle = 2*Math.PI*i/8;
      const offset = 3.7*Math.cos(angle);
      return ring(3.8-offset, 40 + 3.7*Math.sin(angle), 52+offset);
    });
    loft(id+'_welt', name+'滾邊', cord, welt, true);
  }

  // The seat falls away towards the back. The backrest inclines 18° from vertical.
  cushion('seat', '坐墊', 574, 556, -64, 348, -5);
  cushion('back', '靠背軟墊', 560, 406, 233, 589, 72);

  // Tapered timbers cut horizontally at their feet. Heights at each station
  // are absolute; the arm cap rises towards the back, narrowing at its joint.
  function post(id, name, color, stations) {
    loft(id, name, color, stations.map(([x,y,z,w,d,r]) =>
      outline(w,d,r).map(([u,v]) => [x+u,y+v,z])));
  }
  function rail(id, name, color, stations) {
    loft(id, name, color, stations.map(([x,y,z,w,h,r]) =>
      outline(w,h,r).map(([u,v]) => [x+u,y,z-v])));
  }
  function crossbar(id, name, color, width, y, z, d, h, r, slope=0) {
    const contour = outline(d,h,r);
    loft(id, name, color, Array.from({length:9},(_,i) =>
      contour.map(([u,v]) => [(i/8-.5)*width, y+u, z+v + slope*u])));
  }
  for (const sign of [-1,1]) {
    const prefix = sign===1 ? 'right_' : 'left_', side = sign===1 ? '右' : '左';
    const x = 314*sign;
    post(prefix+'fore', side+'前腳', oak, [
      [326*sign,-319,0,31,34,8], [326*sign,-319,3,34,37,9],
      [322*sign,-283,170,39,46,10], [318*sign,-256,284,44,56,11],
      [316*sign,-222,436,46,50,11], [x,-195,558,45,48,11]
    ]);
    post(prefix+'hind', side+'後腳斜撐', grain, [
      [326*sign,330,0,31,36,8], [326*sign,329,3,34,39,9],
      [322*sign,245,138,39,50,10], [318*sign,174,254,44,62,12],
      [x,73,419,46,53,11], [x,-22,578,42,48,10]
    ]);
    post(prefix+'stile', side+'靠背立柱', oak, [
      [x,172,237,41,58,9], [x,214,374,44,66,10],
      [x,280,580,44,62,10], [x,327,725,38,56,9],
      [x,328,731,36,52,8], [x,328,734,30,46,8]
    ]);
    rail(prefix+'arm', side+'扶手', oak, [
      [322*sign,-294,550,43,20,9], [322*sign,-289,550,62,29,11],
      [322*sign,-277,551,74,34,13], [322*sign,-246,552,76,36,14],
      [321*sign,-193,556,72,40,15], [317*sign,-70,565,62,40,14],
      [x,65,576,55,38,13], [x,190,586,52,37,13],
      [x,266,592,50,37,13], [x,286,593,47,34,12],
      [x,292,593,39,26,11]
    ]);
    rail(prefix+'apron', side+'座框側檔', grain, [
      [x,-283,280,42,49,8], [x,-265,279,46,55,9],
      [x,-112,265,46,58,9], [x,36,252,46,54,9],
      [x,193,239,44,50,8], [x,203,238,40,45,8]
    ]);
  }
  crossbar('front_rail', '座框前檔', oak, 626,-264,279,46,51,9);
  crossbar('back_rail', '座框後檔', grain, 626,174,241,44,51,9);
  crossbar('under_seat', '坐墊底部承板', end, 600,-51,275,424,18,6,-Math.tan(5*Math.PI/180));
  crossbar('back_brace', '靠背上橫檔', grain, 615,346,689,34,45,9);
  crossbar('low_brace', '靠背下橫檔', grain, 615,262,435,34,44,9);

  // Normalise the full design before assigning each group's local origin.
  // This keeps the floor at Z=0, all dimensions exact and the model at (0,0).
  const bounds = vertices => [0,1,2].map(i => {
    const values = vertices.map(v => v[i]);
    const lo = Math.min(...values), hi = Math.max(...values);
    return {lo, center:(lo+hi)/2, size:hi-lo};
  });
  const box = bounds(parts.flatMap(p => p.vertices)), overall = [720,750,790];
  for (const part of parts) {
    const world = part.vertices.map(v => v.map((p,i) =>
      mm((p - (i===2 ? box[i].lo : box[i].center)) * overall[i]/box[i].size)));
    part.position = bounds(world).map(b => b.center);
    part.rotation = [0,0,0];
    part.vertices = world.map(v => v.map((p,i) => Math.round((p-part.position[i])*2000)/2000));
  }
  return {version:1, unit:'mm', name:'弦月・實木休閒椅', parts};
});
