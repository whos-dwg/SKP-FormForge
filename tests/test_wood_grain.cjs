'use strict';
// Grain direction on wide parts: a solid board, a loop of rails and a rail bowed in plan.
const test = require('node:test');
const assert = require('node:assert/strict');
const W = require('../extension/autosad_furniture_studio/ui/wood_path.js');
const O = require('../extension/autosad_furniture_studio/ui/workshop_ops.js');

const sub = (a,b) => a.map((x,i) => x-b[i]);
const dot = (a,b) => a.reduce((s,x,i) => s+x*b[i],0);
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit = a => a.map(x => x/Math.hypot(...a));

// Closed rectangular section swept along a path in the XY plane; `loop` joins the ends.
function sweep(path,width,height,loop) {
  const vertices = [], faces = [], n = path.length;
  path.forEach(([x,y],i) => {
    const a = path[loop ? (i+n-1)%n : Math.max(0,i-1)], b = path[loop ? (i+1)%n : Math.min(n-1,i+1)];
    const side = unit([a[1]-b[1],b[0]-a[0]]);
    for (const [s,z] of [[-1,0],[1,0],[1,1],[-1,1]])
      vertices.push([x+side[0]*s*width/2,y+side[1]*s*width/2,z*height]);
  });
  for (let i=0; i<(loop ? n : n-1); i++) for (let k=0; k<4; k++) {
    const a = i*4+k, b = i*4+(k+1)%4, c = (i+1)%n*4+(k+1)%4, d = (i+1)%n*4+k;
    faces.push([a,b,c],[a,c,d]);
  }
  return {vertices,faces};
}
// A slab with a gently dished top, cut into a grid so that the swept mapping has faces to distort.
function slab(w,d,t) {
  const vertices = [], faces = [], n = 8;
  for (const top of [0,1]) for (let j=0; j<=n; j++) for (let i=0; i<=n; i++) {
    const x = (i/n-.5)*w, y = (j/n-.5)*d;
    vertices.push([x,y,top*t-top*6*(1-(2*x/w)**2)*(1-(2*y/d)**2)]);
  }
  const at = (top,i,j) => top*(n+1)**2+j*(n+1)+i;
  const quad = (a,b,c,e) => faces.push([a,b,c],[a,c,e]);
  for (let j=0; j<n; j++) for (let i=0; i<n; i++) {
    quad(at(1,i,j),at(1,i+1,j),at(1,i+1,j+1),at(1,i,j+1));
    quad(at(0,i,j),at(0,i,j+1),at(0,i+1,j+1),at(0,i+1,j));
  }
  for (let i=0; i<n; i++) {
    quad(at(0,i,0),at(0,i+1,0),at(1,i+1,0),at(1,i,0));
    quad(at(0,i+1,n),at(0,i,n),at(1,i,n),at(1,i+1,n));
    quad(at(0,0,i+1),at(0,0,i),at(1,0,i),at(1,0,i+1));
    quad(at(0,n,i),at(0,n,i+1),at(1,n,i+1),at(1,n,i));
  }
  return {vertices,faces};
}

// Largest angle between the grain and `want(centre)` over faces that are not end grain.
function worst(part,uv,want) {
  assert.ok(uv);
  const angles = [];
  part.faces.forEach((face,i) => {
    const [a,b,c] = face.map(j => part.vertices[j]);
    const e = sub(b,a), g = sub(c,a), n = unit(cross(e,g));
    const w = unit(want(a.map((x,k) => (x+b[k]+c[k])/3)));
    if (Math.abs(dot(w,n)) > .7) return;
    const [p,q,r] = uv[i], du = [q[0]-p[0],r[0]-p[0]], dv = [q[1]-p[1],r[1]-p[1]];
    const det = du[0]*dv[1]-du[1]*dv[0];
    const flow = unit(e.map((x,k) => (x*dv[1]-g[k]*dv[0])/det));
    const flat = unit(w.map((x,k) => x-n[k]*dot(w,n)));
    angles.push(Math.acos(Math.min(1,Math.abs(dot(flow,flat))))*180/Math.PI);
  });
  assert.ok(angles.length > 10);
  angles.sort((a,b) => a-b);
  return {median:angles[angles.length>>1], p90:angles[Math.floor(angles.length*.9)]};
}
const within = d => assert.ok(d.median <= 5 && d.p90 <= 20,JSON.stringify(d));

test('a near-square board runs across the width, a long one along its length',() => {
  const seat = slab(450,455,35);
  within(worst(seat,W.project(seat),() => [1,0,0]));
  const shelf = slab(300,520,30);
  within(worst(shelf,W.project(shelf),() => [0,1,0]));
});

test('a rail bowed in plan follows its own centreline',() => {
  const path = Array.from({length:41},(_,i) => {
    const t = Math.PI*(i/40*.7+.15);
    return [-270*Math.cos(t),330*Math.sin(t)];
  });
  const rail = sweep(path,34,75,false);
  within(worst(rail,W.project(rail),([x,y]) => [y/330**2,-x/270**2,0]));
});

test('a loop of apron rails runs along each side',() => {
  const corners = [[-190,-180],[190,-180],[190,180],[-190,180]];
  const path = corners.flatMap((a,i) => {
    const b = corners[(i+1)%4];
    return Array.from({length:8},(_,j) => a.map((x,k) => x+(b[k]-x)*j/8));
  });
  const apron = sweep(path,22,70,true);
  // Skip the mitred corners, where either side is a fair answer.
  const straight = {vertices:apron.vertices,faces:apron.faces.filter(f => f.every(i => {
    const [x,y] = apron.vertices[i];
    return Math.abs(x) < 150 || Math.abs(y) < 140;
  }))};
  within(worst(straight,W.project(straight),([x,y]) => Math.abs(x)/190 > Math.abs(y)/180 ? [0,1,0] : [1,0,0]));
});

test('a straight rail keeps the swept mapping, and a bent strip is not taken for a board',() => {
  const rail = sweep([[0,0],[200,0],[400,0]],30,40,false);
  const uv = W.project(rail);
  within(worst(rail,uv,() => [1,0,0]));
  assert.equal(Math.abs(uv[0][2][0]-uv[0][0][0]).toFixed(4),(200/780).toFixed(4));
});

test('the dark grey cloth applies, keeps upright yarns on the front and uses its own slot',() => {
  const seat = {...slab(450,455,60),id:'soft_seat',name:'座墊',kind:'mesh',position:[0,0,400],rotation:[0,0,0],color:[9,9,9],opacity:1,material_group:'座墊'};
  const recipe = {version:1,unit:'mm',name:'x',parts:[seat]};
  const applied = O.finish(recipe,null,['soft_seat'],'darkgrey').recipe.parts[0];
  assert.equal(applied.finish,'darkgrey');
  assert.equal(applied.material_group,'深灰布');
  assert.equal(O.tileName(applied.finish),'darkgrey');
  const uv = O.chart(applied);
  // Front faces: texture V follows height, so the yarns drawn along V stand upright.
  const front = applied.faces.findIndex(f => f.every(i => applied.vertices[i][1] === -227.5));
  const [a,b] = applied.faces[front], pa = applied.vertices[a], pb = applied.vertices[b];
  assert.ok(Math.abs((uv[front][1][1]-uv[front][0][1])*226-(pb[2]-pa[2])) < 1e-6);
});
