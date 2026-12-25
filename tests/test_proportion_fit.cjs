'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {suggest} = require('../extension/autosad_furniture_studio/ui/proportion_fit.js');
const G = require('../extension/autosad_furniture_studio/ui/model_viewport.js').geometry;

const mesh=G.meshForPart({kind:'box',size:[800,600,800]});
const recipe={version:1,unit:'mm',name:'測試櫃',parts:[{
  kind:'mesh',name:'櫃體',id:'body',vertices:mesh.vertices,faces:mesh.faces,
  position:[0,0,400],rotation:[0,0,0],uvs:mesh.vertices.map(([x,y])=>[x/800,y/600])
}]};
const root=[1,0,0,0,0,1,0,0,0,0,1,0,100,200,0,1];
function photo(view,span) {
  const data=new Uint8ClampedArray(320*320*4);
  for(let y=60;y<260;y++) for(let x=160-span/2;x<160+span/2;x++) data[4*(y*320+x)+3]=255;
  return {view,imageData:{width:320,height:320,data}};
}
const biased=[photo('front',216),photo('right',140)];

test('corrects synthetic proportions while retaining UVs, transform and height',async()=>{
  const original=JSON.stringify([recipe,root]);
  const r=await suggest(recipe,root,biased);
  assert.ok(r.candidate,JSON.stringify(r));
  assert.deepEqual(r.changes.map(c=>c.axis),[0,1]);
  assert.ok(r.after.every((s,i)=>s>r.before[i]));
  const {recipe:updated,root_transform}=r.candidate;
  assert.deepEqual(root_transform,root);
  assert.deepEqual(updated.parts.map(p=>[p.id,p.uvs]),recipe.parts.map(p=>[p.id,p.uvs]));
  const size=G.buildRecipe(updated,root_transform).bounds.size;
  assert.ok(Math.abs(size[0]-864)<8 && Math.abs(size[1]-560)<8);
  assert.equal(size[2],800);
  assert.equal(JSON.stringify([recipe,root]),original);
});

test('keeps locked spans fixed and reports exhausted locks',async()=>{
  const r=await suggest(recipe,root,biased,{locked:[0,2]});
  assert.deepEqual(r.changes.map(c=>c.axis),[1]);
  assert.equal(G.buildRecipe(r.candidate.recipe,root).bounds.size[0],800);
  const locked=await suggest(recipe,root,biased,{locked:[0,1]});
  assert.equal(locked.candidate,null);
  assert.match(locked.reason,/鎖定/);
});

test('declines exact matches, duplicate directions and cropped photos',async()=>{
  for(const photos of [[photo('front',200),photo('side',150)],
    [photo('side',150),photo('right',150)],[biased[0],photo('side',320)]]) {
    const r=await suggest(recipe,null,photos);
    assert.equal(r.candidate,null);
    assert.deepEqual(r.changes,[]);
    assert.deepEqual(r.after,r.before);
  }
});

test('cancellation during verification discards tentative edits',async()=>{
  let progress=0;
  const r=await suggest(recipe,root,biased,{progress:n=>{progress=n;},cancelled:()=>progress>=.55});
  assert.match(r.reason,/取消/);
  assert.equal(r.candidate,null);
  assert.deepEqual(r.changes,[]);
});

test('opposing front and back evidence does not force a width edit',async()=>{
  const r=await suggest(recipe,root,[biased[0],photo('back',184)]);
  assert.equal(r.candidate,null);
  assert.match(r.warnings.join(''),/不一致/);
});

test('open silhouette uses the registered projection and keeps separate parts',async()=>{
  const parts=[-1,1].map((sign,i)=>({...recipe.parts[0],id:'panel'+i,
    position:[sign*320,0,400],vertices:mesh.vertices.map(([x,y,z])=>[x*.2,y,z])}));
  const front=photo('front',216);
  for(let y=60;y<260;y++) front.imageData.data.fill(0,4*(320*y+92),4*(320*y+228));
  // Connect the uprights with a top rail in both the photo and the model.
  for(let y=60;y<100;y++) for(let x=92;x<228;x++) front.imageData.data[4*(320*y+x)+3]=255;
  parts.push({...recipe.parts[0],id:'rail',position:[0,0,720],
    vertices:mesh.vertices.map(([x,y,z])=>[x*.6,y,z*.2])});
  const r=await suggest({...recipe,parts},null,[front,photo('right',150)]);
  assert.ok(r.candidate,JSON.stringify(r));
  assert.ok(r.after[0]>r.before[0]);
  assert.deepEqual(r.candidate.recipe.parts.map(p=>p.id),parts.map(p=>p.id));
});
