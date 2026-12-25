'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ui = '../extension/autosad_furniture_studio/ui/';
const G = require(ui+'model_viewport').geometry;
const J = require(ui+'joint_check');
const guard = require(ui+'seat_guard');
const roles = {seatId:'seat',armIds:['rail']};
const box = (id,z) => ({id,kind:'mesh',rotation:[0,0,0],position:[0,0,z],
  ...G.meshForPart({kind:'box',size:[100,20,20]})});
const pair = () => ({parts:[box('post',10),box('rail',30)]});

test('one end remains in contact but the opposite end lifts',()=>{
  const a = pair(), b = pair();
  for (const v of b.parts[1].vertices) if (v[0]>0) v[2]+=12;
  assert.equal(guard.check(a,b,null).contacts,1);
  const result = J.compare(a,b,null,roles);
  assert.equal(result.checked,1);
  assert.equal(result.warnings.length,1);
  assert.match(result.warnings[0],/扶手.*rail.*post/);
});

test('sliding off the support flags a joint even without arm roles',()=>{
  const a = pair(), b = pair();
  b.parts[1].position[0]+=65;
  assert.equal(guard.check(a,b,null).contacts,1);
  assert.equal(J.compare(a,b,null,{seatId:'seat',armIds:[]}).warnings.length,1);
});

test('common motion, small changes and initially separated surfaces stay quiet',()=>{
  const a = pair(), b = pair();
  for (const p of b.parts) p.position[0]+=80;
  b.parts[1].position[2]+=1.2;
  assert.deepEqual(J.compare(a,b,null,roles).warnings,[]);
  assert.deepEqual(J.compare(a,a,null,roles).warnings,[]);
  a.parts[1].position[2]+=6;
  assert.equal(J.compare(a,b,null,roles).checked,0);
});

test('overlapping boxes alone cannot establish a joint',()=>{
  const a = pair();
  a.parts[0].vertices = [[0,0,0],[100,0,0],[0,100,0]];
  a.parts[1].vertices = [[100,100,-20],[100,10,-20],[10,100,-20]];
  for (const p of a.parts) p.faces=[[0,1,2]];
  assert.equal(J.compare(a,a,null,roles).checked,0);
});

test('browser UMD uses world mm and leaves inputs untouched',()=>{
  const window = {FurnitureGeometry:G,MeshContact:require(ui+'mesh_contact')};
  vm.runInNewContext(fs.readFileSync(require.resolve(ui+'joint_check'),'utf8'),{window});
  const a = pair(), b = pair(), m = [0,1,0,0,1,0,0,0,0,0,2,0,10,30,40,1];
  b.parts[1].position[2]+=3;
  const snapshot = structuredClone([a,b,m,roles]);
  assert.equal(window.JointCheck.compare(a,b,null,roles).warnings.length,0);
  assert.equal(window.JointCheck.compare(a,b,m,roles).warnings.length,1);
  assert.deepEqual([a,b,m,roles],snapshot);
});
