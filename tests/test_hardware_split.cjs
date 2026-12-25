'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const H = require('../extension/autosad_furniture_studio/ui/hardware_split.js');
const G = require('../extension/autosad_furniture_studio/ui/model_viewport.js').geometry;

function sample(side=1) {
  const vertices = [], faces = [];
  for (const x of [-12,8]) {
    const i = vertices.length;
    vertices.push(...[[-30,-60],[30,-60],[30,60],[-30,60]].map(([y,z])=>[side*x,y,z]));
    faces.push([i,i+1,i+2],[i,i+2,i+3]);
  }
  for (const z of [-24,24]) {
    const start = vertices.length;
    vertices.push([side*12,0,z]);
    for (const x of [12,8]) for (let i=0;i<12;i++) {
      const a = i*Math.PI/6;
      vertices.push([side*x,6*Math.cos(a),z+6*Math.sin(a)]);
    }
    for (let i=0;i<12;i++) {
      const a=start+1+i,b=start+1+(i+1)%12;
      faces.push([start,a,b],[a,b,a+12],[a+12,b,b+12]);
    }
  }
  return {version:1,unit:'mm',name:'trial',parts:[{id:'stud_01',kind:'mesh',
    position:[37,-9,128],rotation:[0,0,0],vertices,faces,uvs:vertices.map((_,i)=>[i/100,.25])}]};
}

// Compare multisets including triangle winding and UVs, even at shared seams.
function triangles(recipe,m) {
  return recipe.parts.flatMap(p=>{
    const keys = p.vertices.map((v,i)=>JSON.stringify([
      ...G.transformPoint(v,p.rotation,p.position,m).map(x=>Math.round(x*1e7)),p.uvs?.[i]]));
    return p.faces.map(f=>f.map(i=>keys[i]).join('|'));
  }).sort();
}

const ids = ['stud_01'];
const m = [2,0,0,0,0,1.5,0,0,0,0,1.5,0,100,50,36,1];
for (const side of [-1,1]) test('world coordinates and partial selection on side '+side,()=>{
  const r=sample(side), before=structuredClone(r);
  const {candidates,warnings}=H.detect(r,m,{ids,minDiameter:17,maxDiameter:19});
  assert.deepEqual(warnings,[]);
  assert.equal(candidates.length,2);
  assert.deepEqual(candidates[0].center,[174+20*side,36.5,192]);
  assert.equal(candidates[0].diameter,18);
  assert.equal(H.detect(r,m,{ids,maxDiameter:17}).candidates.length,0);
  const out=H.apply(r,m,[candidates[1],candidates[1]],{slot:'五金',color:[10,30,50]});
  assert.deepEqual(out.warnings,[]);
  assert.deepEqual(out.ids,['stud_02']);
  assert.deepEqual(out.root_transform,m);
  assert.equal(out.recipe.parts[1].material_group,'五金');
  assert.deepEqual(out.recipe.parts[1].color,[10,30,50]);
  assert.equal(out.recipe.parts[1].faces.length,36);
  assert.deepEqual(triangles(out.recipe,m),triangles(r,m));
  assert.equal(H.detect(out.recipe,m,{ids}).candidates.length,1);
  assert.deepEqual(r,before);
});

test('rejects textures, stale selection, rotations, invalid color and missing selection',()=>{
  const r=sample(), picks=H.detect(r,null,{ids}).candidates;
  assert.equal(picks.length,2);
  assert.equal(H.detect(r,null,{ids:[]}).candidates.length,0);
  assert.equal(H.detect(r,null,{ids:['other']}).candidates.length,0);
  assert.equal(H.apply(r,null,picks,{color:[0,0,256]}).ids.length,0);
  assert.equal(H.apply(r,m,picks).ids.length,0);
  assert.equal(H.detect(r,m.map((v,i)=>i===1?.1:v),{ids}).candidates.length,0);
  for (const props of [{pbr_textures:{base_color:'wood.png'}},{rotation:[0,0,90]}]) {
    const changed=sample();
    Object.assign(changed.parts[0],props);
    assert.equal(H.detect(changed,null,{ids}).candidates.length,0);
    const out=H.apply(changed,null,picks);
    assert.ok(out.warnings.length);
    assert.deepEqual(out.ids,[]);
    assert.equal(out.recipe,changed);
  }
});

const fixture = dir=>path.resolve(__dirname,'../outputs',dir,'clean/clean.recipe.json');
const poang = fixture('v1.7.0-blind/poaeng'), eken = fixture('v1.3.0-blind/ekenaeset');
test('POÄNG six lateral heads and exact face partition',{skip:!fs.existsSync(poang)},()=>{
  const r=require(poang), before=structuredClone(r);
  const options={ids:['part_03','part_04'],minDiameter:12,maxDiameter:18};
  const {candidates,warnings}=H.detect(r,null,options);
  assert.deepEqual(warnings,[]);
  assert.equal(candidates.length,6);
  for (const [i,id] of options.ids.entries()) {
    const heads=candidates.filter(c=>c.partId===id);
    assert.equal(heads.length,3);
    assert.ok(heads.every(c=>c.side===2*i-1 && c.center[0]*c.side>330));
    assert.deepEqual(heads.map(c=>Math.round(c.center[2]/100)).sort(),[0,3,6]);
  }
  const out=H.apply(r,null,candidates,{slot:'金屬',color:[151,149,145]});
  assert.deepEqual(out.warnings,[]);
  assert.equal(out.ids.length,6);
  assert.deepEqual(triangles(out.recipe,null),triangles(r,null));
  assert.deepEqual(r,before);
});
test('EKENÄSET has no qualifying heads',{skip:!fs.existsSync(eken)},()=>{
  const r=require(eken);
  const result=H.detect(r,null,{ids:r.parts.map(p=>p.id)});
  assert.deepEqual(result,{candidates:[],warnings:[]});
});
