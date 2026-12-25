'use strict';
const test=require('node:test'),a=require('node:assert/strict'),dir='../extension/autosad_furniture_studio/ui/';
const G=require(dir+'assembly'),S=require(dir+'solve_graph'),M=require(dir+'multiview'),W=require(dir+'workspace');
const {boot}=require('./browser_fixture.cjs');
const dims={width:610,depth:580,height:830,seat:480};
const part=(id,kind,values,mirror=false,count=1,joins=[])=>({id,kind,values,mirror,count,joins,material:'frame'});
const seat=part('seat','pad',[0,-4,55,95,90,9,.33,2,0]);
const foot=part('feet','post',[40,-42,0,37,-36,55,4,4,5,5,1],true,1,['seat']);
const back=part('crest','bow',[0,42,96,83,15,4,8,.42,-1]);
const bar=part('cross','beam',[-35,0,32,35,0,32,4,4,.4]);
const repeat=part('slats','row',[-30,31,55,30,31,55,-34,34,96,34,34,96,3,3,1],false,7,['seat','crest']);
const colors=[[66,72,85],[166,136,122]];
test('assembly changes count, support locations and independent topology',()=>{
 for(const plan of [{parts:[foot,seat,back,bar,repeat]},{parts:[seat,back,{...repeat,count:5}]}]){
  const f=G.shape(dims,plan),mesh=f.generate(f.initial,true);
  const recipe=W.validate(M.recipe(mesh,dims,'圖形',colors)).recipe;
  a.equal(recipe.parts.length,plan.parts.length===5?12:7);
  for(const p of recipe.parts){
   const E=new Map();for(const t of p.faces)for(let j=0;j<3;j++){
    const x=t[j],y=t[(j+1)%3],k=Math.min(x,y)*12000+Math.max(x,y);
    E.set(k,(E.get(k)||0)+(x<y?1:-1));
   }
   a.equal(E.size,1.5*p.faces.length);a([...E.values()].every(v=>v===0));
  }
 }
});
test('limits are enforced before expanding arrays',()=>{
 for(const parts of [[foot,foot],[{...foot,kind:'run'}],[{...seat,values:[Infinity]}],[{...repeat,mirror:true,count:32},{...repeat,id:'other',mirror:true,count:32}]])
 a.throws(()=>G.shape(dims,{parts}));
});
test('cached member score agrees with full projection including overlapping triangles',()=>{
 const f=G.shape(dims,{parts:[seat,foot,bar,repeat,back]}),parts=f.generate(f.initial,true);
 const ref=Uint8Array.from({length:300*250},(_,i)=>+(i%300>40&&i%300<225));
 const v=M.makeView(M.prepare(300,250,ref,'front'),400),z=[.5,.12,.15,1,0,0];
 const score=v.score(parts,z);
 for(let j=0;j<parts.length;j++){const check=v.local(parts.filter((_,i)=>i!==j),z);a.equal(score,check(parts[j]));a.equal(score,check(parts[j]))}
});
test('signed side azimuth stays exact, no new geometry on cancellation',async()=>{
 const model=G.shape(dims,{parts:[seat,foot,back]});
 const parts=model.generate(model.initial);const imgs=['side','right'].map((v,i)=>{
  const ref=Uint8Array.from({length:220*230},(_,i)=>+(i%220>12&&i%220<208));
  const source=M.prepare(220,230,ref,v);source.strictSide=true;
  const cam=M.refineCamera(M.makeView(source,220),parts,source,[0,.1,.2,1,0,0],50);
  a.equal(cam[0],(i?1:-1)*Math.PI/2);return source
 });
 await a.rejects(S.run(imgs,{parts:[seat,foot,back]},dims,colors,async()=>{throw Error('cancel')}),/cancel/);
});
const Q=require(dir+'assembly_quality'),Gate=require(dir+'review_quality'),Contact=require(dir+'mesh_contact');
const grades=(grade='pass')=>Object.fromEntries(Gate.criteria.map(k=>[k,grade]));
test('surface boxes do not establish contact by themselves',()=>{
 const aMesh=Contact.mesh([[0,0,0],[3,0,0],[0,3,0]],[[0,1,2]]);
 const bMesh=Contact.mesh([[2,2,0],[4,2,0],[2,4,0]],[[0,1,2]]);
 a.equal(Contact.separation(aMesh.tree,bMesh.tree),0);
 a.equal(Contact.contact(aMesh.tree,bMesh.tree,.1),null);
 const cMesh=Contact.mesh([[1,1,0],[4,1,0],[1,4,0]],[[0,1,2]]);
 a(Contact.contact(aMesh.tree,cMesh.tree,.1));
});
test('partitioned real mesh identifies suspended support and remains diagnostic at 99% IoU',()=>{
 const away=part('feet','post',[33,-43,0,33,-43,43,6,6,6,6,.7],true,1,['seat']);
 const connect={a:'feet',b:'seat',port:'end',mate:'surface',kind:'fit',depth:6};
 const plan={parts:[seat,away,back],links:[connect]};
 const form=G.shape(dims,plan),mesh=form.generate(form.initial,true);
 const recipe=M.recipe(mesh,dims,'圖形',colors);
 const quality=Q.inspect(mesh,recipe,plan,dims);
 a(quality.byType.joint_gap>0);
 a(quality.byType.detached>0);
 const reports=['front','angle','side','back'].map(view=>({view,iou:.99,camera:[view==='side'?-Math.PI/2:0]}));
 const candidate={recipe,quality,plan,reports,meshId:'mesh_new',review:{mesh_id:'mesh_new',checks:grades(),issues:[]}};
 a.equal(Gate.gates(candidate).pass,false);
 const fixed={...candidate,quality:{pass:true,total:0},reports:reports.map(v=>({...v,iou:.93}))};
 a.equal(Gate.gates(fixed).pass,true);
 a(Gate.diagnosticOrder(fixed,candidate)<0);
 a.equal(Gate.gates({...fixed,review:{...fixed.review,mesh_id:'mesh_old'}}).pass,false);
 a.equal(Gate.gates({...fixed,reports:fixed.reports.filter(r=>r.view!=='side')}).pass,false);
 a.equal(Gate.gates({...fixed,review:{...fixed.review,checks:{...grades(),surfaces:'uncertain'}}}).pass,false);
});
test('a woven surface has editable strand directions and closed faces within mesh limits',()=>{
 const weaving=part('woven','weave',[-37,-37,54,37,-37,54,-38,39,60,38,39,60,.7,.64,-3,23],false,22);
 const bow=part('formed','sweep',[-38,-16,46,-36,31,55,-32,41,75,-35,44,84,4,4,3,3,1,.8]);
 const plan={parts:[weaving,bow,foot,back],links:[]};
 const shape=G.shape(dims,plan),mesh=shape.generate(shape.initial,true),recipe=M.recipe(mesh,dims,'零件',colors);
 const afterContinuousFit=Object.fromEntries(Object.keys(shape.ranges).map(k=>[k,shape.initial[k]]));
 a.deepEqual(shape.generate(afterContinuousFit,true).map(x=>x.verts.length),mesh.map(x=>x.verts.length));
 a.equal(mesh.filter(x=>x.group==='woven').length,2);
 a(W.validate(recipe).recipe.parts.every(p=>p.vertices.length<12000));
 a.equal(Q.inspect(mesh,recipe,plan,dims).byType.invalid_faces,undefined);
});
test('weave registration closes enclosed weave cells while retaining large and open gaps',()=>{
 const w=130,h=130,ref=new Uint8Array(w*h);
 for(let y=8;y<126;y++)ref.fill(1,y*w+8,y*w+91);
 function hole(x,y,width,height){for(let j=y;j<y+height;j++)ref.fill(0,j*w+x,j*w+x+width);}
 hole(17,18,3,3);hole(34,41,30,26);hole(80,62,26,3);
 const source=M.prepare(w,h,ref,'front'),registered=S.weaveRegistration(source);
 a.equal(registered.ref[19*w+18],1);a.equal(source.ref[19*w+18],0);
 a.equal(registered.ref[52*w+48],0);a.equal(registered.ref[63*w+83],0);
});
test('white review is bound to each solved mesh and a passing repair can have lower IoU',async t=>{
 const app=await boot(t,{native:true}),p=app.page;
 await p.click('[data-tab=calibration]');await app.by('structure').selectOption('advise');
 const files=await p.evaluate(()=>[0,1,2,3].map(i=>{const c=document.createElement('canvas');c.width=210;c.height=220;c.getContext('2d').fillRect(20+i,10,170,190);return c.toDataURL().split(',')[1]}));
 await app.by('imageFiles').setInputFiles(files.map((s,i)=>({name:i+'.png',mimeType:'image/png',buffer:Buffer.from(s,'base64')})));
 await p.waitForFunction(()=>document.querySelectorAll('#fitImages select').length===4&&!document.getElementById('fitStart').disabled);
 for(const [i,v] of ['front','angle','side','back'].entries())await p.locator('#fitImages select').nth(i).selectOption(v);
 for(const [i,v] of Object.values(dims).entries())await p.locator('#fitDims input').nth(i).fill(String(v));
 await p.evaluate(()=>{SolveGraph.run=async (inputs,plan,dims,colors)=>{
   const F=AssemblyGraph.shape(dims,plan),mesh=F.generate(F.initial,true),good=plan.parts.length>3;
   const recipe=MultiView.recipe(mesh,dims,'測試',colors);
   const quality={pass:good,issues:good?[]:[{part:'form_2',mate:'form_1',code:'joint_gap',at_mm:[2,0,425],value_mm:7}],total:good?0:1,partMap:[],byType:{},components:[]};
   const cams=inputs.map(v=>[v.view==='side'?-Math.PI/2:0,0,0,1,0,0]);
   return {plan,recipe,quality,cams,initial:inputs.map(()=>.80),reports:inputs.map((v,i)=>({view:v.view,iou:good?.93:.99,camera:cams[i]}))}
 }});
 await app.by('fitStart').click();
 for(const [i,family] of ['plan','plan','review','review'].entries()){
  await p.waitForFunction(count=>qa.requests.filter(x=>x.action==='send').length>=count,i+1);
  const requests=(await app.requests()).filter(x=>x.action==='send'),req=requests[i];
  a.equal(req.payload.family,family);
  a.equal(req.payload.canvas_context,false);
  const context=JSON.parse(req.payload.prompt);
  if(i===0){
   await app.emit('state',{busy:true});
   await app.emit('advice',{ticket:req.payload.ticket,error:'links[0] 必須指向現有零件。',format_error:true});
   await app.emit('state',{busy:false});
   continue;
  }
  if(i===1)a.match(context.correction,/links\[0\]/);
  if(family==='review'){
   a.deepEqual(req.payload.images.map(im=>im.view),['front','angle','side','back','detail','top','bottom']);
   a.equal(context.geometry.pass,i===3);
   const media=req.payload.images.slice(4);
   const sizes=await p.evaluate(async({mime,data})=>{const img=new Image();img.src='data:'+mime+';base64,'+data;await img.decode();return [img.width,img.height]},media[0]);
   a.deepEqual(sizes,[964,852]);
  }
  const revise=i===2;
  const advice={supported:true,parts:i===3?[]:i===2?[seat,foot,back,repeat]:[seat,foot,back],links:[],message:'測試',focus:'balance'};
  if(family==='review')Object.assign(advice,{mesh_id:context.mesh_id,checks:{...grades(),junctions:revise?'fix':'pass'},issues:[],revised:revise});
  await app.emit('state',{busy:true});
  await app.emit('advice',{ticket:'stale-ticket',advice:{supported:false}});
  await app.emit('advice',{ticket:req.payload.ticket,advice});
  await app.emit('state',{busy:false});
 }
 await p.waitForFunction(()=>!!StudioCanvas.fitReport());
 const rec=await p.evaluate(()=>StudioCanvas.fitReport());
 a.equal(rec.pass,true);a.equal(rec.rounds.length,2);
 a.equal(rec.rounds[0].ious[0],.99);
 a.equal(rec.rounds[1].ious[0],.93);
 a.equal(rec.mesh_id,rec.rounds[1].review.mesh_id);
 a.equal((await app.snapshot()).recipe.parts.length,11);
 a(!(await app.requests()).some(r=>r.action==='apply_recipe'));
});
