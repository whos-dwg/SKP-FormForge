'use strict';
// Offline rehearsal of the assisted workshop flow on the packaged HTML.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url'),{chromium}=require('playwright');
const out=path.resolve('outputs/product-5'),ui=path.resolve('extension/autosad_furniture_studio/ui')+'/';
const D=require(ui+'workspace'),P=require(ui+'workspace_pack'),A=require(ui+'seat_anchors');
const start=path.join(out,'POAENG-start.autosad.json');
if(!fs.existsSync(start))fs.copyFileSync('outputs/product-4/POAENG-start.autosad.json',start);
(async()=>{
 const browser=await chromium.launch({headless:true,channel:'chrome'});
 try{
  const page=await browser.newPage({offline:true,viewport:{width:1440,height:1020}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push('external')});
  page.setDefaultTimeout(30000);
  await page.goto(pathToFileURL(path.join(out,'Autosad-Model-Canvas-v1.7.0-assist.html')).href);
  const picker=page.waitForEvent('filechooser');await page.click('#openProject');
  await(await picker).setFiles(start);
  await page.waitForFunction(()=>StudioCanvas.history.current?.recipe.name==='POAENG');
  await page.exposeFunction('snapshot',async name=>{
    await page.waitForTimeout(250);
    await page.locator('#workshop').screenshot({path:path.join(out,name+'.png')});
  });
  await page.addScriptTag({path:path.resolve('scripts/product/assist_flow.js')});
  const report=await page.evaluate(()=>assistFlow(window.snapshot));
  const download=page.waitForEvent('download');await page.click('#saveProject');
  const target=path.join(out,'POAENG-assist.autosad.json');await(await download).saveAs(target);
  const stored=JSON.parse(fs.readFileSync(target,'utf8'));
  const doc=D.workspace(await P.unpack(stored));
  assert.deepEqual(errors,[]);
  assert.equal(stored.version,2);assert.equal(doc.history.length,4);
  const r=doc.recipe,v=A.measure(r,null,A.detect(r,null));
  assert.equal(r.parts.length,33);
  for(const [k,n] of Object.entries({width:680,depth:820,height:1000,seatWidth:560,seatDepth:500,seatHeight:420}))
    assert.ok(Math.abs(v[k]-n)<1e-5,k+' '+v[k]);
  report.dimensions=v;report.versions=doc.history.length;
  report.storedBytes=fs.statSync(target).size;report.expandedBytes=Buffer.byteLength(JSON.stringify(doc));
  report.slots=Object.fromEntries([...new Set(r.parts.map(p=>p.material_group))].map(k=>[k,r.parts.filter(p=>p.material_group===k).length]));
  fs.writeFileSync(path.join(out,'final.json'),JSON.stringify(r));
  fs.writeFileSync(path.join(out,'final-grain.json'),JSON.stringify(require(ui+'workshop_ops').charts(r)));
  fs.writeFileSync(path.join(out,'assist-results.json'),JSON.stringify(report,null,1));
  console.log(JSON.stringify(report,null,1));
 }finally{await browser.close()}
})().catch(e=>{console.error(e.stack.slice(0,900));process.exitCode=1});
