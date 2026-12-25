'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const f='../extension/autosad_furniture_studio/ui/';
const Forms=require(f+'chair_forms'),M=require(f+'multiview'),W=require(f+'workspace'),G=require(f+'model_viewport').geometry;
const {boot}=require('./browser_fixture.cjs');
const dims={width:520,depth:535,height:795,seat:465};
const synthetic=(w,h,view)=>{
 const a=new Uint8Array(w*h);
 for(let i=8;i<h-8;i++)a.fill(1,i*w+22,(i+1)*w-22);
 return M.prepare(w,h,a,view);
};
test('fit has no single-view fallback, rejects missing sizes, blanks and invalid seat ratios',async()=>{
 const a=synthetic(150,170,'front'),b=synthetic(150,170,'back');
 assert.throws(()=>M.prepare(200,200,new Uint8Array(40000),'front'));
 await assert.rejects(M.fit([a],'wrap',dims));
 await assert.rejects(M.fit([a,b],'wrap',{...dims,height:NaN}));
 await assert.rejects(M.fit([a,b],'wrap',{...dims,seat:789}));
 await assert.rejects(M.fit([a,b],'other',dims));
});
test('interrupt before a solve commits nothing',async()=>{
 await assert.rejects(M.fit([synthetic(160,190,'front'),synthetic(160,180,'back')],'wrap',dims,[],()=>{},()=>true),/取消/);
});
test('full silhouette union and outside-image penalty on a known projection',()=>{
 const src=synthetic(160,180,'front'),v=M.makeView(src,src.h);
 const verts=[[-58,-1,82],[58,-1,82],[58,-1,-82],[-58,-1,-82]].map(([x,y,z])=>[x,y,z+500]);
 const box=[{verts,faces:[[0,1,2],[0,2,3]]}];
 assert.equal(v.score(box,[0,0,0,1000/src.h,0,0]),1);
 const shift=v.score(box,[0,0,0,1000/src.h,33/src.h,0]);
 assert(Math.abs(shift-83/149)<1e-7);
});
test('all form generators produce closed shells at both tessellations',()=>{
 for(const k of ['wrap','swivel','wood']){
  const shape=Forms.shape(k,dims);
  for(let hi of [false,true])for(const p of shape.generate(shape.initial,hi)){
    const edges=new Map();
    for(const f of p.faces)for(let j=0;j<3;j++){
      const a=f[j],b=f[(j+1)%3],id=Math.min(a,b)*12000+Math.max(a,b);
      edges.set(id,(edges.get(id)||0)+(a<b?1:-1));
    }
    assert.equal(edges.size*2,3*p.faces.length);
    assert([...edges.values()].every(v=>v===0));
    assert(p.verts.flat().every(Number.isFinite));
    assert(p.verts.length<=12000);
  }
 }
});
test('fit creates a real model from synthetic masks and never changes the input images',async()=>{
 const imgs=[synthetic(160,190,'front'),synthetic(200,180,'back')];
 const before=imgs.map(r=>r.ref.slice());
 const result=await M.fit(imgs,'wrap',dims,[[54,44,33],[210,142,91]]);
 const built=G.buildRecipe(W.validate(result.recipe).recipe);
 assert.deepEqual(built.warnings,[]);assert.equal(built.parts.length,10);
 assert.equal(result.reports.length,2);
 assert(result.reports.every(v=>v.iou>=0&&v.iou<.9));
 assert.deepEqual(imgs.map(x=>x.ref),before);
 assert.deepEqual(built.dimensions.map(x=>Math.round(x*1e6)/1e6),[520,535,795]);
 assert(Math.abs(built.bounds.min[2])<1e-8);
});
test('new panel shares millimetres, blocks missing photos, and never calls the AI transport',async t=>{
 const a=await boot(t,{native:true}),p=a.page;
 await p.click('[data-tab=calibration]');
 await p.locator('#fitDims input').nth(0).fill('520');
 assert.equal(await a.by('dimensions0').inputValue(),'520');
 await p.click('#fitStart');
 assert.match(await a.by('fitStatus').textContent(),/兩張/);
 assert.equal(await p.evaluate(()=>StudioCanvas.fitReport()),null);
 assert(!(await a.requests()).some(r=>r.action==='send'||r.action==='apply_recipe'));
});
