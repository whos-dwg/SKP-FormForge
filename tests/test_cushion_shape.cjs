'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {pathToFileURL}=require('node:url');
const ui='../extension/autosad_furniture_studio/ui/';
const C=require(ui+'cushion_shape'),D=require(ui+'workspace'),P=require(ui+'workspace_pack'),W=require(ui+'tube_weave');
const {lump,crossings}=require('./cushion_mesh.cjs'),{chair}=require('./cushion_check.cjs');
let chromium;try{({chromium}=require('playwright'))}catch{}
const here=f=>path.join(__dirname,'..',f);

const extent=parts=>{
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
  for(const p of parts)for(const v of p.vertices)v.forEach((x,k)=>{lo[k]=Math.min(lo[k],x+p.position[k]);hi[k]=Math.max(hi[k],x+p.position[k])});
  return {lo,hi};
};
const sameBox=(a,b,tol=1e-6)=>{const x=extent([a]),y=extent([b]);for(const k of ['lo','hi'])x[k].forEach((v,i)=>assert.ok(Math.abs(v-y[k][i])<tol,k+i+' '+v+' '+y[k][i]))};
const zs=p=>p.vertices.map(v=>v[2]+p.position[2]);
// Lowest point and the top over the middle of a boxed cushion (its first vertex is the top centre).
const support=p=>({bottom:Math.min(...zs(p)),middle:zs(p)[0]});
const samePlan=(a,b,tol=1e-6)=>{const x=extent([a]),y=extent([b]);for(const k of ['lo','hi'])for(const i of [0,1])assert.ok(Math.abs(x[k][i]-y[k][i])<tol,k+i)};
const near=(a,b,tol,what)=>assert.ok(Math.abs(a-b)<=tol,what+' '+a+' vs '+b);
const volume=p=>p.faces.reduce((s,[a,b,c])=>{
  const [x,y,z]=[a,b,c].map(i=>p.vertices[i]);
  return s+(x[0]*(y[1]*z[2]-y[2]*z[1])-x[1]*(y[0]*z[2]-y[2]*z[0])+x[2]*(y[0]*z[1]-y[1]*z[0]))/6;
},0);
function clean(q,rings){
  const s=C.stray(q);
  assert.equal(s.open,0,'closed, two faces per edge');assert.equal(s.loose,0,'no loose sharp edges');
  if(rings!==undefined)assert.equal(s.rings,rings,'welt rings');
  assert.ok(volume(q)>0,'faces point outward');
  assert.equal(crossings(q),0,'no self-intersection');
  for(const [a,b,c] of q.faces){
    const [x,y,z]=[a,b,c].map(i=>q.vertices[i]),u=y.map((v,i)=>v-x[i]),w=z.map((v,i)=>v-x[i]);
    assert.ok(Math.hypot(u[1]*w[2]-u[2]*w[1],u[2]*w[0]-u[0]*w[2],u[0]*w[1]-u[1]*w[0])>1e-4,'no degenerate face');
  }
}

test('a wrinkled seat lump becomes a boxed cushion with a side band and two welts',()=>{
  const p=lump([540,520,100],{id:'soft_seat'}),d=C.defaults(p,'box');
  assert.ok(d.depth>50&&d.depth<=100,'band height comes from the lump: '+d.depth);
  const q=C.shape(p,'box');
  clean(q,2);samePlan(p,q);
  near(support(q).bottom,Math.min(...zs(p)),6,'support');near(support(q).middle,Math.max(...zs(p)),6,'middle height');
  assert.equal(q.material_group,p.material_group);assert.equal(q.id,p.id);
  // A boxed edge is near vertical: much of the side faces horizontally.
  let side=0;
  for(const [a,b,c] of q.faces){
    const [x,y,z]=[a,b,c].map(i=>q.vertices[i]),u=y.map((v,i)=>v-x[i]),w=z.map((v,i)=>v-x[i]);
    const n=[u[1]*w[2]-u[2]*w[1],u[2]*w[0]-u[0]*w[2],u[0]*w[1]-u[1]*w[0]],l=Math.hypot(...n);
    if(Math.abs(n[2])<.2*l)side+=l/2;
  }
  assert.ok(side>.5*2*(540+520)*d.depth,'side band area '+side);
  // A thinner or deeper band keeps the underside and the middle; the bulge takes the difference.
  for(const depth of [d.depth-25,d.depth-12,d.depth+6]){
    const other=C.shape(p,'box',{depth});clean(other,2);
    near(support(other).bottom,support(q).bottom,2,'bottom at '+depth);near(support(other).middle,support(q).middle,2,'middle at '+depth);
  }
  assert.equal(C.linked(d,d.depth-25),d.bulge+25);
  // A hand-typed bulge is obeyed.
  near(support(C.shape(p,'box',{bulge:d.bulge+15})).middle,support(q).middle+15,2,'typed bulge');
  // Parameters change the shape; zero welt leaves no drawn edges at all.
  const plain=C.shape(p,'box',{piping:0});clean(plain,0);
  const thin=C.shape(p,'box',{depth:d.depth-25});assert.ok(volume(thin)<volume(q));
});

