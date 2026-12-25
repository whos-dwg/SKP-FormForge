'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {boot,fixture,frames}=require('./browser_fixture.cjs');

async function addPhoto(app){
  const data=await app.page.evaluate(()=>{
    const c=document.createElement('canvas');c.width=c.height=220;
    const g=c.getContext('2d');g.fillStyle='white';g.fillRect(0,0,220,220);
    g.fillStyle='#836040';g.fillRect(40,35,140,150);
    return c.toDataURL().split(',')[1];
  });
  await app.by('imageFiles').setInputFiles({name:'front.png',mimeType:'image/png',buffer:Buffer.from(data,'base64')});
  await app.page.locator('.images select').selectOption('front');
}
test('local overlay, proportional sizing and material changes preserve independent versions',async t=>{
  const app=await boot(t), {page,by}=app;
  await page.evaluate(()=>{
    StudioCanvas.clear();
    const parts=[-35,35].map((x,i)=>{
      const m=FurnitureGeometry.meshForPart({kind:'box',size:[70,50,150]});
      return {kind:'mesh',id:'p'+i,name:'part '+i,position:[x,0,75],rotation:[0,0,0],
        color:[30,40,50],material_group:'frame',vertices:m.vertices,faces:m.faces,
        uvs:m.vertices.map(()=>[0,0])};
    });
    StudioCanvas.add({recipe:{version:1,unit:'mm',name:'QA',parts}});
  });
  await addPhoto(app);
  await by('comparePhoto').click();
  await page.waitForFunction(()=>document.querySelector('#compareScore').textContent.endsWith('%'));
  assert.ok(parseFloat(await by('compareScore').textContent())>95);
  assert.equal(await page.locator('#zoneScores meter').count(),3);
  await by('anchorSize').fill('300');
  await by('applyAnchor').click();
  assert.deepEqual(await page.evaluate(()=>StudioCanvas.viewport.getDimensions()),[280,100,300]);
  await by('comparePhoto').click();
  await page.waitForFunction(()=>document.querySelector('#compareScore').textContent.endsWith('%'));
  await by('matchSlots').click();
  assert.equal(await page.locator('.slot-choices input').count(),2);
  await page.locator('#slotSuggestions input[type=color]').first().fill('#a08855');
  await by('applySlots').click();
  const colors=()=>page.evaluate(()=>StudioCanvas.history.current.recipe.parts.map(p=>p.color));
  assert.deepEqual(await colors(),[[160,136,85],[160,136,85]]);
  await page.locator('#parts button').first().click();
  await by('partColor').fill('#304050');
  await page.locator('#editor button[type=submit]').click();
  assert.deepEqual(await colors(),[[48,64,80],[48,64,80]]);
  await by('detachSlot').click();
  await by('partColor').fill('#112233');
  await page.locator('#editor button[type=submit]').click();
  assert.deepEqual(await colors(),[[17,34,51],[48,64,80]]);
  const entries=(await app.snapshot()).history;
  assert.deepEqual(entries[0].recipe.parts[0].color,[30,40,50]);
  assert.deepEqual(entries.at(-1).recipe.parts[0].uvs,entries[0].recipe.parts[0].uvs);
  assert.equal(entries.at(-1).recipe.parts.length,2);
  assert.deepEqual(await app.requests(),[]);
});
test('pending cloud work survives initialization and resumes without a generate action',async t=>{
  const pending={name:'QA',task_id:'test-123'};
  const app=await boot(t,{native:true,state:{cloud3d:{configured:true,pending}}});
  await app.by('family').selectOption('cloud3d');
  await addPhoto(app);
  await app.disabled('generate');
  await app.by('brief').press('Control+Enter');
  await app.queue('cloud3d_resume',{started:true});
  await app.by('resumeTask').click();
  await app.emit('cloud3d_done',{recipe:fixture(),stats:{scale_factors:[2,2,2]},task_ids:{generation:'test-123'}});
  await app.emit('state',{cloud3d:{pending:null,busy:false}});
  const actions=(await app.requests()).filter(r=>r.action.startsWith('cloud3d_'));
  assert.deepEqual(actions.map(r=>r.action),['cloud3d_resume','cloud3d_received']);
  assert.equal(actions[1].payload.task_id,'test-123');
  assert.deepEqual(actions[0].payload,{});
  assert.equal(await app.by('recovery').isVisible(),false);
  assert.equal((await app.snapshot()).recipe.name,'QA table');
});
test('generated versions show and save the time they took, edits and resumed tasks do not',async t=>{
  const app=await boot(t,{native:true,state:{cloud3d:{configured:true}}});
  const done=data=>app.emit('cloud3d_done',{recipe:fixture(),stats:{},...data});
  const times=async()=>(await app.snapshot()).history.map(e=>e.elapsed);
  const label=()=>app.page.locator('#versions button small').first().textContent();
  await done({elapsed:75.4});
  assert.match(await label(),/花費 1 分 15 秒/);
  await done({elapsed:42});
  assert.match(await label(),/花費 42 秒/);
  await done({elapsed:9,resumed:true});
  assert.doesNotMatch(await label(),/花費/);
  await app.emit('state',{busy:true});
  await app.emit('preview',{state:'preview',recipe:{...fixture(),name:'Codex chair'},root_pid:'7',can_accept:true,elapsed:815});
  await app.emit('state',{busy:false});
  assert.match(await label(),/花費 13 分 35 秒/);
  assert.deepEqual(await times(),[75,42,undefined,815]);
});
test('no task ID blocks submission until the user explicitly forgets the record',async t=>{
  const app=await boot(t,{native:true,state:{cloud3d:{configured:true,pending:{name:'QA',task_id:null}}}});
  await app.disabled('resumeTask');
  await app.by('forgetTask').click();
  await app.by('no').click();
  await frames(app.page);
  assert.ok(await app.by('recovery').isVisible());
  await app.queue('cloud3d_forget',{pending:null});
  await app.by('forgetTask').click();
  await app.by('yes').click();
  await app.by('recovery').waitFor({state:'hidden'});
  assert.deepEqual((await app.requests()).filter(r=>r.action.startsWith('cloud3d_')).map(r=>r.action),['cloud3d_forget']);
});
test('an invalid delivered mesh cannot acknowledge or discard a recoverable task',async t=>{
  const pending={name:'QA',task_id:'unfinished'};
  const app=await boot(t,{native:true,state:{cloud3d:{configured:true,pending}}});
  await app.emit('cloud3d_done',{recipe:{},task_ids:{generation:'unfinished'}});
  assert.ok(await app.by('recovery').isVisible());
  assert.ok(!(await app.requests()).some(r=>r.action.startsWith('cloud3d_')));
});
test('photos never inherit the example sizes, and typed sizes stay',async t=>{
  const app=await boot(t,{native:true,state:{cloud3d:{configured:true}}});
  const sizes=async()=>Promise.all([0,1,2].map(i=>app.by('dimensions'+i).inputValue()));
  await app.by('sample').click();
  assert.deepEqual(await sizes(),['720','750','790']);
  // Choosing the cloud route leaves the example mode before any photo is added.
  await app.by('family').selectOption('cloud3d');
  await app.by('dimensions2').fill('775');
  await addPhoto(app);
  assert.deepEqual(await sizes(),['','','775']);
  await app.by('generate').click();
  const req=(await app.requests()).find(r=>r.action==='cloud3d_generate');
  assert.deepEqual(req.payload.dimensions,{height:775});
});
test('default cloud sizing keeps proportions and prioritizes explicit height',async t=>{
  const app=await boot(t,{native:true,state:{cloud3d:{configured:true}}});
  await app.by('family').selectOption('cloud3d');
  await addPhoto(app);
  for(const [i,n] of ['500','510','780'].entries())await app.by('dimensions'+i).fill(n);
  await app.by('generate').click();
  const req=(await app.requests()).find(r=>r.action==='cloud3d_generate');
  assert.deepEqual(req.payload.dimensions,{height:780});
});
