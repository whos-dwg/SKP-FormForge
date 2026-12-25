// Known POÄNG case. No network or generation. The dimensions follow the
// recorded metric product page, not the alternate illustration's seat height.
'use strict';
const fs=require('fs'),path=require('path'),assert=require('node:assert/strict');
const {pathToFileURL}=require('url'),{chromium}=require('playwright');
const out=path.resolve('outputs/product-3'),u=path.resolve('extension/autosad_furniture_studio/ui')+'/';
const D=require(u+'workspace'),A=require(u+'seat_anchors'),G=require(u+'model_viewport').geometry;
const M=require(u+'mesh_contact'),S=require(u+'seat_guard'),J=require(u+'joint_check'),T=require(u+'material_match');
const raw=require('../../outputs/v1.7.0-blind/poaeng/clean/clean.recipe.json');
const write=(file,data)=>fs.writeFileSync(path.join(out,file),JSON.stringify(data));
const doc=(title,recipe)=>D.workspace({format:'autosad-model-canvas',version:1,title,recipe,root_transform:null,history:[],images:[],messages:[],dimensions:{width:680,depth:820,height:1000}});
const color={Wood:[83,60,45],Upholstery:[105,122,109],Glides:[38,36,34]};
const label=p=>{
  const i=Number(p.id.slice(-2));
  if(p.id.startsWith('rail_')||[3,4,7,8,9,11,12,13,14,16].includes(i))return 'Wood';
  if(i===21||i===22)return 'Glides';
  return 'Upholstery';
};
const r=require('./poang_back.cjs').addRails(raw,{solid:true});
const c=G.buildRecipe(r,null).bounds.center;
r.parts=r.parts.map(p=>{
  const slot=label(p);
  return {...p,material_group:slot,color:color[slot],name:slot+' '+p.id,position:p.position.map((x,i)=>i===2?x:x-c[i])};
});
const base=require(u+'spec_size').apply(r,null,{width:680,depth:820,height:1000}).recipe;
const roles=A.detect(base,null);
assert.deepEqual(roles.armIds,['part_03','part_04']);assert.ok(roles.integrated);
const floor=require(u+'runner_feet').apply(base,null);assert.ok(floor.changed);
const text='把座高從40公分調到42公分，其他尺寸不變';
write('original.json',raw);
write('runner-start.autosad.json',doc('POÄNG · 滑橇校正前',base));
const full=require(u+'seat_fit').apply(floor.recipe,null,{...roles,targets:{seatHeight:400,seatWidth:560,seatDepth:500}}).recipe;
const {recipe:before,retained}=require('./poang_hardware.cjs').splitStuds(full);
const signature=r=>r.parts.flatMap(p=>p.faces.map(f=>f.map(i=>p.vertices[i].map((x,k)=>Math.round(1e5*(x+p.position[k]))).join()).sort().join('|'))).sort();
assert.deepEqual(signature(full),signature(before));
assert.equal(A.detect(before,null).integrated,true);
write('before.json',before);
const measure=q=>A.measure(q,null,roles);
function charts(recipe,file){
  const data={},stats={};
  for(const p of recipe.parts.filter(p=>p.material_group==='Wood')){
    const curved=roles.armIds.includes(p.id);
    const reference=curved?raw.parts.find(item=>item.id===p.id):p;
    // Keep the wood grain attached to the scan as the bend is resized.
    const all=require('./bent_grain.cjs').project(reference);
    const uv=curved?retained[p.id].map(i=>all[i]):all;
    assert.ok(uv.flat(2).every(Number.isFinite));data[p.id]=uv;
    if(curved){
      const {metrics}=require('./grain_metrics.cjs');
      stats[p.id]={straight:metrics(p,require('./grain.cjs').project(p)),bent:metrics(p,uv)};
    }
  }
  write(file+'-grain.json',data);return stats;
}
function joints(recipe){
  const meshes=new Map(recipe.parts.map(p=>[p.id,M.mesh(p.vertices.map(v=>M.add(v,p.position)),p.faces).tree]));
  return ['rail_01','rail_02','rail_03'].map((id,i)=>{
    const tree=meshes.get(id);
    const contacts=(i?['part_13','part_14']:['part_12','part_07']).map(k=>M.contact(tree,meshes.get(k),0));
    assert.ok(contacts.every(Boolean),'detached '+id);
    for(const k of ['part_01','part_05','part_06'])assert.equal(M.contact(tree,meshes.get(k),.05),null,id+' hits '+k);
    return {id,contacts,backGap:M.gap(tree,meshes.get(i?'part_05':'part_06'),5)?.distance};
  });
}
(async()=>{
 const browser=await chromium.launch({headless:true,channel:'chrome'});
 try{
  const page=await browser.newPage({offline:true,viewport:{width:1430,height:1050}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push('unexpected network')});
  page.setDefaultTimeout(15000);
  await page.goto(pathToFileURL(path.join(out,'Autosad-Model-Canvas-v1.7.0-poang.html')).href);
  const add=recipe=>page.evaluate(r=>{StudioCanvas.clear();StudioCanvas.add({recipe:r})},recipe);
  const current=()=>page.evaluate(()=>JSON.stringify(StudioCanvas.history.current.recipe)).then(JSON.parse);
  await add(base);
  await page.click('#cleanOpen');
  await page.waitForFunction(()=>!document.querySelector('#cleanApply').disabled||document.querySelector('#cleanNotice').classList.contains('warn'));
  const msg=await page.innerText('#feetInfo');console.log(msg);assert.match(msg,/滑橇/);
  await page.locator('#cleanDialog').screenshot({path:path.join(out,'runner.png')});
  await page.click('#cleanApply');
  assert.deepEqual(await current(),floor.recipe);
  await add(before);await page.click('#structureOpen');
  await page.fill('#dimensionRequest','扶手高 600 mm');await page.click('#runDimension');
  await page.waitForSelector('#textStatus.warn');
  assert.ok(await page.isDisabled('#structureApply'));
  await page.fill('#dimensionRequest',text);await page.click('#runDimension');
  await page.waitForFunction(()=>!document.getElementById('measuredChanges').hidden||document.querySelector('#textStatus.warn'));
  console.log(await page.innerText('#textStatus'));assert.ok(await page.isEnabled('#structureApply'));
  assert.equal(await page.locator('#measuredChanges .changed').count(),1);
  await page.locator('#structureDialog').screenshot({path:path.join(out,'command.png')});
  await page.click('#structureApply');
  const sized=await current();
  const wood=T.paint(sized,'part_03','#dfc69c'),final=T.paint(wood,'part_01','#252428');
  const diff=(a,b)=>a.parts.filter((p,i)=>p.color.join()!==b.parts[i].color.join()).map(p=>p.id);
  const wooden=diff(sized,wood),cloth=diff(wood,final);
  assert.equal(wooden.length,13);assert.equal(cloth.length,12);
  assert.ok(wooden.every(k=>!cloth.includes(k)));
  const values=measure(final),rows=require(u+'dimension_text').compare(measure(before),values,{seatHeight:420});
  const guard=S.check(before,sized,null,p=>J.inspect(p,roles));
  const rails=joints(final);
  const support=require(u+'support_audit').check(final,null);
  assert.deepEqual(errors,[]);
  write('sized.json',sized);write('wood.json',wood);write('final.json',final);
  write('request.json',{text,product:'POAENG',arms:values.armHeights,wood:wooden.length,cloth:cloth.length,count:final.parts.length});
  charts(before,'before');const grain=charts(final,'final');
  write('measurements.json',{text,rows,wooden,cloth,values,surface:require(u+'seat_surface').estimate(final,null,roles),
    feet:{before:floor.before,after:floor.after},guard,rails,grain,support});
  const d=doc('POÄNG · 曲木支架',final);
  const time=new Date().toISOString();
  d.history=[before,sized,wood,final].map((recipe,i)=>({seq:i+1,recipe,createdAt:time,accepted:false,root_transform:null,title:['座高 400 mm',text,'木框 · 樺木色','布面 · 炭黑'][i]}));
  d.activeSeq=4;
  write('POAENG.autosad.json',D.workspace(d));
  console.log(values,guard,rails,support,grain);
 }finally{await browser.close()}
})().catch(e=>{console.error(e.stack.slice(0,580));process.exitCode=1});
