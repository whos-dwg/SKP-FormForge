'use strict';
// Braided cord on the offline panel, through the public controls only: open the cushion canvas,
// give the four woven parts the charcoal cord finish in the material tab, apply and save.
// Writes final.json, final-grain.json (the UVs sent to SketchUp) and checks the geometry is untouched.
// Usage: node scripts/product/rope.cjs [--out DIR] [--start CANVAS] [--html FILE] [--finish cord_charcoal]
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url'),{chromium}=require('playwright');
const arg=(name,fallback)=>{const i=process.argv.indexOf('--'+name);return i<0?fallback:process.argv[i+1]};
const out=path.resolve(arg('out','outputs/product-7/rope')),ui=path.resolve('extension/autosad_furniture_studio/ui')+'/';
const start=path.resolve(arg('start','outputs/product-7/cushion/Calicut-cushion.autosad.json'));
const html=path.resolve(arg('html',ui+'index.html')),finish=arg('finish','cord_charcoal');
const D=require(ui+'workspace'),P=require(ui+'workspace_pack'),O=require(ui+'workshop_ops');
const read=async file=>D.workspace(await P.unpack(JSON.parse(fs.readFileSync(file,'utf8')))).recipe;
fs.mkdirSync(out,{recursive:true});

(async()=>{
 const before=await read(start);
 const ids=before.parts.filter(p=>p.material_group==='編繩').map(p=>p.id);
 const browser=await chromium.launch({headless:true,channel:'chrome'});
 try{
  const page=await browser.newPage({offline:true,viewport:{width:1440,height:1020}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push('external')});
  await page.goto(pathToFileURL(html).href);
  const picker=page.waitForEvent('filechooser');await page.click('#openProject');await(await picker).setFiles(start);
  await page.waitForFunction(()=>StudioCanvas.history.current?.recipe.name==='Calicut');
  const shot=name=>page.locator('#workshop').screenshot({path:path.join(out,'ui-'+name+'.png')});
  await page.click('#workshopOpen');await page.click('[data-shop=finish]');
  await page.click('#shopSamples [data-finish='+finish+']');
  for(const id of ids)await page.click('#shopList [data-id="'+id+'"]');
  await shot('selection');
  await page.click('#shopAdd');
  assert.match(await page.textContent('#shopSteps'),/1 步/);
  // Undo and redo the draft once before applying it.
  await page.click('#shopUndo');
  for(const id of ids)await page.click('#shopList [data-id="'+id+'"]');
  await page.click('#shopAdd');
  await page.waitForTimeout(800);
  for(const view of ['isometric','front','left']){await page.click('[data-shop-view='+view+']');await page.waitForTimeout(300);await shot(view)}
  await page.click('#shopApply');
  const download=page.waitForEvent('download');await page.click('#saveProject');
  const target=path.join(out,'Calicut-rope.autosad.json');await(await download).saveAs(target);
  assert.deepEqual(errors,[]);
  const r=await read(target);
  const geometry=x=>x.parts.map(p=>({id:p.id,name:p.name,position:p.position,rotation:p.rotation,vertices:p.vertices,faces:p.faces}));
  assert.deepEqual(geometry(r),geometry(before));
  const slots=x=>new Set(x.parts.map(p=>p.material_group)).size;
  assert.equal(slots(r),slots(before));
  for(const p of r.parts)assert.equal(p.finish,ids.includes(p.id)?finish:before.parts.find(q=>q.id===p.id).finish,p.id);
  fs.writeFileSync(path.join(out,'final.json'),JSON.stringify(r));
  fs.writeFileSync(path.join(out,'final-grain.json'),JSON.stringify(O.charts(r)));
  console.log(JSON.stringify({parts:r.parts.length,slots:slots(r),cordParts:ids,
    vertices:r.parts.reduce((s,p)=>s+p.vertices.length,0),faces:r.parts.reduce((s,p)=>s+p.faces.length,0)}));
 }finally{await browser.close()}
})().catch(e=>{console.error(e.stack.slice(0,900));process.exitCode=1});
