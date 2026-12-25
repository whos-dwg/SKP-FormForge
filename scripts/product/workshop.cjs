'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url'),{chromium}=require('playwright');
const out=path.resolve('outputs/product-4'),ui=path.resolve('extension/autosad_furniture_studio/ui')+'/';
const src=require('../../outputs/v1.7.0-blind/poaeng/clean/clean.recipe.json');
const D=require(ui+'workspace'),A=require(ui+'seat_anchors'),O=require(ui+'workshop_ops'),M=require(ui+'mesh_contact');
const write=(name,d)=>fs.writeFileSync(path.join(out,name+'.json'),JSON.stringify(d));
const initial=D.workspace({format:'autosad-model-canvas',version:1,title:'曲木工坊 · POÄNG 原模型',dimensions:{height:1000},recipe:src,root_transform:null,history:[],images:[],messages:[],brief:''});
write('POAENG-start.autosad',initial);
(async()=>{
 const browser=await chromium.launch({headless:true,channel:'chrome'});
 try{
  const page=await browser.newPage({offline:true,viewport:{width:1440,height:1020}});
  const errors=[];
  page.on('pageerror',e=>{errors.push(e.message);console.log(e.message)});
  page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push('external')});
  page.setDefaultTimeout(20000);
  await page.goto(pathToFileURL(path.join(out,'Autosad-Model-Canvas-v1.7.0-workshop.html')).href);
  const picker=page.waitForEvent('filechooser');await page.click('#openProject');
  await(await picker).setFiles(path.join(out,'POAENG-start.autosad.json'));
  await page.waitForFunction(()=>StudioCanvas.history.current?.recipe.name==='POAENG');
  await page.exposeFunction('snapshot',async name=>{
    await page.waitForTimeout(280);
    const target=name==='dimensions'?'#structureDialog':'#workshop';
    console.log(name,await page.textContent('#shopStatus'));
    await page.locator(target).screenshot({path:path.join(out,name+'.png')});
  });
  await page.addScriptTag({path:path.resolve('scripts/product/workshop_flow.js')});
  const report=await page.evaluate(()=>workshopFlow(window.snapshot));
  console.log(report);
  const doc=D.workspace(JSON.parse(await page.evaluate(()=>JSON.stringify(StudioCanvas.workspace()))));
  assert.equal(doc.history.length,4);assert.deepEqual(doc.history[0].recipe,src);
  const r=doc.recipe;
  assert.equal(r.parts.length,33);
  assert.deepEqual(errors,[]);
  const roles=A.detect(r,null);
  const v=A.measure(r,null,roles);
  console.log(v);
  for(const [k,n] of Object.entries({width:680,depth:820,height:1000,seatWidth:560,seatDepth:500,seatHeight:420}))
    assert.ok(Math.abs(v[k]-n)<1e-5,k);
  const charts=O.charts(r);
  assert.equal(Object.keys(charts).length,25);
  const trees=new Map(r.parts.map(p=>[p.id,M.mesh(p.vertices.map(v=>M.add(v,p.position)),p.faces).tree]));
  report.rails=['rail_1','rail_2','rail_3'].map((id,i)=>{
    const tree=trees.get(id),sides=i?['part_13','part_14']:['part_12','part_07'];
    const ends=sides.map(k=>M.contact(tree,trees.get(k),.001));assert.ok(ends.every(Boolean),'detached '+id);
    const gaps=['part_01','part_05','part_06'].map(k=>M.contact(tree,trees.get(k),.01)?0:M.gap(tree,trees.get(k),25)?.distance??25);
    return {id,ends,gap:Math.min(...gaps)};
  });
  console.log(report.rails);
  const q=doc.history[2].recipe;
  report.dims=v;
  report.guard=require(ui+'seat_guard').check(q,r,null,p=>require(ui+'joint_check').inspect(p,roles));
  report.slots=Object.fromEntries([...new Set(r.parts.map(p=>p.material_group))].map(k=>[k,r.parts.filter(p=>p.material_group===k).map(p=>p.id)]));
  write('POAENG-workshop.autosad',doc);write('final',r);write('final-grain',charts);
  write('workshop-results',report);
 }finally{await browser.close()}
})().catch(e=>{console.error(e.stack.slice(0,720));process.exitCode=1});