test('a tilted back lump becomes a pillow with a seam and pointed corners',()=>{
  const p=lump([520,400,160],{id:'soft_back',tilt:1.3,at:[0,200,700]}),q=C.shape(p,'pillow');
  clean(q,2);sameBox(p,q);
  const none=C.shape(p,'pillow',{piping:0});assert.equal(C.stray(none).loose,0);
});

test('unsuitable shapes keep their form and say why',()=>{
  assert.throws(()=>C.shape(lump([540,520,20]),'box'),/太薄/);
  assert.throws(()=>C.shape(lump([540,520,100],{open:5}),'box'),/單層面|缺口/);
  assert.throws(()=>C.shape(lump([120,110,300]),'box'),/不是扁平|太薄/);
  const stacked=lump([540,520,100]),other=lump([540,520,100],{at:[900,0,500]});
  const split={...stacked,vertices:[...stacked.vertices,...other.vertices.map(v=>[v[0]+900,v[1],v[2]])],faces:[...stacked.faces,...other.faces.map(f=>f.map(i=>i+stacked.vertices.length))]};
  assert.throws(()=>C.shape(split,'box'),/多塊/);
  assert.throws(()=>C.shape({...stacked,pbr_textures:{base_color:'a.png'}},'box'),/貼圖/);
  assert.throws(()=>C.shape(stacked,'box',{piping:1}),/滾邊直徑/);
  assert.throws(()=>C.shape(stacked,'pillow',{radius:0}),/轉角半徑/);
  const recipe=D.validate({name:'x',version:1,unit:'mm',parts:[lump([540,520,20])]},null).recipe;
  assert.throws(()=>C.apply(recipe,null,{soft_seat:{type:'box'}}),/太薄/);
  assert.throws(()=>C.apply(recipe,null,{soft_seat:{type:'keep'}}),/請先/);
});

const calibrated=here('outputs/product-7/calibrate/final.json');
test('Calicut: boxed seat and pillow back stay inside the frame, in contact and at the same size',{skip:!fs.existsSync(calibrated)},()=>{
  const recipe=JSON.parse(fs.readFileSync(calibrated)),before=extent(recipe.parts);
  const began=Date.now(),r=C.apply(recipe,null,{soft_seat:{type:'box'},soft_back:{type:'pillow'}});
  assert.ok(Date.now()-began<5000);
  assert.deepEqual(r.ids,['soft_seat','soft_back']);assert.deepEqual(r.warnings,[]);
  const parts=r.recipe.parts,after=extent(parts);
  assert.equal(parts.length,15);assert.equal(new Set(parts.map(p=>p.material_group)).size,4);
  for(const k of ['lo','hi'])after[k].forEach((v,i)=>assert.ok(Math.abs(v-before[k][i])<1e-6));
  for(const id of r.ids)clean(parts.find(p=>p.id===id),2);
  // A thinner side band leaves the seat on the same support with the same middle height.
  const source=recipe.parts.find(p=>p.id==='soft_seat'),band=C.defaults(source,'box');
  const seat=r.recipe.parts.find(p=>p.id==='soft_seat'),slim=C.apply(recipe,null,{soft_seat:{type:'box',depth:52},soft_back:{type:'pillow'}});
  const thin=slim.recipe.parts.find(p=>p.id==='soft_seat');
  clean(thin,2);assert.ok(band.depth>70,'the source band is thick: '+band.depth);
  near(support(thin).bottom,support(seat).bottom,2,'bottom');near(support(thin).middle,support(seat).middle,2,'middle');
  near(support(thin).bottom,Math.min(...zs(source)),3,'source support');near(support(thin).middle,Math.max(...zs(source)),6,'source middle');
  const fitted=chair(slim.recipe.parts);
  assert.equal(fitted.seat,0);assert.equal(fitted.back,0);assert.ok(fitted.daylight.widest<=0&&fitted.daylight.least>-12);
  const room=chair(parts);
  assert.equal(room.seat,0);assert.equal(room.back,0);assert.ok(room.daylight.widest<=0,'back rests on the seat');
  assert.ok(room.daylight.least>-12,'and does not sink far into it');
  assert.ok(parts.reduce((s,p)=>s+p.vertices.length,0)<=60000);
  assert.ok(parts.reduce((s,p)=>s+p.faces.length,0)<=100000);
});

