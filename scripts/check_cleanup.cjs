// Exercise the shipped dialog with local product fixtures. No model provider or network.
'use strict';
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..'), out=path.join(root,'outputs/v1.3.0');
const ui=path.join(root,'extension/autosad_furniture_studio/ui');
const Data=require(path.join(ui,'workspace.js'));
const G=require(path.join(ui,'model_viewport.js')).geometry;
const feet=require(path.join(ui,'level_feet.js'));
const html=process.env.AUTOSAD_TEST_HTML||path.join(ui,'index.html');
async function run(){
  fs.mkdirSync(out,{recursive:true});
  const browser=await chromium.launch({headless:true,...(process.env.AUTOSAD_CHROME?
    {executablePath:process.env.AUTOSAD_CHROME}:fs.existsSync(chromium.executablePath())?{}:{channel:'chrome'})});
  const results=[];
  try{
    for(const name of ['KRYLBO','Meja-A1','Morton','Calicut','Everse']){
      const input=path.join(root,'outputs',name==='KRYLBO'?'v1.2.0-blind/krylbo/first/result.autosad.json':'v0.9.0/'+name+'.autosad.json');
      const page=await browser.newPage({offline:true,viewport:{width:1380,height:900}});
      const errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push('Unexpected request')});
      page.setDefaultTimeout(30000);
      await page.goto(pathToFileURL(html).href);
      const chooser=page.waitForEvent('filechooser');
      await page.click('#openProject');await (await chooser).setFiles(input);
      await page.waitForFunction(()=>document.querySelector('.images select')&&StudioCanvas.history.entries.length===1);
      const started=Date.now();
      await page.click('#cleanOpen');
      await page.waitForFunction(()=>!document.querySelector('#cleanApply').disabled||
        document.querySelector('#cleanNotice').classList.contains('warn')||
        document.querySelector('#cleanNotice').textContent.includes('沒有可套用'));
      const ms=Date.now()-started;
      const report=await page.evaluate(()=>Object.fromEntries(
        ['yawInfo','joinInfo','feetInfo','slotsInfo','cleanSwatches','cleanNotice'].map(k=>[k,document.getElementById(k).textContent])));
      console.log(name,ms,JSON.stringify(report));
      assert.ok(await page.isEnabled('#cleanApply'),report.cleanNotice);
      assert.equal(await page.evaluate(()=>StudioCanvas.history.entries.length),1);
      if(name==='KRYLBO'){
        await page.locator('#cleanDialog').screenshot({path:path.join(out,'cleanup.png')});
        await page.click('#cleanBefore');
        assert.ok(await page.isDisabled('#cleanApply'));
        await page.locator('#cleanDialog').screenshot({path:path.join(out,'original.png')});
        await page.click('#cleanAfter');
      }
      await page.click('#cleanApply');
      const dl=page.waitForEvent('download');await page.click('#saveProject');
      const file=path.join(out,name+'.autosad.json');
      await (await dl).saveAs(file);
      const doc=Data.workspace(JSON.parse(fs.readFileSync(file,'utf8')));
      const base=Data.workspace(JSON.parse(fs.readFileSync(input,'utf8')));
      assert.equal(doc.history.length,2);
      assert.deepEqual(doc.history[0].recipe,base.recipe);
      const scene=d=>G.buildRecipe(d.recipe,d.root_transform);
      const original=scene(base), model=scene(doc);
      assert.deepEqual(model.warnings,[]);
      assert.equal(original.triangles.length,model.triangles.length);
      assert.equal(original.vertices.length,model.vertices.length);
      const foot=d=>feet.apply(d.recipe,d.root_transform).before;
      const summary={name,ms,report,before:foot(base),after:foot(doc),parts:model.parts.length,
        faces:model.triangles.length,dimensions:model.dimensions,slots:new Set(model.parts.map(p=>p.material_group)).size};
      console.log(name,summary.parts,summary.slots,summary.after);
      results.push(summary);
      if(name==='KRYLBO'){
        fs.writeFileSync(path.join(out,'KRYLBO.recipe.json'),JSON.stringify(doc.recipe));
        assert.equal(summary.parts,11);
        assert.ok(summary.after.length===4 && summary.after.every(z=>Math.abs(z)<1e-6));
        assert.match(report.yawInfo,/180°/);
        const back=model.parts.find(p=>p.id==='part_01'), seat=model.parts.find(p=>p.id==='part_02');
        assert.ok(back.bounds.center[1]>seat.bounds.center[1]);
        assert.equal(back.material_group,seat.material_group);
        assert.notEqual(back.material_group,model.parts.find(p=>p.id==='part_03').material_group);
      }else{
        assert.equal(original.parts.length,model.parts.length);
        assert.doesNotMatch(report.yawInfo,/順時針/);
      }
      assert.deepEqual(errors,[]);
      await page.close();
    }
    fs.writeFileSync(path.join(out,'results.json'),JSON.stringify(results,null,2));
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e.stack?.slice(0,1200));process.exitCode=1});
