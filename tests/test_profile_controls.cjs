'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {boot}=require('./browser_fixture.cjs');
const dir=__dirname+'/../outputs/product-2/';
test('open the practice canvas and reject conflicting dimensions before fitting the posts',
 {skip:!fs.existsSync(dir+'profile-start.autosad.json')||!fs.existsSync(dir+'before.json')},async t=>{
  const {page,by}=await boot(t,{viewport:{width:1020,height:780}});
  page.setDefaultTimeout(20000);
  const pick=page.waitForEvent('filechooser');
  await by('openProject').click();
  await(await pick).setFiles(dir+'profile-start.autosad.json');
  await page.waitForFunction(()=>StudioCanvas.history.current.recipe.name==='EKENÄSET');
  await by('structureOpen').click();await by('clearSpec').click();
  await by('useSeatSpec').check();await page.locator('#profileControls summary').click();
  for(const [k,v] of Object.entries({Setback:20,Splay:9,Drop:16}))await by('profile'+k).fill(String(v));
  await by('dimensionRequest').fill('座高改為440');
  await by('runDimension').click();
  assert.ok(await by('structureApply').isDisabled());
  assert.match(await by('textStatus').innerText(),/微調/);
  await by('dimensionRequest').fill('');
  await by('specPreview').click();
  await page.waitForFunction(()=>!document.querySelector('#structureApply').disabled);
  await by('structureApply').click();
  const recipe=JSON.parse(await page.evaluate(()=>JSON.stringify(StudioCanvas.history.current.recipe)));
  assert.deepEqual(recipe,require(dir+'before.json'));
});
