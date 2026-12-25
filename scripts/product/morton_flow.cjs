'use strict';
// The whole Morton job through the public controls only: open the generated canvas, attach the
// four maker photos, size it with text, correct its parts from the photos, give frame and seat
// their own black ash slots, then demonstrate a text adjustment. Every typed value is logged.
// Usage: node scripts/product/morton_flow.cjs [--out DIR] [--html PATH]
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert');
const {pathToFileURL}=require('node:url'),{chromium}=require('playwright');
const arg=(n,d)=>{const i=process.argv.indexOf('--'+n);return i<0?d:process.argv[i+1]};
const out=path.resolve(arg('out','outputs/product-7/morton')),ui=path.resolve('extension/autosad_furniture_studio/ui')+'/';
const D=require(ui+'workspace'),P=require(ui+'workspace_pack'),O=require(ui+'workshop_ops');
const {openCase,packagedPage,MORTON}=require('./photo_case.cjs');
const html=packagedPage(arg('html'));
const {width,depth,height}=MORTON.size;
// The only values typed by hand, with where each one comes from.
const typed=[
  {value:'外框 '+[width,depth,height].join(' × ')+' mm',source:'官方規格'},
  {value:'座高提高 2 公分',source:'任務指定的文字微調示範，不進交付模型'},
  {value:'照片視角 背面／斜視·背靠左／側面·朝右／正面',source:'照片內容'},
  {value:'座面零件的材質槽名稱「黑梣木 座面」',source:'分槽名稱，任意文字'}];
fs.mkdirSync(path.join(out,'ui'),{recursive:true});

