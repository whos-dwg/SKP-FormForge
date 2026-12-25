'use strict';

// Millimetres in the corrected, unscaled POÄNG scan. The existing crossbar
// is at z≈620. Each profile gives the cushion-side Y and the available depth
// at a normalized lateral station t and vertical offset h.
const profiles = [
  [442, 236, (t, h) => [195 + .35*h - 20*t*t, 15]],
  [752, 230, (t, h) => [383 + .27*h - 15*t*t, 6.8 + 6*t*t]],
  // The crown of part_05 almost reaches the rear limit (394.932).
  // Taper the centre and keep the outside surface below that limit.
  [905, 230, t => [394.16 - 14*t*t, .74 + 12*t*t]]
];

function rail([z, halfSpan, profile], index, wood, solid) {
  // When overall sizing follows the repair, let the rear face extend
  // beyond the scanned back. Do not pinch the top rail to the old envelope.
  if(solid){
    const scan=profile;
    profile=(t,h)=>[scan(t,h)[0],15];
  }
  const vertices = [], faces = [];
  const steps = 32, ring = 16;
  for (let i = 0; i <= steps; i++) {
    const t = 2*i/steps - 1;
    const radius = Math.min(3, .4*profile(t, 0)[1]);
    // Counterclockwise rounded rectangle in YZ, viewed from +X.
    for (let corner = 0; corner < 4; corner++) {
      for (let j = 0; j <= 3; j++) {
        const a = (corner + j/3)*Math.PI/2;
        const h = (corner < 2 ? 1 : -1)*(21-radius) + radius*Math.sin(a);
        const [front, depth] = profile(t, h);
        const y = front + (corner === 0 || corner === 3 ? depth-radius : radius);
        vertices.push([2 + halfSpan*t, y + radius*Math.cos(a), z+h]);
      }
    }
  }
  for (let i = 0; i < steps; i++) {
    for (let j = 0; j < ring; j++) {
      const a = i*ring+j, b = i*ring+(j+1)%ring;
      faces.push([a,b,b+ring], [a,b+ring,a+ring]);
    }
  }
  const end = steps*ring;
  for (let j = 1; j < ring-1; j++) {
    faces.push([0,j+1,j], [end,end+j,end+j+1]);
  }
  const position = [0,1,2].map(axis => {
    const values = vertices.map(v => v[axis]);
    return (Math.min(...values)+Math.max(...values))/2;
  });
  return {
    id: 'rail_0'+(index+1), name: ['下背橫檔','上背橫檔','椅頂橫檔'][index],
    kind: 'mesh', position, rotation: [0,0,0],
    color: [...wood.color], material_group: wood.material_group,
    vertices: vertices.map(v => v.map((n,k) => n-position[k])), faces
  };
}

function addRails(recipe,{solid=false}={}) {
  const wood = recipe.parts.find(p => p.id === 'part_03');
  if (!wood || recipe.parts.some(p => /^rail_0[123]$/.test(p.id))) {
    throw new Error('需要尚未補橫檔的 POÄNG 原尺寸配方');
  }
  return {...recipe, parts: recipe.parts.concat(profiles.map((p,i) => rail(p,i,wood,solid)))};
}

module.exports = {addRails};
