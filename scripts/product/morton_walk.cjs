'use strict';
// First pass over Morton with only the tools that existed before this round, through the public
// controls. Records what each one says. Usage: node scripts/product/morton_walk.cjs [--out DIR]
const fs=require('node:fs'),path=require('node:path');
const {pathToFileURL}=require('node:url'),{chromium}=require('playwright');
const arg=(n,d)=>{const i=process.argv.indexOf('--'+n);return i<0?d:process.argv[i+1]};
const out=path.resolve(arg('out','outputs/product-7/morton/walk')),ui=path.resolve('extension/autosad_furniture_studio/ui')+'/';
const html=path.resolve(arg('html',ui+'index.html'));
const {openCase,MORTON}=require('./photo_case.cjs');
fs.mkdirSync(out,{recursive:true});
(async()=>{
 const browser=await chromium.launch({headless:true,channel:'chrome'});
 const log=[];const note=(step,result)=>{log.push({step,result});console.log(step,'→',result)};
 try{
  const page=await browser.newPage({offline:true,viewport:{width:1440,height:1020}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(pathToFileURL(html).href);
  await openCase(page,MORTON);
  const text=async sel=>(await page.textContent(sel)||'').replace(/\s+/g,' ').trim();
  const shot=name=>page.screenshot({path:path.join(out,name+'.png')});
  await page.click('#cleanOpen');
  await page.waitForFunction(()=>!/正在整理|比對照片/.test(document.getElementById('cleanNotice').textContent),null,{timeout:120000});
  for(const id of ['yawInfo','joinInfo','feetInfo','slotsInfo','cleanNotice'])note('自動整理 '+id,await text('#'+id));
  await shot('clean');await page.click('#cleanClose');
  await page.click('#structureOpen');
  note('結構與定尺 座面讀值',await text('#seatReadings'));
  note('結構與定尺 座面欄位',await page.$eval('#seatInputs',e=>e.hidden?'隱藏':'顯示'));
  await page.fill('#dimensionRequest','總寬 539.75，總深 546.1，總高 755.65');
  await page.click('#runDimension');
  await page.waitForFunction(()=>!document.getElementById('measuredChanges').hidden||document.getElementById('textStatus').classList.contains('warn'),null,{timeout:90000});
  note('文字定尺外框',await text('#textStatus'));
  note('文字定尺量測',await text('#measuredChanges tbody'));
  await page.fill('#dimensionRequest','座高提高 2 公分，鎖定外框');await page.click('#runDimension');await page.waitForTimeout(3000);
  note('文字定尺座高',await text('#textStatus'));
  await shot('structure');await page.click('#structureClose');
  await page.click('#workshopOpen');
  for(const mode of ['rails','bend','metal','weave','finish']){
    await page.click('[data-shop='+mode+']');
    const auto=await page.isVisible('#shopAuto');
    if(auto){await page.click('#shopAuto');await page.waitForTimeout(4000)}
    if(mode==='weave'){
      await page.click('#shopSplit');await page.waitForTimeout(4000);note('工坊 拆軟墊',await text('#shopStatus'));
      await page.click('#shopTrace');await page.waitForTimeout(6000);note('工坊 自動描管',await text('#shopStatus'));
    }else note('工坊 '+mode+(auto?' 自動建議':''),await text('#shopStatus'));
    await shot('shop-'+mode);
  }
  note('頁面錯誤',errors.join('; ')||'無');
  fs.writeFileSync(path.join(out,'walk-log.json'),JSON.stringify(log,null,1));
 }finally{await browser.close()}
})().catch(e=>{console.error(e.stack.slice(0,900));process.exitCode=1});