(async()=>{
 const browser=await chromium.launch({headless:true,channel:'chrome'});
 const steps=[];const note=(step,result)=>{steps.push({step,result});console.log(step,'→',typeof result==='string'?result:JSON.stringify(result))};
 try{
  const page=await browser.newPage({offline:true,viewport:{width:1440,height:1020},acceptDownloads:true}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(pathToFileURL(html).href);
  await openCase(page,MORTON);
  // The untouched starting recipe, scored and audited beside the result.
  fs.writeFileSync(path.join(out,'original.json'),JSON.stringify(await page.evaluate(()=>StudioCanvas.history.current.recipe)));
  const text=async sel=>(await page.textContent(sel)||'').replace(/\s+/g,' ').trim();
  const shot=name=>page.screenshot({path:path.join(out,'ui',name+'.png')});
  const current=()=>page.evaluate(()=>StudioCanvas.history.current);
  const save=async name=>{
    const download=page.waitForEvent('download');await page.click('#saveProject');
    const file=path.join(out,name);await(await download).saveAs(file);
    return D.workspace(await P.unpack(JSON.parse(fs.readFileSync(file,'utf8'))));
  };
  const measured=()=>page.$$eval('#measuredChanges tbody tr',rows=>rows.map(r=>[...r.cells].map(c=>c.textContent.trim()).join(' | ')));
  const dimension=async request=>{
    await page.fill('#dimensionRequest',request);
    await page.evaluate(()=>{document.getElementById('textStatus').textContent=''});
    await page.click('#runDimension');
    await page.waitForFunction(()=>{const s=document.getElementById('textStatus').textContent;return s&&!/正在|分析中|試算中/.test(s)},null,{timeout:120000});
    return {status:await text('#textStatus'),table:await measured(),draft:await page.isEnabled('#structureApply')};
  };

  // 1. Outer size by text. The generated chair already has it, which the tool reports.
  await page.click('#structureOpen');
  note('文字定尺到官方外框',await dimension('總寬 '+width+'，總深 '+depth+'，總高 '+height));
  if(await page.isEnabled('#structureApply'))await page.click('#structureApply');else await page.click('#structureClose');

  // 2. Photo comparison and part correction.
  await page.click('#photoFitOpen');
  await page.waitForFunction(()=>!document.getElementById('photoFitRun').disabled,null,{timeout:300000});
  note('照片比對（起點）',{score:await text('#photoFitScore'),status:await text('#photoFitStatus')});
  await shot('compare-start');
  await page.fill('#photoFitWidth',String(width));await page.fill('#photoFitDepth',String(depth));await page.fill('#photoFitHeight',String(height));
  await page.click('#photoFitRun');
  await page.waitForFunction(()=>!document.getElementById('photoFitApply').disabled||document.getElementById('photoFitStatus').classList.contains('warn'),null,{timeout:600000});
  note('依照片校正',{score:await text('#photoFitScore'),status:await text('#photoFitStatus'),report:await text('#photoFitReport')});
  await shot('compare-fitted');
  assert.ok(await page.isEnabled('#photoFitApply'),'照片校正沒有產生可套用結果');
  await page.click('#photoFitApply');
  await page.waitForFunction(()=>!document.getElementById('photoFit').open,null,{timeout:10000})
    .catch(async()=>{throw Error('套用失敗：'+await text('#photoFitStatus'))});
  const fitted=await current();

  // 3. Black ash. The seat is the part the seat detector finds; it gets its own slot.
  const seat=await page.evaluate(()=>{const c=StudioCanvas.history.current;return SeatAnchors.detect(c.recipe,c.root_transform).seatId});
  assert.ok(seat,'找不到座面零件');
  const frame=fitted.recipe.parts.map(p=>p.id).filter(id=>id!==seat);
  await page.click('#workshopOpen');await page.click('[data-shop=finish]');
  await page.click('[data-finish=blackash]');await page.click('#shopStraight');
  const finish=async(ids,slot)=>{
    await page.click('#shopReset');
    for(const id of ids)await page.click('#shopList button[data-id="'+id+'"]');
    await page.fill('#shopSlot',slot);await page.click('#shopAdd');
    const status=await text('#shopStatus');
    // The unpackaged page cannot load finish textures for its preview; the finish itself still applies.
    assert.ok(!await page.$eval('#shopStatus',e=>e.classList.contains('warn'))||status.startsWith('貼圖預覽不可用'),status);
    return status;
  };
  note('黑梣木 木框 '+frame.length+' 件',await finish(frame,''));
  note('黑梣木 座面 '+seat,await finish([seat],'黑梣木 座面'));
  await shot('finish');await page.click('#shopApply');
  await page.waitForFunction(()=>!document.getElementById('workshop').open);
  const doc=await save('Morton.autosad.json'),recipe=doc.recipe;
  fs.writeFileSync(path.join(out,'final.json'),JSON.stringify(recipe));
  fs.writeFileSync(path.join(out,'final-grain.json'),JSON.stringify(O.charts(recipe)));
  note('材質槽',Object.fromEntries([...new Set(recipe.parts.map(p=>p.material_group))].map(n=>[n,recipe.parts.filter(p=>p.material_group===n).map(p=>p.id)])));

  // 4. Swap one slot only: the seat goes to walnut and back, the frame must not change.
  await page.click('#workshopOpen');await page.click('[data-shop=finish]');
  await page.click('[data-finish=walnut]');await page.click('#shopStraight');
  await finish([seat],'');await page.click('#shopApply');
  await page.waitForFunction(()=>!document.getElementById('workshop').open);
  const swapped=(await current()).recipe;
  const changed=swapped.parts.filter((p,i)=>JSON.stringify(p)!==JSON.stringify(recipe.parts[i])).map(p=>p.id);
  assert.deepEqual(changed,[seat]);
  note('只換座面材質槽',{changed,seat:swapped.parts.find(p=>p.id===seat).material_group});

  // 5. Text adjustment demonstration on the delivered model; it is not saved as the delivery.
  // A fresh page, so the walnut swap above cannot carry into the demonstration.
  await page.goto(pathToFileURL(html).href);await page.reload();
  const picker=page.waitForEvent('filechooser');await page.click('#openProject');
  await(await picker).setFiles(path.join(out,'Morton.autosad.json'));
  await page.waitForFunction(n=>StudioCanvas.history.current?.recipe.parts.some(p=>p.material_group===n),'黑梣木 座面');
  const measure=()=>page.evaluate(()=>{
    const c=StudioCanvas.history.current,roles=SeatAnchors.detect(c.recipe,c.root_transform);
    const b=FurnitureGeometry.buildRecipe(c.recipe,c.root_transform).bounds;
    return {size:b.size,seat:SeatAnchors.measure(c.recipe,c.root_transform,roles).seatHeight};
  });
  const before=await measure();
  await page.click('#structureOpen');
  const adjust=await dimension('座高提高 2 公分，鎖定外框');
  await shot('text-adjust');
  if(adjust.draft){
    await page.click('#structureApply');
    const after=await measure();
    note('座高 +20 mm 示範',{...adjust,before,after});
    await save('Morton-seat-plus20-demo.autosad.json');
  }else{
    note('座高 +20 mm 示範未產生草稿',{...adjust,before});
    await page.click('#structureClose');
  }
  note('頁面錯誤',errors.join('; ')||'無');
  assert.deepEqual(errors,[]);
 }finally{
  fs.writeFileSync(path.join(out,'steps.json'),JSON.stringify({typed,steps},null,1));
  await browser.close();
 }
})().catch(e=>{console.error(e.stack.slice(0,900));process.exitCode=1});
