'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {boot,frames}=require('./browser_fixture.cjs');
const A=require('../extension/autosad_furniture_studio/ui/parametric');
const G=require('../extension/autosad_furniture_studio/ui/model_viewport').geometry;
const W=require('../extension/autosad_furniture_studio/ui/workspace');
test('3 families at 2 detail levels, exact envelope, closed oriented edges and local budgets',()=>{
 for(const family of Object.keys(A.families)){
  let prev=0;
  for(const detail of ['draft','fine']){
   const cfg={...A.defaults(family),detail};if(family==='table')cfg.rods=80;
   const model=W.validate(A.generate(cfg)).recipe,scene=G.buildRecipe(model);
   assert.deepEqual(scene.warnings,[]);
   for(let i=0;i<3;i++)assert(Math.abs(scene.dimensions[i]-A.families[family].size[i])<.001);
   assert(scene.triangles.length>prev);prev=scene.triangles.length;
   assert.equal(model.parts.length,{chair:16,table:85,lamp:8}[family]);
   for(const p of model.parts){
    const edges=new Map();
    for(const face of p.faces)for(let j=0;j<3;j++){
     const a=face[j],b=face[(j+1)%3],k=Math.min(a,b)*12000+Math.max(a,b);
     edges.set(k,(edges.get(k)||0)+(a<b?1:-1));
    }
    assert.equal(edges.size*2,p.faces.length*3);
    assert([...edges.values()].every(x=>x===0));
   }
  }
 }
});
test('invalid or executable-like shape properties never reach geometry',()=>{
 for(const patch of [{code:'ignored'},{family:'toString'},{dish:NaN},{seat:99},{seat:55.5},{detail:'ultra'},{height:110,dish:41},{accent:'#abcd'}])
  assert.throws(()=>A.generate({...A.defaults('chair'),...patch}));
 assert.throws(()=>A.generate({...A.defaults('table'),rods:81}));
});
test('offline mm/cm conversion, explicit correction, local versions, history reload and no host traffic',async t=>{
 const x=await boot(t),p=x.page;
 await x.by('family').selectOption('chair');
 for(const [i,v] of [60,54,76].entries())await x.by('dimensions'+i).fill(String(v));
 await x.by('convertSmall').click();
 assert.equal(await x.by('dimensions0').inputValue(),'600');
 await x.by('unit').selectOption('cm');
 assert.equal(await x.by('dimensions2').inputValue(),'76');
 await x.by('detail').selectOption('draft');await x.by('shape-dish').fill('29');
 await x.by('buildParams').click();await frames(p);
 assert.match(await x.by('extent').innerText(),/600 × 540 × 760/);
 await x.by('shape-dish').fill('39');await x.by('buildParams').click();
 await p.click('[data-tab="versions"]');await p.locator('#versions button').nth(1).click();
 const doc=await p.evaluate(()=>StudioCanvas.workspace());
 assert.equal(doc.history.length,3);assert.equal(doc.history[1].parameters.dish,29);
 assert.equal(doc.dimensions.depth,540);
 await p.click('[data-tab="create"]');assert.equal(await x.by('shape-dish').inputValue(),'29');
 const fresh=await boot(t);
 const waiting=fresh.page.waitForEvent('filechooser');await fresh.by('openProject').click();
 await (await waiting).setFiles({name:'chair.autosad.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(doc))});
 await fresh.page.waitForFunction(()=>document.getElementById('family').value==='chair');
 assert.equal(await fresh.by('shape-dish').inputValue(),'29');
 assert.equal(await fresh.by('dimensions1').inputValue(),'540');assert.deepEqual(await x.requests(),[]);
});
test('AI estimates flow into an editable local version, never directly to a scene',async t=>{
 const x=await boot(t,{native:true}),p=x.page;
 await x.by('family').selectOption('chair');
 await x.by('imageFiles').setInputFiles({name:'a.png',mimeType:'image/png',buffer:await p.screenshot()});
 await p.waitForFunction(()=>document.querySelectorAll('.images img').length===1&&!document.querySelector('#generate').disabled);
 await x.by('generate').click();
 const payload=(await x.requests()).find(v=>v.action==='send').payload;
 assert.equal(payload.family,'chair');assert.equal(payload.canvas_context,false);
 await x.emit('state',{busy:true});await x.emit('progress',{elapsed:72,bytes:253,idle:7,phase:'分析造型'});
 assert.match(await x.by('jobProgress').textContent(),/1 分 12 秒.*\n.*253 B/);
 await x.emit('parameters',{parameters:{...A.defaults('chair'),detail:'draft',seat:58}});
 await x.emit('state',{busy:false});await frames(p);
 assert.equal(await x.by('shape-seat').inputValue(),'58');
 assert.equal(await x.matched(),false);assert.equal(await x.by('send').isEnabled(),true);
 assert.equal((await x.requests()).filter(r=>r.action==='apply_recipe').length,0);
});
test('seat support tips meet the actual cushion underside on splayed, tall and shallow variants',()=>{
 for(const detail of ['draft','fine'])for(const patch of [{},{seat:51,dish:0,splay:125},{seat:65,dish:55,back:130},{seat:60,dish:24}]){
  const model=A.generate({...A.defaults('chair'),detail,...patch}),seat=model.parts.at(-1);
  const world=(p,v)=>v.map((x,i)=>x+p.position[i]);
  const vs=seat.vertices.map(v=>world(seat,v));
  const posts=model.parts.filter(p=>p.name.endsWith('支座'));
  assert.equal(posts.length,4);
  for(const post of posts){
   const [x,y,z]=world(post,post.vertices.at(-1)),hits=[];
   for(const f of seat.faces){
    const [[a,b,c],[d,e,g],[h,i,j]]=f.map(k=>vs[k]);
    const denom=(e-i)*(a-h)+(h-d)*(b-i);
    if(Math.abs(denom)<1e-10)continue;
    const u=((e-i)*(x-h)+(h-d)*(y-i))/denom,v=((i-b)*(x-h)+(a-h)*(y-i))/denom;
    if(u>=-1e-7&&v>=-1e-7&&u+v<1.0000001)hits.push(u*c+v*g+(1-u-v)*j);
   }
   assert(z>Math.min(...hits)&&z<Math.max(...hits),post.name+' '+z+' / '+hits);
  }
 }
});

