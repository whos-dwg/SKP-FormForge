'use strict';
// Generalisation check: open another generated canvas with its photos, run the photo comparison
// and try the part correction through the dialog. Nothing is saved over the input.
// Usage: node scripts/product/photo_compare.cjs [--out DIR] [--html PATH]
const fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url'),{chromium}=require('playwright');
const arg=(n,d)=>{const i=process.argv.indexOf('--'+n);return i<0?d:process.argv[i+1]};
const out=path.resolve(arg('out','outputs/product-7/everse'));
const {openCase,packagedPage,EVERSE}=require('./photo_case.cjs');
const html=packagedPage(arg('html'));
fs.mkdirSync(out,{recursive:true});
(async()=>{
 const browser=await chromium.launch({headless:true,channel:'chrome'});
 try{
  const page=await browser.newPage({offline:true,viewport:{width:1440,height:1020}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(pathToFileURL(html).href);await openCase(page,EVERSE);
  const text=async s=>(await page.textContent(s)||'').replace(/\s+/g,' ').trim();
  const result={};
  await page.click('#photoFitOpen');
  await page.waitForFunction(()=>!document.getElementById('photoFitRun').disabled||document.getElementById('photoFitStatus').classList.contains('warn'),null,{timeout:300000});
  result.compare={score:await text('#photoFitScore'),status:await text('#photoFitStatus')};
  await page.screenshot({path:path.join(out,'compare.png')});
  if(await page.isEnabled('#photoFitRun')){
    for(const [id,key] of [['Width','width'],['Depth','depth'],['Height','height']])await page.fill('#photoFit'+id,String(EVERSE.size[key]));
    await page.click('#photoFitRun');
    await page.waitForFunction(()=>!document.getElementById('photoFitApply').disabled||document.getElementById('photoFitStatus').classList.contains('warn'),null,{timeout:600000});
    result.fit={applicable:await page.isEnabled('#photoFitApply'),score:await text('#photoFitScore'),status:await text('#photoFitStatus'),report:await text('#photoFitReport')};
    await page.screenshot({path:path.join(out,'fit.png')});
  }
  result.pageErrors=errors;
  console.log(JSON.stringify(result,null,1));fs.writeFileSync(path.join(out,'result.json'),JSON.stringify(result,null,1));
 }finally{await browser.close()}
})().catch(e=>{console.error(e.stack.slice(0,900));process.exitCode=1});
