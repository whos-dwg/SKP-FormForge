'use strict';
// Photo calibration on the packaged HTML, through the public controls only: load the untouched
// canvas, attach the four maker photos with their view labels, type the known overall size,
// press the button. No control points are entered. The one hand setting is the number of
// webbing straps under the seat, which hides them: typed afterwards, as in round six.
// Usage: node scripts/product/calibrate.cjs [--out DIR] [--start CANVAS] [--html FILE] [--cloth charcoal|darkgrey]
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url'),{chromium}=require('playwright');
const arg=(name,fallback)=>{const i=process.argv.indexOf('--'+name);return i<0?fallback:process.argv[i+1]};
const out=path.resolve(arg('out','outputs/product-7/calibrate')),ui=path.resolve('extension/autosad_furniture_studio/ui')+'/';
const start=path.resolve(arg('start','outputs/product-6/Calicut-start.autosad.json'));
const html=path.resolve(arg('html',ui+'index.html'));
const cloth=arg('cloth','charcoal');
const size={width:698.5,depth:660.4,height:850.9};
const photos=[['front','ref-0-front'],['right','ref-1-right'],['back','ref-2-back'],['reverse','ref-3-reverse']];
const D=require(ui+'workspace'),P=require(ui+'workspace_pack'),A=require(ui+'seat_anchors');
fs.mkdirSync(out,{recursive:true});

(async()=>{
 const canvas=JSON.parse(fs.readFileSync(start,'utf8'));
 canvas.images=photos.map(([view,name])=>({name:name+'.jpg',mime:'image/jpeg',view,data:fs.readFileSync('work/p6-main/'+name+'.jpg').toString('base64')}));
 canvas.dimensions=size;
 const input=path.join(out,'Calicut-photos.autosad.json');fs.writeFileSync(input,JSON.stringify(canvas));
 const browser=await chromium.launch({headless:true,channel:'chrome'});
 try{
  const page=await browser.newPage({offline:true,viewport:{width:1440,height:1020}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push('external')});
  await page.goto(pathToFileURL(html).href);
  const picker=page.waitForEvent('filechooser');await page.click('#openProject');await(await picker).setFiles(input);
  await page.waitForFunction(()=>StudioCanvas.history.current?.recipe.name==='Calicut');
  const shot=name=>page.locator('#workshop').screenshot({path:path.join(out,'ui-'+name+'.png')});
  const report={};
  await page.click('#workshopOpen');await page.click('[data-shop=weave]');
  const began=Date.now();
  await page.click('#shopPhoto');
  await page.waitForFunction(()=>/校正完成|保留原線/.test(document.getElementById('shopStatus').textContent)||
    (!document.getElementById('shopPhoto').disabled&&document.getElementById('shopPhotoStop').hidden&&document.getElementById('shopStatus').classList.contains('warn')),null,{timeout:180000});
  report.seconds=(Date.now()-began)/1000;
  report.status=await page.textContent('#shopStatus');
  assert.match(report.status,/校正完成/);
  report.tables=await page.$$eval('#shopPhotoReport tr',rows=>rows.map(r=>Array.from(r.cells,c=>c.textContent)));
  await page.locator('#shopPhotoReport').scrollIntoViewIfNeeded();await shot('report');
  report.tubes={};
  for(const i of [0,1,2]){
    await page.selectOption('#shopTube',String(i));
    report.tubes[await page.$eval('#shopTube',e=>e.selectedOptions[0].textContent)]=[await page.inputValue('#shopRadius'),(await page.inputValue('#shopNodes')).split('\n')];
  }
  for(const view of ['front','left','isometric','back']){await page.click('[data-shop-view='+view+']');await shot(view)}
  // Six straps under the seat; adding again replaces the calibrated draft step.
  await page.click('[data-shop=weave]');await page.fill('#weave_straps','6');await page.click('#shopAdd');
  assert.match(await page.textContent('#shopSteps'),/照片校正後修改/,await page.textContent('#shopStatus'));
  await shot('built');
  // Finish as the earlier rounds did: cord count stays automatic, cushions take the chosen cloth.
  await page.click('[data-shop=finish]');await page.click('[data-finish='+cloth+']');
  for(const id of ['soft_seat','soft_back'])await page.click('[data-id='+id+']');
  await page.click('#shopAdd');await page.click('#shopApply');
  await page.click('#structureOpen');

  await page.fill('#dimensionRequest','總寬 698.5，總深 660.4，總高 850.9');
  await page.click('#runDimension');
  await page.waitForFunction(()=>!document.getElementById('measuredChanges').hidden||document.getElementById('textStatus').classList.contains('warn'),null,{timeout:90000});
  assert.ok(await page.isEnabled('#structureApply'),await page.textContent('#textStatus'));
  await page.click('#structureApply');
  const download=page.waitForEvent('download');await page.click('#saveProject');
  const target=path.join(out,'Calicut-calibrated.autosad.json');await(await download).saveAs(target);
  const doc=D.workspace(await P.unpack(JSON.parse(fs.readFileSync(target,'utf8')))),r=doc.recipe;
  assert.deepEqual(errors,[]);
  report.dimensions=A.measure(r,null,A.detect(r,null));
  for(const [k,n] of Object.entries(size))assert.ok(Math.abs(report.dimensions[k]-n)<1e-5,k);
  report.parts=r.parts.map(p=>[p.id,p.name,p.material_group,p.vertices.length,p.faces.length]);
  report.slots=[...new Set(r.parts.map(p=>p.material_group))];
  fs.writeFileSync(path.join(out,'final.json'),JSON.stringify(r));
  // Where the front and rear feet of the finished model touch the floor.
  const feet=r.parts.filter(p=>/^(主框|後腳)/.test(p.name)).map(p=>{
    const v=p.vertices.map(q=>q.map((x,k)=>x+p.position[k])),low=v.filter(q=>q[2]<.5&&q[0]>0||q[2]<.5&&p.name.endsWith('左'));
    return [p.name,low.reduce((s,q)=>s+Math.abs(q[0]),0)/low.length,low.reduce((s,q)=>s+q[1],0)/low.length];
  });
  report.feet=feet;
  fs.writeFileSync(path.join(out,'calibrate-results.json'),JSON.stringify(report,null,1));
  console.log(JSON.stringify({seconds:report.seconds,feet,dimensions:report.dimensions,parts:report.parts.length,slots:report.slots,tables:report.tables},null,1));
 }finally{await browser.close()}
})().catch(e=>{console.error(e.stack.slice(0,900));process.exitCode=1});
