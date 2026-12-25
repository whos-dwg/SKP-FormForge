'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chair}=require('./cushion_check.cjs');
let chromium;try{({chromium}=require('playwright'))}catch{}
const file=path.join(__dirname,'../outputs/v1.3.0/Calicut.autosad.json');
const ready=chromium&&fs.existsSync(file);
test('weave tab splits, traces, edits, builds and undoes without touching the source',{skip:!ready,timeout:90000},async()=>{
 const b=await chromium.launch({headless:true,channel:'chrome'});
 try{
  const page=await b.newPage({offline:true,viewport:{width:1280,height:900}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(pathToFileURL(path.join(__dirname,'../extension/autosad_furniture_studio/ui/index.html')).href);
  const d=JSON.parse(fs.readFileSync(file)),raw=d.history[0].recipe;
  await page.evaluate(r=>StudioCanvas.add({recipe:r}),raw);
  const by=id=>page.locator('#'+id),text=id=>by(id).textContent();
  const before=await page.evaluate(()=>JSON.stringify(StudioCanvas.history.current.recipe));
  await by('workshopOpen').click();await page.click('[data-shop=weave]');
  assert.ok(await by('shopAuto').isHidden());assert.ok(await by('shopPresets').isHidden());
  await by('shopAdd').click();assert.match(await text('shopStatus'),/先自動描管/);
  await by('shopSplit').click();
  await page.waitForFunction(()=>document.querySelector('#shopSteps').textContent.startsWith('1 步'),null,{timeout:30000});
  assert.match(await text('shopPicked'),/已選 1 件/);
  await by('shopTrace').click();
  await page.waitForFunction(()=>document.querySelector('#shopTube').options.length===3,null,{timeout:20000});
  const auto=await by('weave_sleeve').inputValue();assert.ok(+auto>500);
  // A malformed line is reported and nothing is built.
  const good=await by('shopNodes').inputValue();
  await by('shopNodes').fill('1, 2');await by('shopNodes').blur();assert.match(await text('shopStatus'),/格式/);
  await by('shopAdd').click();assert.match(await text('shopSteps'),/^1 步/);
  await by('shopNodes').fill(good);await by('shopNodes').blur();
  // Typed values survive later edits of the centre line; untouched ones follow it.
  await by('weave_count').fill('40');
  await by('shopNodes').fill(good.split('\n').map(l=>{const n=l.split(',').map(Number);n[1]*=1.1;return n.join(', ')}).join('\n'));await by('shopNodes').blur();
  assert.equal(await by('weave_count').inputValue(),'40');assert.notEqual(await by('weave_sleeve').inputValue(),auto);
  await by('shopAdd').click();
  await page.waitForFunction(()=>document.querySelector('#shopSteps').textContent.startsWith('2 步'),null,{timeout:20000});
  assert.match(await text('shopSteps'),/40 股/);
  await by('shopUndo').click();assert.match(await text('shopSteps'),/^1 步/);
  await by('shopClose').click();
  assert.equal(await page.evaluate(()=>JSON.stringify(StudioCanvas.history.current.recipe)),before);
  assert.deepEqual(errors,[]);
 }finally{await b.close()}
});

const start=path.join(__dirname,'../outputs/product-6/Calicut-start.autosad.json');
const shots=[['front','ref-0-front'],['right','ref-1-right'],['back','ref-2-back'],['reverse','ref-3-reverse']]
  .map(([view,name])=>[view,path.join(__dirname,'../work/p6-main',name+'.jpg')]);
const photos=chromium&&fs.existsSync(start)&&shots.every(([,f])=>fs.existsSync(f));
test('photo calibration on Calicut: refuses without photos, cancels, fixes the legs, stays editable and undoable',{skip:!photos,timeout:240000},async()=>{
 const b=await chromium.launch({headless:true,channel:'chrome'});
 try{
  const page=await b.newPage({offline:true,viewport:{width:1280,height:900}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(pathToFileURL(path.join(__dirname,'../extension/autosad_furniture_studio/ui/index.html')).href);
  const doc=JSON.parse(fs.readFileSync(start));
  const open=async images=>{
    const picker=page.waitForEvent('filechooser');await page.click('#openProject');
    await(await picker).setFiles({name:'c.autosad.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({...doc,images,dimensions:{width:698.5,depth:660.4,height:850.9}}))});
    await page.waitForFunction(n=>StudioCanvas.history.current?.recipe.name==='Calicut'&&document.querySelectorAll('.images img').length===n,images.length);
  };
  const by=id=>page.locator('#'+id),text=id=>by(id).textContent();
  const idle=()=>page.waitForFunction(()=>document.getElementById('shopPhotoStop').hidden,null,{timeout:150000});
  const feet=async()=>{
    const out={};
    for(const [i,role] of [[0,'front'],[1,'rear']]){await by('shopTube').selectOption(String(i));out[role]=Math.abs(+(await by('shopNodes').inputValue()).split('\n')[0].split(',')[0])}
    await by('shopTube').selectOption('0');return out;
  };
  const enter=async()=>{await by('workshopOpen').click();await page.click('[data-shop=weave]')};

  await open([]);await enter();
  assert.equal(await by('shopKnownW').inputValue(),'698.5');
  await by('shopPhoto').click();await idle();
  assert.match(await text('shopStatus'),/至少|2 至 4 張/);assert.match(await text('shopSteps'),/不改動/);
  await by('shopClose').click();

  await open(shots.map(([view,file])=>({name:path.basename(file),mime:'image/jpeg',view,data:fs.readFileSync(file).toString('base64')})));
  const before=await page.evaluate(()=>JSON.stringify(StudioCanvas.history.current.recipe));
  await enter();
  await by('shopPhoto').click();
  await page.waitForFunction(()=>/相機|腳位/.test(document.getElementById('shopStatus').textContent),null,{timeout:60000});
  assert.ok(await by('shopApply').isDisabled()&&await by('shopAdd').isDisabled());
  await by('shopPhotoStop').click();
  assert.match(await text('shopStatus'),/已取消/);assert.match(await text('shopSteps'),/^1 步/);
  const traced=await feet();assert.ok(traced.front<300&&traced.rear>310,JSON.stringify(traced));

  await by('shopPhoto').click();await idle();
  assert.match(await text('shopStatus'),/校正完成/);assert.match(await text('shopSteps'),/^2 步 · 依照片校正/);
  const rows=await page.$$eval('#shopPhotoReport tr',list=>list.map(r=>Array.from(r.cells,c=>c.textContent)));
  const views=rows.slice(1,5).map(r=>parseFloat(r[2]));
  assert.ok(parseFloat(rows[5][2])>=84&&views.every(v=>v>=80),JSON.stringify(rows.slice(0,6)));
  const got=await feet();
  assert.ok(got.front>=323&&got.front<=343&&got.rear>=273&&got.rear<=293,JSON.stringify(got));
  // A hand edit replaces the calibrated step, and undo returns to the traced lines.
  await by('weave_straps').fill('6');await by('shopAdd').click();
  assert.match(await text('shopSteps'),/^2 步 · .*照片校正後修改/);assert.match(await text('shopTip'),/15 件/);
  await by('shopUndo').click();
  assert.match(await text('shopSteps'),/^1 步/);assert.deepEqual(await feet(),traced);
  await by('shopClose').click();
  assert.equal(await page.evaluate(()=>JSON.stringify(StudioCanvas.history.current.recipe)),before);
  // Calibrate once more and keep it, to check the finished geometry itself.
  await enter();await by('shopPhoto').click();await idle();
  await by('weave_straps').fill('6');await by('shopAdd').click();await by('shopApply').click();
  await page.waitForFunction(()=>StudioCanvas.history.current.recipe.parts.some(p=>p.name==='側背編繩'));
  const made=chair(await page.evaluate(()=>StudioCanvas.history.current.recipe.parts));
  assert.equal(made.seat,0,'seat cushion past the cords or tubes');assert.equal(made.back,0,'back cushion past the cords or tubes');
  assert.ok(made.daylight.least<=3&&made.daylight.widest<=3,JSON.stringify(made.daylight));
  assert.deepEqual(errors,[]);
 }finally{await b.close()}
});
