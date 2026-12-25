'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const ui='../extension/autosad_furniture_studio/ui/';
const F=require(ui+'seat_fit'),A=require(ui+'seat_anchors'),G=require(ui+'model_viewport').geometry;
const M=require(ui+'mesh_contact'),S=require(ui+'seat_guard'),runner=require(ui+'runner_feet');
const src=__dirname+'/../outputs/v1.7.0-blind/poaeng/clean/clean.recipe.json';
const skip=!require('fs').existsSync(src);
const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-6,x+' vs '+y);
test('bent frame has two distinct locked top levels despite an overlapping back rail',{skip},()=>{
  const r=require(src),roles=A.detect(r,null);
  assert.equal(roles.integrated,true);assert.deepEqual(roles.armIds,['part_03','part_04']);
  const before=A.measure(r,null,roles);
  const next=F.apply(r,null,{...roles,targets:{seatHeight:420}}).recipe;
  const after=A.measure(next,null,roles);
  near(after.seatHeight,420);
  for(const k of ['width','height','depth','seatWidth','seatDepth'])near(after[k],before[k]);
  before.armHeights.forEach((h,i)=>near(h,after.armHeights[i]));
  assert.throws(()=>F.apply(r,null,{...roles,targets:{armHeight:630}}),/重疊/);
});
test('new solid crossbars retain all six end contacts after sizing, levelling and separating studs',{skip},()=>{
  const r=require('../scripts/product/poang_back.cjs').addRails(require(src),{solid:true});
  const centre=G.buildRecipe(r,null).bounds.center;
  r.parts=r.parts.map(p=>({...p,position:p.position.map((v,i)=>i<2?v-centre[i]:v)}));
  const base=require(ui+'spec_size').apply(r,null,{width:680,depth:820,height:1000}).recipe;
  const floor=runner.apply(base,null);
  assert.ok(floor.changed);assert.ok(!runner.apply(floor.recipe,null).changed);
  const roles=A.detect(base,null);
  const adjusted=F.apply(floor.recipe,null,{...roles,targets:{seatWidth:560,seatDepth:500,seatHeight:400}}).recipe;
  const {recipe:split}=require('../scripts/product/poang_hardware.cjs').splitStuds(adjusted);
  const sum=q=>q.parts.reduce((n,p)=>n+p.faces.length,0);
  assert.equal(sum(adjusted),sum(split));
  const q=F.apply(split,null,{...roles,targets:{seatHeight:420}}).recipe;
  const trees=new Map(q.parts.map(p=>[p.id,M.mesh(p.vertices.map(v=>M.add(v,p.position)),p.faces).tree]));
  for(const k of ['rail_01','rail_02','rail_03']){
    const rail=trees.get(k);
    for(const id of k==='rail_01'?['part_12','part_07']:['part_13','part_14'])assert.ok(M.contact(rail,trees.get(id),0));
    for(const id of ['part_01','part_05','part_06'])assert.equal(M.contact(rail,trees.get(id),.05),null);
  }
  assert.equal(S.check(split,q,null).contacts,77);
  assert.equal(require(ui+'support_audit').check(q,null).status,'ok');
});
