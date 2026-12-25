'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {boot,frames}=require('./browser_fixture.cjs');

async function addModel(app,texture=false){
  await app.page.evaluate(texture=>{
    StudioCanvas.clear();
    const part=(id,position,size)=>({id,name:id,position,kind:'mesh',rotation:[0,0,0],
      color:[110,90,85],material_group:'材質 '+id,...FurnitureGeometry.meshForPart({kind:'box',size})});
    const parts=[part('seat',[0,0,440],[460,430,86]),part('back',[0,150,590],[510,190,320]),
      ...[[-210,-190],[210,-190],[210,190],[-210,190]].map(([x,y],i)=>part('leg'+i,[x,y,200+i*.2],[30,30,400]))];
    if(texture)parts[0].pbr_textures={base_color:'test.png'};
    StudioCanvas.add({recipe:{version:1,unit:'mm',name:'測試椅',parts}});
  },texture);
}
const ready=page=>page.waitForFunction(()=>!document.getElementById('cleanApply').disabled);
test('cleanup is a single reversible local revision with independently selectable options',async t=>{
  const app=await boot(t,{viewport:{width:900,height:620}});
  const {page,by}=app;
  await addModel(app);
  const before=await app.snapshot();
  await by('cleanOpen').click();await ready(page);
  await app.disabled('cleanYaw');
  assert.match(await by('feetInfo').innerText(),/0.600 → 0.000/);
  // These deliberately named slots should only change by explicit opt-in.
  assert.equal(await by('cleanSlots').isChecked(),false);
  await by('cleanSlots').check();await ready(page);
  assert.match(await by('slotsInfo').innerText(),/6 → 2/);
  await by('cleanBefore').click();await app.disabled('cleanApply');
  await by('cleanAfter').click();
  await by('cleanKeepSeat').check();await ready(page);
  assert.match(await by('cleanSwatches').innerText(),/座墊候選/);
  await by('cleanKeepSeat').uncheck();await ready(page);
  await page.locator('#cleanSwatches input').first().fill('#1c4250');
  await by('cleanFeet').uncheck();await ready(page);
  assert.deepEqual((await app.snapshot()).recipe,before.recipe);
  await by('cleanApply').click();
  const doc=await page.evaluate(()=>StudioCanvas.workspace());
  assert.equal(doc.history.length,2);
  assert.deepEqual(doc.history[0].recipe,before.recipe);
  assert.deepEqual(doc.recipe.parts[0].color,[28,66,80]);
  assert.deepEqual(doc.recipe.parts[0].color,doc.recipe.parts[1].color);
  assert.deepEqual(doc.recipe.parts.map(p=>p.position),before.recipe.parts.map(p=>p.position));
  await by('cleanOpen').click();await ready(page);
  assert.equal(await by('cleanSlots').isChecked(),false);
  await by('cleanClose').click();
  assert.equal((await app.snapshot()).history.length,2);
  assert.deepEqual(await app.requests(),[]);
});
test('textures are not replaced and host state changes invalidate pending previews',async t=>{
  const app=await boot(t,{native:true});
  await addModel(app,true);
  const original=await app.snapshot();
  await app.by('cleanOpen').click();
  await app.disabled('cleanSlots');
  await app.emit('state',{busy:true});
  await frames(app.page);
  assert.equal(await app.by('cleanDialog').isVisible(),false);
  await app.disabled('cleanOpen');
  assert.deepEqual((await app.snapshot()).history,original.history);
  assert.deepEqual((await app.requests()).map(x=>x.action),['ready']);
});
test('nothing selected keeps the original and cancels an in-flight proposal',async t=>{
  const app=await boot(t);
  await addModel(app);
  await app.by('cleanOpen').click();
  await app.page.evaluate(()=>{
    for(const c of document.querySelectorAll('#cleanDialog input[type=checkbox]'))if(c.checked)c.click();
  });
  await app.page.waitForFunction(()=>document.querySelector('#cleanNotice').textContent.includes('沒有可套用'));
  await app.disabled('cleanApply');
  await app.by('cleanClose').click();
  assert.equal((await app.snapshot()).history.length,1);
});
