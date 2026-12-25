'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ui = '../extension/autosad_furniture_studio/ui/';
const G = require(ui+'model_viewport').geometry;
const {compare} = require(ui+'frame_sections');
const box = (id,size,rotation=[0,0,0])=>({id,kind:'mesh',position:[3,7,50],rotation,
  ...G.meshForPart({kind:'box',size})});
const near = (x,y)=>assert.ok(Math.abs(x-y)<1e-6, x+' vs '+y);
const recipe = (...parts)=>({parts});

test('browser UMD uses world mm, keeps inputs and warns only above ten percent',()=>{
  const window = {FurnitureGeometry:G};
  vm.runInNewContext(fs.readFileSync(require.resolve(ui+'frame_sections'),'utf8'),{window});
  const m = [0,-2,0,0,-1,0,0,0,0,0,1,0,15,30,-20,1];
  const make = (w,t)=>recipe(box('a',[w,500,t]),box('seat',[20,500,10]));
  const a=make(20,15), b=make(22,15), options={seatId:'seat',armIds:['a']};
  const snapshot=structuredClone([a,b,m,options]);
  const r=window.FrameSections.compare(a,b,m,options);
  assert.equal(r.parts.length,1);
  assert.equal(r.parts[0].kind,'arm');
  near(r.parts[0].before[0],40);
  near(r.parts[0].before[1],15);
  near(r.parts[0].change,.1);
  assert.equal(r.warnings.length,0);
  assert.deepEqual([a,b,m,options],snapshot);
  const shrink=compare(a,make(21,12),m,options);
  near(shrink.parts[0].change,.2);
  assert.match(shrink.warnings[0],/扶手 a.*20\.0%/);
});

test('inclined leg and rail retain transverse dimensions under rigid roll and length changes',()=>{
  const make=(length,roll,t)=>recipe(box('L',[30,t,length],[18,-21,roll]),
    box('R',[length,22,11],[roll,12,52]));
  const a=make(450,0,18), b=make(580,90,18);
  const r=compare(a,b,null);
  assert.deepEqual(r.parts.map(p=>p.kind),['leg','rail']);
  for (const p of r.parts) near(p.change,0);
  near(r.parts[0].before[0],30);
  near(r.parts[0].before[1],18);
  near(r.parts[1].before[0],22);
  const altered=compare(a,make(580,90,36),null);
  near(altered.parts[0].change,1);
  assert.equal(altered.warnings.length,1);
});

test('skips panels, disconnected parallel members and a shaft with a wide end',()=>{
  const pair=box('pair',[10,20,500]);
  const offset=pair.vertices.length;
  pair.vertices.push(...pair.vertices.map(([x,y,z])=>[x+15,y,z]));
  pair.faces.push(...pair.faces.map(f=>f.map(i=>i+offset)));
  const branch=box('branch',[20,20,500]);
  branch.vertices.push([170,0,250]);
  branch.faces.push([0,1,branch.vertices.length-1]);
  const a=recipe(pair,branch,box('panel',[500,400,40]),box('pad',[30,28,15]));
  assert.deepEqual(compare(a,a,null,{armIds:['panel']}),{parts:[],warnings:[]});
});

test('requires matching mesh topology even when the part is excluded',()=>{
  const a=recipe(box('seat',[500,400,40])), b=structuredClone(a);
  b.parts[0].faces[0].reverse();
  assert.throws(()=>compare(a,b,null,{seatId:'seat'}),/拓撲/);
  assert.throws(()=>compare(a,recipe(),null),/數量/);
});
