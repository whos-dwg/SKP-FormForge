// Offline end-to-end test and example workspaces, using v0.9 local fixtures.
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {workspace}=require('../extension/autosad_furniture_studio/ui/workspace.js');
const G=require('../extension/autosad_furniture_studio/ui/model_viewport.js').geometry;
const root=path.resolve(__dirname,'..');
const out=path.join(root,'outputs/v1.0.0');
const html=process.env.AUTOSAD_TEST_HTML||path.join(root,'extension/autosad_furniture_studio/ui/index.html');
const parts={'Meja-A1':'part_01',Everse:'part_03',Morton:'part_06',Calicut:'part_11'};
async function run(){
  fs.mkdirSync(out,{recursive:true});
  const browser=await chromium.launch({headless:true,...(process.env.AUTOSAD_CHROME?
    {executablePath:process.env.AUTOSAD_CHROME}:fs.existsSync(chromium.executablePath())?{}:{channel:'chrome'})});
  const results=[];
  try{
    for(const [name,id] of Object.entries(parts)){
      const page=await browser.newPage({offline:true,viewport:{width:1380,height:900}});
      const errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push('network request')});
      page.setDefaultTimeout(15000);
      await page.goto(pathToFileURL(html).href);
      const chooser=page.waitForEvent('filechooser');
      await page.click('#openProject');
      await (await chooser).setFiles(path.join(root,'outputs/v0.9.0',name+'.autosad.json'));
      await page.waitForFunction(()=>document.querySelector('.images select') && StudioCanvas.history.entries.length===1);
      const row={name,id};
      for(const mode of ['span','local','reduce']){
        if(mode!=='span'){
          await page.click('[data-tab=versions]');
          await page.locator('#versions button').last().click();
        }
        assert.equal(await page.evaluate(()=>StudioCanvas.history.current.seq),1);
        await page.click('#shapeOpen');
        await page.click('[data-shape='+mode+']');
        if(mode==='span'){
          const span=+await page.inputValue('#spanTarget');
          await page.fill('#spanTarget',String(span+20));
          await page.click('[data-camera=front]');
        }else if(mode==='local'){
          await page.selectOption('#shapePart',id);
          await page.fill('#shapeDelta','5');
        }else{
          await page.locator('#shapeRatio').press('Home');
        }
        const start=Date.now();
        await page.click('#shapeRun');
        await page.waitForFunction(()=>!document.querySelector('#shapeRun').disabled);
        const ms=Date.now()-start;
        const note=await page.textContent('#shapeNote');
        assert.ok(await page.isEnabled('#shapeApply'),name+' '+mode+' '+note);
        row[mode]={ms,note,caption:await page.textContent('#shapeStats')};
        if(name==='Meja-A1'){
          await page.locator('#shapeDialog').screenshot({path:path.join(out,name+'-'+mode+'.png')});
        }
        await page.click('#shapeApply');
        await page.waitForFunction(()=>!document.querySelector('#shapeDialog').open);
      }
      const download=page.waitForEvent('download');
      await page.click('#saveProject');
      const file=path.join(out,name+'.autosad.json');
      await (await download).saveAs(file);
      const doc=workspace(JSON.parse(fs.readFileSync(file,'utf8')));
      assert.equal(doc.history.length,4);
      const [base,wide,local,light]=doc.history.map(e=>G.buildRecipe(e.recipe,e.root_transform));
      for(const scene of [base,wide,local,light]){
        assert.deepEqual(scene.warnings,[]);
        assert.equal(scene.parts.length,base.parts.length);
        assert.ok(Math.abs(scene.bounds.min[2]-base.bounds.min[2])<1e-5);
      }
      const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-4,a+' != '+b);
      close(wide.dimensions[0],base.dimensions[0]+20);
      wide.dimensions.slice(1).forEach((v,i)=>close(v,base.dimensions[i+1]));
      light.dimensions.forEach((v,i)=>close(v,base.dimensions[i]));
      assert.ok(light.triangles.length<base.triangles.length);
      row.reduce.before=base.triangles.length;
      row.reduce.after=light.triangles.length;
      const top=scene=>scene.parts.find(p=>p.id===id).bounds.max[2];
      row.local.rise=top(local)-top(base);
      const points=scene=>{
        const index=scene.parts.findIndex(p=>p.id===id);
        const start=scene.parts.slice(0,index).reduce((n,p)=>n+p.vertexCount,0);
        return scene.vertices.slice(start,start+scene.parts[index].vertexCount);
      };
      const initial=points(base);
      row.local.maxShift=Math.max(...points(local).map((p,i)=>p[2]-initial[i][2]));
      assert.ok(row.local.maxShift>0 && row.local.maxShift<=5.00001);
      assert.ok(row.local.rise>=-1e-6 && row.local.rise<=row.local.maxShift+1e-6);
      if(row.local.maxShift<4.99)assert.match(row.local.note,/未達輸入值/);
      if(name==='Meja-A1')close(row.local.rise,5);
      for(const p of doc.history[0].recipe.parts){
        const match=doc.history[2].recipe.parts.find(q=>q.id===p.id);
        if(p.id!==id)assert.deepEqual(match,p);
        assert.deepEqual(match.uvs,p.uvs);
      }
      assert.deepEqual(errors,[]);
      results.push(row);
      console.log(JSON.stringify(row));
      await page.close();
    }
    fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(results,null,2));
  }finally{await browser.close()}
}
run().catch(e=>{console.error(String(e).slice(0,800),e.stack?.split('\n').slice(-3));process.exitCode=1});
