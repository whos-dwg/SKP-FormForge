// Replay an existing canvas offline. Reference measurements are not fit targets.
'use strict';
const assert=require('node:assert/strict'),{chromium}=require('playwright');
const fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url');
const html=process.env.AUTOSAD_TEST_HTML||'extension/autosad_furniture_studio/ui/index.html';
async function inspect(page,dimensions){
  const values=page.locator('#auditTargets input');
  for(const [i,n] of dimensions.entries())await values.nth(i).fill(String(n));
  const details={};
  for(const b of await page.locator('#qualityItems button').all()){
    await b.click();
    details[await b.locator('span').innerText()]={status:await b.getAttribute('data-level'),text:await page.innerText('#qualityDetail')};
  }
  return details;
}
async function run(){
  const browser=await chromium.launch({headless:true,channel:'chrome'});
  const dest='outputs/v1.7.0';
  fs.mkdirSync(dest,{recursive:true});
  try{
    const result={};
    for(const [key,dims] of [['EKENASET',[650,740,750]],['KRYLBO',[550,510,750]]]){
      const page=await browser.newPage({offline:true,viewport:{width:1360,height:940}});
      const errors=[];page.on('pageerror',e=>errors.push(e.message));
      await page.goto(pathToFileURL(path.resolve(html)).href);
      const f=page.waitForEvent('filechooser');await page.click('#openProject');
      await(await f).setFiles('outputs/v1.4.0/'+key+'.autosad.json');
      await page.waitForFunction(()=>StudioCanvas.history.entries.length===3);
      await page.locator('#versions button').nth(1).evaluate(b=>b.click());
      assert.equal(await page.evaluate(()=>StudioCanvas.history.current.seq),2);
      await page.click('#cleanOpen');
      await page.waitForSelector('#qualityItems button');
      await page.click('#cleanBefore');
      result[key]=await inspect(page,dims);
      assert.equal(result[key]['結構'].status,'ok');
      await page.locator('#cleanDialog').screenshot({path:dest+'/'+key+'-audit.png'});
      await page.click('#cleanClose');assert.deepEqual(errors,[]);
      assert.equal(await page.evaluate(()=>StudioCanvas.history.entries.length),3);
      await page.close();
    }
    fs.writeFileSync(dest+'/quality.json',JSON.stringify(result,null,2));console.log(result);
  }finally{await browser.close()}
}
if(require.main===module)run().catch(e=>{console.error(e.message.slice(0,500));process.exitCode=1});
module.exports={inspect};
