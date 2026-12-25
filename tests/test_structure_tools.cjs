'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {boot,fixture}=require('./browser_fixture.cjs');
const sample=path.resolve(__dirname,'../outputs/v1.3.0-blind/ekenaeset/clean/result.autosad.json');

test('factory dimensions respect cm input, committed axis, old revision and late lock',async t=>{
  const app=await boot(t,{native:true,viewport:{width:900,height:620}});
  const {page,by}=app;
  await page.evaluate(recipe=>StudioCanvas.add({recipe}),fixture());
  await by('unit').selectOption('cm');
  await by('dimensions0').fill('65');
  await by('structureOpen').click();
  assert.equal(await by('specWidth').inputValue(),'650');
  await app.disabled('structureApply');
  // Simulate a covered HtmlDialog where rendering is suspended.
  await page.evaluate(()=>{
    window.resumeFrames=window.requestAnimationFrame;
    window.requestAnimationFrame=()=>0;
    document.querySelector('#specPreview').click();
  });
  await page.waitForFunction(()=>!document.querySelector('#structureApply').disabled);
  await page.evaluate(()=>{window.requestAnimationFrame=window.resumeFrames});
  assert.match(await by('structureSize').innerText(),/650 × 460 × 550/);
  await by('structureBefore').click();await app.disabled('structureApply');
  await by('structureAfter').click();await by('structureApply').click();
  const data=await app.snapshot();
  assert.equal(data.history.length,2);
  assert.deepEqual(data.history[0].recipe.parts[0].size,[620,460,30]);
  assert.equal(await by('dimensions0').inputValue(),'65');
  await by('structureOpen').click();
  await by('specWidth').fill('3000');
  await by('specPreview').click();
  await page.waitForFunction(()=>document.querySelector('#structureNotice').textContent.includes('20%'));
  await app.disabled('structureApply');
  await app.emit('state',{busy:true});
  assert.equal(await by('structureDialog').isVisible(),false);
  assert.deepEqual((await app.requests()).map(r=>r.action),['ready']);
});
test('preview markers do not enter a saved revision, links can be applied individually',
  {skip:!fs.existsSync(sample)},async t=>{
    const app=await boot(t),{page,by}=app;
    page.setDefaultTimeout(15000);
    const picker=page.waitForEvent('filechooser');
    await by('openProject').click();
    await (await picker).setFiles(sample);
    await page.waitForFunction(()=>StudioCanvas.history.entries.length===2);
    await by('structureOpen').click();
    const checks=page.locator('#pairList input');
    assert.equal(await checks.count(),2);
    await checks.first().uncheck();
    await page.locator('#segmentList button').first().click();
    assert.ok(await by('structureLegend').isVisible());
    await by('structureApply').click();
    const result=await page.evaluate(()=>{
      const [raw,old,current]=StudioCanvas.history.entries;
      const parts=current.recipe.parts;
      return {diff:parts.filter((p,i)=>JSON.stringify(p)!==JSON.stringify(old.recipe.parts[i])).map(p=>p.id),
        matched:parts[11].material_group===parts[2].material_group,unchanged:parts[5].material_group===parts[1].material_group};
    });
    assert.deepEqual(result,{diff:['part_12'],matched:true,unchanged:true});
    assert.deepEqual(await app.requests(),[]);
  });
test('empty fields and cancellation cannot apply an old trial',async t=>{
  const app=await boot(t),{page,by}=app;
  await by('structureOpen').click();
  await by('specDepth').fill('760');
  await by('specPreview').click();
  await page.waitForFunction(()=>!document.querySelector('#specPreview').disabled);
  await by('clearSpec').click();
  await app.disabled('specPreview');
  await by('structureClose').click();
  assert.equal((await app.snapshot()).history.length,1);
});
