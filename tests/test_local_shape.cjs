'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ui = '../extension/autosad_furniture_studio/ui/';
const L = require(ui+'local_shape.js');
const G = require(ui+'model_viewport.js').geometry;
const Data = require(ui+'workspace.js');
const M = require(ui+'mesh_contact.js');
const opts = {id:'seat',axis:2,side:1,delta:5,depth:.5};
const near = (a,b) => assert.ok(Math.abs(a-b)<1e-7, a+' != '+b);
function seat() {
  const mesh = G.meshForPart({kind:'box',size:[100,100,100]});
  return {version:1,unit:'mm',name:'椅',parts:[{...mesh,kind:'mesh',id:'seat',position:[0,0,50],
    uvs:mesh.vertices.map((v,i)=>[i/8,0]),material_group:'布',opacity:.8}]};
}
const world = (recipe,matrix) => G.buildRecipe(recipe,matrix).vertices;

test('locks floor and triangle interiors, preserves UV, material and unselected pieces',()=>{
  const r = seat();
  r.parts.push({id:'rail',kind:'box',size:[60,60,10],position:[50,50,106]});
  const copy = structuredClone(r);
  const y = L.apply(r,null,opts);
  assert.deepEqual(r,copy);
  assert.deepEqual(y.stats,{locked:5,moved:3});
  assert.match(y.warnings[0],/固定/);
  const before = world(r), after = world(y.recipe);
  before.forEach(([x,b,z],i)=>{
    near(after[i][2],z+(i<8 && z===100 && (x<0 || b<0) ? 5 : 0));
  });
  const clean = Data.validate(r).recipe;
  for (const key of ['id','faces','uvs','material_group','opacity','color'])
    assert.deepEqual(y.recipe.parts[0][key],clean.parts[0][key]);
  assert.deepEqual(y.recipe.parts[1],clean.parts[1]);
  assert.throws(()=>L.apply(r,null,{...opts,side:-1}),/沒有可移動/);
});

test('coincident vertices at UV seams stay together without merging UVs',()=>{
  const r = seat(), p = r.parts[0];
  const index = p.vertices.findIndex(v=>v[2]>0);
  const face = p.faces.find(f=>f.includes(index));
  face[face.indexOf(index)] = p.vertices.length;
  p.vertices.push(p.vertices[index].slice());
  p.uvs.push([1,1]);
  const y = L.apply(r,null,opts);
  const points = world(y.recipe);
  near(points[index][2],105);
  assert.deepEqual(points[index],points.at(-1));
  assert.deepEqual(y.recipe.parts[0].uvs,p.uvs);
});

test('world directions survive rotated part, translated nonuniform root and import',()=>{
  const r = seat();
  r.parts[0].rotation = [90,0,90];
  const matrix = [0,2,0,0,-3,0,0,0,0,0,1,0,30,60,200,1];
  for (const axis of [0,1,2]) for (const side of [-1,1]) {
    const y = L.apply(r,matrix,{...opts,axis,side,delta:-4});
    assert.deepEqual(y.root_transform,matrix);
    const before = world(r,matrix), after = world(Data.validate(y.recipe,matrix).recipe,matrix);
    const mid = G.bounds(before).center[axis];
    before.forEach((v,i)=>v.forEach((x,k)=>near(after[i][k],x-(k===axis && side*(x-mid)>0 ? side*4 : 0))));
  }
});

test('rejects invalid input, excessive offset and a skinny triangle that would invert',()=>{
  for (const patch of [{axis:3},{side:0},{depth:.19},{depth:.81},{delta:NaN},{delta:13},{id:'x'}])
    assert.throws(()=>L.apply(seat(),null,{...opts,...patch}));
  const r = seat();
  r.parts = [{id:'seat',kind:'mesh',position:[-50,0,10],
    vertices:[[0,0,0],[0,0,20],[-.1,0,10],[-100,0,0]],faces:[[0,1,2],[0,2,3]]}];
  assert.throws(()=>L.apply(r,null,{...opts,axis:0}),/翻面/);
});

const file = path.resolve(__dirname,'../outputs/v0.9.0/Meja-A1.autosad.json');
test('Meja seat and back rise 5 mm with gradual falloff and unchanged far end',{skip:!fs.existsSync(file)},()=>{
  const {recipe,root_transform} = JSON.parse(fs.readFileSync(file,'utf8'));
  const original = G.buildRecipe(recipe,root_transform);
  for (const id of ['part_01','part_02']) {
    const y = L.apply(recipe,root_transform,{...opts,id});
    const edited = G.buildRecipe(y.recipe,y.root_transform);
    const part = original.parts.find(p=>p.id===id);
    near(edited.parts.find(p=>p.id===id).bounds.max[2],part.bounds.max[2]+5);
    let moved = 0, partial = 0;
    const start = original.parts.slice(0,original.parts.indexOf(part)).reduce((n,p)=>n+p.vertexCount,0);
    original.vertices.forEach(([x,b,z],i)=>{
      const v = edited.vertices[i], dz = v[2]-z;
      near(x,v[0]); near(b,v[1]);
      if (i<start || i>=start+part.vertexCount || z<=part.bounds.center[2]) near(dz,0);
      assert.ok(dz>=-1e-8 && dz<=5+1e-8);
      if (dz>1e-9) moved++;
      if (dz>.1 && dz<4.9) partial++;
    });
    assert.equal(moved,y.stats.moved);
    assert.ok(partial>0 && y.stats.locked>0);
    original.triangles.forEach((t,i)=>{
      if (t.partId===id) assert.ok(M.dot(t.normal,edited.triangles[i].normal)>0);
    });
  }
});
