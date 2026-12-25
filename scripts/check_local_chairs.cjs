// Offline, opt-in regression for the four local PoC recipes. No native calls.
const fs=require('node:fs');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {workspace}=require('../extension/autosad_furniture_studio/ui/workspace.js');
const root=path.resolve(__dirname,'..');
const photos=path.join(root,'work/run07/regression-source');
const inputs=JSON.parse(fs.readFileSync(path.join(photos,'inputs.json'),'utf8')).inputs;
const output=path.join(root,'outputs/v0.9.0');
const html=process.env.AUTOSAD_TEST_HTML||path.join(root,'extension/autosad_furniture_studio/ui/index.html');
async function run(){
  fs.mkdirSync(output,{recursive:true});
  const browser=await chromium.launch({headless:true,...(process.env.AUTOSAD_CHROME?
    {executablePath:process.env.AUTOSAD_CHROME}:fs.existsSync(chromium.executablePath())?{}:{channel:'chrome'})});
  const results=[];
  try{
    for(const name of ['Meja','Everse','Morton','Calicut']){
      const slug=name==='Meja'?'Meja-A1':name;
      const raw=fs.readFileSync(path.join(root,'outputs/poc-v0.8.0',slug,slug+'.recipe.json'),'utf8');
      const recipe=JSON.parse(raw), item=inputs.find(v=>v.product===name);
      const images=item.views.filter(v=>['front','side','right','back'].includes(v.view))
        .map(({name,view})=>({view,name,mime:'image/jpeg',data:fs.readFileSync(path.join(photos,name)).toString('base64')}));
      const doc=workspace({format:'autosad-model-canvas',version:1,title:name,images,recipe,dimensions:item.dimensions});
      const file=path.join(output,slug+'.autosad.json');
      fs.writeFileSync(file,JSON.stringify(doc));
      const page=await browser.newPage({offline:true,viewport:{width:1320,height:880}});
      const errors=[];
      page.on('pageerror',err=>errors.push(err.message));
      page.on('request',req=>{if(/^https?:/.test(req.url()))errors.push('Network request')});
      await page.goto(pathToFileURL(html).href);
      page.setDefaultTimeout(12000);
      const chooser=page.waitForEvent('filechooser');
      await page.click('#openProject');
      if(await page.isVisible('#yes'))await page.click('#yes');
      const start=Date.now();
      await (await chooser).setFiles(file);
      await page.waitForFunction(name=>document.querySelector('#title').value===name,name);
      await page.evaluate(()=>{
        const analyze=PhotoMatch.analyze;
        PhotoMatch.analyze=(...args)=>{
          const result=analyze(...args);
          window.qaColors=result.partColors;
          return result;
        };
      });
      const row={name,load_ms:Date.now()-start,views:[]};
      for(const index of [0,1,2]){
        const before=Date.now();
        await page.click('#comparePhoto');
        if(index)await page.selectOption('#compareImage',String(index));
        await page.waitForFunction(()=>document.querySelector('#compareScore').textContent.endsWith('%'));
        const data=await page.evaluate(()=>({
          score:document.querySelector('#compareScore').textContent,
          zones:[...document.querySelectorAll('#zoneScores code')].map(n=>n.textContent),
          note:document.querySelector('#compareWarning').textContent,samples:window.qaColors
        }));
        row.views.push({view:images[index].view,...data,ms:Date.now()-before});
        if(!index){
          await page.locator('#comparison').screenshot({path:path.join(output,slug+'-compare.png')});
          await page.click('#matchSlots');
          row.suggestions=await page.evaluate(()=>[...document.querySelectorAll('#slotSuggestions section')].map(n=>({
            label:n.querySelector('.row input:not([type=color])').value,
            color:n.querySelector('[type=color]').value,
            ids:[...n.querySelectorAll('[type=checkbox]')].map(input=>input.value)
          })));
          await page.locator('#slotDialog').screenshot({path:path.join(output,slug+'-slots.png')});
          if(name==='Meja')assert.deepEqual(row.suggestions.map(g=>g.ids.length).sort(),[1,9]);
          if(name==='Calicut'){
            await page.check('#keepSeat');
            assert.equal(await page.locator('#slotSuggestions section').count(),2);
          }
          await page.click('#closeSlots');
        }else await page.click('#closeCompare');
      }
      await page.click('#comparePhoto');
      await page.waitForFunction(()=>document.querySelector('#compareScore').textContent.endsWith('%'));
      await page.click('#matchSlots');
      const applyStart=Date.now();
      await page.click('#applySlots');
      await page.waitForFunction(()=>!document.querySelector('#slotDialog').open);
      row.apply_ms=Date.now()-applyStart;
      row.check=await page.evaluate(()=>{
        const history=StudioCanvas.history.entries, before=history.at(-2).recipe, after=history.at(-1).recipe;
        const shape=r=>JSON.stringify(r.parts.map(({color,material_group,...geometry})=>geometry));
        return {parts:after.parts.length,slots:new Set(after.parts.map(p=>p.material_group)).size,
          preserved:shape(before)===shape(after),size:StudioCanvas.viewport.getDimensions()};
      });
      assert.equal(row.check.parts,recipe.parts.length);
      assert.equal(row.check.preserved,true);
      assert.deepEqual(errors,[]);
      results.push(row);
      console.log(JSON.stringify(row));
      await page.close();
    }
    fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(results,null,2));
  }finally{await browser.close()}
}
run().catch(err=>{console.error(err);process.exitCode=1});
