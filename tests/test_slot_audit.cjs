'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {check} = require('../extension/autosad_furniture_studio/ui/slot_audit.js');

const mesh = (id,material_group='框架') => ({kind:'mesh',id,material_group,color:[40,40,40]});
const pair = {parts:[mesh('a'),mesh('b')]};
const audit = (partColors,recipe=pair) => check(recipe,null,{partColors});

test('single mesh cannot be edited by part, missing slots need review',()=>{
  const single = check({parts:[mesh('a')]});
  assert.equal(single.status,'fail');
  assert.equal(single.issues[0].severity,'fail');
  assert.deepEqual(single.issues[0].ids,['a']);
  const missing = check({parts:[mesh('a',' '),mesh('b','未歸類'),mesh('c')]});
  assert.equal(missing.status,'review');
  assert.deepEqual(missing.issues[0].ids,['a','b']);
  for (const parts of [[],[mesh('a'),mesh('a')],[{id:'a',kind:'box'}]])
    assert.equal(check({parts}).status,'unknown');
});

test('ignore removed IDs, invalid samples, PBR and colour equality across slots',()=>{
  const a=[80,80,80];
  for (const b of [undefined,[255,256,255],[NaN,0,0],[255,255]])
    assert.equal(audit({a,b,removed:[255,255,255]}).status,'unknown');
  assert.equal(audit({a,b:a},{parts:[mesh('a'),mesh('b','座面')]}).status,'unknown');
  assert.equal(audit({a,b:[255,255,255]},{parts:[mesh('a'),
    {...mesh('b'),pbr_textures:{normal:'map'}}]}).status,'unknown');
});

test('only strong same-slot conflicts trigger review and inputs stay unchanged',()=>{
  const colors = {a:[40,40,40],b:[85,85,85],removed:[255,255,255]};
  const before = structuredClone({pair,colors});
  assert.equal(audit(colors).status,'ok');
  for (const b of [[210,210,210],[185,5,5]]) {
    const out = audit({...colors,b});
    assert.equal(out.status,'review');
    assert.deepEqual(out.issues.map(i=>[i.ids,i.severity]),[[['a','b'],'review']]);
  }
  assert.deepEqual({pair,colors},before);
});

test('mirror evidence requires a dominant support slot and respects opposing photos',()=>{
  function post(id,x,y,slot) {
    const vertices=[0,300].flatMap(z=>[[-15,-15,z],[15,-15,z],[15,15,z],[-15,15,z]]);
    const faces=[[0,2,1],[0,3,2],[4,5,6],[4,6,7]];
    for(let i=0;i<4;i++){
      const j=(i+1)%4;
      faces.push([i,j,j+4],[i,j+4,i+4]);
    }
    return {...mesh(id,slot),position:[x,y,0],vertices,faces};
  }
  const recipe={parts:[post('a',-200,-150),post('b',200,-150),
    post('c',-200,150),post('d',200,150,'其他')]};
  const matrix=[-1,0,0,0,0,-1,0,0,0,0,1,0,55,45,0,1];
  const before=structuredClone({recipe,matrix});
  assert.deepEqual(check(recipe,matrix).issues.map(i=>i.ids),[['d','c']]);
  assert.equal(audit({c:[255,0,0],d:[0,255,0]},recipe).status,'unknown');
  assert.deepEqual({recipe,matrix},before);
});

for (const name of ['EKENASET','KRYLBO']) {
  const file = path.join(__dirname,'../outputs/v1.4.0/',name+'.autosad.json');
  test(name+' v1.4 mirror evidence without photos',{skip:!fs.existsSync(file)},()=>{
    const {history} = JSON.parse(fs.readFileSync(file,'utf8'));
    const run = h => check(h.recipe,h.root_transform);
    assert.deepEqual(run(history[1]).issues.map(i=>i.ids),name==='EKENASET'
      ? [['part_06','part_03'],['part_12','part_03']] : []);
    assert.equal(run(history[2]).status,'unknown');
  });
}
