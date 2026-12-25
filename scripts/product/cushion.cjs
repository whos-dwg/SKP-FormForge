'use strict';
// Cushion shaping on the offline panel, through the public controls only: open the calibrated
// canvas, box the seat, make the back a pillow, apply and save.
// The seat's side band is typed by hand from the maker's front photo, not measured by the tool:
// the two welt seams sit on rows 739 and 807, which the solved front camera puts 43 mm apart,
// and the two half welts make the band about 52 mm. The bulge is left to follow it.
// Usage: node scripts/product/cushion.cjs [--out DIR] [--start CANVAS] [--html FILE]
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url'),{chromium}=require('playwright');
const arg=(name,fallback)=>{const i=process.argv.indexOf('--'+name);return i<0?fallback:process.argv[i+1]};
const out=path.resolve(arg('out','outputs/product-7/cushion')),ui=path.resolve('extension/autosad_furniture_studio/ui')+'/';
const start=path.resolve(arg('start','outputs/product-7/calibrate/Calicut-calibrated.autosad.json'));
const html=path.resolve(arg('html',ui+'index.html'));
const D=require(ui+'workspace'),P=require(ui+'workspace_pack'),C=require(ui+'cushion_shape'),A=require(ui+'seat_anchors');
const {chair}=require('../../tests/cushion_check.cjs');
fs.mkdirSync(out,{recursive:true});
const SEAT_BAND=52;

(async()=>{
 const browser=await chromium.launch({headless:true,channel:'chrome'});
 try{
  const page=await browser.newPage({offline:true,viewport:{width:1440,height:1020}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push('external')});
  await page.goto(pathToFileURL(html).href);
  const picker=page.waitForEvent('filechooser');await page.click('#openProject');await(await picker).setFiles(start);
  await page.waitForFunction(()=>StudioCanvas.history.current?.recipe.name==='Calicut');
  const shot=name=>page.locator('#workshop').screenshot({path:path.join(out,'ui-'+name+'.png')});
  await page.click('#workshopOpen');await page.click('[data-shop=weave]');
  await page.selectOption('[data-cushion=soft_seat] select','box');
  await page.selectOption('[data-cushion=soft_back] select','pillow');
  const band=()=>page.fill('[data-cushion=soft_seat] input[data-key=depth]',String(SEAT_BAND));
  await band();
  const report={seatBandReadFromPhoto:SEAT_BAND,parameters:{}};
  for(const id of ['soft_seat','soft_back'])report.parameters[id]=await page.$$eval('[data-cushion='+id+'] input',l=>Object.fromEntries(l.map(i=>[i.dataset.key,i.valueAsNumber])));
  await page.locator('#shopShape').scrollIntoViewIfNeeded();await shot('parameters');
  const began=Date.now();
  await page.click('#shopShape');
  await page.waitForFunction(()=>document.getElementById('shopSteps').textContent.startsWith('1 步'),null,{timeout:30000});
  report.seconds=(Date.now()-began)/1000;report.title=await page.textContent('#shopSteps');
  for(const view of ['isometric','front','left']){await page.click('[data-shop-view='+view+']');await shot(view)}
  await page.click('#shopUndo');assert.match(await page.textContent('#shopSteps'),/預覽期間/);
  await page.selectOption('[data-cushion=soft_seat] select','box');
  await page.selectOption('[data-cushion=soft_back] select','pillow');
  await band();
  await page.click('#shopShape');
  await page.waitForFunction(()=>document.getElementById('shopSteps').textContent.startsWith('1 步'),null,{timeout:30000});
  await page.click('#shopApply');
  const download=page.waitForEvent('download');await page.click('#saveProject');
  const target=path.join(out,'Calicut-cushion.autosad.json');await(await download).saveAs(target);
  const doc=D.workspace(await P.unpack(JSON.parse(fs.readFileSync(target,'utf8')))),r=doc.recipe;
  assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(out,'final.json'),JSON.stringify(r));
  report.dimensions=A.measure(r,null,A.detect(r,null));
  report.parts=r.parts.length;report.slots=[...new Set(r.parts.map(p=>p.material_group))].length;
  report.vertices=r.parts.reduce((s,p)=>s+p.vertices.length,0);report.faces=r.parts.reduce((s,p)=>s+p.faces.length,0);
  report.edges=Object.fromEntries(['soft_seat','soft_back'].map(id=>[id,C.stray(r.parts.find(p=>p.id===id))]));
  report.cushions=chair(r.parts);
  fs.writeFileSync(path.join(out,'cushion-results.json'),JSON.stringify(report,null,1));
  console.log(JSON.stringify(report,null,1));
 }finally{await browser.close()}
})().catch(e=>{console.error(e.stack.slice(0,900));process.exitCode=1});
