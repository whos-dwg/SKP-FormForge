'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ui = '../extension/autosad_furniture_studio/ui/';
const {apply} = require(ui+'level_feet.js');
const {transformPoint} = require(ui+'model_viewport.js').geometry;
const world = (p,m) => p.vertices.map(v=>transformPoint(v,p.rotation,p.position,m));
const near = (x,y) => assert.ok(Math.abs(x-y)<1e-6, x+' vs '+y);

for (const [name,max] of [['v1.2.0-blind/krylbo/first/result',0.60765438],
  ['v0.9.0/Meja-A1',0.02205575],['v0.9.0/Morton',0.20263886],
  ['v0.9.0/Calicut',8.82657782],['v0.9.0/Everse',null]]) {
  const file=path.join(__dirname,'../outputs',name+'.autosad.json');
  test(name,{skip:!fs.existsSync(file)},()=>{
    const {recipe,root_transform:m}=JSON.parse(fs.readFileSync(file,'utf8'));
    const original=JSON.stringify(recipe);
    const result=apply(recipe,m);
    assert.equal(JSON.stringify(recipe),original);
    assert.equal(result.before.length,max===null?0:4);
    if (max!==null) near(Math.max(...result.before),max);
    if (max===null || max>2) {
      assert.equal(result.changed,false);
      assert.equal(result.recipe,recipe);
      assert.deepEqual(result.after,result.before);
      assert.ok(result.warnings.length);
      return;
    }
    assert.equal(result.changed,true);
    assert.deepEqual(result.after,[0,0,0,0]);
    const reopened=require(ui+'workspace.js').validate(JSON.parse(JSON.stringify(result.recipe)),m);
    reopened.recipe.parts.forEach((p,i)=>{
      const old=recipe.parts[i];
      assert.deepEqual({...p,position:null,vertices:null},{...old,position:null,vertices:null});
      const next=world(p,m);
      assert.equal(next.length,old.vertices.length);
      world(old,m).forEach(([x,y,z],j)=>{
        const q=next[j];
        near(q[0],x); near(q[1],y);
        assert.ok(q[2]>=-1e-6 && Math.abs(q[2]-z)<=max+1e-6);
        if (z>=40) near(q[2],z);
      });
    });
    const again=apply(reopened.recipe,m);
    assert.equal(again.changed,false);
    again.before.forEach(z=>near(z,0));
  });
}

function box(x,y,z,w=20,d=20,h=300) {
  const vertices=[0,h].flatMap(t=>[[-1,-1],[1,-1],[1,1],[-1,1]].map(([a,b])=>[x+a*w/2,y+b*d/2,z+t]));
  const faces=[[0,2,1],[0,3,2],[4,5,6],[4,6,7]];
  for(let i=0;i<4;i++) {
    const j=(i+1)%4;
    faces.push([i,j,j+4],[i,j+4,i+4]);
  }
  return {kind:'mesh',position:[0,0,0],rotation:[0,0,0],vertices,faces};
}
const legs=()=>[box(-150,-150,0),box(-150,150,.3),box(150,-150,.8),box(150,150,.5)];
test('single mesh, rotated local axes and affine root',()=>{
  const p=box(0,0,0);
  p.vertices=[]; p.faces=[]; p.rotation=[90,0,0];
  for (const leg of legs()) {
    const offset=p.vertices.length;
    p.faces.push(...leg.faces.map(f=>f.map(i=>i+offset)));
    p.vertices.push(...leg.vertices.map(([x,y,z])=>[x,z,-y]));
  }
  const m=[0,1,0,0,-1,0,0,0,.2,0,1.5,0,720,910,-.2,1];
  const result=apply({parts:[p]},m);
  assert.equal(result.changed,true);
  assert.equal(result.root_transform,m);
  const next=world(result.recipe.parts[0],m);
  world(p,m).forEach(([x,y,z],i)=>{
    near(next[i][0],x); near(next[i][1],y); near(next[i][2],z>40?z:0);
  });
});
test('reject base, rails, wrong count, lifted and singular models',()=>{
  const lifted=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,5,1];
  for (const [parts,m] of [[[box(0,0,0,400,400)]],[[...legs(),box(0,-150,4,300,20,10)]],
    [legs().slice(1)],[[...legs(),box(0,0,0)]],[legs(),lifted],[legs(),lifted.map(()=>0)],
    [[{kind:'box'}]]]) {
    const recipe={parts};
    const result=apply(recipe,m);
    assert.equal(result.changed,false);
    assert.equal(result.recipe,recipe);
    assert.ok(result.warnings.length);
  }
});
test('shared cap and leg seam moves together, taper fades to zero',()=>{
  const parts=legs();
  parts[2]=box(150,-150,.8,20,20,10);
  parts.push(box(150,-150,10.8));
  const result=apply({parts});
  assert.equal(result.changed,true);
  const [cap,leg]=[2,4].map(i=>world(result.recipe.parts[i]));
  near(cap[0][2],0);
  cap[4].forEach((v,i)=>near(v,leg[0][i]));
  assert.ok(leg[0][2]>10 && leg[0][2]<10.8);
  near(leg[4][2],310.8);
});
test('reject an affected face that flips during taper',()=>{
  const parts=legs();
  // A thin vertical triangle whose midpoint crosses its chord after warping.
  const p=parts[2];
  p.vertices.push([145,-150,.8],[150,-150,10.85],[155,-150,20.8]);
  p.faces.push([8,9,10]);
  const result=apply({parts});
  assert.equal(result.changed,false);
  assert.match(result.warnings[0],/面向/);
});

