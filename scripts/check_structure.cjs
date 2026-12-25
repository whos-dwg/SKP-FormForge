// Offline regression. v1.3 blind fixtures are now known development inputs.
'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..'),out=path.join(root,'outputs/v1.4.0');
const u=path.join(root,'extension/autosad_furniture_studio/ui');
const Data=require(path.join(u,'workspace.js')),G=require(path.join(u,'model_viewport.js')).geometry;
const Contacts=require(path.join(u,'mesh_contact.js'));
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const html=process.env.AUTOSAD_TEST_HTML||path.join(u,'index.html');
function joints(r){
 const parts=r.parts.map(p=>Contacts.mesh(p.vertices.map(v=>G.transformPoint(v,p.rotation,p.position)),p.faces));
 const distances=[];
 for(let i=0;i<parts.length;i++)for(let j=i+1;j<parts.length;j++){
   const a=parts[i].tree,b=parts[j].tree;
   if(Contacts.separation(a,b)>100)continue;
   const gap=Contacts.contact(a,b,.001)?0:Contacts.gap(a,b,10)?.distance;
   if(gap!=null)distances.push([i+1,j+1,gap]);
 }
 return distances;
}
async function run(){
 fs.mkdirSync(out,{recursive:true});
 const browser=await chromium.launch({headless:true,...(process.env.AUTOSAD_CHROME?
   {executablePath:process.env.AUTOSAD_CHROME}:fs.existsSync(chromium.executablePath())?{}:{channel:'chrome'})});
 const records=[];
 try{
  for(const name of ['EKENASET','KRYLBO','Morton','Calicut','Meja-A1','Everse','first']){
   const primary=name==='EKENASET', fresh=name==='first', calibrate=primary||name==='KRYLBO';
   const input=path.join(root,'outputs',primary||fresh?'v1.3.0-blind/ekenaeset/'+(primary?'clean':'first')+'/result.autosad.json':'v1.3.0/'+name+'.autosad.json');
   const page=await browser.newPage({offline:true,viewport:{width:1360,height:900}});
   const errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push('network request')});
   page.setDefaultTimeout(25000);
   await page.goto(pathToFileURL(html).href);
   const chooser=page.waitForEvent('filechooser');
   await page.click('#openProject');await(await chooser).setFiles(input);
   await page.waitForFunction(()=>document.querySelector('.images select')&&StudioCanvas.history.entries.length);
   const start=Date.now();
   if(fresh){
     await page.click('#cleanOpen');
     await page.waitForFunction(()=>!document.querySelector('#cleanApply').disabled);
     const message=await page.innerText('#cleanPairText');
     await page.locator('#cleanDialog').screenshot({path:path.join(out,'cleanup.png')});
     await page.click('#cleanApply');
     const materials=await page.evaluate(()=>StudioCanvas.history.current.recipe.parts.map(p=>p.material_group));
     console.log('from original',message,materials);
     records.push({name,message,materials});
     assert.equal(materials[5],materials[2]);assert.equal(materials[11],materials[2]);
   }else{
     await page.click('#structureOpen');
     await page.locator('#structureDialog').waitFor();
     const row={name,scanMs:Date.now()-start,pairs:await page.locator('#pairList button').allTextContents(),
       segments:await page.locator('#segmentList button').allTextContents()};
     if(primary){
       assert.equal(row.pairs.length,2);
       await page.locator('#pairList button').first().click();
       await page.locator('#structureDialog').screenshot({path:path.join(out,'mirror.png')});
       await page.locator('#segmentList button').first().click();
       await page.locator('#structureDialog').screenshot({path:path.join(out,'segments.png')});
       await page.click('[data-check-view="isometric"]');
     }else assert.equal(row.pairs.length,0);
     if(calibrate){
       const targets=primary?[650,740,750]:[550,510,750];
       for(const [i,axis] of ['Width','Depth','Height'].entries())await page.fill('#spec'+axis,String(targets[i]));
       const t=Date.now();
       await page.click('#specPreview');
       await page.waitForFunction(()=>!document.querySelector('#specPreview').disabled);
       row.ms=Date.now()-t;row.notice=await page.textContent('#structureNotice');
       assert.ok(await page.isEnabled('#structureApply'),row.notice);
       await page.locator('#structureDialog').screenshot({path:path.join(out,name+'-preview.png')});
       await page.click('#structureApply');
       const download=page.waitForEvent('download');await page.click('#saveProject');
       const file=path.join(out,name+'.autosad.json');await(await download).saveAs(file);
       const doc=Data.workspace(read(file)), original=Data.workspace(read(input));
       assert.equal(doc.history.length,original.history.length+1);
       assert.deepEqual(doc.history.slice(0,-1),original.history);
       const a=G.buildRecipe(original.recipe,original.root_transform), b=G.buildRecipe(doc.recipe,doc.root_transform);
       row.before=a.dimensions;row.after=b.dimensions;
       row.faces=b.triangles.length;row.parts=b.parts.length;row.floor=b.bounds.min[2];
       assert.ok(b.dimensions.every((x,i)=>Math.abs(x-targets[i])<.001));
       assert.equal(a.triangles.length,b.triangles.length);
       assert.ok(Math.abs(row.floor)<.001);
       for(const [i,p] of original.recipe.parts.entries()){
         assert.deepEqual(doc.recipe.parts[i].faces,p.faces);
         assert.deepEqual(doc.recipe.parts[i].uvs,p.uvs);
       }
       if(primary){
         const slots=doc.recipe.parts.map(p=>p.material_group);
         assert.equal(slots[5],slots[2]);assert.equal(slots[11],slots[2]);assert.equal(slots[12],original.recipe.parts[12].material_group);
         row.contactsBefore=joints(original.recipe);row.contactsAfter=joints(doc.recipe);
         row.seat=[a,b].map(s=>s.parts.find(p=>p.id==='part_02').bounds.size);
         fs.writeFileSync(path.join(out,'EKENASET.recipe.json'),JSON.stringify(doc.recipe));
       }
     }
     console.log(name,row.scanMs,row.ms,row.pairs,row.segments,row.notice);
     records.push(row);
   }
   assert.deepEqual(errors,[]);
   await page.close();
  }
  fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(records,null,2));
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e.stack.slice(0,900));process.exitCode=1});
