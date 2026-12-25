'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const ui='../extension/autosad_furniture_studio/ui/';
const O=require(ui+'workshop_ops'),D=require(ui+'workspace'),A=require(ui+'seat_anchors'),M=require(ui+'material_match');
const file=__dirname+'/../outputs/v1.7.0-blind/poaeng/clean/clean.recipe.json',skip=!fs.existsSync(file);
const box={name:'frame',id:'frame',kind:'mesh',color:[40,50,60],material_group:'x',position:[0,0,0],rotation:[0,0,0],...require(ui+'model_viewport').geometry.meshForPart({kind:'box',size:[50,45,500]})};
const fixture={version:1,unit:'mm',name:'test',parts:[box]};
test('only the bundled finishes can roundtrip, blocked on external textures and transparency',()=>{
  const applied=O.finish(fixture,null,['frame'],'birch','straight').recipe;
  assert.equal(applied.parts[0].finish,'birch_straight');
  assert.equal(fixture.parts[0].finish,undefined);
  assert.equal(O.charts(applied).frame.length,box.faces.length);
  assert.throws(()=>M.paint(applied,'frame','#102030'));
  for(const variant of [{finish:'../test'},{finish:'birch'},{opacity:.5},{pbr_textures:{base_color:'a.png'}}])
    assert.throws(()=>D.validate({...fixture,parts:[{...applied.parts[0],...variant}]}));
  assert.throws(()=>O.finish(fixture,null,['frame'],'walnut','bent'));
  assert.throws(()=>O.bend(fixture,null,5,0));
});
test('connected upper assembly follows measured centre heights and holds all seat dimensions',{skip},()=>{
  const recipe=require(file),orig=JSON.stringify(recipe);
  const cfg={leftIds:['part_12','part_13'],rightIds:['part_07','part_14'],levels:[442,752,905],height:42,depth:15,bow:12,lock:true};
  const q=O.rails(recipe,null,cfg),roles=A.detect(q.recipe,null);
  const first=A.measure(recipe,null,roles),base=A.measure(q.recipe,null,roles);
  assert.ok(Math.abs(first.depth-base.depth)<1e-6);
  const bent=O.bend(q.recipe,null,10,8);
  assert.equal(bent.contacts,71);
  assert.equal(bent.to.length,2);
  bent.to.forEach((v,i)=>assert.ok(Math.abs(v-bent.from[i]-10)<1e-6));
  assert.equal(JSON.stringify(recipe),orig);
  assert.throws(()=>O.bend(recipe,null,41,0));
  assert.throws(()=>O.bend(recipe,null,0,0));
});
test('dialog cancel, stale scan, undo and original preview do not modify history',{skip},async t=>{
  const {page,by}=await require('./browser_fixture.cjs').boot(t,{viewport:{width:1120,height:850}});
  page.setDefaultTimeout(18000);
  await page.evaluate(recipe=>{StudioCanvas.clear();StudioCanvas.add({recipe})},require(file));
  await by('workshopOpen').click();await page.click('[data-shop=metal]');
  for(const id of ['part_03','part_04'])await page.click('#shopList [data-id="'+id+'"]');
  await by('shopScan').click();assert.equal(await page.locator('#shopHeads input').count(),6);
  await by('shopMax').fill('19');assert.equal(await page.locator('#shopHeads input').count(),0);
  await by('shopScan').click();await by('shopAdd').click();
  await by('shopBefore').click();assert.ok(await by('shopApply').isDisabled());
  await by('shopAfter').click();await by('shopUndo').click();
  assert.ok(await by('shopApply').isDisabled());
  await by('shopClose').click();
  assert.deepEqual(await page.evaluate(()=>[StudioCanvas.history.entries.length,StudioCanvas.history.current.recipe.parts.length]),[1,24]);
});
