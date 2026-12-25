'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {boot,fixture,preview} = require('./browser_fixture.cjs');
const {geometry:G} = require('../extension/autosad_furniture_studio/ui/model_viewport.js');
const {validate,resize} = require('../extension/autosad_furniture_studio/ui/workspace.js');

test('mesh validation keeps winding and distinguishes adjacent large vertex indices',()=>{
  const vertices=Array.from({length:12000},(_,i)=>[i%100,Math.floor(i/100),i%3]);
  const mesh={kind:'mesh',vertices,faces:[[11999,11998,11899,11900],[11999,11997,11899]]};
  assert.deepEqual(G.meshForPart(mesh).faces,[[11999,11998,11899],[11999,11899,11900],[11999,11997,11899]]);
  for(const duplicate of [[11899,11998,11999],[11900,11999,11899]]){
    assert.throws(()=>G.meshForPart({...mesh,faces:[...mesh.faces,duplicate]}),/repeated/);
  }
  assert.throws(()=>G.meshForPart({...mesh,faces:[[0,1,2,1]]}),/invalid mesh face/);
});

test('Chrome never picks the previous frame by index after replacing a model',async t=>{
  const {page}=await boot(t);
  const result=await page.evaluate(()=>{
    const canvas=document.createElement('canvas');
    canvas.style.cssText='width:320px;height:240px';
    document.body.append(canvas);
    const view=new ModelViewport(canvas);
    const pane=(id,x)=>({id,kind:'box',position:[x,0,0],size:[50,5,50],opacity:.25});
    const model=parts=>({name:'玻璃',version:1,unit:'mm',parts});
    view.setView('front');
    view.setRecipe(model([pane('old',0)]));
    view.render();
    const center=view.project([0,0,0]);
    const pick=()=>view.hitTest(center.x,center.y);
    const first=pick();
    view.setRecipe(model([pane('left',-80),pane('right',80)]));
    const pending=pick();
    view.render();
    const current=pick(),vertex=view.projected[0];
    view.yaw+=.25;view.render();
    const reused=vertex===view.projected[0];
    const exact=JSON.stringify(vertex)===JSON.stringify(view.project(view.scene.vertices[0]));
    view.destroy();canvas.remove();
    return {first,pending,current,reused,exact};
  });
  assert.deepEqual(result,{first:'old',pending:null,current:null,reused:true,exact:true});
});

test('optional opacity is bounded, preserves old recipes and survives transform baking', () => {
  assert.deepEqual(validate(fixture()).recipe,fixture());
  for(const opacity of [0.05,0.21134,1]){
    const recipe=fixture();
    recipe.parts[0].opacity=opacity;
    const sized=resize(recipe,null,{width:720});
    const baked=G.bakeRecipe(sized.recipe,sized.root_transform);
    assert.equal(validate(baked).recipe.parts[0].opacity,opacity);
    assert.equal('opacity' in baked.parts[1],false);
  }
  for(const opacity of [null,undefined,'0.3',true,{},0,0.049,1.001,NaN,Infinity]){
    const recipe=fixture();
    recipe.parts[0].opacity=opacity;
    assert.throws(()=>validate(recipe),/不透明度/);
    assert.match(G.buildRecipe(recipe).warnings[0],/opacity/);
  }
});

