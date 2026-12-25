'use strict';
const test=require('node:test'),A=require('node:assert/strict');
const {boot}=require('./browser_fixture.cjs'),dir='../extension/autosad_furniture_studio/ui/';
const Forms=require(dir+'adaptive_forms'),M=require(dir+'multiview'),V=require(dir+'workspace'),R=require(dir+'refine');
const plan={support:'independent',body:'shell',stock:'wire',lower:'regular',crest:'rounded',focus:'balance',message:'獨立支腳',supported:true};
const dims={width:520,depth:540,height:810,seat:464};
const colors=[[80,90,100],[166,103,33]];
test('independent seat pads, arm rests and grounded bases survive the geometry validator',()=>{
 for(const body of ['sofa1','sofa2','sofa3','sofa4','pouf','bench']){
  const flat=!body.startsWith('sofa');
  const size=flat?{width:1100,depth:820,height:440,seat:440}:{width:2320,depth:890,height:805,seat:440};
  for(const support of ['panels','independent','pedestal']){
   const f=Forms.shape(size,{...plan,support,body});
   const recipe=V.validate(M.recipe(f.generate(f.initial,true),size,'座椅',colors)).recipe;
   A.equal(recipe.parts.filter(p=>p.name.startsWith('座墊')).length,flat?1:+body.at(-1));
   A.equal(recipe.parts.filter(p=>p.name.startsWith('靠墊')).length,flat?0:+body.at(-1));
   const world=recipe.parts.flatMap(g=>g.vertices.map(v=>v.map((n,i)=>n+g.position[i])));
   for(const [j,axis] of ['width','depth','height'].entries()){
    const coords=world.map(v=>v[j]);
    A.ok(Math.abs(Math.max(...coords)-Math.min(...coords)-size[axis])<.0001);
    if(j===2)A.ok(Math.abs(Math.min(...coords))<.0001);
   }
  }
 }
});
test('a solid upholstered body is distinguished from a single cross brace',()=>{
 const ref=new Uint8Array(400*250);
 const front={W:400,h:250,span:1.6,top:0,view:'front',ref};
 ref.fill(1,0,400*150);ref.fill(1,400*223,400*224);
 A.equal(R.evidenceProfile([front]).full,false);
 A.equal(R.evidenceProfile([front]).floor,.4);
 ref.fill(1,0,400*235);
 A.equal(R.evidenceProfile([front]).full,true);
 A.equal(R.classify(plan,[front],{width:2200,height:800,seat:430}).body,'sofa3');
 A.equal(R.classify(plan,[front],{width:1320,height:440,seat:440}).body,'bench');
});
test('ranking excludes already tried forms and observes stop between proposals',async()=>{
 const ref=new Uint8Array(300*200);ref.fill(1,300*9,300*181);
 const img=M.prepare(300,200,ref,'front'),q={...plan,body:'sofa2'};
 await A.rejects(R.shortlist([img],q,{width:1720,height:810,depth:835,seat:460},[R.label(q)],async()=>{throw Error('cancel')}),/cancel/);
});
test('restart preserves the original AI decision and varies the assembly locally',()=>{
 const p={...plan,lounge:true,body:'tub'};
 A.equal(R.alternative(p,dims).body,'split');
 A.equal(p.body,'tub');
 A.equal(R.alternative({...plan,body:'tub',support:'radial'},{seat:410,height:1050}).diagonal,true);
 A.equal(R.alternative(plan,dims),plan);
});
test('low and wide chairs fit the operating range and implausible sizes fail',()=>{
 const d={width:1060,depth:975,height:750,seat:282};
 const f=Forms.shape(d,{...plan,body:'tub',support:'pedestal',lounge:true});
 V.validate(M.recipe(f.generate(f.initial,true),d,'寬座椅',colors));
 A.throws(()=>Forms.shape({...d,seat:100},plan),/座椅建模範圍/);
 A.throws(()=>Forms.shape({...d,width:1400},plan),/座椅建模範圍/);
});
test('upholstered base with a low plinth or short legs has separate cushions',()=>{
 const size={width:845,depth:780,height:765,seat:435};
 for(const [support,body] of [['independent','split'],['pedestal','tub'],['panels','tub']]){
  const f=Forms.shape(size,{...plan,body,support,lounge:true});
  const r=V.validate(M.recipe(f.generate(f.initial,true),size,'軟墊座椅',colors)).recipe;
  A.ok(r.parts.some(g=>g.name==='獨立座墊'));
  A.equal(r.parts.filter(g=>g.name.endsWith('腳')).length,support==='pedestal'?0:4);
 }
});
test('high swivel chair permits a rotating base and independent head contour',()=>{
 const size={width:730,depth:880,height:1000,seat:430};
 const f=Forms.shape(size,{...plan,body:'tub',support:'radial'});
 const a=f.generate(f.initial,true),b=f.generate({...f.initial,spin:.42},true);
 A.ok(a.some(g=>g.name==='自由曲面靠背'));
 A.notDeepEqual(a[2].verts,b[2].verts);
 V.validate(M.recipe(b,size,'高背椅',colors));
});
test('rail detection needs bilateral periodic bands, not a single edge',()=>{
 const ref=new Uint8Array(1000*1000);
 const sample={ref,W:1000,h:1000,cx:500,span:.8,top:0};
 A.equal(R.railCount(),0);
 for(const x of [120,730]){
  for(let i=1;i<=5;i++)for(let y=i*67;y<i*67+10;y++)ref.fill(1,y*1000+x,y*1000+x+150);
  A.equal(R.railCount(sample),x===120?0:5);
 }
 ref.fill(1); A.equal(R.railCount(sample),0);
});
test('side panels and separate back pads validate as full 3D components',()=>{
 for(const change of [{support:'panels'},{body:'split',bars:5}]){
  const form=Forms.shape(dims,{...plan,...change});
  const result=V.validate(M.recipe(form.generate(form.initial,true),dims,'試件',colors)).recipe;
  A.ok(result.parts.length>2);
  if(change.bars)A.equal(result.parts.filter(g=>g.name.startsWith('背框橫桿')).length,5);
 }
});
test('component combinations use bounded connected triangle shells, not product identifiers',()=>{
 for(const body of ['shell','open','split','tub'])for(const support of ['independent','radial','pedestal']){
  const F=Forms.shape(dims,{...plan,support,body});
  const parts=F.generate(F.initial,true);
  const r=V.validate(M.recipe(parts,dims,'測試',colors)).recipe;
  A.equal(r.parts.length,parts.length);
  for(const g of r.parts){
   const edges=new Map();
   for(let t of g.faces)for(let i=0;i<3;i++){
    const a=t[i],b=t[(i+1)%3],id=Math.min(a,b)*12000+Math.max(a,b);
    edges.set(id,(edges.get(id)||0)+(a<b?1:-1));
   }
   A.equal(edges.size*2,g.faces.length*3);A([...edges.values()].every(x=>x===0))
  }
 }
});
test('projection solver is cancellable and does not mutate a source mask',async()=>{
 const make=view=>{const w=180,h=220,b=new Uint8Array(w*h);for(let j=10;j<210;j++)b.fill(1,j*w+30,j*w+151);return M.prepare(w,h,b,view)};
 const imgs=[make('front'),make('side')],before=imgs[0].ref.slice();
 await A.rejects(R.run(imgs,plan,dims,colors,async()=>{throw Error('stop')}),/stop/);
 A.deepEqual(before,imgs[0].ref)
});
async function open(t){
 const x=await boot(t,{native:true}),p=x.page;
 await p.click('[data-tab=calibration]');await x.by('structure').selectOption('advise');
 const files=await p.evaluate(()=>[0,1].map(i=>{
  const c=document.createElement('canvas');c.width=210;c.height=220;const g=c.getContext('2d');g.fillRect(20+i,10,170,190);return c.toDataURL().split(',')[1];
 }));
 await x.by('imageFiles').setInputFiles(files.map((raw,i)=>({name:'ref'+i+'.png',mimeType:'image/png',buffer:Buffer.from(raw,'base64')})));
 await p.waitForFunction(()=>document.querySelectorAll('#fitImages select').length===2&&!document.getElementById('fitStart').disabled);
 for(const [i,v] of Object.values(dims).entries())await p.locator('#fitDims input').nth(i).fill(String(v));
 return x;
}
test('cancellation waits for host and discards a late decision',async t=>{
 const x=await open(t),p=x.page;
 await x.by('fitStart').click();await p.waitForFunction(()=>qa.requests.some(x=>x.action==='send'));
 const req=(await x.requests()).at(-1);
 await x.emit('state',{busy:true});await x.by('fitStop').click();await x.emit('advice',{ticket:req.payload.ticket,advice:plan});await x.emit('state',{busy:false});
 await p.waitForFunction(()=>!document.querySelector('#fitStart').hidden);
 A.equal((await x.snapshot()).history.length,0);A.equal((await x.requests()).filter(r=>r.action==='send').length,1);
});
