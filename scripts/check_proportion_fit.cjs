// Local, explicitly labelled perturbation tests. No native bridge or new generation.
'use strict';
const path=require('node:path'), fs=require('node:fs'), assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'..');
const out=path.join(root,'outputs/v1.2.0');
async function run(){
  fs.mkdirSync(out,{recursive:true});
  const browser=await chromium.launch({headless:true,...(process.env.AUTOSAD_CHROME?
    {executablePath:process.env.AUTOSAD_CHROME}:fs.existsSync(chromium.executablePath())?{}:{channel:'chrome'})});
  const rows=[];
  try{
    for(const name of ['Meja-A1','Everse','Morton','Calicut']){
      const page=await browser.newPage({offline:true,viewport:{width:1360,height:920}});
      const errors=[];
      page.setDefaultTimeout(25000);
      page.on('pageerror',e=>errors.push(e.message));
      page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push('network request')});
      await page.goto(pathToFileURL(process.env.AUTOSAD_TEST_HTML||path.join(root,'extension/autosad_furniture_studio/ui/index.html')).href);
      const pick=page.waitForEvent('filechooser');
      await page.click('#openProject');
      await (await pick).setFiles(path.join(root,'outputs/v0.9.0',name+'.autosad.json'));
      await page.waitForFunction(()=>document.querySelectorAll('.images select').length===3);
      await page.evaluate(()=>{
        const fn=ProportionFit.suggest;
        ProportionFit.suggest=async(...args)=>{
          const r=await fn(...args);
          const {candidate,...record}=r;
          window.lastResult={...record,proposed:!!candidate};
          return r;
        };
      });
      const width=await page.evaluate(()=>StudioCanvas.viewport.getDimensions()[0]);
      for(const factor of [1,.90]){
        if(factor!==1)await page.evaluate(target=>{
          const e=StudioCanvas.history.current;
          const next=SpanEdit.apply(e.recipe,e.root_transform,{axis:0,target});
          StudioCanvas.add({...next,title:'測試偏差 · 寬度減少 10%'});
        },width*factor);
        await page.click('#shapeOpen');
        await page.click('[data-shape=fit]');
        if(factor===1){
          assert.ok(await page.isChecked('#lockWidth') && await page.isChecked('#lockDepth'));
          await page.uncheck('#lockWidth');
          await page.uncheck('#lockDepth');
        }else await page.check('#lockDepth');
        const start=Date.now();
        await page.click('#shapeRun');
        await page.waitForFunction(()=>document.querySelector('#shapeRun').textContent==='計算預覽');
        const record=await page.evaluate(()=>window.lastResult);
        const result={name,factor,originalWidth:width,ms:Date.now()-start,...record};
        rows.push(result);
        console.log(JSON.stringify(result));
        assert.equal(await page.isEnabled('#shapeApply'),result.proposed);
        if(factor!==1 && result.proposed){
          assert.ok(record.changes.every(c=>c.axis===0));
          await page.locator('#shapeDialog').screenshot({path:path.join(out,name+'-fit.png')});
          await page.click('#shapeApply');
          const dimensions=await page.evaluate(()=>StudioCanvas.viewport.getDimensions());
          assert.ok(Math.abs(dimensions[0]-record.changes[0].to)<.001);
        }else await page.click('#shapeClose');
      }
      assert.deepEqual(errors,[]);
      await page.close();
    }
    fs.writeFileSync(path.join(out,'proportions.json'),JSON.stringify(rows,null,2));
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1});
