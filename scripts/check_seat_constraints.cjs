// Local regression. Documentation dimensions are user-controlled mesh targets, not field measurements.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..'),out=path.join(root,'outputs/v1.6.0');
const ui=path.join(root,'extension/autosad_furniture_studio/ui');
const Data=require(path.join(ui,'workspace.js')),A=require(path.join(ui,'seat_anchors.js'));
const G=require(path.join(ui,'model_viewport.js')).geometry;
const html=process.env.AUTOSAD_TEST_HTML||path.join(ui,'index.html');
const near=(a,b)=>assert.ok(Math.abs(a-b)<.001,a+' != '+b);
async function run(){
 fs.mkdirSync(out,{recursive:true});
 const browser=await chromium.launch({headless:true,...(process.env.AUTOSAD_CHROME?
   {executablePath:process.env.AUTOSAD_CHROME}:fs.existsSync(chromium.executablePath())?{}:{channel:'chrome'})});
 const records=[];
 try{
  for(const name of ['EKENASET','KRYLBO']){
   const arm=name==='EKENASET';
   const targets=arm?{width:650,depth:740,height:750,seatWidth:550,seatDepth:520,seatHeight:440,armHeight:620}:
     {width:550,depth:510,height:750,seatWidth:490,seatDepth:410,seatHeight:490};
   const input=path.join(root,'outputs/v1.4.0',name+'.autosad.json');
   const page=await browser.newPage({offline:true,viewport:{width:1360,height:920}});
   const errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push('network request')});
   page.setDefaultTimeout(20000);
   await page.goto(pathToFileURL(html).href);
   const chooser=page.waitForEvent('filechooser');
   await page.click('#openProject');await(await chooser).setFiles(input);
   await page.waitForFunction(()=>StudioCanvas.history.current?.seq===3);
   const start=Date.now();
   await page.click('#structureOpen');await page.check('#useSeatSpec');
   const roles=await page.evaluate(()=>({seatId:document.getElementById('seatPart').value,
     armIds:['armLeft','armRight'].map(k=>document.getElementById(k).value).filter(Boolean)}));
   const detectedMs=Date.now()-start;
   assert.equal(roles.seatId,'part_02');
   assert.deepEqual(roles.armIds,arm?['part_05','part_04']:[]);
   for(const [k,v] of Object.entries(targets)){
     const id=(['width','depth','height'].includes(k)?'spec':'target')+k[0].toUpperCase()+k.slice(1);
     await page.fill('#'+id,String(v));
   }
   const t=Date.now();
   await page.click('#specPreview');
   await page.waitForFunction(()=>!document.querySelector('#specPreview').disabled);
   const ms=Date.now()-t;
   const notice=await page.innerText('#structureNotice');
   console.log(name,detectedMs,ms,roles,notice);
   assert.ok(await page.isEnabled('#structureApply'),notice);
   assert.equal(await page.isVisible('#seatAlert'),false,notice);
   const report=await page.innerText('#frameReport summary');
   assert.ok(report.includes(arm?'支架保形':'無可信截面'),report);
   await page.locator('#structureDialog').screenshot({path:path.join(out,name+'-preview.png')});
   if(arm){
     await page.click('[data-check-view=front]');
     await page.locator('#structureDialog').screenshot({path:path.join(out,name+'-front.png')});
     await page.click('[data-check-view=right]');
     await page.locator('#structureDialog').screenshot({path:path.join(out,name+'-side.png')});
   }
   await page.click('#seatFootprint');
   await page.locator('#structureDialog').screenshot({path:path.join(out,name+'-surface.png')});
   if(arm){
     await page.click('#frameReport summary');
     assert.equal(await page.locator('#frameReport button').count(),10);
     await page.locator('#frameReport button').first().click();
     assert.ok((await page.innerText('#structureLegend')).includes('part_04'));
     await page.uncheck('#preserveFrame');
     assert.ok(await page.isDisabled('#structureApply'));
     await page.click('#specPreview');
     await page.waitForFunction(()=>!document.querySelector('#structureApply').disabled);
     assert.match(await page.innerText('#seatAlert'),/4 對接合區/);
     await page.check('#preserveFrame');
     assert.ok(await page.isDisabled('#structureApply'));
     await page.click('#specPreview');
     await page.waitForFunction(()=>!document.querySelector('#structureApply').disabled);
     assert.equal(await page.isVisible('#seatAlert'),false);
   }
   await page.click('#structureApply');
   const dl=page.waitForEvent('download');await page.click('#saveProject');
   const file=path.join(out,name+'.autosad.json');await(await dl).saveAs(file);
   const doc=Data.workspace(JSON.parse(fs.readFileSync(file,'utf8'))),orig=Data.workspace(JSON.parse(fs.readFileSync(input,'utf8')));
   assert.deepEqual(doc.history.slice(0,-1),orig.history);
   const measure=d=>A.measure(d.recipe,d.root_transform,roles);
   const before=measure(orig),after=measure(doc),scene=G.buildRecipe(doc.recipe,doc.root_transform);
   for(const [key,value] of Object.entries(targets))near(after[key],value);
   for(const h of after.armHeights)near(h,targets.armHeight);
   near(scene.bounds.min[2],0);
   for(const [i,p] of doc.recipe.parts.entries()){
     const old=orig.recipe.parts[i];
     for(const key of ['id','faces','uvs','material_group','color','opacity','pbr_textures'])assert.deepEqual(p[key],old[key]);
   }
   assert.deepEqual(errors,[]);
   const old=require(path.join(root,'outputs/v1.5.0',name+'.recipe.json'));
   const assess=q=>({
     surface:require(path.join(ui,'seat_surface')).estimate(q,doc.root_transform,roles),
     sections:require(path.join(ui,'frame_sections')).compare(orig.recipe,q,doc.root_transform,roles),
     joints:require(path.join(ui,'joint_check')).compare(orig.recipe,q,doc.root_transform,roles)
   });
   const current=assess(doc.recipe);
   assert.ok(current.surface && current.joints.checked>0);
   assert.deepEqual(current.joints.warnings,[]);
   assert.deepEqual(current.sections.warnings,[]);
   if(arm)assert.equal(current.sections.parts.filter(p=>p.kind==='arm').length,2);
   records.push({name,roles,targets,before,after,detectedMs,ms,notice,report,previous:assess(old),current,parts:scene.parts.length,faces:scene.triangles.length});
   fs.writeFileSync(path.join(out,name+'.recipe.json'),JSON.stringify(doc.recipe));
   fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(records,null,2));
   await page.close();
  }
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e.stack.slice(0,950));process.exitCode=1});
