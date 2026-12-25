'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {detect,measure} = require('../extension/autosad_furniture_studio/ui/seat_anchors.js');
const sample = require('../extension/autosad_furniture_studio/ui/sample.js');

const box = (id,size,position) => ({id, kind:'box', size, position});
function chair() {
  return {version:1,unit:'mm',name:'模型',parts:[
    box('a',[500,400,80],[0,0,360]),
    box('b',[500,60,400],[0,220,600]),
    box('c',[80,80,320],[0,0,160]),
    box('d',[50,380,50],[-275,0,575]),
    box('e',[50,380,50],[275,0,595]),
    box('f',[600,40,40],[0,100,560]),
    box('g',[30,380,30],[275,0,310])
  ]};
}

test('world X orders armrests, heights use model floor and preserve selection order', () => {
  const recipe = chair();
  const root = [-2,0,0,0, 0,1.5,0,0, 0,0,2,0, 33,70,-140,1];
  const original = structuredClone([recipe,root]);
  const selected = detect(recipe,root);
  assert.deepEqual(selected,{seatId:'a',armIds:['e','d'],warnings:[]});
  assert.deepEqual(measure(recipe,root,selected),{
    width:1200,depth:675,height:1600,seatWidth:1000,seatDepth:600,
    seatHeight:800,armHeight:1220,armHeights:[1240,1200]
  });
  assert.deepEqual([recipe,root],original);
});

test('manual measurement uses one rotated part and handles missing IDs', () => {
  const recipe = chair();
  recipe.parts[0].rotation = [0,0,90];
  const m = measure(recipe,null,{seatId:'a',armIds:['d','missing']});
  assert.ok(Math.abs(m.seatWidth-400)<1e-8);
  assert.equal(m.seatDepth,500);
  assert.deepEqual(m.armHeights,[600,null]);
  assert.equal(m.armHeight,null);
  assert.deepEqual(measure(null,null,{}),{
    width:null,depth:null,height:null,seatWidth:null,seatDepth:null,
    seatHeight:null,armHeight:null,armHeights:[]
  });
});

test('table, ambiguous cushions and unpaired supports require manual choice', () => {
  const recipe = chair();
  recipe.parts.splice(4,1);
  const result = detect(recipe);
  assert.equal(result.seatId,'a');
  assert.deepEqual(result.armIds,[]);
  assert.match(result.warnings[0],/手動/);
  recipe.parts.push(box('h',[480,400,60],[0,0,380]));
  assert.equal(detect(recipe).seatId,null);
  recipe.parts = [box('top',[900,600,40],[0,0,720]),box('base',[80,80,700],[0,0,350])];
  assert.equal(detect(recipe).seatId,null);
});

test('sample mesh ignores piping, rails and back braces', () => {
  assert.deepEqual(detect(sample()),{seatId:'seat',armIds:['left_arm','right_arm'],warnings:[]});
});

for (const [version,name,seatId,armIds] of [
  ['1.4.0','EKENASET','part_02',['part_05','part_04']],
  ['1.4.0','KRYLBO','part_02',[]],
  ['1.3.0','Calicut',null,[]],
  ['1.3.0','Everse','part_03',[]],
  ['1.3.0','Meja-A1','part_01',[]],
  ['1.3.0','Morton','part_06',[]]
]) {
  const file = path.join(__dirname,'..','outputs','v'+version,name+'.autosad.json');
  test('offline regression '+name,{skip:!fs.existsSync(file)},() => {
    const {recipe,root_transform} = JSON.parse(fs.readFileSync(file,'utf8'));
    const selected = detect(recipe,root_transform);
    assert.equal(selected.seatId,seatId);
    assert.deepEqual(selected.armIds,armIds);
    const m = measure(recipe,root_transform,selected);
    if (!armIds.length) assert.equal(m.armHeight,null);
    else assert.deepEqual([m.width,m.depth,m.height,m.seatWidth,m.seatDepth,m.seatHeight,m.armHeight]
      .map(x => Math.round(x*100)/100),[650,740,750,599.16,476.36,414.85,603.82]);
  });
}
