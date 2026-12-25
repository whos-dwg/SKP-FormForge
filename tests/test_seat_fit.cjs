'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const ui='../extension/autosad_furniture_studio/ui/';
const G=require(ui+'model_viewport').geometry;
const Fit=require(ui+'seat_fit');
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+' ≠ '+b);
const box=(id,position,size,rotation=[0,0,0])=>({
  id,position,rotation,kind:'mesh',...G.meshForPart({kind:'box',size})
});
const recipe=(...parts)=>({version:1,unit:'mm',name:'測試',parts});
const bounds=(r,m,id)=>G.buildRecipe(id?{...r,parts:r.parts.filter(p=>p.id===id)}:r,m).bounds;

function verify(r,m,options,api=Fit) {
  const snapshot=JSON.stringify([r,m,options]);
  const out=api.apply(r,m,options);
  assert.equal(JSON.stringify([r,m,options]),snapshot);
  assert.deepEqual(out.root_transform,m);
  const {seatId,armIds=[],targets:t}=options;
  const a=bounds(r,m), b=bounds(out.recipe,m);
  [t.width,t.depth,t.height].forEach((n,i)=>close(b.size[i],n??a.size[i]));
  close(b.min[2],a.min[2]);
  for(const i of [0,1]) close(b.center[i],a.center[i]);
  if(seatId) {
    const s=bounds(r,m,seatId), q=bounds(out.recipe,m,seatId);
    close(q.size[0],t.seatWidth??s.size[0]);
    close(q.size[1],t.seatDepth??s.size[1]);
    close(q.max[2]-b.min[2],t.seatHeight??(s.max[2]-a.min[2]));
  }
  for(const id of armIds)
    close(bounds(out.recipe,m,id).max[2]-b.min[2],t.armHeight??(bounds(r,m,id).max[2]-a.min[2]));
  out.recipe.parts.forEach((p,i)=>{
    assert.deepEqual(p.faces,r.parts[i].faces);
    assert.deepEqual(p.uvs,r.parts[i].uvs);
    G.bounds(p.vertices).center.forEach(n=>close(n,0));
  });
  return out;
}

const fixture=recipe(box('base',[0,0,375],[650,740,750]),box('seat',[0,-130,380],[550,480,80]),
  box('l',[-300,0,580],[45,440,40]),box('r',[300,0,580.05],[45,440,40]),
  box('thin',[0,0,600.025],[10,10,1]));
