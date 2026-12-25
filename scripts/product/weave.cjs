'use strict';
// Offline rehearsal of the tube and cord workflow on the packaged HTML.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url'),{chromium}=require('playwright');
const out=path.resolve('outputs/product-6'),ui=path.resolve('extension/autosad_furniture_studio/ui')+'/';
const D=require(ui+'workspace'),P=require(ui+'workspace_pack'),A=require(ui+'seat_anchors'),G=require(ui+'model_viewport').geometry;
const start=path.join(out,'Calicut-start.autosad.json');
if(!fs.existsSync(start)){
  // The untouched cloud result, version 1 of the earlier canvas.
  const d=JSON.parse(fs.readFileSync('outputs/v1.3.0/Calicut.autosad.json','utf8'));
  const h=d.history[0];fs.writeFileSync(start,JSON.stringify({...d,recipe:h.recipe,root_transform:h.root_transform,history:[h],activeSeq:h.seq}));
}
(async()=>{
 const browser=await chromium.launch({headless:true,channel:'chrome'});
 try{
  const page=await browser.newPage({offline:true,viewport:{width:1440,height:1020}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push('external')});
  await page.goto(pathToFileURL(path.join(out,'Autosad-Model-Canvas-v1.7.0-weave.html')).href);
  const picker=page.waitForEvent('filechooser');await page.click('#openProject');await(await picker).setFiles(start);
  await page.waitForFunction(()=>StudioCanvas.history.current?.recipe.name==='Calicut');
  await page.exposeFunction('snapshot',async name=>{await page.waitForTimeout(200);await page.locator('#workshop').screenshot({path:path.join(out,'step-'+name+'.png')})});
  await page.addScriptTag({path:path.resolve('scripts/product/weave_flow.js')});
  const report=await page.evaluate(()=>weaveFlow(window.snapshot));
  const download=page.waitForEvent('download');await page.click('#saveProject');
  const target=path.join(out,'Calicut-weave.autosad.json');await(await download).saveAs(target);
  const doc=D.workspace(await P.unpack(JSON.parse(fs.readFileSync(target,'utf8')))),r=doc.recipe;
  assert.deepEqual(errors,[]);
  const roles=A.detect(r,null);report.roles=roles;report.dimensions=A.measure(r,null,roles);report.versions=doc.history.length;
  for(const [k,n] of Object.entries({width:698.5,depth:660.4,height:850.9}))assert.ok(Math.abs(report.dimensions[k]-n)<1e-5,k);
  report.parts=r.parts.map(p=>[p.id,p.name,p.material_group,p.vertices.length,p.faces.length]);
  report.totals=[r.parts.reduce((s,p)=>s+p.vertices.length,0),r.parts.reduce((s,p)=>s+p.faces.length,0)];
  report.storedBytes=fs.statSync(target).size;
  fs.writeFileSync(path.join(out,'final.json'),JSON.stringify(r));
  fs.writeFileSync(path.join(out,'final-grain.json'),JSON.stringify(require(ui+'workshop_ops').charts(r)));
  fs.writeFileSync(path.join(out,'weave-results.json'),JSON.stringify(report,null,1));
  console.log(JSON.stringify(report));
 }finally{await browser.close()}
})().catch(e=>{console.error(e.stack.slice(0,900));process.exitCode=1});