test('Chrome composites per part at each pixel, keeps opaque occlusion and selects the nearest pane',async t=>{
  const {page}=await boot(t);
  const pixels=await page.evaluate(()=>{
    const canvas=document.createElement('canvas');
    canvas.style.cssText='position:absolute;width:320px;height:240px';
    document.body.append(canvas);
    const view=new ModelViewport(canvas,{showDimensions:false});
    const pane=(id,color,y,opacity=1)=>({id,color,kind:'box',position:[0,y,0],size:[180,5,140],opacity});
    const glass=pane('glass',[220,26,26],-60,.25), back=pane('back',[15,32,224],60);
    const green=pane('green',[20,240,20],-20,.5);
    const sample=(parts,angle='front',x=0)=>{
      view.setRecipe({version:1,unit:'mm',name:'透光',parts});
      view.setView(angle);
      view.render();
      const pt=view.project([x,0,-12]), id=view.hitTest(pt.x,pt.y);
      const {w,h,pixels}=view.buffer;
      const offset=4*(Math.floor(pt.x*w/view.width)+w*Math.floor(pt.y*h/view.height));
      return {id,rgba:[...pixels.data.slice(offset,offset+4)],
        screen:[...view.ctx.getImageData(Math.floor(pt.x*view.dpr),Math.floor(pt.y*view.dpr),1,1).data]};
    };
    const red=pane('red',[235,23,20],0,.66), blue=pane('blue',[20,23,235],0,.66);
    red.rotation=[0,0,30];blue.rotation=[0,0,-30];
    const stack=Array.from({length:96},(_,i)=>pane('pane'+i,[60,70,80],-6*i,.08));
    const result={
      atLimit:sample(stack),
      solidRed:sample([{...glass,opacity:1}]),solidBlue:sample([back]),single:sample([glass]),
      overBlue:sample([glass,back]),reverse:sample([back,glass]),
      obscured:sample([glass,back],'back'),rear:sample([back],'back'),
      stacked:sample([glass,back,green]),reordered:sample([back,green,glass]),
      left:sample([red,blue],'front',-40),right:sample([red,blue],'front',40),
      swapped:sample([blue,red],'front',40)
    };
    view.destroy();canvas.remove();
    return result;
  });
  assert.equal(pixels.atLimit.id,'pane95');
  assert.equal(pixels.single.rgba[3],64,'a box is one pane, including the back and shared edges');
  assert.equal(pixels.overBlue.id,'glass');
  assert.deepEqual(pixels.overBlue,pixels.reverse);
  assert.deepEqual(pixels.obscured,pixels.rear);
  assert.deepEqual(pixels.stacked,pixels.reordered);
  assert.ok(pixels.stacked.screen[1]>pixels.overBlue.screen[1]+40);
  for(let c=0;c<3;c++) {
    const expected=pixels.solidRed.screen[c]*.25+pixels.solidBlue.screen[c]*.75;
    assert.ok(Math.abs(pixels.overBlue.screen[c]-expected)<2);
  }
  assert.equal(pixels.left.id,'red');
  assert.equal(pixels.right.id,'blue');
  assert.deepEqual(pixels.right,pixels.swapped);
  assert.ok(pixels.left.screen[0]>pixels.left.screen[2]);
  assert.ok(pixels.right.screen[2]>pixels.right.screen[0]);
});

test('opacity remains editable across local versions, moves, resizing and workspace reload', async t=>{
  const app=await boot(t,{native:true,preview:preview(),viewport:{width:900,height:620}});
  const {by,page}=app;
  await by('showParts').click();
  const commit=()=>page.locator('#editor button[type=submit]').click();
  assert.equal(await by('partOpacity').inputValue(),'100');
  await by('partOpacity').fill('4');
  assert.equal(await by('partOpacity').evaluate(input=>input.checkValidity()),false);
  await by('partOpacity').fill('24.5');await commit();
  await by('partPosition0').fill('35');await commit();
  await by('partSize0').fill('710');await commit();
  const doc=await app.snapshot();
  assert.deepEqual(doc.history.map(h=>h.recipe.parts[0].opacity),[undefined,.245,.245,.245]);
  assert.equal(doc.recipe.parts[0].kind,'mesh');
  assert.deepEqual(doc.recipe.parts[1],fixture().parts[1]);
  await by('saveProject').click();
  const {workspace}=(await app.requests()).find(req=>req.action==='save_workspace').payload;
  await app.queue('open_workspace',{workspace,name:'玻璃.autosad.json'});
  await by('openProject').click();
  if(await by('yes').isVisible())await by('yes').click();
  await page.waitForFunction(()=>StudioCanvas.history.current?.seq===4);
  await by('showParts').click();
  assert.equal(await by('partOpacity').inputValue(),'24.5');
  assert.deepEqual((await app.snapshot()).history,doc.history);
  assert.equal(await app.matched(),false);
});