fixture.parts[4].vertices.forEach(v=>v[2]*=.05);
const ids={seatId:'seat',armIds:['r','l']};
test('browser export, coincident front, distinct arm tops and shared middle band',()=>{
  const window={FurnitureGeometry:G,CanvasData:require(ui+'workspace')};
  vm.runInNewContext(fs.readFileSync(require.resolve(ui+'seat_fit'),'utf8'),{window});
  const out=verify(fixture,null,{...ids,targets:{seatDepth:520,armHeight:620}},window.SeatFit);
  close(bounds(out.recipe,null,'seat').min[1],-370);
  assert.ok(bounds(out.recipe,null,'thin').size[2]>.04);
});
test('partial targets retain individual arm heights and unrequested seat dimensions',()=>{
  verify(fixture,null,{...ids,targets:{height:780,width:680,seatHeight:440}});
  verify(fixture,null,{targets:{width:700}});
});
test('outer supports above the cushion allow side rails to translate without thickening',()=>{
  const r=recipe(...fixture.parts.slice(0,2),box('rail',[300,0,380],[30,300,50]));
  const out=verify(r,null,{seatId:'seat',targets:{seatWidth:500}});
  const rail=bounds(out.recipe,null,'rail');
  close(rail.size[0],30);
  close(rail.center[0],275);
});
test('local rotation, affine root, UV and faces',()=>{
  const m=[1.1,.1,0,0,-.1,.9,0,0,.03,0,1.2,0,400,-200,80,1];
  const seat=box('s',[0,0,380],[470,440,80],[8,2,12]);
  seat.uvs=seat.vertices.map((_,i)=>[i/10,.5]);
  const r=recipe(box('frame',[0,0,375],[700,750,750]),seat);
  verify(r,m,{seatId:'s',targets:{width:870,depth:760,height:940,seatWidth:610,seatDepth:500,seatHeight:540}});
});
test('invalid selection, impossible and extreme constraints fail without mutation',()=>{
  const before=JSON.stringify(fixture);
  for(const targets of [{seatWidth:660},{seatWidth:649},{armHeight:400},{seatHeight:750},
    {seatDepth:740},{width:NaN},{height:0},{other:100}])
    assert.throws(()=>Fit.apply(fixture,null,{...ids,targets}),/[一-鿿]/);
  for(const opts of [{armIds:['l','l']},{seatId:'missing'},{armIds:['seat'],seatId:'seat'},
    {targets:{armHeight:610}},{targets:{seatHeight:440}},{seatId:'base',targets:{width:710}}])
    assert.throws(()=>Fit.apply(fixture,null,opts),/[一-鿿]/);
  assert.equal(JSON.stringify(fixture),before);
});
const dir=__dirname+'/../outputs/v1.4.0/';
test('frame fit keeps the lateral arm widths, separate outer and seat constraints and a fixed base',()=>{
  const r=recipe(box('seat',[0,0,350],[560,450,100]),box('left',[-300,0,600],[50,540,20]),
    box('right',[300,0,600],[50,540,20]),box('leg',[280,0,295],[30,30,590]),box('back',[0,240,560],[540,50,400]));
  const options={preserveFrame:true,seatId:'seat',armIds:['left','right'],targets:{width:670,seatWidth:540,armHeight:620}};
  const out=verify(r,null,options);
  assert.equal(out.frame,true);
  for(const id of options.armIds)close(bounds(out.recipe,null,id).size[0],50);
  const swapped=verify(r,null,{...options,armIds:['right','left']});
  assert.deepEqual(out.recipe,swapped.recipe);
  const noArms=verify(r,null,{seatId:'seat',preserveFrame:true,targets:{seatHeight:425}});
  assert.equal(noArms.frame,false);
});
test('preserved frame fits seven dimensions without detaching the arm support zones',
  {skip:!fs.existsSync(dir+'EKENASET.recipe.json')},()=>{
  const r=require(dir+'EKENASET.recipe.json');
  const roles={seatId:'part_02',armIds:['part_05','part_04']};
  for(const targets of [{seatWidth:550,seatDepth:520,seatHeight:440,armHeight:620},
    {width:660,depth:760,height:770,seatWidth:565,seatDepth:515,seatHeight:435,armHeight:615}]){
    const out=verify(r,null,{...roles,targets,preserveFrame:true});
    const sections=require(ui+'frame_sections').compare(r,out.recipe,null,roles);
    assert.equal(sections.parts.filter(p=>p.kind==='arm'&&p.change<.05).length,2);
    assert.ok(sections.parts.some(p=>p.kind==='leg'));
    assert.ok(sections.parts.some(p=>p.kind==='rail'));
    assert.deepEqual(sections.warnings,[]);
    const joint=require(ui+'joint_check');
    const check=require(ui+'seat_guard').check(r,out.recipe,null,parts=>joint.inspect(parts,roles));
    assert.equal(check.contacts,33);
    assert.equal(check.joints.checked,33);
    assert.deepEqual(check.joints.warnings,[]);
    assert.deepEqual(check.warnings,[]);
  }
});
test('EKENÄSET full fit and preserved outer dimensions',{skip:!fs.existsSync(dir+'EKENASET.recipe.json')},()=>{
  const r=require(dir+'EKENASET.recipe.json');
  const out=verify(r,null,{seatId:'part_02',armIds:['part_04','part_05'],
    targets:{seatWidth:550,seatDepth:520,seatHeight:440,armHeight:620}});
  bounds(out.recipe,null).size.forEach((n,i)=>close(n,[650,740,750][i]));
  assert.ok(out.warnings.some(w=>w.includes('側框')));
  const guard=require(ui+'seat_guard').check(r,out.recipe,null);
  assert.equal(guard.contacts,33);
  // A shared lateral shift must persist from the floor to the armrest.
  for(const id of ['part_07','part_08']){
    const i=r.parts.findIndex(p=>p.id===id), before=r.parts[i], after=out.recipe.parts[i];
    const dx=before.vertices.map((v,j)=>after.vertices[j][0]-v[0]);
    assert.ok(Math.max(...dx)-Math.min(...dx)<3,id+' shaft bent');
  }
  // Also change every target at once, including all three outer dimensions.
  const all=verify(r,null,{seatId:'part_02',armIds:['part_05','part_04'],
    targets:{width:660,depth:760,height:770,seatWidth:565,seatDepth:515,seatHeight:435,armHeight:615}});
  assert.equal(require(ui+'seat_guard').check(r,all.recipe,null).contacts,33);
});
test('KRYLBO without arms',{skip:!fs.existsSync(dir+'KRYLBO.autosad.json')},()=>{
  const {recipe:r,root_transform:m}=require(dir+'KRYLBO.autosad.json');
  verify(r,m,{seatId:'part_02',armIds:[],targets:{seatWidth:460,seatDepth:420,seatHeight:480}});
});


