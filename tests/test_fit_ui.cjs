'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {boot}=require('./browser_fixture.cjs');
test('photo proportion preview is cancellable, manual, and keeps the locked depth',async t=>{
  const {page,by}=await boot(t);
  const files=await page.evaluate(()=>{
    StudioCanvas.clear();
    StudioCanvas.add({recipe:{name:'比例測試',unit:'mm',version:1,parts:[{kind:'box',id:'body',name:'櫃體',position:[0,0,400],size:[800,600,800]}]}});
    return [216,150].map(width=>{
      const el=document.createElement('canvas');el.width=el.height=320;
      el.getContext('2d').fillRect(160-width/2,60,width,200);
      return el.toDataURL().split(',')[1];
    });
  });
  await by('imageFiles').setInputFiles(files.map((data,i)=>({name:i+'.png',mimeType:'image/png',buffer:Buffer.from(data,'base64')})));
  for(const [i,v] of ['front','side'].entries())await page.locator('.images select').nth(i).selectOption(v);
  await by('shapeOpen').click();
  await page.locator('[data-shape=fit]').click();
  await by('lockDepth').check();
  await page.evaluate(()=>{const b=document.querySelector('#shapeRun');b.click();b.click()});
  assert.match(await by('shapeNote').innerText(),/停止/);
  await by('shapeRun').click();
  await page.waitForFunction(()=>!document.getElementById('shapeApply').disabled);
  assert.equal(await page.locator('#fitScores .row').count(),2);
  assert.equal(await page.evaluate(()=>StudioCanvas.history.entries.length),1);
  await by('shapeApply').click();
  const size=await page.evaluate(()=>StudioCanvas.viewport.getDimensions());
  assert.ok(size[0]>850 && size[0]<880);
  assert.deepEqual(size.slice(1),[600,800]);
});
