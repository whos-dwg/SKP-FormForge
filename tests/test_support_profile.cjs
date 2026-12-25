'use strict';
const assert=require('node:assert/strict'),test=require('node:test'),fs=require('node:fs');
const ui='../extension/autosad_furniture_studio/ui/';
const F=require(ui+'seat_fit'),A=require(ui+'seat_anchors'),S=require(ui+'seat_guard'),J=require(ui+'joint_check');
const file=__dirname+'/../outputs/product-1/before.json';
const skip=!fs.existsSync(file);
const profile={setback:20,splay:9,drop:16};
test('retains full bounds and all anchors across a local profile and a subsequent text edit',{skip},()=>{
  const r=require(file),snapshot=JSON.stringify(r),roles=A.detect(r,null);
  const adjust=(recipe,options)=>F.apply(recipe,null,{...roles,preserveFrame:true,...options}).recipe;
  const first=A.measure(r,null,roles);
  const q=adjust(r,{profile}),second=A.measure(q,null,roles);
  assert.equal(JSON.stringify(r),snapshot);
  assert.notDeepEqual(q.parts[7].vertices,r.parts[7].vertices);
  for(const key of ['width','height','depth','seatHeight','seatDepth','seatWidth','armHeight'])
    assert.ok(Math.abs(first[key]-second[key])<1e-6,key);
  const final=adjust(q,{targets:{seatHeight:440}});
  const old=require('../outputs/product-1/sized.json');
  const stats=S.check(old,final,null,parts=>J.inspect(parts,roles));
  assert.equal(stats.contacts,33);
  assert.deepEqual(stats.warnings,[]);
  assert.deepEqual(stats.joints.warnings,[]);
});
test('profile rejects unconfirmed posts, conflicting dimensions and extreme amounts',{skip},()=>{
  const r=require(file),roles=A.detect(r,null);
  const apply=options=>F.apply(r,null,{...roles,preserveFrame:true,profile,...options});
  for(const v of [31,-40,NaN,Infinity,'9'])assert.throws(()=>apply({profile:{splay:v}}));
  assert.throws(()=>apply({armIds:[]}));
  assert.throws(()=>apply({preserveFrame:false}));
  assert.throws(()=>apply({targets:{seatHeight:440}}));
  assert.throws(()=>apply({profile:{foo:1}}));
});
