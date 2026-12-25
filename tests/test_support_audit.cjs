'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {check} = require('../extension/autosad_furniture_studio/ui/support_audit.js');
const G = require('../extension/autosad_furniture_studio/ui/model_viewport.js').geometry;
const box = (id,z,size=[100,100,100],x=0) => ({id,kind:'box',size,position:[x,0,z]});
const recipe = (...parts) => ({version:1,unit:'mm',name:'測試',parts});

test('contact passes through a narrow middle pillar, independent of part order', () => {
  const r = recipe(box('top',210,[300,300,20]),box('base',50),
    {id:'pillar',kind:'cylinder',radius:10,height:100,position:[0,0,150]});
  const original = structuredClone(r);
  assert.equal(check(r).status,'ok');
  assert.deepEqual(r,original);
  r.parts[0].position[2]+=25;
  const result = check(r);
  assert.equal(result.status,'fail');
  assert.deepEqual(result.issues.map(i=>i.ids),[['top']]);
});

test('floating parts are grouped, isolated tiny parts only require review', () => {
  const base = box('base',50);
  const r = recipe(base,box('a',250),box('b',350),box('chip',180,[5,5,5],200));
  const result = check(r);
  assert.deepEqual(result.issues.map(i=>[i.ids,i.severity]),[[['a','b'],'fail'],[['chip'],'review']]);
  assert.equal(check(recipe(base,box('scrap',2,[4,4,4],200))).status,'review');
});

test('floor follows world transform and local rotation', () => {
  const r = recipe({...box('bar',100,[200,20,20]),rotation:[0,90,0]});
  const root = G.identity.slice();
  for (const [height,status] of [[0,'ok'],[4,'review'],[60,'fail'],[-20,'review']]) {
    root[14]=height;
    assert.equal(check(r,root).status,status);
  }
});

test('overlapping bounds alone do not prove contact', () => {
  const wedge = {id:'wedge',kind:'mesh',position:[0,0,50],
    vertices:[[-50,-50,-50],[-50,50,-50],[-50,0,50],[50,0,-50]],
    faces:[[0,1,2],[0,2,3],[0,3,1],[1,3,2]]};
  const result = check(recipe(wedge,box('other',80,[30,30,30],30)));
  assert.equal(result.status,'review');
  assert.deepEqual(result.issues[0].ids,['other']);
});

test('triangle mesh contact respects tolerance and unused points cannot ground a part', () => {
  const mesh = {...box('mesh',151),kind:'mesh',...G.meshForPart(box('source',0))};
  assert.equal(check(recipe(box('base',50),mesh)).status,'ok');
  mesh.vertices.push([0,0,-252],[0,0,252]);
  mesh.position[2]=252;
  assert.equal(check(recipe(mesh)).status,'fail');
});

test('partial previews, invalid transforms and budget overflow are unknown', () => {
  for (const r of [null,recipe(),recipe(box('x',50),box('x',100)),
    recipe(box('x',50),{kind:'mesh',id:'bad',vertices:[],faces:[]}),
    recipe({kind:'mesh',id:'huge',faces:new Array(100001)})]) {
    assert.equal(check(r).status,'unknown');
  }
  assert.equal(check(recipe(box('x',50)),Array(16).fill(0)).status,'unknown');
});
