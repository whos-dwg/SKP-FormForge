// Offline only. Run with the local v1.0.0 example workspaces, not a user browser profile.
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const ui='../extension/autosad_furniture_studio/ui/';
const Data=require(ui+'library_data.js'), Canvas=require(ui+'workspace.js');
const root=path.resolve(__dirname,'..'), out=path.join(root,'outputs/v1.1.0');
const html=process.env.AUTOSAD_TEST_HTML||path.join(root,'extension/autosad_furniture_studio/ui/index.html');
const url=pathToFileURL(html).href;
const names=['Meja-A1','Morton','Everse','Calicut'];
async function run(){
  fs.mkdirSync(out,{recursive:true});
  const browser=await chromium.launch({headless:true,...(process.env.AUTOSAD_CHROME?
    {executablePath:process.env.AUTOSAD_CHROME}:fs.existsSync(chromium.executablePath())?{}:{channel:'chrome'})});
  const failures=[],report=[];
  async function tab(){
    const page=await browser.newPage({offline:true,viewport:{width:1380,height:900}});
    page.on('pageerror',e=>failures.push(e.message));
    page.on('request',r=>{if(/^https?:/.test(r.url()))failures.push('network request')});
    page.setDefaultTimeout(15000);
    await page.goto(url);
    return page;
  }
  async function load(p,file){
    const pick=p.waitForEvent('filechooser');
    await p.click('#openProject');
    await (await pick).setFiles(file);
    await p.waitForFunction(()=>StudioCanvas.history.current?.seq===4);
  }
  async function selected(p,name){
    await p.waitForFunction(name=>document.querySelector('#libName').textContent===name &&
      !document.querySelector('#libApply').disabled,name);
  }
  async function save(p,button,filename){
    const pending=p.waitForEvent('download');await p.click(button);
    const file=path.join(out,filename);await (await pending).saveAs(file);
    return JSON.parse(fs.readFileSync(file,'utf8'));
  }
  try{
    const page=await tab();
    for(const name of names){
      await page.reload();
      await load(page,path.join(root,'outputs/v1.0.0',name+'.autosad.json'));
      await page.click('#comparePhoto');
      await page.waitForFunction(()=>document.querySelector('#compareScore').textContent.endsWith('%'));
      await page.click('#matchSlots');
      if(name==='Calicut')await page.check('#keepSeat');
      await page.click('#applySlots');
      await page.waitForFunction(()=>StudioCanvas.history.current.seq===5);
      await page.click('#libraryOpen');
      await page.click('#libSave');
      await page.fill('#libLabel',name);await page.fill('#libTag','單椅');
      const began=Date.now();
      await page.click('#libConfirm');
      await page.waitForSelector('#libForm',{state:'hidden'});
      await selected(page,name);
      const ms=Date.now()-began;
      const item=Data.unpack(await save(page,'#libExport',name+'.autosad-asset.json'));
      assert.equal(item.name,name);
      assert.equal(item.thumbnail.startsWith('data:image/jpeg;base64,'),true);
      assert.equal(item.recipe.parts.length,item.partCount);
      const row={name,ms,parts:item.partCount,dimensions:item.dimensions,slots:new Set(item.recipe.parts.map(p=>p.material_group)).size};
      report.push(row);console.log(row);
    }
    // An independent storage partition proves the portable objects stand alone.
    const fresh=await tab();
    await fresh.click('#newProject');
    await fresh.click('#libraryOpen');
    await fresh.waitForSelector('[data-id="builtin-chair"]');
    assert.equal(await fresh.locator('#libItems button').count(),3);
    for(const name of names.slice().reverse()){
      await fresh.setInputFiles('#libFile',path.join(out,name+'.autosad-asset.json'));
      await selected(fresh,name);
    }
    await fresh.click('#libApply');
    await fresh.fill('#title','Meja 與圓几');
    await fresh.click('#libraryOpen');await selected(fresh,'Meja-A1');
    await fresh.locator('#library').screenshot({path:path.join(out,'library.png')});
    await fresh.click('#libFinish');
    await fresh.click('[data-id="builtin-velvet"]');
    await fresh.selectOption('#libTarget','part_01');
    await fresh.locator('#library').screenshot({path:path.join(out,'finishes.png')});
    await fresh.click('#libApply');
    await fresh.click('#libraryOpen');
    await fresh.click('[data-id="builtin-table"]');
    await fresh.selectOption('#libAction','right');
    await fresh.fill('#libGap','150');
    assert.ok(await fresh.isEnabled('#libApply'),await fresh.textContent('#libStatus'));
    await fresh.locator('#library').screenshot({path:path.join(out,'place.png')});
    await fresh.click('#libApply');
    const doc=Canvas.workspace(await save(fresh,'#saveProject','Meja-table.autosad.json'));
    assert.equal(doc.images.length,0);
    assert.equal(doc.recipe.parts.length,63);
    assert.equal(doc.history.length,3);
    assert.deepEqual(doc.recipe.parts[0].color,[49,86,77]);
    const reopened=await tab();
    const pick=reopened.waitForEvent('filechooser');
    await reopened.click('#openProject');
    await (await pick).setFiles(path.join(out,'Meja-table.autosad.json'));
    await reopened.waitForFunction(()=>StudioCanvas.history.current.seq===3);
    const size=await reopened.evaluate(()=>StudioCanvas.viewport.getDimensions());
    assert.ok(Math.abs(size[0]-1146.1)<.001);
    assert.deepEqual(failures,[]);
    console.log('Combined size',size);
    fs.writeFileSync(path.join(out,'results.json'),JSON.stringify({report,size},null,2));
  }finally{await browser.close()}
}
run().catch(e=>{console.error(e.stack?.slice(0,1600));process.exitCode=1});
