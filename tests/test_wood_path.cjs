'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const WoodPath = require('../extension/autosad_furniture_studio/ui/wood_path.js');
const {metrics} = require('../scripts/product/grain_metrics.cjs');

function sweep(rings) {
  const faces = [[0,1,2],[2,3,0]];
  for (let i=4; i<4*rings.length; i+=4) {
    for (let j=0;j<4;j++) {
      const a=i+j, b=i+(j+1)%4;
      faces.push([a-4,b-4,b],[b,a,a-4]);
    }
  }
  const n=4*rings.length-4;
  faces.push([n,n+2,n+1],[n+2,n,n+3]);
  return {vertices:rings.flat(),faces};
}

const corners=[[-1,-1],[1,-1],[1,1],[-1,1]];
const rail=sweep([0,380].map(x=>corners.map(([y,z])=>[x,y*12,z*7])));
function bent(sign) {
  const rings=[];
  function ring(y,z,angle) {
    rings.push(corners.map(([x,h])=>[23*x+75,sign*(y-82-9*h*Math.sin(angle)),z+45+9*h*Math.cos(angle)]));
  }
  ring(440,0,Math.PI);
  for (const [z0,start] of [[55,Math.PI],[295,Math.PI/2]]) {
    for (let i=0;i<=16;i++) {
      const t=start-i*Math.PI/32;
      ring(55-55*Math.sin(t),z0+55*Math.cos(t),t);
    }
  }
  ring(440,350,0);
  return sweep(rings);
}

function measure(part,uv) {
  assert.ok(uv);
  const stats=metrics(part,uv);
  for (const [[u,v],[x,y],[s,t]] of uv) {
    assert.ok(Math.abs((x-u)*(t-v)-(y-v)*(s-u))>0);
  }
  return stats;
}

test('straight rail, tile dimensions, UMD and face order',()=>{
  const original=structuredClone(rail);
  const uv=WoodPath.project(rail,{mode:'straight'});
  assert.equal(measure(rail,uv).distorted,0);
  assert.equal(Math.abs(uv[2][2][0]-uv[2][0][0]),380/780);
  const sandbox={window:{}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../extension/autosad_furniture_studio/ui/wood_path.js'),'utf8'),sandbox);
  const scaled=sandbox.window.WoodPath.project(rail,{mode:'straight',length:390,width:410});
  assert.deepEqual(structuredClone(scaled),uv.map(tri=>tri.map(([u,v])=>[2*u,v/2])));
  assert.deepEqual(rail,original);
});

test('follow both bends, mirrored depth and transverse branch',()=>{
  for (const sign of [1,-1]) {
    const part=bent(sign);
    const offset=part.vertices.length, first=part.faces.length;
    part.vertices.push(...rail.vertices.map(([x,y,z])=>[x+98,y+sign*300,z+395]));
    part.faces.push(...rail.faces.map(face=>face.map(i=>i+offset)));
    const uv=WoodPath.project(part,{mode:'bent'});
    const stats=measure(part,uv);
    assert.ok(stats.distorted/stats.area<.05);
    assert.ok(Math.abs(uv[first+2][2][0]-uv[first+2][0][0])>.45);
    for (let i=2;i<first-2;i+=8) assert.ok(uv[i][2][0]>uv[i][0][0]);
  }
});

test('reject invalid triangles, unknown modes, flat rails and interrupted bends',()=>{
  const part=bent(1);
  part.faces.splice(2+16*8,24);
  for (const p of [part,rail,null,{vertices:[],faces:[[0,1,2]]}])
    assert.equal(WoodPath.project(p,{mode:'bent'}),null);
  assert.equal(WoodPath.project(rail,{mode:'automatic'}),null);
  assert.equal(WoodPath.project(rail,{width:0}),null);
  assert.equal(WoodPath.project({...rail,faces:[[0,1,0]]}),null);
});

for (const file of ['../outputs/v1.7.0-blind/poaeng/clean/clean.recipe.json','../outputs/product-3/final.json']) {
  const path=require('node:path').resolve(__dirname,file);
  test('side frames from '+file,{skip: !fs.existsSync(path)},t=>{
    const parts=JSON.parse(fs.readFileSync(path,'utf8')).parts;
    for (const id of ['part_03','part_04']) {
      const {faces,vertices}=parts.find(p=>p.id===id);
      const p={faces,vertices};
      const straight=measure(p,WoodPath.project(p,{mode:'straight'}));
      const curved=measure(p,WoodPath.project(p,{mode:'bent'}));
      t.diagnostic(JSON.stringify({id,straight,curved}));
      assert.ok(curved.distorted<.05*curved.area);
      assert.ok(curved.stretched<straight.stretched);
      assert.ok(curved.seamMM<straight.seamMM);
    }
  });
}