const ekenaset=here('outputs/v1.4.0/EKENASET.autosad.json');
test('a second chair: EKENÄSET cushions split from its fused mesh reshape cleanly',{skip:!fs.existsSync(ekenaset)},async()=>{
  const doc=D.workspace(await P.unpack(JSON.parse(fs.readFileSync(ekenaset))));
  const split=W.split(doc.recipe,doc.root_transform,{minThickness:45});
  const r=C.apply(split.recipe,split.root_transform,{soft_seat:{type:'box'},soft_back:{type:'pillow'}});
  assert.deepEqual(r.ids,['soft_seat','soft_back']);
  for(const id of r.ids){
    const q=r.recipe.parts.find(p=>p.id===id);clean(q,2);
    const source=split.recipe.parts.find(p=>p.id===id);
    if(id==='soft_back')sameBox(q,source,12);else{samePlan(q,source);near(support(q).bottom,Math.min(...zs(source)),12,'support')}
  }
});

const open=here('outputs/product-1/final.json');
test('open upholstery shells are refused, not guessed at',{skip:!fs.existsSync(open)},()=>{
  const recipe=JSON.parse(fs.readFileSync(open));
  for(const id of ['part_01','part_02'])assert.throws(()=>C.shape(recipe.parts.find(p=>p.id===id),'box'),/單層面/);
});

const canvas=here('outputs/product-7/calibrate/Calicut-calibrated.autosad.json');
test('weave tab shapes cushions as a draft step that undoes and applies as a new version',{skip:!chromium||!fs.existsSync(canvas),timeout:120000},async()=>{
  const b=await chromium.launch({headless:true,channel:'chrome'});
  try{
    const page=await b.newPage({offline:true,viewport:{width:1280,height:900}}),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(pathToFileURL(here('extension/autosad_furniture_studio/ui/index.html')).href);
    const picker=page.waitForEvent('filechooser');await page.click('#openProject');await(await picker).setFiles(canvas);
    await page.waitForFunction(()=>StudioCanvas.history.current?.recipe.name==='Calicut');
    const state=()=>page.evaluate(()=>JSON.stringify([StudioCanvas.history.current.seq,StudioCanvas.history.current.recipe]));
    const before=await state(),steps=()=>page.textContent('#shopSteps');
    await page.click('#workshopOpen');await page.click('[data-shop=weave]');
    assert.equal(await page.locator('[data-cushion]').count(),2);
    await page.click('#shopShape');
    await page.waitForFunction(()=>/請先/.test(document.getElementById('shopStatus').textContent));
    await page.selectOption('[data-cushion=soft_seat] select','box');
    assert.equal(await page.locator('[data-cushion=soft_seat] input').count(),4);
    // The bulge follows the side band until it is typed by hand.
    const field=key=>page.locator('[data-cushion=soft_seat] input[data-key='+key+']');
    const rise=+(await field('depth').inputValue())+ +(await field('bulge').inputValue());
    await field('depth').fill('52');assert.equal(+(await field('bulge').inputValue()),rise-52);
    await field('bulge').fill('20');await field('depth').fill('60');assert.equal(await field('bulge').inputValue(),'20');
    await page.fill('[data-cushion=soft_seat] input[data-key=piping]','1');
    await page.click('#shopShape');
    await page.waitForFunction(()=>/滾邊直徑/.test(document.getElementById('shopStatus').textContent));
    await page.fill('[data-cushion=soft_seat] input[data-key=piping]','8');
    await page.selectOption('[data-cushion=soft_back] select','pillow');
    await page.click('#shopShape');
    await page.waitForFunction(()=>document.getElementById('shopSteps').textContent.startsWith('1 步'),null,{timeout:20000});
    assert.match(await steps(),/座墊 盒型墊、靠墊 枕型墊/);
    await page.click('#shopUndo');assert.match(await steps(),/預覽期間/);
    assert.equal(await state(),before,'the draft never touches the source');
    await page.selectOption('[data-cushion=soft_seat] select','box');
    await page.click('#shopShape');
    await page.waitForFunction(()=>document.getElementById('shopSteps').textContent.startsWith('1 步'),null,{timeout:20000});
    await page.click('#shopApply');
    const result=await page.evaluate(()=>StudioCanvas.history.current);
    assert.notEqual(JSON.stringify([result.seq,result.recipe]),before);
    assert.equal(result.recipe.parts.length,15);
    assert.deepEqual(errors,[]);
  }finally{await b.close()}
});
