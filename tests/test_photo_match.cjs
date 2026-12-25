'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {analyze} = require('../extension/autosad_furniture_studio/ui/photo_match.js');

function box(id,position,[w,d,h],rotation=[0,0,0]) {
  const vertices=[];
  for (const z of [-h/2,h/2]) for (const y of [-d/2,d/2]) for (const x of [-w/2,w/2]) vertices.push([x,y,z]);
  return {kind:'mesh',id,position,rotation,vertices,faces:[
    [0,1,3,2],[4,5,7,6],[0,1,5,4],[2,3,7,6],[0,2,6,4],[1,3,7,5]
  ]};
}
const recipe=(...parts)=>({name:'test',version:1,unit:'mm',parts});
function photo(rects,transparent=false) {
  const width=120,height=100,data=new Uint8ClampedArray(width*height*4).fill(transparent?0:255);
  for (const [x,y,w,h,color=[80,60,30]] of rects)
    for(let j=y;j<y+h;j++) for(let i=x;i<x+w;i++) data.set([...color,255],4*(j*width+i));
  return {width,height,data};
}
const pixel=(result,x,y)=>Array.from(result.overlay.slice(4*(y*120+x),4*(y*120+x)+4));

test('front and back respect visibility, leave inputs unchanged and ignore isolated noise',()=>{
  const r=recipe(box('near',[0,-10,0],[40,4,60]),box('far',[0,10,0],[40,4,60]));
  const p=photo([[12,20,40,60],[110,90,1,1]]);
  const before=structuredClone({r,p});
  const f=analyze(r,p,'front');
  assert.equal(f.iou,1);
  assert.equal(f.warning,'');
  assert.deepEqual(f.zones.map(z=>z.iou),[1,1,1]);
  assert.equal(f.overlay.length,p.data.length);
  assert.ok(f.overlay instanceof Uint8ClampedArray);
  assert.deepEqual(pixel(f,0,0),[0,0,0,0]);
  assert.deepEqual(pixel(f,20,45),[54,222,209,70]);
  assert.deepEqual({...f.partColors},{near:[80,60,30]});
  assert.deepEqual({...analyze(r,p,'back').partColors},{far:[80,60,30]});
  assert.deepEqual({r,p},before);
});

test('transparent side image resolves left/right with rotation and translation',()=>{
  const r=recipe(box('rail',[0,0,10],[60,8,20],[0,0,90]),box('leg',[0,25,-20],[8,10,40]));
  for(const [view,x] of [['left',30],['right',80]]) {
    const p=photo([[30,20,60,20],[x,40,10,40]],true);
    const fit=analyze(r,p,'side');
    assert.equal(fit.view,view);
    assert.equal(fit.iou,1);
    assert.ok(analyze(r,p,view==='left'?'right':'left').iou<.8);
  }
});

test('uniform fit preserves aspect errors and counts off-image projection',()=>{
  const fit=analyze(recipe(box('long',[0,0,0],[100,5,10])),photo([[4,5,20,90]]),'front');
  assert.ok(fit.iou<.1);
  assert.ok(fit.warning);
  assert.equal(Object.keys(fit.partColors).length,0);
});

test('the active root transform affects the silhouette without changing recipe coordinates',()=>{
  const r=recipe(box('leg',[0,0,30],[20,10,60]));
  const p=photo([[30,20,60,60]]);
  const wider=[3,0,0,0,0,1,0,0,0,0,1,0,500,200,0,1];
  assert.ok(analyze(r,p,'front').iou<.5);
  assert.equal(analyze(r,p,'front',wider,true).iou,1);
  assert.equal(r.parts[0].vertices[0][0],-10);
});

test('upper deviations show orange and blue and reduce only the upper score',()=>{
  const r=recipe(box('base',[0,0,0],[60,8,40]),box('top',[-10,0,30],[40,8,20]));
  const fit=analyze(r,photo([[30,40,60,40],[40,20,40,20]]),'front');
  assert.ok(fit.zones[0].iou<.8);
  assert.equal(fit.zones[2].iou,1);
  assert.deepEqual(pixel(fit,35,25),[39,112,255,180]);
  assert.deepEqual(pixel(fit,75,25),[255,136,25,185]);
});

test('reject blank, dark backgrounds, incomplete geometry and unknown views',()=>{
  const r=recipe(box('a',[0,0,0],[20,20,20]));
  for(const p of [photo([]),photo([],true),photo([[0,0,120,100]])]) assert.throws(()=>analyze(r,p,'front'));
  const p=photo([[20,20,40,40]]);
  assert.throws(()=>analyze(recipe(...r.parts,{}),p,'front'));
  assert.throws(()=>analyze(r,p,'iso'));
});

test('browser global works with existing geometry and withholds ambiguous side colors',()=>{
  const fs=require('node:fs'), vm=require('node:vm');
  const context={window:{}};
  for (const file of ['model_viewport','photo_match']) {
    const path=require.resolve('../extension/autosad_furniture_studio/ui/'+file+'.js');
    vm.runInNewContext(fs.readFileSync(path,'utf8'),context);
  }
  const fit=context.window.PhotoMatch.analyze(recipe(box('a',[0,0,0],[40,40,40])),photo([[20,20,40,40]]),'side');
  assert.equal(fit.iou,1);
  assert.match(fit.warning,/左右/);
  assert.equal(Object.keys(fit.partColors).length,0);
});
