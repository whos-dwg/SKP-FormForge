'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ui = '../extension/autosad_furniture_studio/ui/';
const G = require(ui+'model_viewport').geometry;
const {check} = require(ui+'seat_guard');
const box = (id,x) => ({id,kind:'mesh',position:[x,0,5],rotation:[0,0,0],
  ...G.meshForPart({kind:'box',size:[10,10,10]})});
const pair = () => ({parts:[box('left',0),box('right',10)]});

test('UMD checks world gaps under rotation, reflection and scale without editing inputs',()=>{
  const window = {FurnitureGeometry:G,MeshContact:require(ui+'mesh_contact')};
  vm.runInNewContext(fs.readFileSync(require.resolve(ui+'seat_guard'),'utf8'),{window});
  const m = [0,-2,0,0,-1,0,0,0,0,0,1,0,15,30,-20,1];
  const a = pair(), b = pair();
  b.parts[1].position[0] += .6;
  const snapshot = structuredClone([a,b,m]);
  const result = window.SeatGuard.check(a,b,m);
  assert.equal(result.contacts,1);
  assert.equal(result.warnings.length,0);
  assert.deepEqual([a,b,m],snapshot);
  b.parts[1].position[0] += .001;
  assert.throws(()=>check(a,b,m),/right 和 left.*1\.2 mm/);
  assert.equal(check(b,b,m).contacts,0);
  assert.equal(check(a,b,null).contacts,1);
  const tilt = [0,0,1,0,0,1,0,0,-1,0,0,0,0,0,0,1];
  b.parts[0].position[0] += .1;
  assert.throws(()=>check(a,b,tilt),/底部/);
});

test('preserves part order, vertex count, face indexing, UVs and all material channels',()=>{
  const a = pair(), p = a.parts[0];
  p.uvs = p.vertices.map(([x,y])=>[x,y]);
  p.color = [30,40,50];
  p.pbr_textures = {normal:'n.png',ao:'a.png'};
  const copy = structuredClone(a);
  copy.parts[0].pbr_textures = {ao:'a.png',normal:'n.png'};
  assert.equal(check(a,copy).contacts,1);
  for (const [change,error] of [
    [parts=>parts.pop(),/數量/], [parts=>parts.reverse(),/順序/],
    [([q])=>q.vertices.pop(),/頂點/], [([q])=>q.faces[0].reverse(),/索引/],
    [([q])=>q.uvs[0][0]++,/UV/], [([q])=>q.color[1]++,/材質/],
    [([q])=>q.opacity=.8,/材質/], [([q])=>q.material_group='wood',/材質/],
    [([q])=>delete q.pbr_textures.ao,/貼圖/]
  ]) {
    const b = structuredClone(a);
    change(b.parts);
    assert.throws(()=>check(a,b),error);
  }
});

test('blocks inversion, collapse and severe area changes, warns on local stretch at constant area',()=>{
  const triangle = (x,y=1) => ({parts:[{kind:'mesh',id:'pad',
    vertices:[[0,0,0],[x,0,0],[0,y,0]],faces:[[0,1,2]]}]});
  const a = triangle(1);
  for (const [x,error] of [[-1,/翻面/],[0,/退化/],[.19,/面積/],[2.51,/面積/]])
    assert.throws(()=>check(a,triangle(x)),error);
  assert.match(check(a,triangle(2,.5)).warnings[0],/pad.*邊長.*拉伸/);
  assert.deepEqual(check(a,triangle(1.1)),{contacts:0,warnings:[]});
});

for (const name of ['EKENASET','KRYLBO']) {
  const file = path.join(__dirname,'../outputs/v1.4.0',name+'.autosad.json');
  test(name+' v1.4 sizing and original contacts',{skip:!fs.existsSync(file)},()=>{
    const {history,recipe,root_transform} = JSON.parse(fs.readFileSync(file,'utf8'));
    const before = history[1].recipe;
    if (name==='EKENASET') {
      // The stored final version also linked materials. Isolate the sizing operation.
      assert.throws(()=>check(before,recipe,root_transform),/材質/);
      const sized = require(ui+'spec_size').apply(before,root_transform,{width:650,depth:740,height:750});
      assert.equal(check(before,sized.recipe,root_transform).contacts,33);
    } else assert.equal(check(before,recipe,root_transform).contacts,17);
  });
}
