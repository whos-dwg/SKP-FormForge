'use strict';
const path=require('node:path'), fs=require('node:fs'), assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const out=path.resolve('outputs/product-2');
const ui=path.resolve('extension/autosad_furniture_studio/ui');
const fit=require(path.join(ui,'seat_fit')), A=require(path.join(ui,'seat_anchors')),M=require(path.join(ui,'material_match'));
const Data=require(path.join(ui,'workspace'));
const source=require('../../outputs/v1.4.0/EKENASET.recipe.json');
const roles=A.detect(source,null);
assert.equal(roles.seatId,'part_02');
const text='把座高從42公分調到44公分，其他尺寸不變';
const save=(name,obj)=>fs.writeFileSync(path.join(out,name),JSON.stringify(obj));
const input=fit.apply(source,null,{...roles,preserveFrame:true,targets:{seatWidth:550,seatDepth:520,seatHeight:420,armHeight:620}}).recipe;
input.name='EKENÄSET';
for(const p of input.parts){
  const type=p.id==='part_13'?2:p.material_group==='框架候選'?0:1;
  p.material_group=['Wood','Upholstery','Underside'][type];
  p.color=[[173,134,89],[105,122,109],[74,68,61]][type];
  p.name=p.material_group+' '+p.id.slice(-2);
}
const profile={setback:20,splay:9,drop:16};
save('profile-start.autosad.json',Data.workspace({
  format:'autosad-model-canvas',version:1,title:'EKENÄSET · 支架微調前',dimensions:{width:650,depth:740,height:750},
  recipe:input,root_transform:null,history:[],images:[],messages:[],brief:''
}));
save('request.json',{text,roles:{seatId:roles.seatId,armIds:roles.armIds}});
(async()=>{
  const b=await chromium.launch({headless:true,channel:'chrome'});
  try{
    const page=await b.newPage({offline:true,viewport:{width:1390,height:1060}});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push('external request')});
    await page.goto(pathToFileURL(path.join(out,'Autosad-Model-Canvas-v1.7.0-local.html')).href);
    await page.evaluate(recipe=>{StudioCanvas.clear();StudioCanvas.add({recipe})},input);
    await page.click('#structureOpen');
    await page.click('#clearSpec');
    await page.check('#useSeatSpec');
    await page.click('#profileControls summary');
    for(const [key,n] of Object.entries(profile))
      await page.fill('#profile'+key[0].toUpperCase()+key.slice(1),String(n));
    await page.click('#specPreview');
    await page.waitForFunction(()=>!document.querySelector('#specPreview').disabled);
    assert.ok(await page.isEnabled('#structureApply'),await page.innerText('#structureNotice'));
    await page.locator('#structureDialog').screenshot({path:path.join(out,'profile.png')});
    await page.click('#structureApply');
    const adjusted=JSON.parse(await page.evaluate(()=>JSON.stringify(StudioCanvas.history.current.recipe)));
    assert.deepEqual(adjusted,fit.apply(input,null,{...roles,preserveFrame:true,profile}).recipe);
    assert.deepEqual(A.measure(adjusted,null,roles).armHeights.map(Math.round),[620,620]);
    save('before.json',adjusted);
    await page.evaluate(recipe=>{StudioCanvas.clear();StudioCanvas.add({recipe})},adjusted);
    await page.click('#structureOpen');
    await page.fill('#dimensionRequest','把座高從41公分調到44公分');
    await page.click('#runDimension');
    await page.waitForSelector('#textStatus.warn');
    assert.ok(await page.isDisabled('#structureApply'));
    await page.fill('#dimensionRequest',text);
    await page.press('#dimensionRequest','Enter');
    await page.waitForFunction(()=>!document.querySelector('#measuredChanges').hidden||document.querySelector('#textStatus').classList.contains('warn'));
    console.log(await page.innerText('#textStatus'));
    assert.ok(await page.isEnabled('#structureApply'));
    assert.equal(await page.locator('#measuredChanges .changed').count(),1);
    await page.click('#structureBefore');assert.ok(await page.isDisabled('#structureApply'));
    await page.click('#structureAfter');
    await page.locator('#structureDialog').screenshot({path:path.join(out,'command.png')});
    await page.click('#structureApply');
    const doc=Data.workspace(JSON.parse(await page.evaluate(()=>JSON.stringify(StudioCanvas.workspace()))));
    assert.equal(doc.history.length,2);
    assert.deepEqual(doc.history[0].recipe,adjusted);
    const q=doc.recipe;
    const wood=M.paint(q,'part_03','#533c2d'), fabric=M.paint(wood,'part_01','#d6c8b7');
    const diff=(r,s)=>s.parts.filter((p,i)=>p.color.join()!==r.parts[i].color.join()).map(p=>p.id);
    const wooden=diff(q,wood),cloth=diff(wood,fabric);
    assert.equal(wooden.length,12);
    assert.deepEqual(cloth,['part_01','part_02']);
    assert.ok(wooden.every(id=>!cloth.includes(id)));
    const measure=r=>A.measure(r,null,roles);
    const rows=require(path.join(ui,'dimension_text')).compare(measure(adjusted),measure(q),{seatHeight:440});
    const old=require('../../outputs/product-1/sized.json');
    const guard=require(path.join(ui,'seat_guard')).check(old,q,null,parts=>require(path.join(ui,'joint_check')).inspect(parts,roles));
    const sections=require(path.join(ui,'frame_sections')).compare(source,q,null,roles);
    assert.equal(guard.contacts,33);
    assert.deepEqual([...guard.joints.warnings,...guard.warnings,...sections.warnings],[]);
    save('profile-check.json',{profile,guard,sections});
    assert.deepEqual(measure(q),measure(fabric));
    assert.deepEqual(errors,[]);
    save('sized.json',q);save('wood.json',wood);save('final.json',fabric);
    for(const [key,recipe] of [['before',adjusted],['final',fabric]]){
      const projected=Object.fromEntries(recipe.parts.filter(p=>p.material_group==='Wood')
        .map(p=>[p.id,require('./grain.cjs').project(p)]));
      save(key+'-grain.json',projected);
    }
    save('measurements.json',{text,rows,wooden,cloth,estimate:A.measure(q,null,roles),surface:require(path.join(ui,'seat_surface')).estimate(q,null,roles)});
    doc.title='EKENÄSET · 定尺與分槽';
    doc.history[0].title='原始場景 · 座高 420 mm';
    doc.history.push({...doc.history[1],seq:3,title:'木框 · 胡桃木',recipe:wood},
      {...doc.history[1],seq:4,title:'布面 · 亞麻色',recipe:fabric});
    doc.activeSeq=4;doc.recipe=fabric;
    save('EKENASET.autosad.json',Data.workspace(doc));
    console.log(rows);
  }finally{await b.close()}
})().catch(e=>{console.error(e.stack.slice(0,700));process.exitCode=1});
