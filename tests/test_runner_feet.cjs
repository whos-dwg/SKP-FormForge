const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ui = '../extension/autosad_furniture_studio/ui/';
const G = require(ui+'model_viewport').geometry;
const M = require(ui+'mesh_contact');
const Data = require(ui+'workspace');
const Spec = require(ui+'spec_size');
const RunnerFeet = require(ui+'runner_feet');
const file = path.join(__dirname,'../outputs/v1.7.0-blind/poaeng/clean/clean.recipe.json');
const fixture = {skip:!fs.existsSync(file)};
const read = () => JSON.parse(fs.readFileSync(file,'utf8'));
const world = (recipe,m) => recipe.parts.map(p=>p.vertices.map(v=>G.transformPoint(v,p.rotation,p.position,m)));
const near = (a,b) => assert.ok(Math.abs(a-b)<1e-6, a+' vs '+b);

function unchanged(recipe,m=null) {
  const result = RunnerFeet.apply(recipe,m);
  assert.equal(result.recipe,recipe);
  assert.equal(result.root_transform,m);
  assert.equal(result.changed,false);
  assert.deepEqual(result.before,[]);
  assert.deepEqual(result.after,[]);
}

for (const resize of [false,true]) test(resize?'sized runners':'original runners',fixture,()=>{
  const input = resize ? Spec.apply(read(),null,{width:680,depth:820,height:1000}).recipe : read();
  input.name='sample';
  input.parts.reverse().forEach((p,i)=>{ p.id='item_'+i; p.name='object '+i; });
  const snapshot = JSON.stringify(input);
  const result = RunnerFeet.apply(input);
  assert.equal(result.changed,true);
  assert.equal(JSON.stringify(input),snapshot);
  const a = world(input), b = world(Data.validate(result.recipe,result.root_transform).recipe);
  const box = G.bounds(a.flat()), next = G.bounds(b.flat());
  for (const key of ['min','max']) next[key].forEach((n,i)=>near(n,box[key][i]));
  if (resize) next.size.forEach((n,i)=>near(n,[680,820,1000][i]));
  result.before.forEach((n,i)=>near(n,[0,.02016007,3.565615,3.721567][i]));
  result.after.forEach((n,i)=>near(n,[0,.02016007,0,0][i]));
  const moved = [];
  a.forEach((vs,i)=>{
    assert.deepEqual(result.recipe.parts[i].uvs,input.parts[i].uvs);
    assert.deepEqual(result.recipe.parts[i].faces,input.parts[i].faces);
    let drop = 0;
    vs.forEach(([x,y,z],j)=>{
      const v=b[i][j];
      near(v[0],x); near(v[1],y);
      if (y<=0 || z>=80) near(v[2],z);
      assert.ok(v[2]>=-1e-6 && v[2]<=z+1e-6);
      drop=Math.max(drop,z-v[2]);
    });
    if (drop>1e-6) moved.push(i);
    if (G.bounds(vs).max[2]<40 && G.bounds(vs).max[1]<0)
      assert.deepEqual(result.recipe.parts[i].vertices,input.parts[i].vertices);
  });
  assert.equal(moved.length,3);
  const bar = moved.find(i=>G.bounds(a[i]).size[0]>.6*box.size[0]);
  const tree = i=>M.mesh(b[i],result.recipe.parts[i].faces).tree;
  for (const i of moved.filter(i=>i!==bar)) {
    const end = vs=>vs.filter(v=>v[1]>.35*box.size[1] && v[2]<80);
    near(G.bounds(end(a[i])).size[2],G.bounds(end(b[i])).size[2]);
    assert.ok(b[i].some(v=>v[1]>.3*box.size[1] && Math.abs(v[2])<1e-6));
    assert.ok(M.contact(tree(i),tree(bar),.001));
  }
  unchanged(result.recipe);
});

test('suspended, reversed, missing brace and obstructed runners',fixture,()=>{
  const r=read(), m=G.identity.slice();
  m[14]=5;
  unchanged(r,m);
  unchanged(r,[ -1,0,0,0, 0,-1,0,0, 0,0,1,0, 0,0,0,1 ]);
  const points=world(r);
  unchanged({...r,parts:r.parts.filter((p,i)=>{
    const box=G.bounds(points[i]);
    return !(box.max[2]<60 && box.size[0]>400);
  })});
  const i=points.findIndex(vs=>vs.some(([x,y,z])=>x<0 && y>200 && z<6));
  const j=points[i].findIndex(([x,y,z])=>x<0 && y>200 && y<220 && z<10);
  assert.ok(j>=0);
  r.parts[i].vertices[j][2]+=1.5-points[i][j][2];
  unchanged(r);
});

test('four separate legs with small rear gaps',()=>{
  const parts=Array.from({length:5},(_,i)=>{
    const seat=i===4, rear=i>=2;
    const size=seat?[650,750,50]:[45,45,450];
    return {kind:'mesh',id:'box_'+i,name:'box '+i,color:[0,0,0],rotation:[0,0,0],
      position:seat?[0,0,475]:[i%2?280:-280,rear?320:-320,rear?229:225],
      vertices:Array.from({length:8},(_,j)=>size.map((n,k)=>(j&(1<<k)?1:-1)*n/2)),
      faces:[[0,2,3],[0,3,1],[4,5,7],[4,7,6],[0,1,5],[0,5,4],
        [2,6,7],[2,7,3],[0,4,6],[0,6,2],[1,3,7],[1,7,5]]};
  });
  unchanged({version:1,unit:'mm',name:'chair',parts});
});
