'use strict';
// Open a generated canvas and attach the maker's photos with their view labels, exactly as a
// person would: open the file, remove the old reference, pick the photos, choose each view.
const fs=require('node:fs'),path=require('node:path');
const views=(name,list)=>list.map((view,i)=>({view,file:'work/dining051/full'+name+'-'+i+'.src'}));
const MORTON={title:'Morton',canvas:'outputs/v1.3.0/Morton.autosad.json',photos:views('Morton',['back','reverse','side','front']),
  size:{width:539.75,depth:546.1,height:755.65},seat:457.2};
const EVERSE={title:'Everse',canvas:'outputs/v1.3.0/Everse.autosad.json',photos:views('Everse',['front','reverse','side','back']),
  size:{width:736.6,depth:596.9,height:736.6}};
async function openCase(page,item){
  const picker=page.waitForEvent('filechooser');await page.click('#openProject');await(await picker).setFiles(path.resolve(item.canvas));
  await page.waitForFunction(n=>StudioCanvas.history.current?.recipe.name===n,item.title);
  while(await page.locator('.remove-attachment:not([hidden])').count())await page.locator('.remove-attachment:not([hidden])').first().click();
  await page.setInputFiles('#imageFiles',item.photos.map((p,i)=>({name:item.title+'-'+i+'.jpg',mimeType:'image/jpeg',buffer:fs.readFileSync(p.file)})));
  await page.waitForFunction(n=>document.querySelectorAll('.images select').length===n,item.photos.length);
  for(const [i,p] of item.photos.entries())await page.locator('.images select').nth(i).selectOption(p.view);
}
// Finish textures only load in the packaged page, so that is the default. A missing or outdated
// package is reported before the browser starts.
function packagedPage(given){
  if(given)return path.resolve(given);
  const {version}=require(path.resolve('package.json'));
  const html=path.resolve('dist/Autosad-Model-Canvas-v'+version+'.html');
  const ui=path.resolve('extension/autosad_furniture_studio/ui');
  const newest=Math.max(...fs.readdirSync(ui,{recursive:true}).map(f=>fs.statSync(path.join(ui,f)).mtimeMs));
  if(!fs.existsSync(html)||fs.statSync(html).mtimeMs<newest)
    throw Error('打包版頁面'+(fs.existsSync(html)?'比介面原始檔舊':'不存在')+'。請先執行 python scripts/package.py，或用 --html 指定頁面。');
  return html;
}
module.exports={openCase,packagedPage,MORTON,EVERSE};
