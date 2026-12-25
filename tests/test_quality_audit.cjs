'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const Q=require('../extension/autosad_furniture_studio/ui/quality_audit');
const {boot,fixture}=require('./browser_fixture.cjs');
test('independent dimensions use raw thresholds and never infer missing axes',()=>{
  assert.equal(Q.dimensions([650,740,750],[null,null,750]).status,'unknown');
  assert.equal(Q.dimensions([105,100,100],[100,100,100]).status,'ok');
  assert.equal(Q.dimensions([115,100,100],[100,100,100]).status,'review');
  assert.equal(Q.dimensions([115.001,100,100],[100,100,100]).status,'fail');
  assert.equal(Q.dimensions([100,100,100],[NaN,100,100]).status,'review');
});
test('each accepted angle must meet the threshold even when the mean is good',()=>{
  const views=[{view:'front',before:.89999,after:.9},{view:'back',before:1,after:.99}];
  assert.equal(Q.outline(views,false,2).status,'review');
  assert.equal(Q.outline(views,true,2).status,'ok');
  assert.equal(Q.outline(views,true,3).status,'unknown');
  assert.equal(Q.outline().status,'unknown');
});
test('a read-only report works without cleanup and never applies reference values',async t=>{
  const {page,by,snapshot}=await boot(t,{native:true});
  const r=fixture();r.parts[0].position[2]+=140;
  await page.evaluate(recipe=>StudioCanvas.add({recipe}),r);
  const original=await snapshot();
  await by('cleanOpen').click();
  await by('qualityPanel').waitFor();
  const buttons=page.locator('#qualityItems button');
  assert.equal(await buttons.nth(2).getAttribute('data-level'),'fail');
  await buttons.nth(2).click();
  await page.locator('#qualityDetail button').first().click();
  await page.locator('#auditTargets input').first().fill('200');
  assert.equal(await buttons.nth(1).getAttribute('data-level'),'fail');
  assert.match(await by('qualityDetail').innerText(),/15%/);
  await by('cleanClose').click();
  assert.deepEqual((await snapshot()).history,original.history);
  await by('cleanOpen').click();
  await by('qualityPanel').waitFor();
  assert.equal(await buttons.nth(1).getAttribute('data-level'),'unknown');
});
