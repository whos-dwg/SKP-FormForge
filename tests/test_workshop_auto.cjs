'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const file=__dirname+'/../outputs/v1.7.0-blind/poaeng/clean/clean.recipe.json',skip=!fs.existsSync(file);
const P=require('../extension/autosad_furniture_studio/ui/workspace_pack');

test('suggestions and presets drive a draft that saves compactly and reopens unchanged',{skip},async t=>{
  const {page,by}=await require('./browser_fixture.cjs').boot(t,{viewport:{width:1280,height:900}});
  page.setDefaultTimeout(25000);
  await page.evaluate(recipe=>{StudioCanvas.clear();StudioCanvas.add({recipe})},require(file));
  await by('workshopOpen').click();
  const ready=id=>page.waitForSelector('#shopPresets [data-preset="'+id+'"][aria-disabled=false]');
  const steps=async n=>assert.match(await by('shopSteps').textContent(),new RegExp('^'+n+' 步'),await by('shopStatus').textContent());

  // Without a selection every rail preset explains itself and changes nothing.
  await page.waitForSelector('#shopPresets [data-preset="rails-ladder"][aria-disabled=true]');
  const before=await by('shopLevels').inputValue();
  await page.click('#shopPresets [data-preset="rails-ladder"]',{force:true});
  assert.equal(await by('shopLevels').inputValue(),before);
  assert.match(await by('shopStatus').textContent(),/左框與右框/);

  await by('shopAuto').click();await ready('rails-ladder');
  assert.equal(await by('shopLeft').textContent(),'左框 · 2');
  assert.equal(await by('shopRight').textContent(),'右框 · 2');
  await page.click('#shopPresets [data-preset="rails-ladder"]');
  assert.equal((await by('shopLevels').inputValue()).split(',').length,3);
  await by('shopAdd').click();await steps(1);

  await page.click('[data-shop=bend]');assert.ok(await by('shopAuto').isHidden());
  await ready('bend-relaxed');await page.click('#shopPresets [data-preset="bend-relaxed"]');
  assert.notEqual(await by('shopRise').inputValue(),'0');
  await by('shopAdd').click();await steps(2);

  await page.click('[data-shop=metal]');await ready('metal-medium');
  await page.click('#shopPresets [data-preset="metal-medium"]');
  await by('shopAuto').click();await page.waitForFunction(()=>document.getElementById('shopPicked').textContent==='已選 2 件');
  await by('shopScan').click();assert.equal(await page.locator('#shopHeads input').count(),6);
  await by('shopAdd').click();await steps(3);

  await page.click('[data-shop=finish]');assert.ok(await by('shopPresets').isHidden());
  await by('shopAuto').click();
  await page.waitForFunction(()=>document.getElementById('shopStatus').textContent.includes('請先點選'));
  await page.click('#shopList [data-id="part_07"]');await by('shopAuto').click();
  await page.waitForFunction(()=>/加入同材質槽/.test(document.getElementById('shopStatus').textContent));
  assert.ok(Number((await by('shopPicked').textContent()).match(/\d+/)[0])>1);
  await by('shopAdd').click();await steps(4);
  await by('shopApply').click();

  const current=()=>page.evaluate(()=>JSON.stringify(StudioCanvas.history.current.recipe));
  const made=await current();
  const download=page.waitForEvent('download');await by('saveProject').click();
  const saved=await(await download).path(),doc=JSON.parse(fs.readFileSync(saved,'utf8'));
  assert.equal(doc.version,2);
  const full=await P.unpack(doc);
  assert.equal(full.history.length,2);
  assert.equal(JSON.stringify(full.recipe),made);
  await page.reload();await page.waitForFunction(()=>!!window.StudioCanvas);
  // Proves the reopened model comes from the file, not from whatever the reload left.
  assert.notEqual(await page.evaluate(()=>JSON.stringify(StudioCanvas.history.current?.recipe??null)),made);
  const picker=page.waitForEvent('filechooser');await by('openProject').click();
  await(await picker).setFiles({name:'saved.autosad.json',mimeType:'application/json',buffer:fs.readFileSync(saved)});
  await page.waitForFunction(()=>StudioCanvas.history.current?.recipe.parts.some(p=>p.id==='rail_1'));
  assert.equal(await current(),made);
});
